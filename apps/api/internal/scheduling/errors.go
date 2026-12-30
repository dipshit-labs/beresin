package scheduling

import (
	"errors"
	"fmt"
	"net/http"
)

const (
	CodeInvalidRequest                  = "invalid_request"
	CodeNotFound                        = "not_found"
	CodeScheduleAccessDenied            = "schedule_access_denied"
	CodeStaleRunInput                   = "stale_run_input"
	CodeCommissionNotSchedulable        = "commission_not_schedulable"
	CodeDraftRevisionMismatch           = "draft_revision_mismatch"
	CodeCommissionNotOpen               = "commission_not_open"
	CodeStaleDraft                      = "stale_draft"
	CodeCapacityConfirmationRequired    = "capacity_confirmation_required"
	CodeCapacityConfirmationInvalidated = "capacity_confirmation_invalidated"
	CodeInvalidDateRange                = "invalid_date_range"
	CodeInvalidTimeZone                 = "invalid_time_zone"
	CodeInvalidWorkingHours             = "invalid_working_hours"
	CodeInvalidCalendarException        = "invalid_calendar_exception"
	CodeTurnaroundProjectionExceeded    = "turnaround_projection_exceeded"
	CodeQuoteCalculationMismatch        = "quote_calculation_mismatch"
)

// ErrInvalidWorkspaceBasis indicates caller-supplied structural basis or clock data
// failed Go-side invariant validation outside the HTTP problem codes.
var ErrInvalidWorkspaceBasis = errors.New("invalid scheduling workspace basis")

// ProblemViolation describes a single field-level validation failure at a non-disclosing JSON Pointer.
type ProblemViolation struct {
	Pointer string `json:"pointer"`
	Message string `json:"message"`
}

// ProblemError represents a deterministic RFC 9457 scheduling rejection with HTTP status and stable code.
type ProblemError struct {
	Type   string             `json:"type"`
	Title  string             `json:"title"`
	Status int                `json:"status"`
	Code   string             `json:"code"`
	Detail string             `json:"detail,omitempty"`
	Errors []ProblemViolation `json:"errors,omitempty"`
}

func (e *ProblemError) Error() string {
	return formatProblemError(e.Code, e.Status, e.Detail)
}

// ConfirmationProblemError represents an RFC 9457 409 problem returned by CheckProposalSendCapacity.
// CurrentEvidence and Calculation are populated only for capacity_confirmation_required and
// capacity_confirmation_invalidated; InvalidationReasons is populated only for
// capacity_confirmation_invalidated.
type ConfirmationProblemError struct {
	Type                string                           `json:"type"`
	Title               string                           `json:"title"`
	Status              int                              `json:"status"`
	Code                string                           `json:"code"`
	Detail              string                           `json:"detail,omitempty"`
	CurrentEvidence     *SendConfirmationEvidence        `json:"currentEvidence,omitempty"`
	Calculation         *AuthorizedScheduleResult        `json:"calculation,omitempty"`
	InvalidationReasons []ConfirmationInvalidationReason `json:"invalidationReasons,omitempty"`
}

func (e *ConfirmationProblemError) Error() string {
	return formatProblemError(e.Code, e.Status, e.Detail)
}

func formatProblemError(code string, status int, detail string) string {
	if detail != "" {
		return fmt.Sprintf("%s (%d): %s", code, status, detail)
	}
	return fmt.Sprintf("%s (%d)", code, status)
}

func statusTitle(status int) string {
	if status == http.StatusUnprocessableEntity {
		return "Unprocessable Content"
	}
	return http.StatusText(status)
}

func newProblemError(status int, code string, violations ...ProblemViolation) *ProblemError {
	var errs []ProblemViolation
	if len(violations) > 0 {
		errs = append([]ProblemViolation(nil), violations...)
	}
	return &ProblemError{
		Type:   "about:blank",
		Title:  statusTitle(status),
		Status: status,
		Code:   code,
		Errors: errs,
	}
}

func invalidRequestErr(pointer, message string) *ProblemError {
	return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
		Pointer: pointer,
		Message: message,
	})
}

func newConfirmationProblemError(
	code string,
	evidence *SendConfirmationEvidence,
	calc *AuthorizedScheduleResult,
	reasons []ConfirmationInvalidationReason,
) *ConfirmationProblemError {
	var copiedReasons []ConfirmationInvalidationReason
	if len(reasons) > 0 {
		copiedReasons = append([]ConfirmationInvalidationReason(nil), reasons...)
	}
	return &ConfirmationProblemError{
		Type:                "about:blank",
		Title:               statusTitle(http.StatusConflict),
		Status:              http.StatusConflict,
		Code:                code,
		CurrentEvidence:     evidence,
		Calculation:         calc,
		InvalidationReasons: copiedReasons,
	}
}
