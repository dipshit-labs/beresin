package scheduling

import (
	"net/http"
	"time"
)

// CalculateAuthorizedSchedule computes a deterministic scheduling feasibility,
// Working Day projection, peak Capacity, and 90-day alternative search result for
// manual Web use against supplied immutable inputs and an explicit clock.
func CalculateAuthorizedSchedule(
	basis WorkspaceBasis,
	input AuthorizedScheduleInput,
	now time.Time,
) (AuthorizedScheduleResult, error) {
	return calculateCore(basis, input, now, seamAuthorizedWeb)
}

// CalculateWorkerSchedule computes the same deterministic scheduling calculation
// for a scoped ADR 0006 Commission Agent run, structurally forbidding replacingItemId
// and agreed_start while mapping foreign quoteRef and stale Draft errors to worker codes.
func CalculateWorkerSchedule(
	basis WorkspaceBasis,
	input WorkerScheduleInput,
	now time.Time,
) (AuthorizedScheduleResult, error) {
	start := input.Request.ProposedStartDate
	var startPtr *string
	if start != "" {
		startPtr = &start
	}
	return calculateCore(basis, AuthorizedScheduleInput{
		CalculationID: input.CalculationID,
		Commission:    input.Commission,
		QuoteSnapshot: input.QuoteSnapshot,
		Request: AuthorizedScheduleRequest{
			ProjectionOrigin:               ProjectionOriginProposedStart,
			ProposedStartDate:              startPtr,
			ProposedDeliveryDate:           clonePtr(input.Request.ProposedDeliveryDate),
			EstimatedTurnaroundWorkingDays: input.Request.EstimatedTurnaroundWorkingDays,
			QuoteRef:                       clonePtr(input.Request.QuoteRef),
			DraftRevision:                  clonePtr(input.Request.DraftRevision),
		},
	}, now, seamInternalWorker)
}

type callerSeam int

const (
	seamAuthorizedWeb callerSeam = iota
	seamInternalWorker
)

