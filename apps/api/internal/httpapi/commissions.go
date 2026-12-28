package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

const (
	guestSessionCookieName   = "guest_session"
	briefSubmissionKeyHeader = "Idempotency-Key"
	maxMoneyAmount           = 9_007_199_254_740_991
)

type commissionHandlers struct {
	store                   *commission.Store
	auth                    *auth.Service
	email                   boundaries.EmailSender
	demoVerificationByEmail bool
	webBaseURL              string
	logger                  *slog.Logger
	trustedProxies          []netip.Prefix
	submitLimit             *rateLimiter
	uploadLimit             *rateLimiter
	verifyLimit             *rateLimiter
	resendLimit             *rateLimiter
	emailSlots              chan struct{}
	demoEmailSlots          chan struct{}
	emailPending            *sync.WaitGroup
}

type budgetRequest struct {
	Amount   *int64 `json:"amount"`
	Currency string `json:"currency"`
}

type briefSubmissionRequest struct {
	ClientName        string                                      `json:"clientName"`
	ClientEmail       string                                      `json:"clientEmail"`
	Description       string                                      `json:"description"`
	PreferredDeadline OptionalField[string]                       `json:"preferredDeadline"`
	Budget            OptionalField[budgetRequest]                `json:"budget"`
	Attachments       OptionalField[[]commission.AttachmentClaim] `json:"attachments"`
	Answers           OptionalField[[]commission.AnswerInput]     `json:"answers"`
}

func (req briefSubmissionRequest) input() (commission.BriefSubmission, error) {
	var deadline *time.Time
	if req.PreferredDeadline.Present {
		date, err := time.Parse(time.DateOnly, req.PreferredDeadline.Value)
		if err != nil || date.Year() < 1 {
			return commission.BriefSubmission{}, &commission.InvalidField{Pointer: "/preferredDeadline", Message: "must be a date in YYYY-MM-DD format"}
		}
		deadline = &date
	}
	var budget *catalog.PricedAmount
	if req.Budget.Present {
		value := req.Budget.Value
		if req.Budget.Null || value.Amount == nil || *value.Amount < 0 || *value.Amount > maxMoneyAmount {
			return commission.BriefSubmission{}, &commission.InvalidField{Pointer: "/budget", Message: "must have a valid nonnegative amount and the Workspace currency"}
		}
		budget = &catalog.PricedAmount{Amount: *value.Amount, Currency: value.Currency}
	}

	switch {
	case strings.TrimSpace(req.ClientName) == "" || strings.ContainsRune(req.ClientName, 0):
		return commission.BriefSubmission{}, &commission.InvalidField{Pointer: "/clientName", Message: "must be a non-empty name"}
	case len(req.ClientEmail) > 254 || !auth.IsValidEmail(req.ClientEmail):
		return commission.BriefSubmission{}, &commission.InvalidField{Pointer: "/clientEmail", Message: "must be a valid email address"}
	case strings.TrimSpace(req.Description) == "" || strings.ContainsRune(req.Description, 0):
		return commission.BriefSubmission{}, &commission.InvalidField{Pointer: "/description", Message: "must be a non-empty description"}
	case req.Attachments.Null || len(req.Attachments.Value) > commission.MaxBriefAttachments:
		return commission.BriefSubmission{}, &commission.InvalidField{Pointer: "/attachments", Message: "must be a list of at most five uploads"}
	case req.Answers.Null || len(req.Answers.Value) > 3:
		return commission.BriefSubmission{}, &commission.InvalidField{Pointer: "/answers", Message: "must be a list of at most three answers"}
	}

	seen := make(map[uuid.UUID]bool, len(req.Attachments.Value))
	for _, claim := range req.Attachments.Value {
		if claim.FileID == uuid.Nil || claim.ClaimToken == "" || seen[claim.FileID] {
			return commission.BriefSubmission{}, &commission.InvalidField{Pointer: "/attachments", Message: "each attachment needs a distinct file ID and its claim token"}
		}
		seen[claim.FileID] = true
	}
	for _, answer := range req.Answers.Value {
		if strings.ContainsRune(answer.Value, 0) {
			return commission.BriefSubmission{}, &commission.InvalidField{Pointer: "/answers", Message: "answers cannot contain null characters"}
		}
	}

	return commission.BriefSubmission{
		ClientName: req.ClientName, ClientEmail: req.ClientEmail, Description: req.Description,
		PreferredDeadline: deadline, Budget: budget, Attachments: req.Attachments.Value, Answers: req.Answers.Value,
	}, nil
}

