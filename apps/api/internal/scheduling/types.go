package scheduling

import (
	"time"

	"github.com/google/uuid"
)

// MaxSafeInt is the maximum safe integer bound (2^53 - 1) shared across HTTP v2,
// internal HTTP v2, messaging v2, and the scheduling specification.
const MaxSafeInt int64 = 9007199254740991

// MaxTurnaroundScanDays bounds Working Day turnaround projection scans.
const MaxTurnaroundScanDays = 3650

// MaxEvaluatedRangeDays bounds the inclusive calendar-day span of EvaluatedRange
// so daily capacity breakdown construction stays bounded in time and memory.
const MaxEvaluatedRangeDays = MaxTurnaroundScanDays

// AlternativeSearchWindowCalendarDays is the inclusive calendar-day window for feasible alternatives.
const AlternativeSearchWindowCalendarDays = 90

// MaxAlternatives is the maximum number of feasible alternatives returned within the 90-day window.
const MaxAlternatives = 3

// DayOfWeek identifies a local weekday in the Workspace IANA time zone.
type DayOfWeek string

const (
	DayMonday    DayOfWeek = "monday"
	DayTuesday   DayOfWeek = "tuesday"
	DayWednesday DayOfWeek = "wednesday"
	DayThursday  DayOfWeek = "thursday"
	DayFriday    DayOfWeek = "friday"
	DaySaturday  DayOfWeek = "saturday"
	DaySunday    DayOfWeek = "sunday"
)

// IntervalKind distinguishes inclusive local all-day intervals from half-open timed intervals.
type IntervalKind string

const (
	IntervalKindAllDay IntervalKind = "all_day"
	IntervalKindTimed  IntervalKind = "timed"
)

// ProjectionOrigin selects whether Working Day projection starts at the proposed or agreed start date.
type ProjectionOrigin string

const (
	ProjectionOriginProposedStart ProjectionOrigin = "proposed_start"
	ProjectionOriginAgreedStart   ProjectionOrigin = "agreed_start"
)

// WorkingDayState classifies a local date under effective Working Hours and Calendar Exceptions.
type WorkingDayState string

const (
	WorkingDayFull    WorkingDayState = "full_working_day"
	WorkingDayPartial WorkingDayState = "partial_working_day"
	WorkingDayNone    WorkingDayState = "non_working_day"
)

// CapacityRiskState classifies peak Capacity against the Workspace soft limit.
type CapacityRiskState string

const (
	RiskStateWithinCapacity   CapacityRiskState = "within_capacity"
	RiskStateOverCapacity     CapacityRiskState = "over_capacity"
	RiskStateWarningsDisabled CapacityRiskState = "warnings_disabled"
)

// DeadlineConflictCode names an explicit deadline conflict without conflating distinct date fields.
type DeadlineConflictCode string

const (
	ConflictProjectedAfterPreferred   DeadlineConflictCode = "projected_delivery_after_preferred_deadline"
	ConflictProposedAfterPreferred    DeadlineConflictCode = "proposed_delivery_after_preferred_deadline"
	ConflictProposedBeforeProjected   DeadlineConflictCode = "proposed_delivery_before_projected_delivery"
	ConflictEarliestFeasibleAfterPref DeadlineConflictCode = "earliest_feasible_after_preferred_deadline"
)

// AlternativeSearchOutcome reports the result of the 90-day feasible alternative search.
type AlternativeSearchOutcome string

const (
	AlternativeOutcomeFound        AlternativeSearchOutcome = "alternatives_found"
	AlternativeOutcomeNoneInWindow AlternativeSearchOutcome = "no_feasible_alternative_in_window"
	AlternativeOutcomeNotRequired  AlternativeSearchOutcome = "not_required"
)

// ConfirmationInvalidationReason names a bound confirmation field that changed.
type ConfirmationInvalidationReason string

