package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"math"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

type accountEntryHandlers struct {
	auth              *auth.Service
	email             boundaries.AccountEmailSender
	emailPending      *sync.WaitGroup
	emailSlots        chan struct{}
	resetEmailSlots   chan struct{}
	logger            *slog.Logger
	webBaseURL        string
	trustedProxies    []netip.Prefix
	registerLimit     *rateLimiter
	passwordLimit     *rateLimiter
	resendLimit       *rateLimiter
	confirmLimit      *rateLimiter
	resetRequestLimit *rateLimiter
	resetConfirmLimit *rateLimiter

	registrationEnabled bool
}

type accountPasswordRequest struct {
	Email    string                `json:"email"`
	Password *string               `json:"password"`
	ReturnTo OptionalField[string] `json:"returnTo"`
}

type accountAuthResponse struct {
	Session          accountSessionResponse `json:"session"`
	SessionExpiresAt time.Time              `json:"sessionExpiresAt"`
	ReturnTo         auth.ReturnDestination `json:"returnTo"`
}

func (h *accountEntryHandlers) register(w http.ResponseWriter, r *http.Request) {
	if !h.registrationEnabled {
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "registration_disabled", "Service Unavailable", "Public password registration is currently disabled.")
		return
	}
	if !h.available(w) || !h.allow(w, r, h.registerLimit) {
		return
	}
	input, ok := h.passwordRequest(w, r)
	if !ok {
		return
	}
	dispatch, ok := h.reserveVerification(w)
	if !ok {
		return
	}
	defer dispatch(nil)

	entry, verification, err := h.auth.RegisterPasswordAccount(r.Context(), input)
	switch {
	case errors.Is(err, auth.ErrInvalidAccountEmail):
		h.badRequest(w)
	case errors.Is(err, auth.ErrInvalidNewPassword):
		h.invalidPassword(w, "/password")
	case errors.Is(err, auth.ErrRegistrationConflict):
		writeProblem(w, h.logger, http.StatusConflict, "registration_conflict", "Conflict", "Registration could not be completed for this email.")
	case err != nil:
		h.internalError(w, r, "registering Account", err)
	default:
		dispatch(&verification)
		h.writeAccountEntry(w, http.StatusCreated, entry)
	}
}

func (h *accountEntryHandlers) signIn(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) || !h.allow(w, r, h.passwordLimit) {
		return
	}
	input, ok := h.passwordRequest(w, r)
	if !ok {
		return
	}
	if length := utf8.RuneCountInString(input.Password); length < 1 || length > 128 {
		h.badRequest(w)
		return
	}
	entry, err := h.auth.SignInPasswordAccount(r.Context(), input)
	switch {
	case errors.Is(err, auth.ErrInvalidAccountEmail):
		h.badRequest(w)
	case errors.Is(err, auth.ErrInvalidCredentials):
		writeProblem(w, h.logger, http.StatusUnauthorized, "invalid_credentials", "Unauthorized", "Email or password is incorrect.")
	case err != nil:
		h.internalError(w, r, "signing in to Account", err)
	default:
		h.writeAccountEntry(w, http.StatusOK, entry)
	}
}

func accountSessionToken(r *http.Request) string {
	cookie, err := r.Cookie(accountSessionCookieName)
	if err != nil {
		return ""
	}
	return cookie.Value
}

func (h *accountEntryHandlers) writeAccountEntry(w http.ResponseWriter, status int, entry auth.AccountEntry) {
	http.SetCookie(w, &http.Cookie{
		Name:     accountSessionCookieName,
		Value:    entry.Token,
		Path:     "/api/v2",
		Expires:  entry.ExpiresAt,
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteLaxMode,
	})
	writeJSONResponse(w, h.logger, status, accountAuthResponse{
		Session: accountSessionResponse{
			AccountID: entry.Identity.AccountID, EmailVerified: entry.Identity.EmailVerified, WorkspaceID: entry.Identity.WorkspaceID,
		},
		SessionExpiresAt: entry.ExpiresAt,
		ReturnTo:         entry.ReturnTo,
	})
}

