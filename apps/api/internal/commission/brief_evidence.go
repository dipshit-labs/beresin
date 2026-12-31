package commission

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

var (
	ErrEvidenceAccessDenied = errors.New("evidence access denied")
	ErrStaleRunInput        = errors.New("stale run input")
	ErrInvalidLocator       = errors.New("invalid evidence locator")
)

type BriefEvidenceRead struct {
	CommandID uuid.UUID            `json:"commandId"`
	Mode      string               `json:"mode"`
	Input     json.RawMessage      `json:"input"`
	Source    json.RawMessage      `json:"source"`
	Locator   BriefEvidenceLocator `json:"locator"`
}

type BriefEvidenceLocator struct {
	Kind    string `json:"kind"`
	Pointer string `json:"pointer,omitempty"`
	BlockID string `json:"blockId,omitempty"`
}

type BriefEvidenceCitationLocator struct {
	BriefEvidenceLocator
	Quote string `json:"quote,omitempty"`
}

type BriefEvidence struct {
	Source  json.RawMessage              `json:"source"`
	Locator BriefEvidenceCitationLocator `json:"locator"`
	Value   json.RawMessage              `json:"value,omitempty"`
	Passage string                       `json:"passage,omitempty"`
}

type evidenceScope struct {
	run, workspace, commission, brief, service uuid.UUID
	revision                                   int64
	deployment                                 string
	generation                                 int64
}

// ReadBriefEvidence authorizes a wire-validated request and reads the selected
// value while its run and fixture generation are still current.
func (s *Store) ReadBriefEvidence(ctx context.Context, deployment string, read BriefEvidenceRead) (BriefEvidence, error) {
	if len(read.Source) == 0 {
		return BriefEvidence{}, ErrEvidenceAccessDenied
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return BriefEvidence{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	scope, err := bindWorkerRun(ctx, tx, read.CommandID, read.Input, read.Mode, read.Source)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			err = ErrEvidenceAccessDenied
		}
		return BriefEvidence{}, err
	}
	if err := scope.lockCurrent(ctx, tx, deployment); err != nil {
		return BriefEvidence{}, err
	}
	evidence, err := scope.resolve(ctx, tx, read)
	if err != nil {
		return BriefEvidence{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return BriefEvidence{}, err
	}
	return evidence, nil
}

func bindWorkerRun(ctx context.Context, tx pgx.Tx, commandID uuid.UUID, input json.RawMessage, mode string, source json.RawMessage) (evidenceScope, error) {
	var scope evidenceScope
	// JSONB equality allows object key order to vary and preserves array order.
	// Check the entire immutable command and require exactly one bound Brief.
	err := tx.QueryRow(ctx, `
		SELECT cmd.run_id, cmd.workspace_id, cmd.commission_id, b.id, c.service_id,
		       (cmd.payload #>> '{input,briefVersion}')::numeric::bigint, cmd.deployment, cmd.fixture_generation
		FROM agent_commands cmd
		JOIN commissions c ON c.id = cmd.commission_id AND c.workspace_id = cmd.workspace_id
		JOIN briefs b ON b.commission_id = c.id
		WHERE cmd.id = $1 AND cmd.command_type = 'AnalyzeCommission' AND cmd.schema_version = 2
		  AND cmd.persisted_mode = $3
		  AND cmd.payload = jsonb_build_object('schemaVersion', 2, 'commandId', cmd.id, 'input', $2::jsonb)
		  AND cmd.run_id::text = ($2::jsonb ->> 'runId')
		  AND cmd.workspace_id::text = ($2::jsonb ->> 'workspaceId')
		  AND cmd.commission_id::text = ($2::jsonb ->> 'commissionId')
		  AND ($4::jsonb IS NULL OR $4::jsonb = jsonb_build_object(
		      'kind', 'Brief', 'id', b.id, 'revision', $2::jsonb -> 'briefVersion'
		  ))
		  AND (
		      SELECT jsonb_agg(source)
		      FROM jsonb_array_elements($2::jsonb -> 'selectedSources') AS source
		      WHERE source ->> 'kind' = 'Brief'
		  ) = jsonb_build_array(jsonb_build_object('kind', 'Brief', 'id', b.id, 'revision', $2::jsonb -> 'briefVersion'))
	`, commandID, input, mode, source).
		Scan(&scope.run, &scope.workspace, &scope.commission, &scope.brief, &scope.service, &scope.revision, &scope.deployment, &scope.generation)
	return scope, err
}

func (scope evidenceScope) lockCurrent(ctx context.Context, tx pgx.Tx, deployment string) error {
	if err := scope.lockGeneration(ctx, tx, deployment); err != nil {
		return err
	}
	_, err := scope.lockActiveCommissionAndRun(ctx, tx)
	return err
}

func (scope evidenceScope) lockGeneration(ctx context.Context, tx pgx.Tx, deployment string) error {
	if scope.deployment != deployment {
		return ErrStaleRunInput
	}

	// Reset locks the generation first. Acquire it before taking any locks on
	// business rows, and hold it through resolution and commit.
	var active bool
	if err := tx.QueryRow(ctx, `SELECT public.lock_analysis_queue_generation($1, $2)`,
		scope.deployment, scope.generation).Scan(&active); err != nil {
		return err
	}
	if !active {
		return ErrStaleRunInput
	}
	return nil
}

func (scope evidenceScope) lockActiveCommissionAndRun(ctx context.Context, tx pgx.Tx) (string, error) {
	c, err := lockCommission(ctx, tx, scope.commission, &scope.workspace)
	if errors.Is(err, ErrNotFound) || (err == nil && c.status != "Open") {
		return "", ErrStaleRunInput
	}
	if err != nil {
		return "", err
	}

	// The Commission lock serializes lifecycle changes and newer run creation.
	// Share-lock the bound run and Brief so their revisions/state cannot change
	// between the freshness check and the evidence lookup.
	var active bool
	err = tx.QueryRow(ctx, `
		SELECT true
		FROM agent_runs run
		JOIN briefs b ON b.commission_id = run.commission_id AND b.id = $4 AND b.version::bigint = $5
		WHERE run.id = $1 AND run.commission_id = $2 AND run.workspace_id = $3
		  AND run.brief_version::bigint = $5 AND NOT run.invalidated AND run.status IN ('Queued', 'Running')
		  AND run.id = (SELECT id FROM agent_runs WHERE commission_id = $2 `+latestRunOrder+`)
		FOR SHARE OF run, b
	`, scope.run, scope.commission, scope.workspace, scope.brief, scope.revision).Scan(&active)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrStaleRunInput
	}
	return c.status, err
}

