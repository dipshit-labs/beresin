package pricing

import (
	"encoding/json"

	"github.com/google/uuid"
)

// MaxSafeInt is the maximum safe integer bound (2^53 - 1) shared across HTTP v2,
// messaging v2, and the structured Service pricing specification.
const MaxSafeInt int64 = 9007199254740991

// AddOnVisibility controls whether an Add-on option is Client-selectable or Quote-only.
type AddOnVisibility string

const (
	VisibilityClientSelectable AddOnVisibility = "client_selectable"
	VisibilityQuoteOnly        AddOnVisibility = "quote_only"
)

// AddOnSelectionMode controls whether an Add-on group allows one or multiple distinct options.
type AddOnSelectionMode string

const (
	SelectionModeSingle   AddOnSelectionMode = "single"
	SelectionModeMultiple AddOnSelectionMode = "multiple"
)

// UnitRuleKind selects fixed minor units or basis points of Base Price.
type UnitRuleKind string

const (
	UnitRuleKindFixed      UnitRuleKind = "fixed"
	UnitRuleKindPercentage UnitRuleKind = "percentage"
)

// SelectionSource identifies whether an Add-on was derived from a Request Form choice or selected standalone.
type SelectionSource string

const (
	SelectionSourceStandalone   SelectionSource = "standalone"
	SelectionSourceLinkedChoice SelectionSource = "linked_choice"
)

// CalculationPath identifies the calculation surface on result payloads.
type CalculationPath string

const (
	PathPublicEstimate  CalculationPath = "public_estimate"
	PathAuthorizedQuote CalculationPath = "authorized_quote"
)

// Commitment marks whether a calculation is a non-binding public estimate or a Quote (never a Proposal).
type Commitment string

const (
	CommitmentNonBindingEstimate Commitment = "non_binding_estimate"
	CommitmentQuoteNotProposal   Commitment = "quote_not_proposal"
)

// SuggestionStatus tracks the lifecycle of a cited Service Policy charge suggestion.
type SuggestionStatus string

const (
	SuggestionStatusPendingConfirmation SuggestionStatus = "pending_confirmation"
	SuggestionStatusConfirmed           SuggestionStatus = "confirmed"
	SuggestionStatusDismissed           SuggestionStatus = "dismissed"
)

const (
	RoundingModeHalfUpPerUnit     = "half_up_per_unit"
	PercentageBaseBasePriceOnly   = "base_price_only"
	CatalogMutationNone           = "none"
	CustomItemScopeCommissionOnly = "commission_only"
	SourceKindServicePolicy       = "ServicePolicy"
	RefKindQuoteCalculation       = "QuoteCalculation"
)

func clonePtr[T any](p *T) *T {
	if p == nil {
		return nil
	}
	cp := *p
	return &cp
}

// Money represents an exact integer minor-unit amount in an ISO 4217 Workspace currency.
type Money struct {
	Currency string `json:"currency"`
	Amount   int64  `json:"amount"`
}

// PricingCalculationPolicy publishes the fixed deterministic calculation invariants enforced by Go.
type PricingCalculationPolicy struct {
	RoundingMode    string `json:"roundingMode"`
	PercentageBase  string `json:"percentageBase"`
	Compounding     bool   `json:"compounding"`
	FeeAdjustsDates bool   `json:"feeAdjustsDates"`
}

// DefaultPolicy returns the canonical M04 deterministic pricing policy.
func DefaultPolicy() PricingCalculationPolicy {
	return PricingCalculationPolicy{
		RoundingMode:    RoundingModeHalfUpPerUnit,
		PercentageBase:  PercentageBaseBasePriceOnly,
		Compounding:     false,
		FeeAdjustsDates: false,
	}
}

// UnitRule defines either a fixed Money unit price or a basis-point percentage of Base Price.
type UnitRule struct {
	Kind        UnitRuleKind `json:"kind"`
	UnitAmount  *Money       `json:"unitAmount,omitempty"`
	BasisPoints *int64       `json:"basisPoints,omitempty"`
}

func cloneUnitRule(in UnitRule) UnitRule {
	return UnitRule{
		Kind:        in.Kind,
		UnitAmount:  clonePtr(in.UnitAmount),
		BasisPoints: clonePtr(in.BasisPoints),
	}
}

