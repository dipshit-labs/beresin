package scheduling_test

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.yaml.in/yaml/v3"

	"github.com/dipshit-labs/beresin/apps/api/internal/scheduling"
)

type rawWorkspaceFixture struct {
	WorkspaceID        uuid.UUID                  `json:"workspaceId"`
	TimeZone           string                     `json:"timeZone"`
	EvaluatedAt        string                     `json:"evaluatedAt"`
	WorkingHoursPreset string                     `json:"workingHoursPreset"`
	WorkingHours       []scheduling.WorkingPeriod `json:"workingHours"`
	CalendarExceptions []scheduling.Interval      `json:"calendarExceptions"`
	CapacitySoftLimit  *int64                     `json:"capacitySoftLimit"`
	WorkloadItems      []scheduling.WorkloadItem  `json:"workloadItems"`
}

type expectedDailyTotalFixture struct {
	WorkingDayState    scheduling.WorkingDayState `json:"workingDayState"`
	ActiveProjectCount int64                      `json:"activeProjectCount"`
	ExternalWorkCount  int64                      `json:"externalWorkCount"`
	ValidHoldCount     int64                      `json:"validHoldCount"`
	TotalCount         int64                      `json:"totalCount"`
}

type domainRejectionFixture struct {
	ID                         string                                `json:"id"`
	ExpectedStatus             int                                   `json:"expectedStatus"`
	ExpectedCode               string                                `json:"expectedCode"`
	Request                    *scheduling.AuthorizedScheduleRequest `json:"request,omitempty"`
	TimeZoneOverride           *string                               `json:"timeZoneOverride,omitempty"`
	WorkingHoursOverride       []scheduling.WorkingPeriod            `json:"workingHoursOverride,omitempty"`
	CalendarExceptionsOverride []scheduling.Interval                 `json:"calendarExceptionsOverride,omitempty"`
}

type conformanceFixtures struct {
	Policy scheduling.CalculationPolicy `json:"policy"`
	IDs    struct {
		WorkspaceID                   uuid.UUID `json:"workspaceId"`
		ForeignWorkspaceID            uuid.UUID `json:"foreignWorkspaceId"`
		CommissionID                  uuid.UUID `json:"commissionId"`
		OtherCommissionAId            uuid.UUID `json:"otherCommissionAId"`
		OtherCommissionBId            uuid.UUID `json:"otherCommissionBId"`
		OtherCommissionCId            uuid.UUID `json:"otherCommissionCId"`
		OtherCommissionHoldID         uuid.UUID `json:"otherCommissionHoldId"`
		ForeignCommissionID           uuid.UUID `json:"foreignCommissionId"`
		ServiceID                     uuid.UUID `json:"serviceId"`
		QuoteCalculationID            uuid.UUID `json:"quoteCalculationId"`
		ForeignQuoteCalculationID     uuid.UUID `json:"foreignQuoteCalculationId"`
		ScheduleCalculationIDBase     uuid.UUID `json:"scheduleCalculationIdBase"`
		ScheduleCalculationIDHold     uuid.UUID `json:"scheduleCalculationIdHold"`
		ScheduleCalculationIDSnapshot uuid.UUID `json:"scheduleCalculationIdSnapshot"`
		ScheduleCalculationIDPost     uuid.UUID `json:"scheduleCalculationIdPostChange"`
	} `json:"ids"`
	WorkingHoursPresets map[string][]scheduling.WorkingPeriod `json:"workingHoursPresets"`
	QuoteSnapshots      map[string]scheduling.QuoteSnapshot   `json:"quoteSnapshots"`
	PeakVsRangeOverlap  struct {
		CommissionContext  scheduling.CommissionContext         `json:"commissionContext"`
		BaseWorkspace      rawWorkspaceFixture                  `json:"baseWorkspace"`
		ValidHoldItem      scheduling.WorkloadItem              `json:"validHoldItem"`
		ExtraExternalWork  scheduling.WorkloadItem              `json:"extraExternalWorkOnJan8"`
		AuthorizedRequest  scheduling.AuthorizedScheduleRequest `json:"authorizedRequest"`
		ExpectedSequential struct {
			ProjectedDeliveryDate        string                              `json:"projectedDeliveryDate"`
			EarliestFeasibleDeliveryDate string                              `json:"earliestFeasibleDeliveryDate"`
			StartDateCountedAsDayOne     bool                                `json:"startDateCountedAsDayOne"`
			PeakCount                    int64                               `json:"peakCount"`
			BusiestDatesCount            int                                 `json:"busiestDatesCount"`
			ExceedsSoftLimit             bool                                `json:"exceedsSoftLimit"`
			RiskState                    scheduling.CapacityRiskState        `json:"riskState"`
			ConfirmationRequired         bool                                `json:"confirmationRequired"`
			AlternativesOutcome          scheduling.AlternativeSearchOutcome `json:"alternativesOutcome"`
		} `json:"expectedSequentialOnly"`
		ExpectedWithValidHold struct {
			ProjectedDeliveryDate        string                              `json:"projectedDeliveryDate"`
			EarliestFeasibleDeliveryDate string                              `json:"earliestFeasibleDeliveryDate"`
			PeakCount                    int64                               `json:"peakCount"`
			BusiestDates                 []string                            `json:"busiestDates"`
			ExceedsSoftLimit             bool                                `json:"exceedsSoftLimit"`
			RiskState                    scheduling.CapacityRiskState        `json:"riskState"`
			ConfirmationRequired         bool                                `json:"confirmationRequired"`
			AlternativesOutcome          scheduling.AlternativeSearchOutcome `json:"alternativesOutcome"`
			Alternatives                 []struct {
				StartDate              string `json:"startDate"`
				DeliveryDate           string `json:"deliveryDate"`
				PeakCount              int64  `json:"peakCount"`
				MeetsPreferredDeadline bool   `json:"meetsPreferredDeadline"`
			} `json:"alternatives"`
			SearchWindowStartDate string `json:"searchWindowStartDate"`
			SearchWindowEndDate   string `json:"searchWindowEndDate"`
		} `json:"expectedWithValidHold"`
	} `json:"peakVsRangeOverlap"`
	CalendarAndDistinctDates struct {
		CommissionContext         scheduling.CommissionContext `json:"commissionContext"`
		Workspace                 rawWorkspaceFixture          `json:"workspace"`
		ExpectedWithSplitSchedule struct {
			ProjectedDeliveryDate        string                               `json:"projectedDeliveryDate"`
			StartDateCountedAsDayOne     bool                                 `json:"startDateCountedAsDayOne"`
			FirstWorkingDate             string                               `json:"firstWorkingDate"`
			PartialWorkingDaysCount      int64                                `json:"partialWorkingDaysCount"`
			PartialWorkingDates          []string                             `json:"partialWorkingDates"`
			SkippedUnavailableDates      []string                             `json:"skippedUnavailableDates"`
			PeakCount                    int64                                `json:"peakCount"`
			BusiestDates                 []string                             `json:"busiestDates"`
			DailyTotals                  map[string]expectedDailyTotalFixture `json:"dailyTotals"`
			EarliestFeasibleDeliveryDate string                               `json:"earliestFeasibleDeliveryDate"`
		} `json:"expectedWithSplitWorkSchedule"`
		ExpectedAgreementFallback struct {
			PeakCount              int64    `json:"peakCount"`
			BusiestDates           []string `json:"busiestDates"`
			Jan5ActiveProjectCount int64    `json:"jan5ActiveProjectCount"`
			Jan5TotalCount         int64    `json:"jan5TotalCount"`
		} `json:"expectedAgreementDatesFallback"`
		ExpectedStartOnUnavailable struct {
			ProposedStartDate              string   `json:"proposedStartDate"`
			EstimatedTurnaroundWorkingDays int64    `json:"estimatedTurnaroundWorkingDays"`
			StartDateCountedAsDayOne       bool     `json:"startDateCountedAsDayOne"`
			FirstWorkingDate               string   `json:"firstWorkingDate"`
			ProjectedDeliveryDate          string   `json:"projectedDeliveryDate"`
			SkippedUnavailableDates        []string `json:"skippedUnavailableDates"`
		} `json:"expectedStartOnUnavailableDay"`
		ReplacingItemChangeOffer struct {
			ReplacingItemID                uuid.UUID                     `json:"replacingItemId"`
			ExistingAgreementDates         scheduling.AgreementDateRange `json:"existingAgreementDates"`
			ProposedStartDate              string                        `json:"proposedStartDate"`
			ProposedDeliveryDate           string                        `json:"proposedDeliveryDate"`
			EstimatedTurnaroundWorkingDays int64                         `json:"estimatedTurnaroundWorkingDays"`
			ExpectedPeakWithoutOldDates    int64                         `json:"expectedPeakCountWithoutOldDates"`
			ExpectedPeakIfNotExcluded      int64                         `json:"expectedPeakCountIfNotExcluded"`
		} `json:"replacingItemChangeOffer"`
	} `json:"calendarAndDistinctDates"`
	IntervalBoundariesAndDst struct {
		JakartaOvernightAndMidnight struct {
			TimeZone                       string                    `json:"timeZone"`
			EvaluatedAt                    string                    `json:"evaluatedAt"`
			ProposedStartDate              string                    `json:"proposedStartDate"`
			ProposedDeliveryDate           string                    `json:"proposedDeliveryDate"`
			EstimatedTurnaroundWorkingDays int64                     `json:"estimatedTurnaroundWorkingDays"`
			WorkloadItems                  []scheduling.WorkloadItem `json:"workloadItems"`
			Expected                       struct {
				Jan5ExternalCount int64    `json:"jan5ExternalCount"`
				Jan5TotalCount    int64    `json:"jan5TotalCount"`
				Jan6ExternalCount int64    `json:"jan6ExternalCount"`
				Jan6TotalCount    int64    `json:"jan6TotalCount"`
				PeakCount         int64    `json:"peakCount"`
				BusiestDates      []string `json:"busiestDates"`
			} `json:"expected"`
		} `json:"jakartaOvernightAndMidnight"`
		NYSpringForward struct {
			TimeZone                       string                    `json:"timeZone"`
			EvaluatedAt                    string                    `json:"evaluatedAt"`
			WorkingHoursPreset             string                    `json:"workingHoursPreset"`
			ProposedStartDate              string                    `json:"proposedStartDate"`
			EstimatedTurnaroundWorkingDays int64                     `json:"estimatedTurnaroundWorkingDays"`
			PartialException               scheduling.Interval       `json:"partialException"`
			FullTwoHourGapException        scheduling.Interval       `json:"fullTwoHourGapException"`
			OvernightWorkloadItems         []scheduling.WorkloadItem `json:"overnightWorkloadItems"`
			ExpectedPartial                struct {
				StartDateCountedAsDayOne bool     `json:"startDateCountedAsDayOne"`
				ProjectedDeliveryDate    string   `json:"projectedDeliveryDate"`
				PartialWorkingDates      []string `json:"partialWorkingDates"`
				Mar14ExternalCount       int64    `json:"mar14ExternalCount"`
				Mar15ExternalCount       int64    `json:"mar15ExternalCount"`
			} `json:"expectedPartial"`
			ExpectedFullyBlocked struct {
				StartDateCountedAsDayOne bool     `json:"startDateCountedAsDayOne"`
				FirstWorkingDate         string   `json:"firstWorkingDate"`
				ProjectedDeliveryDate    string   `json:"projectedDeliveryDate"`
				SkippedUnavailableDates  []string `json:"skippedUnavailableDates"`
			} `json:"expectedFullyBlocked"`
		} `json:"nySpringForward"`
		NYFallBack struct {
			TimeZone                       string              `json:"timeZone"`
			EvaluatedAt                    string              `json:"evaluatedAt"`
			WorkingHoursPreset             string              `json:"workingHoursPreset"`
			ProposedStartDate              string              `json:"proposedStartDate"`
			EstimatedTurnaroundWorkingDays int64               `json:"estimatedTurnaroundWorkingDays"`
			TwentyFourHourException        scheduling.Interval `json:"twentyFourHourException"`
			FullTwentyFiveHourException    scheduling.Interval `json:"fullTwentyFiveHourException"`
			ExpectedTwentyFourHourPartial  struct {
				StartDateCountedAsDayOne bool     `json:"startDateCountedAsDayOne"`
				ProjectedDeliveryDate    string   `json:"projectedDeliveryDate"`
				PartialWorkingDates      []string `json:"partialWorkingDates"`
			} `json:"expectedTwentyFourHourPartial"`
			ExpectedFullTwentyFiveHourBlocked struct {
				StartDateCountedAsDayOne bool                       `json:"startDateCountedAsDayOne"`
				FirstWorkingDate         string                     `json:"firstWorkingDate"`
				ProjectedDeliveryDate    string                     `json:"projectedDeliveryDate"`
				SkippedUnavailableDates  []string                   `json:"skippedUnavailableDates"`
				Nov8WorkingDayState      scheduling.WorkingDayState `json:"nov8WorkingDayState"`
			} `json:"expectedFullTwentyFiveHourBlocked"`
		} `json:"nyFallBack"`
	} `json:"intervalBoundariesAndDst"`
	AlternativeSearchBounds struct {
		EvaluatedAt                    string `json:"evaluatedAt"`
		TimeZone                       string `json:"timeZone"`
		ProposedStartDate              string `json:"proposedStartDate"`
		EstimatedTurnaroundWorkingDays int64  `json:"estimatedTurnaroundWorkingDays"`
		ClientPreferredDeadline        string `json:"clientPreferredDeadline"`
		ThreeAlternativesExpected      struct {
			SearchWindowStartDate        string                              `json:"searchWindowStartDate"`
			SearchWindowEndDate          string                              `json:"searchWindowEndDate"`
			Outcome                      scheduling.AlternativeSearchOutcome `json:"outcome"`
			EarliestFeasibleDeliveryDate string                              `json:"earliestFeasibleDeliveryDate"`
			Items                        []struct {
				StartDate    string `json:"startDate"`
				DeliveryDate string `json:"deliveryDate"`
				PeakCount    int64  `json:"peakCount"`
			} `json:"items"`
		} `json:"threeAlternativesExpected"`
		NearBoundaryStartExpected struct {
			BlockedThrough               string                              `json:"blockedThrough"`
			SearchWindowStartDate        string                              `json:"searchWindowStartDate"`
			SearchWindowEndDate          string                              `json:"searchWindowEndDate"`
			Outcome                      scheduling.AlternativeSearchOutcome `json:"outcome"`
			EarliestFeasibleDeliveryDate string                              `json:"earliestFeasibleDeliveryDate"`
			Items                        []struct {
				StartDate    string `json:"startDate"`
				DeliveryDate string `json:"deliveryDate"`
				PeakCount    int64  `json:"peakCount"`
			} `json:"items"`
		} `json:"nearBoundaryStartExpected"`
		NoResultExpected struct {
			BlockedThrough               string                              `json:"blockedThrough"`
			SearchWindowStartDate        string                              `json:"searchWindowStartDate"`
			SearchWindowEndDate          string                              `json:"searchWindowEndDate"`
			Outcome                      scheduling.AlternativeSearchOutcome `json:"outcome"`
			EarliestFeasibleDeliveryDate *string                             `json:"earliestFeasibleDeliveryDate"`
			ItemsCount                   int                                 `json:"itemsCount"`
		} `json:"noResultExpected"`
	} `json:"alternativeSearchBounds"`
	AuthorityAndReplay struct {
		ForbiddenForeignSecrets []string `json:"forbiddenForeignSecrets"`
		HoldToProjectTransition struct {
			HoldItem             scheduling.WorkloadItem `json:"holdItem"`
			ConvertedProjectItem scheduling.WorkloadItem `json:"convertedProjectItem"`
		} `json:"holdToProjectTransition"`
		CitationPointers []string `json:"citationPointers"`
	} `json:"authorityAndReplay"`
	DomainRejections []domainRejectionFixture `json:"domainRejections"`
}

