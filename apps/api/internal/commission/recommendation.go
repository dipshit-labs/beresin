package commission

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type analysisResult struct {
	Recommendation json.RawMessage `json:"recommendation"`
	Quote          json.RawMessage `json:"quote"`
	Schedule       json.RawMessage `json:"schedule"`
	Unknowns       json.RawMessage `json:"unknowns"`
	Warnings       json.RawMessage `json:"warnings"`
}

func (r analysisResult) terms() (DraftTerms, error) {
	var recommendation struct {
		Scope struct {
			Description  string
			Deliverables []string
		}
		UsageRights struct {
			Kind  string
			Terms *string
		}
		Revisions struct {
			Included int64  `json:"includedRevisions"`
			Extra    *int64 `json:"extraRevisionPrice"`
		}
		MilestoneLabels    []string
		ServicePolicyTerms *string
	}
	var quote struct {
		Currency          string
		BaseAmount        int64
		AddOns            []struct{ Amount int64 }
		UsageRightsAmount *int64
		RushFeeAmount     int64
		TotalAmount       *int64
	}
	var schedule struct{ ProposedStartDate, ProposedDeliveryDate string }
	if err := json.Unmarshal(r.Recommendation, &recommendation); err != nil {
		return DraftTerms{}, err
	}
	if err := json.Unmarshal(r.Quote, &quote); err != nil {
		return DraftTerms{}, err
	}
	if err := json.Unmarshal(r.Schedule, &schedule); err != nil {
		return DraftTerms{}, err
	}
	if quote.TotalAmount != nil {
		total := quote.BaseAmount + quote.RushFeeAmount
		if quote.UsageRightsAmount != nil {
			total += *quote.UsageRightsAmount
		}
		for _, addon := range quote.AddOns {
			total += addon.Amount
			if total > maxMoney {
				break
			}
		}
		if total != *quote.TotalAmount {
			return DraftTerms{}, errors.New("quote total does not match its components")
		}
	}
	terms := DraftTerms{
		Amount: quote.TotalAmount, Currency: quote.Currency,
		Scope: &recommendation.Scope.Description, UsageRightsTerms: recommendation.UsageRights.Terms,
		IncludedRevisions: &recommendation.Revisions.Included, ExtraRevisionPrice: recommendation.Revisions.Extra,
		Deliverables: &recommendation.Scope.Deliverables, MilestoneLabels: &recommendation.MilestoneLabels,
		Terms: recommendation.ServicePolicyTerms, StartDate: &schedule.ProposedStartDate, DeliveryDate: &schedule.ProposedDeliveryDate,
	}
	if recommendation.UsageRights.Kind != "Unknown" {
		terms.UsageRights = &recommendation.UsageRights.Kind
	}
	return terms, terms.validate(false)
}

func (s *Store) ApplyRecommendation(ctx context.Context, workspaceID, id, runID uuid.UUID, revision int32) (Draft, error) {
	return s.updateDraft(ctx, workspaceID, id, revision, func(tx pgx.Tx, d *Draft, currency string) error {
		if d.Terms.Currency != currency {
			return errDraftCurrency
		}
		var candidate *analysisResult
		err := tx.QueryRow(ctx, `
			SELECT candidate_recommendation FROM agent_runs
			WHERE id = $1 AND commission_id = $2 AND status = 'Completed' AND NOT invalidated
			  AND id = (SELECT id FROM agent_runs WHERE commission_id = $2 ORDER BY created_at DESC, id DESC LIMIT 1)
		`, runID, id).Scan(&candidate)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && candidate == nil) {
			return errCandidateUnavailable
		}
		if err != nil {
			return err
		}
		terms, err := candidate.terms()
		if err != nil {
			return err
		}
		if terms.Currency != currency {
			return errCandidateCurrency
		}
		if terms.Amount == nil {
			terms.Amount = d.Terms.Amount
		}
		if terms.UsageRights == nil {
			terms.UsageRights = d.Terms.UsageRights
		}
		if terms.UsageRightsTerms == nil {
			terms.UsageRightsTerms = d.Terms.UsageRightsTerms
		}
		if terms.ExtraRevisionPrice == nil {
			terms.ExtraRevisionPrice = d.Terms.ExtraRevisionPrice
		}
		if terms.Terms == nil {
			terms.Terms = d.Terms.Terms
		}
		d.Terms = terms
		return nil
	})
}
