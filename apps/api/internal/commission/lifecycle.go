package commission

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type Conflict struct {
	Code    string
	Message string
}

func (e *Conflict) Error() string { return e.Message }

var (
	errNotOpen         = &Conflict{"commission_not_open", "This Commission is no longer Open."}
	errStaleDraft      = &Conflict{"stale_draft", "Reload and review the current Draft."}
	errDraftCurrency   = &Conflict{"draft_currency_mismatch", "Save the Draft with prices entered in the current Workspace currency."}
	errInvalidProposal = &Conflict{"proposal_version_not_valid", "Reload the Commission to see the current offer."}
)

type lockedCommission struct {
	workspaceID uuid.UUID
	status      string
}

func lockCommission(ctx context.Context, tx pgx.Tx, id uuid.UUID, workspaceID *uuid.UUID) (lockedCommission, error) {
	var c lockedCommission
	err := tx.QueryRow(ctx, `
		SELECT workspace_id, status FROM commissions
		WHERE id = $1 AND ($2::uuid IS NULL OR workspace_id = $2)
		FOR UPDATE
	`, id, workspaceID).Scan(&c.workspaceID, &c.status)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrNotFound
	}
	return c, err
}

type workspaceOfferSettings struct {
	currency  string
	softLimit *int
}

func lockWorkspaceOffers(ctx context.Context, tx pgx.Tx, id uuid.UUID) (workspaceOfferSettings, error) {
	// Serialize capacity checks and Hold creation across Commissions in a Workspace.
	var settings workspaceOfferSettings
	err := tx.QueryRow(ctx, `
		SELECT currency, capacity_soft_limit FROM workspaces WHERE id = $1 FOR NO KEY UPDATE
	`, id).Scan(&settings.currency, &settings.softLimit)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrNotFound
	}
	return settings, err
}

func databaseTime(ctx context.Context, tx pgx.Tx) (time.Time, error) {
	var now time.Time
	err := tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now)
	return now.UTC(), err
}

func invalidateAnalysis(ctx context.Context, tx pgx.Tx, id uuid.UUID) error {
	_, err := tx.Exec(ctx, `UPDATE agent_runs SET invalidated = true, updated_at = clock_timestamp()
		WHERE commission_id = $1 AND NOT invalidated`, id)
	return err
}

func bypassPendingClarification(ctx context.Context, tx pgx.Tx, id uuid.UUID) (bool, error) {
	updated, err := tx.Exec(ctx, `
		UPDATE clarifications SET status = 'Bypassed', bypassed_at = clock_timestamp()
		WHERE commission_id = $1 AND status = 'Pending'
	`, id)
	return updated.RowsAffected() != 0, err
}

const clarificationJSON = `jsonb_strip_nulls(jsonb_build_object(
	'id', cl.id, 'status', cl.status, 'askedAt', cl.asked_at, 'questions', cl.questions,
	'answeredAt', cl.answered_at, 'answers', cl.answers))`

func readClarification(ctx context.Context, tx pgx.Tx, id uuid.UUID) (json.RawMessage, error) {
	var result json.RawMessage
	err := tx.QueryRow(ctx, `
		SELECT `+clarificationJSON+`
		FROM clarifications cl
		WHERE cl.commission_id = $1
		  AND NOT EXISTS (
			  SELECT 1 FROM public.agent_commands cmd
			  WHERE cmd.run_id = cl.run_id AND cmd.schema_version = 2
		  )
	`, id).Scan(&result)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return result, err
}

func (s *Store) Close(ctx context.Context, workspaceID, id uuid.UUID) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		c, err := lockCommission(ctx, tx, id, &workspaceID)
		if err != nil {
			return err
		}
		if c.status != "Open" {
			return errNotOpen
		}
		now, err := databaseTime(ctx, tx)
		if err != nil {
			return err
		}
		if err := expireProposals(ctx, tx, id, now); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE proposal_versions SET status = 'Superseded'
			WHERE commission_id = $1 AND status = 'Valid'`, id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE holds SET status = 'Released', updated_at = $2
			WHERE commission_id = $1 AND status = 'Active'`, id, now); err != nil {
			return err
		}
		if _, err := bypassPendingClarification(ctx, tx, id); err != nil {
			return err
		}
		if err := invalidateAnalysis(ctx, tx, id); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE commissions SET status = 'Closed', closed_at = $2, updated_at = $2 WHERE id = $1`, id, now)
		return err
	})
}
