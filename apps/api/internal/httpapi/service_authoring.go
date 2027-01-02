package httpapi

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/serviceauthoring"
)

type accountWorkspaceContextKey struct{}

type serviceAuthoringHandlers struct {
	auth   *auth.Service
	store  *serviceauthoring.Store
	logger *slog.Logger
}

func (h *serviceAuthoringHandlers) requireWorkspaceAccountSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie(accountSessionCookieName)
		if err != nil || cookie.Value == "" {
			writeAccountSessionUnauthorized(w, h.logger)
			return
		}
		if h.auth == nil || h.store == nil {
			writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Service authoring is unavailable.")
			return
		}

		identity, err := h.auth.AuthenticateAccount(r.Context(), cookie.Value)
		switch {
		case errors.Is(err, auth.ErrInvalidAccountSession):
			writeAccountSessionUnauthorized(w, h.logger)
			return
		case err != nil:
			h.logger.ErrorContext(r.Context(), "authenticating account session for workspace route", "error", err)
			writeProblem(w, h.logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
			return
		}

		if identity.WorkspaceID == nil {
			writeProblem(w, h.logger, http.StatusForbidden, "forbidden", "Forbidden", "Workspace authority is required.")
			return
		}

		ctx := context.WithValue(r.Context(), accountWorkspaceContextKey{}, *identity.WorkspaceID)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func workspaceIDFromContext(ctx context.Context) uuid.UUID {
	id, _ := ctx.Value(accountWorkspaceContextKey{}).(uuid.UUID)
	return id
}

func (h *serviceAuthoringHandlers) getWorkspaceDefaultPolicy(w http.ResponseWriter, r *http.Request) {
	wsID := workspaceIDFromContext(r.Context())
	policy, err := h.store.GetWorkspaceDefaultPolicy(r.Context(), wsID)
	if err != nil {
		h.writeError(w, r, "reading workspace default policy", err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, policy)
}

func (h *serviceAuthoringHandlers) updateWorkspaceDefaultPolicy(w http.ResponseWriter, r *http.Request) {
	raw, ok := h.readStrictJSONBody(w, r)
	if !ok {
		return
	}
	wsID := workspaceIDFromContext(r.Context())
	res, err := h.store.UpdateWorkspaceDefaultPolicy(r.Context(), wsID, raw)
	if err != nil {
		h.writeError(w, r, "updating workspace default policy", err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, res)
}

func (h *serviceAuthoringHandlers) listWorkspaceServices(w http.ResponseWriter, r *http.Request) {
	wsID := workspaceIDFromContext(r.Context())
	res, err := h.store.ListWorkspaceServices(r.Context(), wsID)
	if err != nil {
		h.writeError(w, r, "listing workspace services", err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, res)
}

func (h *serviceAuthoringHandlers) createWorkspaceService(w http.ResponseWriter, r *http.Request) {
	raw, ok := h.readStrictJSONBody(w, r)
	if !ok {
		return
	}
	wsID := workspaceIDFromContext(r.Context())
	res, err := h.store.CreateWorkspaceService(r.Context(), wsID, raw)
	if err != nil {
		h.writeError(w, r, "creating workspace service", err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusCreated, res)
}

func (h *serviceAuthoringHandlers) getWorkspaceService(w http.ResponseWriter, r *http.Request) {
	serviceID, ok := parseStrictPathUUID(chi.URLParam(r, "serviceId"))
	if !ok {
		writeProblem(w, h.logger, http.StatusBadRequest, serviceauthoring.CodeInvalidRequest, "Bad Request", "Invalid serviceId path parameter.")
		return
	}
	wsID := workspaceIDFromContext(r.Context())
	res, err := h.store.GetWorkspaceService(r.Context(), wsID, serviceID)
	if err != nil {
		h.writeError(w, r, "reading workspace service", err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, res)
}

func (h *serviceAuthoringHandlers) updateWorkspaceService(w http.ResponseWriter, r *http.Request) {
	serviceID, ok := parseStrictPathUUID(chi.URLParam(r, "serviceId"))
	if !ok {
		writeProblem(w, h.logger, http.StatusBadRequest, serviceauthoring.CodeInvalidRequest, "Bad Request", "Invalid serviceId path parameter.")
		return
	}
	raw, ok := h.readStrictJSONBody(w, r)
	if !ok {
		return
	}
	wsID := workspaceIDFromContext(r.Context())
	res, err := h.store.UpdateWorkspaceService(r.Context(), wsID, serviceID, raw)
	if err != nil {
		h.writeError(w, r, "updating workspace service", err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, res)
}

func (h *serviceAuthoringHandlers) getPublicServiceDetail(w http.ResponseWriter, r *http.Request) {
	if h.store == nil {
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Service authoring is unavailable.")
		return
	}
	designerSlug := chi.URLParam(r, "designerSlug")
	serviceSlug := chi.URLParam(r, "serviceSlug")
	res, err := h.store.GetPublicServiceDetailProjection(r.Context(), designerSlug, serviceSlug)
	if err != nil {
		h.writeError(w, r, "reading public service detail", err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, res)
}

func (h *serviceAuthoringHandlers) getWorkspaceServiceRevision(w http.ResponseWriter, r *http.Request) {
	serviceID, ok := parseStrictPathUUID(chi.URLParam(r, "serviceId"))
	if !ok {
		writeProblem(w, h.logger, http.StatusBadRequest, serviceauthoring.CodeInvalidRequest, "Bad Request", "Invalid serviceId path parameter.")
		return
	}
	rev, ok := serviceauthoring.ParseStrictPositiveRevision(chi.URLParam(r, "serviceRevision"))
	if !ok {
		writeProblem(w, h.logger, http.StatusBadRequest, serviceauthoring.CodeInvalidRequest, "Bad Request", "Invalid serviceRevision path parameter.")
		return
	}
	wsID := workspaceIDFromContext(r.Context())
	res, err := h.store.GetWorkspaceServiceRevision(r.Context(), wsID, serviceID, rev)
	if err != nil {
		h.writeError(w, r, "reading workspace service revision", err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, res)
}

func (h *serviceAuthoringHandlers) readStrictJSONBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		writeProblem(w, h.logger, http.StatusBadRequest, serviceauthoring.CodeInvalidRequest, "Bad Request", "Request Content-Type must be application/json.")
		return nil, false
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxJSONBodyBytes))
	if err != nil {
		writeProblem(w, h.logger, http.StatusBadRequest, serviceauthoring.CodeInvalidRequest, "Bad Request", "Request body could not be read.")
		return nil, false
	}
	return body, true
}

func (h *serviceAuthoringHandlers) writeError(w http.ResponseWriter, r *http.Request, action string, err error) {
	if pErr, ok := errors.AsType[*serviceauthoring.ProblemError](err); ok {
		fieldErrs := make([]FieldError, 0, len(pErr.Errors))
		for _, fe := range pErr.Errors {
			fieldErrs = append(fieldErrs, FieldError{Pointer: fe.Pointer, Message: fe.Message})
		}
		writeProblem(w, h.logger, pErr.Status, pErr.Code, pErr.Title, pErr.Detail, fieldErrs...)
		return
	}
	h.logger.ErrorContext(r.Context(), action, "error", err)
	writeProblem(w, h.logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
}

func parseStrictPathUUID(raw string) (uuid.UUID, bool) {
	if len(raw) != 36 {
		return uuid.Nil, false
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return uuid.Nil, false
	}
	return id, true
}
