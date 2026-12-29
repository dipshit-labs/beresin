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
			Included jsonInt  `json:"includedRevisions"`
			Extra    *jsonInt `json:"extraRevisionPrice"`
		}
		MilestoneLabels    []string
		ServicePolicyTerms *string
	}
	var quote struct {
		Currency          string
		BaseAmount        jsonInt
		AddOns            []struct{ Amount jsonInt }
		UsageRightsAmount *jsonInt
		RushFeeAmount     jsonInt
		TotalAmount       *jsonInt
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
	var totalAmount *int64
	if quote.TotalAmount != nil {
		total := int64(quote.BaseAmount) + int64(quote.RushFeeAmount)
		if quote.UsageRightsAmount != nil {
			total += int64(*quote.UsageRightsAmount)
		}
		for _, addon := range quote.AddOns {
			total += int64(addon.Amount)
			if total > maxMoney {
				break
			}
		}
		if total != int64(*quote.TotalAmount) {
			return DraftTerms{}, errors.New("quote total does not match its components")
		}
		amount := int64(*quote.TotalAmount)
		totalAmount = &amount
	}
	includedRevisions := int64(recommendation.Revisions.Included)
	var extraRevisionPrice *int64
	if recommendation.Revisions.Extra != nil {
		extra := int64(*recommendation.Revisions.Extra)
		extraRevisionPrice = &extra
	}
	terms := DraftTerms{
		Amount: totalAmount, Currency: quote.Currency,
		Scope: &recommendation.Scope.Description, UsageRightsTerms: recommendation.UsageRights.Terms,
		IncludedRevisions: &includedRevisions, ExtraRevisionPrice: extraRevisionPrice,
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
			SELECT run.candidate_recommendation FROM agent_runs run
			WHERE run.id = $1 AND run.commission_id = $2 AND run.status = 'Completed' AND NOT run.invalidated
			  AND run.id = (SELECT id FROM agent_runs WHERE commission_id = $2 `+latestRunOrder+`)
			  AND `+legacyCandidateRun+`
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
