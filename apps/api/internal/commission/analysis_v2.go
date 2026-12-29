package commission

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/santhosh-tekuri/jsonschema/v6"
)

const (
	v2AnalysisSchemaVersion = 2
	v2AnalyzeCommandType    = "AnalyzeCommission"
	v2CommissionAgentMode   = "CommissionAgent"
	v2MaxSafeJSONInteger    = int64(9007199254740991) // 2^53 - 1
)

var (
	ErrInvalidV2AnalysisInput  = errors.New("invalid v2 analysis run input")
	ErrStaleAnalysisGeneration = errors.New("stale analysis queue generation")
	ErrAnalysisBindingMismatch = errors.New("analysis run binding mismatch")
	ErrInitialRunConflict      = errors.New("commission already has an initial analysis run or prior state")
)

// SourceRef identifies an exact versioned source or immutable calculation snapshot
// in a v2 RunInput.
type SourceRef struct {
	Kind     string    `json:"kind"`
	ID       uuid.UUID `json:"id"`
	Revision *int64    `json:"revision,omitempty"`
}

type v2ClarificationReplyRef struct {
	ClarificationID uuid.UUID `json:"clarificationId"`
	ReplyRevision   int64     `json:"replyRevision"`
}

type v2RunInput struct {
	WorkspaceID              uuid.UUID                 `json:"workspaceId"`
	CommissionID             uuid.UUID                 `json:"commissionId"`
	RunID                    uuid.UUID                 `json:"runId"`
	BriefVersion             int64                     `json:"briefVersion"`
	ServiceID                uuid.UUID                 `json:"serviceId"`
	ServiceRevision          int64                     `json:"serviceRevision"`
	Replies                  []v2ClarificationReplyRef `json:"replies"`
	InstructionRefs          []SourceRef               `json:"instructionRefs"`
	SelectedSources          []SourceRef               `json:"selectedSources"`
	AutonomousRoundAvailable bool                      `json:"autonomousRoundAvailable"`
}

type v2AnalyzeCommissionCommand struct {
	SchemaVersion int        `json:"schemaVersion"`
	CommandID     uuid.UUID  `json:"commandId"`
	Input         v2RunInput `json:"input"`
}

// InitialV2AnalysisInput supplies the authorized, revision-bound inputs for committing
// one initial v2 Analysis Run and its immutable AnalyzeCommission command.
type InitialV2AnalysisInput struct {
	Deployment               string
	FixtureGeneration        int64
	WorkspaceID              uuid.UUID
	CommissionID             uuid.UUID
	BriefID                  uuid.UUID
	BriefVersion             int64
	ServiceID                uuid.UUID
	ServiceRevision          int64
	InstructionRefs          []SourceRef
	SelectedSources          []SourceRef
	AutonomousRoundAvailable bool
}

// CommittedV2AnalysisRun records the committed run, command, private queue metadata,
// and strict v2 JSON command payload.
type CommittedV2AnalysisRun struct {
	CommandID         uuid.UUID
	RunID             uuid.UUID
	WorkspaceID       uuid.UUID
	CommissionID      uuid.UUID
	Deployment        string
	FixtureGeneration int64
	PersistedMode     string
	Payload           json.RawMessage
}

// V2AnalysisProducer commits isolated v2 Analysis Runs and immutable AnalyzeCommission
// commands validated against the canonical messaging v2 JSON schemas for one configured
// deployment environment.
type V2AnalysisProducer struct {
	pool       *pgxpool.Pool
	schema     *jsonschema.Schema
	deployment string
}