const (
	InvalidationDraftRevisionChanged ConfirmationInvalidationReason = "draft_revision_changed"
	InvalidationProposedDatesChanged ConfirmationInvalidationReason = "proposed_dates_changed"
	InvalidationPeakCountChanged     ConfirmationInvalidationReason = "peak_count_changed"
	InvalidationBusiestDatesChanged  ConfirmationInvalidationReason = "busiest_dates_changed"
	InvalidationSoftLimitChanged     ConfirmationInvalidationReason = "soft_limit_changed"
	InvalidationRiskStateChanged     ConfirmationInvalidationReason = "risk_state_changed"
)

// ProposalSendConfirmationGate reports why Proposal send is permitted.
type ProposalSendConfirmationGate string

const (
	GateNotRequired      ProposalSendConfirmationGate = "not_required"
	GateWarningsDisabled ProposalSendConfirmationGate = "warnings_disabled"
	GateConfirmed        ProposalSendConfirmationGate = "confirmed"
)

// WorkloadItemKind discriminates authoritative Go-side Workspace calendar items.
type WorkloadItemKind string

const (
	WorkloadKindProject      WorkloadItemKind = "project"
	WorkloadKindHold         WorkloadItemKind = "hold"
	WorkloadKindExternalWork WorkloadItemKind = "external_work"
	WorkloadKindReminder     WorkloadItemKind = "reminder"
)

// ProjectStatus mirrors the four fixed Project lifecycle statuses.
type ProjectStatus string

const (
	ProjectStatusToDo       ProjectStatus = "To Do"
	ProjectStatusInProgress ProjectStatus = "In Progress"
	ProjectStatusInReview   ProjectStatus = "In Review"
	ProjectStatusCompleted  ProjectStatus = "Completed"
)

// HoldStatus mirrors the Hold lifecycle statuses.
type HoldStatus string

const (
	HoldStatusActive   HoldStatus = "Active"
	HoldStatusLocked   HoldStatus = "Locked"
	HoldStatusReleased HoldStatus = "Released"
)

// CommissionStatus mirrors the Commission lifecycle statuses.
type CommissionStatus string

const (
	CommissionStatusOpen      CommissionStatus = "Open"
	CommissionStatusAgreed    CommissionStatus = "Agreed"
	CommissionStatusCompleted CommissionStatus = "Completed"
	CommissionStatusClosed    CommissionStatus = "Closed"
)

// CalculationPath identifies the scheduling result surface.
type CalculationPath string

const (
	PathAuthorizedSchedule CalculationPath = "authorized_schedule"
)

// Commitment marks that scheduling calculations never reserve Capacity or mutate offers.
type Commitment string

const (
	CommitmentScheduleEvaluationOnly Commitment = "schedule_evaluation_only"
)

const (
	RefKindScheduleCalculation = "ScheduleCalculation"
	RefKindQuoteCalculation    = "QuoteCalculation"

	PolicyStartDayRule          = "proposed_or_agreed_start_inclusive_if_working"
	PolicyPartialWorkingDayRule = "counts_as_one_working_day_reported_separately"
	PolicyAllDayBoundary        = "start_inclusive_end_inclusive"
	PolicyTimedBoundary         = "start_inclusive_end_exclusive"
	PolicyOvernightSplit        = "midnight_workspace_time_zone"
	PolicyDailyCountRule        = "distinct_items_including_proposed_once_per_local_date"
)

func clonePtr[T any](p *T) *T {
	if p == nil {
		return nil
	}
	cp := *p
	return &cp
}

// CalculationPolicy publishes the fixed deterministic M07 scheduling policy invariants.
type CalculationPolicy struct {
	StartDayRule                        string `json:"startDayRule"`
	PartialWorkingDayRule               string `json:"partialWorkingDayRule"`
	FeeShortensTurnaround               bool   `json:"feeShortensTurnaround"`
	HourlyWeightingEnabled              bool   `json:"hourlyWeightingEnabled"`
	AllDayBoundary                      string `json:"allDayBoundary"`
	TimedBoundary                       string `json:"timedBoundary"`
	OvernightSplit                      string `json:"overnightSplit"`
	DailyCountRule                      string `json:"dailyCountRule"`
	SoftLimitEqualityIsOverload         bool   `json:"softLimitEqualityIsOverload"`
	AlternativeSearchWindowCalendarDays int    `json:"alternativeSearchWindowCalendarDays"`
	MaxAlternatives                     int    `json:"maxAlternatives"`
}

