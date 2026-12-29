package scheduling

import (
	"fmt"
	"time"

	"github.com/google/uuid"
)

type parsedWorkloadItem struct {
	kind                WorkloadItemKind
	itemID              uuid.UUID
	commissionID        *uuid.UUID
	status              string
	convertedFromHoldID *uuid.UUID
	expiresAt           time.Time
	ranges              []dateRange
}

type workloadIndex struct {
	projectsByDate map[calendarDate]int64
	holdsByDate    map[calendarDate]int64
	externalByDate map[calendarDate]int64
}

func parseWorkloadItems(items []WorkloadItem, loc *time.Location) ([]parsedWorkloadItem, error) {
	parsed := make([]parsedWorkloadItem, 0, len(items))
	for _, item := range items {
		if item.ItemID == uuid.Nil {
			return nil, fmt.Errorf("%w: workload item missing itemId", ErrInvalidWorkspaceBasis)
		}
		switch item.ItemKind {
		case WorkloadKindProject:
			if item.CommissionID == nil || *item.CommissionID == uuid.Nil {
				return nil, fmt.Errorf("%w: project workload item %s missing commissionId", ErrInvalidWorkspaceBasis, item.ItemID)
			}
			switch ProjectStatus(item.Status) {
			case ProjectStatusToDo, ProjectStatusInProgress, ProjectStatusInReview, ProjectStatusCompleted:
			default:
				return nil, fmt.Errorf("%w: project workload item %s has invalid status %q", ErrInvalidWorkspaceBasis, item.ItemID, item.Status)
			}
			if item.ConvertedFromHoldID != nil && *item.ConvertedFromHoldID == uuid.Nil {
				return nil, fmt.Errorf("%w: project workload item %s has nil convertedFromHoldId", ErrInvalidWorkspaceBasis, item.ItemID)
			}
			var agreedRange *dateRange
			if item.AgreementDates != nil {
				dr, ok := parseCalendarDateRange(item.AgreementDates.StartDate, item.AgreementDates.DeliveryDate)
				if !ok {
					return nil, fmt.Errorf("%w: project workload item %s has invalid agreementDates", ErrInvalidWorkspaceBasis, item.ItemID)
				}
				agreedRange = &dr
			}
			var ranges []dateRange
			if len(item.WorkSchedule) > 0 {
				ranges = make([]dateRange, 0, len(item.WorkSchedule))
				for _, iv := range item.WorkSchedule {
					dr, ok := projectIntervalToDateRange(iv, loc)
					if !ok {
						return nil, fmt.Errorf("%w: project workload item %s has invalid workSchedule interval", ErrInvalidWorkspaceBasis, item.ItemID)
					}
					ranges = append(ranges, dr)
				}
			} else if agreedRange != nil {
				ranges = []dateRange{*agreedRange}
			}
			parsed = append(parsed, parsedWorkloadItem{
				kind:                WorkloadKindProject,
				itemID:              item.ItemID,
				commissionID:        item.CommissionID,
				status:              item.Status,
				convertedFromHoldID: item.ConvertedFromHoldID,
				ranges:              ranges,
			})
		case WorkloadKindHold:
			if item.CommissionID == nil || *item.CommissionID == uuid.Nil {
				return nil, fmt.Errorf("%w: hold workload item %s missing commissionId", ErrInvalidWorkspaceBasis, item.ItemID)
			}
			if item.ProposalVersionID == nil || *item.ProposalVersionID == uuid.Nil {
				return nil, fmt.Errorf("%w: hold workload item %s missing proposalVersionId", ErrInvalidWorkspaceBasis, item.ItemID)
			}
			switch HoldStatus(item.Status) {
			case HoldStatusActive, HoldStatusLocked, HoldStatusReleased:
			default:
				return nil, fmt.Errorf("%w: hold workload item %s has invalid status %q", ErrInvalidWorkspaceBasis, item.ItemID, item.Status)
			}
			dr, ok := parseCalendarDateRange(item.StartDate, item.DeliveryDate)
			if !ok {
				return nil, fmt.Errorf("%w: hold workload item %s has invalid date range", ErrInvalidWorkspaceBasis, item.ItemID)
			}
			expiresAt, ok := parseRFC3339Timestamp(item.ExpiresAt)
			if !ok {
				return nil, fmt.Errorf("%w: hold workload item %s has invalid expiresAt", ErrInvalidWorkspaceBasis, item.ItemID)
			}
			parsed = append(parsed, parsedWorkloadItem{
				kind:         WorkloadKindHold,
				itemID:       item.ItemID,
				commissionID: item.CommissionID,
				status:       item.Status,
				expiresAt:    expiresAt,
				ranges:       []dateRange{dr},
			})
		case WorkloadKindExternalWork, WorkloadKindReminder:
			if len(item.Periods) == 0 {
				return nil, fmt.Errorf("%w: %s workload item %s missing periods", ErrInvalidWorkspaceBasis, item.ItemKind, item.ItemID)
			}
			ranges := make([]dateRange, 0, len(item.Periods))
			for _, iv := range item.Periods {
				dr, ok := projectIntervalToDateRange(iv, loc)
				if !ok {
					return nil, fmt.Errorf("%w: %s workload item %s has invalid period", ErrInvalidWorkspaceBasis, item.ItemKind, item.ItemID)
				}
				ranges = append(ranges, dr)
			}
			parsed = append(parsed, parsedWorkloadItem{
				kind:   item.ItemKind,
				itemID: item.ItemID,
				ranges: ranges,
			})
		default:
			return nil, fmt.Errorf("%w: unknown workload itemKind %q", ErrInvalidWorkspaceBasis, item.ItemKind)
		}
	}
	return parsed, nil
}

