package brief_test

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

type fixtures struct {
	MaterialChangeExpectedKinds []string
	IDs                         struct {
		FieldAddedRequired, FieldReplacementSameLabel, FieldMultiChoice, OptMultiSource uuid.UUID
		WorkspaceID, AddOnCommercial, AddOnSource, AddOnQuoteOnly, AddOnRush            uuid.UUID
		KeyFresh, KeyInitial, KeyCaseVariant                                            string
	}
	Clock                   struct{ NowAfterPutBeforeClaim time.Time }
	Reservations            []brief.Reservation
	ValidFiveFileSubmission brief.Draft

	CompatibilityCases struct {
		ObservedSizeMismatches []struct {
			Reservation    brief.Reservation
			ExpectedReason string
		}
		ConstraintRejections struct {
			Answers                  []pricing.BriefAnswerInput
			ExpectedReasonsByFieldID map[uuid.UUID]string
			ExpectedRemovedOptionIDs []uuid.UUID
		}
	}
	Forms                       struct{ Rev2 json.RawMessage }
	PricingBases                struct{ AuthorizedRev2 pricing.ServiceBasis }
	InvalidRequestFormMutations []struct {
		ID, Target, Key    string
		Index, OptionIndex int
		Value              any
	}
}

func setup(t *testing.T) (*brief.Validator, fixtures) {
	t.Helper()
	t.Helper()
	contracts := os.DirFS("../../../../contracts")
	data, err := os.ReadFile("../../../../contracts/request-form/v2/conformance-cases.json")
	require.NoError(t, err)
	var f fixtures
	require.NoError(t, json.Unmarshal(data, &f))
	v, err := brief.NewValidator(contracts)
	require.NoError(t, err)
	return v, f
}

func TestFormContract(t *testing.T) {
	v, f := setup(t)
	basis := f.PricingBases.AuthorizedRev2
	_, err := v.Revision(f.Forms.Rev2, basis)
	require.NoError(t, err)
	for _, m := range f.InvalidRequestFormMutations {
		t.Run(m.ID, func(t *testing.T) {
			var root map[string]any
			require.NoError(t, json.Unmarshal(f.Forms.Rev2, &root))
			target := root
			if m.Target != "root" {
				target = root["fields"].([]any)[m.Index].(map[string]any)
				switch m.Target {
				case "option":
					target = target["options"].([]any)[m.OptionIndex].(map[string]any)
				case "fieldConstraints":
					target = target["constraints"].(map[string]any)
				}
			}
			target[m.Key] = m.Value
			raw, err := json.Marshal(root)
			require.NoError(t, err)
			_, err = v.Revision(raw, basis)
			require.Error(t, err)
		})
	}
}

func (f fixtures) input() brief.Input {
	draft := f.ValidFiveFileSubmission
	draft.Answers = slices.Clone(draft.Answers)
	draft.Attachments = slices.Clone(draft.Attachments)
	return brief.Input{
		Draft: draft, WorkspaceID: f.IDs.WorkspaceID,
		Now: f.Clock.NowAfterPutBeforeClaim, Reservations: slices.Clone(f.Reservations),
		WorkspaceOpen: true, ServiceOpen: true,
	}
}

func TestValidatedEstimate(t *testing.T) {
	v, f := setup(t)
	r, err := v.Revision(f.Forms.Rev2, f.PricingBases.AuthorizedRev2)
	require.NoError(t, err)
	in := f.input()
	f.PricingBases.AuthorizedRev2.AddOnGroups[0].Options[1].MaxQuantity = 0
	result, err := r.Validate(in)
	require.NoError(t, err)
	require.Len(t, result.AddOnLines, 3)
	require.Equal(t, f.IDs.AddOnCommercial, result.AddOnLines[0].AddOnID)
	require.Equal(t, f.IDs.AddOnSource, result.AddOnLines[1].AddOnID)
	for _, line := range result.AddOnLines[:2] {
		require.Equal(t, int64(1), line.Quantity)
		require.Equal(t, pricing.SelectionSourceLinkedChoice, line.SelectionSource)
	}
	for _, test := range []struct {
		id   uuid.UUID
		code string
	}{
		{f.IDs.AddOnCommercial, pricing.CodeDuplicateLinkedAddOnSelection},
		{f.IDs.AddOnQuoteOnly, pricing.CodeInvalidAddOnSelection},
		{f.IDs.AddOnRush, pricing.CodeDuplicateAddOnSelection},
	} {
		in.Selections = []pricing.BriefAddOnSelection{f.ValidFiveFileSubmission.Selections[0], {AddOnID: test.id, Quantity: 1}}
		_, err = r.Validate(in)
		var problem *pricing.ProblemError
		require.ErrorAs(t, err, &problem)
		require.Equal(t, test.code, problem.Code)
	}
}