// AdditionalTurnaroundRule defines optional Working Day increments per unit.
type AdditionalTurnaroundRule struct {
	Enabled            bool   `json:"enabled"`
	WorkingDaysPerUnit *int64 `json:"workingDaysPerUnit,omitempty"`
}

func cloneTurnaroundRule(in AdditionalTurnaroundRule) AdditionalTurnaroundRule {
	return AdditionalTurnaroundRule{
		Enabled:            in.Enabled,
		WorkingDaysPerUnit: clonePtr(in.WorkingDaysPerUnit),
	}
}

// LinkedFormChoiceRef links a Request Form choice option to an Add-on without defining a second price.
type LinkedFormChoiceRef struct {
	FieldID  uuid.UUID `json:"fieldId"`
	OptionID uuid.UUID `json:"optionId"`
}

// ServicePolicySourceRef identifies the exact ServicePolicy revision bound to a Service basis.
type ServicePolicySourceRef struct {
	Kind     string    `json:"kind"`
	ID       uuid.UUID `json:"id"`
	Revision int64     `json:"revision"`
}

// QuoteCalculationRef identifies an immutable QuoteCalculation snapshot for messaging v2 Citations.
type QuoteCalculationRef struct {
	Kind string    `json:"kind"`
	ID   uuid.UUID `json:"id"`
}

// CitationSource identifies a versioned source or immutable calculation snapshot.
type CitationSource struct {
	Kind     string    `json:"kind"`
	ID       uuid.UUID `json:"id"`
	Revision *int64    `json:"revision,omitempty"`
}

// CitationLocator locates a field, passage block, file region, or calculation line.
type CitationLocator struct {
	Kind    string     `json:"kind"`
	Pointer string     `json:"pointer,omitempty"`
	BlockID *uuid.UUID `json:"blockId,omitempty"`
	Quote   string     `json:"quote,omitempty"`
	Page    *int64     `json:"page,omitempty"`
	Left    *float64   `json:"left,omitempty"`
	Top     *float64   `json:"top,omitempty"`
	Right   *float64   `json:"right,omitempty"`
	Bottom  *float64   `json:"bottom,omitempty"`
}

// Citation matches the messaging v2 Citation schema.
type Citation struct {
	Source  CitationSource  `json:"source"`
	Locator CitationLocator `json:"locator"`
}

func cloneCitations(in []Citation) []Citation {
	if in == nil {
		return nil
	}
	out := make([]Citation, len(in))
	for i, c := range in {
		out[i] = Citation{
			Source: CitationSource{
				Kind:     c.Source.Kind,
				ID:       c.Source.ID,
				Revision: clonePtr(c.Source.Revision),
			},
			Locator: CitationLocator{
				Kind:    c.Locator.Kind,
				Pointer: c.Locator.Pointer,
				BlockID: clonePtr(c.Locator.BlockID),
				Quote:   c.Locator.Quote,
				Page:    clonePtr(c.Locator.Page),
				Left:    clonePtr(c.Locator.Left),
				Top:     clonePtr(c.Locator.Top),
				Right:   clonePtr(c.Locator.Right),
				Bottom:  clonePtr(c.Locator.Bottom),
			},
		}
	}
	return out
}

// AddOnOption represents an authorized Add-on option within an immutable Service pricing basis.
type AddOnOption struct {
	AddOnID              uuid.UUID                `json:"addOnId"`
	Label                string                   `json:"label"`
	Description          string                   `json:"description,omitempty"`
	Visibility           AddOnVisibility          `json:"visibility"`
	UnitRule             UnitRule                 `json:"unitRule"`
	DefaultQuantity      int64                    `json:"defaultQuantity"`
	MaxQuantity          int64                    `json:"maxQuantity"`
	AdditionalTurnaround AdditionalTurnaroundRule `json:"additionalTurnaround"`
	LinkedFormChoice     *LinkedFormChoiceRef     `json:"linkedFormChoice,omitempty"`
	AgentGuidance        string                   `json:"agentGuidance,omitempty"`
}

// AddOnGroup represents an authorized Add-on group within an immutable Service pricing basis.
type AddOnGroup struct {
	GroupID       uuid.UUID          `json:"groupId"`
	Label         string             `json:"label"`
	Required      bool               `json:"required"`
	SelectionMode AddOnSelectionMode `json:"selectionMode"`
	Options       []AddOnOption      `json:"options"`
}

