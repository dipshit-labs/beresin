package scheduling_test

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/scheduling"
)

func TestAuthorizedScheduleResult_HasCalculationLine(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)
	now := time.Date(2027, 1, 4, 2, 0, 0, 0, time.UTC)

	t.Run("accepts all canonical conformance pointers and nested lines on an over-capacity snapshot with conflicts and partial alternatives", func(t *testing.T) {
		t.Parallel()
		basis := scheduling.WorkspaceBasis{
			WorkspaceID:  fx.IDs.WorkspaceID,
			TimeZone:     "Asia/Jakarta",
			WorkingHours: fx.WorkingHoursPresets["monToFriJakarta"],
			CalendarExceptions: []scheduling.Interval{
				{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-01-05T12:00:00+07:00", EndsAt: "2027-01-05T13:00:00+07:00"},
				{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-06", EndDate: "2027-01-06"},
				{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-01-12T12:00:00+07:00", EndsAt: "2027-01-12T13:00:00+07:00"},
			},
			CapacitySoftLimit: ptr(int64(2)),
			WorkloadItems: []scheduling.WorkloadItem{
				{
					ItemKind: scheduling.WorkloadKindExternalWork,
					ItemID:   uuid.New(),
					Periods:  []scheduling.Interval{{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-07", EndDate: "2027-01-08"}},
				},
				{
					ItemKind: scheduling.WorkloadKindExternalWork,
					ItemID:   uuid.New(),
					Periods:  []scheduling.Interval{{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-07", EndDate: "2027-01-07"}},
				},
			},
		}

		res, err := scheduling.CalculateWorkerSchedule(basis, scheduling.WorkerScheduleInput{
			CalculationID: fx.IDs.ScheduleCalculationIDSnapshot,
			Commission: scheduling.CommissionContext{
				CommissionID:            fx.IDs.CommissionID,
				Status:                  scheduling.CommissionStatusOpen,
				ClientPreferredDeadline: ptr("2027-01-07"),
			},
			Request: scheduling.WorkerScheduleRequest{
				ProposedStartDate:              "2027-01-04",
				ProposedDeliveryDate:           ptr("2027-01-08"),
				EstimatedTurnaroundWorkingDays: 4,
			},
		}, now)
		require.NoError(t, err)
		require.NotEmpty(t, res.DeadlineAssessment.Conflicts)
		require.NotEmpty(t, res.Alternatives.Items)
		require.NotEmpty(t, res.Alternatives.Items[0].PartialWorkingDates)

		for _, pointer := range fx.AuthorityAndReplay.CitationPointers {
			assert.True(t, res.HasCalculationLine(pointer), "canonical pointer %s must resolve", pointer)
		}

		extraValid := []string{
			"/turnaround/projectionOrigin",
			"/turnaround/projectionStartDate",
			"/turnaround/startDateCountedAsDayOne",
			"/turnaround/firstWorkingDate",
			"/turnaround/projectedDeliveryDate",
			"/turnaround/countedWorkingDays",
			"/turnaround/partialWorkingDates",
			"/turnaround/partialWorkingDates/0",
			"/turnaround/skippedUnavailableDates",
			"/turnaround/skippedUnavailableDates/0",
			"/dates/clientPreferredDeadline",
			"/dates/proposedStartDate",
			"/dates/proposedDeliveryDate",
			"/dates/evaluatedRange/startDate",
			"/dates/evaluatedRange/endDate",
			"/deadlineAssessment/hasDeadlineConflict",
			"/deadlineAssessment/conflicts",
			"/deadlineAssessment/conflicts/0",
			"/deadlineAssessment/preferredDeadlineMetByProjectedDelivery",
			"/deadlineAssessment/preferredDeadlineMetByProposedDelivery",
			"/capacity/warningsEnabled",
			"/capacity/busiestDates/0",
			"/capacity/exceedsSoftLimit",
			"/capacity/confirmationRequired",
			"/capacity/dailyBreakdown/0/date",
			"/capacity/dailyBreakdown/0/workingDayState",
			"/capacity/dailyBreakdown/0/proposedWorkCount",
			"/capacity/dailyBreakdown/0/activeProjectCount",
			"/capacity/dailyBreakdown/0/validHoldCount",
			"/capacity/dailyBreakdown/0/externalWorkCount",
			"/capacity/dailyBreakdown/0/exceedsSoftLimit",
			"/alternatives/searchWindowStartDate",
			"/alternatives/searchWindowEndDate",
			"/alternatives/searchWindowCalendarDays",
			"/alternatives/maxAlternatives",
			"/alternatives/items/0/startDate",
			"/alternatives/items/0/deliveryDate",
			"/alternatives/items/0/peakCount",
			"/alternatives/items/0/busiestDates",
			"/alternatives/items/0/busiestDates/0",
			"/alternatives/items/0/partialWorkingDaysCount",
			"/alternatives/items/0/partialWorkingDates",
			"/alternatives/items/0/partialWorkingDates/0",
			"/alternatives/items/0/meetsPreferredDeadline",
		}
		for _, pointer := range extraValid {
			assert.True(t, res.HasCalculationLine(pointer), "pointer %s must resolve", pointer)
		}
	})

	t.Run("accepts nullable softLimit and earliestFeasibleDeliveryDate while rejecting omitted optional fields, metadata, dumps, out-of-bounds, and malformed pointers", func(t *testing.T) {
		t.Parallel()
		basis := scheduling.WorkspaceBasis{
			WorkspaceID:       fx.IDs.WorkspaceID,
			TimeZone:          "Asia/Jakarta",
			WorkingHours:      fx.WorkingHoursPresets["monToFriJakarta"],
			CapacitySoftLimit: nil,
		}
		res, err := scheduling.CalculateWorkerSchedule(basis, scheduling.WorkerScheduleInput{
			CalculationID: fx.IDs.ScheduleCalculationIDBase,
			Commission: scheduling.CommissionContext{
				CommissionID: fx.IDs.CommissionID,
				Status:       scheduling.CommissionStatusOpen,
			},
			Request: scheduling.WorkerScheduleRequest{
				ProposedStartDate:              "2027-01-04",
				EstimatedTurnaroundWorkingDays: 3,
			},
		}, now)
		require.NoError(t, err)
		require.Nil(t, res.Capacity.SoftLimit)
		require.Nil(t, res.Dates.ProposedDeliveryDate)
		require.Nil(t, res.Dates.ClientPreferredDeadline)
		require.Empty(t, res.Alternatives.Items)
		require.Empty(t, res.Turnaround.PartialWorkingDates)

		assert.True(t, res.HasCalculationLine("/capacity/softLimit"))
		assert.True(t, res.HasCalculationLine("/dates/earliestFeasibleDeliveryDate"))

		var nilResult *scheduling.AuthorizedScheduleResult
		assert.False(t, nilResult.HasCalculationLine("/capacity/peakCount"))

		rejected := []struct {
			name    string
			pointer string
		}{
			{name: "empty pointer", pointer: ""},
			{name: "root slash", pointer: "/"},
			{name: "missing leading slash", pointer: "capacity/peakCount"},
			{name: "quote pointer totalAmount", pointer: "/totalAmount"},
			{name: "quote line pointer", pointer: "/lines/0/totalAmount"},
			{name: "nonexistent capacity field", pointer: "/capacity/nonexistent"},
			{name: "metadata quoteRef", pointer: "/quoteRef"},
			{name: "metadata quoteRef id", pointer: "/quoteRef/id"},
			{name: "metadata commissionId", pointer: "/commissionId"},
			{name: "metadata calculationId", pointer: "/calculationId"},
			{name: "metadata path", pointer: "/path"},
			{name: "metadata scheduleRef", pointer: "/scheduleRef"},
			{name: "metadata schedulingPolicy", pointer: "/schedulingPolicy"},
			{name: "metadata timeZone", pointer: "/timeZone"},
			{name: "whole capacity object", pointer: "/capacity"},
			{name: "whole dates object", pointer: "/dates"},
			{name: "whole evaluatedRange object", pointer: "/dates/evaluatedRange"},
			{name: "whole dailyBreakdown array", pointer: "/capacity/dailyBreakdown"},
			{name: "whole dailyBreakdown element", pointer: "/capacity/dailyBreakdown/0"},
			{name: "whole alternatives items array", pointer: "/alternatives/items"},
			{name: "omitted proposedDeliveryDate", pointer: "/dates/proposedDeliveryDate"},
			{name: "omitted clientPreferredDeadline", pointer: "/dates/clientPreferredDeadline"},
			{name: "omitted preferredDeadlineMetByProjectedDelivery", pointer: "/deadlineAssessment/preferredDeadlineMetByProjectedDelivery"},
			{name: "omitted preferredDeadlineMetByProposedDelivery", pointer: "/deadlineAssessment/preferredDeadlineMetByProposedDelivery"},
			{name: "disallowed agreementDates", pointer: "/dates/agreementDates/startDate"},
			{name: "out-of-range dailyBreakdown index", pointer: "/capacity/dailyBreakdown/99/totalCount"},
			{name: "out-of-range busiestDates index", pointer: "/capacity/busiestDates/99"},
			{name: "out-of-range empty alternatives item", pointer: "/alternatives/items/0/deliveryDate"},
			{name: "out-of-range empty partialWorkingDates", pointer: "/turnaround/partialWorkingDates/0"},
			{name: "out-of-range empty conflicts", pointer: "/deadlineAssessment/conflicts/0"},
			{name: "leading zero index 00", pointer: "/capacity/dailyBreakdown/00/totalCount"},
			{name: "leading zero index 01", pointer: "/capacity/dailyBreakdown/01/totalCount"},
			{name: "negative index", pointer: "/capacity/dailyBreakdown/-1/totalCount"},
			{name: "RFC6901 append dash index", pointer: "/capacity/dailyBreakdown/-/totalCount"},
			{name: "trailing slash", pointer: "/capacity/peakCount/"},
			{name: "escaped tilde segment", pointer: "/capacity/peak~0Count"},
		}

		for _, tc := range rejected {
			t.Run(tc.name, func(t *testing.T) {
				t.Parallel()
				assert.False(t, res.HasCalculationLine(tc.pointer), "pointer %q must be rejected", tc.pointer)
			})
		}
	})
}
