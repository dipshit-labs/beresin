package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

type passwordResetRequest struct {
	Email    string                `json:"email"`
	ReturnTo OptionalField[string] `json:"returnTo"`
}

type passwordResetRequestReceipt struct {
	Accepted bool `json:"accepted"`
}

type passwordResetConfirmRequest struct {
	Token       string                `json:"token"`
	NewPassword *string               `json:"newPassword"`
	ReturnTo    OptionalField[string] `json:"returnTo"`
}

func (h *accountEntryHandlers) requestPasswordReset(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) || !h.allow(w, r, h.resetRequestLimit) {
		return
	}
	var req passwordResetRequest
	if err := decodeStrictJSON(w, r, &req); err != nil || !validAccountEmailInput(req.Email) || !validReturnDestinationInput(req.ReturnTo) {
		h.badRequest(w)
		return
	}
	if h.email == nil || h.webBaseURL == "" {
		h.emailUnavailable(w, "Password reset email delivery is unavailable.")
		return
	}
	dispatch, ok := h.reservePasswordReset()
	if !ok {
		h.logger.WarnContext(r.Context(), "Account password reset email delivery saturated")
		writeJSONResponse(w, h.logger, http.StatusAccepted, passwordResetRequestReceipt{Accepted: true})
		return
	}
	defer dispatch(nil)

	reset, eligible, err := h.auth.RequestAccountPasswordReset(r.Context(), req.Email, req.ReturnTo.Value)
	switch {
	case errors.Is(err, auth.ErrInvalidAccountEmail):
		h.badRequest(w)
	case err != nil:
		h.logger.ErrorContext(r.Context(), "requesting Account password reset", "error", err)
		writeJSONResponse(w, h.logger, http.StatusAccepted, passwordResetRequestReceipt{Accepted: true})
	default:
		if eligible {
			dispatch(&reset)
		}
		writeJSONResponse(w, h.logger, http.StatusAccepted, passwordResetRequestReceipt{Accepted: true})
	}
}

func validAccountEmailInput(email string) bool {
	if utf8.RuneCountInString(email) > 254 {
		return false
	}
	return auth.IsValidEmail(strings.ToLower(strings.TrimSpace(email)))
}

func (h *accountEntryHandlers) reservePasswordReset() (func(*auth.AccountPasswordReset), bool) {
	dispatch, ok := h.tryReserveEmailSlot(h.resetEmailSlots)
	if !ok {
		return nil, false
	}
	return func(reset *auth.AccountPasswordReset) {
		if reset == nil {
			dispatch(nil)
			return
		}
		fragment := url.Values{"token": {reset.Token}, "returnTo": {reset.ReturnTo.Path}}
		message := boundaries.AccountPasswordResetEmail{
			To:        reset.Email,
			ResetURL:  h.webBaseURL + "/auth/password-reset#" + fragment.Encode(),
			ExpiresAt: reset.ExpiresAt,
		}
		dispatch(func(ctx context.Context) {
			if err := h.email.SendAccountPasswordReset(ctx, message); err != nil {
				h.logger.Warn("Account password reset email failed")
			}
		})
	}, true
}

func (h *accountEntryHandlers) confirmPasswordReset(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) || !h.allow(w, r, h.resetConfirmLimit) {
		return
	}
	var req passwordResetConfirmRequest
	if err := decodeStrictJSON(w, r, &req); err != nil || req.Token == "" || utf8.RuneCountInString(req.Token) > 512 ||
		req.NewPassword == nil || !validReturnDestinationInput(req.ReturnTo) {
		h.badRequest(w)
		return
	}

	result, err := h.auth.ConfirmAccountPasswordReset(r.Context(), req.Token, *req.NewPassword, req.ReturnTo.Value)
	switch {
	case errors.Is(err, auth.ErrInvalidNewPassword):
		h.invalidPassword(w, "/newPassword")
	case errors.Is(err, auth.ErrPasswordResetTokenExpired):
		writeProblem(w, h.logger, http.StatusUnprocessableEntity, "password_reset_token_expired", "Unprocessable Entity", "This password reset link has expired.")
	case errors.Is(err, auth.ErrInvalidPasswordResetToken):
		writeProblem(w, h.logger, http.StatusUnprocessableEntity, "invalid_password_reset_token", "Unprocessable Entity", "This password reset link is invalid.")
	case err != nil:
		h.internalError(w, r, "confirming Account password reset", err)
	default:
		clearAccountSessionCookie(w)
		writeJSONResponse(w, h.logger, http.StatusOK, result)
	}
}

func clearAccountSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     accountSessionCookieName,
		Value:    "",
		Path:     "/api/v2",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteLaxMode,
	})
}
