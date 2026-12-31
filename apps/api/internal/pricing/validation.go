package pricing

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

var jsonNumberPattern = regexp.MustCompile(`^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$`)

type parsedAnswer struct {
	fieldID   uuid.UUID
	kind      string
	choiceIDs []uuid.UUID
}

func validateStandaloneSelectionsWire(selections []BriefAddOnSelection, wireValidated bool) error {
	if selections == nil {
		return invalidRequestErr("/selections", "selections array is required.")
	}
	type exactSel struct {
		addOnID  uuid.UUID
		quantity int64
	}
	seenExact := make(map[exactSel]struct{}, len(selections))
	for i, sel := range selections {
		if sel.AddOnID == uuid.Nil {
			return invalidRequestErr("/selections/"+strconv.Itoa(i)+"/addOnId", "addOnId must be a valid UUID.")
		}
		if !isSafePositiveInt(sel.Quantity) {
			return invalidRequestErr("/selections/"+strconv.Itoa(i)+"/quantity", "quantity must be an integer between 1 and 9007199254740991.")
		}
		key := exactSel{addOnID: sel.AddOnID, quantity: sel.Quantity}
		if wireValidated {
			// Worker wire validation already rejected exact duplicates. Any
			// repeated ID here takes precedence over catalog and quantity rules.
			key.quantity = 0
		}
		if _, dup := seenExact[key]; dup {
			return duplicateQuoteInput("/selections/"+strconv.Itoa(i), "Duplicate selection entry.", wireValidated)
		}
		seenExact[key] = struct{}{}
	}
	return nil
}

func validateAndParseAnswers(answers []BriefAnswerInput, wireValidated bool) ([]parsedAnswer, error) {
	if answers == nil {
		return nil, invalidRequestErr("/answers", "answers array is required.")
	}
	parsed := make([]parsedAnswer, 0, len(answers))
	seenExact := make(map[string]struct{}, len(answers))

	for i, ans := range answers {
		ptr := "/answers/" + strconv.Itoa(i)
		if ans.FieldID == uuid.Nil {
			return nil, invalidRequestErr(ptr+"/fieldId", "fieldId must be a valid UUID.")
		}
		canonicalVal, choiceIDs, err := validateAnswerValue(ans.Type, ans.Value, ptr, wireValidated)
		if err != nil {
			return nil, err
		}
		exactKey := ans.FieldID.String() + "|" + ans.Type + "|" + canonicalVal
		if _, dup := seenExact[exactKey]; dup {
			return nil, duplicateQuoteInput(ptr, "Duplicate answer entry.", wireValidated)
		}
		seenExact[exactKey] = struct{}{}
		parsed = append(parsed, parsedAnswer{
			fieldID:   ans.FieldID,
			kind:      ans.Type,
			choiceIDs: choiceIDs,
		})
	}
	return parsed, nil
}

func validateAnswerValue(kind string, raw json.RawMessage, answerPtr string, wireValidated bool) (string, []uuid.UUID, error) {
	valuePtr := answerPtr + "/value"
	trimmed := bytes.TrimSpace(raw)
	switch kind {
	case "text", "choice", "number", "date", "files":
	default:
		return "", nil, invalidRequestErr(answerPtr+"/type", "Unsupported answer type.")
	}
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return "", nil, invalidRequestErr(valuePtr, "Answer value is required.")
	}
	switch kind {
	case "text":
		var s string
		if err := json.Unmarshal(trimmed, &s); err != nil || len(s) == 0 {
			return "", nil, invalidRequestErr(valuePtr, "Text answer value must be a non-empty string.")
		}
		b, _ := json.Marshal(s)
		return string(b), nil, nil
	case "choice":
		ids, err := decodeUniqueUUIDSlice(trimmed, 1, 0, valuePtr, wireValidated)
		if err != nil {
			return "", nil, err
		}
		if wireValidated {
			slices.SortFunc(ids, func(a, b uuid.UUID) int { return bytes.Compare(a[:], b[:]) })
		}
		b, _ := json.Marshal(ids)
		return string(b), ids, nil
	case "number":
		canonical, ok := CanonicalAnswerNumber(trimmed)
		if !ok {
			return "", nil, invalidRequestErr(valuePtr, "Number answer value must be a valid JSON number.")
		}
		return canonical, nil, nil
	case "date":
		var s string
		if err := json.Unmarshal(trimmed, &s); err != nil {
			return "", nil, invalidRequestErr(valuePtr, "Date answer value must be a YYYY-MM-DD string.")
		}
		if _, err := time.Parse("2006-01-02", s); err != nil || len(s) != 10 {
			return "", nil, invalidRequestErr(valuePtr, "Date answer value must be a valid YYYY-MM-DD date.")
		}
		b, _ := json.Marshal(s)
		return string(b), nil, nil
	case "files":
		ids, err := decodeUniqueUUIDSlice(trimmed, 1, 5, valuePtr, wireValidated)
		if err != nil {
			return "", nil, err
		}
		b, _ := json.Marshal(ids)
		return string(b), nil, nil
	default:
		return "", nil, invalidRequestErr(answerPtr+"/type", "Unsupported answer type.")
	}
}

