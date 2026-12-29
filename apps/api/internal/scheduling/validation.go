package scheduling

import (
	"fmt"
	"time"

	"github.com/google/uuid"
)

func isSafePositiveInt(v int64) bool {
	return v >= 1 && v <= MaxSafeInt
}

func validateQuoteRefWire(ref *QuoteCalculationRef) error {
	if ref == nil {
		return nil
	}
	if ref.Kind != RefKindQuoteCalculation {
		return invalidRequestErr("/quoteRef/kind", "quoteRef.kind must be QuoteCalculation.")
	}
	if ref.ID == uuid.Nil {
		return invalidRequestErr("/quoteRef/id", "quoteRef.id must be a valid UUID.")
	}
	return nil
}

func validateAuthorizedRequestWire(req AuthorizedScheduleRequest) error {
	if !isSafePositiveInt(req.EstimatedTurnaroundWorkingDays) {
		return invalidRequestErr("/estimatedTurnaroundWorkingDays", "estimatedTurnaroundWorkingDays must be a positive safe integer.")
	}
	switch req.ProjectionOrigin {
	case ProjectionOriginProposedStart:
		if req.ProposedStartDate == nil || *req.ProposedStartDate == "" {
			return invalidRequestErr("/proposedStartDate", "proposedStartDate is required when projectionOrigin is proposed_start.")
		}
		if !hasISODateSyntax(*req.ProposedStartDate) {
			return invalidRequestErr("/proposedStartDate", "proposedStartDate must use YYYY-MM-DD format.")
		}
		if req.ProposedDeliveryDate != nil && !hasISODateSyntax(*req.ProposedDeliveryDate) {
			return invalidRequestErr("/proposedDeliveryDate", "proposedDeliveryDate must use YYYY-MM-DD format.")
		}
	case ProjectionOriginAgreedStart:
		if req.ProposedStartDate != nil {
			return invalidRequestErr("/proposedStartDate", "proposedStartDate is forbidden when projectionOrigin is agreed_start.")
		}
		if req.ProposedDeliveryDate != nil {
			return invalidRequestErr("/proposedDeliveryDate", "proposedDeliveryDate is forbidden when projectionOrigin is agreed_start.")
		}
		if req.DraftRevision != nil {
			return invalidRequestErr("/draftRevision", "draftRevision is forbidden when projectionOrigin is agreed_start.")
		}
	default:
		return invalidRequestErr("/projectionOrigin", "projectionOrigin must be proposed_start or agreed_start.")
	}
	if req.DraftRevision != nil && !isSafePositiveInt(*req.DraftRevision) {
		return invalidRequestErr("/draftRevision", "draftRevision must be a positive safe integer.")
	}
	if err := validateQuoteRefWire(req.QuoteRef); err != nil {
		return err
	}
	if req.ReplacingItemID != nil && *req.ReplacingItemID == uuid.Nil {
		return invalidRequestErr("/replacingItemId", "replacingItemId must be a valid UUID.")
	}
	return nil
}

func validateSendCheckRequestWire(req ProposalSendCheckRequest) error {
	if !isSafePositiveInt(req.DraftRevision) {
		return invalidRequestErr("/draftRevision", "draftRevision must be a positive safe integer.")
	}
	if req.ProposedStartDate == "" || !hasISODateSyntax(req.ProposedStartDate) {
		return invalidRequestErr("/proposedStartDate", "proposedStartDate must use YYYY-MM-DD format.")
	}
	if req.ProposedDeliveryDate == "" || !hasISODateSyntax(req.ProposedDeliveryDate) {
		return invalidRequestErr("/proposedDeliveryDate", "proposedDeliveryDate must use YYYY-MM-DD format.")
	}
	if !isSafePositiveInt(req.EstimatedTurnaroundWorkingDays) {
		return invalidRequestErr("/estimatedTurnaroundWorkingDays", "estimatedTurnaroundWorkingDays must be a positive safe integer.")
	}
	if err := validateQuoteRefWire(req.QuoteRef); err != nil {
		return err
	}
	if req.Confirmation != nil {
		if err := validateConfirmationSubmissionWire(*req.Confirmation); err != nil {
			return err
		}
	}
	return nil
}

