package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/netip"
	"regexp"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

var v2SlugPattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

type briefUploadsV2Handlers struct {
	store          *commission.Store
	logger         *slog.Logger
	trustedProxies []netip.Prefix
	uploadLimit    *rateLimiter
	clock          func() time.Time
}

type briefUploadV2Request struct {
	FieldID     OptionalField[string] `json:"fieldId"`
	FileName    OptionalField[string] `json:"fileName"`
	ContentType OptionalField[string] `json:"contentType"`
	SizeBytes   OptionalField[int64]  `json:"sizeBytes"`
}

func (h *briefUploadsV2Handlers) now() time.Time {
	if h.clock != nil {
		return h.clock().UTC()
	}
	return time.Now().UTC()
}

func (h *briefUploadsV2Handlers) createBriefUpload(w http.ResponseWriter, r *http.Request) {
	if h.store == nil {
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Brief upload service is unavailable.")
		return
	}
	if !h.allow(w, r) {
		return
	}

	designerSlug := chi.URLParam(r, "designerSlug")
	serviceSlug := chi.URLParam(r, "serviceSlug")
	if !isValidV2Slug(designerSlug) || !isValidV2Slug(serviceSlug) {
		writeProblem(w, h.logger, http.StatusBadRequest, brief.CodeInvalidRequest, "Bad Request", "Designer and Service slugs must be lowercase kebab-case up to 80 characters.")
		return
	}

	var req briefUploadV2Request
	if err := decodeStrictJSON(w, r, &req); err != nil {
		writeProblem(w, h.logger, http.StatusBadRequest, brief.CodeInvalidRequest, "Bad Request", "Request body must be valid JSON matching BriefUploadRequest.")
		return
	}
	if !req.FileName.Present || req.FileName.Null ||
		!req.ContentType.Present || req.ContentType.Null ||
		!req.SizeBytes.Present || req.SizeBytes.Null {
		writeProblem(w, h.logger, http.StatusBadRequest, brief.CodeInvalidRequest, "Bad Request", "fileName, contentType, and sizeBytes are required.")
		return
	}

	var fieldID *uuid.UUID
	if req.FieldID.Present {
		if req.FieldID.Null {
			writeProblem(w, h.logger, http.StatusBadRequest, brief.CodeInvalidRequest, "Bad Request", "fieldId must be a valid UUID when provided.")
			return
		}
		parsed, ok := parseStrictPathUUID(req.FieldID.Value)
		if !ok || parsed == uuid.Nil {
			writeProblem(w, h.logger, http.StatusBadRequest, brief.CodeInvalidRequest, "Bad Request", "fieldId must be a valid UUID.")
			return
		}
		fieldID = &parsed
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	out, err := h.store.ReserveBriefUploadV2(ctx, commission.ServiceSlugs{
		Designer: designerSlug,
		Service:  serviceSlug,
	}, commission.BriefUploadReservationRequest{
		FieldID:     fieldID,
		FileName:    req.FileName.Value,
		ContentType: req.ContentType.Value,
		SizeBytes:   req.SizeBytes.Value,
	})
	if err != nil {
		h.writeError(w, r, err)
		return
	}

	writeJSONResponse(w, h.logger, http.StatusCreated, out)
}

func (h *briefUploadsV2Handlers) allow(w http.ResponseWriter, r *http.Request) bool {
	if h.uploadLimit == nil {
		return true
	}
	allowed, retryAfter := h.uploadLimit.Allow(clientIPKey(r, h.trustedProxies), h.now())
	if allowed {
		return true
	}
	seconds := max(int((retryAfter+time.Second-1)/time.Second), 1)
	w.Header().Set("Retry-After", strconv.Itoa(seconds))
	writeProblem(w, h.logger, http.StatusTooManyRequests, "rate_limited", "Too Many Requests", "Wait before retrying.")
	return false
}

func (h *briefUploadsV2Handlers) writeError(w http.ResponseWriter, r *http.Request, err error) {
	if pErr, ok := errors.AsType[*brief.ProblemError](err); ok {
		fieldErrs := make([]FieldError, 0, len(pErr.Errors))
		for _, fe := range pErr.Errors {
			fieldErrs = append(fieldErrs, FieldError{Pointer: fe.Pointer, Message: fe.Message})
		}
		writeProblemResponse(w, h.logger, Problem{
			Type:   pErr.Type,
			Title:  pErr.Title,
			Status: pErr.Status,
			Code:   pErr.Code,
			Detail: pErr.Detail,
			Errors: fieldErrs,
		})
		return
	}
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		writeProblem(w, h.logger, 503, "service_unavailable", "Service Unavailable", "Retry the request.")
	case errors.Is(err, commission.ErrNotFound):
		writeProblem(w, h.logger, http.StatusNotFound, "not_found", "Not Found", "The requested Service was not found.")
	case errors.Is(err, commission.ErrIntakeClosed):
		writeProblem(w, h.logger, http.StatusConflict, brief.CodeIntakeClosed, "Conflict", "This Service is not accepting Briefs.")
	case errors.Is(err, commission.ErrBriefUploadTargetChanged):
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "The Service changed during reservation. Retry this upload reservation.")
	case errors.Is(err, commission.ErrStorageUnavailable):
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Private file storage is unavailable.")
	default:
		h.logger.ErrorContext(r.Context(), "v2 Brief request failed", "error", err)
		writeProblem(w, h.logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
	}
}

func isValidV2Slug(raw string) bool {
	return len(raw) >= 1 && len(raw) <= 80 && v2SlugPattern.MatchString(raw)
}
