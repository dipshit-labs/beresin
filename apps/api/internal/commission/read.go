package commission

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
)

type RunSummary struct {
	ID          uuid.UUID `json:"id"`
	Status      string    `json:"status"`
	Invalidated bool      `json:"invalidated"`
}

type InboxItem struct {
	ID                    uuid.UUID       `json:"id"`
	Status                string          `json:"status"`
	ServiceID             uuid.UUID       `json:"serviceId"`
	ServiceTitle          string          `json:"serviceTitle"`
	ClientName            string          `json:"clientName"`
	SubmittedAt           time.Time       `json:"submittedAt"`
	Analysis              RunSummary      `json:"analysis"`
	LatestProposalDecline json.RawMessage `json:"latestProposalDecline,omitempty"`
}

type Brief struct {
	Version           int                   `json:"version"`
	ClientName        string                `json:"clientName"`
	ClientEmail       string                `json:"clientEmail"`
	Description       string                `json:"description"`
	PreferredDeadline *string               `json:"preferredDeadline,omitempty"`
	Budget            *catalog.PricedAmount `json:"budget,omitempty"`
	SubmittedAt       time.Time             `json:"submittedAt"`
	Answers           []Answer              `json:"answers"`
	Attachments       []File                `json:"attachments"`
}

type commissionBrief struct {
	ID           uuid.UUID `json:"id"`
	Status       string    `json:"status"`
	ServiceTitle string    `json:"serviceTitle"`
	Brief        Brief     `json:"brief"`
}

type GuestCommission struct {
	commissionBrief
	Clarification         json.RawMessage `json:"clarification,omitempty"`
	ActiveProposalVersion json.RawMessage `json:"activeProposalVersion,omitempty"`
	Agreement             json.RawMessage `json:"agreement,omitempty"`
	Project               json.RawMessage `json:"project,omitempty"`
}

type DesignerCommission struct {
	commissionBrief
	ServiceID        uuid.UUID       `json:"serviceId"`
	Analysis         RunSummary      `json:"analysis"`
	Clarification    json.RawMessage `json:"clarification,omitempty"`
	Draft            json.RawMessage `json:"draft,omitempty"`
	ProposalVersions json.RawMessage `json:"proposalVersions"`
	Hold             json.RawMessage `json:"hold,omitempty"`
	Agreement        json.RawMessage `json:"agreement,omitempty"`
	ProjectID        *uuid.UUID      `json:"projectId,omitempty"`
}

const latestRunOrder = ` ORDER BY created_at DESC, id DESC LIMIT 1`

const latestRunJoin = `
	JOIN LATERAL (
		SELECT id, status, invalidated, candidate_recommendation, failure_code, failure_message FROM agent_runs
		WHERE commission_id = c.id AND workspace_id = c.workspace_id
		` + latestRunOrder + `
	) run ON TRUE
`