func repoRoot(t *testing.T) string {
	t.Helper()
	_, thisFile, _, ok := runtime.Caller(0)
	require.True(t, ok, "runtime.Caller failed")
	return filepath.Join(filepath.Dir(thisFile), "..", "..", "..", "..")
}

func loadConformanceFixtures(t *testing.T) conformanceFixtures {
	t.Helper()
	path := filepath.Join(repoRoot(t), "contracts", "scheduling", "v2", "conformance-cases.json")
	raw, err := os.ReadFile(path)
	require.NoError(t, err, "read conformance-cases.json")
	var fx conformanceFixtures
	require.NoError(t, json.Unmarshal(raw, &fx), "unmarshal conformance-cases.json")
	return fx
}

func (fx conformanceFixtures) resolveWorkspace(t *testing.T, raw rawWorkspaceFixture) (scheduling.WorkspaceBasis, time.Time) {
	t.Helper()
	now, err := time.Parse(time.RFC3339, raw.EvaluatedAt)
	require.NoError(t, err, "parse evaluatedAt %q", raw.EvaluatedAt)
	hours := append([]scheduling.WorkingPeriod(nil), raw.WorkingHours...)
	if raw.WorkingHoursPreset != "" {
		preset, exists := fx.WorkingHoursPresets[raw.WorkingHoursPreset]
		require.True(t, exists, "missing preset %q", raw.WorkingHoursPreset)
		hours = append([]scheduling.WorkingPeriod(nil), preset...)
	}
	var softLimit *int64
	if raw.CapacitySoftLimit != nil {
		v := *raw.CapacitySoftLimit
		softLimit = &v
	}
	return scheduling.WorkspaceBasis{
		WorkspaceID:        raw.WorkspaceID,
		TimeZone:           raw.TimeZone,
		WorkingHours:       hours,
		CalendarExceptions: append([]scheduling.Interval(nil), raw.CalendarExceptions...),
		CapacitySoftLimit:  softLimit,
		WorkloadItems:      append([]scheduling.WorkloadItem(nil), raw.WorkloadItems...),
	}, now
}

func ptr[T any](v T) *T { return &v }

func requireProblemError(t *testing.T, err error, wantStatus int, wantCode string) *scheduling.ProblemError {
	t.Helper()
	require.Error(t, err)
	var prob *scheduling.ProblemError
	require.True(t, errors.As(err, &prob), "expected *scheduling.ProblemError, got %T: %v", err, err)
	assert.Equal(t, wantStatus, prob.Status)
	assert.Equal(t, wantCode, prob.Code)
	assert.Equal(t, "about:blank", prob.Type)
	assert.NotEmpty(t, prob.Title)
	return prob
}

func requireConfirmationProblem(t *testing.T, err error, wantCode string) *scheduling.ConfirmationProblemError {
	t.Helper()
	require.Error(t, err)
	var prob *scheduling.ConfirmationProblemError
	require.True(t, errors.As(err, &prob), "expected *scheduling.ConfirmationProblemError, got %T: %v", err, err)
	assert.Equal(t, http.StatusConflict, prob.Status)
	assert.Equal(t, wantCode, prob.Code)
	assert.Equal(t, "about:blank", prob.Type)
	assert.NotEmpty(t, prob.Title)
	return prob
}

func findDailySummary(t *testing.T, rows []scheduling.DailyCapacitySummary, date string) scheduling.DailyCapacitySummary {
	t.Helper()
	for _, row := range rows {
		if row.Date == date {
			return row
		}
	}
	require.Failf(t, "missing dailyBreakdown entry", "date %s not found", date)
	return scheduling.DailyCapacitySummary{}
}

func resolveJSONPointer(t *testing.T, doc any, pointer string) any {
	t.Helper()
	require.True(t, strings.HasPrefix(pointer, "/"), "pointer must start with /: %s", pointer)
	parts := strings.Split(pointer[1:], "/")
	cur := doc
	for _, rawPart := range parts {
		part := strings.ReplaceAll(strings.ReplaceAll(rawPart, "~1", "/"), "~0", "~")
		switch node := cur.(type) {
		case map[string]any:
			val, exists := node[part]
			require.True(t, exists, "pointer %s missing object key %q", pointer, part)
			cur = val
		case []any:
			var idx int
			for i := range len(part) {
				require.True(t, part[i] >= '0' && part[i] <= '9', "pointer %s non-numeric index %q", pointer, part)
				idx = idx*10 + int(part[i]-'0')
			}
			require.Less(t, idx, len(node), "pointer %s index %d out of range", pointer, idx)
			cur = node[idx]
		default:
			require.Failf(t, "pointer traversal failed", "cannot traverse %s at %q", pointer, part)
		}
	}
	return cur
}

func TestCalculateAuthorizedAndWorkerSchedule_PeakVsRangeOverlap(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)
	scenario := fx.PeakVsRangeOverlap
	baseBasis, now := fx.resolveWorkspace(t, scenario.BaseWorkspace)
	quote := fx.QuoteSnapshots["commissionQuote10Days"]

	// 1A: 3 sequential Projects + 1 spanning proposed Commission at soft limit 2 -> peak 2, no overload
	webSeq, err := scheduling.CalculateAuthorizedSchedule(baseBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: fx.IDs.ScheduleCalculationIDBase,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       scenario.AuthorizedRequest,
	}, now)
	require.NoError(t, err)

	workerSeq, err := scheduling.CalculateWorkerSchedule(baseBasis, scheduling.WorkerScheduleInput{
		CalculationID: fx.IDs.ScheduleCalculationIDBase,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request: scheduling.WorkerScheduleRequest{
			ProposedStartDate:              *scenario.AuthorizedRequest.ProposedStartDate,
			ProposedDeliveryDate:           scenario.AuthorizedRequest.ProposedDeliveryDate,
			EstimatedTurnaroundWorkingDays: scenario.AuthorizedRequest.EstimatedTurnaroundWorkingDays,
			QuoteRef:                       scenario.AuthorizedRequest.QuoteRef,
			DraftRevision:                  scenario.AuthorizedRequest.DraftRevision,
		},
	}, now)
	require.NoError(t, err)
	assert.Equal(t, webSeq, workerSeq, "Web and Worker seams must return identical results")

	expSeq := scenario.ExpectedSequential
	assert.Equal(t, fx.Policy, webSeq.SchedulingPolicy)
	assert.Equal(t, scheduling.DefaultPolicy(), webSeq.SchedulingPolicy)
	assert.Equal(t, scheduling.PathAuthorizedSchedule, webSeq.Path)
	assert.Equal(t, scheduling.CommitmentScheduleEvaluationOnly, webSeq.Commitment)
	assert.False(t, webSeq.ProposalMutated)
	assert.False(t, webSeq.HoldMutated)
	assert.False(t, webSeq.ProjectMutated)
	assert.True(t, webSeq.SnapshotImmutable)
	assert.True(t, webSeq.RedactedForCommissionOnly)
	assert.Equal(t, expSeq.StartDateCountedAsDayOne, webSeq.Turnaround.StartDateCountedAsDayOne)
	assert.Equal(t, int64(10), webSeq.Turnaround.EstimatedTurnaroundWorkingDays)
	assert.Equal(t, expSeq.ProjectedDeliveryDate, webSeq.Dates.ProjectedDeliveryDate)
	require.NotNil(t, webSeq.Dates.EarliestFeasibleDeliveryDate)
	assert.Equal(t, expSeq.EarliestFeasibleDeliveryDate, *webSeq.Dates.EarliestFeasibleDeliveryDate)
	assert.Equal(t, expSeq.PeakCount, webSeq.Capacity.PeakCount)
	assert.Len(t, webSeq.Capacity.BusiestDates, expSeq.BusiestDatesCount)
	assert.Equal(t, expSeq.ExceedsSoftLimit, webSeq.Capacity.ExceedsSoftLimit)
	assert.Equal(t, expSeq.RiskState, webSeq.Capacity.RiskState)
	assert.Equal(t, expSeq.ConfirmationRequired, webSeq.Capacity.ConfirmationRequired)
	assert.Equal(t, expSeq.AlternativesOutcome, webSeq.Alternatives.Outcome)

	// 1B: Add 1 valid Hold on 2027-01-07..2027-01-08 -> peak 3 on both Web and Worker seams
	withHoldBasis := baseBasis
	withHoldBasis.WorkloadItems = append(append([]scheduling.WorkloadItem(nil), baseBasis.WorkloadItems...), scenario.ValidHoldItem)

	webHold, err := scheduling.CalculateAuthorizedSchedule(withHoldBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       scenario.AuthorizedRequest,
	}, now)
	require.NoError(t, err)

	workerHold, err := scheduling.CalculateWorkerSchedule(withHoldBasis, scheduling.WorkerScheduleInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request: scheduling.WorkerScheduleRequest{
			ProposedStartDate:              *scenario.AuthorizedRequest.ProposedStartDate,
			ProposedDeliveryDate:           scenario.AuthorizedRequest.ProposedDeliveryDate,
			EstimatedTurnaroundWorkingDays: scenario.AuthorizedRequest.EstimatedTurnaroundWorkingDays,
			QuoteRef:                       scenario.AuthorizedRequest.QuoteRef,
			DraftRevision:                  scenario.AuthorizedRequest.DraftRevision,
		},
	}, now)
	require.NoError(t, err)
	assert.Equal(t, webHold, workerHold)

	expHold := scenario.ExpectedWithValidHold
	assert.Equal(t, expHold.PeakCount, webHold.Capacity.PeakCount)
	assert.Equal(t, expHold.BusiestDates, webHold.Capacity.BusiestDates)
	assert.True(t, webHold.Capacity.ExceedsSoftLimit)
	assert.Equal(t, expHold.RiskState, webHold.Capacity.RiskState)
	assert.True(t, webHold.Capacity.ConfirmationRequired)
	require.NotNil(t, webHold.Dates.EarliestFeasibleDeliveryDate)
	assert.Equal(t, expHold.EarliestFeasibleDeliveryDate, *webHold.Dates.EarliestFeasibleDeliveryDate)
	assert.Equal(t, expHold.AlternativesOutcome, webHold.Alternatives.Outcome)
	assert.Equal(t, expHold.SearchWindowStartDate, webHold.Alternatives.SearchWindowStartDate)
	assert.Equal(t, expHold.SearchWindowEndDate, webHold.Alternatives.SearchWindowEndDate)
	require.Len(t, webHold.Alternatives.Items, len(expHold.Alternatives))
	for i, wantAlt := range expHold.Alternatives {
		gotAlt := webHold.Alternatives.Items[i]
		assert.Equal(t, wantAlt.StartDate, gotAlt.StartDate)
		assert.Equal(t, wantAlt.DeliveryDate, gotAlt.DeliveryDate)
		assert.Equal(t, wantAlt.PeakCount, gotAlt.PeakCount)
		require.NotNil(t, gotAlt.MeetsPreferredDeadline)
		assert.Equal(t, wantAlt.MeetsPreferredDeadline, *gotAlt.MeetsPreferredDeadline)
	}
}

