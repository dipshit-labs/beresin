package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/santhosh-tekuri/jsonschema/v6"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
)

const runQuotePath = "/internal/v2/analysis-runs/quote-calculations"

func (h internalWorkerHandler) calculateRunQuote(schema *jsonschema.Schema) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var request commission.RunQuoteRequest
		var input json.RawMessage
		valid := func(document any) bool {
			object, ok := document.(map[string]any)
			if !ok || !normalizeQuoteSchemaNumbers(object) || schema.Validate(object) != nil {
				return false
			}
			var err error
			input, err = json.Marshal(object["input"])
			return err == nil
		}
		if !decodeWorkerRequest(w, r, valid, &request) {
			writeProblem(w, h.logger, http.StatusBadRequest, "invalid_request", "Bad Request", "")
			return
		}
		request.Input = input

		ctx, cancel := context.WithTimeout(r.Context(), workerRequestTimeout)
		defer cancel()
		quote, err := h.store.CalculateRunQuote(ctx, h.deployment, request)
		var pricingProblem *pricing.ProblemError
		switch {
		case err == nil:
			h.writeResult(w, quote)
		case errors.Is(err, commission.ErrPricingAccessDenied):
			writeProblem(w, h.logger, http.StatusForbidden, "pricing_access_denied", "Forbidden", "")
		case errors.Is(err, commission.ErrStaleRunInput):
			writeProblem(w, h.logger, http.StatusConflict, "stale_run_input", "Conflict", "")
		case errors.As(err, &pricingProblem) && (pricingProblem.Status == http.StatusBadRequest || pricingProblem.Status == http.StatusUnprocessableEntity):
			writeProblem(w, h.logger, pricingProblem.Status, pricingProblem.Code, http.StatusText(pricingProblem.Status), "")
		default:
			h.logger.Error("private run Quote calculation unavailable")
			writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "")
		}
	}
}

func normalizeQuoteSchemaNumbers(document map[string]any) bool {
	// Number answers have no bounds. Give equal values the same small number
	// for the schema's uniqueness check. Pricing receives the original values.
	answers, _ := document["answers"].([]any)
	answerNumbers := make(map[string]json.Number)
	for _, entry := range answers {
		answer, _ := entry.(map[string]any)
		value, ok := answer["value"].(json.Number)
		if !ok || answer["type"] != "number" {
			continue
		}
		key, ok := pricing.CanonicalAnswerNumber([]byte(value))
		if !ok {
			return false
		}
		ordinal, ok := answerNumbers[key]
		if !ok {
			ordinal = json.Number(strconv.Itoa(len(answerNumbers)))
			answerNumbers[key] = ordinal
		}
		answer["value"] = ordinal
	}
	_, ok := compactWorkerIntegers(document)
	return ok
}

// compactWorkerIntegers keeps schema validation and the SQL RunInput comparison
// bounded. Remaining numeric fields are safe integers or constant 2 in the wire contract.
func compactWorkerIntegers(value any) (any, bool) {
	switch value := value.(type) {
	case map[string]any:
		for key, child := range value {
			compact, ok := compactWorkerIntegers(child)
			if !ok {
				return nil, false
			}
			value[key] = compact
		}
	case []any:
		for i, child := range value {
			compact, ok := compactWorkerIntegers(child)
			if !ok {
				return nil, false
			}
			value[i] = compact
		}
	case json.Number:
		key, ok := pricing.CanonicalAnswerNumber([]byte(value))
		if !ok {
			return nil, false
		}
		coefficient, power, nonzero := strings.Cut(key, "e")
		if nonzero {
			exponent, err := strconv.Atoi(power)
			if err != nil || exponent < 0 || exponent > 15 || len(strings.TrimPrefix(coefficient, "-"))+exponent > 16 {
				return nil, false
			}
			return json.Number(coefficient + strings.Repeat("0", exponent)), true
		}
		return json.Number("0"), true
	}
	return value, true
}