func TestSelectiveRetention(t *testing.T) {
	v, f := setup(t)
	r, err := v.Revision(f.Forms.Rev2, f.PricingBases.AuthorizedRev2)
	require.NoError(t, err)
	in := f.input()
	in.Reservations[0].ClaimExpiresAt = in.Now
	report, err := r.Compare(r, in)
	require.NoError(t, err)
	require.Equal(t, "claim_expired", report.Attachments[0].Reason)
	require.Equal(t, "valid", report.Attachments[1].Reason)
	var surviving []uuid.UUID
	require.NoError(t, json.Unmarshal(report.Answers[6].RetainedValue, &surviving))
	require.Equal(t, []uuid.UUID{in.Attachments[1].FileID}, surviving)
	require.Empty(t, report.MissingRequiredFieldIDs)
	require.Len(t, report.DerivedLinkedAddOns, 2)
	require.Empty(t, report.MaterialChanges)
	_, err = r.Validate(in)
	require.EqualError(t, err, "attachment_claim_expired")
	for _, tc := range f.CompatibilityCases.ObservedSizeMismatches {
		in = f.input()
		in.Reservations = []brief.Reservation{tc.Reservation}
		in.Attachments = []brief.Claim{{FileID: tc.Reservation.FileID, ClaimToken: tc.Reservation.ClaimToken}}
		report, err = r.Compare(r, in)
		require.NoError(t, err)
		require.Equal(t, tc.ExpectedReason, report.Attachments[0].Reason)
	}
}

func TestChangedRevision(t *testing.T) {
	v, f := setup(t)
	basis := f.PricingBases.AuthorizedRev2
	old, err := v.Revision(f.Forms.Rev2, basis)
	require.NoError(t, err)
	var form map[string]any
	require.NoError(t, json.Unmarshal(f.Forms.Rev2, &form))
	form["serviceRevision"] = 3
	basis.ServiceRevision = 3
	fields := form["fields"].([]any)
	fields[0].(map[string]any)["constraints"] = map[string]int{"maxLength": 10}
	newID := uuid.MustParse("40000000-0000-4000-8000-000000000099")
	fields[2].(map[string]any)["options"].([]any)[0].(map[string]any)["optionId"] = newID
	basis.AddOnGroups[0].Options[0].LinkedFormChoice = &pricing.LinkedFormChoiceRef{FieldID: f.ValidFiveFileSubmission.Answers[2].FieldID, OptionID: newID}

	fields[3].(map[string]any)["constraints"] = map[string]int{"maxSelections": 1}
	fields[4].(map[string]any)["constraints"] = map[string]any{"integerOnly": true}
	raw, err := json.Marshal(form)
	require.NoError(t, err)
	current, err := v.Revision(raw, basis)
	require.NoError(t, err)
	in := f.input()
	tc := f.CompatibilityCases.ConstraintRejections
	in.Answers = tc.Answers
	report, err := current.Compare(old, in)
	require.NoError(t, err)
	require.Len(t, report.Answers, 5)
	for _, a := range report.Answers {
		require.Equal(t, tc.ExpectedReasonsByFieldID[a.FieldID], a.Reason)
		require.Empty(t, a.RetainedValue)
	}
	require.Equal(t, tc.ExpectedRemovedOptionIDs, report.Answers[1].RemovedOptionIDs)
	require.Len(t, report.MissingRequiredFieldIDs, 5)
	require.Empty(t, report.DerivedLinkedAddOns)
	require.True(t, report.Reconfirmation.ExplicitConfirmationRequired)
	require.NotEmpty(t, tc.ExpectedReasonsByFieldID)
	in = f.input()
	_, err = current.Validate(in)
	require.EqualError(t, err, "service_changed")
	in.ServiceRevision = 3
	in.Answers[0].Value = json.RawMessage(`"🎨🎨🎨🎨🎨🎨🎨🎨🎨🎨"`)
	in.Answers[3].Value = json.RawMessage(`["40000000-0000-4000-8000-000000000013"]`)
	for _, key := range []string{strings.ToUpper(f.IDs.KeyCaseVariant), "", "00000000-0000-1000-8000-000000000000"} {
		_, err = current.Reconfirm(old, in, true, strings.ToLower(f.IDs.KeyCaseVariant), key)
		require.Error(t, err)
	}
	_, err = current.Reconfirm(old, in, false, f.IDs.KeyInitial, f.IDs.KeyFresh)
	require.Error(t, err)
	_, err = current.Reconfirm(old, in, true, f.IDs.KeyInitial, f.IDs.KeyFresh)
	require.NoError(t, err)
	in.ServiceOpen = false
	_, err = current.Reconfirm(old, in, true, f.IDs.KeyInitial, f.IDs.KeyFresh)
	require.EqualError(t, err, "intake_closed")
}

