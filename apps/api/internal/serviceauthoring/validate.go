package serviceauthoring

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
)

const (
	maxSlugLen                  = 80
	maxPublicHTTPSURLCodePoints = 512
	maxServiceNameCodePoints    = 120
	maxServiceSummaryCodePoints = 500
	maxGuidanceCodePoints       = 4000
	maxUsageRightsCodePoints    = 500
	maxDesignerNameCodePoints   = 120
	maxIncludedRevisions        = 999
	maxFormLabelCodePoints      = 200
	maxFormDescCodePoints       = 1000
	maxFormHintCodePoints       = 200
	maxTextConstraintLen        = 10000
	maxChoiceConstraintSel      = 100
	maxFilesPerField            = 5
	maxFileSizeBytes            = 10000000
	maxRequiredFileFields       = 5
	maxJSONBIntDigits           = 131072     // PostgreSQL JSONB numeric max digits before decimal point
	maxJSONBFracDigits          = 16383      // PostgreSQL JSONB numeric NUMERIC_MAX_DISPLAY_SCALE
	maxRenderedRequestFormBytes = 256 * 1024 // Cap total PostgreSQL-rendered JSONB size of a stored Request Form
)

var (
	slugPattern             = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	publicHTTPSURLPattern   = regexp.MustCompile(`^https://(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?(?:[/?#][^\s]*)?$`)
	currencyPattern         = regexp.MustCompile(`^[A-Z]{3}$`)
	calendarDatePattern     = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	allowedAttachmentMIMEs  = keySet("image/png", "image/jpeg", "image/webp", "application/pdf")
	allowedChoiceOptionKeys = keySet("optionId", "label", "description", "linkedAddOnId")
	allowedWorkspacePatch   = keySet("expectedPolicyRevision", "publicDesignerName", "includedRevisionCount", "offeredUsageRights", "termsDocument", "privatePolicyGuidance")
	allowedServiceCreate    = keySet("slug", "name", "summary", "serviceIntakeOpen", "basePrice", "baseEstimatedTurnaroundWorkingDays", "addOnGroups", "policyConfiguration", "serviceAgentGuidance", "requestFormConfig")
	allowedServiceUpdate    = keySet("expectedServiceRevision", "slug", "name", "summary", "serviceIntakeOpen", "basePrice", "baseEstimatedTurnaroundWorkingDays", "addOnGroups", "policyConfiguration", "serviceAgentGuidance", "requestFormConfig")
	allowedMoneyKeys        = keySet("currency", "amount")
	allowedGroupKeys        = keySet("groupId", "label", "required", "selectionMode", "options")
	allowedOptionKeys       = keySet("addOnId", "label", "description", "visibility", "unitRule", "defaultQuantity", "maxQuantity", "additionalTurnaround", "linkedFormChoice", "agentGuidance")
	allowedFixedRuleKeys    = keySet("kind", "unitAmount")
	allowedPctRuleKeys      = keySet("kind", "basisPoints")
	allowedTurnaroundOff    = keySet("enabled")
	allowedTurnaroundOn     = keySet("enabled", "workingDaysPerUnit")
	allowedLinkedChoiceKeys = keySet("fieldId", "optionId")
	allowedPolicyConfigKeys = keySet("includedRevisionCount", "offeredUsageRights", "termsDocument", "privatePolicyGuidance")
	allowedFormConfigKeys   = keySet("schemaVersion", "fields")
)

// WorkspaceDefaultPolicyPatchInput holds parsed raw fields for PATCH /workspace/default-policy.
type WorkspaceDefaultPolicyPatchInput struct {
	ExpectedPolicyRevision   *int64
	HasPublicDesignerName    bool
	PublicDesignerName       string
	HasIncludedRevisionCount bool
	RawIncludedRevisionCount json.Number
	IncludedRevisionCount    int
	HasOfferedUsageRights    bool
	OfferedUsageRights       string
	HasTermsDocument         bool
	TermsDocument            json.RawMessage
	HasPrivatePolicyGuidance bool
	PrivatePolicyGuidance    *string
}

// ServiceWriteCandidate holds the full mutable authoring state of a Service for validation and persistence.
type ServiceWriteCandidate struct {
	Slug                               string
	Name                               string
	Summary                            string
	ServiceIntakeOpen                  bool
	BasePrice                          pricing.Money
	BaseEstimatedTurnaroundWorkingDays int64
	AddOnGroups                        []pricing.AddOnGroup
	PolicyConfiguration                ServicePolicyConfiguration
	RawPolicyConfiguration             map[string]any
	ServiceAgentGuidance               *string
	RequestFormConfig                  ServiceRequestFormAuthoringConfig
	RawRequestFormFields               []map[string]any
}

// ServicePatchInput holds parsed optional fields for PATCH /workspace/services/{serviceId}.
type ServicePatchInput struct {
	ExpectedServiceRevision            *int64
	Slug                               *string
	Name                               *string
	Summary                            *string
	ServiceIntakeOpen                  *bool
	BasePrice                          *pricing.Money
	BaseEstimatedTurnaroundWorkingDays *int64
	HasAddOnGroups                     bool
	AddOnGroups                        []pricing.AddOnGroup
	HasPolicyConfiguration             bool
	RawPolicyConfiguration             map[string]any
	HasServiceAgentGuidance            bool
	ServiceAgentGuidance               *string
	HasRequestFormConfig               bool
	RequestFormConfig                  ServiceRequestFormAuthoringConfig
	RawRequestFormFields               []map[string]any
}

func decodeStrictObjectMap(raw []byte) (map[string]any, *ProblemError) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return nil, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Request body must be a valid JSON object.")
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.UseNumber()
	var obj map[string]any
	if err := dec.Decode(&obj); err != nil || obj == nil {
		return nil, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Request body must be a valid JSON object.")
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return nil, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Unexpected trailing JSON data.")
	}
	if containsNUL(obj) {
		return nil, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Request body must not contain NUL bytes.")
	}
	return obj, nil
}

func containsNUL(v any) bool {
	switch val := v.(type) {
	case string:
		return strings.IndexByte(val, 0) >= 0
	case map[string]any:
		for k, elem := range val {
			if strings.IndexByte(k, 0) >= 0 || containsNUL(elem) {
				return true
			}
		}
	case []any:
		for _, elem := range val {
			if containsNUL(elem) {
				return true
			}
		}
	}
	return false
}

// ParseWorkspaceDefaultPolicyPatch validates the wire envelope of PATCH /workspace/default-policy.
// Domain checks run separately after optimistic concurrency verification.
func ParseWorkspaceDefaultPolicyPatch(raw []byte) (WorkspaceDefaultPolicyPatchInput, *ProblemError) {
	obj, pErr := decodeStrictObjectMap(raw)
	if pErr != nil {
		return WorkspaceDefaultPolicyPatchInput{}, pErr
	}
	for k := range obj {
		if _, ok := allowedWorkspacePatch[k]; !ok {
			return WorkspaceDefaultPolicyPatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Unknown or read-only field in Workspace default policy patch.")
		}
	}

	var out WorkspaceDefaultPolicyPatchInput
	mutableCount := 0

	if v, ok := obj["expectedPolicyRevision"]; ok {
		rev, valid := asJSONInt64(v)
		if !valid || rev < 1 || rev > pricing.MaxSafeInt {
			return WorkspaceDefaultPolicyPatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "expectedPolicyRevision must be a positive integer.")
		}
		out.ExpectedPolicyRevision = &rev
	}

	if v, ok := obj["publicDesignerName"]; ok {
		s, valid := v.(string)
		if !valid {
			return WorkspaceDefaultPolicyPatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "publicDesignerName must be a string.")
		}
		out.HasPublicDesignerName = true
		out.PublicDesignerName = s
		mutableCount++
	}

	if v, ok := obj["includedRevisionCount"]; ok {
		num, valid := v.(json.Number)
		if !valid {
			return WorkspaceDefaultPolicyPatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "includedRevisionCount must be a number.")
		}
		if f, err := num.Float64(); err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return WorkspaceDefaultPolicyPatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "includedRevisionCount must be a finite number.")
		}
		out.HasIncludedRevisionCount = true
		out.RawIncludedRevisionCount = num
		mutableCount++
	}

	if v, ok := obj["offeredUsageRights"]; ok {
		s, valid := v.(string)
		if !valid {
			return WorkspaceDefaultPolicyPatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "offeredUsageRights must be a string.")
		}
		out.HasOfferedUsageRights = true
		out.OfferedUsageRights = s
		mutableCount++
	}

	if v, ok := obj["termsDocument"]; ok {
		if _, valid := v.(map[string]any); !valid {
			return WorkspaceDefaultPolicyPatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "termsDocument must be a JSON object.")
		}
		b, err := json.Marshal(v)
		if err != nil {
			return WorkspaceDefaultPolicyPatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Invalid termsDocument payload.")
		}
		out.HasTermsDocument = true
		out.TermsDocument = json.RawMessage(b)
		mutableCount++
	}

	if v, ok := obj["privatePolicyGuidance"]; ok {
		out.HasPrivatePolicyGuidance = true
		if v != nil {
			s, valid := v.(string)
			if !valid {
				return WorkspaceDefaultPolicyPatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "privatePolicyGuidance must be a string or null.")
			}
			out.PrivatePolicyGuidance = &s
		}
		mutableCount++
	}

	if mutableCount == 0 {
		return WorkspaceDefaultPolicyPatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Patch must include at least one mutable field.")
	}
	return out, nil
}