func TestCheckProposalSendCapacity_GatingInvalidationAndRecovery(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)
	scenario := fx.PeakVsRangeOverlap
	baseBasis, now := fx.resolveWorkspace(t, scenario.BaseWorkspace)
	quote := fx.QuoteSnapshots["commissionQuote10Days"]

	baseSendReq := scheduling.ProposalSendCheckRequest{
		DraftRevision:                  2,
		ProposedStartDate:              "2027-01-04",
		ProposedDeliveryDate:           "2027-01-15",
		EstimatedTurnaroundWorkingDays: 10,
		QuoteRef:                       scenario.AuthorizedRequest.QuoteRef,
	}

	// 1A: Equality with soft limit (peak 2 === limit 2) permits send without confirmation
	seqOut, err := scheduling.CheckProposalSendCapacity(baseBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDBase,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       baseSendReq,
	}, now)
	require.NoError(t, err)
	assert.True(t, seqOut.SendPermitted)
	assert.Equal(t, scheduling.GateNotRequired, seqOut.ConfirmationGate)
	assert.False(t, seqOut.ProposalMutated)
	assert.False(t, seqOut.HoldMutated)
	assert.Equal(t, int64(2), seqOut.CurrentEvidence.PeakCount)
	assert.Equal(t, scheduling.RiskStateWithinCapacity, seqOut.CurrentEvidence.RiskState)

	// 1B: Valid Hold raises peak to 3 -> unconfirmed send fails with 409 capacity_confirmation_required
	withHoldBasis := baseBasis
	withHoldBasis.WorkloadItems = append(append([]scheduling.WorkloadItem(nil), baseBasis.WorkloadItems...), scenario.ValidHoldItem)

	_, err = scheduling.CheckProposalSendCapacity(withHoldBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       baseSendReq,
	}, now)
	reqProb := requireConfirmationProblem(t, err, scheduling.CodeCapacityConfirmationRequired)
	require.NotNil(t, reqProb.CurrentEvidence)
	require.NotNil(t, reqProb.Calculation)
	assert.Nil(t, reqProb.InvalidationReasons, "capacity_confirmation_required must omit invalidationReasons")
	assert.Equal(t, int64(3), reqProb.CurrentEvidence.PeakCount)
	assert.Equal(t, []string{"2027-01-07", "2027-01-08"}, reqProb.CurrentEvidence.BusiestDates)

	// Confirmed send with exact matching currentEvidence succeeds
	validConfirm := &scheduling.ProposalSendConfirmationSubmission{
		ConfirmedOverCapacity: true,
		Evidence:              *reqProb.CurrentEvidence,
	}
	confirmedReq := baseSendReq
	confirmedReq.Confirmation = validConfirm
	confirmedOut, err := scheduling.CheckProposalSendCapacity(withHoldBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       confirmedReq,
	}, now)
	require.NoError(t, err)
	assert.True(t, confirmedOut.SendPermitted)
	assert.Equal(t, scheduling.GateConfirmed, confirmedOut.ConfirmationGate)
	assert.False(t, confirmedOut.ProposalMutated)
	assert.False(t, confirmedOut.HoldMutated)

	// 1C-1: stale_draft omits confirmation evidence, calculation, and invalidationReasons
	staleReq := baseSendReq
	staleReq.DraftRevision = 1
	_, err = scheduling.CheckProposalSendCapacity(withHoldBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       staleReq,
	}, now)
	staleProb := requireConfirmationProblem(t, err, scheduling.CodeStaleDraft)
	assert.Nil(t, staleProb.CurrentEvidence)
	assert.Nil(t, staleProb.Calculation)
	assert.Nil(t, staleProb.InvalidationReasons)

	// 1C-2: draft_revision_changed (live draft advanced to 3, confirmation bound to 2)
	rev3Ctx := scenario.CommissionContext
	rev3Ctx.LiveDraftRevision = ptr(int64(3))
	rev3Req := confirmedReq
	rev3Req.DraftRevision = 3
	_, err = scheduling.CheckProposalSendCapacity(withHoldBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    rev3Ctx,
		QuoteSnapshot: &quote,
		Request:       rev3Req,
	}, now)
	revProb := requireConfirmationProblem(t, err, scheduling.CodeCapacityConfirmationInvalidated)
	assert.Equal(t, []scheduling.ConfirmationInvalidationReason{scheduling.InvalidationDraftRevisionChanged}, revProb.InvalidationReasons)

	// 1C-3: proposed_dates_changed
	datesReq := confirmedReq
	datesReq.ProposedDeliveryDate = "2027-01-18"
	_, err = scheduling.CheckProposalSendCapacity(withHoldBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       datesReq,
	}, now)
	datesProb := requireConfirmationProblem(t, err, scheduling.CodeCapacityConfirmationInvalidated)
	assert.Equal(t, []scheduling.ConfirmationInvalidationReason{scheduling.InvalidationProposedDatesChanged}, datesProb.InvalidationReasons)

	// 1C-4: peak_count_changed + busiest_dates_changed
	busierBasis := withHoldBasis
	busierBasis.WorkloadItems = append(append([]scheduling.WorkloadItem(nil), withHoldBasis.WorkloadItems...), scenario.ExtraExternalWork)
	_, err = scheduling.CheckProposalSendCapacity(busierBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       confirmedReq,
	}, now)
	riskProb := requireConfirmationProblem(t, err, scheduling.CodeCapacityConfirmationInvalidated)
	assert.Equal(t, []scheduling.ConfirmationInvalidationReason{
		scheduling.InvalidationPeakCountChanged,
		scheduling.InvalidationBusiestDatesChanged,
	}, riskProb.InvalidationReasons)
	require.NotNil(t, riskProb.CurrentEvidence)
	assert.Equal(t, int64(4), riskProb.CurrentEvidence.PeakCount)
	assert.Equal(t, []string{"2027-01-08"}, riskProb.CurrentEvidence.BusiestDates)

	// 1C-5: soft_limit_changed
	tighterBasis := withHoldBasis
	tighterBasis.CapacitySoftLimit = ptr(int64(1))
	_, err = scheduling.CheckProposalSendCapacity(tighterBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       confirmedReq,
	}, now)
	limitProb := requireConfirmationProblem(t, err, scheduling.CodeCapacityConfirmationInvalidated)
	assert.Equal(t, []scheduling.ConfirmationInvalidationReason{scheduling.InvalidationSoftLimitChanged}, limitProb.InvalidationReasons)

	// 1C-6: commission_not_open
	agreedCtx := scenario.CommissionContext
	agreedCtx.Status = scheduling.CommissionStatusAgreed
	_, err = scheduling.CheckProposalSendCapacity(withHoldBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    agreedCtx,
		QuoteSnapshot: &quote,
		Request:       baseSendReq,
	}, now)
	notOpenProb := requireConfirmationProblem(t, err, scheduling.CodeCommissionNotOpen)
	assert.Nil(t, notOpenProb.CurrentEvidence)
	assert.Nil(t, notOpenProb.Calculation)
	assert.Nil(t, notOpenProb.InvalidationReasons)

	// 1D: Recovery on Hold release and exact Hold expiry boundary
	releasedBasis := withHoldBasis
	releasedBasis.WorkloadItems = append([]scheduling.WorkloadItem(nil), withHoldBasis.WorkloadItems...)
	releasedBasis.WorkloadItems[3].Status = string(scheduling.HoldStatusReleased)

	// Stale confirmation after release -> invalidated with risk_state_changed
	_, err = scheduling.CheckProposalSendCapacity(releasedBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDBase,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       confirmedReq,
	}, now)
	staleReleaseProb := requireConfirmationProblem(t, err, scheduling.CodeCapacityConfirmationInvalidated)
	assert.Contains(t, staleReleaseProb.InvalidationReasons, scheduling.InvalidationRiskStateChanged)

	// Omitting confirmation after release -> succeeds without gate
	recoveredRelease, err := scheduling.CheckProposalSendCapacity(releasedBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDBase,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       baseSendReq,
	}, now)
	require.NoError(t, err)
	assert.Equal(t, int64(2), recoveredRelease.Calculation.Capacity.PeakCount)
	assert.Equal(t, scheduling.GateNotRequired, recoveredRelease.ConfirmationGate)

	// Exact expiry boundary (expiresAt === evaluatedAt) excludes Hold
	expiredBasis := withHoldBasis
	expiredBasis.WorkloadItems = append([]scheduling.WorkloadItem(nil), withHoldBasis.WorkloadItems...)
	expiredBasis.WorkloadItems[3].ExpiresAt = scenario.BaseWorkspace.EvaluatedAt
	recoveredExpiry, err := scheduling.CheckProposalSendCapacity(expiredBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDBase,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       baseSendReq,
	}, now)
	require.NoError(t, err)
	assert.Equal(t, int64(2), recoveredExpiry.Calculation.Capacity.PeakCount)
	assert.Equal(t, scheduling.GateNotRequired, recoveredExpiry.ConfirmationGate)

	// Foreign quoteRef on send-check returns non-disclosing 404 not_found
	foreignQuote := fx.QuoteSnapshots["foreignQuote"]
	foreignReq := baseSendReq
	foreignReq.QuoteRef = &scheduling.QuoteCalculationRef{
		Kind: scheduling.RefKindQuoteCalculation,
		ID:   fx.IDs.ForeignQuoteCalculationID,
	}
	_, err = scheduling.CheckProposalSendCapacity(baseBasis, scheduling.ProposalSendCheckInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000791"),
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &foreignQuote,
		Request:       foreignReq,
	}, now)
	prob := requireProblemError(t, err, http.StatusNotFound, scheduling.CodeNotFound)
	assert.Empty(t, prob.Errors)
}

func TestCalculateAuthorizedSchedule_CalendarInputsDistinctDatesAndExclusions(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)
	scenario := fx.CalendarAndDistinctDates
	basis, now := fx.resolveWorkspace(t, scenario.Workspace)

	// 2A + 2C: Split Project workSchedule, partial day, unavailable day, evening exception, exclusions
	splitOut, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000721"),
		Commission:    scenario.CommissionContext,
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr("2027-01-04"),
			EstimatedTurnaroundWorkingDays: 4,
		},
	}, now)
	require.NoError(t, err)

	exp := scenario.ExpectedWithSplitSchedule
	assert.Equal(t, "2027-01-04", splitOut.Turnaround.ProjectionStartDate)
	assert.Equal(t, exp.StartDateCountedAsDayOne, splitOut.Turnaround.StartDateCountedAsDayOne)
	assert.Equal(t, exp.FirstWorkingDate, splitOut.Turnaround.FirstWorkingDate)
	assert.Equal(t, exp.ProjectedDeliveryDate, splitOut.Turnaround.ProjectedDeliveryDate)
	assert.Equal(t, exp.PartialWorkingDaysCount, splitOut.Turnaround.PartialWorkingDaysCount)
	assert.Equal(t, exp.PartialWorkingDates, splitOut.Turnaround.PartialWorkingDates)
	assert.Equal(t, exp.SkippedUnavailableDates, splitOut.Turnaround.SkippedUnavailableDates)
	assert.Equal(t, exp.PeakCount, splitOut.Capacity.PeakCount)
	assert.Equal(t, exp.BusiestDates, splitOut.Capacity.BusiestDates)
	require.NotNil(t, splitOut.Dates.EarliestFeasibleDeliveryDate)
	assert.Equal(t, exp.EarliestFeasibleDeliveryDate, *splitOut.Dates.EarliestFeasibleDeliveryDate)
	require.NotNil(t, splitOut.Dates.ClientPreferredDeadline)
	assert.Equal(t, "2027-01-07", *splitOut.Dates.ClientPreferredDeadline)
	assert.Nil(t, splitOut.Dates.ProposedDeliveryDate)
	assert.True(t, splitOut.DeadlineAssessment.HasDeadlineConflict)
	assert.Equal(t, []scheduling.DeadlineConflictCode{
		scheduling.ConflictProjectedAfterPreferred,
		scheduling.ConflictEarliestFeasibleAfterPref,
	}, splitOut.DeadlineAssessment.Conflicts)
	require.NotNil(t, splitOut.DeadlineAssessment.PreferredDeadlineMetByProjectedDelivery)
	assert.False(t, *splitOut.DeadlineAssessment.PreferredDeadlineMetByProjectedDelivery)
	assert.Nil(t, splitOut.DeadlineAssessment.PreferredDeadlineMetByProposedDelivery)

	for date, want := range exp.DailyTotals {
		row := findDailySummary(t, splitOut.Capacity.DailyBreakdown, date)
		assert.Equal(t, want.WorkingDayState, row.WorkingDayState, "date %s workingDayState", date)
		assert.Equal(t, want.ActiveProjectCount, row.ActiveProjectCount, "date %s activeProjectCount", date)
		assert.Equal(t, want.ExternalWorkCount, row.ExternalWorkCount, "date %s externalWorkCount", date)
		assert.Equal(t, want.ValidHoldCount, row.ValidHoldCount, "date %s validHoldCount", date)
		assert.Equal(t, want.TotalCount, row.TotalCount, "date %s totalCount", date)
	}

	// Distinct dates & conflict when proposedDeliveryDate < projectedDeliveryDate
	tightOut, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000722"),
		Commission:    scenario.CommissionContext,
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr("2027-01-04"),
			ProposedDeliveryDate:           ptr("2027-01-07"),
			EstimatedTurnaroundWorkingDays: 4,
		},
	}, now)
	require.NoError(t, err)
	require.NotNil(t, tightOut.Dates.ProposedDeliveryDate)
	assert.Equal(t, "2027-01-07", *tightOut.Dates.ProposedDeliveryDate)
	assert.Equal(t, "2027-01-08", tightOut.Dates.ProjectedDeliveryDate)
	assert.Equal(t, []scheduling.DeadlineConflictCode{
		scheduling.ConflictProjectedAfterPreferred,
		scheduling.ConflictProposedBeforeProjected,
		scheduling.ConflictEarliestFeasibleAfterPref,
	}, tightOut.DeadlineAssessment.Conflicts)
	require.NotNil(t, tightOut.DeadlineAssessment.PreferredDeadlineMetByProposedDelivery)
	assert.True(t, *tightOut.DeadlineAssessment.PreferredDeadlineMetByProposedDelivery)

	// Distinct dates & conflict when proposedDeliveryDate > clientPreferredDeadline
	lateOut, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000723"),
		Commission:    scenario.CommissionContext,
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr("2027-01-04"),
			ProposedDeliveryDate:           ptr("2027-01-09"),
			EstimatedTurnaroundWorkingDays: 4,
		},
	}, now)
	require.NoError(t, err)
	assert.Equal(t, []scheduling.DeadlineConflictCode{
		scheduling.ConflictProjectedAfterPreferred,
		scheduling.ConflictProposedAfterPreferred,
		scheduling.ConflictEarliestFeasibleAfterPref,
	}, lateOut.DeadlineAssessment.Conflicts)
	require.NotNil(t, lateOut.DeadlineAssessment.PreferredDeadlineMetByProposedDelivery)
	assert.False(t, *lateOut.DeadlineAssessment.PreferredDeadlineMetByProposedDelivery)

	// 2B: Start on fully unavailable day (2027-01-06) -> startDateCountedAsDayOne: false
	su := scenario.ExpectedStartOnUnavailable
	unavailOut, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000724"),
		Commission:    scenario.CommissionContext,
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr(su.ProposedStartDate),
			EstimatedTurnaroundWorkingDays: su.EstimatedTurnaroundWorkingDays,
		},
	}, now)
	require.NoError(t, err)
	assert.Equal(t, su.StartDateCountedAsDayOne, unavailOut.Turnaround.StartDateCountedAsDayOne)
	assert.Equal(t, su.FirstWorkingDate, unavailOut.Turnaround.FirstWorkingDate)
	assert.Equal(t, su.ProjectedDeliveryDate, unavailOut.Turnaround.ProjectedDeliveryDate)
	assert.Equal(t, su.SkippedUnavailableDates, unavailOut.Turnaround.SkippedUnavailableDates)

	// 2D: Fallback to Agreement Dates when private Work Schedule is omitted
	fallbackBasis := basis
	fallbackBasis.WorkloadItems = append([]scheduling.WorkloadItem(nil), basis.WorkloadItems...)
	fallbackBasis.WorkloadItems[0].WorkSchedule = nil
	fallbackOut, err := scheduling.CalculateAuthorizedSchedule(fallbackBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000725"),
		Commission:    scenario.CommissionContext,
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr("2027-01-04"),
			EstimatedTurnaroundWorkingDays: 4,
		},
	}, now)
	require.NoError(t, err)
	assert.Equal(t, scenario.ExpectedAgreementFallback.PeakCount, fallbackOut.Capacity.PeakCount)
	assert.Equal(t, scenario.ExpectedAgreementFallback.BusiestDates, fallbackOut.Capacity.BusiestDates)
	jan5 := findDailySummary(t, fallbackOut.Capacity.DailyBreakdown, "2027-01-05")
	assert.Equal(t, scenario.ExpectedAgreementFallback.Jan5ActiveProjectCount, jan5.ActiveProjectCount)
	assert.Equal(t, scenario.ExpectedAgreementFallback.Jan5TotalCount, jan5.TotalCount)

	// 2E: Excluding replaced item's old dates on Change Offer simulation
	co := scenario.ReplacingItemChangeOffer
	coBasis, coNow := fx.resolveWorkspace(t, fx.PeakVsRangeOverlap.BaseWorkspace)
	coBasis.WorkloadItems = []scheduling.WorkloadItem{
		{
			ItemKind:       scheduling.WorkloadKindProject,
			ItemID:         co.ReplacingItemID,
			CommissionID:   ptr(fx.IDs.CommissionID),
			Status:         string(scheduling.ProjectStatusInProgress),
			AgreementDates: ptr(co.ExistingAgreementDates),
		},
		{
			ItemKind:       scheduling.WorkloadKindProject,
			ItemID:         uuid.MustParse("81000000-0000-4000-8000-000000000732"),
			CommissionID:   ptr(fx.IDs.OtherCommissionBId),
			Status:         string(scheduling.ProjectStatusInProgress),
			AgreementDates: &scheduling.AgreementDateRange{StartDate: "2027-01-07", DeliveryDate: "2027-01-12"},
		},
	}
	coCtx := scheduling.CommissionContext{
		CommissionID:   fx.IDs.CommissionID,
		Status:         scheduling.CommissionStatusAgreed,
		AgreementDates: ptr(co.ExistingAgreementDates),
	}
	withReplace, err := scheduling.CalculateAuthorizedSchedule(coBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000726"),
		Commission:    coCtx,
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr(co.ProposedStartDate),
			ProposedDeliveryDate:           ptr(co.ProposedDeliveryDate),
			EstimatedTurnaroundWorkingDays: co.EstimatedTurnaroundWorkingDays,
			ReplacingItemID:                ptr(co.ReplacingItemID),
		},
	}, coNow)
	require.NoError(t, err)
	withoutReplace, err := scheduling.CalculateAuthorizedSchedule(coBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000727"),
		Commission:    coCtx,
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr(co.ProposedStartDate),
			ProposedDeliveryDate:           ptr(co.ProposedDeliveryDate),
			EstimatedTurnaroundWorkingDays: co.EstimatedTurnaroundWorkingDays,
		},
	}, coNow)
	require.NoError(t, err)
	assert.Equal(t, co.ExpectedPeakWithoutOldDates, withReplace.Capacity.PeakCount)
	require.NotNil(t, withReplace.Dates.AgreementDates)
	assert.Equal(t, co.ExistingAgreementDates, *withReplace.Dates.AgreementDates)
	assert.Equal(t, co.ExpectedPeakIfNotExcluded, withoutReplace.Capacity.PeakCount)
}