func validateConfirmationSubmissionWire(sub ProposalSendConfirmationSubmission) error {
	if !sub.ConfirmedOverCapacity {
		return invalidRequestErr("/confirmation/confirmedOverCapacity", "confirmedOverCapacity must be true.")
	}
	ev := sub.Evidence
	if !isSafePositiveInt(ev.DraftRevision) {
		return invalidRequestErr("/confirmation/evidence/draftRevision", "draftRevision must be a positive safe integer.")
	}
	if _, ok := parseCalendarDate(ev.ProposedStartDate); !ok {
		return invalidRequestErr("/confirmation/evidence/proposedStartDate", "proposedStartDate must be a valid calendar date.")
	}
	if _, ok := parseCalendarDate(ev.ProposedDeliveryDate); !ok {
		return invalidRequestErr("/confirmation/evidence/proposedDeliveryDate", "proposedDeliveryDate must be a valid calendar date.")
	}
	if !isSafePositiveInt(ev.PeakCount) {
		return invalidRequestErr("/confirmation/evidence/peakCount", "peakCount must be a positive safe integer.")
	}
	if len(ev.BusiestDates) == 0 {
		return invalidRequestErr("/confirmation/evidence/busiestDates", "busiestDates must contain at least one date.")
	}
	seen := make(map[string]struct{}, len(ev.BusiestDates))
	for i, ds := range ev.BusiestDates {
		if _, ok := parseCalendarDate(ds); !ok {
			return invalidRequestErr(fmt.Sprintf("/confirmation/evidence/busiestDates/%d", i), "busiestDates entries must be valid calendar dates.")
		}
		if _, dup := seen[ds]; dup {
			return invalidRequestErr(fmt.Sprintf("/confirmation/evidence/busiestDates/%d", i), "busiestDates must not contain duplicates.")
		}
		seen[ds] = struct{}{}
	}
	if ev.RiskState != RiskStateOverCapacity {
		return invalidRequestErr("/confirmation/evidence/riskState", "evidence.riskState must be over_capacity.")
	}
	if ev.SoftLimit == nil || !isSafePositiveInt(*ev.SoftLimit) {
		return invalidRequestErr("/confirmation/evidence/softLimit", "evidence.softLimit must be a positive safe integer.")
	}
	return nil
}

func validateStructuralContext(
	basis WorkspaceBasis,
	calculationID uuid.UUID,
	commission CommissionContext,
	now time.Time,
) (*calendarDate, error) {
	if now.IsZero() {
		return nil, fmt.Errorf("%w: evaluatedAt clock must not be zero", ErrInvalidWorkspaceBasis)
	}
	if basis.WorkspaceID == uuid.Nil {
		return nil, fmt.Errorf("%w: workspaceId must not be nil", ErrInvalidWorkspaceBasis)
	}
	if calculationID == uuid.Nil {
		return nil, fmt.Errorf("%w: calculationId must not be nil", ErrInvalidWorkspaceBasis)
	}
	if commission.CommissionID == uuid.Nil {
		return nil, fmt.Errorf("%w: commissionId must not be nil", ErrInvalidWorkspaceBasis)
	}
	if commission.Status != "" {
		switch commission.Status {
		case CommissionStatusOpen, CommissionStatusAgreed, CommissionStatusCompleted, CommissionStatusClosed:
		default:
			return nil, fmt.Errorf("%w: unknown commission status %q", ErrInvalidWorkspaceBasis, commission.Status)
		}
	}
	if basis.CapacitySoftLimit != nil && !isSafePositiveInt(*basis.CapacitySoftLimit) {
		return nil, fmt.Errorf("%w: capacitySoftLimit must be nil or a positive safe integer", ErrInvalidWorkspaceBasis)
	}
	if commission.LiveDraftRevision != nil && !isSafePositiveInt(*commission.LiveDraftRevision) {
		return nil, fmt.Errorf("%w: liveDraftRevision must be a positive safe integer", ErrInvalidWorkspaceBasis)
	}
	var preferredDeadline *calendarDate
	if commission.ClientPreferredDeadline != nil {
		d, ok := parseCalendarDate(*commission.ClientPreferredDeadline)
		if !ok {
			return nil, fmt.Errorf("%w: clientPreferredDeadline must be a valid calendar date", ErrInvalidWorkspaceBasis)
		}
		preferredDeadline = &d
	}
	return preferredDeadline, nil
}
