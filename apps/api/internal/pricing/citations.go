package pricing

import (
	"strconv"
	"strings"
)

// ValidWorkerCalculationValues checks the ranges and currency of the values
// that a worker Quote can provide as calculation evidence.
func (quote *AuthorizedQuoteResult) ValidWorkerCalculationValues() bool {
	if validateMoney(quote.BasePrice) != nil ||
		quote.CustomItemsSubtotal.Amount != 0 ||
		!isSafePositiveInt(quote.BaseEstimatedTurnaroundWorkingDays) ||
		!isSafePositiveInt(quote.EstimatedTurnaroundWorkingDays) ||
		!isSafeNonNegativeInt(quote.AdditionalWorkingDays) {
		return false
	}
	currency := quote.BasePrice.Currency
	for _, money := range []Money{quote.TotalAmount, quote.AddOnsSubtotal, quote.CustomItemsSubtotal} {
		if money.Currency != currency || !isSafeNonNegativeInt(money.Amount) {
			return false
		}
	}
	for _, line := range quote.AddOnLines {
		if line.LineAmount.Currency != currency || !isSafeNonNegativeInt(line.LineAmount.Amount) {
			return false
		}
	}
	return true
}

// HasWorkerCalculationLine reports whether a pointer identifies an allowlisted
// value after the persisted worker Quote has been validated.
func (quote *AuthorizedQuoteResult) HasWorkerCalculationLine(pointer string) bool {
	switch pointer {
	case "/totalAmount", "/addOnsSubtotal", "/customItemsSubtotal", "/estimatedTurnaroundWorkingDays":
		return true
	}
	line, found := strings.CutPrefix(pointer, "/addOnLines/")
	if !found {
		return false
	}
	index, field, _ := strings.Cut(line, "/")
	i, err := strconv.Atoi(index)
	return err == nil && field == "lineAmount" && i >= 0 && i < len(quote.AddOnLines) && strconv.Itoa(i) == index
}