func TestCalculateAuthorizedSchedule_IntervalBoundariesAndDstTransitions(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)
	dst := fx.IntervalBoundariesAndDst

	// 3A: Asia/Jakarta exact midnight exclusive end vs overnight crossing midnight
	jkt := dst.JakartaOvernightAndMidnight
	jktBasis, jktNow := fx.resolveWorkspace(t, rawWorkspaceFixture{
		WorkspaceID:        fx.IDs.WorkspaceID,
		TimeZone:           jkt.TimeZone,
		EvaluatedAt:        jkt.EvaluatedAt,
		WorkingHoursPreset: "monToFriJakarta",
		CapacitySoftLimit:  ptr(int64(2)),
		WorkloadItems:      jkt.WorkloadItems,
	})
	jktOut, err := scheduling.CalculateAuthorizedSchedule(jktBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000741"),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr(jkt.ProposedStartDate),
			ProposedDeliveryDate:           ptr(jkt.ProposedDeliveryDate),
			EstimatedTurnaroundWorkingDays: jkt.EstimatedTurnaroundWorkingDays,
		},
	}, jktNow)
	require.NoError(t, err)
	jan5 := findDailySummary(t, jktOut.Capacity.DailyBreakdown, "2027-01-05")
	jan6 := findDailySummary(t, jktOut.Capacity.DailyBreakdown, "2027-01-06")
	assert.Equal(t, jkt.Expected.Jan5ExternalCount, jan5.ExternalWorkCount)
	assert.Equal(t, jkt.Expected.Jan5TotalCount, jan5.TotalCount)
	assert.Equal(t, jkt.Expected.Jan6ExternalCount, jan6.ExternalWorkCount)
	assert.Equal(t, jkt.Expected.Jan6TotalCount, jan6.TotalCount)
	assert.Equal(t, jkt.Expected.PeakCount, jktOut.Capacity.PeakCount)
	assert.Equal(t, jkt.Expected.BusiestDates, jktOut.Capacity.BusiestDates)

	// 3B: America/New_York spring-forward (2027-03-14, 23-hour day)
	spring := dst.NYSpringForward
	springPartialBasis, springNow := fx.resolveWorkspace(t, rawWorkspaceFixture{
		WorkspaceID:        fx.IDs.WorkspaceID,
		TimeZone:           spring.TimeZone,
		EvaluatedAt:        spring.EvaluatedAt,
		WorkingHoursPreset: spring.WorkingHoursPreset,
		CalendarExceptions: []scheduling.Interval{spring.PartialException},
		CapacitySoftLimit:  ptr(int64(2)),
		WorkloadItems:      spring.OvernightWorkloadItems,
	})
	springPartial, err := scheduling.CalculateAuthorizedSchedule(springPartialBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000742"),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr(spring.ProposedStartDate),
			EstimatedTurnaroundWorkingDays: spring.EstimatedTurnaroundWorkingDays,
		},
	}, springNow)
	require.NoError(t, err)
	assert.Equal(t, spring.ExpectedPartial.StartDateCountedAsDayOne, springPartial.Turnaround.StartDateCountedAsDayOne)
	assert.Equal(t, spring.ExpectedPartial.ProjectedDeliveryDate, springPartial.Turnaround.ProjectedDeliveryDate)
	assert.Equal(t, spring.ExpectedPartial.PartialWorkingDates, springPartial.Turnaround.PartialWorkingDates)
	assert.Equal(t, spring.ExpectedPartial.Mar14ExternalCount, findDailySummary(t, springPartial.Capacity.DailyBreakdown, "2027-03-14").ExternalWorkCount)
	assert.Equal(t, spring.ExpectedPartial.Mar15ExternalCount, findDailySummary(t, springPartial.Capacity.DailyBreakdown, "2027-03-15").ExternalWorkCount)

	springBlockedBasis := springPartialBasis
	springBlockedBasis.CalendarExceptions = []scheduling.Interval{spring.FullTwoHourGapException}
	springBlockedBasis.WorkloadItems = nil
	springBlocked, err := scheduling.CalculateAuthorizedSchedule(springBlockedBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000743"),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr(spring.ProposedStartDate),
			EstimatedTurnaroundWorkingDays: spring.EstimatedTurnaroundWorkingDays,
		},
	}, springNow)
	require.NoError(t, err)
	assert.Equal(t, spring.ExpectedFullyBlocked.StartDateCountedAsDayOne, springBlocked.Turnaround.StartDateCountedAsDayOne)
	assert.Equal(t, spring.ExpectedFullyBlocked.FirstWorkingDate, springBlocked.Turnaround.FirstWorkingDate)
	assert.Equal(t, spring.ExpectedFullyBlocked.ProjectedDeliveryDate, springBlocked.Turnaround.ProjectedDeliveryDate)
	assert.Equal(t, spring.ExpectedFullyBlocked.SkippedUnavailableDates, springBlocked.Turnaround.SkippedUnavailableDates)

	// 3C: America/New_York fall-back (2027-11-07, 25-hour day)
	fall := dst.NYFallBack
	fallPartialBasis, fallNow := fx.resolveWorkspace(t, rawWorkspaceFixture{
		WorkspaceID:        fx.IDs.WorkspaceID,
		TimeZone:           fall.TimeZone,
		EvaluatedAt:        fall.EvaluatedAt,
		WorkingHoursPreset: fall.WorkingHoursPreset,
		CalendarExceptions: []scheduling.Interval{fall.TwentyFourHourException},
		CapacitySoftLimit:  ptr(int64(2)),
	})
	fallPartial, err := scheduling.CalculateAuthorizedSchedule(fallPartialBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000744"),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr(fall.ProposedStartDate),
			EstimatedTurnaroundWorkingDays: fall.EstimatedTurnaroundWorkingDays,
		},
	}, fallNow)
	require.NoError(t, err)
	assert.Equal(t, fall.ExpectedTwentyFourHourPartial.StartDateCountedAsDayOne, fallPartial.Turnaround.StartDateCountedAsDayOne)
	assert.Equal(t, fall.ExpectedTwentyFourHourPartial.ProjectedDeliveryDate, fallPartial.Turnaround.ProjectedDeliveryDate)
	assert.Equal(t, fall.ExpectedTwentyFourHourPartial.PartialWorkingDates, fallPartial.Turnaround.PartialWorkingDates)

	fallBlockedBasis := fallPartialBasis
	fallBlockedBasis.CalendarExceptions = []scheduling.Interval{fall.FullTwentyFiveHourException}
	fallBlocked, err := scheduling.CalculateAuthorizedSchedule(fallBlockedBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000745"),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr(fall.ProposedStartDate),
			EstimatedTurnaroundWorkingDays: fall.EstimatedTurnaroundWorkingDays,
		},
	}, fallNow)
	require.NoError(t, err)
	assert.Equal(t, fall.ExpectedFullTwentyFiveHourBlocked.StartDateCountedAsDayOne, fallBlocked.Turnaround.StartDateCountedAsDayOne)
	assert.Equal(t, fall.ExpectedFullTwentyFiveHourBlocked.FirstWorkingDate, fallBlocked.Turnaround.FirstWorkingDate)
	assert.Equal(t, fall.ExpectedFullTwentyFiveHourBlocked.ProjectedDeliveryDate, fallBlocked.Turnaround.ProjectedDeliveryDate)
	assert.Equal(t, fall.ExpectedFullTwentyFiveHourBlocked.SkippedUnavailableDates, fallBlocked.Turnaround.SkippedUnavailableDates)
	assert.Equal(t, fall.ExpectedFullTwentyFiveHourBlocked.Nov8WorkingDayState, findDailySummary(t, fallBlocked.Capacity.DailyBreakdown, "2027-11-08").WorkingDayState)

	// 3D: Explicit DST wall-clock disambiguation on nonexistent gap and repeated hour
	// Spring-forward nonexistent gap: 2027-03-14 02:30 in America/New_York advances to 07:30Z (03:30 EDT).
	// A period 02:30..04:00 (07:30Z..08:00Z = 30m) is fully blocked by [07:30Z, 08:00Z) and NOT blocked by [06:30Z, 07:00Z).
	gapBasis := scheduling.WorkspaceBasis{
		WorkspaceID: fx.IDs.WorkspaceID,
		TimeZone:    "America/New_York",
		WorkingHours: []scheduling.WorkingPeriod{
			{DayOfWeek: scheduling.DaySunday, StartTime: "02:30", EndTime: "04:00"},
			{DayOfWeek: scheduling.DayMonday, StartTime: "09:00", EndTime: "17:00"},
		},
		CalendarExceptions: []scheduling.Interval{
			{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-03-14T07:30:00Z", EndsAt: "2027-03-14T08:00:00Z"},
		},
		CapacitySoftLimit: ptr(int64(2)),
	}
	gapBlocked, err := scheduling.CalculateAuthorizedSchedule(gapBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.New(),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr("2027-03-14"),
			EstimatedTurnaroundWorkingDays: 1,
		},
	}, springNow)
	require.NoError(t, err)
	assert.False(t, gapBlocked.Turnaround.StartDateCountedAsDayOne, "02:30..04:00 spring-forward gap must resolve to 07:30Z..08:00Z")
	assert.Equal(t, "2027-03-15", gapBlocked.Turnaround.ProjectedDeliveryDate)

	// Fall-back repeated hour: 2027-11-07 01:30..02:00 resolves to earlier occurrence 05:30Z..07:00Z (wait: 02:00 resolves to 07:00Z EST, 01:30 resolves to 05:30Z EDT).
	// Specifically 01:00..01:30 resolves to earlier occurrence 05:00Z..05:30Z (EDT), NOT 06:00Z..06:30Z (EST).
	repeatBasis := scheduling.WorkspaceBasis{
		WorkspaceID: fx.IDs.WorkspaceID,
		TimeZone:    "America/New_York",
		WorkingHours: []scheduling.WorkingPeriod{
			{DayOfWeek: scheduling.DaySunday, StartTime: "01:00", EndTime: "01:30"},
			{DayOfWeek: scheduling.DayMonday, StartTime: "09:00", EndTime: "17:00"},
		},
		CalendarExceptions: []scheduling.Interval{
			{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-11-07T05:00:00Z", EndsAt: "2027-11-07T05:30:00Z"},
		},
		CapacitySoftLimit: ptr(int64(2)),
	}
	repeatBlocked, err := scheduling.CalculateAuthorizedSchedule(repeatBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.New(),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr("2027-11-07"),
			EstimatedTurnaroundWorkingDays: 1,
		},
	}, fallNow)
	require.NoError(t, err)
	assert.False(t, repeatBlocked.Turnaround.StartDateCountedAsDayOne, "repeated 01:00..01:30 must resolve to earlier EDT occurrence 05:00Z..05:30Z")
	assert.Equal(t, "2027-11-08", repeatBlocked.Turnaround.ProjectedDeliveryDate)
}

