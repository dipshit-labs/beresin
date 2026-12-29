package pricing

import (
	"math/bits"
	"net/http"
)

const (
	basisPointsDenominator uint64 = 10000
	halfUpRoundingOffset   uint64 = 5000
)

type computedLine struct {
	resolvedUnitAmount           Money
	lineAmount                   Money
	additionalTurnaroundEnabled  bool
	additionalWorkingDaysPerUnit int64
	additionalWorkingDays        int64
}

func computeLine(baseAmount int64, rule UnitRule, quantity int64, turnaround AdditionalTurnaroundRule, currency string) (computedLine, error) {
	if !isSafeNonNegativeInt(baseAmount) || !isSafePositiveInt(quantity) {
		return computedLine{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
	}

	var unitAmount int64
	switch rule.Kind {
	case UnitRuleKindFixed:
		if rule.UnitAmount == nil {
			return computedLine{}, invalidRequestErr("", "Fixed unit rule requires unitAmount.")
		}
		if rule.UnitAmount.Currency != currency {
			return computedLine{}, newProblemError(http.StatusUnprocessableEntity, CodeCurrencyMismatch)
		}
		if !isSafeNonNegativeInt(rule.UnitAmount.Amount) {
			return computedLine{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
		}
		unitAmount = rule.UnitAmount.Amount
	case UnitRuleKindPercentage:
		if rule.BasisPoints == nil || !isSafeNonNegativeInt(*rule.BasisPoints) {
			return computedLine{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
		}
		unit, ok := computePercentageUnit(baseAmount, *rule.BasisPoints)
		if !ok {
			return computedLine{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
		}
		unitAmount = unit
	default:
		return computedLine{}, invalidRequestErr("", "Unsupported unit rule kind.")
	}

	lineAmount, ok := checkedMulSafe(unitAmount, quantity)
	if !ok {
		return computedLine{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
	}

	var daysPerUnit int64
	var totalDays int64
	if turnaround.Enabled {
		if turnaround.WorkingDaysPerUnit == nil || !isSafePositiveInt(*turnaround.WorkingDaysPerUnit) {
			return computedLine{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
		}
		daysPerUnit = *turnaround.WorkingDaysPerUnit
		var okDays bool
		totalDays, okDays = checkedMulSafe(daysPerUnit, quantity)
		if !okDays {
			return computedLine{}, newProblemError(http.StatusUnprocessableEntity, CodePricingCalculationOverflow)
		}
	}

	return computedLine{
		resolvedUnitAmount:           Money{Currency: currency, Amount: unitAmount},
		lineAmount:                   Money{Currency: currency, Amount: lineAmount},
		additionalTurnaroundEnabled:  turnaround.Enabled,
		additionalWorkingDaysPerUnit: daysPerUnit,
		additionalWorkingDays:        totalDays,
	}, nil
}

// computePercentageUnit calculates floor((baseAmount * basisPoints + 5000) / 10000)
// using checked integer arithmetic, verifying both product and rounding numerator
// stay within [0, MaxSafeInt].
func computePercentageUnit(baseAmount, basisPoints int64) (int64, bool) {
	if !isSafeNonNegativeInt(baseAmount) || !isSafeNonNegativeInt(basisPoints) {
		return 0, false
	}
	hi, product := bits.Mul64(uint64(baseAmount), uint64(basisPoints))
	if hi != 0 || product > uint64(MaxSafeInt) {
		return 0, false
	}
	numerator := product + halfUpRoundingOffset
	if numerator > uint64(MaxSafeInt) {
		return 0, false
	}
	unit := numerator / basisPointsDenominator
	if unit > uint64(MaxSafeInt) {
		return 0, false
	}
	return int64(unit), true
}

func checkedMulSafe(a, b int64) (int64, bool) {
	if !isSafeNonNegativeInt(a) || !isSafeNonNegativeInt(b) {
		return 0, false
	}
	hi, prod := bits.Mul64(uint64(a), uint64(b))
	if hi != 0 || prod > uint64(MaxSafeInt) {
		return 0, false
	}
	return int64(prod), true
}

func checkedAddSafe(a, b int64) (int64, bool) {
	if !isSafeNonNegativeInt(a) || !isSafeNonNegativeInt(b) {
		return 0, false
	}
	if b > MaxSafeInt-a {
		return 0, false
	}
	return a + b, true
}