func calculateCore(
	basis WorkspaceBasis,
	input AuthorizedScheduleInput,
	now time.Time,
	seam callerSeam,
) (AuthorizedScheduleResult, error) {
	if err := validateAuthorizedRequestWire(input.Request); err != nil {
		return AuthorizedScheduleResult{}, err
	}
	preferredDeadline, err := validateStructuralContext(basis, input.CalculationID, input.Commission, now)
	if err != nil {
		return AuthorizedScheduleResult{}, err
	}

	// Step 3 (worker) / authorized quote ownership: verify QuoteCalculation ownership
	// before freshness or Workspace basis checks so foreign quoteRef denials stay uniform.
	if input.Request.QuoteRef != nil {
		snap := input.QuoteSnapshot
		if snap == nil ||
			snap.CalculationID != input.Request.QuoteRef.ID ||
			snap.WorkspaceID != basis.WorkspaceID ||
			snap.CommissionID != input.Commission.CommissionID {
			if seam == seamInternalWorker {
				return AuthorizedScheduleResult{}, newProblemError(http.StatusForbidden, CodeScheduleAccessDenied)
			}
			return AuthorizedScheduleResult{}, newProblemError(http.StatusNotFound, CodeNotFound)
		}
	}

	// Step 4 (worker): check stale Draft freshness before loading/validating Workspace basis
	// or returning 422 quote_calculation_mismatch per ADR 0006 internal ordering.
	if seam == seamInternalWorker && hasDraftRevisionMismatch(input.Request.DraftRevision, input.Commission.LiveDraftRevision) {
		return AuthorizedScheduleResult{}, newProblemError(http.StatusConflict, CodeStaleRunInput)
	}

	loc, ok := loadIanaLocation(basis.TimeZone)
	if !ok {
		return AuthorizedScheduleResult{}, newProblemError(http.StatusUnprocessableEntity, CodeInvalidTimeZone)
	}
	workingHours, ok := parseWorkingHours(basis.WorkingHours)
	if !ok {
		return AuthorizedScheduleResult{}, newProblemError(http.StatusUnprocessableEntity, CodeInvalidWorkingHours)
	}

	exceptionIntervals := make([]epochInterval, 0, len(basis.CalendarExceptions))
	for _, ex := range basis.CalendarExceptions {
		parsed, ok := parseIntervalToEpochs(ex, loc)
		if !ok {
			return AuthorizedScheduleResult{}, newProblemError(http.StatusUnprocessableEntity, CodeInvalidCalendarException)
		}
		exceptionIntervals = append(exceptionIntervals, parsed...)
	}
	mergedExceptions := mergeEpochIntervals(exceptionIntervals)

	parsedWorkload, err := parseWorkloadItems(basis.WorkloadItems, loc)
	if err != nil {
		return AuthorizedScheduleResult{}, err
	}

	if input.Request.QuoteRef != nil &&
		input.QuoteSnapshot.EstimatedTurnaroundWorkingDays != input.Request.EstimatedTurnaroundWorkingDays {
		return AuthorizedScheduleResult{}, newProblemError(http.StatusUnprocessableEntity, CodeQuoteCalculationMismatch)
	}

	if seam == seamAuthorizedWeb && hasDraftRevisionMismatch(input.Request.DraftRevision, input.Commission.LiveDraftRevision) {
		return AuthorizedScheduleResult{}, newProblemError(http.StatusConflict, CodeDraftRevisionMismatch)
	}

	var parsedAgreementRange *dateRange
	if input.Commission.AgreementDates != nil {
		dr, ok := parseCalendarDateRange(input.Commission.AgreementDates.StartDate, input.Commission.AgreementDates.DeliveryDate)
		if !ok {
			return AuthorizedScheduleResult{}, newProblemError(http.StatusUnprocessableEntity, CodeInvalidDateRange)
		}
		parsedAgreementRange = &dr
	}

	origin, err := resolveOrigin(parsedAgreementRange, input.Request)
	if err != nil {
		return AuthorizedScheduleResult{}, err
	}

	classifier := newDayClassifier(loc, workingHours, mergedExceptions)
	projected, ok := projectTurnaround(origin.projectionStart, input.Request.EstimatedTurnaroundWorkingDays, classifier)
	if !ok {
		return AuthorizedScheduleResult{}, newProblemError(http.StatusUnprocessableEntity, CodeTurnaroundProjectionExceeded)
	}

	evaluatedRange := dateRange{
		start: origin.evaluatedStart,
		end:   origin.resolveEvaluatedEnd(projected.projectedDelivery),
	}

	evaluatedLocalDate := localDateOf(now, loc)
	searchStart := max(evaluatedLocalDate, evaluatedRange.start)
	searchEnd, ok := searchStart.addDays(AlternativeSearchWindowCalendarDays - 1)
	if !ok {
		searchEnd = maxValidDate
	}
	searchWindow := dateRange{start: searchStart, end: searchEnd}

	// Materialize workload dates only for windows the calculation actually reads
	// (evaluatedRange and, when soft-limit warnings are enabled, the search window + turnaround tail),
	// skipping any unreferenced gap between evaluatedRange and searchWindow.
	queryWindows := make([]dateRange, 0, 2)
	queryWindows = append(queryWindows, evaluatedRange)
	if basis.CapacitySoftLimit != nil {
		searchTail, ok := searchWindow.end.addDays(MaxTurnaroundScanDays)
		if !ok {
			searchTail = maxValidDate
		}
		queryWindows = append(queryWindows, dateRange{start: searchWindow.start, end: searchTail})
	}

	workload := buildEffectiveWorkloadIndex(
		parsedWorkload,
		input.Commission.CommissionID,
		input.Request.ProjectionOrigin,
		input.Request.ReplacingItemID,
		now,
		loc,
		queryWindows,
	)

	capacity := evaluateRangeCapacity(
		evaluatedRange,
		workload,
		basis.CapacitySoftLimit,
		classifier,
	)

	alternatives, earliestAltDelivery := searchAlternatives(
		searchWindow,
		evaluatedRange,
		input.Request.EstimatedTurnaroundWorkingDays,
		capacity,
		workload,
		classifier,
		preferredDeadline,
	)

	var earliestFeasible *calendarDate
	switch {
	case !capacity.ExceedsSoftLimit:
		d := projected.projectedDelivery
		earliestFeasible = &d
	case earliestAltDelivery != nil:
		earliestFeasible = earliestAltDelivery
	default:
		earliestFeasible = nil
	}

	var earliestFeasibleStr *string
	if earliestFeasible != nil {
		s := earliestFeasible.String()
		earliestFeasibleStr = &s
	}

	dates := DistinctDates{
		ClientPreferredDeadline:      clonePtr(input.Commission.ClientPreferredDeadline),
		ProposedStartDate:            clonePtr(origin.proposedStartStr),
		ProposedDeliveryDate:         clonePtr(origin.proposedDeliveryStr),
		ProjectedDeliveryDate:        projected.projectedDelivery.String(),
		EarliestFeasibleDeliveryDate: earliestFeasibleStr,
		AgreementDates:               clonePtr(input.Commission.AgreementDates),
		EvaluatedRange: AllDayDateRange{
			StartDate: evaluatedRange.start.String(),
			EndDate:   evaluatedRange.end.String(),
		},
	}

	deadlineAssessment := buildDeadlineAssessment(
		preferredDeadline,
		projected.projectedDelivery,
		origin.proposedDelivery,
		earliestFeasible,
	)

	return AuthorizedScheduleResult{
		Path:                      PathAuthorizedSchedule,
		CalculationID:             input.CalculationID,
		ScheduleRef:               ScheduleCalculationRef{Kind: RefKindScheduleCalculation, ID: input.CalculationID},
		CommissionID:              input.Commission.CommissionID,
		EvaluatedAt:               now.In(loc),
		TimeZone:                  basis.TimeZone,
		QuoteRef:                  clonePtr(input.Request.QuoteRef),
		DraftRevision:             clonePtr(input.Request.DraftRevision),
		Commitment:                CommitmentScheduleEvaluationOnly,
		ProposalMutated:           false,
		HoldMutated:               false,
		ProjectMutated:            false,
		SnapshotImmutable:         true,
		RedactedForCommissionOnly: true,
		SchedulingPolicy:          DefaultPolicy(),
		Turnaround: TurnaroundProjection{
			EstimatedTurnaroundWorkingDays: input.Request.EstimatedTurnaroundWorkingDays,
			ProjectionOrigin:               input.Request.ProjectionOrigin,
			ProjectionStartDate:            origin.projectionStart.String(),
			StartDateCountedAsDayOne:       projected.startDateCountedAsDayOne,
			FirstWorkingDate:               projected.firstWorking.String(),
			ProjectedDeliveryDate:          projected.projectedDelivery.String(),
			CountedWorkingDays:             projected.countedWorkingDays,
			PartialWorkingDaysCount:        int64(len(projected.partialWorkingDates)),
			PartialWorkingDates:            projected.partialWorkingDates,
			SkippedUnavailableDates:        projected.skippedUnavailableDates,
		},
		Dates:              dates,
		DeadlineAssessment: deadlineAssessment,
		Capacity:           capacity,
		Alternatives:       alternatives,
	}, nil
}