// ValidateWorkspaceDefaultPolicyPatchDomain checks domain rules on a parsed Workspace default policy patch.
func ValidateWorkspaceDefaultPolicyPatchDomain(in *WorkspaceDefaultPolicyPatchInput) *ProblemError {
	if in.HasPublicDesignerName {
		if !hasNonWhitespace(in.PublicDesignerName) || utf8.RuneCountInString(in.PublicDesignerName) > maxDesignerNameCodePoints {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, "/publicDesignerName", "publicDesignerName must be non-blank and at most 120 Unicode code points")
		}
	}
	if in.HasIncludedRevisionCount {
		rev, ok := asJSONInt64(in.RawIncludedRevisionCount)
		if !ok || rev < 0 || rev > maxIncludedRevisions {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, "/includedRevisionCount", "includedRevisionCount must be an integer between 0 and 999")
		}
		in.IncludedRevisionCount = int(rev)
	}
	if in.HasOfferedUsageRights {
		if !hasNonWhitespace(in.OfferedUsageRights) || utf8.RuneCountInString(in.OfferedUsageRights) > maxUsageRightsCodePoints {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, "/offeredUsageRights", "offeredUsageRights must be non-blank and at most 500 Unicode code points")
		}
	}
	if in.HasTermsDocument {
		if pErr := ValidateLexicalDocument(in.TermsDocument, "/termsDocument"); pErr != nil {
			return pErr
		}
	}
	if in.HasPrivatePolicyGuidance && in.PrivatePolicyGuidance != nil {
		if !hasNonWhitespace(*in.PrivatePolicyGuidance) || utf8.RuneCountInString(*in.PrivatePolicyGuidance) > maxGuidanceCodePoints {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, "/privatePolicyGuidance", "privatePolicyGuidance must be non-blank and at most 4000 Unicode code points")
		}
	}
	return nil
}

// ParseCreateServiceRequest validates the wire envelope of POST /workspace/services.
func ParseCreateServiceRequest(raw []byte) (ServiceWriteCandidate, *ProblemError) {
	obj, pErr := decodeStrictObjectMap(raw)
	if pErr != nil {
		return ServiceWriteCandidate{}, pErr
	}
	for k := range obj {
		if _, ok := allowedServiceCreate[k]; !ok {
			return ServiceWriteCandidate{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Unknown or read-only field in Service creation request.")
		}
	}
	for k := range allowedServiceCreate {
		if _, ok := obj[k]; !ok {
			return ServiceWriteCandidate{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, fmt.Sprintf("Missing required field %q.", k))
		}
	}

	patch, pErr := parseServiceMutableFields(obj, false)
	if pErr != nil {
		return ServiceWriteCandidate{}, pErr
	}
	return ServiceWriteCandidate{
		Slug:                               *patch.Slug,
		Name:                               *patch.Name,
		Summary:                            *patch.Summary,
		ServiceIntakeOpen:                  *patch.ServiceIntakeOpen,
		BasePrice:                          *patch.BasePrice,
		BaseEstimatedTurnaroundWorkingDays: *patch.BaseEstimatedTurnaroundWorkingDays,
		AddOnGroups:                        patch.AddOnGroups,
		RawPolicyConfiguration:             patch.RawPolicyConfiguration,
		ServiceAgentGuidance:               patch.ServiceAgentGuidance,
		RequestFormConfig:                  patch.RequestFormConfig,
		RawRequestFormFields:               patch.RawRequestFormFields,
	}, nil
}

// ParseUpdateServiceRequest validates the wire envelope of PATCH /workspace/services/{serviceId}.
func ParseUpdateServiceRequest(raw []byte) (ServicePatchInput, *ProblemError) {
	obj, pErr := decodeStrictObjectMap(raw)
	if pErr != nil {
		return ServicePatchInput{}, pErr
	}
	for k := range obj {
		if _, ok := allowedServiceUpdate[k]; !ok {
			return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Unknown or read-only field in Service update request.")
		}
	}
	hasMutable := false
	for k := range obj {
		if k != "expectedServiceRevision" {
			hasMutable = true
			break
		}
	}
	if !hasMutable {
		return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Service patch must include at least one mutable field.")
	}
	return parseServiceMutableFields(obj, true)
}

func parseServiceMutableFields(obj map[string]any, allowExpectedRev bool) (ServicePatchInput, *ProblemError) {
	var out ServicePatchInput

	if allowExpectedRev {
		if v, ok := obj["expectedServiceRevision"]; ok {
			rev, valid := asJSONInt64(v)
			if !valid || rev < 1 || rev > pricing.MaxSafeInt {
				return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "expectedServiceRevision must be a positive integer.")
			}
			out.ExpectedServiceRevision = &rev
		}
	}

	if v, ok := obj["slug"]; ok {
		s, valid := v.(string)
		if !valid || !isValidSlug(s) {
			return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Invalid Service slug.")
		}
		out.Slug = &s
	}

	if v, ok := obj["name"]; ok {
		s, valid := v.(string)
		if !valid || !hasNonWhitespace(s) || utf8.RuneCountInString(s) > maxServiceNameCodePoints {
			return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Invalid Service name.")
		}
		out.Name = &s
	}

	if v, ok := obj["summary"]; ok {
		s, valid := v.(string)
		if !valid || !hasNonWhitespace(s) || utf8.RuneCountInString(s) > maxServiceSummaryCodePoints {
			return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Invalid Service summary.")
		}
		out.Summary = &s
	}

	if v, ok := obj["serviceIntakeOpen"]; ok {
		b, valid := v.(bool)
		if !valid {
			return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "serviceIntakeOpen must be a boolean.")
		}
		out.ServiceIntakeOpen = &b
	}

	if v, ok := obj["basePrice"]; ok {
		m, valid := parseWireMoney(v)
		if !valid {
			return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Invalid basePrice object.")
		}
		out.BasePrice = &m
	}

	if v, ok := obj["baseEstimatedTurnaroundWorkingDays"]; ok {
		days, valid := asJSONInt64(v)
		if !valid || days < 1 || days > pricing.MaxSafeInt {
			return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Invalid baseEstimatedTurnaroundWorkingDays.")
		}
		out.BaseEstimatedTurnaroundWorkingDays = &days
	}

	if v, ok := obj["addOnGroups"]; ok {
		groups, valid := parseWireAddOnGroups(v)
		if !valid {
			return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Invalid addOnGroups payload.")
		}
		out.HasAddOnGroups = true
		out.AddOnGroups = groups
	}

	if v, ok := obj["policyConfiguration"]; ok {
		cfg, valid := parseStructuredPolicyConfigEnvelope(v)
		if !valid {
			return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Invalid policyConfiguration payload.")
		}
		out.HasPolicyConfiguration = true
		out.RawPolicyConfiguration = cfg
	}

	if v, ok := obj["serviceAgentGuidance"]; ok {
		out.HasServiceAgentGuidance = true
		if v != nil {
			s, valid := v.(string)
			if !valid || !hasNonWhitespace(s) || utf8.RuneCountInString(s) > maxGuidanceCodePoints {
				return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Invalid serviceAgentGuidance.")
			}
			out.ServiceAgentGuidance = &s
		}
	}

	if v, ok := obj["requestFormConfig"]; ok {
		cfg, rawFields, valid := parseWireRequestFormConfig(v)
		if !valid {
			return ServicePatchInput{}, newProblem(http.StatusBadRequest, CodeInvalidRequest, "Invalid requestFormConfig payload.")
		}
		out.HasRequestFormConfig = true
		out.RequestFormConfig = cfg
		out.RawRequestFormFields = rawFields
	}

	return out, nil
}

func parseWireMoney(v any) (pricing.Money, bool) {
	m, ok := v.(map[string]any)
	if !ok || len(m) != len(allowedMoneyKeys) {
		return pricing.Money{}, false
	}
	for k := range m {
		if _, ok := allowedMoneyKeys[k]; !ok {
			return pricing.Money{}, false
		}
	}
	cur, ok := m["currency"].(string)
	if !ok || !currencyPattern.MatchString(cur) {
		return pricing.Money{}, false
	}
	amt, ok := asJSONInt64(m["amount"])
	if !ok || amt < 0 || amt > pricing.MaxSafeInt {
		return pricing.Money{}, false
	}
	return pricing.Money{Currency: cur, Amount: amt}, true
}