func TestRequiredFileLimit(t *testing.T) {
	v, f := setup(t)
	var form map[string]any
	require.NoError(t, json.Unmarshal(f.Forms.Rev2, &form))
	fields := form["fields"].([]any)
	for i := 1; i <= 5; i++ {
		field := map[string]any{}
		for k, value := range fields[6].(map[string]any) {
			field[k] = value
		}
		field["fieldId"] = uuid.UUID{0x20, 6: 0x40, 8: 0x80, 15: byte(i)}
		fields = append(fields, field)
	}
	form["fields"] = fields
	raw, err := json.Marshal(form)
	require.NoError(t, err)
	_, err = v.Revision(raw, f.PricingBases.AuthorizedRev2)
	require.ErrorIs(t, err, brief.ErrInvalidForm)
}

func TestAttachmentLimitsAndScope(t *testing.T) {
	v, f := setup(t)
	r, err := v.Revision(f.Forms.Rev2, f.PricingBases.AuthorizedRev2)
	require.NoError(t, err)
	in := f.input()
	sixth := in.Reservations[5]
	in.Attachments = append(in.Attachments, brief.Claim{FileID: sixth.FileID, ClaimToken: sixth.ClaimToken})
	_, err = r.Validate(in)
	require.EqualError(t, err, "invalid_request")
	report, err := r.Compare(r, in)
	require.NoError(t, err)
	require.Equal(t, "total_limit_exceeded", report.Attachments[5].Reason)
	require.False(t, report.Attachments[5].RequiresReupload)

	in = f.input()
	in.Reservations[0].Consumed = true
	in.Reservations[1].UploadCompleted = false
	in.Reservations[2].WorkspaceID = in.Answers[0].FieldID
	in.Attachments[3].FieldID = in.Answers[6].FieldID
	in.Attachments[4].ClaimToken = ""
	report, err = r.Compare(r, in)
	require.NoError(t, err)
	for i, reason := range []string{"claim_already_used", "upload_incomplete", "scope_mismatch", "scope_mismatch", "invalid_claim_token"} {
		require.Equal(t, reason, report.Attachments[i].Reason)
	}
	require.Contains(t, report.MissingRequiredFieldIDs, in.Answers[6].FieldID)
	_, err = r.Validate(in)
	require.EqualError(t, err, "invalid_attachment_claim")
}

func TestPriceOnlyChange(t *testing.T) {
	v, f := setup(t)
	basis := f.PricingBases.AuthorizedRev2
	old, err := v.Revision(f.Forms.Rev2, basis)
	require.NoError(t, err)
	basis.ServiceRevision++
	basis.BasePrice.Amount++
	var form map[string]any
	require.NoError(t, json.Unmarshal(f.Forms.Rev2, &form))
	form["serviceRevision"] = basis.ServiceRevision
	raw, err := json.Marshal(form)
	require.NoError(t, err)
	current, err := v.Revision(raw, basis)
	require.NoError(t, err)
	report, err := current.Compare(old, f.input())
	require.NoError(t, err)
	require.Len(t, report.MaterialChanges, 1)
	require.Equal(t, "pricing_changed", report.MaterialChanges[0].Kind)
	require.True(t, report.Reconfirmation.RequiresFreshIdempotencyKey)
}