func hasDraftRevisionMismatch(requested, live *int64) bool {
	if requested == nil {
		return false
	}
	return live == nil || *requested != *live
}

type resolvedOrigin struct {
	projectionStart     calendarDate
	evaluatedStart      calendarDate
	proposedStartStr    *string
	proposedDeliveryStr *string
	proposedDelivery    *calendarDate
	agreedDelivery      *calendarDate
}

func (r resolvedOrigin) resolveEvaluatedEnd(projectedDelivery calendarDate) calendarDate {
	if r.agreedDelivery != nil {
		return *r.agreedDelivery
	}
	if r.proposedDelivery != nil {
		return *r.proposedDelivery
	}
	return projectedDelivery
}

func resolveOrigin(agreementRange *dateRange, req AuthorizedScheduleRequest) (resolvedOrigin, error) {
	if req.ProjectionOrigin == ProjectionOriginAgreedStart {
		if agreementRange == nil {
			return resolvedOrigin{}, newProblemError(http.StatusConflict, CodeCommissionNotSchedulable)
		}
		if int64(agreementRange.end-agreementRange.start)+1 > MaxEvaluatedRangeDays {
			return resolvedOrigin{}, newProblemError(http.StatusUnprocessableEntity, CodeInvalidDateRange)
		}
		delivery := agreementRange.end
		return resolvedOrigin{
			projectionStart: agreementRange.start,
			evaluatedStart:  agreementRange.start,
			agreedDelivery:  &delivery,
		}, nil
	}

	start, ok := parseCalendarDate(*req.ProposedStartDate)
	if !ok {
		return resolvedOrigin{}, newProblemError(http.StatusUnprocessableEntity, CodeInvalidDateRange)
	}
	startStr := start.String()
	out := resolvedOrigin{
		projectionStart:  start,
		evaluatedStart:   start,
		proposedStartStr: &startStr,
	}
	if req.ProposedDeliveryDate != nil {
		delivery, ok := parseCalendarDate(*req.ProposedDeliveryDate)
		if !ok || delivery < start || int64(delivery-start)+1 > MaxEvaluatedRangeDays {
			return resolvedOrigin{}, newProblemError(http.StatusUnprocessableEntity, CodeInvalidDateRange)
		}
		deliveryStr := delivery.String()
		out.proposedDelivery = &delivery
		out.proposedDeliveryStr = &deliveryStr
	}
	return out, nil
}

