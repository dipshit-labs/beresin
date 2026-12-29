package pricing

import (
	"fmt"
	"regexp"

	"github.com/google/uuid"
)

var currencyCodePattern = regexp.MustCompile(`^[A-Z]{3}$`)

type linkedChoiceKey struct {
	fieldID  uuid.UUID
	optionID uuid.UUID
}

type indexedOption struct {
	group  AddOnGroup
	option AddOnOption
	order  int
}

type catalogIndex struct {
	byID           map[uuid.UUID]indexedOption
	byLinkedChoice map[linkedChoiceKey]indexedOption
}

// ProjectPublicBasis validates an immutable ServiceBasis and returns its public
// projection containing only client_selectable options and non-empty public groups.
// It omits quote_only options, quote_only-only groups, EffectivePolicyRef, and AgentGuidance.
func ProjectPublicBasis(basis ServiceBasis) (PublicServiceBasis, error) {
	if _, err := indexServiceBasis(basis); err != nil {
		return PublicServiceBasis{}, err
	}
	return projectValidatedPublicBasis(basis), nil
}

func projectValidatedPublicBasis(basis ServiceBasis) PublicServiceBasis {
	groups := make([]PublicAddOnGroup, 0, len(basis.AddOnGroups))
	for _, g := range basis.AddOnGroups {
		opts := make([]PublicAddOnOption, 0, len(g.Options))
		for _, opt := range g.Options {
			if opt.Visibility != VisibilityClientSelectable {
				continue
			}
			opts = append(opts, PublicAddOnOption{
				AddOnID:              opt.AddOnID,
				Label:                opt.Label,
				Description:          opt.Description,
				Visibility:           opt.Visibility,
				UnitRule:             cloneUnitRule(opt.UnitRule),
				DefaultQuantity:      opt.DefaultQuantity,
				MaxQuantity:          opt.MaxQuantity,
				AdditionalTurnaround: cloneTurnaroundRule(opt.AdditionalTurnaround),
				LinkedFormChoice:     clonePtr(opt.LinkedFormChoice),
			})
		}
		if len(opts) == 0 {
			continue
		}
		groups = append(groups, PublicAddOnGroup{
			GroupID:       g.GroupID,
			Label:         g.Label,
			Required:      g.Required,
			SelectionMode: g.SelectionMode,
			Options:       opts,
		})
	}
	return PublicServiceBasis{
		ServiceID:                          basis.ServiceID,
		ServiceRevision:                    basis.ServiceRevision,
		BasePrice:                          basis.BasePrice,
		BaseEstimatedTurnaroundWorkingDays: basis.BaseEstimatedTurnaroundWorkingDays,
		AddOnGroups:                        groups,
	}
}

func indexServiceBasis(basis ServiceBasis) (catalogIndex, error) {
	if basis.ServiceID == uuid.Nil {
		return catalogIndex{}, fmt.Errorf("%w: serviceId is required", ErrInvalidServiceBasis)
	}
	if !isSafePositiveInt(basis.ServiceRevision) {
		return catalogIndex{}, fmt.Errorf("%w: serviceRevision out of safe positive range", ErrInvalidServiceBasis)
	}
	if err := validateMoney(basis.BasePrice); err != nil {
		return catalogIndex{}, fmt.Errorf("%w: basePrice: %v", ErrInvalidServiceBasis, err)
	}
	if !isSafePositiveInt(basis.BaseEstimatedTurnaroundWorkingDays) {
		return catalogIndex{}, fmt.Errorf("%w: baseEstimatedTurnaroundWorkingDays out of safe positive range", ErrInvalidServiceBasis)
	}
	if basis.EffectivePolicyRef != nil {
		ref := basis.EffectivePolicyRef
		if ref.Kind != SourceKindServicePolicy || ref.ID == uuid.Nil || !isSafePositiveInt(ref.Revision) {
			return catalogIndex{}, fmt.Errorf("%w: effectivePolicyRef must reference ServicePolicy with valid id and revision", ErrInvalidServiceBasis)
		}
	}

	seenGroups := make(map[uuid.UUID]struct{}, len(basis.AddOnGroups))
	byID := make(map[uuid.UUID]indexedOption)
	byLinked := make(map[linkedChoiceKey]indexedOption)
	order := 0

	for _, g := range basis.AddOnGroups {
		if g.GroupID == uuid.Nil {
			return catalogIndex{}, fmt.Errorf("%w: groupId is required", ErrInvalidServiceBasis)
		}
		if _, dup := seenGroups[g.GroupID]; dup {
			return catalogIndex{}, fmt.Errorf("%w: duplicate groupId %s", ErrInvalidServiceBasis, g.GroupID)
		}
		seenGroups[g.GroupID] = struct{}{}

		if g.Label == "" {
			return catalogIndex{}, fmt.Errorf("%w: group %s label is required", ErrInvalidServiceBasis, g.GroupID)
		}
		if g.SelectionMode != SelectionModeSingle && g.SelectionMode != SelectionModeMultiple {
			return catalogIndex{}, fmt.Errorf("%w: group %s invalid selectionMode %q", ErrInvalidServiceBasis, g.GroupID, g.SelectionMode)
		}
		if len(g.Options) == 0 {
			return catalogIndex{}, fmt.Errorf("%w: group %s must contain at least one option", ErrInvalidServiceBasis, g.GroupID)
		}

		for _, opt := range g.Options {
			if err := validateCatalogOption(g.GroupID, opt); err != nil {
				return catalogIndex{}, err
			}
			if _, dup := byID[opt.AddOnID]; dup {
				return catalogIndex{}, fmt.Errorf("%w: duplicate addOnId %s", ErrInvalidServiceBasis, opt.AddOnID)
			}
			entry := indexedOption{
				group:  g,
				option: opt,
				order:  order,
			}
			order++
			byID[opt.AddOnID] = entry

			if opt.LinkedFormChoice != nil {
				key := linkedChoiceKey{
					fieldID:  opt.LinkedFormChoice.FieldID,
					optionID: opt.LinkedFormChoice.OptionID,
				}
				if _, dup := byLinked[key]; dup {
					return catalogIndex{}, fmt.Errorf("%w: duplicate linkedFormChoice %s:%s", ErrInvalidServiceBasis, key.fieldID, key.optionID)
				}
				byLinked[key] = entry
			}
		}
	}

	return catalogIndex{
		byID:           byID,
		byLinkedChoice: byLinked,
	}, nil
}

