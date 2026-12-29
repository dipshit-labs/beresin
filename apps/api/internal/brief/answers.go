package brief

import (
	"bytes"
	"encoding/json"
	"errors"
	"math"
	"time"
	"unicode/utf8"

	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/google/uuid"
)

type Draft struct {
	ServiceRevision int64
	Answers         []pricing.BriefAnswerInput
	Attachments     []Claim
	Selections      []pricing.BriefAddOnSelection
}

type Input struct {
	Draft
	WorkspaceID                uuid.UUID
	Reservations               []Reservation
	Now                        time.Time
	WorkspaceOpen, ServiceOpen bool
}

type AnswerDecision struct {
	FieldID                          uuid.UUID
	AnswerType, Reason               string
	RetainedValue                    json.RawMessage
	RemovedOptionIDs, DroppedFileIDs []uuid.UUID
}

func uniqueIDs(value json.RawMessage) ([]uuid.UUID, bool) {
	var ids []uuid.UUID
	if json.Unmarshal(value, &ids) != nil || len(ids) == 0 {
		return nil, false
	}
	seen := map[uuid.UUID]bool{}
	for _, id := range ids {
		if id == uuid.Nil || seen[id] {
			return nil, false
		}
		seen[id] = true
	}
	return ids, true
}

func (c constraints) accepts(kind string, raw json.RawMessage) bool {
	switch kind {
	case "text":
		var s string
		if json.Unmarshal(raw, &s) != nil {
			return false
		}
		n := utf8.RuneCountInString(s)
		return n > 0 && n >= c.MinLength && (c.MaxLength == 0 || n <= c.MaxLength)
	case "date":
		var s string
		return json.Unmarshal(raw, &s) == nil && validDate(s) && s >= c.MinDate && (c.MaxDate == "" || s <= c.MaxDate)
	case "number":
		var n *float64
		return json.Unmarshal(raw, &n) == nil && n != nil && (!c.IntegerOnly || math.Trunc(*n) == *n) && (c.Min == nil || *n >= *c.Min) && (c.Max == nil || *n <= *c.Max)
	}
	return false
}

func decide(a pricing.BriefAnswerInput, old, current field, files map[uuid.UUID]uuid.UUID) AnswerDecision {
	d := AnswerDecision{FieldID: a.FieldID, AnswerType: a.Type, Reason: "constraint_incompatible"}
	if current.AnswerType == "" {
		d.Reason = "field_removed"
		return d
	}
	if current.AnswerType != a.Type || old.AnswerType != a.Type || old.SelectionMode != current.SelectionMode {
		d.Reason = "field_type_changed"
		return d
	}
	c := current.Constraints
	switch a.Type {
	case "choice":
		ids, ok := uniqueIDs(a.Value)
		if !ok {
			return d
		}
		for _, id := range ids {
			if _, exists := current.choices[id]; !exists {
				d.RemovedOptionIDs = append(d.RemovedOptionIDs, id)
			}
		}
		if len(d.RemovedOptionIDs) > 0 {
			d.Reason = "option_removed"
			return d
		}
		if current.SelectionMode == "single" && len(ids) != 1 || len(ids) < c.MinSelections || c.MaxSelections > 0 && len(ids) > c.MaxSelections {
			return d
		}
	case "files":
		ids, ok := uniqueIDs(a.Value)
		if !ok {
			return d
		}
		var kept []uuid.UUID
		for _, id := range ids {
			if bound, ok := files[id]; ok && bound == a.FieldID {
				kept = append(kept, id)
			} else {
				d.DroppedFileIDs = append(d.DroppedFileIDs, id)
			}
		}
		if len(kept) == 0 {
			d.Reason = "all_field_attachments_invalid"
			return d
		}
		if len(kept) > c.MaxFiles {
			return d
		}
		a.Value, _ = json.Marshal(kept)
	default:
		if !c.accepts(a.Type, a.Value) {
			return d
		}
	}
	d.Reason = "compatible"
	d.RetainedValue = bytes.Clone(a.Value)
	return d
}

func (r *Revision) answers(previous *Revision, in Input, files map[uuid.UUID]uuid.UUID) ([]AnswerDecision, []uuid.UUID, error) {
	seen := map[uuid.UUID]bool{}
	var decisions []AnswerDecision
	for _, a := range in.Answers {
		if _, duplicate := seen[a.FieldID]; duplicate || a.FieldID == uuid.Nil {
			return nil, nil, errors.New("invalid_field_answer")
		}
		d := decide(a, previous.fields[a.FieldID], r.fields[a.FieldID], files)
		seen[a.FieldID] = d.Reason == "compatible"
		decisions = append(decisions, d)
	}
	var missing []uuid.UUID
	for _, f := range r.ordered {
		if f.Required && !seen[f.FieldID] {
			missing = append(missing, f.FieldID)
		}
	}
	return decisions, missing, nil
}

// Validate checks a new submission before any claim is consumed. Exact receipt replay is upstream.
func (r *Revision) Validate(in Input) (pricing.PublicEstimateResult, error) {
	if !in.WorkspaceOpen || !in.ServiceOpen {
		return pricing.PublicEstimateResult{}, errors.New("intake_closed")
	}
	if in.ServiceRevision != r.basis.ServiceRevision {
		return pricing.PublicEstimateResult{}, errors.New("service_changed")
	}
	if !in.validSubmissionShape() {
		return pricing.PublicEstimateResult{}, errors.New("invalid_request")
	}
	attachments, files := r.attachments(in)
	answers, missing, err := r.answers(r, in, files)
	if err != nil {
		return pricing.PublicEstimateResult{}, err
	}
	if err = validateFiles(attachments, answers); err != nil {
		return pricing.PublicEstimateResult{}, err
	}
	for _, a := range answers {
		if a.Reason != "compatible" {
			return pricing.PublicEstimateResult{}, errors.New("invalid_field_answer")
		}
	}
	if len(missing) > 0 {
		return pricing.PublicEstimateResult{}, errors.New("missing_required_field")
	}
	return pricing.CalculatePublicEstimate(r.basis, r.basis.ServiceRevision, pricing.PublicEstimateRequest{
		ServiceRevision: in.ServiceRevision,
		Answers:         in.Answers,
		Selections:      in.Selections,
	})
}

// Draft recovery tolerates repeated claims to explain which copy survived.
// New submissions must also satisfy the wire-level uniqueItems rules.
func (in Input) validSubmissionShape() bool {
	if len(in.Attachments) > maxAttachments {
		return false
	}
	seenClaims := map[Claim]bool{}
	for _, claim := range in.Attachments {
		if seenClaims[claim] {
			return false
		}
		seenClaims[claim] = true
	}
	seen := map[uuid.UUID]pricing.BriefAnswerInput{}
	for _, a := range in.Answers {
		if prev, ok := seen[a.FieldID]; ok && prev.Type == a.Type && bytes.Equal(prev.Value, a.Value) {
			return false
		}
		seen[a.FieldID] = a
		switch a.Type {
		case "date":
			var date string
			if json.Unmarshal(a.Value, &date) != nil || !validDate(date) {
				return false
			}
		case "choice", "files":
			ids, ok := uniqueIDs(a.Value)
			if !ok || a.Type == "files" && len(ids) > maxAttachments {
				return false
			}
		}
	}
	return true
}