// DefaultPolicy returns the canonical M07 deterministic scheduling policy.
func DefaultPolicy() CalculationPolicy {
	return CalculationPolicy{
		StartDayRule:                        PolicyStartDayRule,
		PartialWorkingDayRule:               PolicyPartialWorkingDayRule,
		FeeShortensTurnaround:               false,
		HourlyWeightingEnabled:              false,
		AllDayBoundary:                      PolicyAllDayBoundary,
		TimedBoundary:                       PolicyTimedBoundary,
		OvernightSplit:                      PolicyOvernightSplit,
		DailyCountRule:                      PolicyDailyCountRule,
		SoftLimitEqualityIsOverload:         false,
		AlternativeSearchWindowCalendarDays: AlternativeSearchWindowCalendarDays,
		MaxAlternatives:                     MaxAlternatives,
	}
}

// WorkingPeriod is a weekly local working period in the Workspace IANA time zone.
type WorkingPeriod struct {
	DayOfWeek DayOfWeek `json:"dayOfWeek"`
	StartTime string    `json:"startTime"`
	EndTime   string    `json:"endTime"`
}

// AllDayDateRange is an inclusive local calendar date range [StartDate, EndDate].
type AllDayDateRange struct {
	StartDate string `json:"startDate"`
	EndDate   string `json:"endDate"`
}

// AgreementDateRange records a Commission or Project's promised Agreement Dates.
type AgreementDateRange struct {
	StartDate    string `json:"startDate"`
	DeliveryDate string `json:"deliveryDate"`
}

// Interval represents either an inclusive all_day interval or a half-open timed interval.
type Interval struct {
	Kind      IntervalKind `json:"kind"`
	StartDate string       `json:"startDate,omitempty"`
	EndDate   string       `json:"endDate,omitempty"`
	StartsAt  string       `json:"startsAt,omitempty"`
	EndsAt    string       `json:"endsAt,omitempty"`
}

// ScheduleCalculationRef identifies an immutable ScheduleCalculation snapshot for Citations.
type ScheduleCalculationRef struct {
	Kind string    `json:"kind"`
	ID   uuid.UUID `json:"id"`
}

// QuoteCalculationRef identifies an immutable QuoteCalculation snapshot.
type QuoteCalculationRef struct {
	Kind string    `json:"kind"`
	ID   uuid.UUID `json:"id"`
}

// QuoteSnapshot carries the authoritative Go-loaded QuoteCalculation turnaround metadata.
type QuoteSnapshot struct {
	CalculationID                  uuid.UUID `json:"calculationId"`
	WorkspaceID                    uuid.UUID `json:"workspaceId"`
	CommissionID                   uuid.UUID `json:"commissionId"`
	EstimatedTurnaroundWorkingDays int64     `json:"estimatedTurnaroundWorkingDays"`
}

// WorkloadItem is an authoritative Go-side Workspace calendar item.
// It is never returned in redacted results or Citations.
type WorkloadItem struct {
	ItemKind            WorkloadItemKind    `json:"itemKind"`
	ItemID              uuid.UUID           `json:"itemId"`
	CommissionID        *uuid.UUID          `json:"commissionId,omitempty"`
	ProposalVersionID   *uuid.UUID          `json:"proposalVersionId,omitempty"`
	Status              string              `json:"status,omitempty"`
	AgreementDates      *AgreementDateRange `json:"agreementDates,omitempty"`
	WorkSchedule        []Interval          `json:"workSchedule,omitempty"`
	ConvertedFromHoldID *uuid.UUID          `json:"convertedFromHoldId,omitempty"`
	StartDate           string              `json:"startDate,omitempty"`
	DeliveryDate        string              `json:"deliveryDate,omitempty"`
	ExpiresAt           string              `json:"expiresAt,omitempty"`
	Periods             []Interval          `json:"periods,omitempty"`
}