// NewV2AnalysisProducer compiles the canonical v2 AnalyzeCommission schema without
// fetching remote references and binds the producer to a configured deployment name.
// schemas must be rooted at contracts/messaging/v2/schemas.
func NewV2AnalysisProducer(pool *pgxpool.Pool, schemas fs.FS, deployment string) (*V2AnalysisProducer, error) {
	if pool == nil {
		return nil, errors.New("v2 analysis producer requires a database pool")
	}
	if schemas == nil {
		return nil, errors.New("v2 analysis producer requires messaging schemas")
	}
	if deployment == "" || strings.TrimSpace(deployment) != deployment {
		return nil, errors.New("v2 analysis producer requires a non-empty trimmed deployment")
	}
	const base = "https://schemas.beresin.example/messaging/v2/"
	compiler := jsonschema.NewCompiler()
	compiler.AssertFormat()
	compiler.UseLoader(localSchemasOnly{})
	for _, name := range []string{"common.schema.json", "analysis-result.schema.json", "AnalyzeCommission.schema.json"} {
		data, err := fs.ReadFile(schemas, name)
		if err != nil {
			return nil, fmt.Errorf("reading v2 messaging schema %s: %w", name, err)
		}
		document, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
		if err != nil {
			return nil, fmt.Errorf("decoding v2 messaging schema %s: %w", name, err)
		}
		if err := compiler.AddResource(base+name, document); err != nil {
			return nil, fmt.Errorf("registering v2 messaging schema %s: %w", name, err)
		}
	}
	schema, err := compiler.Compile(base + "AnalyzeCommission.schema.json")
	if err != nil {
		return nil, fmt.Errorf("compiling v2 AnalyzeCommission schema: %w", err)
	}
	return &V2AnalysisProducer{pool: pool, schema: schema, deployment: deployment}, nil
}