func parseWireUUID(v any) (uuid.UUID, bool) {
	s, ok := v.(string)
	if !ok || len(s) != 36 {
		return uuid.Nil, false
	}
	id, err := uuid.Parse(s)
	if err != nil || id == uuid.Nil {
		return uuid.Nil, false
	}
	return id, true
}

func parseWireAddOnGroups(v any) ([]pricing.AddOnGroup, bool) {
	arr, ok := v.([]any)
	if !ok {
		return nil, false
	}
	groups := make([]pricing.AddOnGroup, 0, len(arr))
	for _, rawGroup := range arr {
		gm, ok := rawGroup.(map[string]any)
		if !ok {
			return nil, false
		}
		for k := range gm {
			if _, ok := allowedGroupKeys[k]; !ok {
				return nil, false
			}
		}
		groupID, ok := parseWireUUID(gm["groupId"])
		if !ok {
			return nil, false
		}
		label, ok := gm["label"].(string)
		if !ok || len(label) == 0 {
			return nil, false
		}
		required, ok := gm["required"].(bool)
		if !ok {
			return nil, false
		}
		selMode, ok := gm["selectionMode"].(string)
		if !ok || (selMode != string(pricing.SelectionModeSingle) && selMode != string(pricing.SelectionModeMultiple)) {
			return nil, false
		}
		rawOpts, ok := gm["options"].([]any)
		if !ok || len(rawOpts) == 0 {
			return nil, false
		}
		opts := make([]pricing.AddOnOption, 0, len(rawOpts))
		for _, rawOpt := range rawOpts {
			opt, ok := parseWireAddOnOption(rawOpt)
			if !ok {
				return nil, false
			}
			opts = append(opts, opt)
		}
		groups = append(groups, pricing.AddOnGroup{
			GroupID:       groupID,
			Label:         label,
			Required:      required,
			SelectionMode: pricing.AddOnSelectionMode(selMode),
			Options:       opts,
		})
	}
	return groups, true
}

func parseWireAddOnOption(raw any) (pricing.AddOnOption, bool) {
	om, ok := raw.(map[string]any)
	if !ok {
		return pricing.AddOnOption{}, false
	}
	for k := range om {
		if _, ok := allowedOptionKeys[k]; !ok {
			return pricing.AddOnOption{}, false
		}
	}
	addOnID, ok := parseWireUUID(om["addOnId"])
	if !ok {
		return pricing.AddOnOption{}, false
	}
	label, ok := om["label"].(string)
	if !ok || len(label) == 0 {
		return pricing.AddOnOption{}, false
	}
	var desc string
	if rawDesc, exists := om["description"]; exists {
		s, ok := rawDesc.(string)
		if !ok || len(s) == 0 {
			return pricing.AddOnOption{}, false
		}
		desc = s
	}
	vis, ok := om["visibility"].(string)
	if !ok || (vis != string(pricing.VisibilityClientSelectable) && vis != string(pricing.VisibilityQuoteOnly)) {
		return pricing.AddOnOption{}, false
	}
	unitRule, ok := parseWireUnitRule(om["unitRule"])
	if !ok {
		return pricing.AddOnOption{}, false
	}
	defaultQty, ok := asJSONInt64(om["defaultQuantity"])
	if !ok || defaultQty != 1 {
		return pricing.AddOnOption{}, false
	}
	maxQty, ok := asJSONInt64(om["maxQuantity"])
	if !ok || maxQty < 1 || maxQty > pricing.MaxSafeInt {
		return pricing.AddOnOption{}, false
	}
	turnaround, ok := parseWireTurnaroundRule(om["additionalTurnaround"])
	if !ok {
		return pricing.AddOnOption{}, false
	}
	var linked *pricing.LinkedFormChoiceRef
	if rawLinked, exists := om["linkedFormChoice"]; exists {
		lm, ok := rawLinked.(map[string]any)
		if !ok || len(lm) != len(allowedLinkedChoiceKeys) {
			return pricing.AddOnOption{}, false
		}
		for k := range lm {
			if _, ok := allowedLinkedChoiceKeys[k]; !ok {
				return pricing.AddOnOption{}, false
			}
		}
		fID, ok1 := parseWireUUID(lm["fieldId"])
		oID, ok2 := parseWireUUID(lm["optionId"])
		if !ok1 || !ok2 {
			return pricing.AddOnOption{}, false
		}
		linked = &pricing.LinkedFormChoiceRef{FieldID: fID, OptionID: oID}
	}
	var guidance string
	if rawGuidance, exists := om["agentGuidance"]; exists {
		s, ok := rawGuidance.(string)
		if !ok || len(s) == 0 {
			return pricing.AddOnOption{}, false
		}
		guidance = s
	}
	return pricing.AddOnOption{
		AddOnID:              addOnID,
		Label:                label,
		Description:          desc,
		Visibility:           pricing.AddOnVisibility(vis),
		UnitRule:             unitRule,
		DefaultQuantity:      defaultQty,
		MaxQuantity:          maxQty,
		AdditionalTurnaround: turnaround,
		LinkedFormChoice:     linked,
		AgentGuidance:        guidance,
	}, true
}

func parseWireUnitRule(raw any) (pricing.UnitRule, bool) {
	rm, ok := raw.(map[string]any)
	if !ok {
		return pricing.UnitRule{}, false
	}
	kind, _ := rm["kind"].(string)
	switch kind {
	case string(pricing.UnitRuleKindFixed):
		if len(rm) != len(allowedFixedRuleKeys) {
			return pricing.UnitRule{}, false
		}
		for k := range rm {
			if _, ok := allowedFixedRuleKeys[k]; !ok {
				return pricing.UnitRule{}, false
			}
		}
		amt, ok := parseWireMoney(rm["unitAmount"])
		if !ok {
			return pricing.UnitRule{}, false
		}
		return pricing.UnitRule{Kind: pricing.UnitRuleKindFixed, UnitAmount: &amt}, true
	case string(pricing.UnitRuleKindPercentage):
		if len(rm) != len(allowedPctRuleKeys) {
			return pricing.UnitRule{}, false
		}
		for k := range rm {
			if _, ok := allowedPctRuleKeys[k]; !ok {
				return pricing.UnitRule{}, false
			}
		}
		bps, ok := asJSONInt64(rm["basisPoints"])
		if !ok || bps < 0 || bps > pricing.MaxSafeInt {
			return pricing.UnitRule{}, false
		}
		return pricing.UnitRule{Kind: pricing.UnitRuleKindPercentage, BasisPoints: &bps}, true
	default:
		return pricing.UnitRule{}, false
	}
}

func parseWireTurnaroundRule(raw any) (pricing.AdditionalTurnaroundRule, bool) {
	tm, ok := raw.(map[string]any)
	if !ok {
		return pricing.AdditionalTurnaroundRule{}, false
	}
	enabled, ok := tm["enabled"].(bool)
	if !ok {
		return pricing.AdditionalTurnaroundRule{}, false
	}
	if !enabled {
		if len(tm) != len(allowedTurnaroundOff) {
			return pricing.AdditionalTurnaroundRule{}, false
		}
		return pricing.AdditionalTurnaroundRule{Enabled: false}, true
	}
	if len(tm) != len(allowedTurnaroundOn) {
		return pricing.AdditionalTurnaroundRule{}, false
	}
	for k := range tm {
		if _, ok := allowedTurnaroundOn[k]; !ok {
			return pricing.AdditionalTurnaroundRule{}, false
		}
	}
	days, ok := asJSONInt64(tm["workingDaysPerUnit"])
	if !ok || days < 1 || days > pricing.MaxSafeInt {
		return pricing.AdditionalTurnaroundRule{}, false
	}
	return pricing.AdditionalTurnaroundRule{Enabled: true, WorkingDaysPerUnit: &days}, true
}

func parseStructuredPolicyConfigEnvelope(raw any) (map[string]any, bool) {
	cm, ok := raw.(map[string]any)
	if !ok || len(cm) != len(allowedPolicyConfigKeys) {
		return nil, false
	}
	for k := range allowedPolicyConfigKeys {
		rawRule, exists := cm[k]
		if !exists {
			return nil, false
		}
		rm, ok := rawRule.(map[string]any)
		if !ok {
			return nil, false
		}
		mode, _ := rm["mode"].(string)
		if mode == string(PolicyRuleModeInherit) {
			continue
		}
		if mode != string(PolicyRuleModeOverride) {
			return nil, false
		}
		if len(rm) != 2 {
			return nil, false
		}
		val, hasVal := rm["value"]
		if !hasVal {
			return nil, false
		}
		switch k {
		case "termsDocument":
			if _, ok := val.(map[string]any); !ok {
				return nil, false
			}
		case "includedRevisionCount":
			num, ok := val.(json.Number)
			if !ok {
				return nil, false
			}
			if f, err := num.Float64(); err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
				return nil, false
			}
		case "offeredUsageRights":
			if _, ok := val.(string); !ok {
				return nil, false
			}
		case "privatePolicyGuidance":
			if val != nil {
				if _, ok := val.(string); !ok {
					return nil, false
				}
			}
		}
	}
	return cm, true
}