// WorkspaceBasis is the immutable Go-side Workspace scheduling input basis.
type WorkspaceBasis struct {
	WorkspaceID        uuid.UUID       `json:"workspaceId"`
	TimeZone           string          `json:"timeZone"`
	WorkingHours       []WorkingPeriod `json:"workingHours"`
	CalendarExceptions []Interval      `json:"calendarExceptions"`
	CapacitySoftLimit  *int64          `json:"capacitySoftLimit"`
	WorkloadItems      []WorkloadItem  `json:"workloadItems"`
}

// CommissionContext carries authoritative Go-side state for the evaluated Commission.
type CommissionContext struct {
	CommissionID            uuid.UUID           `json:"commissionId"`
	Status                  CommissionStatus    `json:"status"`
	LiveDraftRevision       *int64              `json:"liveDraftRevision,omitempty"`
	ClientPreferredDeadline *string             `json:"clientPreferredDeadline,omitempty"`
	AgreementDates          *AgreementDateRange `json:"agreementDates,omitempty"`
}

// AuthorizedScheduleRequest carries manual Web scheduling feasibility parameters.
type AuthorizedScheduleRequest struct {
	ProjectionOrigin               ProjectionOrigin     `json:"projectionOrigin"`
	ProposedStartDate              *string              `json:"proposedStartDate,omitempty"`
	ProposedDeliveryDate           *string              `json:"proposedDeliveryDate,omitempty"`
	EstimatedTurnaroundWorkingDays int64                `json:"estimatedTurnaroundWorkingDays"`
	QuoteRef                       *QuoteCalculationRef `json:"quoteRef,omitempty"`
	DraftRevision                  *int64               `json:"draftRevision,omitempty"`
	ReplacingItemID                *uuid.UUID           `json:"replacingItemId,omitempty"`
}

// AuthorizedScheduleInput binds Commission context and optional verified QuoteSnapshot
// for CalculateAuthorizedSchedule.
type AuthorizedScheduleInput struct {
	CalculationID uuid.UUID
	Commission    CommissionContext
	QuoteSnapshot *QuoteSnapshot
	Request       AuthorizedScheduleRequest
}

// WorkerScheduleRequest carries scoped ADR 0006 worker scheduling parameters.
// It structurally forbids agreed_start and replacingItemId.
type WorkerScheduleRequest struct {
	ProposedStartDate              string               `json:"proposedStartDate"`
	ProposedDeliveryDate           *string              `json:"proposedDeliveryDate,omitempty"`
	EstimatedTurnaroundWorkingDays int64                `json:"estimatedTurnaroundWorkingDays"`
	QuoteRef                       *QuoteCalculationRef `json:"quoteRef,omitempty"`
	DraftRevision                  *int64               `json:"draftRevision,omitempty"`
}

// WorkerScheduleInput binds verified Commission run context for CalculateWorkerSchedule.
type WorkerScheduleInput struct {
	CalculationID uuid.UUID
	Commission    CommissionContext
	QuoteSnapshot *QuoteSnapshot
	Request       WorkerScheduleRequest
}

// TurnaroundProjection reports deterministic Working Day projection details.
type TurnaroundProjection struct {
	EstimatedTurnaroundWorkingDays int64            `json:"estimatedTurnaroundWorkingDays"`
	ProjectionOrigin               ProjectionOrigin `json:"projectionOrigin"`
	ProjectionStartDate            string           `json:"projectionStartDate"`
	StartDateCountedAsDayOne       bool             `json:"startDateCountedAsDayOne"`
	FirstWorkingDate               string           `json:"firstWorkingDate"`
	ProjectedDeliveryDate          string           `json:"projectedDeliveryDate"`
	CountedWorkingDays             int64            `json:"countedWorkingDays"`
	PartialWorkingDaysCount        int64            `json:"partialWorkingDaysCount"`
	PartialWorkingDates            []string         `json:"partialWorkingDates"`
	SkippedUnavailableDates        []string         `json:"skippedUnavailableDates"`
}

