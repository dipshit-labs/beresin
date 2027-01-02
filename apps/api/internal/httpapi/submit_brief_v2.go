package httpapi

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

type briefWire struct {
	ServiceRevision   int64                         `json:"serviceRevision"`
	Description       string                        `json:"description"`
	PreferredDeadline string                        `json:"preferredDeadline"`
	Budget            *pricing.Money                `json:"budget"`
	Answers           []pricing.BriefAnswerInput    `json:"answers"`
	Selections        []pricing.BriefAddOnSelection `json:"selections"`
	Attachments       []brief.Claim                 `json:"attachments"`
}

var currencyPatternV2 = regexp.MustCompile("^[A-Z]{3}$")

// Check exact wire names and reject explicit nulls before Go struct decoding
// can silently turn them into omitted or zero-valued fields.
func submissionObject(value any, allowed ...string) bool {
	obj, ok := value.(map[string]any)
	if !ok {
		return false
	}
	for key, v := range obj {
		if v == nil || !slices.Contains(allowed, key) {
			return false
		}
	}
	return true
}

func parseBriefSubmission(w http.ResponseWriter, r *http.Request) (commission.VerifiedSubmission, bool) {
	var in commission.VerifiedSubmission
	var raw json.RawMessage
	if decodeStrictJSON(w, r, &raw) != nil || !utf8.Valid(raw) {
		return in, false
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var fields map[string]any
	if dec.Decode(&fields) != nil || !submissionObject(fields, "serviceRevision", "description", "preferredDeadline", "budget", "answers", "selections", "attachments") {
		return in, false
	}
	var req briefWire
	if decodeJSONObject(raw, &req) != nil || req.Description == "" || req.Answers == nil || req.Selections == nil || req.Attachments == nil || len(req.Attachments) > 5 {
		return in, false
	}
	if req.Budget != nil {
		money, ok := fields["budget"].(map[string]any)
		if !ok || !submissionObject(money, "currency", "amount") || len(money) != 2 || !currencyPatternV2.MatchString(req.Budget.Currency) || req.Budget.Amount < 0 || req.Budget.Amount > pricing.MaxSafeInt {
			return in, false
		}
	}
	if _, ok := fields["preferredDeadline"]; ok {
		date, err := time.Parse(time.DateOnly, req.PreferredDeadline)
		if err != nil {
			return in, false
		}
		in.PreferredDeadline = &date
	}
	for key, names := range map[string][]string{
		"answers": {"fieldId", "type", "value"}, "selections": {"addOnId", "quantity"}, "attachments": {"fileId", "fieldId", "claimToken"},
	} {
		items, ok := fields[key].([]any)
		if !ok {
			return in, false
		}
		for _, item := range items {
			if !submissionObject(item, names...) {
				return in, false
			}
			obj := item.(map[string]any)
			for _, name := range names {
				if name == "fieldId" && key == "attachments" && obj[name] == nil {
					continue
				}
				if obj[name] == nil {
					return in, false
				}
				if strings.HasSuffix(name, "Id") {
					str, ok := obj[name].(string)
					if !ok || len(str) != 36 || uuid.Validate(str) != nil || strings.EqualFold(str, uuid.Nil.String()) {
						return in, false
					}
				}
			}
		}
	}
	// Map encoding sorts object keys while preserving array order and exact
	// numbers. Only this digest crosses the receipt storage boundary.
	for _, rawAnswer := range fields["answers"].([]any) {
		answer := rawAnswer.(map[string]any)
		if value, ok := answer["value"].(json.Number); ok {
			normalized, valid := brief.CanonicalAnswerNumber(value)
			if !valid {
				return in, false
			}
			answer["value"] = normalized
		}
	}
	canonical, err := json.Marshal(fields)
	if err != nil {
		return in, false
	}
	in.Digest = sha256.Sum256(canonical)
	in.Description = req.Description
	in.Budget = req.Budget
	in.Draft = brief.Draft{ServiceRevision: req.ServiceRevision, Answers: req.Answers, Selections: req.Selections, Attachments: req.Attachments}
	return in, true
}

func (h *briefUploadsV2Handlers) submitBrief(svc *auth.Service, intake *commission.VerifiedIntake) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		r = r.WithContext(ctx)
		w.Header().Set("Cache-Control", "no-store")
		token, ok := requireAccountSessionToken(w, r, svc, h.logger)
		if !ok {
			return
		}
		identity, err := svc.AuthenticateAccount(r.Context(), token)
		if errors.Is(err, auth.ErrInvalidAccountSession) {
			writeAccountSessionUnauthorized(w, h.logger)
			return
		}
		if err != nil {
			writeAccountSessionInternalError(w, r, h.logger, "checking submission access", err)
			return
		}
		if !identity.EmailVerified {
			writeProblem(w, h.logger, 403, "email_verification_required", "Forbidden", "Verify your email before submitting.")
			return
		}
		keys := r.Header.Values(briefSubmissionKeyHeader)
		key, err := uuid.Parse(r.Header.Get(briefSubmissionKeyHeader))
		if len(keys) != 1 || err != nil || len(keys[0]) != 36 || key.Version() != 4 || key.Variant() != uuid.RFC4122 {
			writeProblem(w, h.logger, 400, brief.CodeInvalidIdempotencyKey, "Bad Request", "Provide one UUIDv4 Idempotency-Key.")
			return
		}
		slugs := commission.ServiceSlugs{Designer: chi.URLParam(r, "designerSlug"), Service: chi.URLParam(r, "serviceSlug")}
		in, valid := parseBriefSubmission(w, r)
		if !valid || !isValidV2Slug(slugs.Designer) || !isValidV2Slug(slugs.Service) {
			writeProblem(w, h.logger, 400, brief.CodeInvalidRequest, "Bad Request", "Invalid Brief submission.")
			return
		}
		if intake == nil {
			writeProblem(w, h.logger, 503, "service_unavailable", "Service Unavailable", "Intake is unavailable.")
			return
		}
		if !h.allow(w, r) {
			return
		}
		in.AccountID, in.Key = identity.AccountID, key
		id, err := intake.Submit(r.Context(), slugs, in)
		if err != nil {
			if p, ok := errors.AsType[*pricing.ProblemError](err); ok {
				violations := make([]FieldError, len(p.Errors))
				for i, v := range p.Errors {
					violations[i] = FieldError{Pointer: v.Pointer, Message: v.Message}
				}
				writeProblem(w, h.logger, p.Status, p.Code, p.Title, p.Detail, violations...)
				return
			}
			h.writeError(w, r, err)
			return
		}
		writeJSONResponse(w, h.logger, 201, map[string]any{"commissionId": id, "commissionUrl": "/commissions/" + id.String(), "briefVersion": 1})
	}
}
