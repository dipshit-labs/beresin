package commission

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type ChangeOfferTerms struct {
	Amount       *int64  `json:"amount,omitempty"`
	Scope        *string `json:"scope,omitempty"`
	DeliveryDate *string `json:"deliveryDate,omitempty"`
}

var (
	errChangeOfferPending = &Conflict{"change_offer_pending", "A Change Offer is already pending for this Project."}
	errChangeOfferDecided = &Conflict{"change_offer_not_pending", "The Change Offer has already been decided."}
)

func (s *Store) SendChangeOffer(ctx context.Context, access ProjectAccess, terms ChangeOfferTerms) (json.RawMessage, error) {
	if terms.Amount != nil && (*terms.Amount < 0 || *terms.Amount > maxMoney) {
		return nil, &InvalidField{"/amount", "must be a nonnegative supported monetary amount"}
	}
	if terms.DeliveryDate != nil {
		date, err := time.Parse(time.DateOnly, *terms.DeliveryDate)
		if err != nil || date.Year() < 1 {
			return nil, &InvalidField{"/deliveryDate", "must be a valid calendar date"}
		}
	}
	return editProject(ctx, s, access, func(tx pgx.Tx, p lockedProject) (json.RawMessage, error) {
		if err := p.requireActive(); err != nil {
			return nil, err
		}
		if terms.DeliveryDate != nil {
			var dateValid bool
			if err := tx.QueryRow(ctx, `SELECT start_date IS NULL OR $2::date >= start_date FROM projects WHERE id = $1`,
				p.id, terms.DeliveryDate).Scan(&dateValid); err != nil {
				return nil, err
			}
			if !dateValid {
				return nil, &InvalidField{"/deliveryDate", "must be on or after the Project start date"}
			}
		}
		var result json.RawMessage
		err := tx.QueryRow(ctx, `INSERT INTO change_offers AS o (id, project_id, proposed_terms, sent_at) VALUES ($1, $2, $3, clock_timestamp())
			ON CONFLICT (project_id) WHERE status = 'Pending' DO NOTHING
			RETURNING `+changeOfferJSON, uuid.New(), p.id, terms).Scan(&result)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, errChangeOfferPending
		}
		return result, err
	})
}

func (s *Store) DecideChangeOffer(ctx context.Context, access ProjectAccess, id uuid.UUID, accept bool) (json.RawMessage, error) {
	access.lockCapacity = accept
	return editProject(ctx, s, access, func(tx pgx.Tx, p lockedProject) (json.RawMessage, error) {
		if err := p.requireActive(); err != nil {
			return nil, err
		}
		var status string
		var proposed json.RawMessage
		err := tx.QueryRow(ctx, `SELECT status, proposed_terms FROM change_offers WHERE id = $1 AND project_id = $2`,
			id, p.id).Scan(&status, &proposed)
		if err != nil {
			return nil, projectMissing(err)
		}
		if status != "Pending" {
			return nil, errChangeOfferDecided
		}
		status = "Declined"
		if accept {
			status = "Accepted"
			if _, err := tx.Exec(ctx, `
				UPDATE projects
				SET current_terms = current_terms || $2::jsonb,
				    delivery_date = COALESCE(($2::jsonb->>'deliveryDate')::date, delivery_date),
				    updated_at = clock_timestamp()
				WHERE id = $1
			`, p.id, proposed); err != nil {
				return nil, err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE change_offers SET status = $2, decided_at = clock_timestamp() WHERE id = $1`, id, status); err != nil {
			return nil, err
		}
		return readProject(ctx, tx, p.id, nil)
	})
}
