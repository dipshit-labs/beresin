package commission

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const (
	defaultValidityHours = 72
	maxMoney             = 9007199254740991
)

var currencyPattern = regexp.MustCompile("^[A-Z]{3}$")

type DraftTerms struct {
	Amount             *int64    `json:"amount,omitempty"`
	Currency           string    `json:"currency"`
	Scope              *string   `json:"scope,omitempty"`
	UsageRights        *string   `json:"usageRights,omitempty"`
	UsageRightsTerms   *string   `json:"usageRightsTerms,omitempty"`
	IncludedRevisions  *int64    `json:"includedRevisions,omitempty"`
	ExtraRevisionPrice *int64    `json:"extraRevisionPrice,omitempty"`
	Deliverables       *[]string `json:"deliverables,omitempty"`
	MilestoneLabels    *[]string `json:"milestoneLabels,omitempty"`
	Terms              *string   `json:"terms,omitempty"`
	StartDate          *string   `json:"startDate,omitempty"`
	DeliveryDate       *string   `json:"deliveryDate,omitempty"`
}

func (t DraftTerms) validate(sending bool) error {
	if !currencyPattern.MatchString(t.Currency) {
		return &InvalidField{"/terms/currency", "must be a three-letter uppercase currency code"}
	}
	for _, field := range []struct {
		name  string
		value *int64
	}{
		{"amount", t.Amount}, {"extraRevisionPrice", t.ExtraRevisionPrice},
	} {
		if field.value != nil && (*field.value < 0 || *field.value > maxMoney) {
			return &InvalidField{"/terms/" + field.name, "must be a nonnegative supported monetary amount"}
		}
	}
	if t.IncludedRevisions != nil && (*t.IncludedRevisions < 0 || *t.IncludedRevisions > math.MaxInt32) {
		return &InvalidField{"/terms/includedRevisions", "must be a nonnegative 32-bit integer"}
	}
	if t.UsageRights != nil && *t.UsageRights != "Personal" && *t.UsageRights != "Commercial" {
		return &InvalidField{"/terms/usageRights", "must be Personal or Commercial"}
	}
	for _, field := range []struct {
		name  string
		value *string
	}{
		{"scope", t.Scope}, {"usageRightsTerms", t.UsageRightsTerms},
	} {
		if field.value != nil && strings.TrimSpace(*field.value) == "" {
			return &InvalidField{"/terms/" + field.name, "must contain text"}
		}
	}
	for _, field := range []struct {
		name  string
		value *[]string
	}{
		{"deliverables", t.Deliverables}, {"milestoneLabels", t.MilestoneLabels},
	} {
		if field.value != nil {
			for _, value := range *field.value {
				if strings.TrimSpace(value) == "" {
					return &InvalidField{"/terms/" + field.name, "items must contain text"}
				}
			}
		}
	}
	for _, field := range []struct {
		name  string
		value *string
	}{
		{"startDate", t.StartDate}, {"deliveryDate", t.DeliveryDate},
	} {
		if field.value != nil {
			date, err := time.Parse(time.DateOnly, *field.value)
			if err != nil || date.Year() < 1 {
				return &InvalidField{"/terms/" + field.name, "must be a valid calendar date"}
			}
		}
	}
	if t.StartDate != nil && t.DeliveryDate != nil && *t.DeliveryDate < *t.StartDate {
		return &InvalidField{"/terms/deliveryDate", "must be on or after the start date"}
	}
	if sending {
		if t.Amount == nil || t.Scope == nil || t.UsageRights == nil || t.IncludedRevisions == nil ||
			t.Deliverables == nil || t.MilestoneLabels == nil || t.Terms == nil {
			return &InvalidField{"/terms", "complete the offer terms before sending"}
		}
		if (t.StartDate == nil) != (t.DeliveryDate == nil) {
			return &InvalidField{"/terms", "a dated offer requires both a start and a delivery date"}
		}
	}
	return nil
}

type Draft struct {
	Revision      int32           `json:"revision"`
	Terms         DraftTerms      `json:"terms"`
	ValidityHours int32           `json:"validityHours"`
	AISnapshot    json.RawMessage `json:"aiSnapshot,omitempty"`
}

// A Draft may retain its original snapshot after a newer Analysis Run starts.
const legacyDraftHasSnapshot = `d.ai_snapshot IS NOT NULL AND NOT EXISTS (
	SELECT 1 FROM public.agent_commands cmd
	WHERE cmd.run_id = d.ai_snapshot_run_id AND cmd.schema_version = 2
)`

func readDraft(ctx context.Context, tx pgx.Tx, id uuid.UUID) (Draft, error) {
	var d Draft
	err := tx.QueryRow(ctx, `
		SELECT d.revision, d.terms, d.validity_hours,
		       CASE WHEN `+legacyDraftHasSnapshot+`
		            THEN d.ai_snapshot || jsonb_build_object('runId', d.ai_snapshot_run_id) END
		FROM drafts d WHERE d.commission_id = $1
	`, id).Scan(&d.Revision, &d.Terms, &d.ValidityHours, &d.AISnapshot)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return d, err
}

func (s *Store) SaveDraft(ctx context.Context, workspaceID, id uuid.UUID, revision int32, terms DraftTerms, hours *int32) (Draft, error) {
	if err := terms.validate(false); err != nil {
		return Draft{}, err
	}
	if hours != nil && *hours < 1 {
		return Draft{}, &InvalidField{"/validityHours", "must be at least one hour"}
	}
	return s.updateDraft(ctx, workspaceID, id, revision, func(_ pgx.Tx, d *Draft, currency string) error {
		if terms.Currency != currency {
			return errDraftCurrency
		}
		d.Terms = terms
		if hours != nil {
			d.ValidityHours = *hours
		}
		return nil
	})
}

func (s *Store) updateDraft(ctx context.Context, workspaceID, id uuid.UUID, revision int32,
	edit func(pgx.Tx, *Draft, string) error) (Draft, error) {
	var d Draft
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
		d, err = readDraft(ctx, tx, id)
		if err != nil {
			return err
		}
		if revision != d.Revision {
			return errStaleDraft
		}
		if d.ValidityHours == 0 {
			d.ValidityHours = defaultValidityHours
		}
		if err := edit(tx, &d, settings.currency); err != nil {
			return err
		}
		d.Revision++
		_, err = tx.Exec(ctx, `
			INSERT INTO drafts (commission_id, revision, terms, validity_hours) VALUES ($1, $2, $3, $4)
			ON CONFLICT (commission_id) DO UPDATE
			SET revision = excluded.revision, terms = excluded.terms, validity_hours = excluded.validity_hours,
			    updated_at = clock_timestamp()
		`, id, d.Revision, d.Terms, d.ValidityHours)
		return err
	})
	return d, err
}
