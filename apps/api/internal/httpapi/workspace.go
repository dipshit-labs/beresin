package httpapi

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
)

type servicePolicyInput struct {
	IncludedRevisions  OptionalField[int]    `json:"includedRevisions"`
	ExtraRevisionPrice OptionalField[int64]  `json:"extraRevisionPrice"`
	Terms              OptionalField[string] `json:"terms"`
}

type workspacePatchRequest struct {
	Currency             OptionalField[string]                      `json:"currency"`
	IntakeOpen           OptionalField[bool]                        `json:"intakeOpen"`
	TimeZone             OptionalField[string]                      `json:"timeZone"`
	WorkingHours         OptionalField[[]catalog.WorkingPeriod]     `json:"workingHours"`
	CalendarExceptions   OptionalField[[]catalog.CalendarException] `json:"calendarExceptions"`
	CapacitySoftLimit    OptionalField[int]                         `json:"capacitySoftLimit"`
	DefaultServicePolicy OptionalField[servicePolicyInput]          `json:"defaultServicePolicy"`
}

type catalogHandlers struct {
	catalog *catalog.Service
	logger  *slog.Logger
}

func (h *catalogHandlers) handleGetWorkspace(w http.ResponseWriter, r *http.Request) {
	identity, ok := auth.DesignerFromContext(r.Context())
	if !ok {
		writeProblem(w, h.logger, http.StatusUnauthorized, "unauthorized", "Unauthorized", "A valid Designer session is required.")
		return
	}

	ws, err := h.catalog.GetWorkspace(r.Context(), identity.WorkspaceID)
	if err != nil {
		h.writeCatalogError(w, r, err)
		return
	}

	writeJSONResponse(w, h.logger, http.StatusOK, ws)
}

func (h *catalogHandlers) handleUpdateWorkspace(w http.ResponseWriter, r *http.Request) {
	identity, ok := auth.DesignerFromContext(r.Context())
	if !ok {
		writeProblem(w, h.logger, http.StatusUnauthorized, "unauthorized", "Unauthorized", "A valid Designer session is required.")
		return
	}

	var req workspacePatchRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		writeProblem(w, h.logger, http.StatusBadRequest, "bad_request", "Bad Request", "Request body must be valid JSON matching WorkspacePatch.")
		return
	}

	hasAnyField := req.Currency.Present ||
		req.IntakeOpen.Present ||
		req.TimeZone.Present ||
		req.WorkingHours.Present ||
		req.CalendarExceptions.Present ||
		req.CapacitySoftLimit.Present ||
		req.DefaultServicePolicy.Present
	if !hasAnyField {
		writeProblem(w, h.logger, http.StatusBadRequest, "bad_request", "Bad Request", "WorkspacePatch must include at least one property.")
		return
	}

	var patch catalog.WorkspacePatch
	if req.Currency.Present {
		if req.Currency.Null {
			writeNullFieldError(w, h.logger, "/currency")
			return
		}
		v := req.Currency.Value
		patch.Currency = &v
	}
	if req.IntakeOpen.Present {
		if req.IntakeOpen.Null {
			writeNullFieldError(w, h.logger, "/intakeOpen")
			return
		}
		v := req.IntakeOpen.Value
		patch.IntakeOpen = &v
	}
	if req.TimeZone.Present {
		if req.TimeZone.Null {
			writeNullFieldError(w, h.logger, "/timeZone")
			return
		}
		v := req.TimeZone.Value
		patch.TimeZone = &v
	}
	if req.WorkingHours.Present {
		if req.WorkingHours.Null {
			writeNullFieldError(w, h.logger, "/workingHours")
			return
		}
		v := req.WorkingHours.Value
		patch.WorkingHours = &v
	}
	if req.CalendarExceptions.Present {
		if req.CalendarExceptions.Null {
			writeNullFieldError(w, h.logger, "/calendarExceptions")
			return
		}
		v := req.CalendarExceptions.Value
		patch.CalendarExceptions = &v
	}
	if req.CapacitySoftLimit.Present {
		patch.CapacitySoftLimitSet = true
		if !req.CapacitySoftLimit.Null {
			v := req.CapacitySoftLimit.Value
			patch.CapacitySoftLimit = &v
		}
	}
	if req.DefaultServicePolicy.Present {
		if req.DefaultServicePolicy.Null {
			writeNullFieldError(w, h.logger, "/defaultServicePolicy")
			return
		}
		policy, ok := parseServicePolicyInput(w, h.logger, req.DefaultServicePolicy.Value, "/defaultServicePolicy")
		if !ok {
			return
		}
		patch.DefaultServicePolicy = &policy
	}

	ws, err := h.catalog.UpdateWorkspace(r.Context(), identity.WorkspaceID, patch)
	if err != nil {
		h.writeCatalogError(w, r, err)
		return
	}

	writeJSONResponse(w, h.logger, http.StatusOK, ws)
}