func (s *Store) ListInbox(ctx context.Context, workspaceID uuid.UUID) ([]InboxItem, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT c.id, c.status, c.service_id, c.service_title_snapshot, b.client_name,
		       r.submitted_at, run.id, run.status, run.invalidated, (
			SELECT jsonb_build_object('proposalVersionId', p.id, 'decline', `+declineJSON+`)
			FROM proposal_versions p WHERE p.commission_id = c.id AND p.status = 'Declined'
			ORDER BY p.declined_at DESC, p.version DESC LIMIT 1
		)
		FROM commissions c
		JOIN requests r ON r.commission_id = c.id
		JOIN briefs b ON b.commission_id = c.id
	`+latestRunJoin+`
		WHERE c.workspace_id = $1
		ORDER BY r.submitted_at DESC, c.id DESC
	`, workspaceID)
	if err != nil {
		return nil, fmt.Errorf("reading Designer Inbox: %w", err)
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (InboxItem, error) {
		var item InboxItem
		err := row.Scan(&item.ID, &item.Status, &item.ServiceID, &item.ServiceTitle, &item.ClientName,
			&item.SubmittedAt, &item.Analysis.ID, &item.Analysis.Status, &item.Analysis.Invalidated, &item.LatestProposalDecline)
		return item, err
	})
	if err != nil {
		return nil, fmt.Errorf("reading Inbox items: %w", err)
	}
	return items, nil
}

const briefReadColumns = `
	c.id, c.status, c.service_title_snapshot, b.id, b.version, b.client_name, b.client_email,
	b.description, to_char(b.preferred_deadline, 'YYYY-MM-DD'), b.budget_amount,
	b.budget_currency, b.submitted_at, b.answers
`

type briefRead struct {
	commissionBrief
	briefID        uuid.UUID
	budgetAmount   *int64
	budgetCurrency *string
}

func (r *briefRead) scanTargets() []any {
	return []any{
		&r.ID, &r.Status, &r.ServiceTitle, &r.briefID, &r.Brief.Version, &r.Brief.ClientName, &r.Brief.ClientEmail,
		&r.Brief.Description, &r.Brief.PreferredDeadline, &r.budgetAmount, &r.budgetCurrency,
		&r.Brief.SubmittedAt, &r.Brief.Answers,
	}
}

func completeBrief(ctx context.Context, tx pgx.Tx, result *briefRead) error {
	if result.budgetAmount != nil && result.budgetCurrency != nil {
		result.Brief.Budget = &catalog.PricedAmount{Amount: *result.budgetAmount, Currency: *result.budgetCurrency}
	}
	rows, err := tx.Query(ctx, `
		SELECT f.id, f.file_name, f.content_type, f.size_bytes
		FROM brief_attachments a JOIN file_uploads f ON f.id = a.file_id
		WHERE a.brief_id = $1 ORDER BY a.position
	`, result.briefID)
	if err != nil {
		return fmt.Errorf("reading Brief attachments: %w", err)
	}
	result.Brief.Attachments, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (File, error) {
		var file File
		err := row.Scan(&file.ID, &file.FileName, &file.ContentType, &file.SizeBytes)
		return file, err
	})
	if err != nil {
		return fmt.Errorf("reading attachment metadata: %w", err)
	}
	return nil
}

func (s *Store) ReadDesignerCommission(ctx context.Context, workspaceID, id uuid.UUID) (DesignerCommission, error) {
	tx, err := s.beginCommissionRead(ctx, id, &workspaceID)
	if err != nil {
		return DesignerCommission{}, fmt.Errorf("starting Designer Commission read: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var brief briefRead
	var result DesignerCommission
	destinations := append(brief.scanTargets(), &result.ServiceID, &result.Analysis.ID,
		&result.Analysis.Status, &result.Analysis.Invalidated, &result.Clarification, &result.Draft)
	err = tx.QueryRow(ctx, `
		SELECT `+briefReadColumns+`, c.service_id, run.id, run.status, run.invalidated,
			CASE WHEN cl.id IS NOT NULL THEN `+clarificationJSON+` END,
			CASE WHEN d.commission_id IS NOT NULL THEN jsonb_build_object(
				'revision', d.revision, 'terms', d.terms, 'validityHours', d.validity_hours
			) || CASE WHEN d.ai_snapshot IS NOT NULL THEN jsonb_build_object(
				'aiSnapshot', d.ai_snapshot || jsonb_build_object('runId', d.ai_snapshot_run_id)
			) ELSE '{}'::jsonb END END
		FROM commissions c JOIN briefs b ON b.commission_id = c.id
	`+latestRunJoin+`
		LEFT JOIN clarifications cl ON cl.commission_id = c.id
		LEFT JOIN drafts d ON d.commission_id = c.id
		WHERE c.workspace_id = $1 AND c.id = $2
	`, workspaceID, id).Scan(destinations...)
	if errors.Is(err, pgx.ErrNoRows) {
		return DesignerCommission{}, ErrNotFound
	}
	if err != nil {
		return DesignerCommission{}, fmt.Errorf("reading Designer Commission: %w", err)
	}
	if err := completeBrief(ctx, tx, &brief); err != nil {
		return DesignerCommission{}, err
	}
	result.commissionBrief = brief.commissionBrief
	if err := tx.QueryRow(ctx, `
		SELECT COALESCE(jsonb_agg(`+proposalJSON+` ORDER BY p.version DESC), '[]'::jsonb),
		    (SELECT jsonb_build_object(
		        'id', h.id, 'proposalVersionId', h.proposal_version_id, 'status', h.status,
		        'startDate', h.start_date, 'deliveryDate', h.delivery_date, 'expiresAt', h.expires_at)
		     FROM holds h WHERE h.commission_id = $1)
		FROM proposal_versions p WHERE p.commission_id = $1
	`, id).Scan(&result.ProposalVersions, &result.Hold); err != nil {
		return DesignerCommission{}, fmt.Errorf("reading Commission Proposal Versions and Hold: %w", err)
	}
	if hasAgreement(brief.Status) {
		projectID, agreement, _, err := readAgreedCommission(ctx, tx, id)
		if err != nil {
			return DesignerCommission{}, err
		}
		result.ProjectID, result.Agreement = &projectID, agreement
	}
	return result, tx.Commit(ctx)
}

func (s *Store) ReadGuestCommission(ctx context.Context, id uuid.UUID) (GuestCommission, error) {
	tx, err := s.beginCommissionRead(ctx, id, nil)
	if err != nil {
		return GuestCommission{}, fmt.Errorf("starting Guest Client Commission read: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var brief briefRead
	err = tx.QueryRow(ctx, `
		SELECT `+briefReadColumns+`
		FROM commissions c JOIN briefs b ON b.commission_id = c.id
		WHERE c.id = $1
	`, id).Scan(brief.scanTargets()...)
	if errors.Is(err, pgx.ErrNoRows) {
		return GuestCommission{}, ErrNotFound
	}
	if err != nil {
		return GuestCommission{}, fmt.Errorf("reading Guest Client Commission: %w", err)
	}
	if err := completeBrief(ctx, tx, &brief); err != nil {
		return GuestCommission{}, err
	}
	result := GuestCommission{commissionBrief: brief.commissionBrief}
	result.Clarification, err = readClarification(ctx, tx, id)
	if err != nil {
		return GuestCommission{}, err
	}
	if brief.Status == "Open" {
		err := tx.QueryRow(ctx, `SELECT `+proposalJSON+` FROM proposal_versions p
			WHERE p.commission_id = $1 AND p.status = 'Valid'`, id).Scan(&result.ActiveProposalVersion)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return GuestCommission{}, err
		}
	}
	if hasAgreement(brief.Status) {
		_, result.Agreement, result.Project, err = readAgreedCommission(ctx, tx, id)
		if err != nil {
			return GuestCommission{}, err
		}
	}
	return result, tx.Commit(ctx)
}

// Lock the Commission while applying lazy expiry and reading the resulting state.
func (s *Store) beginCommissionRead(ctx context.Context, id uuid.UUID, workspaceID *uuid.UUID) (pgx.Tx, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	_, err = lockCommission(ctx, tx, id, workspaceID)
	if err == nil {
		var now time.Time
		now, err = databaseTime(ctx, tx)
		if err == nil {
			err = expireProposals(ctx, tx, id, now)
		}
	}
	if err != nil {
		_ = tx.Rollback(ctx)
		return nil, err
	}
	return tx, nil
}

func hasAgreement(status string) bool {
	return status == "Agreed" || status == "Completed"
}

// readAgreedCommission reads the existing Agreement and client-visible Project. Proposal
// and Project writes live in their own modules and never change the saved original Brief.
func readAgreedCommission(ctx context.Context, tx pgx.Tx, id uuid.UUID) (uuid.UUID, json.RawMessage, json.RawMessage, error) {
	var projectID uuid.UUID
	var agreement, project json.RawMessage
	err := tx.QueryRow(ctx, `
		SELECT p.id,
			jsonb_build_object(
				'id', a.id, 'commissionId', a.commission_id, 'proposalVersionId', a.proposal_version_id,
				'terms', a.terms, 'acceptedAt', a.accepted_at
			),
			jsonb_strip_nulls(jsonb_build_object(
				'id', p.id, 'commissionId', p.commission_id, 'status', p.status, 'currentTerms', p.current_terms,
				'usedRevisions', p.used_revisions,
				'revisionLimitReached', p.used_revisions >= (p.current_terms->>'includedRevisions')::numeric,
				'milestones', COALESCE((
					SELECT jsonb_agg(jsonb_build_object('id', m.id, 'label', m.label, 'status', m.status) ORDER BY m.position)
					FROM milestones m WHERE m.project_id = p.id
				), '[]'::jsonb),
				'workVersions', '[]'::jsonb, 'changeOffers', '[]'::jsonb,
				'finalDelivery', (
					SELECT jsonb_build_object(
						'id', d.id, 'status', d.status, 'note', d.note, 'submittedAt', d.submitted_at,
						'acceptedAt', d.accepted_at, 'files', (
							SELECT jsonb_agg(jsonb_build_object(
								'id', f.id, 'fileName', f.file_name, 'contentType', f.content_type, 'sizeBytes', f.size_bytes
							) ORDER BY df.position)
							FROM final_delivery_files df JOIN file_uploads f ON f.id = df.file_id
							WHERE df.final_delivery_id = d.id AND f.project_id = p.id AND f.workspace_id = p.workspace_id
							  AND f.scope = 'project_file' AND f.status = 'Claimed' AND NOT f.is_public
						)
					)
					FROM final_deliveries d WHERE d.project_id = p.id ORDER BY d.submitted_at DESC, d.id DESC LIMIT 1
				)
			))
		FROM agreements a JOIN projects p ON p.agreement_id = a.id AND p.commission_id = a.commission_id
		WHERE a.commission_id = $1
	`, id).Scan(&projectID, &agreement, &project)
	if err != nil {
		return uuid.Nil, nil, nil, fmt.Errorf("reading existing Agreement and Project: %w", err)
	}
	return projectID, agreement, project, nil
}