func (scope evidenceScope) resolve(ctx context.Context, tx pgx.Tx, read BriefEvidenceRead) (BriefEvidence, error) {
	evidence := BriefEvidence{Source: read.Source, Locator: BriefEvidenceCitationLocator{BriefEvidenceLocator: read.Locator}}
	const revisionLookup = ` FROM brief_evidence_revisions WHERE brief_id = $1 AND revision = $2`
	var err error
	switch {
	case read.Locator.Kind == "Block":
		err = tx.QueryRow(ctx, `SELECT description_passage`+revisionLookup+` AND description_block_id = $3`,
			scope.brief, scope.revision, read.Locator.BlockID).Scan(&evidence.Passage)
		if err == nil && !permittedEvidenceText(evidence.Passage) {
			return BriefEvidence{}, ErrInvalidLocator
		}
		evidence.Locator.Quote = evidence.Passage
	case read.Locator.Kind == "Field" && read.Locator.Pointer == "/description":
		var description string
		err = tx.QueryRow(ctx, `SELECT description_passage`+revisionLookup, scope.brief, scope.revision).Scan(&description)
		if err == nil && !permittedEvidenceText(description) {
			return BriefEvidence{}, ErrInvalidLocator
		}
		evidence.Value, _ = json.Marshal(description)
	case read.Locator.Kind == "Field" && read.Locator.Pointer == "/preferredDeadline":
		err = tx.QueryRow(ctx, `SELECT to_jsonb(to_char(preferred_deadline, 'YYYY-MM-DD'))`+revisionLookup+
			` AND preferred_deadline IS NOT NULL`, scope.brief, scope.revision).Scan(&evidence.Value)
	case read.Locator.Kind == "Field" && read.Locator.Pointer == "/budget":
		err = tx.QueryRow(ctx, `SELECT jsonb_build_object('amount', budget_amount, 'currency', budget_currency)`+revisionLookup+
			` AND budget_amount BETWEEN 0 AND 9007199254740991 AND budget_currency IS NOT NULL`,
			scope.brief, scope.revision).Scan(&evidence.Value)
	default:
		return BriefEvidence{}, ErrInvalidLocator
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return BriefEvidence{}, ErrInvalidLocator
	}
	return evidence, err
}

var (
	evidenceLinkOrClaim = regexp.MustCompile(`(?i)://|//[^\s/]|\bwww\.|/api/v[12]/|\b(?:bearer[ \t]+|claim[_-]?token\b|x-amz-(?:signature|credential)\b)`)
	// The upload claim issuer uses opaque 32-byte base64url tokens. Treat
	// unmarked values of this shape as sensitive even when pasted into prose.
	opaqueEvidenceToken = regexp.MustCompile(`[A-Za-z0-9_-]{43}`)
)

// A Brief description is untrusted text. Deny a passage containing a URL or
// upload claim marker instead of returning a modified quote as evidence.
func permittedEvidenceText(passage string) bool {
	return strings.TrimSpace(passage) != "" && !evidenceLinkOrClaim.MatchString(passage) && !opaqueEvidenceToken.MatchString(passage)
}
