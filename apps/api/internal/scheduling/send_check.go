package scheduling

import (
	"slices"
	"time"
)

// CheckProposalSendCapacity runs the read-only Proposal send capacity check using
// the single deterministic scheduling calculation and validates over-capacity
// confirmation evidence without mutating Proposals, Holds, or Projects.
func CheckProposalSendCapacity(
	basis WorkspaceBasis,
	input ProposalSendCheckInput,
	now time.Time,
) (ProposalSendCheckResult, error) {
	if err := validateSendCheckRequestWire(input.Request); err != nil {
		return ProposalSendCheckResult{}, err
	}
	if _, err := validateStructuralContext(basis, input.CalculationID, input.Commission, now); err != nil {
		return ProposalSendCheckResult{}, err
	}

	if input.Commission.Status != CommissionStatusOpen {
		return ProposalSendCheckResult{}, newConfirmationProblemError(CodeCommissionNotOpen, nil, nil, nil)
	}
	if input.Commission.LiveDraftRevision == nil || input.Request.DraftRevision != *input.Commission.LiveDraftRevision {
		return ProposalSendCheckResult{}, newConfirmationProblemError(CodeStaleDraft, nil, nil, nil)
	}

	startCopy := input.Request.ProposedStartDate
	deliveryCopy := input.Request.ProposedDeliveryDate
	draftRevCopy := input.Request.DraftRevision

	calc, err := calculateCore(basis, AuthorizedScheduleInput{
		CalculationID: input.CalculationID,
		Commission:    input.Commission,
		QuoteSnapshot: input.QuoteSnapshot,
		Request: AuthorizedScheduleRequest{
			ProjectionOrigin:               ProjectionOriginProposedStart,
			ProposedStartDate:              &startCopy,
			ProposedDeliveryDate:           &deliveryCopy,
			EstimatedTurnaroundWorkingDays: input.Request.EstimatedTurnaroundWorkingDays,
			QuoteRef:                       clonePtr(input.Request.QuoteRef),
			DraftRevision:                  &draftRevCopy,
		},
	}, now, seamAuthorizedWeb)
	if err != nil {
		return ProposalSendCheckResult{}, err
	}

	currentEvidence := buildSendConfirmationEvidence(
		input.Request.DraftRevision,
		input.Request.ProposedStartDate,
		input.Request.ProposedDeliveryDate,
		calc.Capacity,
	)

	if input.Request.Confirmation == nil {
		switch calc.Capacity.RiskState {
		case RiskStateWarningsDisabled:
			return makeSendCheckAllowed(calc, currentEvidence, GateWarningsDisabled), nil
		case RiskStateWithinCapacity:
			return makeSendCheckAllowed(calc, currentEvidence, GateNotRequired), nil
		default:
			return ProposalSendCheckResult{}, newConfirmationProblemError(
				CodeCapacityConfirmationRequired,
				&currentEvidence,
				&calc,
				nil,
			)
		}
	}

	invalidationReasons := diffConfirmationEvidence(input.Request.Confirmation.Evidence, currentEvidence)
	if len(invalidationReasons) > 0 {
		return ProposalSendCheckResult{}, newConfirmationProblemError(
			CodeCapacityConfirmationInvalidated,
			&currentEvidence,
			&calc,
			invalidationReasons,
		)
	}

	return makeSendCheckAllowed(calc, currentEvidence, GateConfirmed), nil
}

func buildSendConfirmationEvidence(
	draftRevision int64,
	proposedStartDate string,
	proposedDeliveryDate string,
	cap CapacityAssessment,
) SendConfirmationEvidence {
	return SendConfirmationEvidence{
		DraftRevision:        draftRevision,
		ProposedStartDate:    proposedStartDate,
		ProposedDeliveryDate: proposedDeliveryDate,
		PeakCount:            cap.PeakCount,
		BusiestDates:         slices.Clone(cap.BusiestDates),
		SoftLimit:            clonePtr(cap.SoftLimit),
		RiskState:            cap.RiskState,
	}
}

func equalInt64Ptr(a, b *int64) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return *a == *b
}

func diffConfirmationEvidence(
	supplied SendConfirmationEvidence,
	current SendConfirmationEvidence,
) []ConfirmationInvalidationReason {
	reasons := make([]ConfirmationInvalidationReason, 0)
	if supplied.DraftRevision != current.DraftRevision {
		reasons = append(reasons, InvalidationDraftRevisionChanged)
	}
	if supplied.ProposedStartDate != current.ProposedStartDate ||
		supplied.ProposedDeliveryDate != current.ProposedDeliveryDate {
		reasons = append(reasons, InvalidationProposedDatesChanged)
	}
	if supplied.PeakCount != current.PeakCount {
		reasons = append(reasons, InvalidationPeakCountChanged)
	}
	if !slices.Equal(supplied.BusiestDates, current.BusiestDates) {
		reasons = append(reasons, InvalidationBusiestDatesChanged)
	}
	if !equalInt64Ptr(supplied.SoftLimit, current.SoftLimit) {
		reasons = append(reasons, InvalidationSoftLimitChanged)
	}
	if supplied.RiskState != current.RiskState {
		reasons = append(reasons, InvalidationRiskStateChanged)
	}
	return reasons
}

func makeSendCheckAllowed(
	calc AuthorizedScheduleResult,
	currentEvidence SendConfirmationEvidence,
	gate ProposalSendConfirmationGate,
) ProposalSendCheckResult {
	return ProposalSendCheckResult{
		SendPermitted:    true,
		ConfirmationGate: gate,
		ProposalMutated:  false,
		HoldMutated:      false,
		CurrentEvidence:  currentEvidence,
		Calculation:      calc,
	}
}