func TestWireDuplicates(t *testing.T) {
	v, f := setup(t)
	r, err := v.Revision(f.Forms.Rev2, f.PricingBases.AuthorizedRev2)
	require.NoError(t, err)
	in := f.input()
	in.Answers = append(in.Answers, in.Answers[0])
	_, err = r.Validate(in)
	require.EqualError(t, err, "invalid_request")
	in = f.input()
	in.Attachments[1] = in.Attachments[0]
	_, err = r.Validate(in)
	require.EqualError(t, err, "invalid_request")
}

func TestAnswerBoundaries(t *testing.T) {
	v, f := setup(t)
	r, err := v.Revision(f.Forms.Rev2, f.PricingBases.AuthorizedRev2)
	require.NoError(t, err)
	in := f.input()
	for _, tc := range []struct {
		index       int
		value, code string
	}{
		{0, `"🎨🎨🎨"`, ""},
		{0, `"🎨🎨"`, "invalid_field_answer"},
		{4, "10", ""},
		{4, "10.0", ""},
		{4, "1e1", ""},
		{4, "10.01", "invalid_field_answer"},
		{4, "10.0000000000000001", "invalid_field_answer"},
		{4, "0.99999999999999999", "invalid_field_answer"},
		{5, `"2027-02-29"`, "invalid_request"},
		{5, `"2027-07-01"`, "invalid_field_answer"},
		{2, `["40000000-0000-4000-8000-000000000001","40000000-0000-4000-8000-000000000002"]`, "invalid_field_answer"},
		{3, `["40000000-0000-4000-8000-000000000011","40000000-0000-4000-8000-000000000011"]`, "invalid_request"},
	} {
		before := in.Answers[tc.index].Value
		in.Answers[tc.index].Value = json.RawMessage(tc.value)
		_, err = r.Validate(in)
		if tc.code == "" {
			require.NoError(t, err)
		} else {
			require.EqualError(t, err, tc.code)
		}
		in.Answers[tc.index].Value = before
	}
	in.Answers = in.Answers[1:]
	_, err = r.Validate(in)
	require.EqualError(t, err, "missing_required_field")
}

func TestStableIdentityAndLinkBijection(t *testing.T) {
	v, f := setup(t)
	basis := f.PricingBases.AuthorizedRev2
	var form map[string]any
	require.NoError(t, json.Unmarshal(f.Forms.Rev2, &form))
	fields := form["fields"].([]any)
	one := fields[2].(map[string]any)["options"].([]any)
	for _, tc := range []struct {
		name   string
		target map[string]any
		key    string
		value  any
	}{
		{"duplicate field", fields[0].(map[string]any), "fieldId", fields[1].(map[string]any)["fieldId"]},
		{"zero field id", fields[0].(map[string]any), "fieldId", uuid.Nil},
		{"duplicate option", one[1].(map[string]any), "optionId", one[0].(map[string]any)["optionId"]},
		{"zero option id", one[1].(map[string]any), "optionId", uuid.Nil},
		{"missing backlink", one[0].(map[string]any), "linkedAddOnId", nil},
		{"private link", one[0].(map[string]any), "linkedAddOnId", f.IDs.AddOnQuoteOnly},
		{"duplicate link", one[0].(map[string]any), "linkedAddOnId", f.IDs.AddOnCommercial},
		{"reversed dates", fields[5].(map[string]any), "constraints", map[string]string{"minDate": "2027-03-01", "maxDate": "2027-02-28"}},
		{"no integer", fields[4].(map[string]any), "constraints", map[string]any{"integerOnly": true, "min": 1.1, "max": 1.9}},
		{"no integer high precision", fields[4].(map[string]any), "constraints", map[string]any{"integerOnly": true, "min": json.Number("1.0000000000000001"), "max": json.Number("1.9999999999999999")}},
		{"no integer negative", fields[4].(map[string]any), "constraints", map[string]any{"integerOnly": true, "min": json.Number("-1.9"), "max": json.Number("-1.1")}},
		{"no integer negative fraction", fields[4].(map[string]any), "constraints", map[string]any{"integerOnly": true, "min": json.Number("-0.9"), "max": json.Number("-0.1")}},
		{"no integer carry", fields[4].(map[string]any), "constraints", map[string]any{"integerOnly": true, "min": json.Number("9.5"), "max": json.Number("9.9")}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := tc.target[tc.key]
			if tc.value == nil {
				delete(tc.target, tc.key)
			} else {
				tc.target[tc.key] = tc.value
			}
			raw, err := json.Marshal(form)
			require.NoError(t, err)
			_, err = v.Revision(raw, basis)
			require.Error(t, err)
			tc.target[tc.key] = before
		})
	}
}