type turnaroundResult struct {
	countedWorkingDays       int64
	firstWorking             calendarDate
	projectedDelivery        calendarDate
	startDateCountedAsDayOne bool
	partialWorkingDates      []string
	skippedUnavailableDates  []string
}

func projectTurnaround(
	startDate calendarDate,
	turnaroundWorkingDays int64,
	classifier *dayClassifier,
) (turnaroundResult, bool) {
	cursor := startDate
	var counted int64
	var firstWorking calendarDate
	startDateCountedAsDayOne := false
	partialDates := make([]string, 0)
	skippedDates := make([]string, 0)

	for range MaxTurnaroundScanDays {
		state := classifier.classify(cursor)
		if state == WorkingDayNone {
			skippedDates = append(skippedDates, cursor.String())
		} else {
			if counted == 0 {
				firstWorking = cursor
				startDateCountedAsDayOne = cursor == startDate
			}
			if state == WorkingDayPartial {
				partialDates = append(partialDates, cursor.String())
			}
			counted++
			if counted == turnaroundWorkingDays {
				return turnaroundResult{
					countedWorkingDays:       counted,
					firstWorking:             firstWorking,
					projectedDelivery:        cursor,
					startDateCountedAsDayOne: startDateCountedAsDayOne,
					partialWorkingDates:      partialDates,
					skippedUnavailableDates:  skippedDates,
				}, true
			}
		}
		next, ok := cursor.addDays(1)
		if !ok {
			return turnaroundResult{}, false
		}
		cursor = next
	}
	return turnaroundResult{}, false
}

func evaluateRangeCapacity(
	dr dateRange,
	workload workloadIndex,
	softLimit *int64,
	classifier *dayClassifier,
) CapacityAssessment {
	days := int(dr.end-dr.start) + 1
	dailyBreakdown := make([]DailyCapacitySummary, 0, days)
	var peakCount int64 = 1

	for d := dr.start; d <= dr.end; d++ {
		activeProjects := workload.projectsByDate[d]
		validHolds := workload.holdsByDate[d]
		externalWork := workload.externalByDate[d]
		total := 1 + activeProjects + validHolds + externalWork
		if total > peakCount {
			peakCount = total
		}
		dailyBreakdown = append(dailyBreakdown, DailyCapacitySummary{
			Date:               d.String(),
			WorkingDayState:    classifier.classify(d),
			ProposedWorkCount:  1,
			ActiveProjectCount: activeProjects,
			ValidHoldCount:     validHolds,
			ExternalWorkCount:  externalWork,
			TotalCount:         total,
			ExceedsSoftLimit:   softLimit != nil && total > *softLimit,
		})
	}

	busiestDates := make([]string, 0)
	for _, entry := range dailyBreakdown {
		if entry.TotalCount == peakCount {
			busiestDates = append(busiestDates, entry.Date)
		}
	}

	warningsEnabled := softLimit != nil
	exceedsSoftLimit := warningsEnabled && peakCount > *softLimit
	var riskState CapacityRiskState
	switch {
	case !warningsEnabled:
		riskState = RiskStateWarningsDisabled
	case exceedsSoftLimit:
		riskState = RiskStateOverCapacity
	default:
		riskState = RiskStateWithinCapacity
	}

	return CapacityAssessment{
		SoftLimit:            clonePtr(softLimit),
		WarningsEnabled:      warningsEnabled,
		PeakCount:            peakCount,
		BusiestDates:         busiestDates,
		ExceedsSoftLimit:     exceedsSoftLimit,
		RiskState:            riskState,
		ConfirmationRequired: exceedsSoftLimit,
		DailyBreakdown:       dailyBreakdown,
	}
}

