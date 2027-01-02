package brief_test

import (
	"encoding/json"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/google/uuid"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/stretchr/testify/require"
	"go.yaml.in/yaml/v3"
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
	SubmissionCases struct {
		MixedExpiredAndInvalid struct {
			ExpiredAttachmentIndex int                      `json:"expiredAttachmentIndex"`
			InvalidAttachmentIndex int                      `json:"invalidAttachmentIndex"`
			ExpiredClaimExpiresAt  time.Time                `json:"expiredClaimExpiresAt"`
			InvalidClaimToken      brief.ClaimProof         `json:"invalidClaimToken"`
			ExpectedStatus         int                      `json:"expectedStatus"`
			ExpectedCode           string                   `json:"expectedCode"`
			ExpectedErrors         []brief.ProblemViolation `json:"expectedErrors"`
		} `json:"mixedExpiredAndInvalid"`
		FieldValidationCases struct {
			Accepted []struct {
				ID                    string                     `json:"id"`
				Mutation              string                     `json:"mutation"`
				FormKey               string                     `json:"formKey"`
				PricingBasisKey       string                     `json:"pricingBasisKey"`
				OmitFieldIDs          []uuid.UUID                `json:"omitFieldIds"`
				OmitAttachmentFileIDs []uuid.UUID                `json:"omitAttachmentFileIds"`
				ValuesByIndex         map[string]json.RawMessage `json:"valuesByIndex"`
				ExpectedStatus        int                        `json:"expectedStatus"`
			} `json:"accepted"`
			MissingRequired []struct {
				ID                    string      `json:"id"`
				OmitFieldIDs          []uuid.UUID `json:"omitFieldIds"`
				OmitAttachmentFileIDs []uuid.UUID `json:"omitAttachmentFileIds"`
				ExpectedStatus        int         `json:"expectedStatus"`
				ExpectedCode          string      `json:"expectedCode"`
			} `json:"missingRequired"`
			InvalidAnswers []struct {
				ID              string                    `json:"id"`
				Mutation        string                    `json:"mutation"`
				Index           int                       `json:"index"`
				Answer          *pricing.BriefAnswerInput `json:"answer"`
				Value           json.RawMessage           `json:"value"`
				Char            string                    `json:"char"`
				Repeat          int                       `json:"repeat"`
				MinSelections   int                       `json:"minSelections"`
				MaxFiles        int                       `json:"maxFiles"`
				ExpectedStatus  int                       `json:"expectedStatus"`
				ExpectedCode    string                    `json:"expectedCode"`
				ExpectedPointer string                    `json:"expectedPointer"`
				ExpectedValue   json.RawMessage           `json:"expectedValue"`
			} `json:"invalidAnswers"`
			WireMalformed []struct {
				ID             string          `json:"id"`
				Mutation       string          `json:"mutation"`
				Index          int             `json:"index"`
				Value          json.RawMessage `json:"value"`
				ExpectedStatus int             `json:"expectedStatus"`
				ExpectedCode   string          `json:"expectedCode"`
			} `json:"wireMalformed"`
		} `json:"fieldValidationCases"`
	} `json:"submissionCases"`
	Forms struct {
		EmptyRev1 json.RawMessage `json:"emptyRev1"`
		Rev2      json.RawMessage `json:"rev2"`
	}
	PricingBases struct {
		EmptyPublicRev1 pricing.ServiceBasis `json:"emptyPublicRev1"`
		PublicRev2      pricing.ServiceBasis `json:"publicRev2"`
		AuthorizedRev2  pricing.ServiceBasis `json:"authorizedRev2"`
	}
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
	prob := requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
	require.Equal(t, "/attachments/4/claimToken", prob.Errors[0].Pointer)

	in.Attachments[4].ClaimToken = "wrong-token"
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
		value  string
		status int
		code   string
	}{
		{"1.0000000000000001", http.StatusUnprocessableEntity, brief.CodeInvalidFieldAnswer},
		{"10.0000000000000001", http.StatusUnprocessableEntity, brief.CodeInvalidFieldAnswer},
		{"1e1000000", http.StatusUnprocessableEntity, brief.CodeInvalidFieldAnswer},
		{`"1"`, http.StatusBadRequest, brief.CodeInvalidRequest},
		{"null", http.StatusBadRequest, brief.CodeInvalidRequest},
		{"1.0", 0, ""},
		{"1e1", 0, ""},
		{"100e-1", 0, ""},
	} {
		in.Answers[4].Value = json.RawMessage(tc.value)
		_, err = intOnly.Validate(in)
		if tc.code == "" {
			require.NoError(t, err, "expected %s to be accepted", tc.value)
		} else {
			prob := requireBriefProblem(t, err, tc.status, tc.code)
			require.Len(t, prob.Errors, 1)
			require.Equal(t, "/answers/4/value", prob.Errors[0].Pointer)
			require.NotEmpty(t, prob.Errors[0].Message)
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

func requireBriefProblem(t *testing.T, err error, wantStatus int, wantCode string) *brief.ProblemError {
	t.Helper()
	var prob *brief.ProblemError
	require.ErrorAs(t, err, &prob)
	require.Equal(t, "about:blank", prob.Type)
	require.Equal(t, wantStatus, prob.Status)
	require.Equal(t, wantCode, prob.Code)
	if wantStatus == http.StatusUnprocessableEntity {
		require.Equal(t, "Unprocessable Content", prob.Title)
	} else {
		require.Equal(t, http.StatusText(wantStatus), prob.Title)
	}
	return prob
}

func resolveSubmissionPointer(t *testing.T, in brief.Input, pointer string) (any, bool) {
	t.Helper()
	if !strings.HasPrefix(pointer, "/") {
		return nil, false
	}
	raw, err := json.Marshal(map[string]any{
		"answers":     in.Answers,
		"attachments": in.Attachments,
		"selections":  in.Selections,
	})
	require.NoError(t, err)
	var current any
	require.NoError(t, json.Unmarshal(raw, &current))
	for _, token := range strings.Split(pointer[1:], "/") {
		switch node := current.(type) {
		case []any:
			index, err := strconv.Atoi(token)
			if err != nil || index < 0 || index >= len(node) || strconv.Itoa(index) != token {
				return nil, false
			}
			current = node[index]
		case map[string]any:
			next, ok := node[token]
			if !ok {
				return nil, false
			}
			current = next
		default:
			return nil, false
		}
	}
	return current, true
}

func requireReservationsUnconsumed(t *testing.T, before, after []brief.Reservation) {
	t.Helper()
	require.Equal(t, before, after)
	for i, res := range after {
		require.False(t, res.Consumed, "reservation %d must not be consumed on validation failure", i)
	}
}

func filterOmittedSubmission(in *brief.Input, omitFieldIDs, omitFileIDs []uuid.UUID) {
	in.Answers = slices.DeleteFunc(in.Answers, func(a pricing.BriefAnswerInput) bool {
		return slices.Contains(omitFieldIDs, a.FieldID)
	})
	in.Attachments = slices.DeleteFunc(in.Attachments, func(c brief.Claim) bool {
		return slices.Contains(omitFileIDs, c.FileID)
	})
}

func compileHTTPv2ProblemValidators(t *testing.T) func(t *testing.T, schemaName string, value any) {
	t.Helper()
	compiler := jsonschema.NewCompiler()
	compiler.AssertFormat()
	openapiRaw, err := os.ReadFile("../../../../contracts/http/v2/openapi.yaml")
	require.NoError(t, err)
	var openapiDoc any
	require.NoError(t, yaml.Unmarshal(openapiRaw, &openapiDoc))
	openapiJSON, err := json.Marshal(openapiDoc)
	require.NoError(t, err)
	openapiDecoded, err := jsonschema.UnmarshalJSON(strings.NewReader(string(openapiJSON)))
	require.NoError(t, err)
	const openapiURL = "https://beresin.local/contracts/http/v2/openapi.yaml"
	require.NoError(t, compiler.AddResource(openapiURL, openapiDecoded))

	compiled := make(map[string]*jsonschema.Schema)
	return func(t *testing.T, schemaName string, value any) {
		t.Helper()
		sch, ok := compiled[schemaName]
		if !ok {
			var compErr error
			sch, compErr = compiler.Compile(openapiURL + "#/components/schemas/" + schemaName)
			require.NoError(t, compErr, "compile schema %s", schemaName)
			compiled[schemaName] = sch
		}
		raw, marErr := json.Marshal(value)
		require.NoError(t, marErr)
		decoded, decErr := jsonschema.UnmarshalJSON(strings.NewReader(string(raw)))
		require.NoError(t, decErr)
		require.NoError(t, sch.Validate(decoded), "validate %s against HTTP v2 OpenAPI schema", schemaName)
	}
}

func withFieldConstraint(t *testing.T, v *brief.Validator, rawForm json.RawMessage, basis pricing.ServiceBasis, index int, key string, value any) *brief.Revision {
	t.Helper()
	var form map[string]any
	require.NoError(t, json.Unmarshal(rawForm, &form))
	fields := form["fields"].([]any)
	fields[index].(map[string]any)["constraints"].(map[string]any)[key] = value
	raw, err := json.Marshal(form)
	require.NoError(t, err)
	rev, err := v.Revision(raw, basis)
	require.NoError(t, err)
	return rev
}

func TestFieldValidationConformance(t *testing.T) {
	v, f := setup(t)
	validateHTTPv2Schema := compileHTTPv2ProblemValidators(t)
	rev2, err := v.Revision(f.Forms.Rev2, f.PricingBases.AuthorizedRev2)
	require.NoError(t, err)
	emptyRev1, err := v.Revision(f.Forms.EmptyRev1, f.PricingBases.EmptyPublicRev1)
	require.NoError(t, err)

	revisionsByKey := map[string]*brief.Revision{
		"emptyRev1": emptyRev1,
		"rev2":      rev2,
	}

	cases := f.SubmissionCases.FieldValidationCases
	require.NotEmpty(t, cases.Accepted)
	require.NotEmpty(t, cases.MissingRequired)
	require.NotEmpty(t, cases.InvalidAnswers)
	require.NotEmpty(t, cases.WireMalformed)

	t.Run("accepted", func(t *testing.T) {
		for _, tc := range cases.Accepted {
			t.Run(tc.ID, func(t *testing.T) {
				require.Equal(t, http.StatusCreated, tc.ExpectedStatus)
				var (
					rev *brief.Revision
					in  brief.Input
				)
				switch tc.Mutation {
				case "none":
					rev = rev2
					in = f.input()
				case "empty_form":
					require.Equal(t, "emptyPublicRev1", tc.PricingBasisKey)
					rev = revisionsByKey[tc.FormKey]
					require.NotNil(t, rev, "unknown formKey %q", tc.FormKey)
					in = brief.Input{
						Draft: brief.Draft{
							ServiceRevision: 1,
							Answers:         []pricing.BriefAnswerInput{},
							Selections:      []pricing.BriefAddOnSelection{},
							Attachments:     []brief.Claim{},
						},
						WorkspaceID:   f.IDs.WorkspaceID,
						Now:           f.Clock.NowAfterPutBeforeClaim,
						WorkspaceOpen: true,
						ServiceOpen:   true,
					}
				case "omit_optional_answers":
					rev = rev2
					in = f.input()
					filterOmittedSubmission(&in, tc.OmitFieldIDs, tc.OmitAttachmentFileIDs)
				case "set_answer_values":
					rev = rev2
					in = f.input()
					for idxStr, val := range tc.ValuesByIndex {
						idx, err := strconv.Atoi(idxStr)
						require.NoError(t, err)
						in.Answers[idx].Value = val
					}
				default:
					t.Fatalf("unknown accepted mutation %q", tc.Mutation)
				}

				res, err := rev.Validate(in)
				require.NoError(t, err)
				if tc.Mutation == "empty_form" {
					require.Empty(t, res.AddOnLines)
					require.Equal(t, int64(500000), res.TotalAmount.Amount)
					require.Equal(t, int64(5), res.EstimatedTurnaroundWorkingDays)
				} else {
					require.Len(t, res.AddOnLines, 3)
					require.Equal(t, f.IDs.AddOnCommercial, res.AddOnLines[0].AddOnID)
					require.Equal(t, f.IDs.AddOnSource, res.AddOnLines[1].AddOnID)
					require.Equal(t, f.IDs.AddOnRush, res.AddOnLines[2].AddOnID)
					require.Equal(t, int64(875000), res.TotalAmount.Amount)
					require.Equal(t, int64(7), res.EstimatedTurnaroundWorkingDays)
				}
			})
		}
	})

	t.Run("missing_required", func(t *testing.T) {
		for _, tc := range cases.MissingRequired {
			t.Run(tc.ID, func(t *testing.T) {
				in := f.input()
				filterOmittedSubmission(&in, tc.OmitFieldIDs, tc.OmitAttachmentFileIDs)
				beforeReservations := slices.Clone(in.Reservations)

				_, validateErr := rev2.Validate(in)
				prob := requireBriefProblem(t, validateErr, tc.ExpectedStatus, tc.ExpectedCode)
				require.Empty(t, prob.Errors)
				validateHTTPv2Schema(t, "BriefMissingRequiredFieldProblem", prob)
				validateHTTPv2Schema(t, "BriefSubmissionUnprocessableProblem", prob)
				validateHTTPv2Schema(t, "Problem", prob)

				encoded, marshalErr := json.Marshal(prob)
				require.NoError(t, marshalErr)
				var raw map[string]any
				require.NoError(t, json.Unmarshal(encoded, &raw))
				require.NotContains(t, raw, "errors")

				var attErr *brief.AttachmentError
				require.NotErrorAs(t, validateErr, &attErr)
				var pricingErr *pricing.ProblemError
				require.NotErrorAs(t, validateErr, &pricingErr)
				requireReservationsUnconsumed(t, beforeReservations, in.Reservations)
			})
		}
	})

	t.Run("invalid_answers", func(t *testing.T) {
		for _, tc := range cases.InvalidAnswers {
			t.Run(tc.ID, func(t *testing.T) {
				rev := rev2
				in := f.input()
				switch tc.Mutation {
				case "append_answer":
					require.NotNil(t, tc.Answer)
					in.Answers = append(in.Answers, *tc.Answer)
				case "replace_answer":
					require.NotNil(t, tc.Answer)
					in.Answers[tc.Index] = *tc.Answer
				case "set_value":
					in.Answers[tc.Index].Value = tc.Value
				case "set_repeated_char":
					encoded, err := json.Marshal(strings.Repeat(tc.Char, tc.Repeat))
					require.NoError(t, err)
					in.Answers[tc.Index].Value = encoded
				case "raise_min_selections":
					rev = withFieldConstraint(t, v, f.Forms.Rev2, f.PricingBases.AuthorizedRev2, tc.Index, "minSelections", tc.MinSelections)
					in.Answers[tc.Index].Value = tc.Value
				case "set_integer_only_decimal":
					rev = withFieldConstraint(t, v, f.Forms.Rev2, f.PricingBases.AuthorizedRev2, tc.Index, "integerOnly", true)
					in.Answers[tc.Index].Value = tc.Value
				case "lower_files_max_files":
					rev = withFieldConstraint(t, v, f.Forms.Rev2, f.PricingBases.AuthorizedRev2, tc.Index, "maxFiles", tc.MaxFiles)
				default:
					t.Fatalf("unknown invalid answer mutation %q", tc.Mutation)
				}
				beforeReservations := slices.Clone(in.Reservations)

				_, err := rev.Validate(in)
				prob := requireBriefProblem(t, err, tc.ExpectedStatus, tc.ExpectedCode)
				require.NotEmpty(t, prob.Errors)
				validateHTTPv2Schema(t, "BriefInvalidFieldAnswerProblem", prob)
				validateHTTPv2Schema(t, "BriefSubmissionUnprocessableProblem", prob)
				validateHTTPv2Schema(t, "Problem", prob)

				var foundExpected bool
				for _, item := range prob.Errors {
					require.NotEmpty(t, item.Message)
					_, ok := resolveSubmissionPointer(t, in, item.Pointer)
					require.True(t, ok, "pointer %s must resolve to submitted data", item.Pointer)
					if item.Pointer == tc.ExpectedPointer {
						foundExpected = true
					}
				}
				require.True(t, foundExpected, "expected pointer %s in %+v", tc.ExpectedPointer, prob.Errors)

				if len(tc.ExpectedValue) > 0 {
					resolved, ok := resolveSubmissionPointer(t, in, tc.ExpectedPointer)
					require.True(t, ok)
					var want any
					require.NoError(t, json.Unmarshal(tc.ExpectedValue, &want))
					require.Equal(t, want, resolved)
				}

				var attErr *brief.AttachmentError
				require.NotErrorAs(t, err, &attErr)
				var pricingErr *pricing.ProblemError
				require.NotErrorAs(t, err, &pricingErr)
				requireReservationsUnconsumed(t, beforeReservations, in.Reservations)
			})
		}
	})

	t.Run("wire_malformed", func(t *testing.T) {
		for _, tc := range cases.WireMalformed {
			t.Run(tc.ID, func(t *testing.T) {
				in := f.input()
				switch tc.Mutation {
				case "duplicate_answer_index":
					in.Answers = append(in.Answers, in.Answers[tc.Index])
				case "set_value":
					in.Answers[tc.Index].Value = tc.Value
				default:
					t.Fatalf("unknown wireMalformed mutation %q", tc.Mutation)
				}
				beforeReservations := slices.Clone(in.Reservations)

				_, err := rev2.Validate(in)
				prob := requireBriefProblem(t, err, tc.ExpectedStatus, tc.ExpectedCode)
				require.NotEmpty(t, prob.Errors)
				validateHTTPv2Schema(t, "Problem", prob)
				requireReservationsUnconsumed(t, beforeReservations, in.Reservations)
			})
		}
	})
}

func TestBriefValidationEdgeCasesAndPreservedAttachmentErrors(t *testing.T) {
	v, f := setup(t)
	validateHTTPv2Schema := compileHTTPv2ProblemValidators(t)
	r, err := v.Revision(f.Forms.Rev2, f.PricingBases.AuthorizedRev2)
	require.NoError(t, err)

	t.Run("multiple unavailable choice options emit exact item pointers", func(t *testing.T) {
		in := f.input()
		in.Answers[3].Value = json.RawMessage(`["40000000-0000-4000-8000-000000000098","40000000-0000-4000-8000-000000000011","40000000-0000-4000-8000-000000000099"]`)
		_, err := r.Validate(in)
		prob := requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidFieldAnswer)
		validateHTTPv2Schema(t, "BriefInvalidFieldAnswerProblem", prob)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/answers/3/value/0", Message: "Selected option is not available for this Service revision."},
			{Pointer: "/answers/3/value/2", Message: "Selected option is not available for this Service revision."},
		}, prob.Errors)
	})

	t.Run("non-adjacent exact duplicate answer is 400 invalid_request", func(t *testing.T) {
		in := f.input()
		distinct := in.Answers[0]
		distinct.Value = json.RawMessage(`"Different title"`)
		in.Answers = append(in.Answers, distinct, in.Answers[0])
		_, err := r.Validate(in)
		prob := requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/answers/9", Message: "Duplicate answer entry."},
		}, prob.Errors)
	})

	t.Run("equivalent numeric duplicate answer is 400 invalid_request", func(t *testing.T) {
		in := f.input()
		dupNum := in.Answers[4]
		dupNum.Value = json.RawMessage(`2.0`)
		in.Answers = append(in.Answers, dupNum)
		_, err := r.Validate(in)
		prob := requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/answers/8", Message: "Duplicate answer entry."},
		}, prob.Errors)
	})

	t.Run("exact duplicate standalone selection is 400 invalid_request", func(t *testing.T) {
		in := f.input()
		in.Selections = append(in.Selections, in.Selections[0])
		_, err := r.Validate(in)
		prob := requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/selections/1", Message: "Duplicate selection entry."},
		}, prob.Errors)
	})

	t.Run("malformed selection, attachment claim, serviceRevision, and nil arrays return 400 invalid_request before 409 or 422", func(t *testing.T) {
		in := f.input()
		in.ServiceOpen = false
		in.Answers = nil
		_, err := r.Validate(in)
		prob := requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		require.Equal(t, "/answers", prob.Errors[0].Pointer)

		in = f.input()
		in.ServiceOpen = false
		in.ServiceRevision = 0
		_, err = r.Validate(in)
		prob = requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		require.Equal(t, "/serviceRevision", prob.Errors[0].Pointer)

		in = f.input()
		in.ServiceOpen = false
		in.Attachments[0].FileID = uuid.Nil
		_, err = r.Validate(in)
		prob = requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		require.Equal(t, "/attachments/0/fileId", prob.Errors[0].Pointer)

		in = f.input()
		in.ServiceOpen = false
		in.Attachments[0].ClaimToken = ""
		_, err = r.Validate(in)
		prob = requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		require.Equal(t, "/attachments/0/claimToken", prob.Errors[0].Pointer)

		in = f.input()
		in.Answers[0].Value = json.RawMessage(`"x"`)
		in.Selections = []pricing.BriefAddOnSelection{{AddOnID: f.IDs.AddOnRush, Quantity: 0}}
		_, err = r.Validate(in)
		prob = requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		require.Equal(t, "/selections/0/quantity", prob.Errors[0].Pointer)
	})

	t.Run("duplicate choice answers differing only in UUID string case return 422 invalid_field_answer", func(t *testing.T) {
		hexOptionID := uuid.MustParse("40000000-0000-4000-8000-0000000000ab")
		var form map[string]any
		require.NoError(t, json.Unmarshal(f.Forms.Rev2, &form))
		fields := form["fields"].([]any)
		fields[2].(map[string]any)["options"].([]any)[1].(map[string]any)["optionId"] = hexOptionID
		raw, err := json.Marshal(form)
		require.NoError(t, err)
		basis := f.PricingBases.AuthorizedRev2
		basis.AddOnGroups = slices.Clone(basis.AddOnGroups)
		basis.AddOnGroups[0].Options = slices.Clone(basis.AddOnGroups[0].Options)
		basis.AddOnGroups[0].Options[1].LinkedFormChoice = &pricing.LinkedFormChoiceRef{
			FieldID:  f.ValidFiveFileSubmission.Answers[2].FieldID,
			OptionID: hexOptionID,
		}
		hexRev, err := v.Revision(raw, basis)
		require.NoError(t, err)

		in := f.input()
		in.Answers[2].Value = json.RawMessage(`["40000000-0000-4000-8000-0000000000ab"]`)
		in.Answers = append(in.Answers, pricing.BriefAnswerInput{
			FieldID: in.Answers[2].FieldID,
			Type:    "choice",
			Value:   json.RawMessage(`["40000000-0000-4000-8000-0000000000AB"]`),
		})
		_, err = hexRev.Validate(in)
		prob := requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidFieldAnswer)
		validateHTTPv2Schema(t, "BriefInvalidFieldAnswerProblem", prob)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/answers/8/fieldId", Message: "Field was answered more than once."},
		}, prob.Errors)

		// Exact same string case still triggers 400 invalid_request.
		in.Answers[8].Value = json.RawMessage(`["40000000-0000-4000-8000-0000000000ab"]`)
		_, err = hexRev.Validate(in)
		prob = requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/answers/8", Message: "Duplicate answer entry."},
		}, prob.Errors)
	})

	t.Run("case-variant UUIDs within a single choice or files answer return 422 invalid_field_answer", func(t *testing.T) {
		hexOptionID := uuid.MustParse("40000000-0000-4000-8000-0000000000ab")
		var form map[string]any
		require.NoError(t, json.Unmarshal(f.Forms.Rev2, &form))
		fields := form["fields"].([]any)
		fields[3].(map[string]any)["options"].([]any)[0].(map[string]any)["optionId"] = hexOptionID
		raw, err := json.Marshal(form)
		require.NoError(t, err)
		hexRev, err := v.Revision(raw, f.PricingBases.AuthorizedRev2)
		require.NoError(t, err)

		in := f.input()
		in.Answers[3].Value = json.RawMessage(`["40000000-0000-4000-8000-0000000000ab","40000000-0000-4000-8000-0000000000AB"]`)
		_, err = hexRev.Validate(in)
		prob := requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidFieldAnswer)
		validateHTTPv2Schema(t, "BriefInvalidFieldAnswerProblem", prob)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/answers/3/value", Message: "Answer violates field constraints."},
		}, prob.Errors)

		// Exact same string duplicate within a single choice answer stays 400 invalid_request.
		in.Answers[3].Value = json.RawMessage(`["40000000-0000-4000-8000-0000000000ab","40000000-0000-4000-8000-0000000000ab"]`)
		_, err = hexRev.Validate(in)
		prob = requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		require.Equal(t, "/answers/3/value", prob.Errors[0].Pointer)

		// Case-variant duplicate UUID within a single files answer returns 422 invalid_field_answer.
		hexFileID := uuid.MustParse("50000000-0000-4000-8000-0000000000ab")
		in = f.input()
		in.Reservations[0].FileID = hexFileID
		in.Attachments[0].FileID = hexFileID
		in.Answers[6].Value = json.RawMessage(`["50000000-0000-4000-8000-0000000000ab","50000000-0000-4000-8000-0000000000AB"]`)
		_, err = r.Validate(in)
		prob = requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidFieldAnswer)
		validateHTTPv2Schema(t, "BriefInvalidFieldAnswerProblem", prob)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/answers/6/value", Message: "File answer must not repeat the same file ID."},
		}, prob.Errors)

		// Exact same string duplicate within a single files answer stays 400 invalid_request.
		in.Answers[6].Value = json.RawMessage(`["50000000-0000-4000-8000-0000000000ab","50000000-0000-4000-8000-0000000000ab"]`)
		_, err = r.Validate(in)
		prob = requireBriefProblem(t, err, http.StatusBadRequest, brief.CodeInvalidRequest)
		require.Equal(t, "/answers/6/value", prob.Errors[0].Pointer)
	})

	t.Run("mixed expired and invalid attachment fixture matches contract pointers and messages", func(t *testing.T) {
		mc := f.SubmissionCases.MixedExpiredAndInvalid
		in := f.input()
		in.Reservations[mc.ExpiredAttachmentIndex].ClaimExpiresAt = mc.ExpiredClaimExpiresAt
		in.Attachments[mc.InvalidAttachmentIndex].ClaimToken = mc.InvalidClaimToken
		beforeReservations := slices.Clone(in.Reservations)

		_, err := r.Validate(in)
		prob := requireBriefProblem(t, err, mc.ExpectedStatus, mc.ExpectedCode)
		validateHTTPv2Schema(t, "BriefSubmissionUnprocessableProblem", prob)
		require.Equal(t, mc.ExpectedErrors, prob.Errors)

		var attErr *brief.AttachmentError
		require.ErrorAs(t, err, &attErr)
		require.Equal(t, mc.ExpectedCode, attErr.Code)
		require.Equal(t, []string{"/attachments/2", "/attachments/3/claimToken"}, attErr.Pointers)
		requireReservationsUnconsumed(t, beforeReservations, in.Reservations)
	})

	t.Run("expired claim only returns 422 attachment_claim_expired at claimToken pointer", func(t *testing.T) {
		in := f.input()
		in.Reservations[3].ClaimExpiresAt = in.Now
		beforeReservations := slices.Clone(in.Reservations)

		_, err := r.Validate(in)
		prob := requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeAttachmentClaimExpired)
		validateHTTPv2Schema(t, "BriefSubmissionUnprocessableProblem", prob)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/attachments/3/claimToken", Message: "Upload this attachment again."},
		}, prob.Errors)
		requireReservationsUnconsumed(t, beforeReservations, in.Reservations)
	})

	t.Run("missing claim for files answer points to submitted answer entry", func(t *testing.T) {
		in := f.input()
		in.Answers[6].Value = json.RawMessage(`["50000000-0000-4000-8000-000000000099"]`)
		_, err := r.Validate(in)
		prob := requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		validateHTTPv2Schema(t, "BriefSubmissionUnprocessableProblem", prob)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/answers/6", Message: "Attachment claim is missing."},
		}, prob.Errors)
	})

	t.Run("general claim in contextual file answer points to attachment entry", func(t *testing.T) {
		in := f.input()
		in.Answers[7].Value = json.RawMessage(`["50000000-0000-4000-8000-000000000004"]`)
		_, err := r.Validate(in)
		prob := requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		validateHTTPv2Schema(t, "BriefSubmissionUnprocessableProblem", prob)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/attachments/3", Message: "Attachment claim is not bound to this field."},
		}, prob.Errors)
	})

	t.Run("orphan field-bound claim on omitted optional file field points to attachment entry", func(t *testing.T) {
		in := f.input()
		in.Answers = in.Answers[:7]
		_, err := r.Validate(in)
		prob := requireBriefProblem(t, err, http.StatusUnprocessableEntity, brief.CodeInvalidAttachmentClaim)
		validateHTTPv2Schema(t, "BriefSubmissionUnprocessableProblem", prob)
		require.Equal(t, []brief.ProblemViolation{
			{Pointer: "/attachments/2", Message: "Field-bound claim must appear in its file answer."},
		}, prob.Errors)
	})
}