func TestRemovedFieldBeatsExpiry(t *testing.T) {
	v, f := setup(t)
	basis := f.PricingBases.AuthorizedRev2
	old, err := v.Revision(f.Forms.Rev2, basis)
	require.NoError(t, err)
	var form map[string]any
	require.NoError(t, json.Unmarshal(f.Forms.Rev2, &form))
	fields := form["fields"].([]any)
	fields[7].(map[string]any)["fieldId"] = f.IDs.FieldReplacementSameLabel
	fields[0], fields[1] = fields[1], fields[0]
	form["serviceRevision"] = 3
	basis.ServiceRevision = 3
	raw, err := json.Marshal(form)
	require.NoError(t, err)
	current, err := v.Revision(raw, basis)
	require.NoError(t, err)
	in := f.input()
	in.Reservations[2].ClaimExpiresAt = in.Now
	in.WorkspaceOpen = false
	report, err := current.Compare(old, in)
	require.NoError(t, err)
	require.True(t, report.Reconfirmation.BlockedByClosedIntake)
	require.Equal(t, "field_removed", report.Attachments[2].Reason)
	require.False(t, report.Attachments[2].RequiresReupload)
	require.Equal(t, "field_removed", report.Answers[7].Reason)
	require.Equal(t, "compatible", report.Answers[0].Reason)
	require.Equal(t, "compatible", report.Answers[6].Reason)
	require.Len(t, report.MaterialChanges, 1)
	require.Equal(t, "field_removed", report.MaterialChanges[0].Kind)
}

func TestRepeatedClaimAndFileBinding(t *testing.T) {
	v, f := setup(t)
	r, err := v.Revision(f.Forms.Rev2, f.PricingBases.AuthorizedRev2)
	require.NoError(t, err)
	in := f.input()
	in.Attachments[4] = in.Attachments[0]
	in.Attachments[4].ClaimToken = "synthetic-mismatch"
	report, err := r.Compare(r, in)
	require.NoError(t, err)
	require.Equal(t, "duplicate_file_id", report.Attachments[4].Reason)
	require.False(t, report.Attachments[4].RequiresReupload)
	in.Attachments[0].ClaimToken = "synthetic-mismatch"
	report, err = r.Compare(r, in)
	require.NoError(t, err)
	require.True(t, report.Attachments[4].RequiresReupload)

	in = f.input()
	in.Answers[6].Value, err = json.Marshal([]uuid.UUID{in.Attachments[3].FileID})
	require.NoError(t, err)
	_, err = r.Validate(in)
	require.EqualError(t, err, "invalid_attachment_claim")
	in.Answers = in.Answers[:7]
	in.Answers[6].Value = f.ValidFiveFileSubmission.Answers[6].Value
	_, err = r.Validate(in)
	require.EqualError(t, err, "invalid_attachment_claim")
}

func TestMixedAttachmentFailures(t *testing.T) {
	v, f := setup(t)
	r, err := v.Revision(f.Forms.Rev2, f.PricingBases.AuthorizedRev2)
	require.NoError(t, err)
	in := f.input()
	in.Reservations[0].ClaimExpiresAt = in.Now
	in.Reservations[2].Consumed = true
	_, err = r.Validate(in)
	var failure *brief.AttachmentError
	require.ErrorAs(t, err, &failure)
	require.Equal(t, "invalid_attachment_claim", failure.Error())
	require.Equal(t, []string{"/attachments/0/claimToken", "/attachments/2"}, failure.Pointers)
	require.False(t, in.Reservations[1].Consumed)
	in.Attachments[0].ClaimToken = "synthetic-proof"
	encoded, err := json.Marshal(in.Attachments[0])
	require.NoError(t, err)
	require.NotContains(t, string(encoded), "synthetic-proof")
}

