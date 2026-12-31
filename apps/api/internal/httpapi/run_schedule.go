package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/santhosh-tekuri/jsonschema/v6"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/scheduling"
)

const runSchedulePath = "/internal/v2/analysis-runs/schedule-calculations"

func (h internalWorkerHandler) calculateRunSchedule(schema *jsonschema.Schema) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var request commission.RunScheduleRequest
		var input json.RawMessage
		valid := func(document any) bool {
			object, ok := document.(map[string]any)
			if !ok {
				return false
			}
			if _, ok := compactWorkerIntegers(object); !ok || schema.Validate(object) != nil {
				return false
			}
			var err error
			input, err = json.Marshal(object["input"])
			return err == nil
		}
		if !decodeWorkerRequest(w, r, valid, &request) {
			writeProblem(w, h.logger, http.StatusBadRequest, scheduling.CodeInvalidRequest, "Bad Request", "")
			return
		}
		request.Input = input

		ctx, cancel := context.WithTimeout(r.Context(), workerRequestTimeout)
		defer cancel()
		result, err := h.store.CalculateRunSchedule(ctx, h.deployment, request)
		var schedProblem *scheduling.ProblemError
		isSchedProblem := errors.As(err, &schedProblem)
		switch {
		case err == nil:
			h.writeResult(w, result)
		case errors.Is(err, commission.ErrScheduleAccessDenied) ||
			(isSchedProblem && schedProblem.Status == http.StatusForbidden && schedProblem.Code == scheduling.CodeScheduleAccessDenied):
			writeProblem(w, h.logger, http.StatusForbidden, scheduling.CodeScheduleAccessDenied, "Forbidden", "")
		case errors.Is(err, commission.ErrStaleRunInput) ||
			(isSchedProblem && schedProblem.Status == http.StatusConflict && schedProblem.Code == scheduling.CodeStaleRunInput):
			writeProblem(w, h.logger, http.StatusConflict, scheduling.CodeStaleRunInput, "Conflict", "")
		case isSchedProblem && schedProblem.Status == http.StatusBadRequest && schedProblem.Code == scheduling.CodeInvalidRequest:
			writeProblem(w, h.logger, http.StatusBadRequest, scheduling.CodeInvalidRequest, "Bad Request", "")
		case isSchedProblem && schedProblem.Status == http.StatusUnprocessableEntity && isInternalSchedule422Code(schedProblem.Code):
			writeProblem(w, h.logger, http.StatusUnprocessableEntity, schedProblem.Code, http.StatusText(http.StatusUnprocessableEntity), "")
		default:
			h.logger.Error("private run Schedule calculation unavailable")
			writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "")
		}
	}
}

func isInternalSchedule422Code(code string) bool {
	switch code {
	case scheduling.CodeInvalidDateRange,
		scheduling.CodeInvalidTimeZone,
		scheduling.CodeInvalidWorkingHours,
		scheduling.CodeInvalidCalendarException,
		scheduling.CodeTurnaroundProjectionExceeded,
		scheduling.CodeQuoteCalculationMismatch:
		return true
	default:
		return false
	}
}
