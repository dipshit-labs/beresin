package catalog

import (
	"errors"
	"fmt"
	"strings"
)

var (
	// ErrNotFound indicates the requested resource does not exist or is not visible to the caller.
	ErrNotFound = errors.New("resource not found")
	// ErrStorageUnavailable indicates object storage is unconfigured or temporarily unavailable.
	ErrStorageUnavailable = errors.New("object storage unavailable")
)

// ConflictError represents a 409 state or uniqueness conflict with a stable problem code.
type ConflictError struct {
	Code       string
	Message    string
	Violations []FieldViolation
}

func (e *ConflictError) Error() string {
	return e.Message
}

// FieldViolation represents a single domain validation failure at a JSON Pointer.
type FieldViolation struct {
	Pointer string
	Message string
}

// ValidationError represents one or more 422 domain validation failures.
type ValidationError struct {
	Code       string
	Message    string
	Violations []FieldViolation
}

func (e *ValidationError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	parts := make([]string, 0, len(e.Violations))
	for _, v := range e.Violations {
		parts = append(parts, fmt.Sprintf("%s: %s", v.Pointer, v.Message))
	}
	return strings.Join(parts, "; ")
}

func validationErr(code, message string, violations ...FieldViolation) error {
	if code == "" {
		code = "validation_error"
	}
	return &ValidationError{
		Code:       code,
		Message:    message,
		Violations: violations,
	}
}
