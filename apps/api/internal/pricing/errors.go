package pricing

import (
	"errors"
	"fmt"
	"net/http"
)

const (
	CodeInvalidRequest                = "invalid_request"
	CodeServiceChanged                = "service_changed"
	CodeServiceRevisionMismatch       = "service_revision_mismatch"
	CodeMissingRequiredAddOnGroup     = "missing_required_addon_group"
	CodeAddOnQuantityExceedsMaximum   = "addon_quantity_exceeds_maximum"
	CodeDuplicateAddOnSelection       = "duplicate_addon_selection"
	CodeDuplicateLinkedAddOnSelection = "duplicate_linked_addon_selection"
	CodeConflictingAddOnSelection     = "conflicting_addon_selection"
	CodeInvalidAddOnSelection         = "invalid_addon_selection"
	CodePricingCalculationOverflow    = "pricing_calculation_overflow"
	CodeCurrencyMismatch              = "currency_mismatch"
)

// ErrInvalidServiceBasis indicates an immutable ServiceBasis failed structural catalog validation.
var ErrInvalidServiceBasis = errors.New("invalid service pricing basis")

// ProblemViolation describes a single field-level validation failure at a non-disclosing JSON Pointer.
type ProblemViolation struct {
	Pointer string `json:"pointer"`
	Message string `json:"message"`
}

// ProblemError represents a deterministic RFC 9457 pricing rejection with HTTP status and stable code.
type ProblemError struct {
	Type   string             `json:"type"`
	Title  string             `json:"title"`
	Status int                `json:"status"`
	Code   string             `json:"code"`
	Detail string             `json:"detail,omitempty"`
	Errors []ProblemViolation `json:"errors,omitempty"`
}

func (e *ProblemError) Error() string {
	if e.Detail != "" {
		return fmt.Sprintf("%s (%d): %s", e.Code, e.Status, e.Detail)
	}
	return fmt.Sprintf("%s (%d)", e.Code, e.Status)
}

func newProblemError(status int, code string, violations ...ProblemViolation) *ProblemError {
	title := http.StatusText(status)
	if status == http.StatusUnprocessableEntity {
		title = "Unprocessable Content"
	}
	var errs []ProblemViolation
	if len(violations) > 0 {
		errs = append([]ProblemViolation(nil), violations...)
	}
	return &ProblemError{
		Type:   "about:blank",
		Title:  title,
		Status: status,
		Code:   code,
		Errors: errs,
	}
}

func invalidRequestErr(pointer, message string) *ProblemError {
	if pointer != "" {
		return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
			Pointer: pointer,
			Message: message,
		})
	}
	prob := newProblemError(http.StatusBadRequest, CodeInvalidRequest)
	prob.Detail = message
	return prob
}

func invalidAddOnSelectionErr(pointer string) *ProblemError {
	if pointer != "" {
		return newProblemError(http.StatusUnprocessableEntity, CodeInvalidAddOnSelection, ProblemViolation{
			Pointer: pointer,
			Message: "Selection is not available for this Service revision.",
		})
	}
	return newProblemError(http.StatusUnprocessableEntity, CodeInvalidAddOnSelection)
}
