package httpapi

import (
	"errors"
	"log/slog"
	"net/http"

	"github.com/google/uuid"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
)

const accountSessionCookieName = "account_session"

type accountSessionResponse struct {
	AccountID     uuid.UUID  `json:"accountId"`
	EmailVerified bool       `json:"emailVerified"`
	WorkspaceID   *uuid.UUID `json:"workspaceId,omitempty"`
}

type resolveReturnRequest struct {
	ReturnTo OptionalField[string] `json:"returnTo"`
}

func handleAccountSession(authSvc *auth.Service, logger *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token, ok := requireAccountSessionToken(w, r, authSvc, logger)
		if !ok {
			return
		}

		identity, err := authSvc.AuthenticateAccount(r.Context(), token)
		switch {
		case errors.Is(err, auth.ErrInvalidAccountSession):
			writeAccountSessionUnauthorized(w, logger)
		case err != nil:
			writeAccountSessionInternalError(w, r, logger, "authenticating account session", err)
		default:
			writeJSONResponse(w, logger, http.StatusOK, accountSessionResponse{
				AccountID:     identity.AccountID,
				EmailVerified: identity.EmailVerified,
				WorkspaceID:   identity.WorkspaceID,
			})
		}
	}
}

func handleAccountSignOut(authSvc *auth.Service, logger *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token, ok := requireAccountSessionToken(w, r, authSvc, logger)
		if !ok {
			return
		}

		err := authSvc.SignOutAccount(r.Context(), token)
		switch {
		case errors.Is(err, auth.ErrInvalidAccountSession):
			writeAccountSessionUnauthorized(w, logger)
		case err != nil:
			writeAccountSessionInternalError(w, r, logger, "signing out account session", err)
		default:
			clearAccountSessionCookie(w)
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusNoContent)
		}
	}
}

func handleAccountReturnDestination(authSvc *auth.Service, logger *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token, ok := requireAccountSessionToken(w, r, authSvc, logger)
		if !ok {
			return
		}

		identity, err := authSvc.AuthenticateAccount(r.Context(), token)
		switch {
		case errors.Is(err, auth.ErrInvalidAccountSession):
			writeAccountSessionUnauthorized(w, logger)
			return
		case err != nil:
			writeAccountSessionInternalError(w, r, logger, "authenticating account return destination", err)
			return
		}

		var req resolveReturnRequest
		if err := decodeStrictJSON(w, r, &req); err != nil || !validReturnDestinationInput(req.ReturnTo) {
			writeProblem(w, logger, http.StatusBadRequest, "bad_request", "Bad Request", "Request body must be valid JSON matching this operation.")
			return
		}

		destination, err := authSvc.ResolveAccountReturn(r.Context(), identity, req.ReturnTo.Value)
		if err != nil {
			writeAccountSessionInternalError(w, r, logger, "resolving account return destination", err)
			return
		}

		writeJSONResponse(w, logger, http.StatusOK, destination)
	}
}

func requireAccountSessionToken(w http.ResponseWriter, r *http.Request, authSvc *auth.Service, logger *slog.Logger) (string, bool) {
	if authSvc == nil {
		writeProblem(w, logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Authentication service is unavailable.")
		return "", false
	}
	token := accountSessionToken(r)
	if token == "" {
		writeAccountSessionUnauthorized(w, logger)
		return "", false
	}
	return token, true
}

func writeAccountSessionInternalError(w http.ResponseWriter, r *http.Request, logger *slog.Logger, action string, err error) {
	logger.ErrorContext(r.Context(), action, "error", err)
	writeProblem(w, logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
}

func writeAccountSessionUnauthorized(w http.ResponseWriter, logger *slog.Logger) {
	writeProblem(w, logger, http.StatusUnauthorized, "unauthorized", "Unauthorized", "A valid Account session is required.")
}