func decodeUniqueUUIDSlice(raw []byte, minItems, maxItems int, ptr string, wireValidated bool) ([]uuid.UUID, error) {
	var ids []uuid.UUID
	if err := json.Unmarshal(raw, &ids); err != nil {
		return nil, invalidRequestErr(ptr, "Value must be an array of UUIDs.")
	}
	if len(ids) < minItems {
		return nil, invalidRequestErr(ptr, "Array must contain at least one UUID.")
	}
	if maxItems > 0 && len(ids) > maxItems {
		return nil, invalidRequestErr(ptr, "Array exceeds maximum allowed items.")
	}
	seen := make(map[uuid.UUID]struct{}, len(ids))
	for _, id := range ids {
		if id == uuid.Nil {
			return nil, invalidRequestErr(ptr, "Array must not contain nil UUIDs.")
		}
		if _, dup := seen[id]; dup {
			return nil, duplicateQuoteInput(ptr, "Array items must be unique.", wireValidated)
		}
		seen[id] = struct{}{}
	}
	return ids, nil
}

func duplicateQuoteInput(pointer, message string, wireValidated bool) *ProblemError {
	if wireValidated {
		return newProblemError(http.StatusUnprocessableEntity, CodeDuplicateAddOnSelection, ProblemViolation{
			Pointer: pointer,
			Message: message,
		})
	}
	return invalidRequestErr(pointer, message)
}

func validateCustomItemsWire(items []ConfirmedCustomQuoteItemInput) error {
	if items == nil {
		return invalidRequestErr("/customItems", "customItems array is required.")
	}
	seenExact := make(map[string]struct{}, len(items))
	for i, item := range items {
		ptr := "/customItems/" + strconv.Itoa(i)
		if item.ItemID == uuid.Nil {
			return invalidRequestErr(ptr+"/itemId", "itemId must be a valid UUID.")
		}
		if item.SourceSuggestionID != nil && *item.SourceSuggestionID == uuid.Nil {
			return invalidRequestErr(ptr+"/sourceSuggestionId", "sourceSuggestionId must be a valid UUID.")
		}
		if item.Label == "" {
			return invalidRequestErr(ptr+"/label", "label must be a non-empty string.")
		}
		if err := validateUnitRule(item.UnitRule); err != nil {
			return invalidRequestErr(ptr+"/unitRule", "unitRule is invalid.")
		}
		if !isSafePositiveInt(item.Quantity) {
			return invalidRequestErr(ptr+"/quantity", "quantity must be an integer between 1 and 9007199254740991.")
		}
		if err := validateTurnaroundRule(item.AdditionalTurnaround); err != nil {
			return invalidRequestErr(ptr+"/additionalTurnaround", "additionalTurnaround is invalid.")
		}
		if !item.ConfirmedByDesigner {
			return invalidRequestErr(ptr+"/confirmedByDesigner", "confirmedByDesigner must be true.")
		}
		if item.CatalogMutation != CatalogMutationNone {
			return invalidRequestErr(ptr+"/catalogMutation", "catalogMutation must be none.")
		}
		if item.Citations != nil {
			if len(item.Citations) == 0 {
				return invalidRequestErr(ptr+"/citations", "citations must contain at least one entry when provided.")
			}
			for j, c := range item.Citations {
				if err := validateCitation(c); err != nil {
					return invalidRequestErr(ptr+"/citations/"+strconv.Itoa(j), "Citation is invalid.")
				}
			}
		}
		encoded, err := json.Marshal(item)
		if err != nil {
			return invalidRequestErr(ptr, "Custom item cannot be serialized.")
		}
		key := string(encoded)
		if _, dup := seenExact[key]; dup {
			return invalidRequestErr(ptr, "Duplicate custom item entry.")
		}
		seenExact[key] = struct{}{}
	}
	return nil
}

