package brief

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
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
		n, ok := parseExactNumber(raw)
		return ok && (!c.IntegerOnly || n.isInt()) && (c.Min == nil || n.cmp(*c.Min) >= 0) && (c.Max == nil || n.cmp(*c.Max) <= 0)
	}
	return false
}

func validChoiceCardinality(count int, f field) bool {
	c := f.Constraints
	if f.SelectionMode == "single" && count != 1 {
		return false
	}
	if count < c.MinSelections || (c.MaxSelections > 0 && count > c.MaxSelections) {
		return false
	}
	return true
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
		if !validChoiceCardinality(len(ids), current) {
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
	for i, a := range in.Answers {
		if a.FieldID == uuid.Nil {
			return nil, nil, newProblemError(http.StatusUnprocessableEntity, CodeInvalidFieldAnswer, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/fieldId", i),
				Message: "Answer does not match an effective field.",
			})
		}
		if _, duplicate := seen[a.FieldID]; duplicate {
			return nil, nil, newProblemError(http.StatusUnprocessableEntity, CodeInvalidFieldAnswer, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/fieldId", i),
				Message: "Field was answered more than once.",
			})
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

func (r *Revision) validateSubmissionAnswers(answers []pricing.BriefAnswerInput) error {
	seen := make(map[uuid.UUID]struct{}, len(answers))
	for i, a := range answers {
		if _, duplicate := seen[a.FieldID]; duplicate {
			return newProblemError(http.StatusUnprocessableEntity, CodeInvalidFieldAnswer, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/fieldId", i),
				Message: "Field was answered more than once.",
			})
		}
		f, exists := r.fields[a.FieldID]
		if !exists {
			return newProblemError(http.StatusUnprocessableEntity, CodeInvalidFieldAnswer, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/fieldId", i),
				Message: "Answer does not match an effective field.",
			})
		}
		if f.AnswerType != a.Type {
			return newProblemError(http.StatusUnprocessableEntity, CodeInvalidFieldAnswer, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/type", i),
				Message: "Answer type does not match the effective field.",
			})
		}
		seen[a.FieldID] = struct{}{}
		if err := validateAnswerValueForField(a, i, f); err != nil {
			return err
		}
	}
	for _, f := range r.ordered {
		if f.Required {
			if _, ok := seen[f.FieldID]; !ok {
				return newProblemError(http.StatusUnprocessableEntity, CodeMissingRequiredField)
			}
		}
	}
	return nil
}

func validateAnswerValueForField(a pricing.BriefAnswerInput, index int, f field) error {
	c := f.Constraints
	switch a.Type {
	case "choice":
		ids, ok := uniqueIDs(a.Value)
		if !ok {
			return newProblemError(http.StatusUnprocessableEntity, CodeInvalidFieldAnswer, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/value", index),
				Message: "Answer violates field constraints.",
			})
		}
		var violations []ProblemViolation
		for optIndex, id := range ids {
			if _, exists := f.choices[id]; !exists {
				violations = append(violations, ProblemViolation{
					Pointer: fmt.Sprintf("/answers/%d/value/%d", index, optIndex),
					Message: "Selected option is not available for this Service revision.",
				})
			}
		}
		if len(violations) > 0 {
			return newProblemError(http.StatusUnprocessableEntity, CodeInvalidFieldAnswer, violations...)
		}
		if !validChoiceCardinality(len(ids), f) {
			return newProblemError(http.StatusUnprocessableEntity, CodeInvalidFieldAnswer, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/value", index),
				Message: "Answer violates field constraints.",
			})
		}
		return nil
	case "files":
		ids, ok := uniqueIDs(a.Value)
		if !ok {
			return newProblemError(http.StatusUnprocessableEntity, CodeInvalidFieldAnswer, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/value", index),
				Message: "File answer must not repeat the same file ID.",
			})
		}
		if len(ids) > c.MaxFiles {
			return newProblemError(http.StatusUnprocessableEntity, CodeInvalidFieldAnswer, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/value", index),
				Message: "Too many files for this field.",
			})
		}
		return nil
	default:
		if !c.accepts(a.Type, a.Value) {
			return newProblemError(http.StatusUnprocessableEntity, CodeInvalidFieldAnswer, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/value", index),
				Message: "Answer violates field constraints.",
			})
		}
		return nil
	}
}

// Validate checks a new submission before any claim is consumed. Exact receipt replay is upstream.
func (r *Revision) Validate(in Input) (pricing.PublicEstimateResult, error) {
	return r.ValidateSubmission(in, func() error {
		attachments, _ := r.attachments(in)
		return validateFiles(attachments, in.Answers)
	})
}

// ValidateSubmission checks answer semantics before consulting private storage.
// The caller verifies claim scope and content before checking field references.
func (r *Revision) ValidateSubmission(in Input, verifyFiles func() error) (pricing.PublicEstimateResult, error) {
	if err := in.validateSubmissionShape(); err != nil {
		return pricing.PublicEstimateResult{}, err
	}
	if !in.WorkspaceOpen || !in.ServiceOpen {
		return pricing.PublicEstimateResult{}, newProblemError(http.StatusConflict, CodeIntakeClosed)
	}
	if in.ServiceRevision != r.basis.ServiceRevision {
		return pricing.PublicEstimateResult{}, newProblemError(http.StatusConflict, CodeServiceChanged)
	}
	if err := r.validateSubmissionAnswers(in.Answers); err != nil {
		return pricing.PublicEstimateResult{}, err
	}
	if err := verifyFiles(); err != nil {
		return pricing.PublicEstimateResult{}, err
	}
	return pricing.CalculatePublicEstimate(r.basis, r.basis.ServiceRevision, pricing.PublicEstimateRequest{
		ServiceRevision: in.ServiceRevision,
		Answers:         in.Answers,
		Selections:      in.Selections,
	})
}

