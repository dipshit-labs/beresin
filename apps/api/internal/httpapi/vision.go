package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/santhosh-tekuri/jsonschema/v6"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

const (
	visionAuthorizePath    = "/internal/v2/analysis-runs/vision-inspections"
	visionContentPath      = "/internal/v2/analysis-runs/vision-inspections/content"
	visionObservationsPath = "/internal/v2/analysis-runs/vision-inspections/observations"
	workerContentTimeout   = 8 * time.Second
	maxVisionNumberLength  = 64
	// A token this short cannot represent a nonzero float64 beyond this exponent.
	maxVisionNumberExponent = 400
)

func (h internalWorkerHandler) authorizeVisionInspection(schema *jsonschema.Schema) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var request commission.VisionInspectionRequest
		input, ok := decodeVisionWorkerRequest(w, r, schema, &request)
		if !ok {
			writeProblem(w, h.logger, http.StatusBadRequest, "invalid_request", "Bad Request", "")
			return
		}
		request.Input = input

		ctx, cancel := context.WithTimeout(r.Context(), workerRequestTimeout)
		defer cancel()
		result, err := h.store.AuthorizeVisionInspection(ctx, h.deployment, request)
		if err != nil {
			h.writeVisionError(w, err, "private Vision authorization unavailable")
			return
		}
		h.writeResult(w, result)
	}
}

func (h internalWorkerHandler) readVisionInspectionContent(schema *jsonschema.Schema) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var request commission.VisionInspectionContentRequest
		input, ok := decodeVisionWorkerRequest(w, r, schema, &request)
		if !ok {
			writeProblem(w, h.logger, http.StatusBadRequest, "invalid_request", "Bad Request", "")
			return
		}
		request.Input = input

		ctx, cancel := context.WithTimeout(r.Context(), workerContentTimeout)
		defer cancel()
		content, err := h.store.ReadVisionInspectionContent(ctx, h.deployment, request)
		if err != nil {
			h.writeVisionError(w, err, "private Vision content read unavailable")
			return
		}
		w.Header().Set("Content-Type", content.ContentType)
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Length", strconv.Itoa(len(content.Bytes)))
		w.WriteHeader(http.StatusOK)
		if _, err := w.Write(content.Bytes); err != nil {
			h.logger.Error("writing private Vision image response", "error", err)
		}
	}
}

func (h internalWorkerHandler) recordVisionObservation(schema *jsonschema.Schema) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var request commission.VisionObservationRecordRequest
		input, ok := decodeVisionWorkerRequest(w, r, schema, &request)
		if !ok {
			writeProblem(w, h.logger, http.StatusBadRequest, "invalid_request", "Bad Request", "")
			return
		}
		request.Input = input

		ctx, cancel := context.WithTimeout(r.Context(), workerRequestTimeout)
		defer cancel()
		result, err := h.store.RecordVisionObservation(ctx, h.deployment, request)
		if err != nil {
			h.writeVisionError(w, err, "private Vision observation write unavailable")
			return
		}
		h.writeResult(w, result)
	}
}

func (h internalWorkerHandler) writeVisionError(w http.ResponseWriter, err error, unavailableMessage string) {
	var visionProblem *commission.VisionProblemError
	switch {
	case errors.Is(err, commission.ErrVisionAccessDenied):
		writeProblem(w, h.logger, http.StatusForbidden, "vision_access_denied", "Forbidden", "")
	case errors.Is(err, commission.ErrStaleRunInput):
		writeProblem(w, h.logger, http.StatusConflict, "stale_run_input", "Conflict", "")
	case errors.Is(err, commission.ErrVisionLimitExceeded):
		// Deliberately omit Retry-After per VisionInspectionLimitExceeded contract.
		writeProblem(w, h.logger, http.StatusTooManyRequests, "vision_inspection_limit_exceeded", http.StatusText(http.StatusTooManyRequests), "")
	case errors.As(err, &visionProblem) && isInternalVision422Code(visionProblem.Code):
		if visionProblem.Pointer != "" && visionProblem.Message != "" {
			writeProblem(w, h.logger, http.StatusUnprocessableEntity, visionProblem.Code, http.StatusText(http.StatusUnprocessableEntity), "", FieldError{
				Pointer: visionProblem.Pointer,
				Message: visionProblem.Message,
			})
			return
		}
		writeProblem(w, h.logger, http.StatusUnprocessableEntity, visionProblem.Code, http.StatusText(http.StatusUnprocessableEntity), "")
	default:
		h.logger.Error(unavailableMessage)
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "")
	}
}

func isInternalVision422Code(code string) bool {
	switch code {
	case commission.VisionCodeUnsupportedImageFormat,
		commission.VisionCodeInvalidImageRegion,
		commission.VisionCodePurposeMismatch,
		commission.VisionCodeInvalidObservation:
		return true
	default:
		return false
	}
}

func decodeVisionWorkerRequest(w http.ResponseWriter, r *http.Request, schema *jsonschema.Schema, dst any) (json.RawMessage, bool) {
	var input json.RawMessage
	valid := func(document any) bool {
		object, ok := document.(map[string]any)
		if !ok {
			return false
		}
		// Go's regexp \s misses vertical tabs and Unicode spaces in VisionInspectionPurpose.
		purpose, ok := object["purpose"].(string)
		if !ok || strings.TrimSpace(purpose) == "" {
			return false
		}
		if !normalizeVisionSchemaNumbers(object) || schema.Validate(object) != nil {
			return false
		}
		var err error
		input, err = json.Marshal(object["input"])
		return err == nil
	}
	if !decodeWorkerRequest(w, r, valid, dst) {
		return nil, false
	}
	return input, true
}

func normalizeVisionSchemaNumbers(document map[string]any) bool {
	for _, intKey := range []string{"schemaVersion", "input", "source"} {
		val, exists := document[intKey]
		if !exists {
			continue
		}
		compact, ok := compactWorkerIntegers(val)
		if !ok {
			return false
		}
		document[intKey] = compact
	}
	if region, exists := document["region"]; exists && !boundedVisionNumbers(region) {
		return false
	}
	if evidence, exists := document["evidence"]; exists && !boundedVisionNumbers(evidence) {
		return false
	}
	return true
}

// boundedVisionNumbers keeps floating-point region coordinates bounded before
// schema validation so extreme exponents cannot cause unbounded rational math.
func boundedVisionNumbers(value any) bool {
	switch value := value.(type) {
	case map[string]any:
		for _, child := range value {
			if !boundedVisionNumbers(child) {
				return false
			}
		}
	case []any:
		for _, child := range value {
			if !boundedVisionNumbers(child) {
				return false
			}
		}
	case json.Number:
		s := string(value)
		if len(s) > maxVisionNumberLength {
			return false
		}
		mantissa := s
		var exponent int64
		if exponentStart := strings.IndexAny(s, "eE"); exponentStart >= 0 {
			mantissa = s[:exponentStart]
			var err error
			exponent, err = strconv.ParseInt(s[exponentStart+1:], 10, 64)
			if err != nil {
				return false
			}
		}
		if !strings.ContainsAny(mantissa, "123456789") {
			// The rational parser handles exact zero without exponentiation.
			return true
		}
		if exponent < -maxVisionNumberExponent || exponent > maxVisionNumberExponent {
			return false
		}
		// ParseFloat rounds underflow to zero without reporting an error.
		f, err := strconv.ParseFloat(s, 64)
		return err == nil && f != 0 && !math.IsNaN(f) && !math.IsInf(f, 0)
	}
	return true
}
