package scheduling

import (
	"strconv"
	"strings"
)

// HasCalculationLine reports whether pointer identifies an allowlisted,
// existing calculation value inside this redacted AuthorizedScheduleResult
// snapshot for messaging v2 CalculationLine Citations.
//
// It intentionally excludes envelope/identity metadata (such as /quoteRef,
// /commissionId, /calculationId, /path, /scheduleRef, and /schedulingPolicy),
// whole-object or object-array dumps, omitted optional fields, non-canonical
// array indices, and AgreementDates.
func (r *AuthorizedScheduleResult) HasCalculationLine(pointer string) bool {
	if r == nil || !strings.HasPrefix(pointer, "/") || len(pointer) < 2 {
		return false
	}
	segments := strings.Split(pointer[1:], "/")
	for _, seg := range segments {
		if seg == "" || strings.Contains(seg, "~") {
			return false
		}
	}

	switch segments[0] {
	case "turnaround":
		return hasTurnaroundLine(r.Turnaround, segments[1:])
	case "dates":
		return hasDatesLine(r.Dates, segments[1:])
	case "deadlineAssessment":
		return hasDeadlineAssessmentLine(r.DeadlineAssessment, segments[1:])
	case "capacity":
		return hasCapacityLine(r.Capacity, segments[1:])
	case "alternatives":
		return hasAlternativesLine(r.Alternatives, segments[1:])
	default:
		return false
	}
}

func parseCanonicalIndex(segment string, length int) (int, bool) {
	if segment == "" || (len(segment) > 1 && segment[0] == '0') {
		return 0, false
	}
	idx, err := strconv.Atoi(segment)
	if err != nil || idx < 0 || idx >= length || strconv.Itoa(idx) != segment {
		return 0, false
	}
	return idx, true
}

func hasTurnaroundLine(t TurnaroundProjection, rest []string) bool {
	switch len(rest) {
	case 1:
		switch rest[0] {
		case "estimatedTurnaroundWorkingDays":
			return t.EstimatedTurnaroundWorkingDays >= 1
		case "projectionOrigin":
			return t.ProjectionOrigin != ""
		case "projectionStartDate":
			return t.ProjectionStartDate != ""
		case "startDateCountedAsDayOne":
			return true
		case "firstWorkingDate":
			return t.FirstWorkingDate != ""
		case "projectedDeliveryDate":
			return t.ProjectedDeliveryDate != ""
		case "countedWorkingDays":
			return t.CountedWorkingDays >= 1
		case "partialWorkingDaysCount":
			return t.PartialWorkingDaysCount >= 0
		case "partialWorkingDates", "skippedUnavailableDates":
			return true
		default:
			return false
		}
	case 2:
		switch rest[0] {
		case "partialWorkingDates":
			_, ok := parseCanonicalIndex(rest[1], len(t.PartialWorkingDates))
			return ok
		case "skippedUnavailableDates":
			_, ok := parseCanonicalIndex(rest[1], len(t.SkippedUnavailableDates))
			return ok
		default:
			return false
		}
	default:
		return false
	}
}

func hasDatesLine(d DistinctDates, rest []string) bool {
	switch len(rest) {
	case 1:
		switch rest[0] {
		case "clientPreferredDeadline":
			return d.ClientPreferredDeadline != nil && *d.ClientPreferredDeadline != ""
		case "proposedStartDate":
			return d.ProposedStartDate != nil && *d.ProposedStartDate != ""
		case "proposedDeliveryDate":
			return d.ProposedDeliveryDate != nil && *d.ProposedDeliveryDate != ""
		case "projectedDeliveryDate":
			return d.ProjectedDeliveryDate != ""
		case "earliestFeasibleDeliveryDate":
			return true
		default:
			return false
		}
	case 2:
		if rest[0] != "evaluatedRange" {
			return false
		}
		switch rest[1] {
		case "startDate":
			return d.EvaluatedRange.StartDate != ""
		case "endDate":
			return d.EvaluatedRange.EndDate != ""
		default:
			return false
		}
	default:
		return false
	}
}