func parseWireRequestFormConfig(raw any) (ServiceRequestFormAuthoringConfig, []map[string]any, bool) {
	fm, ok := raw.(map[string]any)
	if !ok || len(fm) != len(allowedFormConfigKeys) {
		return ServiceRequestFormAuthoringConfig{}, nil, false
	}
	for k := range fm {
		if _, ok := allowedFormConfigKeys[k]; !ok {
			return ServiceRequestFormAuthoringConfig{}, nil, false
		}
	}
	sv, ok := asJSONInt64(fm["schemaVersion"])
	if !ok || sv != 2 {
		return ServiceRequestFormAuthoringConfig{}, nil, false
	}
	rawFields, ok := fm["fields"].([]any)
	if !ok {
		return ServiceRequestFormAuthoringConfig{}, nil, false
	}

	var renderedBytes int64 = 128 // envelope overhead for schemaVersion, serviceId, serviceRevision, and fields wrapper
	outFields := make([]json.RawMessage, 0, len(rawFields))
	parsedMaps := make([]map[string]any, 0, len(rawFields))
	for _, rf := range rawFields {
		fieldMap, ok := rf.(map[string]any)
		if !ok {
			return ServiceRequestFormAuthoringConfig{}, nil, false
		}
		if !isWireValidRequestFormField(fieldMap) {
			return ServiceRequestFormAuthoringConfig{}, nil, false
		}
		b, err := json.Marshal(fieldMap)
		if err != nil {
			return ServiceRequestFormAuthoringConfig{}, nil, false
		}
		fieldRendered, ok := estimatedRenderedFieldBytes(fieldMap, int64(len(b)))
		if !ok {
			return ServiceRequestFormAuthoringConfig{}, nil, false
		}
		renderedBytes += fieldRendered + 1
		if renderedBytes > maxRenderedRequestFormBytes {
			return ServiceRequestFormAuthoringConfig{}, nil, false
		}
		outFields = append(outFields, json.RawMessage(b))
		parsedMaps = append(parsedMaps, fieldMap)
	}
	return ServiceRequestFormAuthoringConfig{
		SchemaVersion: 2,
		Fields:        outFields,
	}, parsedMaps, true
}

func isWireValidRequestFormField(f map[string]any) bool {
	if _, ok := parseWireUUID(f["fieldId"]); !ok {
		return false
	}
	label, ok := f["label"].(string)
	if !ok || !hasNonWhitespace(label) || utf8.RuneCountInString(label) > maxFormLabelCodePoints {
		return false
	}
	if rawDesc, exists := f["description"]; exists {
		desc, ok := rawDesc.(string)
		if !ok || !hasNonWhitespace(desc) || utf8.RuneCountInString(desc) > maxFormDescCodePoints {
			return false
		}
	}
	if _, ok := f["required"].(bool); !ok {
		return false
	}

	answerType, _ := f["answerType"].(string)
	switch answerType {
	case "text":
		return isWireValidTextField(f)
	case "choice":
		return isWireValidChoiceField(f)
	case "number":
		return isWireValidNumberField(f)
	case "date":
		return isWireValidDateField(f)
	case "files":
		return isWireValidFilesField(f)
	default:
		return false
	}
}

func checkOnlyKeys(m map[string]any, allowed map[string]struct{}) bool {
	for k := range m {
		if _, ok := allowed[k]; !ok {
			return false
		}
	}
	return true
}

func isValidOptionalHint(m map[string]any, key string) bool {
	v, exists := m[key]
	if !exists {
		return true
	}
	s, ok := v.(string)
	return ok && hasNonWhitespace(s) && utf8.RuneCountInString(s) <= maxFormHintCodePoints
}

func isWireValidTextField(f map[string]any) bool {
	if !checkOnlyKeys(f, keySet("fieldId", "answerType", "label", "description", "required", "presentation", "constraints")) {
		return false
	}
	pres, ok := f["presentation"].(map[string]any)
	if !ok || !checkOnlyKeys(pres, keySet("textStyle", "placeholder")) {
		return false
	}
	style, ok := pres["textStyle"].(string)
	if !ok || (style != "short_text" && style != "long_text") {
		return false
	}
	if !isValidOptionalHint(pres, "placeholder") {
		return false
	}
	if rawC, exists := f["constraints"]; exists {
		c, ok := rawC.(map[string]any)
		if !ok || !checkOnlyKeys(c, keySet("minLength", "maxLength")) {
			return false
		}
		for _, k := range []string{"minLength", "maxLength"} {
			if val, ok := c[k]; ok {
				n, valid := asJSONInt64(val)
				if !valid || n < 1 || n > maxTextConstraintLen {
					return false
				}
			}
		}
	}
	return true
}

func isWireValidChoiceField(f map[string]any) bool {
	selMode, _ := f["selectionMode"].(string)
	switch selMode {
	case "single":
		if !checkOnlyKeys(f, keySet("fieldId", "answerType", "selectionMode", "label", "description", "required", "options", "presentation")) {
			return false
		}
		if rawP, exists := f["presentation"]; exists {
			p, ok := rawP.(map[string]any)
			if !ok || !checkOnlyKeys(p, keySet("placeholder", "helpText")) {
				return false
			}
			if !isValidOptionalHint(p, "placeholder") || !isValidOptionalHint(p, "helpText") {
				return false
			}
		}
	case "multiple":
		if !checkOnlyKeys(f, keySet("fieldId", "answerType", "selectionMode", "label", "description", "required", "options", "presentation", "constraints")) {
			return false
		}
		if rawP, exists := f["presentation"]; exists {
			p, ok := rawP.(map[string]any)
			if !ok || !checkOnlyKeys(p, keySet("helpText")) || !isValidOptionalHint(p, "helpText") {
				return false
			}
		}
		if rawC, exists := f["constraints"]; exists {
			c, ok := rawC.(map[string]any)
			if !ok || !checkOnlyKeys(c, keySet("minSelections", "maxSelections")) {
				return false
			}
			for _, k := range []string{"minSelections", "maxSelections"} {
				if val, ok := c[k]; ok {
					n, valid := asJSONInt64(val)
					if !valid || n < 1 || n > maxChoiceConstraintSel {
						return false
					}
				}
			}
		}
	default:
		return false
	}

	rawOpts, ok := f["options"].([]any)
	if !ok || len(rawOpts) == 0 {
		return false
	}
	// Note: extra keys on choice options (e.g. copied price/workingDaysPerUnit) are intentionally
	// deferred to domain validation so they return 422 invalid_linked_form_choice with exact pointers.
	for _, rawOpt := range rawOpts {
		opt, ok := rawOpt.(map[string]any)
		if !ok {
			return false
		}
		if _, ok := parseWireUUID(opt["optionId"]); !ok {
			return false
		}
		label, ok := opt["label"].(string)
		if !ok || !hasNonWhitespace(label) || utf8.RuneCountInString(label) > maxFormLabelCodePoints {
			return false
		}
		if rawDesc, exists := opt["description"]; exists {
			desc, ok := rawDesc.(string)
			if !ok || !hasNonWhitespace(desc) || utf8.RuneCountInString(desc) > maxFormDescCodePoints {
				return false
			}
		}
		if rawLinked, exists := opt["linkedAddOnId"]; exists {
			if _, ok := parseWireUUID(rawLinked); !ok {
				return false
			}
		}
	}
	return true
}

func isWireValidNumberField(f map[string]any) bool {
	if !checkOnlyKeys(f, keySet("fieldId", "answerType", "label", "description", "required", "presentation", "constraints")) {
		return false
	}
	if rawP, exists := f["presentation"]; exists {
		p, ok := rawP.(map[string]any)
		if !ok || !checkOnlyKeys(p, keySet("placeholder", "unitLabel")) {
			return false
		}
		if !isValidOptionalHint(p, "placeholder") || !isValidOptionalHint(p, "unitLabel") {
			return false
		}
	}
	if rawC, exists := f["constraints"]; exists {
		c, ok := rawC.(map[string]any)
		if !ok || !checkOnlyKeys(c, keySet("min", "max", "integerOnly")) {
			return false
		}
		for _, k := range []string{"min", "max"} {
			if val, ok := c[k]; ok {
				num, ok := val.(json.Number)
				if !ok {
					return false
				}
				if !isJSONBSafeNumberLiteral(num.String()) {
					return false
				}
			}
		}
		if val, ok := c["integerOnly"]; ok {
			if _, ok := val.(bool); !ok {
				return false
			}
		}
	}
	return true
}