// DistinctDates keeps preferred, proposed, projected, earliest feasible, and Agreement Dates separate.
type DistinctDates struct {
	ClientPreferredDeadline      *string             `json:"clientPreferredDeadline,omitempty"`
	ProposedStartDate            *string             `json:"proposedStartDate,omitempty"`
	ProposedDeliveryDate         *string             `json:"proposedDeliveryDate,omitempty"`
	ProjectedDeliveryDate        string              `json:"projectedDeliveryDate"`
	EarliestFeasibleDeliveryDate *string             `json:"earliestFeasibleDeliveryDate"`
	AgreementDates               *AgreementDateRange `json:"agreementDates,omitempty"`
	EvaluatedRange               AllDayDateRange     `json:"evaluatedRange"`
}

// DeadlineAssessment surfaces explicit deadline conflicts across distinct date fields.
type DeadlineAssessment struct {
	HasDeadlineConflict                     bool                   `json:"hasDeadlineConflict"`
	Conflicts                               []DeadlineConflictCode `json:"conflicts"`
	PreferredDeadlineMetByProjectedDelivery *bool                  `json:"preferredDeadlineMetByProjectedDelivery,omitempty"`
	PreferredDeadlineMetByProposedDelivery  *bool                  `json:"preferredDeadlineMetByProposedDelivery,omitempty"`
}

// DailyCapacitySummary reports redacted per-date aggregate workload counts.
type DailyCapacitySummary struct {
	Date               string          `json:"date"`
	WorkingDayState    WorkingDayState `json:"workingDayState"`
	ProposedWorkCount  int64           `json:"proposedWorkCount"`
	ActiveProjectCount int64           `json:"activeProjectCount"`
	ValidHoldCount     int64           `json:"validHoldCount"`
	ExternalWorkCount  int64           `json:"externalWorkCount"`
	TotalCount         int64           `json:"totalCount"`
	ExceedsSoftLimit   bool            `json:"exceedsSoftLimit"`
}

// CapacityAssessment reports redacted peak Capacity across EvaluatedRange.
type CapacityAssessment struct {
	SoftLimit            *int64                 `json:"softLimit"`
	WarningsEnabled      bool                   `json:"warningsEnabled"`
	PeakCount            int64                  `json:"peakCount"`
	BusiestDates         []string               `json:"busiestDates"`
	ExceedsSoftLimit     bool                   `json:"exceedsSoftLimit"`
	RiskState            CapacityRiskState      `json:"riskState"`
	ConfirmationRequired bool                   `json:"confirmationRequired"`
	DailyBreakdown       []DailyCapacitySummary `json:"dailyBreakdown"`
}

// FeasibleAlternativeWindow describes one feasible alternative window within the 90-day search.
type FeasibleAlternativeWindow struct {
	StartDate               string   `json:"startDate"`
	DeliveryDate            string   `json:"deliveryDate"`
	PeakCount               int64    `json:"peakCount"`
	BusiestDates            []string `json:"busiestDates"`
	PartialWorkingDaysCount int64    `json:"partialWorkingDaysCount"`
	PartialWorkingDates     []string `json:"partialWorkingDates"`
	MeetsPreferredDeadline  *bool    `json:"meetsPreferredDeadline,omitempty"`
}

// AlternativeSearchResult reports bounded 90-day alternative search results.
type AlternativeSearchResult struct {
	SearchWindowStartDate    string                      `json:"searchWindowStartDate"`
	SearchWindowEndDate      string                      `json:"searchWindowEndDate"`
	SearchWindowCalendarDays int                         `json:"searchWindowCalendarDays"`
	MaxAlternatives          int                         `json:"maxAlternatives"`
	Outcome                  AlternativeSearchOutcome    `json:"outcome"`
	Items                    []FeasibleAlternativeWindow `json:"items"`
}