func validateCatalogOption(groupID uuid.UUID, opt AddOnOption) error {
	if opt.AddOnID == uuid.Nil {
		return fmt.Errorf("%w: group %s option addOnId is required", ErrInvalidServiceBasis, groupID)
	}
	if opt.Label == "" {
		return fmt.Errorf("%w: option %s label is required", ErrInvalidServiceBasis, opt.AddOnID)
	}
	if opt.Visibility != VisibilityClientSelectable && opt.Visibility != VisibilityQuoteOnly {
		return fmt.Errorf("%w: option %s invalid visibility %q", ErrInvalidServiceBasis, opt.AddOnID, opt.Visibility)
	}
	if opt.DefaultQuantity != 1 {
		return fmt.Errorf("%w: option %s defaultQuantity must be 1", ErrInvalidServiceBasis, opt.AddOnID)
	}
	if !isSafePositiveInt(opt.MaxQuantity) {
		return fmt.Errorf("%w: option %s maxQuantity out of safe positive range", ErrInvalidServiceBasis, opt.AddOnID)
	}
	if err := validateUnitRule(opt.UnitRule); err != nil {
		return fmt.Errorf("%w: option %s unitRule: %v", ErrInvalidServiceBasis, opt.AddOnID, err)
	}
	if err := validateTurnaroundRule(opt.AdditionalTurnaround); err != nil {
		return fmt.Errorf("%w: option %s additionalTurnaround: %v", ErrInvalidServiceBasis, opt.AddOnID, err)
	}
	if opt.LinkedFormChoice != nil {
		if opt.Visibility == VisibilityQuoteOnly {
			return fmt.Errorf("%w: quote_only option %s cannot define linkedFormChoice", ErrInvalidServiceBasis, opt.AddOnID)
		}
		if opt.LinkedFormChoice.FieldID == uuid.Nil || opt.LinkedFormChoice.OptionID == uuid.Nil {
			return fmt.Errorf("%w: option %s linkedFormChoice requires valid fieldId and optionId", ErrInvalidServiceBasis, opt.AddOnID)
		}
	}
	return nil
}

func validateMoney(m Money) error {
	if !currencyCodePattern.MatchString(m.Currency) {
		return fmt.Errorf("invalid currency %q", m.Currency)
	}
	if !isSafeNonNegativeInt(m.Amount) {
		return fmt.Errorf("amount out of safe range")
	}
	return nil
}

func validateUnitRule(rule UnitRule) error {
	switch rule.Kind {
	case UnitRuleKindFixed:
		if rule.UnitAmount == nil || rule.BasisPoints != nil {
			return fmt.Errorf("fixed rule requires unitAmount and forbids basisPoints")
		}
		return validateMoney(*rule.UnitAmount)
	case UnitRuleKindPercentage:
		if rule.BasisPoints == nil || rule.UnitAmount != nil {
			return fmt.Errorf("percentage rule requires basisPoints and forbids unitAmount")
		}
		if !isSafeNonNegativeInt(*rule.BasisPoints) {
			return fmt.Errorf("basisPoints out of safe range")
		}
		return nil
	default:
		return fmt.Errorf("unsupported unitRule kind %q", rule.Kind)
	}
}

func validateTurnaroundRule(rule AdditionalTurnaroundRule) error {
	if !rule.Enabled {
		if rule.WorkingDaysPerUnit != nil {
			return fmt.Errorf("disabled turnaround forbids workingDaysPerUnit")
		}
		return nil
	}
	if rule.WorkingDaysPerUnit == nil || !isSafePositiveInt(*rule.WorkingDaysPerUnit) {
		return fmt.Errorf("enabled turnaround requires workingDaysPerUnit in [1, %d]", MaxSafeInt)
	}
	return nil
}

func isSafeNonNegativeInt(v int64) bool {
	return v >= 0 && v <= MaxSafeInt
}

func isSafePositiveInt(v int64) bool {
	return v >= 1 && v <= MaxSafeInt
}