func isWireValidDateField(f map[string]any) bool {
	if !checkOnlyKeys(f, keySet("fieldId", "answerType", "label", "description", "required", "presentation", "constraints")) {
		return false
	}
	if rawP, exists := f["presentation"]; exists {
		p, ok := rawP.(map[string]any)
		if !ok || !checkOnlyKeys(p, keySet("placeholder")) || !isValidOptionalHint(p, "placeholder") {
			return false
		}
	}
	if rawC, exists := f["constraints"]; exists {
		c, ok := rawC.(map[string]any)
		if !ok || !checkOnlyKeys(c, keySet("minDate", "maxDate")) {
			return false
		}
		for _, k := range []string{"minDate", "maxDate"} {
			if val, ok := c[k]; ok {
				s, ok := val.(string)
				if !ok || !isValidCalendarDate(s) {
					return false
				}
			}
		}
	}
	return true
}

func isWireValidFilesField(f map[string]any) bool {
	if !checkOnlyKeys(f, keySet("fieldId", "answerType", "label", "description", "required", "presentation", "constraints")) {
		return false
	}
	if rawP, exists := f["presentation"]; exists {
		p, ok := rawP.(map[string]any)
		if !ok || !checkOnlyKeys(p, keySet("helpText")) || !isValidOptionalHint(p, "helpText") {
			return false
		}
	}
	c, ok := f["constraints"].(map[string]any)
	if !ok || !checkOnlyKeys(c, keySet("maxFiles", "allowedContentTypes", "maxSizeBytes")) {
		return false
	}
	maxFiles, ok := asJSONInt64(c["maxFiles"])
	if !ok || maxFiles < 1 || maxFiles > maxFilesPerField {
		return false
	}
	maxSize, ok := asJSONInt64(c["maxSizeBytes"])
	if !ok || maxSize < 1 || maxSize > maxFileSizeBytes {
		return false
	}
	rawTypes, ok := c["allowedContentTypes"].([]any)
	if !ok || len(rawTypes) < 1 || len(rawTypes) > len(allowedAttachmentMIMEs) {
		return false
	}
	seenMIME := make(map[string]struct{}, len(rawTypes))
	for _, rt := range rawTypes {
		s, ok := rt.(string)
		if !ok {
			return false
		}
		if _, allowed := allowedAttachmentMIMEs[s]; !allowed {
			return false
		}
		if _, dup := seenMIME[s]; dup {
			return false
		}
		seenMIME[s] = struct{}{}
	}
	return true
}

func isValidCalendarDate(s string) bool {
	if !calendarDatePattern.MatchString(s) || strings.HasPrefix(s, "0000") {
		return false
	}
	_, err := time.Parse(time.DateOnly, s)
	return err == nil
}

// isJSONBSafeNumberLiteral reports whether s is a valid JSON number literal whose
// integer precision and fractional scale fit within PostgreSQL JSONB's numeric
// representation (at most 131,072 digits before the decimal point and 16,383
// fractional scale digits including raw trailing fractional zeros).
func isJSONBSafeNumberLiteral(s string) bool {
	_, ok := renderedJSONBNumberBytes(s)
	return ok
}

// renderedJSONBNumberBytes validates that s fits within PostgreSQL JSONB's numeric
// limits and returns the byte length PostgreSQL produces when rendering the stored
// JSONB number back to decimal JSON text (without scientific notation).
func renderedJSONBNumberBytes(s string) (int64, bool) {
	if !brief.ValidNumberBounds(s, "", true, false, false) {
		return 0, false
	}
	neg := strings.HasPrefix(s, "-")
	raw := strings.TrimPrefix(s, "-")
	mantissa, expStr, hasExp := strings.Cut(raw, "e")
	if !hasExp {
		mantissa, expStr, hasExp = strings.Cut(raw, "E")
	}
	intPart, fracPart, _ := strings.Cut(mantissa, ".")

	var exp int64
	if hasExp {
		parsed, err := strconv.ParseInt(expStr, 10, 64)
		if err != nil {
			return 0, false
		}
		exp = parsed
	}

	fracLen := int64(len(fracPart))
	if exp < -maxJSONBFracDigits || exp > maxJSONBIntDigits+fracLen {
		return 0, false
	}
	dscale := fracLen - exp
	if dscale > maxJSONBFracDigits {
		return 0, false
	}

	var intDigits int64
	allDigits := strings.TrimLeft(intPart+fracPart, "0")
	if allDigits == "" {
		if exp > maxJSONBIntDigits {
			return 0, false
		}
		intDigits = 1
	} else {
		intDigits = int64(len(allDigits)) - fracLen + exp
		if intDigits > maxJSONBIntDigits {
			return 0, false
		}
		if intDigits < 1 {
			intDigits = 1
		}
	}

	rendered := intDigits
	if neg && allDigits != "" {
		rendered++
	}
	if dscale > 0 {
		rendered += 1 + dscale // '.' + fractional digits
	}
	return rendered, true
}

func estimatedRenderedFieldBytes(f map[string]any, marshaledLen int64) (int64, bool) {
	total := marshaledLen
	if f["answerType"] != "number" {
		return total, true
	}
	c, ok := f["constraints"].(map[string]any)
	if !ok {
		return total, true
	}
	for _, k := range []string{"min", "max"} {
		val, exists := c[k]
		if !exists {
			continue
		}
		num, ok := val.(json.Number)
		if !ok {
			return 0, false
		}
		s := num.String()
		rendered, ok := renderedJSONBNumberBytes(s)
		if !ok {
			return 0, false
		}
		if rendered > int64(len(s)) {
			total += rendered - int64(len(s))
		}
	}
	return total, true
}

// ValidateServiceDomain validates catalog currency, policy configuration (including Lexical terms),
// Request Form identifier uniqueness and bounds, and bidirectional linked-choice parity.
func ValidateServiceDomain(candidate *ServiceWriteCandidate, workspaceCurrency string) *ProblemError {
	if pErr := validateCatalogCurrency(candidate.BasePrice, candidate.AddOnGroups, workspaceCurrency); pErr != nil {
		return pErr
	}
	policyCfg, pErr := validatePolicyConfiguration(candidate.RawPolicyConfiguration, "/policyConfiguration")
	if pErr != nil {
		return pErr
	}
	candidate.PolicyConfiguration = policyCfg
	if pErr := validateLinkedChoiceParity(candidate.AddOnGroups, candidate.RawRequestFormFields); pErr != nil {
		return pErr
	}
	return nil
}

func validateCatalogCurrency(basePrice pricing.Money, groups []pricing.AddOnGroup, workspaceCurrency string) *ProblemError {
	if basePrice.Currency != workspaceCurrency {
		return newPointerProblem(http.StatusUnprocessableEntity, CodeCurrencyMismatch, "/basePrice/currency", "basePrice currency must match Workspace currency")
	}
	for gi, group := range groups {
		for oi, opt := range group.Options {
			if opt.UnitRule.Kind == pricing.UnitRuleKindFixed && (opt.UnitRule.UnitAmount == nil || opt.UnitRule.UnitAmount.Currency != workspaceCurrency) {
				return newPointerProblem(
					http.StatusUnprocessableEntity,
					CodeCurrencyMismatch,
					fmt.Sprintf("/addOnGroups/%d/options/%d/unitRule/unitAmount/currency", gi, oi),
					"fixed Add-on currency must match Workspace currency",
				)
			}
		}
	}
	return nil
}