// ServiceBasis is the explicit immutable Service pricing snapshot for one Service revision
// (matching AuthorizedServicePricingBasis in HTTP v2).
type ServiceBasis struct {
	ServiceID                          uuid.UUID               `json:"serviceId"`
	ServiceRevision                    int64                   `json:"serviceRevision"`
	BasePrice                          Money                   `json:"basePrice"`
	BaseEstimatedTurnaroundWorkingDays int64                   `json:"baseEstimatedTurnaroundWorkingDays"`
	AddOnGroups                        []AddOnGroup            `json:"addOnGroups"`
	EffectivePolicyRef                 *ServicePolicySourceRef `json:"effectivePolicyRef,omitempty"`
	AgentGuidance                      string                  `json:"agentGuidance,omitempty"`
}

// PublicAddOnOption is the public projection of a client_selectable Add-on option.
// It structurally omits AgentGuidance.
type PublicAddOnOption struct {
	AddOnID              uuid.UUID                `json:"addOnId"`
	Label                string                   `json:"label"`
	Description          string                   `json:"description,omitempty"`
	Visibility           AddOnVisibility          `json:"visibility"`
	UnitRule             UnitRule                 `json:"unitRule"`
	DefaultQuantity      int64                    `json:"defaultQuantity"`
	MaxQuantity          int64                    `json:"maxQuantity"`
	AdditionalTurnaround AdditionalTurnaroundRule `json:"additionalTurnaround"`
	LinkedFormChoice     *LinkedFormChoiceRef     `json:"linkedFormChoice,omitempty"`
}

// PublicAddOnGroup is the public projection of an Add-on group containing only client_selectable options.
type PublicAddOnGroup struct {
	GroupID       uuid.UUID           `json:"groupId"`
	Label         string              `json:"label"`
	Required      bool                `json:"required"`
	SelectionMode AddOnSelectionMode  `json:"selectionMode"`
	Options       []PublicAddOnOption `json:"options"`
}

// PublicServiceBasis is the public projection of a Service pricing basis.
// It structurally omits quote_only groups, quote_only options, EffectivePolicyRef, and AgentGuidance.
type PublicServiceBasis struct {
	ServiceID                          uuid.UUID          `json:"serviceId"`
	ServiceRevision                    int64              `json:"serviceRevision"`
	BasePrice                          Money              `json:"basePrice"`
	BaseEstimatedTurnaroundWorkingDays int64              `json:"baseEstimatedTurnaroundWorkingDays"`
	AddOnGroups                        []PublicAddOnGroup `json:"addOnGroups"`
}

// BriefAnswerInput represents a Request Form answer supplied to estimate or Quote calculation.
type BriefAnswerInput struct {
	FieldID uuid.UUID       `json:"fieldId"`
	Type    string          `json:"type"`
	Value   json.RawMessage `json:"value"`
}

// BriefAddOnSelection represents one standalone Add-on selection with an explicit positive quantity.
type BriefAddOnSelection struct {
	AddOnID  uuid.UUID `json:"addOnId"`
	Quantity int64     `json:"quantity"`
}

// CalculatedAddOnLine is a Go-computed Add-on line item in canonical Service catalog order.
type CalculatedAddOnLine struct {
	GroupID                      uuid.UUID            `json:"groupId"`
	GroupLabel                   string               `json:"groupLabel"`
	AddOnID                      uuid.UUID            `json:"addOnId"`
	Label                        string               `json:"label"`
	Visibility                   AddOnVisibility      `json:"visibility"`
	SelectionSource              SelectionSource      `json:"selectionSource"`
	LinkedFormChoice             *LinkedFormChoiceRef `json:"linkedFormChoice,omitempty"`
	UnitRule                     UnitRule             `json:"unitRule"`
	ResolvedUnitAmount           Money                `json:"resolvedUnitAmount"`
	Quantity                     int64                `json:"quantity"`
	LineAmount                   Money                `json:"lineAmount"`
	AdditionalTurnaroundEnabled  bool                 `json:"additionalTurnaroundEnabled"`
	AdditionalWorkingDaysPerUnit int64                `json:"additionalWorkingDaysPerUnit"`
	AdditionalWorkingDays        int64                `json:"additionalWorkingDays"`
}

