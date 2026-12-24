package commission

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type Capacity struct {
	OverlappingProjects int `json:"overlappingProjects"`
	OverlappingHolds    int `json:"overlappingHolds"`
	SoftLimit           int `json:"softLimit"`
}

func (c *Capacity) Error() string { return "Review current Capacity and confirm before sending." }

const declineJSON = `jsonb_strip_nulls(jsonb_build_object(
	'decision', p.decline_decision, 'note', p.decline_note, 'declinedAt', p.declined_at))`

const proposalJSON = `jsonb_build_object('id', p.id, 'version', p.version, 'status', p.status,
	'terms', p.terms, 'sentAt', p.sent_at, 'expiresAt', p.expires_at)
	|| CASE WHEN p.status = 'Declined' THEN jsonb_build_object('decline', ` + declineJSON + `) ELSE '{}'::jsonb END`

func readProposal(ctx context.Context, tx pgx.Tx, id uuid.UUID) (json.RawMessage, error) {
	var result json.RawMessage
	err := tx.QueryRow(ctx, `SELECT `+proposalJSON+` FROM proposal_versions p WHERE p.id = $1`, id).Scan(&result)
	return result, err
}

func expireProposals(ctx context.Context, tx pgx.Tx, id uuid.UUID, now time.Time) error {
	_, err := tx.Exec(ctx, `
		WITH expired AS (
			UPDATE proposal_versions SET status = 'Expired'
			WHERE commission_id = $1 AND status = 'Valid' AND expires_at <= $2 RETURNING id
		)
		UPDATE holds SET status = 'Released', updated_at = $2
		WHERE commission_id = $1 AND status = 'Active' AND proposal_version_id IN (SELECT id FROM expired)
	`, id, now)
	return err
}

// SweepExpiredProposals sweeps a bounded batch. Commission locks serialize expiry with decisions.
func (s *Store) SweepExpiredProposals(ctx context.Context) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		now, err := databaseTime(ctx, tx)
		if err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `
			SELECT c.id FROM proposal_versions p JOIN commissions c ON c.id = p.commission_id
			WHERE p.status = 'Valid' AND p.expires_at <= $1
			ORDER BY p.expires_at, c.id LIMIT 100 FOR UPDATE OF c SKIP LOCKED
		`, now)
		if err != nil {
			return err
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
		if err != nil {
			return err
		}
		for _, id := range ids {
			if err := expireProposals(ctx, tx, id, now); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Store) SendProposal(ctx context.Context, workspaceID, id uuid.UUID, revision int32, confirmed bool) (json.RawMessage, error) {
	var result json.RawMessage
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		settings, err := lockWorkspaceOffers(ctx, tx, workspaceID)
		if err != nil {
			return err
		}
		c, err := lockCommission(ctx, tx, id, &workspaceID)
		if err != nil {
			return err
		}
		if c.status != "Open" {
			return errNotOpen
		}
		d, err := readDraft(ctx, tx, id)
		if err != nil {
			return err
		}
		if d.Revision == 0 || d.Revision != revision {
			return errStaleDraft
		}
		if d.Terms.Currency != settings.currency {
			return errDraftCurrency
		}
		if err := d.Terms.validate(true); err != nil {
			return err
		}

		now, err := databaseTime(ctx, tx)
		if err != nil {
			return err
		}
		expires := now.AddDate(0, 0, int(d.ValidityHours)/24).Add(time.Duration(d.ValidityHours%24) * time.Hour)
		if expires.Year() > 9999 {
			return &InvalidField{"/validityHours", "the expiry must be a representable date"}
		}
		if err := expireProposals(ctx, tx, id, now); err != nil {
			return err
		}
		if err := checkCapacity(ctx, tx, workspaceID, id, d.Terms, now, settings.softLimit, confirmed); err != nil {
			return err
		}
		versionID, err := issueProposal(ctx, tx, workspaceID, id, d.Terms, now, expires)
		if err != nil {
			return err
		}
		if _, err := bypassPendingClarification(ctx, tx, id); err != nil {
			return err
		}
		if err := invalidateAnalysis(ctx, tx, id); err != nil {
			return err
		}
		result, err = readProposal(ctx, tx, versionID)
		return err
	})
	return result, err
}

