package httpapi

import (
	"context"
	"crypto/subtle"
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
)

type demoHandlers struct {
	resetter  *seed.Resetter
	auth      *authHandlers
	operator  string
	autoReset bool
}

func (h demoHandlers) launcher(w http.ResponseWriter, r *http.Request) {
	if h.resetter == nil {
		h.writeError(w, r, seed.ErrResetStorage)
		return
	}
	response, err := h.resetter.Launcher(r.Context(), h.autoReset)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	writeJSONResponse(w, h.auth.logger, http.StatusOK, response)
}

func (h demoHandlers) startDesignerSession(w http.ResponseWriter, r *http.Request) {
	if h.auth.auth == nil {
		h.writeError(w, r, seed.ErrResetStorage)
		return
	}
	if allowed, retryAfter := h.auth.limiter.Allow(clientIPKey(r, h.auth.trustedProxies), time.Now()); !allowed {
		w.Header().Set("Retry-After", strconv.Itoa(max(int(math.Ceil(retryAfter.Seconds())), 1)))
		writeProblem(w, h.auth.logger, http.StatusTooManyRequests, "rate_limited", "Too Many Requests", "Wait before starting another session.")
		return
	}
	_, token, err := h.auth.auth.StartDemoDesignerSession(r.Context())
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	h.auth.setDesignerCookie(w, token)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

type demoResetAcceptedResponse struct {
	ResetCommitted        bool `json:"resetCommitted"`
	StorageCleanupPending bool `json:"storageCleanupPending"`
}

func (h demoHandlers) reset(w http.ResponseWriter, r *http.Request) {
	scheme, secret, present := strings.Cut(r.Header.Get("Authorization"), " ")
	if h.operator == "" || !present || !strings.EqualFold(scheme, "Bearer") ||
		subtle.ConstantTimeCompare([]byte(secret), []byte(h.operator)) != 1 {
		w.Header().Set("WWW-Authenticate", "Bearer")
		writeProblem(w, h.auth.logger, http.StatusUnauthorized, "unauthorized", "Unauthorized", "A valid demo operator credential is required.")
		return
	}
	var cleanupOnly bool
	switch r.URL.Query().Get("cleanupOnly") {
	case "", "false":
	case "true":
		cleanupOnly = true
	default:
		writeProblem(w, h.auth.logger, http.StatusBadRequest, "invalid_query_parameter", "Bad Request", "cleanupOnly must be true or false.")
		return
	}
	if h.resetter == nil {
		h.writeError(w, r, seed.ErrResetStorage)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	var err error
	if cleanupOnly {
		err = h.resetter.CleanRetiredStorage(ctx)
	} else {
		err = h.resetter.Reset(ctx)
	}
	if err != nil {
		if errors.Is(err, seed.ErrCleanupPending) {
			h.auth.logger.WarnContext(r.Context(), "demo reset committed; retired storage cleanup pending", "error", err)
			writeJSONResponse(w, h.auth.logger, http.StatusAccepted, demoResetAcceptedResponse{
				ResetCommitted:        true,
				StorageCleanupPending: true,
			})
			return
		}
		h.writeError(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

func (h demoHandlers) writeError(w http.ResponseWriter, r *http.Request, err error) {
	logger := h.auth.logger
	switch {
	case errors.Is(err, seed.ErrDemoNotFound), errors.Is(err, pgx.ErrNoRows):
		writeProblem(w, logger, http.StatusNotFound, "demo_not_found", "Not Found", "The demo Workspace is unavailable.")
	case errors.Is(err, seed.ErrResetInFlight):
		writeProblem(w, logger, http.StatusConflict, "demo_reset_in_progress", "Conflict", "A demo reset is already running.")
	case errors.Is(err, seed.ErrResetStorage):
		logger.WarnContext(r.Context(), "demo storage unavailable", "error", err)
		writeProblem(w, logger, http.StatusServiceUnavailable, "demo_unavailable", "Service Unavailable", "Demo storage is unavailable.")
	default:
		logger.ErrorContext(r.Context(), "demo request failed", "error", err)
		writeProblem(w, logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
	}
}
