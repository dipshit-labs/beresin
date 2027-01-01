package commission

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/json/jsontext"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
)

func (v *v2CitationVerifier) loadQuoteSnapshot(ctx context.Context, id uuid.UUID) (*pricing.AuthorizedQuoteResult, error) {
	if id == uuid.Nil {
		return nil, nil
	}
	if quote := v.quoteSnapshots[id]; quote != nil {
		return quote, nil
	}

	// The consumer has already bound this command to the exact ordered input
	// and locked the active run and generation. The snapshot FK binds it to
	// that immutable invocation, even when the same Commission has other Quotes.
	var raw []byte
	err := v.tx.QueryRow(ctx, `
		SELECT snapshot
		FROM public.run_quote_calculations
		WHERE id = $1 AND command_id = $2 AND schema_version = 2
	`, id, v.commandID).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	var quote pricing.AuthorizedQuoteResult
	if err := decodeStrictJSONValue(raw, &quote); err != nil {
		return nil, nil
	}
	if quote.Path != pricing.PathAuthorizedQuote ||
		quote.CalculationID != id ||
		quote.QuoteRef != (pricing.QuoteCalculationRef{Kind: pricing.RefKindQuoteCalculation, ID: id}) ||
		quote.CommissionID != v.input.CommissionID ||
		quote.ServiceID != v.input.ServiceID ||
		quote.ServiceRevision != int64(v.input.ServiceRevision) ||
		quote.Commitment != pricing.CommitmentQuoteNotProposal ||
		quote.CatalogMutated || quote.CustomItems == nil || len(quote.CustomItems) != 0 ||
		quote.AddOnLines == nil || quote.PolicySuggestions == nil || quote.UndocumentedConditions == nil ||
		!quote.ValidWorkerCalculationValues() {
		return nil, nil
	}
	// Match the stored shape written by Go. Strict decoding alone accepts
	// missing and null scalar fields, including a Money amount that becomes zero.
	encoded, err := json.Marshal(quote)
	if err != nil {
		return nil, nil
	}
	stored, decoded := jsontext.Value(raw), jsontext.Value(encoded)
	if stored.Canonicalize() != nil || decoded.Canonicalize() != nil || !bytes.Equal(stored, decoded) {
		return nil, nil
	}

	if v.quoteSnapshots == nil {
		v.quoteSnapshots = make(map[uuid.UUID]*pricing.AuthorizedQuoteResult)
	}
	v.quoteSnapshots[id] = &quote
	return &quote, nil
}