func checkCapacity(ctx context.Context, tx pgx.Tx, workspaceID, id uuid.UUID, terms DraftTerms, now time.Time,
	softLimit *int, confirmed bool) error {
	if terms.StartDate == nil || softLimit == nil {
		return nil
	}
	counts := Capacity{SoftLimit: *softLimit}
	err := tx.QueryRow(ctx, `
		SELECT
		    (SELECT count(*) FROM projects WHERE workspace_id = $1 AND status <> 'Completed'
		        AND start_date <= $4::date AND delivery_date >= $3::date),
		    (SELECT count(*) FROM holds WHERE workspace_id = $1 AND commission_id <> $2 AND status = 'Active'
		        AND start_date <= $4::date AND delivery_date >= $3::date AND expires_at > $5)
	`, workspaceID, id, terms.StartDate, terms.DeliveryDate, now).Scan(&counts.OverlappingProjects, &counts.OverlappingHolds)
	if err != nil {
		return err
	}
	if !confirmed && counts.OverlappingProjects+counts.OverlappingHolds > counts.SoftLimit {
		return &counts
	}
	return nil
}

func issueProposal(ctx context.Context, tx pgx.Tx, workspaceID, id uuid.UUID, terms DraftTerms, now, expires time.Time) (uuid.UUID, error) {
	if _, err := tx.Exec(ctx, `
		UPDATE proposal_versions SET status = 'Superseded' WHERE commission_id = $1 AND status = 'Valid'
	`, id); err != nil {
		return uuid.Nil, err
	}
	versionID := uuid.New()
	if _, err := tx.Exec(ctx, `
		INSERT INTO proposal_versions (id, commission_id, version, terms, sent_at, expires_at)
		SELECT $1, $2, COALESCE(max(version), 0) + 1, $3, $4, $5
		FROM proposal_versions WHERE commission_id = $2
	`, versionID, id, terms, now, expires); err != nil {
		return uuid.Nil, err
	}
	if terms.StartDate == nil {
		_, err := tx.Exec(ctx, `UPDATE holds SET status = 'Released', updated_at = $2
			WHERE commission_id = $1 AND status = 'Active'`, id, now)
		return versionID, err
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO holds (id, commission_id, workspace_id, proposal_version_id, status, start_date, delivery_date, expires_at, updated_at)
		VALUES ($1, $2, $3, $4, 'Active', $5::date, $6::date, $7, $8)
		ON CONFLICT (commission_id) DO UPDATE SET proposal_version_id = excluded.proposal_version_id,
		    status = 'Active', start_date = excluded.start_date, delivery_date = excluded.delivery_date,
		    expires_at = excluded.expires_at, updated_at = excluded.updated_at
	`, uuid.New(), id, workspaceID, versionID, terms.StartDate, terms.DeliveryDate, expires, now)
	return versionID, err
}

type lockedProposal struct {
	status  string
	terms   json.RawMessage
	expires time.Time
}

func lockProposal(ctx context.Context, tx pgx.Tx, id, versionID uuid.UUID) (lockedProposal, error) {
	var p lockedProposal
	err := tx.QueryRow(ctx, `SELECT status, terms, expires_at FROM proposal_versions
		WHERE commission_id = $1 AND id = $2 FOR UPDATE`, id, versionID).Scan(&p.status, &p.terms, &p.expires)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrNotFound
	}
	return p, err
}

func (s *Store) decideProposal(ctx context.Context, guest GuestAccess, versionID uuid.UUID, repeatAccept bool,
	decide func(pgx.Tx, lockedCommission, lockedProposal, time.Time) error) error {
	id := guest.CommissionID
	var rejection error
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		c, err := lockGuestCommission(ctx, tx, guest)
		if err != nil {
			return err
		}
		p, err := lockProposal(ctx, tx, id, versionID)
		if err != nil {
			return err
		}
		now, err := databaseTime(ctx, tx)
		if err != nil {
			return err
		}
		if err := expireProposals(ctx, tx, id, now); err != nil {
			return err
		}
		if repeatAccept && p.status == "Accepted" && hasAgreement(c.status) {
			return decide(tx, c, p, now)
		}
		if c.status != "Open" || p.status != "Valid" || !now.Before(p.expires) {
			// Commit lazy expiry before reporting the rejected decision.
			rejection = errInvalidProposal
			return nil
		}
		return decide(tx, c, p, now)
	})
	if err != nil {
		return err
	}
	return rejection
}

func (s *Store) DeclineProposal(ctx context.Context, guest GuestAccess, versionID uuid.UUID, decision string, note *string) (json.RawMessage, error) {
	id := guest.CommissionID
	if decision != "Decline" && decision != "RequestChanges" {
		return nil, &InvalidField{"/decision", "must be Decline or RequestChanges"}
	}
	if (decision == "RequestChanges" && note == nil) ||
		(note != nil && (strings.TrimSpace(*note) == "" || utf8.RuneCountInString(*note) > 1000)) {
		return nil, &InvalidField{"/note", "provide a note of 1 to 1000 characters"}
	}
	var result json.RawMessage
	err := s.decideProposal(ctx, guest, versionID, false, func(tx pgx.Tx, _ lockedCommission, _ lockedProposal, now time.Time) error {
		if _, err := tx.Exec(ctx, `UPDATE proposal_versions SET status = 'Declined', decline_decision = $2,
			decline_note = $3, declined_at = $4 WHERE id = $1`, versionID, decision, note, now); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE holds SET status = 'Released', updated_at = $3
			WHERE commission_id = $1 AND proposal_version_id = $2 AND status = 'Active'`, id, versionID, now); err != nil {
			return err
		}
		var err error
		result, err = readProposal(ctx, tx, versionID)
		return err
	})
	return result, err
}