func (h *commissionHandlers) submitBrief(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) || !h.allow(w, r, h.submitLimit) {
		return
	}
	var key uuid.UUID
	if values := r.Header.Values(briefSubmissionKeyHeader); len(values) != 0 {
		parsed, err := uuid.Parse(values[0])
		if len(values) != 1 || err != nil || len(values[0]) != 36 || parsed.Version() != 4 || parsed.Variant() != uuid.RFC4122 {
			writeProblem(w, h.logger, http.StatusBadRequest, "invalid_idempotency_key", "Bad Request", "Idempotency-Key must be a randomly generated UUIDv4.")
			return
		}
		key = parsed
	}
	var req briefSubmissionRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		h.badJSON(w)
		return
	}
	in, err := req.input()
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	var dispatch func(*boundaries.MagicLinkEmail)
	defer func() {
		if dispatch != nil {
			dispatch(nil)
		}
	}()
	out, err := h.store.SubmitBrief(r.Context(), serviceSlugs(r), in, key, func(demo bool) error {
		var err error
		dispatch, err = h.reserveVerificationDelivery(demo)
		return err
	})
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	receipt := struct {
		CommissionID        uuid.UUID `json:"commissionId"`
		CommissionURL       string    `json:"commissionUrl"`
		DemoVerificationURL string    `json:"demoVerificationUrl,omitempty"`
	}{
		CommissionID:        out.CommissionID,
		CommissionURL:       commissionPage(out.CommissionID),
		DemoVerificationURL: h.deliverVerification(out.CommissionID, out.Verification, dispatch),
	}
	writeJSONResponse(w, h.logger, http.StatusCreated, receipt)
}

func (h *commissionHandlers) reserveBriefUpload(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) || !h.allow(w, r, h.uploadLimit) {
		return
	}
	var file commission.UploadFile
	if err := decodeStrictJSON(w, r, &file); err != nil {
		h.badJSON(w)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	out, err := h.store.ReserveUpload(ctx, serviceSlugs(r), file)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusCreated, out)
}

func (h *commissionHandlers) verifyGuest(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) || !h.allow(w, r, h.verifyLimit) {
		return
	}
	var req struct {
		Token string `json:"token"`
	}
	if err := decodeStrictJSON(w, r, &req); err != nil || req.Token == "" {
		h.badJSON(w)
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "commissionId"))
	if err != nil {
		h.writeError(w, r, auth.ErrInvalidGuestVerification)
		return
	}
	token, err := h.auth.RedeemGuestVerification(r.Context(), id, req.Token)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: guestSessionCookieName, Value: token, Path: apiCookiePath,
		MaxAge: int(auth.GuestSessionTTL.Seconds()), HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode,
	})
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

func (h *commissionHandlers) resendVerification(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) || !h.allow(w, r, h.resendLimit) {
		return
	}
	var response struct {
		DemoVerificationURL string `json:"demoVerificationUrl,omitempty"`
	}
	if id, err := uuid.Parse(chi.URLParam(r, "commissionId")); err == nil {
		var dispatch func(*boundaries.MagicLinkEmail)
		defer func() {
			if dispatch != nil {
				dispatch(nil)
			}
		}()
		verification, err := h.auth.ResendGuestVerification(r.Context(), id, func(demo bool) bool {
			var err error
			dispatch, err = h.reserveVerificationDelivery(demo)
			// Keep unavailable delivery indistinguishable from an unknown Commission.
			return err == nil
		})
		if err != nil {
			h.writeError(w, r, err)
			return
		}
		response.DemoVerificationURL = h.deliverVerification(id, verification, dispatch)
	}
	writeJSONResponse(w, h.logger, http.StatusAccepted, response)
}

// Reserve delivery before committing a verification token. Inline demo links
// need no slot. The caller releases a reservation with nil if it does not send.
func (h *commissionHandlers) reserveVerificationDelivery(demo bool) (func(*boundaries.MagicLinkEmail), error) {
	if demo && !h.demoVerificationByEmail {
		return nil, nil
	}
	if h.email == nil {
		return nil, commission.ErrEmailUnavailable
	}
	slots := h.emailSlots
	if demo {
		slots = h.demoEmailSlots
	}
	select {
	case slots <- struct{}{}:
	default:
		return nil, commission.ErrEmailBusy
	}

	reserved := true
	return func(msg *boundaries.MagicLinkEmail) {
		if !reserved {
			return
		}
		reserved = false
		if msg == nil {
			<-slots
			return
		}
		h.emailPending.Go(func() {
			defer func() { <-slots }()
			ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
			defer cancel()
			if err := h.email.SendMagicLink(ctx, *msg); err != nil {
				h.logger.Warn("Guest Client verification email failed", "commission_id", msg.CommissionID)
			}
		})
	}, nil
}

