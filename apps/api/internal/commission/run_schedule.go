package commission

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/scheduling"
)

var ErrScheduleAccessDenied = errors.New("schedule access denied")

// RunScheduleRequest carries the schema-validated worker request. RunInput stays
// raw so the authorization query compares the complete ordered binding.
type RunScheduleRequest struct {
	CommandID                      uuid.UUID                       `json:"commandId"`
	Mode                           string                          `json:"mode"`
	Input                          json.RawMessage                 `json:"input"`
	ProjectionOrigin               scheduling.ProjectionOrigin     `json:"projectionOrigin"`
	ProposedStartDate              string                          `json:"proposedStartDate"`
	ProposedDeliveryDate           *string                         `json:"proposedDeliveryDate,omitempty"`
	EstimatedTurnaroundWorkingDays jsonInt                         `json:"estimatedTurnaroundWorkingDays"`
	QuoteRef                       *scheduling.QuoteCalculationRef `json:"quoteRef,omitempty"`
}

type storedQuoteSnapshot struct {
	CalculationID                  uuid.UUID `json:"calculationId"`
	CommissionID                   uuid.UUID `json:"commissionId"`
	EstimatedTurnaroundWorkingDays int64     `json:"estimatedTurnaroundWorkingDays"`
}

type lockedWorkspaceScheduleBasis struct {
	timeZone           string
	workingHoursRaw    []byte
	calendarExceptions []byte
	capacitySoftLimit  *int64
}

