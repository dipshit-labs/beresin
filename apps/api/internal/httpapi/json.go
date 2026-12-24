package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net/http"
)

const maxJSONBodyBytes = 1 << 20 // 1 MiB

// decodeStrictJSON enforces an application/json media type and decodes a single JSON object
// while rejecting null, non-objects, unknown fields, and trailing data.
func decodeStrictJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		return errors.New("request Content-Type must be application/json")
	}

	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxJSONBodyBytes))
	if err != nil {
		return err
	}
	return decodeJSONObject(body, dst)
}

func decodeJSONObject(body []byte, dst any) error {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return errors.New("request body must be a JSON object")
	}

	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.DisallowUnknownFields()

	if err := dec.Decode(dst); err != nil {
		return err
	}

	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return errors.New("unexpected trailing data in JSON body")
	}

	return nil
}

// OptionalField distinguishes omitted JSON keys from explicit null or concrete values.
type OptionalField[T any] struct {
	Present bool
	Null    bool
	Value   T
}

// UnmarshalJSON tracks field presence and explicit null separately from the value.
func (o *OptionalField[T]) UnmarshalJSON(data []byte) error {
	o.Present = true
	trimmed := bytes.TrimSpace(data)
	if bytes.Equal(trimmed, []byte("null")) {
		o.Null = true
		var zero T
		o.Value = zero
		return nil
	}
	o.Null = false
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&o.Value); err != nil {
		return err
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return errors.New("unexpected trailing JSON value")
	}
	return nil
}

func requireField[T any](w http.ResponseWriter, logger *slog.Logger, field OptionalField[T], pointer string) bool {
	if !field.Present || field.Null {
		writeProblem(w, logger, http.StatusUnprocessableEntity, "validation_error", "Unprocessable Entity", "Required field is missing or null.", FieldError{
			Pointer: pointer,
			Message: "is required and must not be null",
		})
		return false
	}
	return true
}

func assignOptional[T any](w http.ResponseWriter, logger *slog.Logger, field OptionalField[T], pointer string, dst **T) bool {
	if !field.Present {
		return true
	}
	if field.Null {
		writeNullFieldError(w, logger, pointer)
		return false
	}
	v := field.Value
	*dst = &v
	return true
}