func (h *commissionHandlers) deliverVerification(id uuid.UUID, verification auth.GuestVerification, dispatch func(*boundaries.MagicLinkEmail)) string {
	if verification.Token == "" {
		return ""
	}
	link := commissionPage(id) + "#" + url.Values{"token": {verification.Token}}.Encode()
	if verification.Demo && !h.demoVerificationByEmail {
		return link
	}
	dispatch(&boundaries.MagicLinkEmail{
		To: verification.Email, CommissionID: id, Token: verification.Token,
		VerifyURL: h.webBaseURL + link, ExpiresAt: verification.ExpiresAt,
	})
	return ""
}

func commissionPage(id uuid.UUID) string { return "/commissions/" + id.String() }

func serviceSlugs(r *http.Request) commission.ServiceSlugs {
	return commission.ServiceSlugs{Designer: chi.URLParam(r, "designerSlug"), Service: chi.URLParam(r, "serviceSlug")}
}

func (h *commissionHandlers) available(w http.ResponseWriter) bool {
	if h.store != nil {
		return true
	}
	writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Commission service is unavailable.")
	return false
}

func (h *commissionHandlers) allow(w http.ResponseWriter, r *http.Request, limiter *rateLimiter) bool {
	allowed, retryAfter := limiter.Allow(clientIPKey(r, h.trustedProxies), time.Now())
	if allowed {
		return true
	}
	seconds := max(int((retryAfter+time.Second-1)/time.Second), 1)
	w.Header().Set("Retry-After", strconv.Itoa(seconds))
	writeProblem(w, h.logger, http.StatusTooManyRequests, "rate_limited", "Too Many Requests", "Wait before retrying.")
	return false
}

func (h *commissionHandlers) badJSON(w http.ResponseWriter) {
	writeProblem(w, h.logger, http.StatusBadRequest, "bad_request", "Bad Request", "Request body must be valid JSON matching the API schema.")
}

func (h *commissionHandlers) writeError(w http.ResponseWriter, r *http.Request, err error) {
	var invalid *commission.InvalidField
	var conflict *commission.Conflict
	var capacity *commission.Capacity
	switch {
	case errors.As(err, &capacity):
		const code = "capacity_confirmation_required"
		writeProblemResponse(w, h.logger, Problem{
			Type: problemBaseType + code, Title: "Conflict", Status: http.StatusConflict,
			Code: code, Detail: capacity.Error(), Capacity: capacity,
		})
	case errors.As(err, &conflict):
		writeProblem(w, h.logger, http.StatusConflict, conflict.Code, "Conflict", conflict.Message)
	case errors.As(err, &invalid):
		writeProblem(w, h.logger, http.StatusUnprocessableEntity, "validation_error", "Unprocessable Entity", "Check the submitted fields.",
			FieldError{Pointer: invalid.Pointer, Message: invalid.Message})
	case errors.Is(err, commission.ErrNotFound):
		writeProblem(w, h.logger, http.StatusNotFound, "not_found", "Not Found", "The requested resource was not found.")
	case errors.Is(err, commission.ErrIntakeClosed):
		writeProblem(w, h.logger, http.StatusConflict, "intake_closed", "Conflict", "This Service is not accepting Briefs.")
	case errors.Is(err, commission.ErrSubmissionKeyConflict):
		writeProblem(w, h.logger, http.StatusConflict, "idempotency_key_conflict", "Conflict", "This Idempotency-Key was already used for a different Brief submission.")
	case errors.Is(err, auth.ErrInvalidGuestVerification), errors.Is(err, auth.ErrUnauthorized):
		writeProblem(w, h.logger, http.StatusUnauthorized, "unauthorized", "Unauthorized", "A valid session or verification token is required.")
	case errors.Is(err, commission.ErrEmailUnavailable):
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "verification_unavailable", "Service Unavailable", "Guest Client verification email is unavailable.")
	case errors.Is(err, commission.ErrEmailBusy):
		w.Header().Set("Retry-After", "1")
		writeProblem(w, h.logger, http.StatusTooManyRequests, "rate_limited", "Too Many Requests", "Verification email is busy. Wait before retrying.")
	case errors.Is(err, commission.ErrStorageUnavailable):
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "storage_unavailable", "Service Unavailable", "Private file storage is unavailable.")
	default:
		h.logger.ErrorContext(r.Context(), "Commission request failed", "error", err)
		writeProblem(w, h.logger, http.StatusInternalServerError, "internal_error", "Internal Server Error", "An unexpected error occurred.")
	}
}