// CalculateRunSchedule verifies a committed CommissionAgent invocation, loads
// authoritative scoped Workspace calendar and workload inputs under the
// generation and run locks, executes the deterministic Go scheduling
// calculator, and persists the redacted immutable ScheduleCalculation snapshot.
func (s *Store) CalculateRunSchedule(ctx context.Context, deployment string, request RunScheduleRequest) (scheduling.AuthorizedScheduleResult, error) {
	var input v2EventRunInput
	if err := json.Unmarshal(request.Input, &input); err != nil || !validV2RunInputBounds(input) {
		return scheduling.AuthorizedScheduleResult{}, ErrScheduleAccessDenied
	}
	if request.Mode != "CommissionAgent" || request.ProjectionOrigin != scheduling.ProjectionOriginProposedStart {
		return scheduling.AuthorizedScheduleResult{}, ErrScheduleAccessDenied
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return scheduling.AuthorizedScheduleResult{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Step 3: Immutable invocation binding, workspace/commission ownership, and optional quoteRef ownership.
	scope, err := bindWorkerRun(ctx, tx, request.CommandID, request.Input, request.Mode, nil)
	if errors.Is(err, pgx.ErrNoRows) {
		return scheduling.AuthorizedScheduleResult{}, ErrScheduleAccessDenied
	}
	if err != nil {
		return scheduling.AuthorizedScheduleResult{}, err
	}
	if input.ServiceID != scope.service || !matchesV2ServicePolicy(input) || (len(input.Replies) > 0 && input.AutonomousRoundAvailable) {
		return scheduling.AuthorizedScheduleResult{}, ErrScheduleAccessDenied
	}

	var quoteSnap *scheduling.QuoteSnapshot
	if request.QuoteRef != nil {
		snap, err := scope.loadAuthorizedQuoteSnapshot(ctx, tx, *request.QuoteRef)
		if err != nil {
			return scheduling.AuthorizedScheduleResult{}, err
		}
		quoteSnap = &snap
	}

	// Step 4: Active generation, Workspace, Commission, active run, and input freshness under canonical lock order:
	// 1. analysis_queue_generations (FOR KEY SHARE)
	// 2. workspaces (FOR SHARE)
	// 3. commissions (FOR UPDATE)
	// 4. agent_runs, briefs, optional commission_service_bases (FOR SHARE)
	wsBasis, commStatus, err := scope.lockCurrentForSchedule(ctx, tx, deployment, int64(input.ServiceRevision))
	if err != nil {
		return scheduling.AuthorizedScheduleResult{}, err
	}
	current, err := currentV2DraftAndReplies(ctx, tx, input)
	if err != nil {
		return scheduling.AuthorizedScheduleResult{}, err
	}
	if !current {
		return scheduling.AuthorizedScheduleResult{}, ErrStaleRunInput
	}

	liveDraftRev, err := readLiveDraftRevision(ctx, tx, scope.commission)
	if err != nil {
		return scheduling.AuthorizedScheduleResult{}, err
	}
	preferredDeadline, err := readBoundBriefPreferredDeadline(ctx, tx, scope.brief, scope.revision)
	if err != nil {
		return scheduling.AuthorizedScheduleResult{}, err
	}

	// Step 5: Decode authoritative Workspace settings and load scoped workload items
	// from one atomic MVCC statement snapshot.
	workingHours, err := decodeWorkspaceWorkingHours(wsBasis.workingHoursRaw)
	if err != nil {
		return scheduling.AuthorizedScheduleResult{}, err
	}
	calendarExceptions, err := decodeWorkspaceCalendarExceptions(wsBasis.calendarExceptions)
	if err != nil {
		return scheduling.AuthorizedScheduleResult{}, err
	}
	workloadItems, err := loadScopedWorkspaceWorkload(ctx, tx, scope.workspace)
	if err != nil {
		return scheduling.AuthorizedScheduleResult{}, err
	}

	var now time.Time
	if s.clock != nil {
		now = s.clock().UTC()
	} else {
		now, err = databaseTime(ctx, tx)
		if err != nil {
			return scheduling.AuthorizedScheduleResult{}, err
		}
	}

	var reqDraftRev *int64
	if input.DraftRevision != nil {
		v := int64(*input.DraftRevision)
		reqDraftRev = &v
	}

	basis := scheduling.WorkspaceBasis{
		WorkspaceID:        scope.workspace,
		TimeZone:           wsBasis.timeZone,
		WorkingHours:       workingHours,
		CalendarExceptions: calendarExceptions,
		CapacitySoftLimit:  wsBasis.capacitySoftLimit,
		WorkloadItems:      workloadItems,
	}
	result, err := scheduling.CalculateWorkerSchedule(basis, scheduling.WorkerScheduleInput{
		CalculationID: uuid.New(),
		Commission: scheduling.CommissionContext{
			CommissionID:            scope.commission,
			Status:                  scheduling.CommissionStatus(commStatus),
			LiveDraftRevision:       liveDraftRev,
			ClientPreferredDeadline: preferredDeadline,
		},
		QuoteSnapshot: quoteSnap,
		Request: scheduling.WorkerScheduleRequest{
			ProposedStartDate:              request.ProposedStartDate,
			ProposedDeliveryDate:           request.ProposedDeliveryDate,
			EstimatedTurnaroundWorkingDays: int64(request.EstimatedTurnaroundWorkingDays),
			QuoteRef:                       request.QuoteRef,
			DraftRevision:                  reqDraftRev,
		},
	}, now)
	if err != nil {
		return scheduling.AuthorizedScheduleResult{}, err
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO public.run_schedule_calculations (id, command_id, snapshot)
		VALUES ($1, $2, $3)
	`, result.CalculationID, request.CommandID, result); err != nil {
		return scheduling.AuthorizedScheduleResult{}, fmt.Errorf("saving run Schedule snapshot: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return scheduling.AuthorizedScheduleResult{}, fmt.Errorf("committing run Schedule snapshot: %w", err)
	}
	return result, nil
}

func (scope evidenceScope) loadAuthorizedQuoteSnapshot(ctx context.Context, tx pgx.Tx, ref scheduling.QuoteCalculationRef) (scheduling.QuoteSnapshot, error) {
	if ref.Kind != scheduling.RefKindQuoteCalculation || ref.ID == uuid.Nil {
		return scheduling.QuoteSnapshot{}, ErrScheduleAccessDenied
	}
	var raw json.RawMessage
	err := tx.QueryRow(ctx, `
		SELECT rqc.snapshot
		FROM public.run_quote_calculations rqc
		JOIN public.agent_commands qcmd
		  ON qcmd.id = rqc.command_id AND qcmd.schema_version = rqc.schema_version
		WHERE rqc.id = $1
		  AND qcmd.workspace_id = $2
		  AND qcmd.commission_id = $3
		  AND qcmd.deployment = $4
		  AND qcmd.fixture_generation = $5
	`, ref.ID, scope.workspace, scope.commission, scope.deployment, scope.generation).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return scheduling.QuoteSnapshot{}, ErrScheduleAccessDenied
	}
	if err != nil {
		return scheduling.QuoteSnapshot{}, err
	}
	var stored storedQuoteSnapshot
	if err := json.Unmarshal(raw, &stored); err != nil {
		return scheduling.QuoteSnapshot{}, fmt.Errorf("decoding Quote snapshot %s: %w", ref.ID, err)
	}
	if stored.CalculationID != ref.ID || stored.CommissionID != scope.commission {
		return scheduling.QuoteSnapshot{}, ErrScheduleAccessDenied
	}
	if stored.EstimatedTurnaroundWorkingDays < 1 || stored.EstimatedTurnaroundWorkingDays > scheduling.MaxSafeInt {
		return scheduling.QuoteSnapshot{}, fmt.Errorf("invalid persisted Quote turnaround for %s", ref.ID)
	}
	return scheduling.QuoteSnapshot{
		CalculationID:                  ref.ID,
		WorkspaceID:                    scope.workspace,
		CommissionID:                   scope.commission,
		EstimatedTurnaroundWorkingDays: stored.EstimatedTurnaroundWorkingDays,
	}, nil
}

func (scope evidenceScope) lockCurrentForSchedule(ctx context.Context, tx pgx.Tx, deployment string, serviceRevision int64) (lockedWorkspaceScheduleBasis, string, error) {
	if err := scope.lockGeneration(ctx, tx, deployment); err != nil {
		return lockedWorkspaceScheduleBasis{}, "", err
	}

	var ws lockedWorkspaceScheduleBasis
	err := tx.QueryRow(ctx, `
		SELECT time_zone, working_hours, calendar_exceptions, capacity_soft_limit
		FROM public.workspaces
		WHERE id = $1
		FOR SHARE
	`, scope.workspace).Scan(&ws.timeZone, &ws.workingHoursRaw, &ws.calendarExceptions, &ws.capacitySoftLimit)
	if errors.Is(err, pgx.ErrNoRows) {
		return lockedWorkspaceScheduleBasis{}, "", ErrStaleRunInput
	}
	if err != nil {
		return lockedWorkspaceScheduleBasis{}, "", err
	}

	commStatus, err := scope.lockActiveCommissionAndRun(ctx, tx)
	if err != nil {
		return lockedWorkspaceScheduleBasis{}, "", err
	}

	// If this Commission has a v2 Service basis binding, enforce active revision freshness.
	var activeServiceRev int64
	err = tx.QueryRow(ctx, `
		SELECT active_service_revision
		FROM public.commission_service_bases
		WHERE commission_id = $1 AND workspace_id = $2 AND service_id = $3
		FOR SHARE
	`, scope.commission, scope.workspace, scope.service).Scan(&activeServiceRev)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return lockedWorkspaceScheduleBasis{}, "", err
	}
	if err == nil {
		if serviceRevision < activeServiceRev {
			return lockedWorkspaceScheduleBasis{}, "", ErrStaleRunInput
		}
		if serviceRevision != activeServiceRev {
			return lockedWorkspaceScheduleBasis{}, "", ErrScheduleAccessDenied
		}
	}

	return ws, commStatus, nil
}

func readLiveDraftRevision(ctx context.Context, tx pgx.Tx, commissionID uuid.UUID) (*int64, error) {
	var rev int32
	err := tx.QueryRow(ctx, `SELECT revision FROM public.drafts WHERE commission_id = $1`, commissionID).Scan(&rev)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	v := int64(rev)
	return &v, nil
}

func readBoundBriefPreferredDeadline(ctx context.Context, tx pgx.Tx, briefID uuid.UUID, revision int64) (*string, error) {
	var preferredDeadline *string
	err := tx.QueryRow(ctx, `
		SELECT to_char(preferred_deadline, 'YYYY-MM-DD')
		FROM public.brief_evidence_revisions
		WHERE brief_id = $1 AND revision = $2
	`, briefID, revision).Scan(&preferredDeadline)
	if err != nil {
		return nil, fmt.Errorf("reading bound Brief preferred deadline: %w", err)
	}
	return preferredDeadline, nil
}

func scheduleUnprocessable(code string) error {
	return &scheduling.ProblemError{
		Type:   "about:blank",
		Title:  "Unprocessable Content",
		Status: http.StatusUnprocessableEntity,
		Code:   code,
	}
}

func decodeStrictJSONValue(raw []byte, dst any) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		return errors.New("unexpected trailing JSON data")
	}
	return nil
}

func decodeWorkspaceWorkingHours(raw []byte) ([]scheduling.WorkingPeriod, error) {
	var periods []scheduling.WorkingPeriod
	if err := decodeStrictJSONValue(raw, &periods); err != nil {
		return nil, scheduleUnprocessable(scheduling.CodeInvalidWorkingHours)
	}
	return periods, nil
}

type storedCalendarException struct {
	Kind      *scheduling.IntervalKind `json:"kind"`
	StartDate string                   `json:"startDate"`
	EndDate   string                   `json:"endDate"`
	StartsAt  string                   `json:"startsAt"`
	EndsAt    string                   `json:"endsAt"`
}

func decodeWorkspaceCalendarExceptions(raw []byte) ([]scheduling.Interval, error) {
	var entries []json.RawMessage
	if err := json.Unmarshal(raw, &entries); err != nil {
		return nil, scheduleUnprocessable(scheduling.CodeInvalidCalendarException)
	}
	exceptions := make([]scheduling.Interval, 0, len(entries))
	for _, entry := range entries {
		var rawEx storedCalendarException
		if err := decodeStrictJSONValue(entry, &rawEx); err != nil {
			return nil, scheduleUnprocessable(scheduling.CodeInvalidCalendarException)
		}
		iv := scheduling.Interval{
			StartDate: rawEx.StartDate,
			EndDate:   rawEx.EndDate,
			StartsAt:  rawEx.StartsAt,
			EndsAt:    rawEx.EndsAt,
		}
		switch {
		case rawEx.Kind != nil:
			// Preserve explicit kind values (including empty string "") for validator rejection.
			iv.Kind = *rawEx.Kind
		case (rawEx.StartsAt != "" || rawEx.EndsAt != "") && rawEx.StartDate == "" && rawEx.EndDate == "":
			// Backward compatibility with v1 Workspace calendar_exceptions rows that
			// omitted the kind discriminator on timed intervals.
			iv.Kind = scheduling.IntervalKindTimed
		}
		exceptions = append(exceptions, iv)
	}
	return exceptions, nil
}

func decodeWorkloadIntervals(raw []byte) ([]scheduling.Interval, error) {
	var intervals []scheduling.Interval
	if err := decodeStrictJSONValue(raw, &intervals); err != nil {
		return nil, fmt.Errorf("%w: invalid persisted workload intervals: %w", scheduling.ErrInvalidWorkspaceBasis, err)
	}
	if len(intervals) == 0 {
		return nil, fmt.Errorf("%w: persisted workload intervals must not be empty", scheduling.ErrInvalidWorkspaceBasis)
	}
	return intervals, nil
}

type scannedProjectWorkload struct {
	ItemID              uuid.UUID       `json:"itemId"`
	CommissionID        uuid.UUID       `json:"commissionId"`
	Status              string          `json:"status"`
	StartDate           *string         `json:"startDate"`
	DeliveryDate        *string         `json:"deliveryDate"`
	WorkSchedule        json.RawMessage `json:"workSchedule"`
	ConvertedFromHoldID *uuid.UUID      `json:"convertedFromHoldId"`
}

type scannedHoldWorkload struct {
	ItemID            uuid.UUID `json:"itemId"`
	CommissionID      uuid.UUID `json:"commissionId"`
	ProposalVersionID uuid.UUID `json:"proposalVersionId"`
	Status            string    `json:"status"`
	StartDate         string    `json:"startDate"`
	DeliveryDate      string    `json:"deliveryDate"`
	ExpiresAt         time.Time `json:"expiresAt"`
}

type scannedCalendarItemWorkload struct {
	ItemID   uuid.UUID       `json:"itemId"`
	ItemKind string          `json:"itemKind"`
	Periods  json.RawMessage `json:"periods"`
}

// loadScopedWorkspaceWorkload reads Projects (plus optional private Work Schedules
// and converted Hold links), Holds, and external/reminder calendar items in one
// SQL statement so READ COMMITTED sees a single atomic MVCC snapshot across
// concurrent Proposal acceptances in the same Workspace.
func loadScopedWorkspaceWorkload(ctx context.Context, tx pgx.Tx, workspaceID uuid.UUID) ([]scheduling.WorkloadItem, error) {
	var projectsRaw, holdsRaw, calendarRaw []byte
	err := tx.QueryRow(ctx, `
		SELECT
			COALESCE((
				SELECT jsonb_agg(jsonb_build_object(
					'itemId', p.id,
					'commissionId', p.commission_id,
					'status', p.status,
					'startDate', to_char(p.start_date, 'YYYY-MM-DD'),
					'deliveryDate', to_char(p.delivery_date, 'YYYY-MM-DD'),
					'workSchedule', pws.periods,
					'convertedFromHoldId', h.id
				) ORDER BY p.id)
				FROM public.projects p
				LEFT JOIN public.project_work_schedules pws ON pws.project_id = p.id
				LEFT JOIN public.agreements a ON a.id = p.agreement_id
				LEFT JOIN public.holds h
				  ON h.commission_id = p.commission_id
				 AND h.proposal_version_id = a.proposal_version_id
				WHERE p.workspace_id = $1
			), '[]'::jsonb),
			COALESCE((
				SELECT jsonb_agg(jsonb_build_object(
					'itemId', h.id,
					'commissionId', h.commission_id,
					'proposalVersionId', h.proposal_version_id,
					'status', h.status,
					'startDate', to_char(h.start_date, 'YYYY-MM-DD'),
					'deliveryDate', to_char(h.delivery_date, 'YYYY-MM-DD'),
					'expiresAt', h.expires_at
				) ORDER BY h.id)
				FROM public.holds h
				WHERE h.workspace_id = $1
			), '[]'::jsonb),
			COALESCE((
				SELECT jsonb_agg(jsonb_build_object(
					'itemId', ci.id,
					'itemKind', ci.item_kind,
					'periods', ci.periods
				) ORDER BY ci.id)
				FROM public.workspace_calendar_items ci
				WHERE ci.workspace_id = $1
			), '[]'::jsonb)
	`, workspaceID).Scan(&projectsRaw, &holdsRaw, &calendarRaw)
	if err != nil {
		return nil, fmt.Errorf("loading scoped workspace workload: %w", err)
	}

	var projects []scannedProjectWorkload
	if err := json.Unmarshal(projectsRaw, &projects); err != nil {
		return nil, fmt.Errorf("decoding scoped workspace Projects: %w", err)
	}
	var holds []scannedHoldWorkload
	if err := json.Unmarshal(holdsRaw, &holds); err != nil {
		return nil, fmt.Errorf("decoding scoped workspace Holds: %w", err)
	}
	var calendarItems []scannedCalendarItemWorkload
	if err := json.Unmarshal(calendarRaw, &calendarItems); err != nil {
		return nil, fmt.Errorf("decoding scoped workspace calendar items: %w", err)
	}

	items := make([]scheduling.WorkloadItem, 0, len(projects)+len(holds)+len(calendarItems))
	for _, p := range projects {
		commID := p.CommissionID
		item := scheduling.WorkloadItem{
			ItemKind:            scheduling.WorkloadKindProject,
			ItemID:              p.ItemID,
			CommissionID:        &commID,
			Status:              p.Status,
			ConvertedFromHoldID: p.ConvertedFromHoldID,
		}
		if p.StartDate != nil && p.DeliveryDate != nil {
			item.AgreementDates = &scheduling.AgreementDateRange{
				StartDate:    *p.StartDate,
				DeliveryDate: *p.DeliveryDate,
			}
		}
		if len(p.WorkSchedule) > 0 && !bytes.Equal(bytes.TrimSpace(p.WorkSchedule), []byte("null")) {
			periods, err := decodeWorkloadIntervals(p.WorkSchedule)
			if err != nil {
				return nil, fmt.Errorf("decoding Project %s work schedule: %w", p.ItemID, err)
			}
			item.WorkSchedule = periods
		}
		items = append(items, item)
	}
	for _, h := range holds {
		commID := h.CommissionID
		propID := h.ProposalVersionID
		items = append(items, scheduling.WorkloadItem{
			ItemKind:          scheduling.WorkloadKindHold,
			ItemID:            h.ItemID,
			CommissionID:      &commID,
			ProposalVersionID: &propID,
			Status:            h.Status,
			StartDate:         h.StartDate,
			DeliveryDate:      h.DeliveryDate,
			ExpiresAt:         h.ExpiresAt.UTC().Format(time.RFC3339Nano),
		})
	}
	for _, ci := range calendarItems {
		periods, err := decodeWorkloadIntervals(ci.Periods)
		if err != nil {
			return nil, fmt.Errorf("decoding workspace calendar item %s: %w", ci.ItemID, err)
		}
		items = append(items, scheduling.WorkloadItem{
			ItemKind: scheduling.WorkloadItemKind(ci.ItemKind),
			ItemID:   ci.ItemID,
			Periods:  periods,
		})
	}

	return items, nil
}
