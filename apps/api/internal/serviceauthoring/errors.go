// Package serviceauthoring implements versioned v2 Workspace default policies,
// Service authoring persistence, restricted Lexical terms validation and resolution,
// and Client-safe public Service projections.
package serviceauthoring

import (
	"fmt"
	"net/http"
)

// Canonical problem codes defined in contracts/service-authoring/v2/README.md and contracts/http/v2/openapi.yaml.
const (
	CodeInvalidRequest             = "invalid_request"
	CodeNotFound                   = "not_found"
	CodeServiceArchived            = "service_archived"
	CodeServiceRevisionConflict    = "service_revision_conflict"
	CodePolicyRevisionConflict     = "policy_revision_conflict"
	CodeServiceSlugConflict        = "service_slug_conflict"
	CodeCurrencyMismatch           = "currency_mismatch"
	CodeInvalidTermsDocument       = "invalid_terms_document"
	CodeUnsupportedDynamicField    = "unsupported_dynamic_field"
	CodeUnsupportedLexicalNode     = "unsupported_lexical_node"
	CodeInvalidPolicyConfiguration = "invalid_policy_configuration"
	CodeInvalidLinkedFormChoice    = "invalid_linked_form_choice"
)

// FieldError maps one validation violation to an RFC 6901 JSON Pointer.
type FieldError struct {
	Pointer string `json:"pointer"`
	Message string `json:"message"`
}

// ProblemError represents a canonical RFC 9457 domain or wire validation error.
type ProblemError struct {
	Status int
	Code   string
	Title  string
	Detail string
	Errors []FieldError
}

func (e *ProblemError) Error() string {
	if e.Detail != "" {
		return fmt.Sprintf("%s (%d): %s", e.Code, e.Status, e.Detail)
	}
	return fmt.Sprintf("%s (%d)", e.Code, e.Status)
}

func newProblem(status int, code, detail string, fieldErrs ...FieldError) *ProblemError {
	title := http.StatusText(status)
	if title == "" {
		title = code
	}
	return &ProblemError{
		Status: status,
		Code:   code,
		Title:  title,
		Detail: detail,
		Errors: fieldErrs,
	}
}

func newPointerProblem(status int, code, pointer, message string) *ProblemError {
	if message == "" {
		message = code
	}
	return newProblem(status, code, message, FieldError{
		Pointer: pointer,
		Message: message,
	})
}