func parseServicePolicyInput(w http.ResponseWriter, logger *slog.Logger, in servicePolicyInput, basePointer string) (catalog.ServicePolicy, bool) {
	if !in.IncludedRevisions.Present || in.IncludedRevisions.Null {
		writeProblem(w, logger, http.StatusUnprocessableEntity, "invalid_policy", "Unprocessable Entity", "includedRevisions is required.", FieldError{
			Pointer: basePointer + "/includedRevisions",
			Message: "is required and must be an integer >= 0",
		})
		return catalog.ServicePolicy{}, false
	}
	if !in.Terms.Present || in.Terms.Null {
		writeProblem(w, logger, http.StatusUnprocessableEntity, "invalid_policy", "Unprocessable Entity", "terms is required.", FieldError{
			Pointer: basePointer + "/terms",
			Message: "is required and must be a string",
		})
		return catalog.ServicePolicy{}, false
	}
	var extra *int64
	if in.ExtraRevisionPrice.Present {
		if in.ExtraRevisionPrice.Null {
			writeNullFieldError(w, logger, basePointer+"/extraRevisionPrice")
			return catalog.ServicePolicy{}, false
		}
		v := in.ExtraRevisionPrice.Value
		extra = &v
	}
	return catalog.ServicePolicy{
		IncludedRevisions:  in.IncludedRevisions.Value,
		ExtraRevisionPrice: extra,
		Terms:              in.Terms.Value,
	}, true
}

func writeNullFieldError(w http.ResponseWriter, logger *slog.Logger, pointer string) {
	writeProblem(w, logger, http.StatusUnprocessableEntity, "validation_error", "Unprocessable Entity", "Field must not be null.", FieldError{
		Pointer: pointer,
		Message: "must not be null",
	})
}

func (h *catalogHandlers) writeCatalogError(w http.ResponseWriter, r *http.Request, err error) {
	if errors.Is(err, catalog.ErrNotFound) {
		writeProblem(w, h.logger, http.StatusNotFound, "not_found", "Not Found", "The requested resource was not found.")
		return
	}
	if errors.Is(err, catalog.ErrStorageUnavailable) {
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "storage_unavailable", "Service Unavailable", "Object storage is temporarily unavailable.")
		return
	}
	if conflictErr, ok := errors.AsType[*catalog.ConflictError](err); ok {
		writeProblem(w, h.logger, http.StatusConflict, conflictErr.Code, "Conflict", conflictErr.Message)
		return
	}
	if valErr, ok := errors.AsType[*catalog.ValidationError](err); ok {
		fieldErrs := make([]FieldError, 0, len(valErr.Violations))
		for _, v := range valErr.Violations {
			fieldErrs = append(fieldErrs, FieldError{
				Pointer: v.Pointer,
				Message: v.Message,
			})
		}
		writeProblem(w, h.logger, http.StatusUnprocessableEntity, valErr.Code, "Unprocessable Entity", valErr.Message, fieldErrs...)
		return
	}

	h.logger.ErrorContext(r.Context(), "catalog request failed", "error", err)
	writeProblem(w, h.logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
}