func validatePolicyConfiguration(raw map[string]any, basePtr string) (ServicePolicyConfiguration, *ProblemError) {
	var out ServicePolicyConfiguration

	// includedRevisionCount
	revRule, pErr := validatePolicyRuleEnvelope(raw["includedRevisionCount"], basePtr+"/includedRevisionCount")
	if pErr != nil {
		return ServicePolicyConfiguration{}, pErr
	}
	if revRule.mode == PolicyRuleModeInherit {
		out.IncludedRevisionCount = IncludedRevisionCountRule{Mode: PolicyRuleModeInherit}
	} else {
		rev, ok := asJSONInt64(revRule.value)
		if !ok || rev < 0 || rev > maxIncludedRevisions {
			return ServicePolicyConfiguration{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, basePtr+"/includedRevisionCount/value", "includedRevisionCount must be between 0 and 999")
		}
		v := int(rev)
		out.IncludedRevisionCount = IncludedRevisionCountRule{Mode: PolicyRuleModeOverride, Value: &v}
	}

	// offeredUsageRights
	rightsRule, pErr := validatePolicyRuleEnvelope(raw["offeredUsageRights"], basePtr+"/offeredUsageRights")
	if pErr != nil {
		return ServicePolicyConfiguration{}, pErr
	}
	if rightsRule.mode == PolicyRuleModeInherit {
		out.OfferedUsageRights = OfferedUsageRightsRule{Mode: PolicyRuleModeInherit}
	} else {
		s, ok := rightsRule.value.(string)
		if !ok || !hasNonWhitespace(s) || utf8.RuneCountInString(s) > maxUsageRightsCodePoints {
			return ServicePolicyConfiguration{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, basePtr+"/offeredUsageRights/value", "offeredUsageRights must be non-blank and at most 500 Unicode code points")
		}
		out.OfferedUsageRights = OfferedUsageRightsRule{Mode: PolicyRuleModeOverride, Value: &s}
	}

	// termsDocument
	termsRule, pErr := validatePolicyRuleEnvelope(raw["termsDocument"], basePtr+"/termsDocument")
	if pErr != nil {
		return ServicePolicyConfiguration{}, pErr
	}
	if termsRule.mode == PolicyRuleModeInherit {
		out.TermsDocument = TermsDocumentRule{Mode: PolicyRuleModeInherit}
	} else {
		b, err := json.Marshal(termsRule.value)
		if err != nil {
			return ServicePolicyConfiguration{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidTermsDocument, basePtr+"/termsDocument/value/root", "invalid termsDocument")
		}
		if pErr := ValidateLexicalDocument(json.RawMessage(b), basePtr+"/termsDocument/value"); pErr != nil {
			return ServicePolicyConfiguration{}, pErr
		}
		out.TermsDocument = TermsDocumentRule{Mode: PolicyRuleModeOverride, Value: json.RawMessage(b)}
	}

	// privatePolicyGuidance
	guidRule, pErr := validatePolicyRuleEnvelope(raw["privatePolicyGuidance"], basePtr+"/privatePolicyGuidance")
	if pErr != nil {
		return ServicePolicyConfiguration{}, pErr
	}
	if guidRule.mode == PolicyRuleModeInherit {
		out.PrivatePolicyGuidance = PrivatePolicyGuidanceRule{Mode: PolicyRuleModeInherit}
	} else {
		if guidRule.value == nil {
			out.PrivatePolicyGuidance = PrivatePolicyGuidanceRule{Mode: PolicyRuleModeOverride, Value: nil}
		} else {
			s, ok := guidRule.value.(string)
			if !ok || !hasNonWhitespace(s) || utf8.RuneCountInString(s) > maxGuidanceCodePoints {
				return ServicePolicyConfiguration{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, basePtr+"/privatePolicyGuidance/value", "privatePolicyGuidance must be non-blank and at most 4000 Unicode code points")
			}
			out.PrivatePolicyGuidance = PrivatePolicyGuidanceRule{Mode: PolicyRuleModeOverride, Value: &s}
		}
	}

	return out, nil
}

type parsedPolicyRule struct {
	mode  PolicyRuleMode
	value any
}

func validatePolicyRuleEnvelope(raw any, ptr string) (parsedPolicyRule, *ProblemError) {
	rm, ok := raw.(map[string]any)
	if !ok {
		return parsedPolicyRule{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, ptr, "policy rule must be an object")
	}
	mode, _ := rm["mode"].(string)
	switch mode {
	case string(PolicyRuleModeInherit):
		for k := range rm {
			if k != "mode" {
				return parsedPolicyRule{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, joinJSONPointer(ptr, k), "inherit rule cannot carry extra properties")
			}
		}
		return parsedPolicyRule{mode: PolicyRuleModeInherit}, nil
	case string(PolicyRuleModeOverride):
		for k := range rm {
			if k != "mode" && k != "value" {
				return parsedPolicyRule{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, joinJSONPointer(ptr, k), "override rule cannot carry extra properties")
			}
		}
		val, exists := rm["value"]
		if !exists {
			return parsedPolicyRule{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, ptr, "override rule requires value")
		}
		return parsedPolicyRule{mode: PolicyRuleModeOverride, value: val}, nil
	default:
		return parsedPolicyRule{}, newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidPolicyConfiguration, ptr, "policy rule mode must be inherit or override")
	}
}

func validateRequestFormIdentifiersAndBounds(fields []map[string]any) *ProblemError {
	seenFields := make(map[uuid.UUID]struct{}, len(fields))
	requiredFileCount := 0
	for fi, f := range fields {
		fieldPtr := fmt.Sprintf("/requestFormConfig/fields/%d", fi)
		fieldID, _ := parseWireUUID(f["fieldId"])
		if _, dup := seenFields[fieldID]; dup {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, fieldPtr+"/fieldId", "duplicate Request Form fieldId")
		}
		seenFields[fieldID] = struct{}{}

		answerType, _ := f["answerType"].(string)
		if answerType == "choice" {
			opts, _ := f["options"].([]any)
			seenOpts := make(map[uuid.UUID]struct{}, len(opts))
			for oi, rawOpt := range opts {
				opt, _ := rawOpt.(map[string]any)
				optID, _ := parseWireUUID(opt["optionId"])
				if _, dup := seenOpts[optID]; dup {
					return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, fmt.Sprintf("%s/options/%d/optionId", fieldPtr, oi), "duplicate Request Form optionId")
				}
				seenOpts[optID] = struct{}{}
			}
		}
		if hasInvalidFieldBounds(f) {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, fieldPtr+"/constraints", "invalid Request Form field constraints")
		}
		if req, _ := f["required"].(bool); answerType == "files" && req {
			requiredFileCount++
			if requiredFileCount > maxRequiredFileFields {
				return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, fieldPtr+"/required", "at most 5 required file fields are permitted")
			}
		}
	}
	return nil
}

func hasInvalidFieldBounds(f map[string]any) bool {
	c, ok := f["constraints"].(map[string]any)
	if !ok {
		return false
	}
	answerType, _ := f["answerType"].(string)
	switch answerType {
	case "text":
		minLen, hasMin := asJSONInt64(c["minLength"])
		maxLen, hasMax := asJSONInt64(c["maxLength"])
		return hasMin && hasMax && minLen > maxLen
	case "choice":
		if f["selectionMode"] != "multiple" {
			return false
		}
		opts, _ := f["options"].([]any)
		optCount := int64(len(opts))
		minSel, hasMin := asJSONInt64(c["minSelections"])
		maxSel, hasMax := asJSONInt64(c["maxSelections"])
		return (hasMin && hasMax && minSel > maxSel) || (hasMax && maxSel > optCount) || (hasMin && minSel > optCount)
	case "number":
		rawMin, hasMin := c["min"]
		rawMax, hasMax := c["max"]
		var minStr, maxStr string
		if hasMin {
			num, ok := rawMin.(json.Number)
			if !ok || !isJSONBSafeNumberLiteral(num.String()) {
				return true
			}
			minStr = num.String()
		}
		if hasMax {
			num, ok := rawMax.(json.Number)
			if !ok || !isJSONBSafeNumberLiteral(num.String()) {
				return true
			}
			maxStr = num.String()
		}
		intOnly, _ := c["integerOnly"].(bool)
		return !brief.ValidNumberBounds(minStr, maxStr, hasMin, hasMax, intOnly)
	case "date":
		minDate, hasMin := c["minDate"].(string)
		maxDate, hasMax := c["maxDate"].(string)
		if hasMin && !isValidCalendarDate(minDate) {
			return true
		}
		if hasMax && !isValidCalendarDate(maxDate) {
			return true
		}
		return hasMin && hasMax && minDate > maxDate
	default:
		return false
	}
}

type choiceLinkKey struct {
	fieldID  uuid.UUID
	optionID uuid.UUID
}

type pricingLinkMeta struct {
	addOnID uuid.UUID
	ptr     string
}

