package brief

import (
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"strings"

	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/google/uuid"
)

type Change struct {
	Kind                       string
	FieldID, OptionID, AddOnID uuid.UUID
}

type LinkedAddOn struct {
	AddOnID          uuid.UUID
	LinkedFormChoice pricing.LinkedFormChoiceRef
	Quantity         int64
}

type Reconfirmation struct {
	ExplicitConfirmationRequired, RequiresFreshIdempotencyKey, BlockedByClosedIntake bool
}

type Report struct {
	MaterialChanges         []Change
	Answers                 []AnswerDecision
	Attachments             []AttachmentDecision
	MissingRequiredFieldIDs []uuid.UUID
	DerivedLinkedAddOns     []LinkedAddOn
	Reconfirmation          Reconfirmation
}

func (r *Revision) changes(old *Revision) []Change {
	var changes []Change
	for _, f := range old.ordered {
		if _, ok := r.fields[f.FieldID]; !ok {
			changes = append(changes, Change{Kind: "field_removed", FieldID: f.FieldID})
		}
	}
	for _, f := range r.ordered {
		prev, exists := old.fields[f.FieldID]
		add := func(kind string) { changes = append(changes, Change{Kind: kind, FieldID: f.FieldID}) }
		if !exists {
			if f.Required {
				add("field_added_required")
			}
			continue
		}
		if !prev.Required && f.Required {
			add("field_required_tightened")
		}
		if prev.AnswerType != f.AnswerType || prev.SelectionMode != f.SelectionMode {
			add("field_type_changed")
			continue
		}
		if prev.Label != f.Label || prev.Description != f.Description {
			add("field_label_or_description_changed")
		}
		if !prev.Constraints.equal(f.Constraints) {
			add("field_constraints_changed")
		}
		changes = append(changes, choiceChanges(prev, f)...)
	}
	// A revision bump alone is not a price change.
	before, after := old.public, r.public
	before.ServiceRevision = after.ServiceRevision
	if !reflect.DeepEqual(before, after) {
		changes = append(changes, Change{Kind: "pricing_changed"})
	}
	return changes
}

func choiceChanges(old, current field) []Change {
	var changes []Change
	for _, o := range old.Options {
		next, ok := current.choices[o.OptionID]
		if !ok {
			changes = append(changes, Change{Kind: "choice_option_removed", FieldID: current.FieldID, OptionID: o.OptionID})
			continue
		}
		if next.Label != o.Label || next.Description != o.Description {
			changes = append(changes, Change{Kind: "choice_option_label_changed", FieldID: current.FieldID, OptionID: o.OptionID})
		}
		if !reflect.DeepEqual(next.LinkedAddOnID, o.LinkedAddOnID) {
			id := next.LinkedAddOnID
			if id == nil {
				id = o.LinkedAddOnID
			}
			changes = append(changes, Change{"linked_addon_changed", current.FieldID, o.OptionID, *id})
		}
	}
	for _, o := range current.Options {
		if _, exists := old.choices[o.OptionID]; !exists && o.LinkedAddOnID != nil {
			changes = append(changes, Change{"linked_addon_changed", current.FieldID, o.OptionID, *o.LinkedAddOnID})
		}
	}
	return changes
}

// Compare preserves partial drafts even when required answers or Add-on groups are missing.
func (r *Revision) Compare(old *Revision, in Input) (Report, error) {
	if old == nil || old.basis.ServiceID != r.basis.ServiceID || in.ServiceRevision != old.basis.ServiceRevision || in.ServiceRevision > r.basis.ServiceRevision {
		return Report{}, newProblemError(http.StatusConflict, CodeServiceChanged)
	}
	attachments, files := r.attachments(in)
	answers, missing, err := r.answers(old, in, files)
	if err != nil {
		return Report{}, err
	}
	changes := r.changes(old)
	changed := len(changes) > 0
	result := Report{Answers: answers, Attachments: attachments, MissingRequiredFieldIDs: missing, MaterialChanges: changes,
		Reconfirmation: Reconfirmation{changed, changed, !in.WorkspaceOpen || !in.ServiceOpen}}
	// Revision validation guarantees each retained choice maps to at most one public option.
	for _, a := range answers {
		if a.AnswerType != "choice" || a.Reason != "compatible" {
			continue
		}
		var ids []uuid.UUID
		if err := json.Unmarshal(a.RetainedValue, &ids); err != nil {
			return Report{}, err
		}
		for _, id := range ids {
			option := r.fields[a.FieldID].choices[id]
			if option.LinkedAddOnID != nil {
				result.DerivedLinkedAddOns = append(result.DerivedLinkedAddOns, LinkedAddOn{*option.LinkedAddOnID, pricing.LinkedFormChoiceRef{FieldID: a.FieldID, OptionID: id}, 1})
			}
		}
	}
	return result, nil
}

func validKey(s string) bool {
	id, err := uuid.Parse(s)
	return err == nil && id.Version() == 4 && id.Variant() == uuid.RFC4122 && strings.EqualFold(id.String(), s)
}

// Reconfirm checks the edited submission against the current revision. The previous
// revision and key must come from the rejected attempt, not from submitted answers.
func (r *Revision) Reconfirm(old *Revision, in Input, confirmed bool, previousKey, key string) (pricing.PublicEstimateResult, error) {
	if !in.WorkspaceOpen || !in.ServiceOpen {
		return pricing.PublicEstimateResult{}, newProblemError(http.StatusConflict, CodeIntakeClosed)
	}
	if old == nil || r.basis.ServiceID != old.basis.ServiceID || r.basis.ServiceRevision < old.basis.ServiceRevision {
		return pricing.PublicEstimateResult{}, newProblemError(http.StatusConflict, CodeServiceChanged)
	}
	if !validKey(key) || !validKey(previousKey) || strings.EqualFold(previousKey, key) {
		return pricing.PublicEstimateResult{}, newProblemError(http.StatusBadRequest, CodeInvalidIdempotencyKey)
	}
	if !confirmed && len(r.changes(old)) > 0 {
		return pricing.PublicEstimateResult{}, errors.New("confirmation_required")
	}
	return r.Validate(in)
}