func TestMaterialChangesByIdentity(t *testing.T) {
	v, f := setup(t)
	basis := f.PricingBases.AuthorizedRev2
	old, err := v.Revision(f.Forms.Rev2, basis)
	require.NoError(t, err)
	var form map[string]any
	require.NoError(t, json.Unmarshal(f.Forms.Rev2, &form))
	fields := form["fields"].([]any)
	field := func(i int) map[string]any { return fields[i].(map[string]any) }
	field(7)["fieldId"] = f.IDs.FieldReplacementSameLabel
	field(0)["label"] = "New title"
	field(0)["presentation"].(map[string]any)["textStyle"] = "long_text"
	field(1)["required"] = true
	fields[4] = map[string]any{"fieldId": field(4)["fieldId"], "label": "Count", "answerType": "text", "required": true, "presentation": map[string]string{"textStyle": "short_text"}}
	options := field(3)["options"].([]any)
	options[0].(map[string]any)["label"] = "Print"
	options[2].(map[string]any)["linkedAddOnId"] = f.IDs.AddOnRush
	field(3)["options"] = options[:3]
	field(3)["constraints"].(map[string]any)["maxSelections"] = 2
	fields[0], fields[1] = fields[1], fields[0]
	form["fields"] = append(fields, map[string]any{"fieldId": f.IDs.FieldAddedRequired, "label": "Contact", "answerType": "text", "required": true, "presentation": map[string]string{"textStyle": "short_text"}})
	form["serviceRevision"] = 3
	basis.ServiceRevision = 3
	basis.BasePrice.Amount++
	basis.AddOnGroups[1].Options[0].LinkedFormChoice = nil
	basis.AddOnGroups[1].Options[1].LinkedFormChoice = &pricing.LinkedFormChoiceRef{FieldID: f.IDs.FieldMultiChoice, OptionID: f.IDs.OptMultiSource}
	raw, err := json.Marshal(form)
	require.NoError(t, err)
	current, err := v.Revision(raw, basis)
	require.NoError(t, err)
	report, err := current.Compare(old, f.input())
	require.NoError(t, err)
	var kinds []string
	for _, change := range report.MaterialChanges {
		kinds = append(kinds, change.Kind)
	}
	require.ElementsMatch(t, f.MaterialChangeExpectedKinds, kinds)
	require.Equal(t, []uuid.UUID{f.ValidFiveFileSubmission.Answers[4].FieldID, f.IDs.FieldAddedRequired}, report.MissingRequiredFieldIDs)
	require.Equal(t, f.ValidFiveFileSubmission.Answers[0].Value, report.Answers[0].RetainedValue)
	require.Len(t, report.DerivedLinkedAddOns, 2)
	require.Equal(t, f.IDs.AddOnRush, report.DerivedLinkedAddOns[1].AddOnID)
}

