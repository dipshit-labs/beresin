package httpapi

import (
	"errors"
	"net/http"
	"time"
	"unicode/utf8"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
)

type accountResendRequest struct {
	ReturnTo OptionalField[string] `json:"returnTo"`
}

type accountVerificationReceipt struct {
	Purpose   string    `json:"purpose"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type accountConfirmRequest struct {
	Token    string                `json:"token"`
	ReturnTo OptionalField[string] `json:"returnTo"`
}

func (h *accountEntryHandlers) resendVerification(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) || !h.allow(w, r, h.resendLimit) {
		return
	}
	sessionToken := accountSessionToken(r)
	identity, err := h.auth.AuthenticateAccount(r.Context(), sessionToken)
	switch {
	case errors.Is(err, auth.ErrInvalidAccountSession):
		writeAccountSessionUnauthorized(w, h.logger)
		return
	case err != nil:
		h.internalError(w, r, "authenticating Account verification resend", err)
		return
	case identity.EmailVerified:
		h.emailAlreadyVerified(w)
		return
	}

	var req accountResendRequest
	if err := decodeStrictJSON(w, r, &req); err != nil || !validReturnDestinationInput(req.ReturnTo) {
		h.badRequest(w)
		return
	}
	dispatch, ok := h.reserveVerification(w)
	if !ok {
		return
	}
	defer dispatch(nil)

	verification, err := h.auth.ResendAccountVerification(r.Context(), sessionToken, req.ReturnTo.Value)
	switch {
	case errors.Is(err, auth.ErrInvalidAccountSession):
		writeAccountSessionUnauthorized(w, h.logger)
	case errors.Is(err, auth.ErrEmailAlreadyVerified):
		h.emailAlreadyVerified(w)
	case errors.Is(err, auth.ErrAccountEmailMissing):
		h.verificationUnavailable(w)
	case err != nil:
		h.internalError(w, r, "resending Account verification", err)
	default:
		dispatch(&verification)
		writeJSONResponse(w, h.logger, http.StatusAccepted, accountVerificationReceipt{
			Purpose: auth.AccountVerificationPurpose, ExpiresAt: verification.ExpiresAt,
		})
	}
}

func (h *accountEntryHandlers) confirmVerification(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) || !h.allow(w, r, h.confirmLimit) {
		return
	}
	var req accountConfirmRequest
	if err := decodeStrictJSON(w, r, &req); err != nil || req.Token == "" || utf8.RuneCountInString(req.Token) > 512 ||
		!validReturnDestinationInput(req.ReturnTo) {
		h.badRequest(w)
		return
	}
	result, err := h.auth.ConfirmAccountVerification(r.Context(), req.Token, accountSessionToken(r), req.ReturnTo.Value)
	switch {
	case errors.Is(err, auth.ErrVerificationTokenExpired):
		writeProblem(w, h.logger, http.StatusUnprocessableEntity, "verification_token_expired", "Unprocessable Entity", "This verification link has expired.")
	case errors.Is(err, auth.ErrInvalidVerificationToken):
		writeProblem(w, h.logger, http.StatusUnprocessableEntity, "invalid_verification_token", "Unprocessable Entity", "This verification link is invalid.")
	case err != nil:
		h.internalError(w, r, "confirming Account verification", err)
	default:
		writeJSONResponse(w, h.logger, http.StatusOK, result)
	}
}

func (h *accountEntryHandlers) emailAlreadyVerified(w http.ResponseWriter) {
	writeProblem(w, h.logger, http.StatusConflict, "email_already_verified", "Conflict", "The Account email is already verified.")
}

func (h *accountEntryHandlers) verificationUnavailable(w http.ResponseWriter) {
	writeProblem(w, h.logger, http.StatusServiceUnavailable, "email_unavailable", "Service Unavailable", "Verification email delivery is unavailable.")
}