func validateLinkedChoiceParity(groups []pricing.AddOnGroup, fields []map[string]any) *ProblemError {
	if pErr := validateRequestFormIdentifiersAndBounds(fields); pErr != nil {
		return pErr
	}

	seenGroups := make(map[uuid.UUID]struct{}, len(groups))
	byAddOnID := make(map[uuid.UUID]pricing.AddOnOption)
	pricingLinks := make(map[choiceLinkKey]pricingLinkMeta)
	pricingLinkOrder := make([]choiceLinkKey, 0)

	for gi, g := range groups {
		if _, dup := seenGroups[g.GroupID]; dup {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, fmt.Sprintf("/addOnGroups/%d/groupId", gi), "duplicate Add-on groupId")
		}
		seenGroups[g.GroupID] = struct{}{}
		for oi, opt := range g.Options {
			optPtr := fmt.Sprintf("/addOnGroups/%d/options/%d", gi, oi)
			if _, dup := byAddOnID[opt.AddOnID]; dup {
				return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, optPtr+"/addOnId", "duplicate Add-on addOnId")
			}
			byAddOnID[opt.AddOnID] = opt
			if opt.LinkedFormChoice != nil {
				if opt.Visibility != pricing.VisibilityClientSelectable {
					return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, optPtr+"/linkedFormChoice", "quote_only Add-on cannot define linkedFormChoice")
				}
				key := choiceLinkKey{fieldID: opt.LinkedFormChoice.FieldID, optionID: opt.LinkedFormChoice.OptionID}
				if _, dup := pricingLinks[key]; dup {
					return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, optPtr+"/linkedFormChoice", "duplicate linkedFormChoice across Add-ons")
				}
				pricingLinks[key] = pricingLinkMeta{addOnID: opt.AddOnID, ptr: optPtr + "/linkedFormChoice"}
				pricingLinkOrder = append(pricingLinkOrder, key)
			}
		}
	}

	seenLinkedAddOns := make(map[uuid.UUID]struct{})
	formLinks := make(map[choiceLinkKey]uuid.UUID)

	for fi, f := range fields {
		if f["answerType"] != "choice" {
			continue
		}
		fieldID, _ := parseWireUUID(f["fieldId"])
		opts, _ := f["options"].([]any)
		for oi, rawOpt := range opts {
			opt, _ := rawOpt.(map[string]any)
			optPtr := fmt.Sprintf("/requestFormConfig/fields/%d/options/%d", fi, oi)
			for k := range opt {
				if _, ok := allowedChoiceOptionKeys[k]; !ok {
					return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, joinJSONPointer(optPtr, k), "Request Form choice options cannot store copied pricing or extra fields")
				}
			}
			rawLinked, hasLink := opt["linkedAddOnId"]
			if !hasLink {
				continue
			}
			linkPtr := optPtr + "/linkedAddOnId"
			addOnID, _ := parseWireUUID(rawLinked)
			if _, dup := seenLinkedAddOns[addOnID]; dup {
				return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, linkPtr, "duplicate linkedAddOnId across Request Form choices")
			}
			seenLinkedAddOns[addOnID] = struct{}{}

			target, exists := byAddOnID[addOnID]
			if !exists || target.Visibility != pricing.VisibilityClientSelectable {
				return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, linkPtr, "linkedAddOnId must reference an existing client_selectable Add-on")
			}
			optID, _ := parseWireUUID(opt["optionId"])
			if target.LinkedFormChoice == nil || target.LinkedFormChoice.FieldID != fieldID || target.LinkedFormChoice.OptionID != optID {
				return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, linkPtr, "linkedAddOnId must match linkedFormChoice on target Add-on")
			}
			formLinks[choiceLinkKey{fieldID: fieldID, optionID: optID}] = addOnID
		}
	}

	for _, key := range pricingLinkOrder {
		meta := pricingLinks[key]
		if formLinks[key] != meta.addOnID {
			return newPointerProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, meta.ptr, "orphan linkedFormChoice on Add-on option")
		}
	}
	return nil
}

// HasAnyServiceOverride reports whether any of the four ServicePolicyConfiguration fields is overridden.
func HasAnyServiceOverride(cfg ServicePolicyConfiguration) bool {
	return cfg.IncludedRevisionCount.Mode == PolicyRuleModeOverride ||
		cfg.OfferedUsageRights.Mode == PolicyRuleModeOverride ||
		cfg.TermsDocument.Mode == PolicyRuleModeOverride ||
		cfg.PrivatePolicyGuidance.Mode == PolicyRuleModeOverride
}

// EqualJSONValues reports deep structural JSON equality independent of whitespace or object key order.
func EqualJSONValues(a, b json.RawMessage) bool {
	va, errA := decodeRawJSONValue(a)
	vb, errB := decodeRawJSONValue(b)
	if errA != nil || errB != nil {
		return bytes.Equal(bytes.TrimSpace(a), bytes.TrimSpace(b))
	}
	return reflect.DeepEqual(va, vb)
}

// EqualPolicyConfigurations reports semantic equality of two ServicePolicyConfigurations.
func EqualPolicyConfigurations(a, b ServicePolicyConfiguration) bool {
	if a.IncludedRevisionCount.Mode != b.IncludedRevisionCount.Mode {
		return false
	}
	if a.IncludedRevisionCount.Mode == PolicyRuleModeOverride {
		if (a.IncludedRevisionCount.Value == nil) != (b.IncludedRevisionCount.Value == nil) {
			return false
		}
		if a.IncludedRevisionCount.Value != nil && *a.IncludedRevisionCount.Value != *b.IncludedRevisionCount.Value {
			return false
		}
	}
	if a.OfferedUsageRights.Mode != b.OfferedUsageRights.Mode {
		return false
	}
	if a.OfferedUsageRights.Mode == PolicyRuleModeOverride {
		if (a.OfferedUsageRights.Value == nil) != (b.OfferedUsageRights.Value == nil) {
			return false
		}
		if a.OfferedUsageRights.Value != nil && *a.OfferedUsageRights.Value != *b.OfferedUsageRights.Value {
			return false
		}
	}
	if a.TermsDocument.Mode != b.TermsDocument.Mode {
		return false
	}
	if a.TermsDocument.Mode == PolicyRuleModeOverride && !EqualJSONValues(a.TermsDocument.Value, b.TermsDocument.Value) {
		return false
	}
	if a.PrivatePolicyGuidance.Mode != b.PrivatePolicyGuidance.Mode {
		return false
	}
	if a.PrivatePolicyGuidance.Mode == PolicyRuleModeOverride {
		if (a.PrivatePolicyGuidance.Value == nil) != (b.PrivatePolicyGuidance.Value == nil) {
			return false
		}
		if a.PrivatePolicyGuidance.Value != nil && *a.PrivatePolicyGuidance.Value != *b.PrivatePolicyGuidance.Value {
			return false
		}
	}
	return true
}

// ResolveEffectivePolicy computes AuthorizedEffectivePolicy and resolved Lexical terms for one
// immutable Service revision snapshot from WorkspaceDefaultPolicy plus ServicePolicyConfiguration.
func ResolveEffectivePolicy(
	wsPolicy WorkspaceDefaultPolicy,
	serviceID uuid.UUID,
	serviceRevision int64,
	serviceOverrideRevision int64,
	serviceName string,
	basePrice pricing.Money,
	baseTurnaroundDays int64,
	cfg ServicePolicyConfiguration,
) (AuthorizedEffectivePolicy, *ProblemError) {
	var includedRev int
	var revSource PolicyFieldSource
	if cfg.IncludedRevisionCount.Mode == PolicyRuleModeOverride && cfg.IncludedRevisionCount.Value != nil {
		includedRev = *cfg.IncludedRevisionCount.Value
		revSource = PolicyFieldSourceServiceOverride
	} else {
		includedRev = wsPolicy.IncludedRevisionCount
		revSource = PolicyFieldSourceWorkspaceDefault
	}

	var usageRights string
	var rightsSource PolicyFieldSource
	if cfg.OfferedUsageRights.Mode == PolicyRuleModeOverride && cfg.OfferedUsageRights.Value != nil {
		usageRights = *cfg.OfferedUsageRights.Value
		rightsSource = PolicyFieldSourceServiceOverride
	} else {
		usageRights = wsPolicy.OfferedUsageRights
		rightsSource = PolicyFieldSourceWorkspaceDefault
	}

	var termsDoc json.RawMessage
	var termsSource PolicyFieldSource
	if cfg.TermsDocument.Mode == PolicyRuleModeOverride {
		termsDoc = append(json.RawMessage(nil), cfg.TermsDocument.Value...)
		termsSource = PolicyFieldSourceServiceOverride
	} else {
		termsDoc = append(json.RawMessage(nil), wsPolicy.TermsDocument...)
		termsSource = PolicyFieldSourceWorkspaceDefault
	}

	var guidance *string
	var guidanceSource PolicyFieldSource
	if cfg.PrivatePolicyGuidance.Mode == PolicyRuleModeOverride {
		if cfg.PrivatePolicyGuidance.Value != nil {
			v := *cfg.PrivatePolicyGuidance.Value
			guidance = &v
		}
		guidanceSource = PolicyFieldSourceServiceOverride
	} else {
		if wsPolicy.PrivatePolicyGuidance != nil {
			v := *wsPolicy.PrivatePolicyGuidance
			guidance = &v
		}
		guidanceSource = PolicyFieldSourceWorkspaceDefault
	}

	effectiveRef := pricing.ServicePolicySourceRef{
		Kind:     pricing.SourceKindServicePolicy,
		ID:       serviceID,
		Revision: serviceRevision,
	}
	wsDefaultRef := pricing.ServicePolicySourceRef{
		Kind:     pricing.SourceKindServicePolicy,
		ID:       wsPolicy.PolicyID,
		Revision: wsPolicy.PolicyRevision,
	}

	ptr := "/termsDocument"
	if termsSource == PolicyFieldSourceServiceOverride {
		ptr = "/policyConfiguration/termsDocument/value"
	}

	resolvedTerms, pErr := ResolveLexicalDocument(termsDoc, serviceRevision, DynamicFieldSource{
		ServiceName:                        serviceName,
		BasePrice:                          basePrice,
		BaseEstimatedTurnaroundWorkingDays: baseTurnaroundDays,
		IncludedRevisionCount:              includedRev,
		PublicDesignerName:                 wsPolicy.PublicDesignerName,
	}, effectiveRef, ptr)
	if pErr != nil {
		return AuthorizedEffectivePolicy{}, pErr
	}

	var overrideRevPtr *int64
	if HasAnyServiceOverride(cfg) {
		v := serviceOverrideRevision
		overrideRevPtr = &v
	}

	return AuthorizedEffectivePolicy{
		EffectivePolicyRef:            effectiveRef,
		WorkspaceDefaultPolicyRef:     wsDefaultRef,
		ServiceOverridePolicyRevision: overrideRevPtr,
		FieldSources: EffectivePolicyFieldProvenance{
			IncludedRevisionCount: revSource,
			OfferedUsageRights:    rightsSource,
			TermsDocument:         termsSource,
			PrivatePolicyGuidance: guidanceSource,
		},
		IncludedRevisionCount: includedRev,
		OfferedUsageRights:    usageRights,
		TermsDocument:         termsDoc,
		ResolvedTerms:         resolvedTerms,
		PrivatePolicyGuidance: guidance,
	}, nil
}

