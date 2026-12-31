package pricing

import (
	"cmp"
	"fmt"
	"net/http"
	"slices"
	"strconv"

	"github.com/google/uuid"
)

type selectedAddOn struct {
	entry           indexedOption
	quantity        int64
	selectionSource SelectionSource
}

type evaluatedCore struct {
	addOnLines   []CalculatedAddOnLine
	addOnsSub    int64
	addOnDays    int64
	policy       PricingCalculationPolicy
	currency     string
	basePrice    Money
	baseTurnDays int64
	serviceID    uuid.UUID
	serviceRev   int64
}

// CalculatePublicEstimate computes a non-binding public estimate from an explicit
// immutable ServiceBasis, validating wire shape first, then current public catalog
// revision, then domain rules against the public-projected Add-on groups.
func CalculatePublicEstimate(basis ServiceBasis, currentCatalogRevision int64, req PublicEstimateRequest) (PublicEstimateResult, error) {
	if !isSafePositiveInt(currentCatalogRevision) {
		return PublicEstimateResult{}, fmt.Errorf("%w: currentCatalogRevision out of safe positive range", ErrInvalidServiceBasis)
	}
	idx, err := indexServiceBasis(basis)
	if err != nil {
		return PublicEstimateResult{}, err
	}

	if !isSafePositiveInt(req.ServiceRevision) {
		return PublicEstimateResult{}, invalidRequestErr("/serviceRevision", "serviceRevision must be a positive safe integer.")
	}
	parsedAnswers, err := validateAndParseAnswers(req.Answers, false)
	if err != nil {
		return PublicEstimateResult{}, err
	}
	if err := validateStandaloneSelectionsWire(req.Selections, false); err != nil {
		return PublicEstimateResult{}, err
	}

	if req.ServiceRevision != currentCatalogRevision || basis.ServiceRevision != currentCatalogRevision {
		return PublicEstimateResult{}, newProblemError(http.StatusConflict, CodeServiceChanged)
	}

	core, err := evaluateAddOnCore(basis, idx, true, parsedAnswers, req.Selections)
	if err != nil {
		return PublicEstimateResult{}, err
	}

	totalAmount, ok := checkedAddSafe(core.basePrice.Amount, core.addOnsSub)
	if !ok {
		return PublicEstimateResult{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
	}
	estimatedDays, ok := checkedAddSafe(core.baseTurnDays, core.addOnDays)
	if !ok {
		return PublicEstimateResult{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
	}

	return PublicEstimateResult{
		Path:                               PathPublicEstimate,
		ServiceID:                          core.serviceID,
		ServiceRevision:                    core.serviceRev,
		Commitment:                         CommitmentNonBindingEstimate,
		PricingBasis:                       core.policy,
		BasePrice:                          core.basePrice,
		BaseEstimatedTurnaroundWorkingDays: core.baseTurnDays,
		AddOnLines:                         core.addOnLines,
		AddOnsSubtotal:                     Money{Currency: core.currency, Amount: core.addOnsSub},
		TotalAmount:                        Money{Currency: core.currency, Amount: totalAmount},
		AdditionalWorkingDays:              core.addOnDays,
		EstimatedTurnaroundWorkingDays:     estimatedDays,
	}, nil
}

// CalculateWorkerQuote computes a deterministic Quote for a scoped Commission Agent
// Analysis Run using the same arithmetic over the bound ServiceBasis. The
// internal HTTP schema validates exact duplicates before decoding; any repeat
// found after decoding is a semantic duplicate.
func CalculateWorkerQuote(basis ServiceBasis, input WorkerQuoteInput) (AuthorizedQuoteResult, error) {
	return calculateAuthorizedQuote(basis, AuthorizedQuoteInput{
		CalculationID:          input.CalculationID,
		CommissionID:           input.CommissionID,
		BoundServiceRevision:   input.BoundServiceRevision,
		CurrentCatalogRevision: input.CurrentCatalogRevision,
		Request: AuthorizedQuoteRequest{
			ServiceID:       input.Request.ServiceID,
			ServiceRevision: input.Request.ServiceRevision,
			IntendedUse:     input.Request.IntendedUse,
			Answers:         input.Request.Answers,
			Selections:      input.Request.Selections,
			CustomItems:     []ConfirmedCustomQuoteItemInput{},
		},
		PolicySuggestions:      input.PolicySuggestions,
		UndocumentedConditions: input.UndocumentedConditions,
	}, true)
}

// CalculateAuthorizedQuote computes a deterministic Quote against the immutable
// ServiceBasis bound to a Commission, permitting quote_only options and
// Designer-confirmed commission-only custom items without mutating the catalog.
func CalculateAuthorizedQuote(basis ServiceBasis, input AuthorizedQuoteInput) (AuthorizedQuoteResult, error) {
	return calculateAuthorizedQuote(basis, input, false)
}

func calculateAuthorizedQuote(basis ServiceBasis, input AuthorizedQuoteInput, wireValidated bool) (AuthorizedQuoteResult, error) {
	if !isSafePositiveInt(input.BoundServiceRevision) {
		return AuthorizedQuoteResult{}, fmt.Errorf("%w: boundServiceRevision out of safe positive range", ErrInvalidServiceBasis)
	}
	if !isSafePositiveInt(input.CurrentCatalogRevision) {
		return AuthorizedQuoteResult{}, fmt.Errorf("%w: currentCatalogRevision out of safe positive range", ErrInvalidServiceBasis)
	}
	idx, err := indexServiceBasis(basis)
	if err != nil {
		return AuthorizedQuoteResult{}, err
	}

	// Enforce wire-shape validation (400 invalid_request) before revision conflict (409)
	// and domain pricing checks (422).
	if input.CalculationID == uuid.Nil {
		return AuthorizedQuoteResult{}, invalidRequestErr("", "calculationId must be a valid UUID.")
	}
	if input.CommissionID == uuid.Nil {
		return AuthorizedQuoteResult{}, invalidRequestErr("", "commissionId must be a valid UUID.")
	}
	if input.Request.ServiceID == uuid.Nil {
		return AuthorizedQuoteResult{}, invalidRequestErr("/serviceId", "serviceId must be a valid UUID.")
	}
	if !isSafePositiveInt(input.Request.ServiceRevision) {
		return AuthorizedQuoteResult{}, invalidRequestErr("/serviceRevision", "serviceRevision must be a positive safe integer.")
	}
	parsedAnswers, err := validateAndParseAnswers(input.Request.Answers, wireValidated)
	if err != nil {
		return AuthorizedQuoteResult{}, err
	}
	if err := validateStandaloneSelectionsWire(input.Request.Selections, wireValidated); err != nil {
		return AuthorizedQuoteResult{}, err
	}
	if err := validateCustomItemsWire(input.Request.CustomItems); err != nil {
		return AuthorizedQuoteResult{}, err
	}
	if err := validatePolicySuggestionsInput(input.PolicySuggestions); err != nil {
		return AuthorizedQuoteResult{}, err
	}
	undocumented, err := validateAndCloneUndocumentedConditions(input.UndocumentedConditions)
	if err != nil {
		return AuthorizedQuoteResult{}, err
	}

	if input.Request.ServiceRevision != input.BoundServiceRevision ||
		input.Request.ServiceID != basis.ServiceID ||
		basis.ServiceRevision != input.BoundServiceRevision {
		return AuthorizedQuoteResult{}, newProblemError(http.StatusConflict, CodeServiceRevisionMismatch)
	}

	core, err := evaluateAddOnCore(basis, idx, false, parsedAnswers, input.Request.Selections)
	if err != nil {
		return AuthorizedQuoteResult{}, err
	}

	customLines, customSub, customDays, err := evaluateCustomLines(input.Request.CustomItems, core.basePrice.Amount, core.currency)
	if err != nil {
		return AuthorizedQuoteResult{}, err
	}
	reconciledSuggestions, err := reconcilePolicySuggestions(input.PolicySuggestions, input.Request.CustomItems, core.currency)
	if err != nil {
		return AuthorizedQuoteResult{}, err
	}

	baseAndAddOns, ok := checkedAddSafe(core.basePrice.Amount, core.addOnsSub)
	if !ok {
		return AuthorizedQuoteResult{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
	}
	totalAmount, ok := checkedAddSafe(baseAndAddOns, customSub)
	if !ok {
		return AuthorizedQuoteResult{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
	}
	additionalDays, ok := checkedAddSafe(core.addOnDays, customDays)
	if !ok {
		return AuthorizedQuoteResult{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
	}
	estimatedDays, ok := checkedAddSafe(core.baseTurnDays, additionalDays)
	if !ok {
		return AuthorizedQuoteResult{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
	}

	return AuthorizedQuoteResult{
		Path:                               PathAuthorizedQuote,
		CalculationID:                      input.CalculationID,
		QuoteRef:                           QuoteCalculationRef{Kind: RefKindQuoteCalculation, ID: input.CalculationID},
		CommissionID:                       input.CommissionID,
		ServiceID:                          core.serviceID,
		ServiceRevision:                    core.serviceRev,
		EffectivePolicyRef:                 clonePtr(basis.EffectivePolicyRef),
		NewerServiceRevisionAvailable:      input.CurrentCatalogRevision > basis.ServiceRevision,
		Commitment:                         CommitmentQuoteNotProposal,
		CatalogMutated:                     false,
		PricingBasis:                       core.policy,
		BasePrice:                          core.basePrice,
		BaseEstimatedTurnaroundWorkingDays: core.baseTurnDays,
		AddOnLines:                         core.addOnLines,
		AddOnsSubtotal:                     Money{Currency: core.currency, Amount: core.addOnsSub},
		CustomItems:                        customLines,
		CustomItemsSubtotal:                Money{Currency: core.currency, Amount: customSub},
		TotalAmount:                        Money{Currency: core.currency, Amount: totalAmount},
		AdditionalWorkingDays:              additionalDays,
		EstimatedTurnaroundWorkingDays:     estimatedDays,
		PolicySuggestions:                  reconciledSuggestions,
		UndocumentedConditions:             undocumented,
	}, nil
}

func evaluateAddOnCore(basis ServiceBasis, idx catalogIndex, isPublic bool, parsedAnswers []parsedAnswer, selections []BriefAddOnSelection) (evaluatedCore, error) {
	ordered, err := collectSelections(basis, isPublic, parsedAnswers, selections, idx)
	if err != nil {
		return evaluatedCore{}, err
	}

	lines := make([]CalculatedAddOnLine, 0, len(ordered))
	var subtotal int64
	var totalDays int64
	currency := basis.BasePrice.Currency

	for _, sel := range ordered {
		computed, err := computeLine(
			basis.BasePrice.Amount,
			sel.entry.option.UnitRule,
			sel.quantity,
			sel.entry.option.AdditionalTurnaround,
			currency,
		)
		if err != nil {
			return evaluatedCore{}, err
		}
		var ok bool
		subtotal, ok = checkedAddSafe(subtotal, computed.lineAmount.Amount)
		if !ok {
			return evaluatedCore{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
		}
		totalDays, ok = checkedAddSafe(totalDays, computed.additionalWorkingDays)
		if !ok {
			return evaluatedCore{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
		}

		var linked *LinkedFormChoiceRef
		if sel.selectionSource == SelectionSourceLinkedChoice {
			linked = clonePtr(sel.entry.option.LinkedFormChoice)
		}
		lines = append(lines, CalculatedAddOnLine{
			GroupID:                      sel.entry.group.GroupID,
			GroupLabel:                   sel.entry.group.Label,
			AddOnID:                      sel.entry.option.AddOnID,
			Label:                        sel.entry.option.Label,
			Visibility:                   sel.entry.option.Visibility,
			SelectionSource:              sel.selectionSource,
			LinkedFormChoice:             linked,
			UnitRule:                     cloneUnitRule(sel.entry.option.UnitRule),
			ResolvedUnitAmount:           computed.resolvedUnitAmount,
			Quantity:                     sel.quantity,
			LineAmount:                   computed.lineAmount,
			AdditionalTurnaroundEnabled:  computed.additionalTurnaroundEnabled,
			AdditionalWorkingDaysPerUnit: computed.additionalWorkingDaysPerUnit,
			AdditionalWorkingDays:        computed.additionalWorkingDays,
		})
	}

	return evaluatedCore{
		addOnLines:   lines,
		addOnsSub:    subtotal,
		addOnDays:    totalDays,
		policy:       DefaultPolicy(),
		currency:     currency,
		basePrice:    basis.BasePrice,
		baseTurnDays: basis.BaseEstimatedTurnaroundWorkingDays,
		serviceID:    basis.ServiceID,
		serviceRev:   basis.ServiceRevision,
	}, nil
}

func collectSelections(basis ServiceBasis, isPublic bool, answers []parsedAnswer, selections []BriefAddOnSelection, idx catalogIndex) ([]selectedAddOn, error) {
	linkedIDs := make(map[uuid.UUID]struct{})
	countByGroup := make(map[uuid.UUID]int)
	ordered := make([]selectedAddOn, 0, len(selections))

	add := func(entry indexedOption, qty int64, source SelectionSource) {
		ordered = append(ordered, selectedAddOn{
			entry:           entry,
			quantity:        qty,
			selectionSource: source,
		})
		countByGroup[entry.group.GroupID]++
	}

	for i, ans := range answers {
		if ans.kind != "choice" {
			continue
		}
		for _, optID := range ans.choiceIDs {
			entry, ok := idx.byLinkedChoice[linkedChoiceKey{fieldID: ans.fieldID, optionID: optID}]
			if !ok {
				continue
			}
			if isPublic && entry.option.Visibility != VisibilityClientSelectable {
				return nil, invalidAddOnSelectionErr("/answers/" + strconv.Itoa(i))
			}
			if _, dup := linkedIDs[entry.option.AddOnID]; dup {
				return nil, newProblemError(http.StatusUnprocessableEntity, CodeDuplicateLinkedAddOnSelection, ProblemViolation{
					Pointer: "/answers/" + strconv.Itoa(i),
					Message: "Linked Request Form choice repeats an Add-on already derived.",
				})
			}
			linkedIDs[entry.option.AddOnID] = struct{}{}
			add(entry, entry.option.DefaultQuantity, SelectionSourceLinkedChoice)
		}
	}

	seenExplicit := make(map[uuid.UUID]struct{}, len(selections))
	for i, sel := range selections {
		ptr := "/selections/" + strconv.Itoa(i) + "/addOnId"
		if _, dup := seenExplicit[sel.AddOnID]; dup {
			return nil, newProblemError(http.StatusUnprocessableEntity, CodeDuplicateAddOnSelection, ProblemViolation{
				Pointer: ptr,
				Message: "Add-on is selected more than once.",
			})
		}
		seenExplicit[sel.AddOnID] = struct{}{}

		entry, ok := idx.byID[sel.AddOnID]
		if !ok || (isPublic && entry.option.Visibility != VisibilityClientSelectable) {
			return nil, invalidAddOnSelectionErr(ptr)
		}
		if _, linked := linkedIDs[sel.AddOnID]; linked {
			return nil, newProblemError(http.StatusUnprocessableEntity, CodeDuplicateLinkedAddOnSelection, ProblemViolation{
				Pointer: ptr,
				Message: "Add-on is already derived from a linked Request Form choice.",
			})
		}
		if sel.Quantity > entry.option.MaxQuantity {
			return nil, newProblemError(http.StatusUnprocessableEntity, CodeAddOnQuantityExceedsMaximum, ProblemViolation{
				Pointer: "/selections/" + strconv.Itoa(i) + "/quantity",
				Message: "Requested quantity exceeds the configured maximum.",
			})
		}
		add(entry, sel.Quantity, SelectionSourceStandalone)
	}

	// On public estimates, validate group constraints strictly on groups that survive
	// public projection so required quote_only-only groups do not reject valid estimates.
	for _, g := range basis.AddOnGroups {
		if isPublic && !hasClientSelectableOption(g.Options) {
			continue
		}
		count := countByGroup[g.GroupID]
		if g.Required && count == 0 {
			return nil, newProblemError(http.StatusUnprocessableEntity, CodeMissingRequiredAddOnGroup)
		}
		if g.SelectionMode == SelectionModeSingle && count > 1 {
			return nil, newProblemError(http.StatusUnprocessableEntity, CodeConflictingAddOnSelection)
		}
	}

	slices.SortFunc(ordered, func(a, b selectedAddOn) int {
		return cmp.Compare(a.entry.order, b.entry.order)
	})
	return ordered, nil
}

func hasClientSelectableOption(options []AddOnOption) bool {
	for _, opt := range options {
		if opt.Visibility == VisibilityClientSelectable {
			return true
		}
	}
	return false
}

func evaluateCustomLines(items []ConfirmedCustomQuoteItemInput, baseAmount int64, currency string) ([]ConfirmedCustomQuoteItemLine, int64, int64, error) {
	lines := make([]ConfirmedCustomQuoteItemLine, 0, len(items))
	seenIDs := make(map[uuid.UUID]struct{}, len(items))
	var subtotal int64
	var totalDays int64

	for _, item := range items {
		if _, dup := seenIDs[item.ItemID]; dup {
			return nil, 0, 0, newProblemError(http.StatusUnprocessableEntity, CodeDuplicateAddOnSelection)
		}
		seenIDs[item.ItemID] = struct{}{}

		computed, err := computeLine(baseAmount, item.UnitRule, item.Quantity, item.AdditionalTurnaround, currency)
		if err != nil {
			return nil, 0, 0, err
		}
		var ok bool
		subtotal, ok = checkedAddSafe(subtotal, computed.lineAmount.Amount)
		if !ok {
			return nil, 0, 0, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
		}
		totalDays, ok = checkedAddSafe(totalDays, computed.additionalWorkingDays)
		if !ok {
			return nil, 0, 0, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
		}

		lines = append(lines, ConfirmedCustomQuoteItemLine{
			ItemID:                       item.ItemID,
			SourceSuggestionID:           clonePtr(item.SourceSuggestionID),
			Scope:                        CustomItemScopeCommissionOnly,
			CatalogMutation:              CatalogMutationNone,
			ConfirmedByDesigner:          true,
			Label:                        item.Label,
			UnitRule:                     cloneUnitRule(item.UnitRule),
			ResolvedUnitAmount:           computed.resolvedUnitAmount,
			Quantity:                     item.Quantity,
			LineAmount:                   computed.lineAmount,
			AdditionalTurnaroundEnabled:  computed.additionalTurnaroundEnabled,
			AdditionalWorkingDaysPerUnit: computed.additionalWorkingDaysPerUnit,
			AdditionalWorkingDays:        computed.additionalWorkingDays,
			Citations:                    cloneCitations(item.Citations),
		})
	}
	return lines, subtotal, totalDays, nil
}

func reconcilePolicySuggestions(suggestions []PolicyChargeSuggestion, customItems []ConfirmedCustomQuoteItemInput, currency string) ([]PolicyChargeSuggestion, error) {
	bySuggestionID := make(map[uuid.UUID]ConfirmedCustomQuoteItemInput)
	for _, item := range customItems {
		if item.SourceSuggestionID == nil {
			continue
		}
		if _, dup := bySuggestionID[*item.SourceSuggestionID]; dup {
			return nil, newProblemError(http.StatusUnprocessableEntity, CodeDuplicateAddOnSelection)
		}
		bySuggestionID[*item.SourceSuggestionID] = item
	}

	knownIDs := make(map[uuid.UUID]struct{}, len(suggestions))
	for _, s := range suggestions {
		knownIDs[s.SuggestionID] = struct{}{}
	}
	for srcID := range bySuggestionID {
		if _, ok := knownIDs[srcID]; !ok {
			return nil, invalidAddOnSelectionErr("")
		}
	}

	out := make([]PolicyChargeSuggestion, 0, len(suggestions))
	for _, s := range suggestions {
		if s.ProposedUnitRule != nil &&
			s.ProposedUnitRule.Kind == UnitRuleKindFixed &&
			s.ProposedUnitRule.UnitAmount != nil &&
			s.ProposedUnitRule.UnitAmount.Currency != currency {
			return nil, newProblemError(http.StatusUnprocessableEntity, CodeCurrencyMismatch)
		}

		linkedItem, hasLinked := bySuggestionID[s.SuggestionID]
		switch s.Status {
		case SuggestionStatusDismissed:
			if hasLinked || s.ConfirmedItemID != nil {
				return nil, invalidAddOnSelectionErr("")
			}
		case SuggestionStatusConfirmed:
			if !hasLinked || s.ConfirmedItemID == nil || *s.ConfirmedItemID != linkedItem.ItemID {
				return nil, invalidAddOnSelectionErr("")
			}
		case SuggestionStatusPendingConfirmation:
			if s.ConfirmedItemID != nil {
				return nil, invalidAddOnSelectionErr("")
			}
		}

		cp := PolicyChargeSuggestion{
			SuggestionID:     s.SuggestionID,
			Label:            s.Label,
			Status:           s.Status,
			IncludedInTotal:  false,
			ProposedQuantity: clonePtr(s.ProposedQuantity),
			ConfirmedItemID:  clonePtr(s.ConfirmedItemID),
			Citations:        cloneCitations(s.Citations),
		}
		if s.ProposedUnitRule != nil {
			r := cloneUnitRule(*s.ProposedUnitRule)
			cp.ProposedUnitRule = &r
		}
		if s.Status == SuggestionStatusPendingConfirmation && hasLinked {
			id := linkedItem.ItemID
			cp.Status = SuggestionStatusConfirmed
			cp.ConfirmedItemID = &id
		}
		out = append(out, cp)
	}
	return out, nil
}