func (h *accountEntryHandlers) passwordRequest(w http.ResponseWriter, r *http.Request) (auth.AccountPasswordInput, bool) {
	var req accountPasswordRequest
	err := decodeStrictJSON(w, r, &req)
	if err != nil || req.Password == nil || !validReturnDestinationInput(req.ReturnTo) {
		h.badRequest(w)
		return auth.AccountPasswordInput{}, false
	}
	return auth.AccountPasswordInput{
		Email: req.Email, Password: *req.Password, PreviousToken: accountSessionToken(r), ReturnTo: req.ReturnTo.Value,
	}, true
}

func validReturnDestinationInput(field OptionalField[string]) bool {
	if !field.Present {
		return true
	}
	return !field.Null && field.Value != "" && utf8.RuneCountInString(field.Value) <= 512
}

func (h *accountEntryHandlers) tryReserveEmailSlot(slots chan struct{}) (func(func(context.Context)), bool) {
	select {
	case slots <- struct{}{}:
	default:
		return nil, false
	}

	reserved := true
	return func(send func(context.Context)) {
		if !reserved {
			return
		}
		reserved = false
		if send == nil {
			<-slots
			return
		}
		h.emailPending.Go(func() {
			defer func() { <-slots }()
			ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
			defer cancel()
			send(ctx)
		})
	}, true
}

func (h *accountEntryHandlers) reserveVerification(w http.ResponseWriter) (func(*auth.AccountVerification), bool) {
	if h.email == nil || h.webBaseURL == "" {
		h.emailUnavailable(w, "Verification email delivery is unavailable.")
		return nil, false
	}
	dispatch, ok := h.tryReserveEmailSlot(h.emailSlots)
	if !ok {
		h.emailUnavailable(w, "Verification email delivery is unavailable.")
		return nil, false
	}
	return func(verification *auth.AccountVerification) {
		if verification == nil {
			dispatch(nil)
			return
		}
		fragment := url.Values{"token": {verification.Token}, "returnTo": {verification.ReturnTo.Path}}
		message := boundaries.AccountVerificationEmail{
			To:        verification.Email,
			VerifyURL: h.webBaseURL + "/auth/email-verification#" + fragment.Encode(),
			ExpiresAt: verification.ExpiresAt,
		}
		dispatch(func(ctx context.Context) {
			if err := h.email.SendAccountVerification(ctx, message); err != nil {
				h.logger.Warn("Account verification email failed")
			}
		})
	}, true
}

func (h *accountEntryHandlers) invalidPassword(w http.ResponseWriter, pointer string) {
	writeProblem(w, h.logger, http.StatusUnprocessableEntity, "invalid_password", "Unprocessable Entity", "Password does not meet the requirements.", FieldError{
		Pointer: pointer, Message: "Use 12 to 128 characters with no control characters and at least one non-space character.",
	})
}

func (h *accountEntryHandlers) emailUnavailable(w http.ResponseWriter, detail string) {
	writeProblem(w, h.logger, http.StatusServiceUnavailable, "email_unavailable", "Service Unavailable", detail)
}

func (h *accountEntryHandlers) available(w http.ResponseWriter) bool {
	if h.auth != nil {
		return true
	}
	writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Authentication service is unavailable.")
	return false
}

func (h *accountEntryHandlers) allow(w http.ResponseWriter, r *http.Request, limiter *rateLimiter) bool {
	allowed, retryAfter := limiter.Allow(clientIPKey(r, h.trustedProxies), time.Now())
	if !allowed {
		w.Header().Set("Retry-After", strconv.Itoa(max(int(math.Ceil(retryAfter.Seconds())), 1)))
		writeProblem(w, h.logger, http.StatusTooManyRequests, "rate_limited", "Too Many Requests", "Too many requests. Wait before retrying.")
	}
	return allowed
}

func (h *accountEntryHandlers) badRequest(w http.ResponseWriter) {
	writeProblem(w, h.logger, http.StatusBadRequest, "bad_request", "Bad Request", "Request body must be valid JSON matching this operation.")
}

func (h *accountEntryHandlers) internalError(w http.ResponseWriter, r *http.Request, action string, err error) {
	h.logger.ErrorContext(r.Context(), action, "error", err)
	writeProblem(w, h.logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
}