func TestExactNumericBoundsAndIntegerOnly(t *testing.T) {
	v, f := setup(t)
	basis := f.PricingBases.AuthorizedRev2
	old, err := v.Revision(f.Forms.Rev2, basis)
	require.NoError(t, err)

	makeRev := func(rev int64, constraints map[string]any) *brief.Revision {
		t.Helper()
		var form map[string]any
		require.NoError(t, json.Unmarshal(f.Forms.Rev2, &form))
		form["serviceRevision"] = rev
		fields := form["fields"].([]any)
		fields[4].(map[string]any)["constraints"] = constraints
		raw, err := json.Marshal(form)
		require.NoError(t, err)
		b := basis
		b.ServiceRevision = rev
		r, err := v.Revision(raw, b)
		require.NoError(t, err)
		return r
	}

	// Tightening max from 10 to 9.9999999999999999 must be detected as a material change.
	tightened := makeRev(3, map[string]any{
		"min": json.Number("1"),
		"max": json.Number("9.9999999999999999"),
	})
	report, err := tightened.Compare(old, f.input())
	require.NoError(t, err)
	require.Len(t, report.MaterialChanges, 1)
	require.Equal(t, "field_constraints_changed", report.MaterialChanges[0].Kind)
	require.True(t, report.Reconfirmation.ExplicitConfirmationRequired)

	in := f.input()
	in.ServiceRevision = 3
	_, err = tightened.Reconfirm(old, in, false, f.IDs.KeyInitial, f.IDs.KeyFresh)
	require.EqualError(t, err, "confirmation_required")

	in.Answers[4].Value = json.RawMessage("10")
	_, err = tightened.Reconfirm(old, in, true, f.IDs.KeyInitial, f.IDs.KeyFresh)
	require.EqualError(t, err, "invalid_field_answer")

	in.Answers[4].Value = json.RawMessage("9.9999999999999999")
	_, err = tightened.Reconfirm(old, in, true, f.IDs.KeyInitial, f.IDs.KeyFresh)
	require.NoError(t, err)

	// Numerically identical bounds (10 vs 10.0) are not a material change.
	equivalent := makeRev(3, map[string]any{
		"min": json.Number("1.0"),
		"max": json.Number("10.0"),
	})
	report, err = equivalent.Compare(old, f.input())
	require.NoError(t, err)
	require.Empty(t, report.MaterialChanges)
	require.False(t, report.Reconfirmation.ExplicitConfirmationRequired)
	in = f.input()
	in.ServiceRevision = 3
	_, err = equivalent.Reconfirm(old, in, false, f.IDs.KeyInitial, f.IDs.KeyFresh)
	require.NoError(t, err)

	// Exact integrality check rejects near-integer floats and accepts exact integer forms.
	intOnly := makeRev(3, map[string]any{
		"min":         json.Number("1"),
		"max":         json.Number("10"),
		"integerOnly": true,
	})
	in = f.input()
	in.ServiceRevision = 3
	for _, tc := range []struct {
		value string
		valid bool
	}{
		{"1.0000000000000001", false},
		{"10.0000000000000001", false},
		{"1e1000000", false},
		{`"1"`, false},
		{"null", false},
		{"1.0", true},
		{"1e1", true},
		{"100e-1", true},
	} {
		in.Answers[4].Value = json.RawMessage(tc.value)
		_, err = intOnly.Validate(in)
		if tc.valid {
			require.NoError(t, err, "expected %s to be accepted", tc.value)
		} else {
			require.EqualError(t, err, "invalid_field_answer", "expected %s to be rejected", tc.value)
		}
	}

	// Negative and zero bounds with exact comparison and integrality.
	zeroSpan := makeRev(3, map[string]any{
		"min":         json.Number("-0.1"),
		"max":         json.Number("0.1"),
		"integerOnly": true,
	})
	in = f.input()
	in.ServiceRevision = 3
	for _, tc := range []struct {
		value string
		valid bool
	}{
		{"0", true},
		{"-0.0", true},
		{"-0.0000000000000001", false},
		{"0.0000000000000001", false},
		{"1", false},
		{"1e" + strings.Repeat("9", 1000000), false},
		{"1.5e-" + strings.Repeat("9", 1000000), false},
	} {
		in.Answers[4].Value = json.RawMessage(tc.value)
		_, err = zeroSpan.Validate(in)
		if tc.valid {
			require.NoError(t, err, "expected %s to be accepted", tc.value)
		} else {
			require.EqualError(t, err, "invalid_field_answer", "expected %s to be rejected", tc.value)
		}
	}

	// Long positive and negative exponents compare accurately without superlinear parsing.
	hugeBounds := makeRev(3, map[string]any{
		"min":         json.Number("1e-" + strings.Repeat("9", 100000)),
		"max":         json.Number("10"),
		"integerOnly": true,
	})
	in = f.input()
	in.ServiceRevision = 3
	in.Answers[4].Value = json.RawMessage("1")
	_, err = hugeBounds.Validate(in)
	require.NoError(t, err)
	in.Answers[4].Value = json.RawMessage("0")
	_, err = hugeBounds.Validate(in)
	require.EqualError(t, err, "invalid_field_answer")
}