func validatePolicySuggestionsInput(suggestions []PolicyChargeSuggestion) error {
	seenIDs := make(map[uuid.UUID]struct{}, len(suggestions))
	for _, s := range suggestions {
		if s.SuggestionID == uuid.Nil {
			return invalidRequestErr("", "Policy suggestion suggestionId must be a valid UUID.")
		}
		if _, dup := seenIDs[s.SuggestionID]; dup {
			return invalidRequestErr("", "Duplicate policy suggestionId.")
		}
		seenIDs[s.SuggestionID] = struct{}{}

		if s.Label == "" {
			return invalidRequestErr("", "Policy suggestion label must be non-empty.")
		}
		if s.Status != SuggestionStatusPendingConfirmation &&
			s.Status != SuggestionStatusConfirmed &&
			s.Status != SuggestionStatusDismissed {
			return invalidRequestErr("", "Unsupported policy suggestion status.")
		}
		if s.IncludedInTotal {
			return invalidRequestErr("", "Policy suggestion includedInTotal must be false.")
		}
		if s.ProposedUnitRule != nil {
			if err := validateUnitRule(*s.ProposedUnitRule); err != nil {
				return invalidRequestErr("", "Policy suggestion proposedUnitRule is invalid.")
			}
		}
		if s.ProposedQuantity != nil && !isSafePositiveInt(*s.ProposedQuantity) {
			return invalidRequestErr("", "Policy suggestion proposedQuantity out of range.")
		}
		if s.ConfirmedItemID != nil && *s.ConfirmedItemID == uuid.Nil {
			return invalidRequestErr("", "Policy suggestion confirmedItemId must be a valid UUID.")
		}
		if len(s.Citations) == 0 {
			return invalidRequestErr("", "Policy suggestion requires at least one citation.")
		}
		hasServicePolicy := false
		for _, c := range s.Citations {
			if err := validateCitation(c); err != nil {
				return invalidRequestErr("", "Policy suggestion citation is invalid.")
			}
			if c.Source.Kind == SourceKindServicePolicy {
				hasServicePolicy = true
			}
		}
		if !hasServicePolicy {
			return invalidRequestErr("", "Policy suggestion requires at least one ServicePolicy citation.")
		}
	}
	return nil
}

func validateAndCloneUndocumentedConditions(conditions []UndocumentedPricingCondition) ([]UndocumentedPricingCondition, error) {
	out := make([]UndocumentedPricingCondition, 0, len(conditions))
	for _, cond := range conditions {
		if cond.ConditionID == uuid.Nil || cond.Summary == "" || len(cond.Citations) == 0 {
			return nil, invalidRequestErr("", "Undocumented pricing condition requires conditionId, summary, and citations.")
		}
		for _, c := range cond.Citations {
			if err := validateCitation(c); err != nil {
				return nil, invalidRequestErr("", "Undocumented pricing condition citation is invalid.")
			}
		}
		out = append(out, UndocumentedPricingCondition{
			ConditionID: cond.ConditionID,
			Summary:     cond.Summary,
			Citations:   cloneCitations(cond.Citations),
		})
	}
	return out, nil
}

func validateCitation(c Citation) error {
	if c.Source.ID == uuid.Nil {
		return fmt.Errorf("citation source requires valid id")
	}
	isVersionedSource := false
	isCalculationSource := false
	switch c.Source.Kind {
	case "Brief", "ClarificationReply", SourceKindServicePolicy, "RequestFormField", "AddOn", "DesignerInstruction", "InternalNote", "File":
		isVersionedSource = true
		if c.Source.Revision == nil || !isSafePositiveInt(*c.Source.Revision) {
			return fmt.Errorf("versioned citation source requires positive safe revision")
		}
	case RefKindQuoteCalculation, "ScheduleCalculation":
		isCalculationSource = true
		if c.Source.Revision != nil {
			return fmt.Errorf("calculation citation source forbids revision")
		}
	default:
		return fmt.Errorf("unsupported citation source kind %q", c.Source.Kind)
	}

	loc := c.Locator
	switch loc.Kind {
	case "Field":
		if !isVersionedSource || !isValidJSONPointer(loc.Pointer) {
			return fmt.Errorf("field citation requires versioned source and valid JSON pointer")
		}
		if loc.BlockID != nil || loc.Quote != "" || loc.Page != nil || loc.Left != nil || loc.Top != nil || loc.Right != nil || loc.Bottom != nil {
			return fmt.Errorf("field citation forbids non-Field locator fields")
		}
	case "Block":
		if !isVersionedSource || loc.BlockID == nil || *loc.BlockID == uuid.Nil || loc.Quote == "" {
			return fmt.Errorf("block citation requires versioned source, blockId, and quote")
		}
		if loc.Pointer != "" || loc.Page != nil || loc.Left != nil || loc.Top != nil || loc.Right != nil || loc.Bottom != nil {
			return fmt.Errorf("block citation forbids non-Block locator fields")
		}
	case "FileRegion":
		if c.Source.Kind != "File" {
			return fmt.Errorf("file region citation requires File source")
		}
		if loc.Pointer != "" || loc.BlockID != nil || loc.Quote != "" {
			return fmt.Errorf("file region citation forbids non-FileRegion locator fields")
		}
		if loc.Page != nil && !isSafePositiveInt(*loc.Page) {
			return fmt.Errorf("file region citation page out of range")
		}
		if err := validateFileRegionCoords(loc.Left, loc.Top, loc.Right, loc.Bottom); err != nil {
			return err
		}
	case "CalculationLine":
		if !isCalculationSource || !isValidJSONPointer(loc.Pointer) {
			return fmt.Errorf("calculation line citation requires calculation source and valid JSON pointer")
		}
		if loc.BlockID != nil || loc.Quote != "" || loc.Page != nil || loc.Left != nil || loc.Top != nil || loc.Right != nil || loc.Bottom != nil {
			return fmt.Errorf("calculation line citation forbids non-CalculationLine locator fields")
		}
	default:
		return fmt.Errorf("unsupported citation locator kind %q", loc.Kind)
	}
	return nil
}