func TestCalculateAuthorizedSchedule_AlternativeSearchBounds(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)
	scenario := fx.AlternativeSearchBounds

	makeTwoBlockers := func(endDate string) []scheduling.WorkloadItem {
		return []scheduling.WorkloadItem{
			{
				ItemKind:       scheduling.WorkloadKindProject,
				ItemID:         uuid.MustParse("81000000-0000-4000-8000-000000000751"),
				CommissionID:   ptr(fx.IDs.OtherCommissionAId),
				Status:         string(scheduling.ProjectStatusInProgress),
				AgreementDates: &scheduling.AgreementDateRange{StartDate: "2027-01-04", DeliveryDate: endDate},
			},
			{
				ItemKind:       scheduling.WorkloadKindProject,
				ItemID:         uuid.MustParse("81000000-0000-4000-8000-000000000752"),
				CommissionID:   ptr(fx.IDs.OtherCommissionBId),
				Status:         string(scheduling.ProjectStatusInProgress),
				AgreementDates: &scheduling.AgreementDateRange{StartDate: "2027-01-04", DeliveryDate: endDate},
			},
		}
	}

	// 4A: First 3 feasible alternatives in 90 inclusive days
	basis4A, now := fx.resolveWorkspace(t, rawWorkspaceFixture{
		WorkspaceID:        fx.IDs.WorkspaceID,
		TimeZone:           scenario.TimeZone,
		EvaluatedAt:        scenario.EvaluatedAt,
		WorkingHoursPreset: "monToFriJakarta",
		CapacitySoftLimit:  ptr(int64(2)),
		WorkloadItems:      makeTwoBlockers("2027-01-13"),
	})
	out4A, err := scheduling.CalculateAuthorizedSchedule(basis4A, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000751"),
		Commission: scheduling.CommissionContext{
			CommissionID:            fx.IDs.CommissionID,
			Status:                  scheduling.CommissionStatusOpen,
			ClientPreferredDeadline: ptr(scenario.ClientPreferredDeadline),
		},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr(scenario.ProposedStartDate),
			EstimatedTurnaroundWorkingDays: scenario.EstimatedTurnaroundWorkingDays,
		},
	}, now)
	require.NoError(t, err)
	exp4A := scenario.ThreeAlternativesExpected
	assert.Equal(t, exp4A.SearchWindowStartDate, out4A.Alternatives.SearchWindowStartDate)
	assert.Equal(t, exp4A.SearchWindowEndDate, out4A.Alternatives.SearchWindowEndDate)
	assert.Equal(t, exp4A.Outcome, out4A.Alternatives.Outcome)
	require.NotNil(t, out4A.Dates.EarliestFeasibleDeliveryDate)
	assert.Equal(t, exp4A.EarliestFeasibleDeliveryDate, *out4A.Dates.EarliestFeasibleDeliveryDate)
	require.Len(t, out4A.Alternatives.Items, len(exp4A.Items))
	for i, want := range exp4A.Items {
		assert.Equal(t, want.StartDate, out4A.Alternatives.Items[i].StartDate)
		assert.Equal(t, want.DeliveryDate, out4A.Alternatives.Items[i].DeliveryDate)
		assert.Equal(t, want.PeakCount, out4A.Alternatives.Items[i].PeakCount)
	}

	// 4A-boundary: starts near day 90 whose deliveries extend past day 90
	basisNear := basis4A
	basisNear.WorkloadItems = makeTwoBlockers(scenario.NearBoundaryStartExpected.BlockedThrough)
	outNear, err := scheduling.CalculateAuthorizedSchedule(basisNear, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000752"),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr(scenario.ProposedStartDate),
			EstimatedTurnaroundWorkingDays: scenario.EstimatedTurnaroundWorkingDays,
		},
	}, now)
	require.NoError(t, err)
	expNear := scenario.NearBoundaryStartExpected
	assert.Equal(t, expNear.Outcome, outNear.Alternatives.Outcome)
	require.NotNil(t, outNear.Dates.EarliestFeasibleDeliveryDate)
	assert.Equal(t, expNear.EarliestFeasibleDeliveryDate, *outNear.Dates.EarliestFeasibleDeliveryDate)
	require.Len(t, outNear.Alternatives.Items, len(expNear.Items))
	for i, want := range expNear.Items {
		assert.Equal(t, want.StartDate, outNear.Alternatives.Items[i].StartDate)
		assert.Equal(t, want.DeliveryDate, outNear.Alternatives.Items[i].DeliveryDate)
		assert.Equal(t, want.PeakCount, outNear.Alternatives.Items[i].PeakCount)
	}

	// 4B: Explicit no_feasible_alternative_in_window with null earliestFeasibleDeliveryDate
	basisNone := basis4A
	basisNone.WorkloadItems = makeTwoBlockers(scenario.NoResultExpected.BlockedThrough)
	outNone, err := scheduling.CalculateAuthorizedSchedule(basisNone, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000753"),
		Commission: scheduling.CommissionContext{
			CommissionID:            fx.IDs.CommissionID,
			Status:                  scheduling.CommissionStatusOpen,
			ClientPreferredDeadline: ptr(scenario.ClientPreferredDeadline),
		},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr(scenario.ProposedStartDate),
			EstimatedTurnaroundWorkingDays: scenario.EstimatedTurnaroundWorkingDays,
		},
	}, now)
	require.NoError(t, err)
	assert.Equal(t, scheduling.AlternativeOutcomeNoneInWindow, outNone.Alternatives.Outcome)
	assert.Empty(t, outNone.Alternatives.Items)
	assert.Nil(t, outNone.Dates.EarliestFeasibleDeliveryDate)
	assert.Contains(t, outNone.DeadlineAssessment.Conflicts, scheduling.ConflictEarliestFeasibleAfterPref)

	// Verify earliestFeasibleDeliveryDate marshals as explicit JSON null (not omitted)
	rawJSON, err := json.Marshal(outNone)
	require.NoError(t, err)
	assert.Contains(t, string(rawJSON), `"earliestFeasibleDeliveryDate":null`)

	// Verify searchWindowStartDate = max(evaluatedLocalDate, evaluatedRange.startDate) when clock is later
	laterClock := now.AddDate(0, 0, 6) // 2027-01-10 in Asia/Jakarta
	outLaterClock, err := scheduling.CalculateAuthorizedSchedule(basis4A, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.New(),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr("2027-01-04"),
			EstimatedTurnaroundWorkingDays: 5,
		},
	}, laterClock)
	require.NoError(t, err)
	assert.Equal(t, "2027-01-10", outLaterClock.Alternatives.SearchWindowStartDate)
	assert.Equal(t, "2027-04-09", outLaterClock.Alternatives.SearchWindowEndDate)
}

func TestCalculateAuthorizedSchedule_AuthorityDeduplicationRedactionImmutabilityAndCitations(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)
	auth := fx.AuthorityAndReplay
	transition := auth.HoldToProjectTransition

	makeBasis := func(items []scheduling.WorkloadItem) (scheduling.WorkspaceBasis, time.Time) {
		return fx.resolveWorkspace(t, rawWorkspaceFixture{
			WorkspaceID:        fx.IDs.WorkspaceID,
			TimeZone:           "Asia/Jakarta",
			EvaluatedAt:        "2027-01-04T09:00:00+07:00",
			WorkingHoursPreset: "monToFriJakarta",
			CapacitySoftLimit:  ptr(int64(2)),
			WorkloadItems:      items,
		})
	}

	// 5A-1: Hold -> Project transition without double counting when both appear simultaneously
	preBasis, now := makeBasis([]scheduling.WorkloadItem{transition.HoldItem})
	preAccept, err := scheduling.CalculateAuthorizedSchedule(preBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000761"),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr("2027-01-04"),
			EstimatedTurnaroundWorkingDays: 5,
		},
	}, now)
	require.NoError(t, err)

	postBasis, _ := makeBasis([]scheduling.WorkloadItem{transition.HoldItem, transition.ConvertedProjectItem})
	postAccept, err := scheduling.CalculateAuthorizedSchedule(postBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000762"),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr("2027-01-04"),
			EstimatedTurnaroundWorkingDays: 5,
		},
	}, now)
	require.NoError(t, err)
	assert.Equal(t, int64(2), preAccept.Capacity.PeakCount)
	assert.Equal(t, int64(2), postAccept.Capacity.PeakCount)
	assert.Equal(t, int64(1), preAccept.Capacity.DailyBreakdown[0].ValidHoldCount)
	assert.Equal(t, int64(0), preAccept.Capacity.DailyBreakdown[0].ActiveProjectCount)
	assert.Equal(t, int64(0), postAccept.Capacity.DailyBreakdown[0].ValidHoldCount)
	assert.Equal(t, int64(1), postAccept.Capacity.DailyBreakdown[0].ActiveProjectCount)

	// 5A-2: Evaluating Commission A itself before (proposed_start) vs after (agreed_start) acceptance
	selfPre, err := scheduling.CalculateAuthorizedSchedule(preBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000763"),
		Commission:    scheduling.CommissionContext{CommissionID: *transition.HoldItem.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr("2027-01-04"),
			EstimatedTurnaroundWorkingDays: 5,
		},
	}, now)
	require.NoError(t, err)

	selfPost, err := scheduling.CalculateAuthorizedSchedule(postBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000764"),
		Commission: scheduling.CommissionContext{
			CommissionID:   *transition.HoldItem.CommissionID,
			Status:         scheduling.CommissionStatusAgreed,
			AgreementDates: transition.ConvertedProjectItem.AgreementDates,
		},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginAgreedStart,
			EstimatedTurnaroundWorkingDays: 5,
		},
	}, now)
	require.NoError(t, err)
	assert.Equal(t, int64(1), selfPre.Capacity.PeakCount)
	assert.Equal(t, int64(1), selfPost.Capacity.PeakCount)
	assert.Equal(t, transition.ConvertedProjectItem.AgreementDates, selfPost.Dates.AgreementDates)
	assert.Nil(t, selfPost.Dates.ProposedStartDate)
	assert.Nil(t, selfPost.Dates.ProposedDeliveryDate)
	assert.Nil(t, selfPost.DraftRevision)

	// Repeated Project entries sharing the same ItemID must deduplicate to count once
	dupBasis, _ := makeBasis([]scheduling.WorkloadItem{transition.ConvertedProjectItem, transition.ConvertedProjectItem})
	dupOut, err := scheduling.CalculateAuthorizedSchedule(dupBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000766"),
		Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
		Request: scheduling.AuthorizedScheduleRequest{
			ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
			ProposedStartDate:              ptr("2027-01-04"),
			EstimatedTurnaroundWorkingDays: 5,
		},
	}, now)
	require.NoError(t, err)
	assert.Equal(t, int64(2), dupOut.Capacity.PeakCount)
	assert.False(t, dupOut.Capacity.ExceedsSoftLimit)
	assert.Equal(t, int64(1), dupOut.Capacity.DailyBreakdown[0].ActiveProjectCount)

	// 5B: Warnings disabled (capacitySoftLimit: null) -> visible calculation, no confirmation gate
	disabledBasis, disabledNow := fx.resolveWorkspace(t, fx.PeakVsRangeOverlap.BaseWorkspace)
	disabledBasis.CapacitySoftLimit = nil
	disabledBasis.WorkloadItems = append(disabledBasis.WorkloadItems, fx.PeakVsRangeOverlap.ValidHoldItem)
	disabledSend, err := scheduling.CheckProposalSendCapacity(disabledBasis, scheduling.ProposalSendCheckInput{
		CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000765"),
		Commission:    fx.PeakVsRangeOverlap.CommissionContext,
		Request: scheduling.ProposalSendCheckRequest{
			DraftRevision:                  2,
			ProposedStartDate:              "2027-01-04",
			ProposedDeliveryDate:           "2027-01-15",
			EstimatedTurnaroundWorkingDays: 10,
		},
	}, disabledNow)
	require.NoError(t, err)
	assert.True(t, disabledSend.SendPermitted)
	assert.Equal(t, scheduling.GateWarningsDisabled, disabledSend.ConfirmationGate)
	assert.Equal(t, int64(3), disabledSend.Calculation.Capacity.PeakCount)
	assert.Nil(t, disabledSend.Calculation.Capacity.SoftLimit)
	assert.False(t, disabledSend.Calculation.Capacity.WarningsEnabled)
	assert.False(t, disabledSend.Calculation.Capacity.ExceedsSoftLimit)
	assert.Equal(t, scheduling.RiskStateWarningsDisabled, disabledSend.Calculation.Capacity.RiskState)
	assert.False(t, disabledSend.Calculation.Capacity.ConfirmationRequired)
	assert.Equal(t, scheduling.AlternativeOutcomeNotRequired, disabledSend.Calculation.Alternatives.Outcome)

	// 5C: Redaction, immutability against caller input mutation, and Citation alignment
	liveBasis, liveNow := fx.resolveWorkspace(t, fx.PeakVsRangeOverlap.BaseWorkspace)
	liveBasis.WorkloadItems = append(liveBasis.WorkloadItems, fx.PeakVsRangeOverlap.ValidHoldItem)
	quote := fx.QuoteSnapshots["commissionQuote10Days"]
	liveInput := scheduling.AuthorizedScheduleInput{
		CalculationID: fx.IDs.ScheduleCalculationIDSnapshot,
		Commission:    fx.PeakVsRangeOverlap.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       fx.PeakVsRangeOverlap.AuthorizedRequest,
	}

	t0Snap, err := scheduling.CalculateAuthorizedSchedule(liveBasis, liveInput, liveNow)
	require.NoError(t, err)

	basisBytes, err := json.Marshal(liveBasis)
	require.NoError(t, err)
	snapBytes, err := json.Marshal(t0Snap)
	require.NoError(t, err)
	for _, secret := range auth.ForbiddenForeignSecrets {
		assert.Contains(t, string(basisBytes), secret, "fixture precondition: secret %s must exist in input basis", secret)
		assert.NotContains(t, string(snapBytes), secret, "redacted result must never leak %s", secret)
	}

	// Mutate caller-owned basis/inputs after calculation and verify t0Snap is unaffected
	*liveBasis.CapacitySoftLimit = 4
	liveBasis.WorkloadItems[3].Status = string(scheduling.HoldStatusReleased)
	liveBasis.WorkingHours[0].StartTime = "10:00"
	*liveInput.Request.DraftRevision = 99
	assert.Equal(t, int64(2), *t0Snap.Capacity.SoftLimit)
	assert.Equal(t, int64(3), t0Snap.Capacity.PeakCount)
	assert.Equal(t, int64(2), *t0Snap.DraftRevision)

	// Re-evaluate mutated live schedule and confirm t0Snap remains distinct
	liveInput.Request.DraftRevision = ptr(int64(2))
	t1Snap, err := scheduling.CalculateAuthorizedSchedule(liveBasis, liveInput, liveNow)
	require.NoError(t, err)
	assert.Equal(t, int64(2), t1Snap.Capacity.PeakCount)
	assert.Equal(t, int64(4), *t1Snap.Capacity.SoftLimit)
	assert.NotEqual(t, t0Snap.Capacity.PeakCount, t1Snap.Capacity.PeakCount)

	// Resolve all canonical CalculationLine Citation pointers and validate against messaging v2 schema
	var snapDoc any
	require.NoError(t, json.Unmarshal(snapBytes, &snapDoc))
	citations := make([]any, 0, len(auth.CitationPointers))
	for _, pointer := range auth.CitationPointers {
		val := resolveJSONPointer(t, snapDoc, pointer)
		assert.NotNil(t, val, "pointer %s resolved to nil unexpectedly", pointer)
		citations = append(citations, map[string]any{
			"source":  map[string]any{"kind": "ScheduleCalculation", "id": t0Snap.CalculationID.String()},
			"locator": map[string]any{"kind": "CalculationLine", "pointer": pointer},
		})
	}

	analysisResult := map[string]any{
		"scheduleRef":        map[string]any{"kind": t0Snap.ScheduleRef.Kind, "id": t0Snap.ScheduleRef.ID.String()},
		"changeGroups":       []any{},
		"suggestedQuestions": []any{},
		"unknowns":           []any{},
		"findings": []any{
			map[string]any{
				"kind":      "Calculation",
				"text":      "Peak daily workload reaches 3 on 2027-01-07 and 2027-01-08 against soft limit 2.",
				"citations": citations,
			},
		},
	}
	schemaDir := filepath.Join(repoRoot(t), "contracts", "messaging", "v2", "schemas")
	compiler := jsonschema.NewCompiler()
	schemaFiles, err := filepath.Glob(filepath.Join(schemaDir, "*.schema.json"))
	require.NoError(t, err)
	require.NotEmpty(t, schemaFiles)
	for _, file := range schemaFiles {
		raw, readErr := os.ReadFile(file)
		require.NoError(t, readErr)
		doc, decErr := jsonschema.UnmarshalJSON(strings.NewReader(string(raw)))
		require.NoError(t, decErr)
		m, ok := doc.(map[string]any)
		require.True(t, ok)
		id, ok := m["$id"].(string)
		require.True(t, ok)
		require.NoError(t, compiler.AddResource(id, doc))
	}
	compiled, err := compiler.Compile("https://schemas.beresin.example/messaging/v2/analysis-result.schema.json")
	require.NoError(t, err)
	require.NoError(t, compiled.Validate(analysisResult), "AnalysisResult with ScheduleCalculation Citations must validate against messaging v2 schema")
}