// PublicEstimateRequest carries the client-supplied selections for a non-binding public estimate.
type PublicEstimateRequest struct {
	ServiceRevision int64                 `json:"serviceRevision"`
	IntendedUse     string                `json:"intendedUse,omitempty"`
	Answers         []BriefAnswerInput    `json:"answers"`
	Selections      []BriefAddOnSelection `json:"selections"`
}

// PublicEstimateResult is the deterministic non-binding public estimate returned by Go.
type PublicEstimateResult struct {
	Path                               CalculationPath          `json:"path"`
	ServiceID                          uuid.UUID                `json:"serviceId"`
	ServiceRevision                    int64                    `json:"serviceRevision"`
	Commitment                         Commitment               `json:"commitment"`
	PricingBasis                       PricingCalculationPolicy `json:"pricingBasis"`
	BasePrice                          Money                    `json:"basePrice"`
	BaseEstimatedTurnaroundWorkingDays int64                    `json:"baseEstimatedTurnaroundWorkingDays"`
	AddOnLines                         []CalculatedAddOnLine    `json:"addOnLines"`
	AddOnsSubtotal                     Money                    `json:"addOnsSubtotal"`
	TotalAmount                        Money                    `json:"totalAmount"`
	AdditionalWorkingDays              int64                    `json:"additionalWorkingDays"`
	EstimatedTurnaroundWorkingDays     int64                    `json:"estimatedTurnaroundWorkingDays"`
}

// PolicyChargeSuggestion is a non-authoritative charge suggestion cited to ServicePolicy.
// IncludedInTotal is always false; totals change only via a Designer-confirmed custom item.
type PolicyChargeSuggestion struct {
	SuggestionID     uuid.UUID        `json:"suggestionId"`
	Label            string           `json:"label"`
	Status           SuggestionStatus `json:"status"`
	IncludedInTotal  bool             `json:"includedInTotal"`
	ProposedUnitRule *UnitRule        `json:"proposedUnitRule,omitempty"`
	ProposedQuantity *int64           `json:"proposedQuantity,omitempty"`
	ConfirmedItemID  *uuid.UUID       `json:"confirmedItemId,omitempty"`
	Citations        []Citation       `json:"citations"`
}

// UndocumentedPricingCondition records a cited pricing condition outside structured Service rules.
// It carries no fee or amount fields and never alters totals.
type UndocumentedPricingCondition struct {
	ConditionID uuid.UUID  `json:"conditionId"`
	Summary     string     `json:"summary"`
	Citations   []Citation `json:"citations"`
}

// ConfirmedCustomQuoteItemInput is a Designer-confirmed, commission-only custom Quote item.
// It never mutates the reusable Service catalog.
type ConfirmedCustomQuoteItemInput struct {
	ItemID               uuid.UUID                `json:"itemId"`
	SourceSuggestionID   *uuid.UUID               `json:"sourceSuggestionId,omitempty"`
	Label                string                   `json:"label"`
	UnitRule             UnitRule                 `json:"unitRule"`
	Quantity             int64                    `json:"quantity"`
	AdditionalTurnaround AdditionalTurnaroundRule `json:"additionalTurnaround"`
	ConfirmedByDesigner  bool                     `json:"confirmedByDesigner"`
	CatalogMutation      string                   `json:"catalogMutation"`
	Citations            []Citation               `json:"citations,omitempty"`
}

// ConfirmedCustomQuoteItemLine is the calculated output for a Designer-confirmed custom Quote item.
type ConfirmedCustomQuoteItemLine struct {
	ItemID                       uuid.UUID  `json:"itemId"`
	SourceSuggestionID           *uuid.UUID `json:"sourceSuggestionId,omitempty"`
	Scope                        string     `json:"scope"`
	CatalogMutation              string     `json:"catalogMutation"`
	ConfirmedByDesigner          bool       `json:"confirmedByDesigner"`
	Label                        string     `json:"label"`
	UnitRule                     UnitRule   `json:"unitRule"`
	ResolvedUnitAmount           Money      `json:"resolvedUnitAmount"`
	Quantity                     int64      `json:"quantity"`
	LineAmount                   Money      `json:"lineAmount"`
	AdditionalTurnaroundEnabled  bool       `json:"additionalTurnaroundEnabled"`
	AdditionalWorkingDaysPerUnit int64      `json:"additionalWorkingDaysPerUnit"`
	AdditionalWorkingDays        int64      `json:"additionalWorkingDays"`
	Citations                    []Citation `json:"citations,omitempty"`
}