// Draft recovery tolerates repeated claims to explain which copy survived.
// New submissions must also satisfy the wire-level BriefSubmission schema and uniqueItems rules.
func (in Input) validateSubmissionShape() error {
	if in.ServiceRevision < 1 || in.ServiceRevision > pricing.MaxSafeInt {
		return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
			Pointer: "/serviceRevision",
			Message: "serviceRevision must be an integer between 1 and 9007199254740991.",
		})
	}
	if in.Answers == nil {
		return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
			Pointer: "/answers",
			Message: "answers array is required.",
		})
	}
	if in.Selections == nil {
		return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
			Pointer: "/selections",
			Message: "selections array is required.",
		})
	}
	if in.Attachments == nil {
		return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
			Pointer: "/attachments",
			Message: "attachments array is required.",
		})
	}
	if len(in.Attachments) > maxAttachments {
		return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
			Pointer: "/attachments",
			Message: "Brief cannot include more than five attachments.",
		})
	}
	seenClaims := make(map[Claim]struct{}, len(in.Attachments))
	for i, claim := range in.Attachments {
		if claim.FileID == uuid.Nil {
			return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/attachments/%d/fileId", i),
				Message: "fileId must be a valid UUID.",
			})
		}
		if claim.ClaimToken == "" {
			return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/attachments/%d/claimToken", i),
				Message: "claimToken is required.",
			})
		}
		if _, dup := seenClaims[claim]; dup {
			return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/attachments/%d", i),
				Message: "Duplicate attachment claim.",
			})
		}
		seenClaims[claim] = struct{}{}
	}
	seenSelections := make(map[pricing.BriefAddOnSelection]struct{}, len(in.Selections))
	for i, sel := range in.Selections {
		if sel.AddOnID == uuid.Nil {
			return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/selections/%d/addOnId", i),
				Message: "addOnId must be a valid UUID.",
			})
		}
		if sel.Quantity < 1 || sel.Quantity > pricing.MaxSafeInt {
			return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/selections/%d/quantity", i),
				Message: "quantity must be an integer between 1 and 9007199254740991.",
			})
		}
		if _, dup := seenSelections[sel]; dup {
			return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/selections/%d", i),
				Message: "Duplicate selection entry.",
			})
		}
		seenSelections[sel] = struct{}{}
	}
	seenAnswers := make(map[string]struct{}, len(in.Answers))
	for i, a := range in.Answers {
		if a.FieldID == uuid.Nil {
			return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/fieldId", i),
				Message: "fieldId must be a valid UUID.",
			})
		}
		canonicalVal, err := canonicalWireAnswerValue(a, i)
		if err != nil {
			return err
		}
		exactKey := a.FieldID.String() + "|" + a.Type + "|" + canonicalVal
		if _, dup := seenAnswers[exactKey]; dup {
			return newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d", i),
				Message: "Duplicate answer entry.",
			})
		}
		seenAnswers[exactKey] = struct{}{}
	}
	return nil
}

func canonicalWireAnswerValue(a pricing.BriefAnswerInput, index int) (string, error) {
	trimmed := bytes.TrimSpace(a.Value)
	switch a.Type {
	case "text", "choice", "number", "date", "files":
	default:
		return "", newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
			Pointer: fmt.Sprintf("/answers/%d/type", index),
			Message: "Unsupported answer type.",
		})
	}
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return "", newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
			Pointer: fmt.Sprintf("/answers/%d/value", index),
			Message: "Answer value is required.",
		})
	}
	switch a.Type {
	case "text":
		var s string
		if json.Unmarshal(trimmed, &s) != nil || len(s) == 0 {
			return "", newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/value", index),
				Message: "Text answer value must be a non-empty string.",
			})
		}
		encoded, _ := json.Marshal(s)
		return string(encoded), nil
	case "date":
		var s string
		if json.Unmarshal(trimmed, &s) != nil || !validDate(s) {
			return "", newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/value", index),
				Message: "Date answer value must be a valid YYYY-MM-DD calendar date.",
			})
		}
		encoded, _ := json.Marshal(s)
		return string(encoded), nil
	case "number":
		canonical, ok := pricing.CanonicalAnswerNumber(trimmed)
		if !ok {
			return "", newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/value", index),
				Message: "Number answer value must be a valid JSON number.",
			})
		}
		return canonical, nil
	default: // "choice", "files"
		maxItems := 0
		if a.Type == "files" {
			maxItems = maxAttachments
		}
		rawIDs, ok := wireUUIDStrings(trimmed, maxItems)
		if !ok {
			return "", newProblemError(http.StatusBadRequest, CodeInvalidRequest, ProblemViolation{
				Pointer: fmt.Sprintf("/answers/%d/value", index),
				Message: "Answer value must be a valid list of unique UUIDs.",
			})
		}
		encoded, _ := json.Marshal(rawIDs)
		return string(encoded), nil
	}
}

func wireUUIDStrings(raw []byte, maxItems int) ([]string, bool) {
	var values []string
	if json.Unmarshal(raw, &values) != nil || len(values) == 0 || (maxItems > 0 && len(values) > maxItems) {
		return nil, false
	}
	seen := make(map[string]struct{}, len(values))
	for _, s := range values {
		id, err := uuid.Parse(s)
		if err != nil || id == uuid.Nil || !strings.EqualFold(id.String(), s) {
			return nil, false
		}
		if _, dup := seen[s]; dup {
			return nil, false
		}
		seen[s] = struct{}{}
	}
	return values, true
}