func TestCalculateSchedule_DomainAndWireRejections(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)
	baseBasis, now := fx.resolveWorkspace(t, fx.PeakVsRangeOverlap.BaseWorkspace)
	baseReq := scheduling.AuthorizedScheduleRequest{
		ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
		ProposedStartDate:              ptr("2027-01-04"),
		EstimatedTurnaroundWorkingDays: 5,
	}

	resolveQuoteForRef := func(ref *scheduling.QuoteCalculationRef) *scheduling.QuoteSnapshot {
		if ref == nil {
			return nil
		}
		for _, snap := range fx.QuoteSnapshots {
			if snap.CalculationID == ref.ID {
				cp := snap
				return &cp
			}
		}
		return nil
	}

	for _, tc := range fx.DomainRejections {
		t.Run(tc.ID, func(t *testing.T) {
			t.Parallel()
			basis := baseBasis
			if tc.TimeZoneOverride != nil {
				basis.TimeZone = *tc.TimeZoneOverride
			}
			if tc.WorkingHoursOverride != nil {
				basis.WorkingHours = tc.WorkingHoursOverride
			}
			if tc.CalendarExceptionsOverride != nil {
				basis.CalendarExceptions = tc.CalendarExceptionsOverride
			}
			req := baseReq
			if tc.Request != nil {
				req = *tc.Request
			}
			_, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
				CalculationID: uuid.MustParse("61000000-0000-4000-8000-000000000790"),
				Commission:    fx.PeakVsRangeOverlap.CommissionContext,
				QuoteSnapshot: resolveQuoteForRef(req.QuoteRef),
				Request:       req,
			}, now)
			prob := requireProblemError(t, err, tc.ExpectedStatus, tc.ExpectedCode)
			if tc.ExpectedStatus == http.StatusUnprocessableEntity {
				assert.Empty(t, prob.Errors, "422 basis/domain rejections must not leak internal Workspace paths")
			}
		})
	}

	// Worker seam: foreign quoteRef returns non-disclosing 403 schedule_access_denied even when Working Hours are invalid
	t.Run("worker_foreign_quote_ref_before_invalid_working_hours", func(t *testing.T) {
		t.Parallel()
		badHoursBasis := baseBasis
		badHoursBasis.WorkingHours = nil
		foreignQuote := fx.QuoteSnapshots["foreignQuote"]
		_, err := scheduling.CalculateWorkerSchedule(badHoursBasis, scheduling.WorkerScheduleInput{
			CalculationID: fx.IDs.ScheduleCalculationIDBase,
			Commission:    fx.PeakVsRangeOverlap.CommissionContext,
			QuoteSnapshot: &foreignQuote,
			Request: scheduling.WorkerScheduleRequest{
				ProposedStartDate:              "2027-01-04",
				EstimatedTurnaroundWorkingDays: 10,
				QuoteRef: &scheduling.QuoteCalculationRef{
					Kind: scheduling.RefKindQuoteCalculation,
					ID:   fx.IDs.ForeignQuoteCalculationID,
				},
			},
		}, now)
		prob := requireProblemError(t, err, http.StatusForbidden, scheduling.CodeScheduleAccessDenied)
		assert.Empty(t, prob.Errors)
	})

	// Worker seam: stale Draft revision maps to 409 stale_run_input BEFORE Workspace basis 422 checks
	t.Run("worker_superseded_draft_precedes_invalid_working_hours", func(t *testing.T) {
		t.Parallel()
		badHoursBasis := baseBasis
		badHoursBasis.WorkingHours = nil
		staleCtx := fx.PeakVsRangeOverlap.CommissionContext
		staleCtx.LiveDraftRevision = ptr(int64(3))
		_, err := scheduling.CalculateWorkerSchedule(badHoursBasis, scheduling.WorkerScheduleInput{
			CalculationID: fx.IDs.ScheduleCalculationIDBase,
			Commission:    staleCtx,
			Request: scheduling.WorkerScheduleRequest{
				ProposedStartDate:              "2027-01-04",
				EstimatedTurnaroundWorkingDays: 10,
				DraftRevision:                  ptr(int64(2)),
			},
		}, now)
		prob := requireProblemError(t, err, http.StatusConflict, scheduling.CodeStaleRunInput)
		assert.Empty(t, prob.Errors)
	})

	// Worker seam: foreign quoteRef still takes precedence over stale Draft revision (403 before 409)
	t.Run("worker_foreign_quote_ref_precedes_stale_draft", func(t *testing.T) {
		t.Parallel()
		staleCtx := fx.PeakVsRangeOverlap.CommissionContext
		staleCtx.LiveDraftRevision = ptr(int64(3))
		foreignQuote := fx.QuoteSnapshots["foreignQuote"]
		_, err := scheduling.CalculateWorkerSchedule(baseBasis, scheduling.WorkerScheduleInput{
			CalculationID: fx.IDs.ScheduleCalculationIDBase,
			Commission:    staleCtx,
			QuoteSnapshot: &foreignQuote,
			Request: scheduling.WorkerScheduleRequest{
				ProposedStartDate:              "2027-01-04",
				EstimatedTurnaroundWorkingDays: 10,
				DraftRevision:                  ptr(int64(2)),
				QuoteRef: &scheduling.QuoteCalculationRef{
					Kind: scheduling.RefKindQuoteCalculation,
					ID:   fx.IDs.ForeignQuoteCalculationID,
				},
			},
		}, now)
		prob := requireProblemError(t, err, http.StatusForbidden, scheduling.CodeScheduleAccessDenied)
		assert.Empty(t, prob.Errors)
	})

	// Draft revision requested when Commission has no live Draft -> 409 mismatch
	t.Run("draft_revision_without_live_draft_rejected_409", func(t *testing.T) {
		t.Parallel()
		noDraftCtx := fx.PeakVsRangeOverlap.CommissionContext
		noDraftCtx.LiveDraftRevision = nil
		_, err := scheduling.CalculateAuthorizedSchedule(baseBasis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    noDraftCtx,
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("2027-01-04"),
				EstimatedTurnaroundWorkingDays: 5,
				DraftRevision:                  ptr(int64(1)),
			},
		}, now)
		prob := requireProblemError(t, err, http.StatusConflict, scheduling.CodeDraftRevisionMismatch)
		assert.Empty(t, prob.Errors)
	})

	// Wire rejections matching wireSchemaRejections
	t.Run("zero_turnaround_rejected_400", func(t *testing.T) {
		t.Parallel()
		_, err := scheduling.CalculateAuthorizedSchedule(baseBasis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    fx.PeakVsRangeOverlap.CommissionContext,
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("2027-01-04"),
				EstimatedTurnaroundWorkingDays: 0,
			},
		}, now)
		prob := requireProblemError(t, err, http.StatusBadRequest, scheduling.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/estimatedTurnaroundWorkingDays", prob.Errors[0].Pointer)
	})

	t.Run("agreed_start_forbids_proposed_fields_and_draft_revision", func(t *testing.T) {
		t.Parallel()
		_, err := scheduling.CalculateAuthorizedSchedule(baseBasis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission: scheduling.CommissionContext{
				CommissionID:   fx.IDs.CommissionID,
				Status:         scheduling.CommissionStatusAgreed,
				AgreementDates: &scheduling.AgreementDateRange{StartDate: "2027-01-04", DeliveryDate: "2027-01-10"},
			},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginAgreedStart,
				ProposedStartDate:              ptr("2027-01-04"),
				EstimatedTurnaroundWorkingDays: 5,
			},
		}, now)
		prob := requireProblemError(t, err, http.StatusBadRequest, scheduling.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/proposedStartDate", prob.Errors[0].Pointer)
	})

	t.Run("confirmation_submission_within_capacity_rejected_400", func(t *testing.T) {
		t.Parallel()
		_, err := scheduling.CheckProposalSendCapacity(baseBasis, scheduling.ProposalSendCheckInput{
			CalculationID: uuid.New(),
			Commission:    fx.PeakVsRangeOverlap.CommissionContext,
			Request: scheduling.ProposalSendCheckRequest{
				DraftRevision:                  2,
				ProposedStartDate:              "2027-01-04",
				ProposedDeliveryDate:           "2027-01-15",
				EstimatedTurnaroundWorkingDays: 10,
				Confirmation: &scheduling.ProposalSendConfirmationSubmission{
					ConfirmedOverCapacity: true,
					Evidence: scheduling.SendConfirmationEvidence{
						DraftRevision:        2,
						ProposedStartDate:    "2027-01-04",
						ProposedDeliveryDate: "2027-01-15",
						PeakCount:            2,
						BusiestDates:         []string{"2027-01-07"},
						SoftLimit:            ptr(int64(2)),
						RiskState:            scheduling.RiskStateWithinCapacity,
					},
				},
			},
		}, now)
		prob := requireProblemError(t, err, http.StatusBadRequest, scheduling.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/confirmation/evidence/riskState", prob.Errors[0].Pointer)
	})

	t.Run("zero_clock_rejected_with_ErrInvalidWorkspaceBasis", func(t *testing.T) {
		t.Parallel()
		_, err := scheduling.CalculateAuthorizedSchedule(baseBasis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    fx.PeakVsRangeOverlap.CommissionContext,
			Request:       baseReq,
		}, time.Time{})
		require.ErrorIs(t, err, scheduling.ErrInvalidWorkspaceBasis)
	})

	t.Run("json_arrays_never_null", func(t *testing.T) {
		t.Parallel()
		res, err := scheduling.CalculateAuthorizedSchedule(baseBasis, scheduling.AuthorizedScheduleInput{
			CalculationID: fx.IDs.ScheduleCalculationIDBase,
			Commission:    fx.PeakVsRangeOverlap.CommissionContext,
			Request:       baseReq,
		}, now)
		require.NoError(t, err)
		raw, err := json.Marshal(res)
		require.NoError(t, err)
		s := string(raw)
		assert.Contains(t, s, `"partialWorkingDates":[]`)
		assert.Contains(t, s, `"conflicts":[]`)
		assert.Contains(t, s, `"items":[]`)
		assert.NotContains(t, s, `"skippedUnavailableDates":null`)
		assert.NotContains(t, s, `"busiestDates":null`)
		assert.NotContains(t, s, `"dailyBreakdown":null`)
	})

	t.Run("leap_year_and_invalid_calendar_date", func(t *testing.T) {
		t.Parallel()
		_, err := scheduling.CalculateAuthorizedSchedule(baseBasis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    fx.PeakVsRangeOverlap.CommissionContext,
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("2027-02-29"),
				EstimatedTurnaroundWorkingDays: 1,
			},
		}, now)
		prob := requireProblemError(t, err, http.StatusUnprocessableEntity, scheduling.CodeInvalidDateRange)
		assert.Empty(t, prob.Errors)

		leapBasis := baseBasis
		leapBasis.WorkloadItems = nil
		leapOut, err := scheduling.CalculateAuthorizedSchedule(leapBasis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("2028-02-29"),
				EstimatedTurnaroundWorkingDays: 1,
			},
		}, now)
		require.NoError(t, err)
		assert.Equal(t, "2028-02-29", leapOut.Dates.ProjectedDeliveryDate)
		assert.True(t, leapOut.Turnaround.StartDateCountedAsDayOne)
	})

	t.Run("utc_timed_intervals_project_in_workspace_iana_timezone", func(t *testing.T) {
		t.Parallel()
		tzBasis := baseBasis
		tzBasis.WorkloadItems = []scheduling.WorkloadItem{
			{
				// 15:00Z..17:00Z = 22:00+07..2027-01-06T00:00+07 (exact local midnight end -> Jan 5 only)
				ItemKind: scheduling.WorkloadKindExternalWork,
				ItemID:   uuid.New(),
				Periods: []scheduling.Interval{
					{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-01-05T15:00:00Z", EndsAt: "2027-01-05T17:00:00Z"},
				},
			},
			{
				// 16:30Z..17:30Z = 23:30+07..2027-01-06T00:30+07 (crosses local midnight -> Jan 5 & Jan 6)
				ItemKind: scheduling.WorkloadKindExternalWork,
				ItemID:   uuid.New(),
				Periods: []scheduling.Interval{
					{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-01-05T16:30:00Z", EndsAt: "2027-01-05T17:30:00Z"},
				},
			},
		}
		out, err := scheduling.CalculateAuthorizedSchedule(tzBasis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("2027-01-05"),
				ProposedDeliveryDate:           ptr("2027-01-06"),
				EstimatedTurnaroundWorkingDays: 2,
			},
		}, now)
		require.NoError(t, err)
		assert.Equal(t, int64(2), findDailySummary(t, out.Capacity.DailyBreakdown, "2027-01-05").ExternalWorkCount)
		assert.Equal(t, int64(1), findDailySummary(t, out.Capacity.DailyBreakdown, "2027-01-06").ExternalWorkCount)
	})

	t.Run("overlapping_exceptions_and_multi_decade_workload_bounded", func(t *testing.T) {
		t.Parallel()
		b := baseBasis
		b.CalendarExceptions = []scheduling.Interval{
			{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-01-04T09:00:00+07:00", EndsAt: "2027-01-04T13:00:00+07:00"},
			{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-01-04T11:00:00+07:00", EndsAt: "2027-01-04T15:00:00+07:00"},
		}
		b.WorkloadItems = []scheduling.WorkloadItem{
			{
				ItemKind: scheduling.WorkloadKindExternalWork,
				ItemID:   uuid.New(),
				Periods: []scheduling.Interval{
					{Kind: scheduling.IntervalKindAllDay, StartDate: "2020-01-01", EndDate: "2099-12-31"},
					{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-01-04T10:00:00+07:00", EndsAt: "2027-01-04T11:00:00+07:00"},
				},
			},
		}
		out, err := scheduling.CalculateAuthorizedSchedule(b, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("2027-01-04"),
				EstimatedTurnaroundWorkingDays: 1,
			},
		}, now)
		require.NoError(t, err)
		assert.Equal(t, []string{"2027-01-04"}, out.Turnaround.PartialWorkingDates)
		assert.Equal(t, int64(2), out.Capacity.PeakCount)
		assert.Equal(t, int64(1), findDailySummary(t, out.Capacity.DailyBreakdown, "2027-01-04").ExternalWorkCount)
	})

	t.Run("confirmation_invalidated_when_warnings_disabled_and_problem_json_shape", func(t *testing.T) {
		t.Parallel()
		disabledBasis := baseBasis
		disabledBasis.CapacitySoftLimit = nil
		_, err := scheduling.CheckProposalSendCapacity(disabledBasis, scheduling.ProposalSendCheckInput{
			CalculationID: uuid.New(),
			Commission:    fx.PeakVsRangeOverlap.CommissionContext,
			Request: scheduling.ProposalSendCheckRequest{
				DraftRevision:                  2,
				ProposedStartDate:              "2027-01-04",
				ProposedDeliveryDate:           "2027-01-15",
				EstimatedTurnaroundWorkingDays: 10,
				Confirmation: &scheduling.ProposalSendConfirmationSubmission{
					ConfirmedOverCapacity: true,
					Evidence: scheduling.SendConfirmationEvidence{
						DraftRevision:        2,
						ProposedStartDate:    "2027-01-04",
						ProposedDeliveryDate: "2027-01-15",
						PeakCount:            3,
						BusiestDates:         []string{"2027-01-07", "2027-01-08"},
						SoftLimit:            ptr(int64(2)),
						RiskState:            scheduling.RiskStateOverCapacity,
					},
				},
			},
		}, now)
		prob := requireConfirmationProblem(t, err, scheduling.CodeCapacityConfirmationInvalidated)
		assert.Contains(t, prob.InvalidationReasons, scheduling.InvalidationSoftLimitChanged)
		assert.Contains(t, prob.InvalidationReasons, scheduling.InvalidationRiskStateChanged)
		raw, marshalErr := json.Marshal(prob)
		require.NoError(t, marshalErr)
		assert.Contains(t, string(raw), `"softLimit":null`)
		assert.Contains(t, string(raw), `"invalidationReasons"`)
	})

	t.Run("empty_working_hours_rejected_422", func(t *testing.T) {
		t.Parallel()
		emptyHours := baseBasis
		emptyHours.WorkingHours = []scheduling.WorkingPeriod{}
		_, err := scheduling.CalculateAuthorizedSchedule(emptyHours, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    fx.PeakVsRangeOverlap.CommissionContext,
			Request:       baseReq,
		}, now)
		prob := requireProblemError(t, err, http.StatusUnprocessableEntity, scheduling.CodeInvalidWorkingHours)
		assert.Empty(t, prob.Errors)
	})

	t.Run("additional_wire_rejections_400", func(t *testing.T) {
		t.Parallel()
		// Non-ISO date syntax on request -> 400 invalid_request
		_, err := scheduling.CalculateAuthorizedSchedule(baseBasis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    fx.PeakVsRangeOverlap.CommissionContext,
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("not-a-date"),
				EstimatedTurnaroundWorkingDays: 5,
			},
		}, now)
		prob := requireProblemError(t, err, http.StatusBadRequest, scheduling.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/proposedStartDate", prob.Errors[0].Pointer)

		// proposedDeliveryDate & draftRevision forbidden on agreed_start
		agreedCtx := scheduling.CommissionContext{
			CommissionID:   fx.IDs.CommissionID,
			Status:         scheduling.CommissionStatusAgreed,
			AgreementDates: &scheduling.AgreementDateRange{StartDate: "2027-01-04", DeliveryDate: "2027-01-10"},
		}
		_, err = scheduling.CalculateAuthorizedSchedule(baseBasis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    agreedCtx,
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginAgreedStart,
				ProposedDeliveryDate:           ptr("2027-01-10"),
				EstimatedTurnaroundWorkingDays: 5,
			},
		}, now)
		prob = requireProblemError(t, err, http.StatusBadRequest, scheduling.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/proposedDeliveryDate", prob.Errors[0].Pointer)

		_, err = scheduling.CalculateAuthorizedSchedule(baseBasis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    agreedCtx,
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginAgreedStart,
				DraftRevision:                  ptr(int64(1)),
				EstimatedTurnaroundWorkingDays: 5,
			},
		}, now)
		prob = requireProblemError(t, err, http.StatusBadRequest, scheduling.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/draftRevision", prob.Errors[0].Pointer)

		// confirmedOverCapacity: false -> 400 invalid_request
		_, err = scheduling.CheckProposalSendCapacity(baseBasis, scheduling.ProposalSendCheckInput{
			CalculationID: uuid.New(),
			Commission:    fx.PeakVsRangeOverlap.CommissionContext,
			Request: scheduling.ProposalSendCheckRequest{
				DraftRevision:                  2,
				ProposedStartDate:              "2027-01-04",
				ProposedDeliveryDate:           "2027-01-15",
				EstimatedTurnaroundWorkingDays: 10,
				Confirmation: &scheduling.ProposalSendConfirmationSubmission{
					ConfirmedOverCapacity: false,
					Evidence: scheduling.SendConfirmationEvidence{
						DraftRevision:        2,
						ProposedStartDate:    "2027-01-04",
						ProposedDeliveryDate: "2027-01-15",
						PeakCount:            3,
						BusiestDates:         []string{"2027-01-07"},
						SoftLimit:            ptr(int64(2)),
						RiskState:            scheduling.RiskStateOverCapacity,
					},
				},
			},
		}, now)
		prob = requireProblemError(t, err, http.StatusBadRequest, scheduling.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/confirmation/confirmedOverCapacity", prob.Errors[0].Pointer)

		// Duplicate busiestDates in confirmation evidence -> 400 invalid_request
		_, err = scheduling.CheckProposalSendCapacity(baseBasis, scheduling.ProposalSendCheckInput{
			CalculationID: uuid.New(),
			Commission:    fx.PeakVsRangeOverlap.CommissionContext,
			Request: scheduling.ProposalSendCheckRequest{
				DraftRevision:                  2,
				ProposedStartDate:              "2027-01-04",
				ProposedDeliveryDate:           "2027-01-15",
				EstimatedTurnaroundWorkingDays: 10,
				Confirmation: &scheduling.ProposalSendConfirmationSubmission{
					ConfirmedOverCapacity: true,
					Evidence: scheduling.SendConfirmationEvidence{
						DraftRevision:        2,
						ProposedStartDate:    "2027-01-04",
						ProposedDeliveryDate: "2027-01-15",
						PeakCount:            3,
						BusiestDates:         []string{"2027-01-07", "2027-01-07"},
						SoftLimit:            ptr(int64(2)),
						RiskState:            scheduling.RiskStateOverCapacity,
					},
				},
			},
		}, now)
		prob = requireProblemError(t, err, http.StatusBadRequest, scheduling.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/confirmation/evidence/busiestDates/1", prob.Errors[0].Pointer)
	})
}