// CommitInitialRun validates inputs, opens a PostgreSQL transaction, commits one
// initial Analysis Run and one immutable v2 AnalyzeCommission command, and rolls back
// on any error.
func (p *V2AnalysisProducer) CommitInitialRun(ctx context.Context, in InitialV2AnalysisInput) (CommittedV2AnalysisRun, error) {
	if p == nil || p.pool == nil || p.schema == nil {
		return CommittedV2AnalysisRun{}, errors.New("v2 analysis producer is not initialized")
	}
	instructionRefs, selectedSources, err := normalizeInitialV2Input(in)
	if err != nil {
		return CommittedV2AnalysisRun{}, err
	}
	if in.Deployment != p.deployment {
		return CommittedV2AnalysisRun{}, ErrStaleAnalysisGeneration
	}

	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return CommittedV2AnalysisRun{}, fmt.Errorf("starting v2 initial analysis transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	committed, err := p.commitInitialRunNormalizedTx(ctx, tx, in, instructionRefs, selectedSources)
	if err != nil {
		return CommittedV2AnalysisRun{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return CommittedV2AnalysisRun{}, fmt.Errorf("committing v2 initial analysis transaction: %w", err)
	}
	return committed, nil
}

// CommitInitialRunTx executes the generation guard, authorized revision-bound business
// checks, strict schema validation, and atomic agent_runs + agent_commands inserts
// inside the caller's PostgreSQL transaction.
func (p *V2AnalysisProducer) CommitInitialRunTx(ctx context.Context, tx pgx.Tx, in InitialV2AnalysisInput) (CommittedV2AnalysisRun, error) {
	if p == nil || p.schema == nil {
		return CommittedV2AnalysisRun{}, errors.New("v2 analysis producer is not initialized")
	}
	if tx == nil {
		return CommittedV2AnalysisRun{}, errors.New("v2 analysis producer requires an active transaction")
	}
	instructionRefs, selectedSources, err := normalizeInitialV2Input(in)
	if err != nil {
		return CommittedV2AnalysisRun{}, err
	}
	if in.Deployment != p.deployment {
		return CommittedV2AnalysisRun{}, ErrStaleAnalysisGeneration
	}
	return p.commitInitialRunNormalizedTx(ctx, tx, in, instructionRefs, selectedSources)
}

func (p *V2AnalysisProducer) commitInitialRunNormalizedTx(
	ctx context.Context,
	tx pgx.Tx,
	in InitialV2AnalysisInput,
	instructionRefs, selectedSources []SourceRef,
) (CommittedV2AnalysisRun, error) {
	// Lock ordering: acquire the generation guard (FOR KEY SHARE) before locking any
	// business rows so fixture resets (FOR UPDATE on analysis_queue_generations) serialize
	// cleanly with initial run commits.
	var activeGeneration bool
	if err := tx.QueryRow(ctx, `SELECT public.lock_analysis_queue_generation($1, $2)`,
		in.Deployment, in.FixtureGeneration).Scan(&activeGeneration); err != nil {
		return CommittedV2AnalysisRun{}, fmt.Errorf("checking active analysis queue generation: %w", err)
	}
	if !activeGeneration {
		return CommittedV2AnalysisRun{}, ErrStaleAnalysisGeneration
	}

	c, err := lockCommission(ctx, tx, in.CommissionID, &in.WorkspaceID)
	if errors.Is(err, ErrNotFound) || (err == nil && c.status != "Open") {
		return CommittedV2AnalysisRun{}, ErrAnalysisBindingMismatch
	}
	if err != nil {
		return CommittedV2AnalysisRun{}, fmt.Errorf("locking Commission: %w", err)
	}

	// Verify exact Service, Brief, Brief revision (no fallback to latest), and
	// persisted Brief evidence snapshot under row share locks held until commit.
	var boundMatch bool
	err = tx.QueryRow(ctx, `
		SELECT true
		FROM public.commissions c
		JOIN public.services s ON s.id = c.service_id AND s.workspace_id = c.workspace_id
		JOIN public.briefs b ON b.commission_id = c.id
		JOIN public.brief_evidence_revisions ber ON ber.brief_id = b.id AND ber.revision = b.version
		WHERE c.id = $1
		  AND c.workspace_id = $2
		  AND s.id = $3
		  AND b.id = $4
		  AND b.version = $5
		FOR SHARE OF s, b
	`, in.CommissionID, in.WorkspaceID, in.ServiceID, in.BriefID, int32(in.BriefVersion)).Scan(&boundMatch)
	if errors.Is(err, pgx.ErrNoRows) {
		return CommittedV2AnalysisRun{}, ErrAnalysisBindingMismatch
	}
	if err != nil {
		return CommittedV2AnalysisRun{}, fmt.Errorf("verifying revision-bound business inputs: %w", err)
	}

	if err := verifyAuthorizedSourceRefs(ctx, tx, in, instructionRefs, selectedSources); err != nil {
		return CommittedV2AnalysisRun{}, err
	}

	var hasPriorState bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM public.agent_runs WHERE commission_id = $1)
		    OR EXISTS (SELECT 1 FROM public.clarifications WHERE commission_id = $1)
		    OR EXISTS (SELECT 1 FROM public.drafts WHERE commission_id = $1)
	`, in.CommissionID).Scan(&hasPriorState); err != nil {
		return CommittedV2AnalysisRun{}, fmt.Errorf("checking prior Commission analysis state: %w", err)
	}
	if hasPriorState {
		return CommittedV2AnalysisRun{}, ErrInitialRunConflict
	}

	runID := uuid.New()
	commandID := uuid.New()
	command := v2AnalyzeCommissionCommand{
		SchemaVersion: v2AnalysisSchemaVersion,
		CommandID:     commandID,
		Input: v2RunInput{
			WorkspaceID:              in.WorkspaceID,
			CommissionID:             in.CommissionID,
			RunID:                    runID,
			BriefVersion:             in.BriefVersion,
			ServiceID:                in.ServiceID,
			ServiceRevision:          in.ServiceRevision,
			Replies:                  []v2ClarificationReplyRef{},
			InstructionRefs:          instructionRefs,
			SelectedSources:          selectedSources,
			AutonomousRoundAvailable: in.AutonomousRoundAvailable,
		},
	}

	payloadBytes, err := json.Marshal(command)
	if err != nil {
		return CommittedV2AnalysisRun{}, fmt.Errorf("marshaling v2 AnalyzeCommission payload: %w", err)
	}
	if err := p.validateCommandPayload(payloadBytes); err != nil {
		return CommittedV2AnalysisRun{}, fmt.Errorf("%w: %w", ErrInvalidV2AnalysisInput, err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO public.agent_runs (
			id, commission_id, workspace_id, brief_version, status, created_at
		)
		VALUES ($1, $2, $3, $4, 'Queued', clock_timestamp())
	`, runID, in.CommissionID, in.WorkspaceID, int32(in.BriefVersion)); err != nil {
		return CommittedV2AnalysisRun{}, fmt.Errorf("inserting initial v2 Analysis Run: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO public.agent_commands (
			id, command_type, schema_version, run_id, commission_id, workspace_id,
			payload, persisted_mode, deployment, fixture_generation
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)
	`, commandID, v2AnalyzeCommandType, v2AnalysisSchemaVersion, runID, in.CommissionID, in.WorkspaceID,
		payloadBytes, v2CommissionAgentMode, in.Deployment, in.FixtureGeneration); err != nil {
		return CommittedV2AnalysisRun{}, fmt.Errorf("inserting immutable v2 AnalyzeCommission command: %w", err)
	}

	return CommittedV2AnalysisRun{
		CommandID:         commandID,
		RunID:             runID,
		WorkspaceID:       in.WorkspaceID,
		CommissionID:      in.CommissionID,
		Deployment:        in.Deployment,
		FixtureGeneration: in.FixtureGeneration,
		PersistedMode:     v2CommissionAgentMode,
		Payload:           json.RawMessage(payloadBytes),
	}, nil
}

// verifyAuthorizedSourceRefs checks every DB-backed source reference against the
// bound Workspace, Service, and Brief inside the locked transaction.
func verifyAuthorizedSourceRefs(ctx context.Context, tx pgx.Tx, in InitialV2AnalysisInput, lists ...[]SourceRef) error {
	for _, list := range lists {
		for _, ref := range list {
			var authorized bool
			var err error
			switch ref.Kind {
			case "RequestFormField":
				err = tx.QueryRow(ctx, `
					SELECT EXISTS (
						SELECT 1 FROM public.service_brief_questions
						WHERE id = $1 AND service_id = $2
					)
				`, ref.ID, in.ServiceID).Scan(&authorized)
			case "AddOn":
				err = tx.QueryRow(ctx, `
					SELECT EXISTS (
						SELECT 1 FROM public.service_add_ons
						WHERE id = $1 AND service_id = $2
					)
				`, ref.ID, in.ServiceID).Scan(&authorized)
			case "File":
				err = tx.QueryRow(ctx, `
					SELECT EXISTS (
						SELECT 1
						FROM public.brief_attachments ba
						JOIN public.file_uploads f ON f.id = ba.file_id
						WHERE ba.brief_id = $1 AND ba.file_id = $2
						  AND f.workspace_id = $3 AND f.status = 'Claimed'
					)
				`, in.BriefID, ref.ID, in.WorkspaceID).Scan(&authorized)
			default:
				continue
			}
			if err != nil {
				return fmt.Errorf("verifying %s source reference: %w", ref.Kind, err)
			}
			if !authorized {
				return ErrAnalysisBindingMismatch
			}
		}
	}
	return nil
}

func (p *V2AnalysisProducer) validateCommandPayload(payload []byte) error {
	if !jsontext.Value(payload).IsValid() {
		return errors.New("command payload is not valid strict JSON")
	}
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(payload))
	if err != nil {
		return err
	}
	return p.schema.Validate(doc)
}

type sourceIdentity struct {
	kind string
	id   uuid.UUID
}

func normalizeInitialV2Input(in InitialV2AnalysisInput) (instructionRefs, selectedSources []SourceRef, err error) {
	if in.Deployment == "" || strings.TrimSpace(in.Deployment) != in.Deployment {
		return nil, nil, fmt.Errorf("%w: deployment must be non-empty and trimmed", ErrInvalidV2AnalysisInput)
	}
	if in.FixtureGeneration < 1 || in.FixtureGeneration > v2MaxSafeJSONInteger {
		return nil, nil, fmt.Errorf("%w: fixture generation must be a positive safe integer", ErrInvalidV2AnalysisInput)
	}
	if in.WorkspaceID == uuid.Nil || in.CommissionID == uuid.Nil || in.BriefID == uuid.Nil || in.ServiceID == uuid.Nil {
		return nil, nil, fmt.Errorf("%w: workspace, commission, brief, and service IDs are required", ErrInvalidV2AnalysisInput)
	}
	if in.BriefVersion < 1 || in.BriefVersion > math.MaxInt32 {
		return nil, nil, fmt.Errorf("%w: brief version must be between 1 and %d", ErrInvalidV2AnalysisInput, math.MaxInt32)
	}
	if in.ServiceRevision < 1 || in.ServiceRevision > v2MaxSafeJSONInteger {
		return nil, nil, fmt.Errorf("%w: service revision must be a positive safe integer", ErrInvalidV2AnalysisInput)
	}

	instructionRefs, instrRevisions, err := cloneAndValidateSourceRefs(in.InstructionRefs, false, in.ServiceID, in.ServiceRevision)
	if err != nil {
		return nil, nil, err
	}
	rawSelected, selectedRevisions, err := cloneAndValidateSourceRefs(in.SelectedSources, true, in.ServiceID, in.ServiceRevision)
	if err != nil {
		return nil, nil, err
	}

	// Reject conflicting revisions of the same (kind, id) across instructionRefs and selectedSources.
	for idKey, instrRev := range instrRevisions {
		if selRev, overlap := selectedRevisions[idKey]; overlap && selRev != instrRev {
			return nil, nil, fmt.Errorf("%w: conflicting revisions for source (%s, %s)", ErrInvalidV2AnalysisInput, idKey.kind, idKey.id)
		}
	}

	briefCount := 0
	for _, ref := range rawSelected {
		if ref.Kind != "Brief" {
			continue
		}
		briefCount++
		if briefCount > 1 {
			return nil, nil, fmt.Errorf("%w: selectedSources must contain at most one Brief reference", ErrInvalidV2AnalysisInput)
		}
		if ref.ID != in.BriefID || ref.Revision == nil || *ref.Revision != in.BriefVersion {
			return nil, nil, fmt.Errorf("%w: Brief reference in selectedSources must match bound Brief ID and version", ErrInvalidV2AnalysisInput)
		}
	}

	if briefCount == 0 {
		briefRev := in.BriefVersion
		selectedSources = make([]SourceRef, 0, len(rawSelected)+1)
		selectedSources = append(selectedSources, SourceRef{
			Kind:     "Brief",
			ID:       in.BriefID,
			Revision: &briefRev,
		})
		selectedSources = append(selectedSources, rawSelected...)
	} else {
		selectedSources = rawSelected
	}

	return instructionRefs, selectedSources, nil
}

func cloneAndValidateSourceRefs(
	refs []SourceRef,
	allowBrief bool,
	serviceID uuid.UUID,
	serviceRevision int64,
) ([]SourceRef, map[sourceIdentity]int64, error) {
	out := make([]SourceRef, 0, len(refs))
	revisions := make(map[sourceIdentity]int64, len(refs))
	for _, ref := range refs {
		if ref.ID == uuid.Nil {
			return nil, nil, fmt.Errorf("%w: source reference ID is required", ErrInvalidV2AnalysisInput)
		}
		cloned := SourceRef{Kind: ref.Kind, ID: ref.ID}
		key := sourceIdentity{kind: ref.Kind, id: ref.ID}
		var revVal int64
		switch ref.Kind {
		case "Brief":
			if !allowBrief {
				return nil, nil, fmt.Errorf("%w: Brief reference is only permitted in selectedSources", ErrInvalidV2AnalysisInput)
			}
			if ref.Revision == nil || *ref.Revision < 1 || *ref.Revision > v2MaxSafeJSONInteger {
				return nil, nil, fmt.Errorf("%w: Brief source requires a positive safe integer revision", ErrInvalidV2AnalysisInput)
			}
			revVal = *ref.Revision
			cloned.Revision = &revVal
		case "ServicePolicy":
			if ref.Revision == nil || *ref.Revision < 1 || *ref.Revision > v2MaxSafeJSONInteger {
				return nil, nil, fmt.Errorf("%w: ServicePolicy source requires a positive safe integer revision", ErrInvalidV2AnalysisInput)
			}
			if ref.ID != serviceID || *ref.Revision != serviceRevision {
				return nil, nil, fmt.Errorf("%w: ServicePolicy reference must match bound Service ID and revision", ErrInvalidV2AnalysisInput)
			}
			revVal = *ref.Revision
			cloned.Revision = &revVal
		case "RequestFormField", "AddOn", "DesignerInstruction", "InternalNote", "File":
			if ref.Revision == nil || *ref.Revision < 1 || *ref.Revision > v2MaxSafeJSONInteger {
				return nil, nil, fmt.Errorf("%w: versioned source %s requires a positive safe integer revision", ErrInvalidV2AnalysisInput, ref.Kind)
			}
			revVal = *ref.Revision
			cloned.Revision = &revVal
		case "QuoteCalculation", "ScheduleCalculation":
			if ref.Revision != nil {
				return nil, nil, fmt.Errorf("%w: calculation source %s must omit revision", ErrInvalidV2AnalysisInput, ref.Kind)
			}
		default:
			return nil, nil, fmt.Errorf("%w: unsupported initial source kind %q", ErrInvalidV2AnalysisInput, ref.Kind)
		}
		if _, duplicate := revisions[key]; duplicate {
			return nil, nil, fmt.Errorf("%w: duplicate or conflicting source reference (%s, %s)", ErrInvalidV2AnalysisInput, ref.Kind, ref.ID)
		}
		revisions[key] = revVal
		out = append(out, cloned)
	}
	return out, revisions, nil
}