func searchAlternatives(
	searchWindow dateRange,
	evaluatedRange dateRange,
	turnaroundWorkingDays int64,
	capacity CapacityAssessment,
	workload workloadIndex,
	classifier *dayClassifier,
	preferredDeadline *calendarDate,
) (AlternativeSearchResult, *calendarDate) {
	result := AlternativeSearchResult{
		SearchWindowStartDate:    searchWindow.start.String(),
		SearchWindowEndDate:      searchWindow.end.String(),
		SearchWindowCalendarDays: AlternativeSearchWindowCalendarDays,
		MaxAlternatives:          MaxAlternatives,
		Outcome:                  AlternativeOutcomeNotRequired,
		Items:                    make([]FeasibleAlternativeWindow, 0),
	}
	if capacity.RiskState != RiskStateOverCapacity {
		return result, nil
	}

	softLimit := *capacity.SoftLimit
	var earliestDelivery *calendarDate
	for cursor := searchWindow.start; cursor <= searchWindow.end && len(result.Items) < MaxAlternatives; cursor++ {
		if classifier.classify(cursor) == WorkingDayNone {
			continue
		}
		proj, ok := projectTurnaround(cursor, turnaroundWorkingDays, classifier)
		if !ok {
			continue
		}
		if cursor == evaluatedRange.start && proj.projectedDelivery == evaluatedRange.end {
			continue
		}
		candCap := evaluateRangeCapacity(dateRange{start: cursor, end: proj.projectedDelivery}, workload, capacity.SoftLimit, classifier)
		if candCap.PeakCount > softLimit {
			continue
		}
		var meetsPref *bool
		if preferredDeadline != nil {
			met := proj.projectedDelivery <= *preferredDeadline
			meetsPref = &met
		}
		if earliestDelivery == nil {
			d := proj.projectedDelivery
			earliestDelivery = &d
		}
		result.Items = append(result.Items, FeasibleAlternativeWindow{
			StartDate:               cursor.String(),
			DeliveryDate:            proj.projectedDelivery.String(),
			PeakCount:               candCap.PeakCount,
			BusiestDates:            candCap.BusiestDates,
			PartialWorkingDaysCount: int64(len(proj.partialWorkingDates)),
			PartialWorkingDates:     proj.partialWorkingDates,
			MeetsPreferredDeadline:  meetsPref,
		})
	}

	if len(result.Items) > 0 {
		result.Outcome = AlternativeOutcomeFound
	} else {
		result.Outcome = AlternativeOutcomeNoneInWindow
	}
	return result, earliestDelivery
}

func buildDeadlineAssessment(
	clientPreferred *calendarDate,
	projectedDelivery calendarDate,
	proposedDelivery *calendarDate,
	earliestFeasible *calendarDate,
) DeadlineAssessment {
	conflicts := make([]DeadlineConflictCode, 0)
	if clientPreferred != nil && projectedDelivery > *clientPreferred {
		conflicts = append(conflicts, ConflictProjectedAfterPreferred)
	}
	if clientPreferred != nil && proposedDelivery != nil && *proposedDelivery > *clientPreferred {
		conflicts = append(conflicts, ConflictProposedAfterPreferred)
	}
	if proposedDelivery != nil && *proposedDelivery < projectedDelivery {
		conflicts = append(conflicts, ConflictProposedBeforeProjected)
	}
	if clientPreferred != nil && (earliestFeasible == nil || *earliestFeasible > *clientPreferred) {
		conflicts = append(conflicts, ConflictEarliestFeasibleAfterPref)
	}

	assessment := DeadlineAssessment{
		HasDeadlineConflict: len(conflicts) > 0,
		Conflicts:           conflicts,
	}
	if clientPreferred != nil {
		met := projectedDelivery <= *clientPreferred
		assessment.PreferredDeadlineMetByProjectedDelivery = &met
	}
	if clientPreferred != nil && proposedDelivery != nil {
		met := *proposedDelivery <= *clientPreferred
		assessment.PreferredDeadlineMetByProposedDelivery = &met
	}
	return assessment
}