type ProposalAcceptance struct {
	Agreement json.RawMessage `json:"agreement"`
	Project   json.RawMessage `json:"project"`
}

func (s *Store) AcceptProposal(ctx context.Context, guest GuestAccess, versionID uuid.UUID) (ProposalAcceptance, error) {
	id := guest.CommissionID
	var result ProposalAcceptance
	err := s.decideProposal(ctx, guest, versionID, true, func(tx pgx.Tx, c lockedCommission, p lockedProposal, now time.Time) error {
		if p.status == "Valid" {
			if err := acceptProposal(ctx, tx, c.workspaceID, id, versionID, p, now); err != nil {
				return err
			}
		}
		var err error
		result.Agreement, result.Project, err = readAgreedCommission(ctx, tx, id)
		return err
	})
	return result, err
}

func acceptProposal(ctx context.Context, tx pgx.Tx, workspaceID, id, versionID uuid.UUID, p lockedProposal, now time.Time) error {
	var terms DraftTerms
	if err := json.Unmarshal(p.terms, &terms); err != nil {
		return err
	}
	if terms.StartDate != nil {
		updated, err := tx.Exec(ctx, `
			UPDATE holds SET status = 'Locked', updated_at = $3
			WHERE commission_id = $1 AND proposal_version_id = $2 AND status = 'Active'
			  AND expires_at > $3 AND expires_at = $4 AND start_date = $5::date AND delivery_date = $6::date
		`, id, versionID, now, p.expires, terms.StartDate, terms.DeliveryDate)
		if err != nil {
			return err
		}
		if updated.RowsAffected() != 1 {
			return errInvalidProposal
		}
	}
	agreementID, projectID := uuid.New(), uuid.New()
	if _, err := tx.Exec(ctx, `
		INSERT INTO agreements (id, commission_id, proposal_version_id, terms, accepted_at) VALUES ($1, $2, $3, $4, $5)
	`, agreementID, id, versionID, p.terms, now); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO projects (id, commission_id, workspace_id, agreement_id, current_terms, start_date, delivery_date, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8, $8)
	`, projectID, id, workspaceID, agreementID, p.terms, terms.StartDate, terms.DeliveryDate, now); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO milestones (id, project_id, label, position)
		SELECT gen_random_uuid(), $1, label, position - 1
		FROM jsonb_array_elements_text($2::jsonb->'milestoneLabels') WITH ORDINALITY AS m(label, position)
	`, projectID, p.terms); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE proposal_versions SET status = 'Accepted' WHERE id = $1`, versionID); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE commissions SET status = 'Agreed', updated_at = $2 WHERE id = $1`, id, now)
	return err
}