func hasDeadlineAssessmentLine(da DeadlineAssessment, rest []string) bool {
	switch len(rest) {
	case 1:
		switch rest[0] {
		case "hasDeadlineConflict", "conflicts":
			return true
		case "preferredDeadlineMetByProjectedDelivery":
			return da.PreferredDeadlineMetByProjectedDelivery != nil
		case "preferredDeadlineMetByProposedDelivery":
			return da.PreferredDeadlineMetByProposedDelivery != nil
		default:
			return false
		}
	case 2:
		if rest[0] != "conflicts" {
			return false
		}
		_, ok := parseCanonicalIndex(rest[1], len(da.Conflicts))
		return ok
	default:
		return false
	}
}

func hasCapacityLine(cap CapacityAssessment, rest []string) bool {
	switch len(rest) {
	case 1:
		switch rest[0] {
		case "softLimit", "warningsEnabled", "busiestDates", "exceedsSoftLimit", "confirmationRequired":
			return true
		case "peakCount":
			return cap.PeakCount >= 1
		case "riskState":
			return cap.RiskState != ""
		default:
			return false
		}
	case 2:
		if rest[0] != "busiestDates" {
			return false
		}
		_, ok := parseCanonicalIndex(rest[1], len(cap.BusiestDates))
		return ok
	case 3:
		if rest[0] != "dailyBreakdown" {
			return false
		}
		idx, ok := parseCanonicalIndex(rest[1], len(cap.DailyBreakdown))
		if !ok {
			return false
		}
		day := cap.DailyBreakdown[idx]
		switch rest[2] {
		case "date":
			return day.Date != ""
		case "workingDayState":
			return day.WorkingDayState != ""
		case "proposedWorkCount", "activeProjectCount", "validHoldCount", "externalWorkCount", "totalCount", "exceedsSoftLimit":
			return true
		default:
			return false
		}
	default:
		return false
	}
}

func hasAlternativesLine(alt AlternativeSearchResult, rest []string) bool {
	switch len(rest) {
	case 1:
		switch rest[0] {
		case "searchWindowStartDate":
			return alt.SearchWindowStartDate != ""
		case "searchWindowEndDate":
			return alt.SearchWindowEndDate != ""
		case "searchWindowCalendarDays":
			return alt.SearchWindowCalendarDays > 0
		case "maxAlternatives":
			return alt.MaxAlternatives > 0
		case "outcome":
			return alt.Outcome != ""
		default:
			return false
		}
	case 3:
		if rest[0] != "items" {
			return false
		}
		idx, ok := parseCanonicalIndex(rest[1], len(alt.Items))
		if !ok {
			return false
		}
		item := alt.Items[idx]
		switch rest[2] {
		case "startDate":
			return item.StartDate != ""
		case "deliveryDate":
			return item.DeliveryDate != ""
		case "peakCount":
			return item.PeakCount >= 1
		case "partialWorkingDaysCount":
			return item.PartialWorkingDaysCount >= 0
		case "busiestDates", "partialWorkingDates":
			return true
		case "meetsPreferredDeadline":
			return item.MeetsPreferredDeadline != nil
		default:
			return false
		}
	case 4:
		if rest[0] != "items" {
			return false
		}
		idx, ok := parseCanonicalIndex(rest[1], len(alt.Items))
		if !ok {
			return false
		}
		item := alt.Items[idx]
		switch rest[2] {
		case "busiestDates":
			_, ok := parseCanonicalIndex(rest[3], len(item.BusiestDates))
			return ok
		case "partialWorkingDates":
			_, ok := parseCanonicalIndex(rest[3], len(item.PartialWorkingDates))
			return ok
		default:
			return false
		}
	default:
		return false
	}
}