// AuthorizedQuoteRequest carries the Designer's Quote calculation inputs for a Commission.
type AuthorizedQuoteRequest struct {
	ServiceID       uuid.UUID                       `json:"serviceId"`
	ServiceRevision int64                           `json:"serviceRevision"`
	IntendedUse     string                          `json:"intendedUse,omitempty"`
	Answers         []BriefAnswerInput              `json:"answers"`
	Selections      []BriefAddOnSelection           `json:"selections"`
	CustomItems     []ConfirmedCustomQuoteItemInput `json:"customItems"`
}

// AuthorizedQuoteInput binds Commission and catalog context for CalculateAuthorizedQuote.
type AuthorizedQuoteInput struct {
	CalculationID          uuid.UUID
	CommissionID           uuid.UUID
	BoundServiceRevision   int64
	CurrentCatalogRevision int64
	Request                AuthorizedQuoteRequest
	PolicySuggestions      []PolicyChargeSuggestion
	UndocumentedConditions []UndocumentedPricingCondition
}

// WorkerQuoteRequest carries the scoped worker Quote calculation inputs.
// It structurally omits CustomItems because only a Designer can confirm custom charges.
type WorkerQuoteRequest struct {
	ServiceID       uuid.UUID             `json:"serviceId"`
	ServiceRevision int64                 `json:"serviceRevision"`
	IntendedUse     string                `json:"intendedUse,omitempty"`
	Answers         []BriefAnswerInput    `json:"answers"`
	Selections      []BriefAddOnSelection `json:"selections"`
}

// WorkerQuoteInput binds verified Commission run context for CalculateWorkerQuote.
type WorkerQuoteInput struct {
	CalculationID          uuid.UUID
	CommissionID           uuid.UUID
	BoundServiceRevision   int64
	CurrentCatalogRevision int64
	Request                WorkerQuoteRequest
	PolicySuggestions      []PolicyChargeSuggestion
	UndocumentedConditions []UndocumentedPricingCondition
}

// AuthorizedQuoteResult is the deterministic Quote snapshot returned by Go for authorized and worker paths.
type AuthorizedQuoteResult struct {
	Path                               CalculationPath                `json:"path"`
	CalculationID                      uuid.UUID                      `json:"calculationId"`
	QuoteRef                           QuoteCalculationRef            `json:"quoteRef"`
	CommissionID                       uuid.UUID                      `json:"commissionId"`
	ServiceID                          uuid.UUID                      `json:"serviceId"`
	ServiceRevision                    int64                          `json:"serviceRevision"`
	EffectivePolicyRef                 *ServicePolicySourceRef        `json:"effectivePolicyRef,omitempty"`
	NewerServiceRevisionAvailable      bool                           `json:"newerServiceRevisionAvailable"`
	Commitment                         Commitment                     `json:"commitment"`
	CatalogMutated                     bool                           `json:"catalogMutated"`
	PricingBasis                       PricingCalculationPolicy       `json:"pricingBasis"`
	BasePrice                          Money                          `json:"basePrice"`
	BaseEstimatedTurnaroundWorkingDays int64                          `json:"baseEstimatedTurnaroundWorkingDays"`
	AddOnLines                         []CalculatedAddOnLine          `json:"addOnLines"`
	AddOnsSubtotal                     Money                          `json:"addOnsSubtotal"`
	CustomItems                        []ConfirmedCustomQuoteItemLine `json:"customItems"`
	CustomItemsSubtotal                Money                          `json:"customItemsSubtotal"`
	TotalAmount                        Money                          `json:"totalAmount"`
	AdditionalWorkingDays              int64                          `json:"additionalWorkingDays"`
	EstimatedTurnaroundWorkingDays     int64                          `json:"estimatedTurnaroundWorkingDays"`
	PolicySuggestions                  []PolicyChargeSuggestion       `json:"policySuggestions"`
	UndocumentedConditions             []UndocumentedPricingCondition `json:"undocumentedConditions"`
}