func TestMarshaledResultsValidateAgainstOpenAPIv2Schemas(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)
	root := repoRoot(t)

	compiler := jsonschema.NewCompiler()
	msgDir := filepath.Join(root, "contracts", "messaging", "v2", "schemas")
	msgFiles, err := filepath.Glob(filepath.Join(msgDir, "*.schema.json"))
	require.NoError(t, err)
	for _, file := range msgFiles {
		raw, readErr := os.ReadFile(file)
		require.NoError(t, readErr)
		doc, decErr := jsonschema.UnmarshalJSON(strings.NewReader(string(raw)))
		require.NoError(t, decErr)
		relURL := "https://beresin.local/contracts/messaging/v2/schemas/" + filepath.Base(file)
		require.NoError(t, compiler.AddResource(relURL, doc))
		if m, ok := doc.(map[string]any); ok {
			if id, ok := m["$id"].(string); ok {
				require.NoError(t, compiler.AddResource(id, doc))
			}
		}
	}

	openapiPath := filepath.Join(root, "contracts", "http", "v2", "openapi.yaml")
	openapiRaw, err := os.ReadFile(openapiPath)
	require.NoError(t, err)
	var openapiDoc any
	require.NoError(t, yaml.Unmarshal(openapiRaw, &openapiDoc))
	// Round-trip via JSON so numeric types match jsonschema/v6 expectations.
	openapiJSON, err := json.Marshal(openapiDoc)
	require.NoError(t, err)
	openapiDecoded, err := jsonschema.UnmarshalJSON(strings.NewReader(string(openapiJSON)))
	require.NoError(t, err)
	const openapiURL = "https://beresin.local/contracts/http/v2/openapi.yaml"
	require.NoError(t, compiler.AddResource(openapiURL, openapiDecoded))

	validateSchema := func(t *testing.T, schemaName string, value any) {
		t.Helper()
		sch, compErr := compiler.Compile(openapiURL + "#/components/schemas/" + schemaName)
		require.NoError(t, compErr, "compile schema %s", schemaName)
		raw, marErr := json.Marshal(value)
		require.NoError(t, marErr)
		decoded, decErr := jsonschema.UnmarshalJSON(strings.NewReader(string(raw)))
		require.NoError(t, decErr)
		require.NoError(t, sch.Validate(decoded), "validate %s against OpenAPI v2 schema", schemaName)
	}

	scenario := fx.PeakVsRangeOverlap
	baseBasis, now := fx.resolveWorkspace(t, scenario.BaseWorkspace)
	quote := fx.QuoteSnapshots["commissionQuote10Days"]
	withHoldBasis := baseBasis
	withHoldBasis.WorkloadItems = append(append([]scheduling.WorkloadItem(nil), baseBasis.WorkloadItems...), scenario.ValidHoldItem)

	// 1. AuthorizedScheduleCalculationResult (over_capacity + alternatives_found)
	holdRes, err := scheduling.CalculateAuthorizedSchedule(withHoldBasis, scheduling.AuthorizedScheduleInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       scenario.AuthorizedRequest,
	}, now)
	require.NoError(t, err)
	validateSchema(t, "AuthorizedScheduleCalculationResult", holdRes)

	// 2. ProposalSendCapacityCheckResult (within_capacity)
	sendReq := scheduling.ProposalSendCheckRequest{
		DraftRevision:                  2,
		ProposedStartDate:              "2027-01-04",
		ProposedDeliveryDate:           "2027-01-15",
		EstimatedTurnaroundWorkingDays: 10,
		QuoteRef:                       scenario.AuthorizedRequest.QuoteRef,
	}
	okSend, err := scheduling.CheckProposalSendCapacity(baseBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDBase,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       sendReq,
	}, now)
	require.NoError(t, err)
	validateSchema(t, "ProposalSendCapacityCheckResult", okSend)

	// 3. CapacityConfirmationProblem (capacity_confirmation_required & capacity_confirmation_invalidated & stale_draft)
	_, err = scheduling.CheckProposalSendCapacity(withHoldBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       sendReq,
	}, now)
	reqProb := requireConfirmationProblem(t, err, scheduling.CodeCapacityConfirmationRequired)
	validateSchema(t, "CapacityConfirmationProblem", reqProb)

	invReq := sendReq
	invReq.ProposedDeliveryDate = "2027-01-18"
	invReq.Confirmation = &scheduling.ProposalSendConfirmationSubmission{
		ConfirmedOverCapacity: true,
		Evidence:              *reqProb.CurrentEvidence,
	}
	_, err = scheduling.CheckProposalSendCapacity(withHoldBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       invReq,
	}, now)
	invProb := requireConfirmationProblem(t, err, scheduling.CodeCapacityConfirmationInvalidated)
	validateSchema(t, "CapacityConfirmationProblem", invProb)

	staleReq := sendReq
	staleReq.DraftRevision = 1
	_, err = scheduling.CheckProposalSendCapacity(withHoldBasis, scheduling.ProposalSendCheckInput{
		CalculationID: fx.IDs.ScheduleCalculationIDHold,
		Commission:    scenario.CommissionContext,
		QuoteSnapshot: &quote,
		Request:       staleReq,
	}, now)
	staleProb := requireConfirmationProblem(t, err, scheduling.CodeStaleDraft)
	validateSchema(t, "CapacityConfirmationProblem", staleProb)
}