func countDistinctByDate(datesByID map[uuid.UUID]map[calendarDate]struct{}) map[calendarDate]int64 {
	counts := make(map[calendarDate]int64)
	for _, dateSet := range datesByID {
		for d := range dateSet {
			counts[d]++
		}
	}
	return counts
}

func buildEffectiveWorkloadIndex(
	items []parsedWorkloadItem,
	commissionID uuid.UUID,
	projectionOrigin ProjectionOrigin,
	replacingItemID *uuid.UUID,
	evaluatedAt time.Time,
	bounds dateRange,
) workloadIndex {
	convertedHoldIDs := make(map[uuid.UUID]struct{})
	activeProjectCommissionIDs := make(map[uuid.UUID]struct{})
	for _, item := range items {
		if item.kind != WorkloadKindProject {
			continue
		}
		if item.convertedFromHoldID != nil {
			convertedHoldIDs[*item.convertedFromHoldID] = struct{}{}
		}
		if ProjectStatus(item.status) != ProjectStatusCompleted && item.commissionID != nil {
			activeProjectCommissionIDs[*item.commissionID] = struct{}{}
		}
	}

	projectsByID := make(map[uuid.UUID]map[calendarDate]struct{})
	holdsByID := make(map[uuid.UUID]map[calendarDate]struct{})
	externalByID := make(map[uuid.UUID]map[calendarDate]struct{})

	addRanges := func(byID map[uuid.UUID]map[calendarDate]struct{}, itemID uuid.UUID, ranges []dateRange) {
		for _, dr := range ranges {
			start := max(dr.start, bounds.start)
			end := min(dr.end, bounds.end)
			if end < start {
				continue
			}
			dateSet, ok := byID[itemID]
			if !ok {
				dateSet = make(map[calendarDate]struct{})
				byID[itemID] = dateSet
			}
			for d := start; d <= end; d++ {
				dateSet[d] = struct{}{}
			}
		}
	}

	for _, item := range items {
		if item.kind == WorkloadKindReminder {
			continue
		}
		if replacingItemID != nil && item.itemID == *replacingItemID {
			continue
		}

		switch item.kind {
		case WorkloadKindProject:
			if ProjectStatus(item.status) == ProjectStatusCompleted {
				continue
			}
			if projectionOrigin == ProjectionOriginAgreedStart && *item.commissionID == commissionID {
				continue
			}
			addRanges(projectsByID, item.itemID, item.ranges)
		case WorkloadKindHold:
			if HoldStatus(item.status) != HoldStatusActive {
				continue
			}
			if !item.expiresAt.After(evaluatedAt) {
				continue
			}
			if *item.commissionID == commissionID {
				continue
			}
			if _, converted := convertedHoldIDs[item.itemID]; converted {
				continue
			}
			if _, hasActiveProject := activeProjectCommissionIDs[*item.commissionID]; hasActiveProject {
				continue
			}
			addRanges(holdsByID, item.itemID, item.ranges)
		case WorkloadKindExternalWork:
			addRanges(externalByID, item.itemID, item.ranges)
		}
	}

	return workloadIndex{
		projectsByDate: countDistinctByDate(projectsByID),
		holdsByDate:    countDistinctByDate(holdsByID),
		externalByDate: countDistinctByDate(externalByID),
	}
}