func validateFileRegionCoords(left, top, right, bottom *float64) error {
	if left == nil || top == nil || right == nil || bottom == nil {
		return fmt.Errorf("file region citation requires left, top, right, and bottom coordinates")
	}
	for _, v := range []float64{*left, *top, *right, *bottom} {
		if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > 1 {
			return fmt.Errorf("file region coordinate must be within [0, 1]")
		}
	}
	if *left >= *right || *top >= *bottom {
		return fmt.Errorf("file region upper-left corner must precede lower-right corner")
	}
	return nil
}

// isValidJSONPointer checks RFC 6901 syntax for a non-empty JSON pointer.
func isValidJSONPointer(pointer string) bool {
	if len(pointer) == 0 || pointer[0] != '/' {
		return false
	}
	for i := 0; i < len(pointer); i++ {
		if pointer[i] != '~' {
			continue
		}
		if i+1 >= len(pointer) || (pointer[i+1] != '0' && pointer[i+1] != '1') {
			return false
		}
		i++
	}
	return true
}

// CanonicalAnswerNumber normalizes a JSON number to an exact decimal key
// without expanding exponents. Zero is "0". Other keys use coefficient e exponent.
func CanonicalAnswerNumber(raw []byte) (string, bool) {
	if !jsonNumberPattern.Match(raw) {
		return "", false
	}
	s := string(raw)
	neg := false
	if strings.HasPrefix(s, "-") {
		neg = true
		s = s[1:]
	}

	mantissa, exponent, _ := strings.Cut(s, "e")
	if exponent == "" {
		mantissa, exponent, _ = strings.Cut(s, "E")
	}
	intPart, fracPart, _ := strings.Cut(mantissa, ".")
	digits := strings.TrimLeft(intPart+fracPart, "0")
	if digits == "" {
		return "0", true
	}

	significant := strings.TrimRight(digits, "0")
	trailingZeros := len(digits) - len(significant)
	exp := adjustExponent(exponent, trailingZeros-len(fracPart))

	var b strings.Builder
	if neg {
		b.WriteByte('-')
	}
	b.WriteString(significant)
	b.WriteByte('e')
	b.WriteString(exp)
	return b.String(), true
}

// adjustExponent adds the mantissa shift directly in decimal. Even an exponent
// as long as the request takes only a linear scan and one digit of carry.
func adjustExponent(exponent string, shift int) string {
	negative := strings.HasPrefix(exponent, "-")
	magnitude := strings.TrimLeft(exponent, "+-0")
	if magnitude == "" {
		return strconv.Itoa(shift)
	}

	if shift == 0 {
		if negative {
			return "-" + magnitude
		}
		return magnitude
	}
	if negative {
		shift = -shift
	}
	delta := strconv.Itoa(shift)
	subtract := shift < 0
	if subtract {
		delta = delta[1:]
	}
	// Scan the longer operand and keep the larger magnitude first for subtraction.
	if len(delta) > len(magnitude) || (len(delta) == len(magnitude) && delta > magnitude) {
		magnitude, delta = delta, magnitude
		if subtract {
			negative = !negative
		}
	}

	result := make([]byte, len(magnitude)+1)
	carry := 0
	for i := len(magnitude) - 1; i >= 0; i-- {
		digit := int(magnitude[i]-'0') + carry
		if j := i - (len(magnitude) - len(delta)); j >= 0 {
			if subtract {
				digit -= int(delta[j] - '0')
			} else {
				digit += int(delta[j] - '0')
			}
		}
		carry = 0
		if digit < 0 {
			digit += 10
			carry = -1
		} else if digit >= 10 {
			digit -= 10
			carry = 1
		}
		result[i+1] = byte(digit) + '0'
	}
	result[0] = byte(carry) + '0'
	digits := strings.TrimLeft(string(result), "0")
	if digits == "" {
		return "0"
	}
	if negative {
		return "-" + digits
	}
	return digits
}
