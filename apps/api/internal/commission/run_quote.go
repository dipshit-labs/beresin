package commission

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
)

var ErrPricingAccessDenied = errors.New("pricing access denied")

// RunQuoteRequest carries the schema-validated worker request. RunInput stays
// raw so the authorization query compares the complete ordered binding.
type RunQuoteRequest struct {
	CommandID   uuid.UUID                  `json:"commandId"`
	Mode        string                     `json:"mode"`
	Input       json.RawMessage            `json:"input"`
	IntendedUse string                     `json:"intendedUse"`
	Answers     []pricing.BriefAnswerInput `json:"answers"`
	Selections  []runQuoteSelection        `json:"selections"`
}

type runQuoteSelection struct {
	AddOnID  uuid.UUID `json:"addOnId"`
	Quantity jsonInt   `json:"quantity"`
}

// CalculateRunQuote verifies a committed invocation and saves its Quote before
// releasing the run and generation locks.
func (s *Store) CalculateRunQuote(ctx context.Context, deployment string, request RunQuoteRequest) (pricing.AuthorizedQuoteResult, error) {
	var input v2EventRunInput
	if err := json.Unmarshal(request.Input, &input); err != nil || !validV2RunInputBounds(input) {
		return pricing.AuthorizedQuoteResult{}, ErrPricingAccessDenied
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return pricing.AuthorizedQuoteResult{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	scope, err := bindWorkerRun(ctx, tx, request.CommandID, request.Input, request.Mode, nil)
	if errors.Is(err, pgx.ErrNoRows) {
		return pricing.AuthorizedQuoteResult{}, ErrPricingAccessDenied
	}
	if err != nil {
		return pricing.AuthorizedQuoteResult{}, err
	}
	if input.ServiceID != scope.service || !matchesV2ServicePolicy(input) || (len(input.Replies) > 0 && input.AutonomousRoundAvailable) {
		return pricing.AuthorizedQuoteResult{}, ErrPricingAccessDenied
	}
	if err := scope.lockCurrent(ctx, tx, deployment); err != nil {
		return pricing.AuthorizedQuoteResult{}, err
	}
	basis, latestRevision, err := scope.lockQuoteBasis(ctx, tx, int64(input.ServiceRevision))
	if err != nil {
		return pricing.AuthorizedQuoteResult{}, err
	}
	current, err := currentV2DraftAndReplies(ctx, tx, input)
	if err != nil {
		return pricing.AuthorizedQuoteResult{}, err
	}
	if !current {
		return pricing.AuthorizedQuoteResult{}, ErrStaleRunInput
	}

	selections := make([]pricing.BriefAddOnSelection, len(request.Selections))
	for i, selection := range request.Selections {
		selections[i] = pricing.BriefAddOnSelection{AddOnID: selection.AddOnID, Quantity: int64(selection.Quantity)}
	}
	quote, err := pricing.CalculateWorkerQuote(basis, pricing.WorkerQuoteInput{
		CalculationID:          uuid.New(),
		CommissionID:           scope.commission,
		BoundServiceRevision:   int64(input.ServiceRevision),
		CurrentCatalogRevision: latestRevision,
		Request: pricing.WorkerQuoteRequest{
			ServiceID:       scope.service,
			ServiceRevision: int64(input.ServiceRevision),
			IntendedUse:     request.IntendedUse,
			Answers:         request.Answers,
			Selections:      selections,
		},
	})
	if err != nil {
		return pricing.AuthorizedQuoteResult{}, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO public.run_quote_calculations (id, command_id, snapshot) VALUES ($1, $2, $3)`,
		quote.CalculationID, request.CommandID, quote); err != nil {
		return pricing.AuthorizedQuoteResult{}, fmt.Errorf("saving run Quote snapshot: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return pricing.AuthorizedQuoteResult{}, fmt.Errorf("committing run Quote snapshot: %w", err)
	}
	return quote, nil
}

func (scope evidenceScope) lockQuoteBasis(ctx context.Context, tx pgx.Tx, revision int64) (pricing.ServiceBasis, int64, error) {
	var basis pricing.ServiceBasis
	var active, latest int64
	// Commission is already locked. Keep the active binding and its immutable
	// revision stable. Current catalog revision is only response metadata.
	err := tx.QueryRow(ctx, `
		SELECT b.active_service_revision, s.revision, r.pricing_basis
		FROM public.commission_service_bases b
		JOIN public.commissions c ON c.id = b.commission_id AND c.workspace_id = b.workspace_id AND c.service_id = b.service_id
		JOIN public.services s ON s.id = b.service_id AND s.workspace_id = b.workspace_id
		JOIN public.service_authoring_revisions r ON r.service_id = b.service_id AND r.workspace_id = b.workspace_id
		  AND r.service_revision = b.active_service_revision
		WHERE b.commission_id = $1 AND b.workspace_id = $2 AND b.service_id = $3 AND s.authoring_schema_version = 2
		FOR SHARE OF b, s
	`, scope.commission, scope.workspace, scope.service).Scan(&active, &latest, &basis)
	if errors.Is(err, pgx.ErrNoRows) {
		return pricing.ServiceBasis{}, 0, ErrPricingAccessDenied
	}
	if err != nil {
		return pricing.ServiceBasis{}, 0, err
	}
	if revision < active {
		return pricing.ServiceBasis{}, 0, ErrStaleRunInput
	}
	if revision != active || basis.ServiceID != scope.service || basis.ServiceRevision != revision {
		return pricing.ServiceBasis{}, 0, ErrPricingAccessDenied
	}
	return basis, latest, nil
}
