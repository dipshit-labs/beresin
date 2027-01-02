package brief

import (
	"net/http"
)

// Canonical HTTP v2 RFC 9457 problem codes for Brief validation.
const (
	CodeInvalidRequest         = "invalid_request"
	CodeInvalidIdempotencyKey  = "invalid_idempotency_key"
	CodeIntakeClosed           = "intake_closed"
	CodeServiceChanged         = "service_changed"
	CodeMissingRequiredField   = "missing_required_field"
	CodeInvalidFieldAnswer     = "invalid_field_answer"
	CodeAttachmentClaimExpired = "attachment_claim_expired"
	CodeInvalidAttachmentClaim = "invalid_attachment_claim"
)

// ProblemViolation describes a single validation failure at a non-disclosing RFC 6901 JSON Pointer.
type ProblemViolation struct {
	Pointer string `json:"pointer"`
	Message string `json:"message"`
}

// ProblemError represents a deterministic RFC 9457 Brief validation rejection
// aligned with HTTP v2 BriefSubmissionUnprocessableProblem and Problem.
type ProblemError struct {
	Type   string             `json:"type"`
	Title  string             `json:"title"`
	Status int                `json:"status"`
	Code   string             `json:"code"`
	Detail string             `json:"detail,omitempty"`
	Errors []ProblemViolation `json:"errors,omitempty"`
}

func (e *ProblemError) Error() string { return e.Code }

// As supports callers inspecting attachment claim failures through *AttachmentError.
func (e *ProblemError) As(target any) bool {
	if e == nil {
		return false
	}
	att, ok := target.(**AttachmentError)
	if !ok || att == nil || (e.Code != CodeAttachmentClaimExpired && e.Code != CodeInvalidAttachmentClaim) {
		return false
	}
	pointers := make([]string, len(e.Errors))
	for i, item := range e.Errors {
		pointers[i] = item.Pointer
	}
	*att = &AttachmentError{
		Code:     e.Code,
		Pointers: pointers,
	}
	return true
}

func statusTitle(status int) string {
	if status == http.StatusUnprocessableEntity {
		return "Unprocessable Content"
	}
	return http.StatusText(status)
}

func newProblemError(status int, code string, violations ...ProblemViolation) *ProblemError {
	return NewProblemError(status, code, violations...)
}

// NewProblemError constructs an RFC 9457 Brief validation rejection matching HTTP v2 Problem.
func NewProblemError(status int, code string, violations ...ProblemViolation) *ProblemError {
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