// BuildAuthorizedPricingBasis constructs the canonical AuthorizedServicePricingBasis for one Service revision.
func BuildAuthorizedPricingBasis(
	serviceID uuid.UUID,
	serviceRevision int64,
	basePrice pricing.Money,
	baseTurnaroundDays int64,
	addOnGroups []pricing.AddOnGroup,
	effectiveRef pricing.ServicePolicySourceRef,
	serviceAgentGuidance *string,
) pricing.ServiceBasis {
	groups := addOnGroups
	if groups == nil {
		groups = []pricing.AddOnGroup{}
	}
	ref := effectiveRef
	basis := pricing.ServiceBasis{
		ServiceID:                          serviceID,
		ServiceRevision:                    serviceRevision,
		BasePrice:                          basePrice,
		BaseEstimatedTurnaroundWorkingDays: baseTurnaroundDays,
		AddOnGroups:                        groups,
		EffectivePolicyRef:                 &ref,
	}
	if serviceAgentGuidance != nil {
		basis.AgentGuidance = *serviceAgentGuidance
	}
	return basis
}

// CrossVerifyWithPricingAndBrief verifies the constructed pricing basis and Request Form
// against the authoritative #129 pricing projection and #140 brief.Validator.
func CrossVerifyWithPricingAndBrief(
	briefValidator *brief.Validator,
	basis pricing.ServiceBasis,
	requestForm PublicRequestFormConfiguration,
) error {
	if briefValidator == nil {
		return fmt.Errorf("request form validator is not initialized")
	}
	if _, err := pricing.ProjectPublicBasis(basis); err != nil {
		return newProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, "Service pricing basis failed authoritative validation: "+err.Error())
	}
	rawForm, err := json.Marshal(requestForm)
	if err != nil {
		return newProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, "Failed to serialize Request Form for validation.")
	}
	if _, err := briefValidator.Revision(rawForm, basis); err != nil {
		return newProblem(http.StatusUnprocessableEntity, CodeInvalidLinkedFormChoice, "Request Form configuration failed authoritative compatibility validation.")
	}
	return nil
}

// ComputePublicIntakeStatus derives the canonical PublicIntakeStatus branch from live Intake flags.
func ComputePublicIntakeStatus(workspaceIntakeOpen, serviceIntakeOpen bool) PublicIntakeStatus {
	status := PublicIntakeStatus{
		WorkspaceIntakeOpen: workspaceIntakeOpen,
		ServiceIntakeOpen:   serviceIntakeOpen,
		SubmissionAvailable: workspaceIntakeOpen && serviceIntakeOpen,
	}
	var reason string
	switch {
	case !workspaceIntakeOpen && !serviceIntakeOpen:
		reason = IntakeUnavailableReasonBothClosed
	case !workspaceIntakeOpen:
		reason = IntakeUnavailableReasonWorkspaceClosed
	case !serviceIntakeOpen:
		reason = IntakeUnavailableReasonServiceClosed
	default:
		return status
	}
	status.UnavailableReason = &reason
	return status
}

// BuildPublicServiceDesignerSummary constructs the public Designer Profile summary for PublicServiceDetail.
// When profilePublished is false, profilePath and avatar are always omitted as JSON null.
func BuildPublicServiceDesignerSummary(
	profilePublished bool,
	publicDisplayName string,
	canonicalDesignerSlug string,
	avatar *PublicMediaAsset,
) PublicServiceDesignerSummary {
	summary := PublicServiceDesignerSummary{
		ProfilePublished:  profilePublished,
		PublicDisplayName: publicDisplayName,
		DesignerSlug:      canonicalDesignerSlug,
	}
	if profilePublished {
		profilePath := "/designers/" + canonicalDesignerSlug
		summary.ProfilePath = &profilePath
		summary.Avatar = avatar
	}
	return summary
}

func isValidSlug(raw string) bool {
	return len(raw) > 0 && len(raw) <= maxSlugLen && slugPattern.MatchString(raw)
}

func isValidPublicHTTPSURL(raw string) bool {
	if raw == "" || utf8.RuneCountInString(raw) > maxPublicHTTPSURLCodePoints || !publicHTTPSURLPattern.MatchString(raw) {
		return false
	}
	parsed, err := url.Parse(raw)
	return err == nil && parsed.Scheme == "https" && parsed.Hostname() != "" && parsed.User == nil
}

type publicServiceStorefrontInput struct {
	requestedDesignerSlug string
	canonicalDesignerSlug string
	profilePublished      bool
	profileDisplayName    string
	avatar                *PublicMediaAsset
	samples               []PublicServiceSample
}

// ProjectPublicServiceDetail builds the Client-safe PublicServiceDetail projection from an
// immutable revision snapshot, using pricing.ProjectPublicBasis to omit quote_only options,
// quote_only-only groups, agentGuidance, and effectivePolicyRef, and omitting all private fields.
func ProjectPublicServiceDetail(
	snap AuthorizedServiceRevisionSnapshot,
	publicDesignerName string,
	designerSlug string,
	workspaceIntakeOpen bool,
) (PublicServiceDetail, error) {
	return projectPublicServiceDetailWithStorefront(snap, publicDesignerName, workspaceIntakeOpen, publicServiceStorefrontInput{
		requestedDesignerSlug: designerSlug,
		canonicalDesignerSlug: designerSlug,
		profileDisplayName:    publicDesignerName,
		samples:               []PublicServiceSample{},
	})
}

func projectPublicServiceDetailWithStorefront(
	snap AuthorizedServiceRevisionSnapshot,
	publicDesignerName string,
	workspaceIntakeOpen bool,
	sf publicServiceStorefrontInput,
) (PublicServiceDetail, error) {
	publicBasis, err := pricing.ProjectPublicBasis(snap.PricingBasis)
	if err != nil {
		return PublicServiceDetail{}, err
	}
	fields := snap.RequestForm.Fields
	if fields == nil {
		fields = []json.RawMessage{}
	}
	samples := sf.samples
	if samples == nil {
		samples = []PublicServiceSample{}
	}
	resolution := catalog.DirectServiceSlugResolution(sf.requestedDesignerSlug, sf.canonicalDesignerSlug, snap.Slug)
	return PublicServiceDetail{
		ServiceID:           snap.ServiceID,
		ServiceRevision:     snap.ServiceRevision,
		DesignerSlug:        sf.canonicalDesignerSlug,
		ServiceSlug:         snap.Slug,
		PublicDesignerName:  publicDesignerName,
		Name:                snap.Name,
		Summary:             snap.Summary,
		WorkspaceIntakeOpen: workspaceIntakeOpen,
		ServiceIntakeOpen:   snap.ServiceIntakeOpen,
		PricingBasis:        publicBasis,
		EffectivePolicy: PublicEffectivePolicy{
			IncludedRevisionCount: snap.EffectivePolicy.IncludedRevisionCount,
			OfferedUsageRights:    snap.EffectivePolicy.OfferedUsageRights,
			ResolvedTerms:         ProjectPublicResolvedTerms(snap.EffectivePolicy.ResolvedTerms),
		},
		RequestForm: PublicRequestFormConfiguration{
			SchemaVersion:   snap.RequestForm.SchemaVersion,
			ServiceID:       snap.RequestForm.ServiceID,
			ServiceRevision: snap.RequestForm.ServiceRevision,
			Fields:          fields,
		},
		Samples:         samples,
		SlugResolution:  &resolution,
		IntakeStatus:    ComputePublicIntakeStatus(workspaceIntakeOpen, snap.ServiceIntakeOpen),
		DesignerProfile: BuildPublicServiceDesignerSummary(sf.profilePublished, sf.profileDisplayName, sf.canonicalDesignerSlug, sf.avatar),
	}, nil
}

// ParseStrictPositiveRevision parses a strict base-10 positive safe integer revision path segment.
func ParseStrictPositiveRevision(raw string) (int64, bool) {
	if len(raw) == 0 || raw[0] < '1' || raw[0] > '9' {
		return 0, false
	}
	for i := 1; i < len(raw); i++ {
		if raw[i] < '0' || raw[i] > '9' {
			return 0, false
		}
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v < 1 || v > pricing.MaxSafeInt {
		return 0, false
	}
	return v, true
}
