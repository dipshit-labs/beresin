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

func handleAccountSession(authSvc *auth.Service, logger *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie(accountSessionCookieName)
		if err != nil || cookie.Value == "" {
			writeAccountSessionUnauthorized(w, logger)
			return
		}
		if authSvc == nil {
			writeProblem(w, logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Authentication service is unavailable.")
			return
		}

		identity, err := authSvc.AuthenticateAccount(r.Context(), cookie.Value)
		switch {
		case errors.Is(err, auth.ErrInvalidAccountSession):
			writeAccountSessionUnauthorized(w, logger)
		case err != nil:
			logger.ErrorContext(r.Context(), "authenticating account session", "error", err)
			writeProblem(w, logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
		default:
			writeJSONResponse(w, logger, http.StatusOK, accountSessionResponse{
				AccountID:     identity.AccountID,
				EmailVerified: identity.EmailVerified,
				WorkspaceID:   identity.WorkspaceID,
			})
		}
	}
}

func writeAccountSessionUnauthorized(w http.ResponseWriter, logger *slog.Logger) {
	writeProblem(w, logger, http.StatusUnauthorized, "unauthorized", "Unauthorized", "A valid Account session is required.")
}