// AuthorizedScheduleResult is the deterministic immutable redacted ScheduleCalculation snapshot.
type AuthorizedScheduleResult struct {
	Path                      CalculationPath         `json:"path"`
	CalculationID             uuid.UUID               `json:"calculationId"`
	ScheduleRef               ScheduleCalculationRef  `json:"scheduleRef"`
	CommissionID              uuid.UUID               `json:"commissionId"`
	EvaluatedAt               time.Time               `json:"evaluatedAt"`
	TimeZone                  string                  `json:"timeZone"`
	QuoteRef                  *QuoteCalculationRef    `json:"quoteRef,omitempty"`
	DraftRevision             *int64                  `json:"draftRevision,omitempty"`
	Commitment                Commitment              `json:"commitment"`
	ProposalMutated           bool                    `json:"proposalMutated"`
	HoldMutated               bool                    `json:"holdMutated"`
	ProjectMutated            bool                    `json:"projectMutated"`
	SnapshotImmutable         bool                    `json:"snapshotImmutable"`
	RedactedForCommissionOnly bool                    `json:"redactedForCommissionOnly"`
	SchedulingPolicy          CalculationPolicy       `json:"schedulingPolicy"`
	Turnaround                TurnaroundProjection    `json:"turnaround"`
	Dates                     DistinctDates           `json:"dates"`
	DeadlineAssessment        DeadlineAssessment      `json:"deadlineAssessment"`
	Capacity                  CapacityAssessment      `json:"capacity"`
	Alternatives              AlternativeSearchResult `json:"alternatives"`
}

// SendConfirmationEvidence binds an explicit over-capacity confirmation to Draft revision,
// proposed dates, and current peak Capacity risk state.
type SendConfirmationEvidence struct {
	DraftRevision        int64             `json:"draftRevision"`
	ProposedStartDate    string            `json:"proposedStartDate"`
	ProposedDeliveryDate string            `json:"proposedDeliveryDate"`
	PeakCount            int64             `json:"peakCount"`
	BusiestDates         []string          `json:"busiestDates"`
	SoftLimit            *int64            `json:"softLimit"`
	RiskState            CapacityRiskState `json:"riskState"`
}

// ProposalSendConfirmationSubmission carries the Designer's explicit over-capacity confirmation.
type ProposalSendConfirmationSubmission struct {
	ConfirmedOverCapacity bool                     `json:"confirmedOverCapacity"`
	Evidence              SendConfirmationEvidence `json:"evidence"`
}

// ProposalSendCheckRequest carries read-only Proposal send capacity check parameters.
type ProposalSendCheckRequest struct {
	DraftRevision                  int64                               `json:"draftRevision"`
	ProposedStartDate              string                              `json:"proposedStartDate"`
	ProposedDeliveryDate           string                              `json:"proposedDeliveryDate"`
	EstimatedTurnaroundWorkingDays int64                               `json:"estimatedTurnaroundWorkingDays"`
	QuoteRef                       *QuoteCalculationRef                `json:"quoteRef,omitempty"`
	Confirmation                   *ProposalSendConfirmationSubmission `json:"confirmation,omitempty"`
}

// ProposalSendCheckInput binds Commission context and optional verified QuoteSnapshot
// for CheckProposalSendCapacity.
type ProposalSendCheckInput struct {
	CalculationID uuid.UUID
	Commission    CommissionContext
	QuoteSnapshot *QuoteSnapshot
	Request       ProposalSendCheckRequest
}

// ProposalSendCheckResult reports a permitted Proposal send with zero mutations.
type ProposalSendCheckResult struct {
	SendPermitted    bool                         `json:"sendPermitted"`
	ConfirmationGate ProposalSendConfirmationGate `json:"confirmationGate"`
	ProposalMutated  bool                         `json:"proposalMutated"`
	HoldMutated      bool                         `json:"holdMutated"`
	CurrentEvidence  SendConfirmationEvidence     `json:"currentEvidence"`
	Calculation      AuthorizedScheduleResult     `json:"calculation"`
}