func TestCalculateSchedule_ExtremeDatesAndDateLineTransitions(t *testing.T) {
	t.Parallel()
	fx := loadConformanceFixtures(t)

	allDaysHours := []scheduling.WorkingPeriod{
		{DayOfWeek: scheduling.DaySunday, StartTime: "09:00", EndTime: "17:00"},
		{DayOfWeek: scheduling.DayMonday, StartTime: "09:00", EndTime: "17:00"},
		{DayOfWeek: scheduling.DayTuesday, StartTime: "09:00", EndTime: "17:00"},
		{DayOfWeek: scheduling.DayWednesday, StartTime: "09:00", EndTime: "17:00"},
		{DayOfWeek: scheduling.DayThursday, StartTime: "09:00", EndTime: "17:00"},
		{DayOfWeek: scheduling.DayFriday, StartTime: "09:00", EndTime: "17:00"},
		{DayOfWeek: scheduling.DaySaturday, StartTime: "09:00", EndTime: "17:00"},
	}

	// 1. Completed projection near 9999-12-31 clamps searchWindowEndDate instead of failing
	t.Run("near_max_date_clamps_search_window_end", func(t *testing.T) {
		t.Parallel()
		basis := scheduling.WorkspaceBasis{
			WorkspaceID:       fx.IDs.WorkspaceID,
			TimeZone:          "UTC",
			WorkingHours:      allDaysHours,
			CapacitySoftLimit: ptr(int64(2)),
		}
		now := time.Date(9999, 10, 4, 9, 0, 0, 0, time.UTC)
		res, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("9999-10-04"),
				EstimatedTurnaroundWorkingDays: 1,
			},
		}, now)
		require.NoError(t, err)
		assert.Equal(t, "9999-10-04", res.Dates.ProjectedDeliveryDate)
		assert.Equal(t, "9999-10-04", res.Alternatives.SearchWindowStartDate)
		assert.Equal(t, "9999-12-31", res.Alternatives.SearchWindowEndDate)
		assert.Equal(t, scheduling.AlternativeSearchWindowCalendarDays, res.Alternatives.SearchWindowCalendarDays)
		assert.Equal(t, scheduling.AlternativeOutcomeNotRequired, res.Alternatives.Outcome)
	})

	// 2. Disjoint evaluatedRange and searchWindow skip the unreferenced gap
	t.Run("disjoint_evaluated_and_search_windows_skip_gap", func(t *testing.T) {
		t.Parallel()
		basis := scheduling.WorkspaceBasis{
			WorkspaceID:       fx.IDs.WorkspaceID,
			TimeZone:          "UTC",
			WorkingHours:      allDaysHours,
			CapacitySoftLimit: ptr(int64(1)),
			WorkloadItems: []scheduling.WorkloadItem{
				{
					ItemKind: scheduling.WorkloadKindExternalWork,
					ItemID:   uuid.New(),
					Periods: []scheduling.Interval{
						{Kind: scheduling.IntervalKindAllDay, StartDate: "0001-01-01", EndDate: "2027-01-10"},
					},
				},
			},
		}
		now := time.Date(2027, 1, 4, 9, 0, 0, 0, time.UTC)
		res, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("0001-01-01"),
				ProposedDeliveryDate:           ptr("0001-01-03"),
				EstimatedTurnaroundWorkingDays: 3,
			},
		}, now)
		require.NoError(t, err)
		assert.Equal(t, int64(2), res.Capacity.PeakCount)
		assert.Equal(t, scheduling.RiskStateOverCapacity, res.Capacity.RiskState)
		assert.Equal(t, scheduling.AlternativeOutcomeFound, res.Alternatives.Outcome)
		require.NotEmpty(t, res.Alternatives.Items)
		assert.Equal(t, "2027-01-11", res.Alternatives.Items[0].StartDate)
	})

	// 3. Oversized evaluatedRange span rejected with 422 invalid_date_range
	t.Run("oversized_evaluated_range_rejected_422", func(t *testing.T) {
		t.Parallel()
		basis := scheduling.WorkspaceBasis{
			WorkspaceID:       fx.IDs.WorkspaceID,
			TimeZone:          "UTC",
			WorkingHours:      allDaysHours,
			CapacitySoftLimit: ptr(int64(2)),
		}
		now := time.Date(2027, 1, 4, 9, 0, 0, 0, time.UTC)

		// proposed_start spanning 0001-01-01..9999-12-31
		_, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("0001-01-01"),
				ProposedDeliveryDate:           ptr("9999-12-31"),
				EstimatedTurnaroundWorkingDays: 1,
			},
		}, now)
		prob := requireProblemError(t, err, http.StatusUnprocessableEntity, scheduling.CodeInvalidDateRange)
		assert.Empty(t, prob.Errors)

		// agreed_start spanning > MaxEvaluatedRangeDays
		_, err = scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission: scheduling.CommissionContext{
				CommissionID:   fx.IDs.CommissionID,
				Status:         scheduling.CommissionStatusAgreed,
				AgreementDates: &scheduling.AgreementDateRange{StartDate: "2027-01-01", DeliveryDate: "2037-01-01"},
			},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginAgreedStart,
				EstimatedTurnaroundWorkingDays: 1,
			},
		}, now)
		prob = requireProblemError(t, err, http.StatusUnprocessableEntity, scheduling.CodeInvalidDateRange)
		assert.Empty(t, prob.Errors)
	})

	// 4. Pacific/Kwajalein 1969-09-30 23-hour backward offset drop resolves to earlier occurrence
	t.Run("kwajalein_1969_date_line_repeat_uses_earlier_occurrence", func(t *testing.T) {
		t.Parallel()
		basis := scheduling.WorkspaceBasis{
			WorkspaceID:  fx.IDs.WorkspaceID,
			TimeZone:     "Pacific/Kwajalein",
			WorkingHours: allDaysHours,
			CalendarExceptions: []scheduling.Interval{
				// Covers 1969-09-30 08:00..18:00 at the earlier +11 occurrence (21:00Z..07:00Z),
				// completely blocking Tuesday 09:00..17:00 (22:00Z..06:00Z).
				{Kind: scheduling.IntervalKindTimed, StartsAt: "1969-09-29T21:00:00Z", EndsAt: "1969-09-30T07:00:00Z"},
			},
			CapacitySoftLimit: ptr(int64(2)),
		}
		now := time.Date(1969, 9, 29, 0, 0, 0, 0, time.UTC)
		res, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("1969-09-30"),
				EstimatedTurnaroundWorkingDays: 1,
			},
		}, now)
		require.NoError(t, err)
		assert.False(t, res.Turnaround.StartDateCountedAsDayOne)
		assert.Equal(t, []string{"1969-09-30"}, res.Turnaround.SkippedUnavailableDates)
		assert.Equal(t, "1969-10-01", res.Dates.ProjectedDeliveryDate)
	})

	// 5 & 6. Pacific/Apia skipped local date 2011-12-30 has zero working time and zero timed workload
	t.Run("apia_skipped_date_non_working_and_not_counted_for_timed_workload", func(t *testing.T) {
		t.Parallel()
		basis := scheduling.WorkspaceBasis{
			WorkspaceID:       fx.IDs.WorkspaceID,
			TimeZone:          "Pacific/Apia",
			WorkingHours:      allDaysHours,
			CapacitySoftLimit: ptr(int64(2)),
			WorkloadItems: []scheduling.WorkloadItem{
				{
					// 1-hour interval spanning the skipped date line jump: touches Dec 29 and Dec 31 only.
					ItemKind: scheduling.WorkloadKindExternalWork,
					ItemID:   uuid.New(),
					Periods: []scheduling.Interval{
						{
							Kind:     scheduling.IntervalKindTimed,
							StartsAt: "2011-12-29T23:30:00-10:00",
							EndsAt:   "2011-12-31T00:30:00+14:00",
						},
					},
				},
			},
		}
		now := time.Date(2011, 12, 29, 12, 0, 0, 0, time.UTC)
		calcID := uuid.New()
		webRes, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
			CalculationID: calcID,
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("2011-12-29"),
				EstimatedTurnaroundWorkingDays: 2,
			},
		}, now)
		require.NoError(t, err)

		workerRes, err := scheduling.CalculateWorkerSchedule(basis, scheduling.WorkerScheduleInput{
			CalculationID: calcID,
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.WorkerScheduleRequest{
				ProposedStartDate:              "2011-12-29",
				EstimatedTurnaroundWorkingDays: 2,
			},
		}, now)
		require.NoError(t, err)
		assert.Equal(t, webRes, workerRes)

		assert.Equal(t, "2011-12-31", webRes.Dates.ProjectedDeliveryDate)
		assert.Equal(t, []string{"2011-12-30"}, webRes.Turnaround.SkippedUnavailableDates)

		dec29 := findDailySummary(t, webRes.Capacity.DailyBreakdown, "2011-12-29")
		dec30 := findDailySummary(t, webRes.Capacity.DailyBreakdown, "2011-12-30")
		dec31 := findDailySummary(t, webRes.Capacity.DailyBreakdown, "2011-12-31")
		assert.Equal(t, scheduling.WorkingDayFull, dec29.WorkingDayState)
		assert.Equal(t, int64(1), dec29.ExternalWorkCount)
		assert.Equal(t, scheduling.WorkingDayNone, dec30.WorkingDayState)
		assert.Equal(t, int64(0), dec30.ExternalWorkCount)
		assert.Equal(t, scheduling.WorkingDayFull, dec31.WorkingDayState)
		assert.Equal(t, int64(1), dec31.ExternalWorkCount)
	})

	// 7. America/Toronto 1919-03-31: midnight falls inside 30m gap (actual day starts at 00:30 EDT)
	t.Run("toronto_1919_midnight_gap_uses_actual_date_start", func(t *testing.T) {
		t.Parallel()
		basis := scheduling.WorkspaceBasis{
			WorkspaceID: fx.IDs.WorkspaceID,
			TimeZone:    "America/Toronto",
			WorkingHours: []scheduling.WorkingPeriod{
				{DayOfWeek: scheduling.DayMonday, StartTime: "00:30", EndTime: "00:45"},
			},
			CapacitySoftLimit: ptr(int64(2)),
			WorkloadItems: []scheduling.WorkloadItem{
				{
					ItemKind: scheduling.WorkloadKindExternalWork,
					ItemID:   uuid.New(),
					Periods: []scheduling.Interval{
						{
							Kind:     scheduling.IntervalKindTimed,
							StartsAt: "1919-03-31T00:30:00-04:00",
							EndsAt:   "1919-03-31T01:00:00-04:00",
						},
					},
				},
			},
		}
		now := time.Date(1919, 3, 30, 12, 0, 0, 0, time.UTC)
		res, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("1919-03-31"),
				EstimatedTurnaroundWorkingDays: 1,
			},
		}, now)
		require.NoError(t, err)
		assert.True(t, res.Turnaround.StartDateCountedAsDayOne)
		assert.Equal(t, "1919-03-31", res.Dates.ProjectedDeliveryDate)
		mar31 := findDailySummary(t, res.Capacity.DailyBreakdown, "1919-03-31")
		assert.Equal(t, scheduling.WorkingDayFull, mar31.WorkingDayState)
		assert.Equal(t, int64(1), mar31.ExternalWorkCount)
	})

	// 8. America/Goose_Bay 1988-10-29: later occurrence of Oct 29 after Oct 30 00:01 falls back
	t.Run("goose_bay_1988_preserves_later_occurrence_workload", func(t *testing.T) {
		t.Parallel()
		basis := scheduling.WorkspaceBasis{
			WorkspaceID:       fx.IDs.WorkspaceID,
			TimeZone:          "America/Goose_Bay",
			WorkingHours:      allDaysHours,
			CapacitySoftLimit: ptr(int64(1)),
			WorkloadItems: []scheduling.WorkloadItem{
				{
					ItemKind: scheduling.WorkloadKindExternalWork,
					ItemID:   uuid.New(),
					Periods: []scheduling.Interval{
						{
							Kind:     scheduling.IntervalKindTimed,
							StartsAt: "1988-10-29T23:15:00-04:00",
							EndsAt:   "1988-10-29T23:45:00-04:00",
						},
					},
				},
			},
		}
		now := time.Date(1988, 10, 29, 12, 0, 0, 0, time.UTC)
		res, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("1988-10-29"),
				ProposedDeliveryDate:           ptr("1988-10-30"),
				EstimatedTurnaroundWorkingDays: 2,
			},
		}, now)
		require.NoError(t, err)
		assert.Equal(t, int64(2), res.Capacity.PeakCount)
		assert.Equal(t, scheduling.RiskStateOverCapacity, res.Capacity.RiskState)
		assert.True(t, res.Capacity.ConfirmationRequired)
		assert.Equal(t, int64(1), findDailySummary(t, res.Capacity.DailyBreakdown, "1988-10-29").ExternalWorkCount)
		assert.Equal(t, int64(0), findDailySummary(t, res.Capacity.DailyBreakdown, "1988-10-30").ExternalWorkCount)
	})

	// 9. America/Goose_Bay 1987-10-25: timed interval crossing backward midnight jump (00:01 -> 23:01 prev day)
	t.Run("goose_bay_1987_backward_midnight_jump_accepted_and_counted_on_both_dates", func(t *testing.T) {
		t.Parallel()
		basis := scheduling.WorkspaceBasis{
			WorkspaceID:       fx.IDs.WorkspaceID,
			TimeZone:          "America/Goose_Bay",
			WorkingHours:      allDaysHours,
			CapacitySoftLimit: ptr(int64(2)),
			WorkloadItems: []scheduling.WorkloadItem{
				{
					ItemKind: scheduling.WorkloadKindExternalWork,
					ItemID:   uuid.New(),
					Periods: []scheduling.Interval{
						{
							Kind:     scheduling.IntervalKindTimed,
							StartsAt: "1987-10-25T03:00:00Z",
							EndsAt:   "1987-10-25T03:30:00Z",
						},
					},
				},
			},
		}
		now := time.Date(1987, 10, 23, 12, 0, 0, 0, time.UTC)
		res, err := scheduling.CalculateAuthorizedSchedule(basis, scheduling.AuthorizedScheduleInput{
			CalculationID: uuid.New(),
			Commission:    scheduling.CommissionContext{CommissionID: fx.IDs.CommissionID, Status: scheduling.CommissionStatusOpen},
			Request: scheduling.AuthorizedScheduleRequest{
				ProjectionOrigin:               scheduling.ProjectionOriginProposedStart,
				ProposedStartDate:              ptr("1987-10-23"),
				ProposedDeliveryDate:           ptr("1987-10-26"),
				EstimatedTurnaroundWorkingDays: 4,
			},
		}, now)
		require.NoError(t, err)
		assert.Equal(t, int64(0), findDailySummary(t, res.Capacity.DailyBreakdown, "1987-10-23").ExternalWorkCount)
		assert.Equal(t, int64(1), findDailySummary(t, res.Capacity.DailyBreakdown, "1987-10-24").ExternalWorkCount)
		assert.Equal(t, int64(1), findDailySummary(t, res.Capacity.DailyBreakdown, "1987-10-25").ExternalWorkCount)
		assert.Equal(t, int64(0), findDailySummary(t, res.Capacity.DailyBreakdown, "1987-10-26").ExternalWorkCount)
	})
}
