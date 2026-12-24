package httpapi

import (
	"encoding/json"
	"log/slog"
	"net/http"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

const problemBaseType = "https://beresin.app/problems/"

// FieldError describes a single validation issue mapped to a JSON Pointer.
type FieldError struct {
	Pointer string `json:"pointer"`
	Message string `json:"message"`
}

// Problem matches contracts/http/v1/schemas/common.yaml#/Problem (RFC 9457).
type Problem struct {
	Type     string               `json:"type"`
	Title    string               `json:"title"`
	Status   int                  `json:"status"`
	Code     string               `json:"code"`
	Detail   string               `json:"detail,omitempty"`
	Errors   []FieldError         `json:"errors,omitempty"`
	Capacity *commission.Capacity `json:"capacity,omitempty"`
}

func writeProblem(w http.ResponseWriter, logger *slog.Logger, status int, code, title, detail string, fieldErrs ...FieldError) {
	p := Problem{
		Type:   problemBaseType + code,
		Title:  title,
		Status: status,
		Code:   code,
		Detail: detail,
		Errors: fieldErrs,
	}
	writeProblemResponse(w, logger, p)
}

func writeProblemResponse(w http.ResponseWriter, logger *slog.Logger, p Problem) {
	w.Header().Set("Content-Type", "application/problem+json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(p.Status)

	if err := json.NewEncoder(w).Encode(p); err != nil {
		logger.Error("writing problem response", "error", err)
	}
}
