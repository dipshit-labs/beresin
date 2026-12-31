package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/db"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/scheduling"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

const runSchedulePath = "/internal/v2/analysis-runs/schedule-calculations"

var scheduleFixedClock = time.Date(2027, 1, 4, 2, 0, 0, 0, time.UTC) // 2027-01-04T09:00:00+07:00

func runScheduleRequest(t *testing.T, server *httptest.Server, authorization string, body []byte) *http.Request {
	t.Helper()
	req := evidenceRequest(t, server, authorization, body)
	req.URL.Path = runSchedulePath
	return req
}

func startScheduleServerWithClock(t *testing.T, pool *pgxpool.Pool, contracts, deployment string, now time.Time) *httptest.Server {
	t.Helper()
	router, err := httpapi.NewInternalRouterWithClock(pool, os.DirFS(contracts), "synthetic-worker-fixture", deployment, nil, func() time.Time {
		return now
	})
	require.NoError(t, err)
	server := httptest.NewTLSServer(router)
	t.Cleanup(server.Close)
	return server
}

func scheduleInputs(fixture evidenceHandoff, startDate string, deliveryDate *string, turnaround int64, quoteRef *scheduling.QuoteCalculationRef) map[string]any {
	req := map[string]any{
		"schemaVersion":                  2,
		"commandId":                      fixture.Command["commandId"],
		"mode":                           "CommissionAgent",
		"input":                          fixture.Command["input"],
		"projectionOrigin":               "proposed_start",
		"proposedStartDate":              startDate,
		"estimatedTurnaroundWorkingDays": turnaround,
	}
	if deliveryDate != nil {
		req["proposedDeliveryDate"] = *deliveryDate
	}
	if quoteRef != nil {
		req["quoteRef"] = quoteRef
	}
	return req
}

func calculateSchedule(t *testing.T, server *httptest.Server, inputs map[string]any) (scheduling.AuthorizedScheduleResult, []byte) {
	t.Helper()
	body := evidenceJSON(t, inputs)
	response := evidenceResponse(t, server.Client(), runScheduleRequest(t, server, workerBearer, body), http.StatusOK)
	var result scheduling.AuthorizedScheduleResult
	require.NoError(t, json.Unmarshal(response, &result))
	return result, response
}

func checkRunScheduleProblem(t *testing.T, database *testutil.IsolatedDB, server *httptest.Server, authorization string, request []byte, status int, code, problemSchema string) {
	t.Helper()
	body := evidenceResponse(t, server.Client(), runScheduleRequest(t, server, authorization, request), status)
	expectEvidenceProblem(t, body, status, code)
	if problemSchema != "" {
		contracts := os.DirFS(filepath.Join(database.MigrationsDir, "..", "..", "contracts"))
		schema, err := httpapi.CompileWorkerContract(contracts, "http/internal/v2/openapi.yaml#/components/schemas/"+problemSchema)
		require.NoError(t, err)
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(body))
		require.NoError(t, err)
		require.NoError(t, schema.Validate(doc))
	}
}

func assertScheduleContract(t *testing.T, database *testutil.IsolatedDB, result scheduling.AuthorizedScheduleResult, response []byte, pointers ...string) {
	t.Helper()
	contracts := os.DirFS(filepath.Join(database.MigrationsDir, "..", "..", "contracts"))
	resultSchema, err := httpapi.CompileWorkerContract(contracts, "http/v2/openapi.yaml#/components/schemas/AuthorizedScheduleCalculationResult")
	require.NoError(t, err)
	document, err := jsonschema.UnmarshalJSON(bytes.NewReader(response))
	require.NoError(t, err)
	require.NoError(t, resultSchema.Validate(document))

	citationSchema, err := httpapi.CompileWorkerContract(contracts, "messaging/v2/analysis-result.schema.json#/$defs/Citation")
	require.NoError(t, err)
	if len(pointers) == 0 {
		pointers = []string{
			"/capacity/peakCount",
			"/capacity/busiestDates",
			"/capacity/riskState",
			"/capacity/softLimit",
			"/capacity/dailyBreakdown/0/totalCount",
			"/dates/projectedDeliveryDate",
			"/dates/earliestFeasibleDeliveryDate",
			"/turnaround/estimatedTurnaroundWorkingDays",
			"/turnaround/partialWorkingDaysCount",
			"/alternatives/outcome",
		}
	}
	for _, pointer := range pointers {
		citation := evidenceJSON(t, map[string]any{
			"source":  result.ScheduleRef,
			"locator": map[string]any{"kind": "CalculationLine", "pointer": pointer},
		})
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(citation))
		require.NoError(t, err)
		require.NoError(t, citationSchema.Validate(doc))
	}
}

func assertScheduleSnapshot(t *testing.T, database *testutil.IsolatedDB, fixture evidenceHandoff, result scheduling.AuthorizedScheduleResult, response []byte) {
	t.Helper()
	require.NotEqual(t, uuid.Nil, result.CalculationID)
	require.Equal(t, scheduling.ScheduleCalculationRef{Kind: "ScheduleCalculation", ID: result.CalculationID}, result.ScheduleRef)
	require.Equal(t, scheduling.PathAuthorizedSchedule, result.Path)
	require.Equal(t, scheduling.CommitmentScheduleEvaluationOnly, result.Commitment)
	require.False(t, result.ProposalMutated)
	require.False(t, result.HoldMutated)
	require.False(t, result.ProjectMutated)
	require.True(t, result.SnapshotImmutable)
	require.True(t, result.RedactedForCommissionOnly)

	var commandID string
	var stored, peak, projected []byte
	require.NoError(t, database.Pool.QueryRow(t.Context(), `
		SELECT command_id::text, snapshot, snapshot #> '{capacity,peakCount}', snapshot #> '{dates,projectedDeliveryDate}'
		FROM run_schedule_calculations WHERE id = $1
	`, result.ScheduleRef.ID).Scan(&commandID, &stored, &peak, &projected))
	require.Equal(t, fixture.Command["commandId"], commandID)
	require.JSONEq(t, string(response), string(stored))
	require.JSONEq(t, string(evidenceJSON(t, result.Capacity.PeakCount)), string(peak))
	require.JSONEq(t, string(evidenceJSON(t, result.Dates.ProjectedDeliveryDate)), string(projected))
}

func requireScheduleCount(t *testing.T, database *testutil.IsolatedDB, want int) {
	t.Helper()
	var count int
	require.NoError(t, database.Pool.QueryRow(t.Context(), "SELECT count(*) FROM run_schedule_calculations").Scan(&count))
	require.Equal(t, want, count)
}

func scheduleBusinessState(t *testing.T, database *testutil.IsolatedDB) string {
	t.Helper()
	var state string
	require.NoError(t, database.Pool.QueryRow(t.Context(), `
		SELECT jsonb_build_object(
			'commands', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM agent_commands c),
			'runs', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM agent_runs r),
			'workspaces', (SELECT jsonb_agg(to_jsonb(w) ORDER BY w.id) FROM workspaces w),
			'drafts', (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.commission_id) FROM drafts d),
			'proposals', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM proposal_versions p),
			'holds', (SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM holds h),
			'projects', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM projects p),
			'workSchedules', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.project_id) FROM project_work_schedules s),
			'calendarItems', (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM workspace_calendar_items i),
			'budget', (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.run_id) FROM agent_workflow.inference_retry_budgets b)
		)
	`).Scan(&state))
	return state
}

func monToFriWorkingHours() []scheduling.WorkingPeriod {
	return []scheduling.WorkingPeriod{
		{DayOfWeek: scheduling.DayMonday, StartTime: "09:00", EndTime: "12:00"},
		{DayOfWeek: scheduling.DayMonday, StartTime: "12:00", EndTime: "17:00"},
		{DayOfWeek: scheduling.DayTuesday, StartTime: "09:00", EndTime: "17:00"},
		{DayOfWeek: scheduling.DayWednesday, StartTime: "09:00", EndTime: "17:00"},
		{DayOfWeek: scheduling.DayThursday, StartTime: "09:00", EndTime: "17:00"},
		{DayOfWeek: scheduling.DayFriday, StartTime: "09:00", EndTime: "17:00"},
	}
}

func updateWorkspaceSchedule(t *testing.T, database *testutil.IsolatedDB, workspaceID any, timeZone string, hours []scheduling.WorkingPeriod, exceptions any, softLimit *int64) {
	t.Helper()
	execEvidenceFixture(t, database, `
		UPDATE workspaces
		SET time_zone = $2, working_hours = $3::jsonb, calendar_exceptions = $4::jsonb, capacity_soft_limit = $5
		WHERE id = $1
	`, workspaceID, timeZone, evidenceJSON(t, hours), evidenceJSON(t, exceptions), softLimit)
}

func seedOtherCommission(t *testing.T, database *testutil.IsolatedDB, workspaceID, serviceID any, commissionID uuid.UUID, status, clientName string) {
	t.Helper()
	execEvidenceFixture(t, database, `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
		VALUES ($1, $2, $3, 'Illustration', $4)
	`, commissionID, workspaceID, serviceID, status)
	execEvidenceFixture(t, database, `
		INSERT INTO briefs (id, commission_id, version, client_name, client_email, description)
		VALUES ($1, $2, 1, $3, $4, 'Confidential brief for another client.')
	`, uuid.New(), commissionID, clientName, strings.ToLower(strings.ReplaceAll(clientName, " ", "."))+"@private.test")
}

func seedProjectRow(t *testing.T, database *testutil.IsolatedDB, workspaceID any, commissionID, projectID uuid.UUID, status string, startDate, deliveryDate *string, workSchedule []scheduling.Interval, existingHoldID *uuid.UUID) {
	t.Helper()
	proposalID := uuid.New()
	agreementID := uuid.New()
	terms := `{"amount":350000,"currency":"IDR","scope":"Illustration","usageRights":"Personal","includedRevisions":2,"deliverables":["PNG"],"milestoneLabels":["Draft"],"terms":"Standard"}`
	execEvidenceFixture(t, database, `
		INSERT INTO proposal_versions (id, commission_id, version, status, terms, sent_at, expires_at)
		VALUES ($1, $2, 1, 'Accepted', $3::jsonb, '2026-12-20T00:00:00Z', '2026-12-25T00:00:00Z')
	`, proposalID, commissionID, terms)
	if existingHoldID != nil {
		// Seed a Hold linked to the same proposal_version_id to verify Hold->Project deduplication.
		execEvidenceFixture(t, database, `
			INSERT INTO holds (id, commission_id, workspace_id, proposal_version_id, status, start_date, delivery_date, expires_at)
			VALUES ($1, $2, $3, $4, 'Active', $5::date, $6::date, '2027-01-10T09:00:00+07:00')
		`, *existingHoldID, commissionID, workspaceID, proposalID, *startDate, *deliveryDate)
	}
	execEvidenceFixture(t, database, `
		INSERT INTO agreements (id, commission_id, proposal_version_id, terms, accepted_at)
		VALUES ($1, $2, $3, $4::jsonb, '2026-12-21T00:00:00Z')
	`, agreementID, commissionID, proposalID, terms)
	execEvidenceFixture(t, database, `
		INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms, start_date, delivery_date)
		VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::date, $8::date)
	`, projectID, commissionID, workspaceID, agreementID, status, terms, startDate, deliveryDate)
	if len(workSchedule) > 0 {
		execEvidenceFixture(t, database, `
			INSERT INTO project_work_schedules (project_id, periods)
			VALUES ($1, $2::jsonb)
		`, projectID, evidenceJSON(t, workSchedule))
	}
}

func seedHoldRow(t *testing.T, database *testutil.IsolatedDB, workspaceID any, commissionID, holdID uuid.UUID, status, startDate, deliveryDate, expiresAt string) {
	t.Helper()
	proposalID := uuid.New()
	terms := `{"amount":350000,"currency":"IDR","scope":"Hold offer","usageRights":"Personal","includedRevisions":2,"deliverables":["PNG"],"milestoneLabels":["Draft"],"terms":"Standard"}`
	propStatus := "Valid"
	switch status {
	case "Released":
		propStatus = "Expired"
	case "Locked":
		propStatus = "Accepted"
	}
	execEvidenceFixture(t, database, `
		INSERT INTO proposal_versions (id, commission_id, version, status, terms, sent_at, expires_at)
		VALUES ($1, $2, COALESCE((SELECT max(version) FROM proposal_versions WHERE commission_id = $2), 0) + 1,
		        $3, $4::jsonb, '2026-12-20T00:00:00Z', $5::timestamptz)
	`, proposalID, commissionID, propStatus, terms, expiresAt)
	execEvidenceFixture(t, database, `
		INSERT INTO holds (id, commission_id, workspace_id, proposal_version_id, status, start_date, delivery_date, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8::timestamptz)
	`, holdID, commissionID, workspaceID, proposalID, status, startDate, deliveryDate, expiresAt)
}

func seedCalendarItemRow(t *testing.T, database *testutil.IsolatedDB, workspaceID any, itemID uuid.UUID, kind scheduling.WorkloadItemKind, periods []scheduling.Interval) {
	t.Helper()
	execEvidenceFixture(t, database, `
		INSERT INTO workspace_calendar_items (id, workspace_id, item_kind, periods)
		VALUES ($1, $2, $3, $4::jsonb)
	`, itemID, workspaceID, string(kind), evidenceJSON(t, periods))
}

func seedRunQuoteSnapshot(t *testing.T, database *testutil.IsolatedDB, commandID, commissionID, serviceID any, serviceRev, turnaround int64) scheduling.QuoteCalculationRef {
	t.Helper()
	calcID := uuid.New()
	snapshot := map[string]any{
		"path":                               "authorized_quote",
		"calculationId":                      calcID,
		"quoteRef":                           map[string]any{"kind": "QuoteCalculation", "id": calcID},
		"commissionId":                       commissionID,
		"serviceId":                          serviceID,
		"serviceRevision":                    serviceRev,
		"commitment":                         "quote_not_proposal",
		"catalogMutated":                     false,
		"baseEstimatedTurnaroundWorkingDays": turnaround,
		"additionalWorkingDays":              0,
		"estimatedTurnaroundWorkingDays":     turnaround,
	}
	execEvidenceFixture(t, database, `
		INSERT INTO run_quote_calculations (id, command_id, snapshot)
		VALUES ($1, $2, $3::jsonb)
	`, calcID, commandID, evidenceJSON(t, snapshot))
	return scheduling.QuoteCalculationRef{Kind: scheduling.RefKindQuoteCalculation, ID: calcID}
}

func strPtr(s string) *string { return &s }
func int64Ptr(v int64) *int64 { return &v }

type internalExampleEntry struct {
	Name   string          `json:"name"`
	Schema string          `json:"schema"`
	Valid  bool            `json:"valid"`
	Value  json.RawMessage `json:"value"`
}

func loadCanonicalScheduleExample(t *testing.T, contracts string) scheduling.AuthorizedScheduleResult {
	t.Helper()
	body, err := os.ReadFile(filepath.Join(contracts, "http", "internal", "v2", "examples.json"))
	require.NoError(t, err)
	var entries []internalExampleEntry
	require.NoError(t, json.Unmarshal(body, &entries))
	for _, entry := range entries {
		if entry.Schema == "AuthorizedScheduleCalculationResult" && entry.Valid {
			var res scheduling.AuthorizedScheduleResult
			require.NoError(t, json.Unmarshal(entry.Value, &res))
			return res
		}
	}
	t.Fatal("missing canonical valid AuthorizedScheduleCalculationResult in contracts/http/internal/v2/examples.json")
	return scheduling.AuthorizedScheduleResult{}
}

func TestPrivateRunSchedulePeakVsRangeOverlapAndCanonicalExamples(t *testing.T) {
	t.Parallel()
	database := testutil.NewMigratedDB(t)
	contracts := filepath.Join(database.MigrationsDir, "..", "..", "contracts")
	fixture := loadEvidenceHandoff(t, contracts)
	execEvidenceFixture(t, database, `INSERT INTO analysis_queue_generations (deployment, fixture_generation) VALUES ($1, $2)`,
		fixture.Deployment, fixture.Generation)

	// Align fixture input with a Draft revision (2) and preferred deadline (2027-01-20)
	// matching M07 Integrated Case 1 (peak vs range overlap).
	input := fixture.Command["input"].(map[string]any)
	input["draftRevision"] = 2
	fixture.Reads[0].Response["value"] = "2027-01-20"
	seedEvidenceInvocation(t, database, fixture, "sched-peak-studio", evidencePassage)
	wsID, commID, svcID := input["workspaceId"], input["commissionId"], input["serviceId"]
	updateWorkspaceSchedule(t, database, wsID, "Asia/Jakarta", monToFriWorkingHours(), []any{}, int64Ptr(2))
	execEvidenceFixture(t, database, `INSERT INTO drafts (commission_id, revision, terms) VALUES ($1, 2, '{"currency":"IDR"}')`, commID)
	seedQuoteRetryBudget(t, database, fixture)

	// Chain real calculateRunQuote -> calculateRunSchedule using the same private router (shared #154 scenario).
	quoteBasis := loadQuoteCases(t, contracts).Catalog["roundingServiceRev1"]
	quoteBasis.BaseEstimatedTurnaroundWorkingDays = 10
	seedQuoteBasis(t, database, fixture, quoteBasis)

	// Seed foreign Workspace B with overlapping active Projects, valid Holds, and external work
	// whose identifiers and Client names must never affect Workspace A or leak into responses.
	foreign := foreignEvidenceHandoff(t, contracts)
	seedEvidenceInvocation(t, database, foreign, "sched-foreign-studio", "Private foreign brief.")
	foreignInput := foreign.Command["input"].(map[string]any)
	foreignWS, foreignSvc := foreignInput["workspaceId"], foreignInput["serviceId"]
	foreignComm := uuid.New()
	foreignProj := uuid.New()
	foreignHoldComm := uuid.New()
	foreignHold := uuid.New()
	foreignExt := uuid.New()
	seedOtherCommission(t, database, foreignWS, foreignSvc, foreignComm, "Agreed", "Secret Foreign Client Alpha")
	seedProjectRow(t, database, foreignWS, foreignComm, foreignProj, "In Progress", strPtr("2027-01-04"), strPtr("2027-01-15"), nil, nil)
	seedOtherCommission(t, database, foreignWS, foreignSvc, foreignHoldComm, "Open", "Secret Foreign Client Beta")
	seedHoldRow(t, database, foreignWS, foreignHoldComm, foreignHold, "Active", "2027-01-04", "2027-01-15", "2027-01-20T09:00:00+07:00")
	seedCalendarItemRow(t, database, foreignWS, foreignExt, scheduling.WorkloadKindExternalWork, []scheduling.Interval{
		{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-04", EndDate: "2027-01-15"},
	})

	// Seed 3 sequential active Projects in Workspace A (Jan 4-6, Jan 7-11, Jan 12-15)
	// plus the bound Commission's own Active Hold (must be excluded automatically).
	var otherIDs []string
	seqProjects := [][2]string{
		{"2027-01-04", "2027-01-06"},
		{"2027-01-07", "2027-01-11"},
		{"2027-01-12", "2027-01-15"},
	}
	for i, dates := range seqProjects {
		oc := uuid.New()
		op := uuid.New()
		otherIDs = append(otherIDs, oc.String(), op.String())
		seedOtherCommission(t, database, wsID, svcID, oc, "Agreed", "Other Client "+string(rune('A'+i)))
		seedProjectRow(t, database, wsID, oc, op, "In Progress", strPtr(dates[0]), strPtr(dates[1]), nil, nil)
	}
	ownHoldID := uuid.New()
	seedHoldRow(t, database, wsID, uuid.MustParse(commID.(string)), ownHoldID, "Active", "2027-01-04", "2027-01-15", "2027-01-10T09:00:00+07:00")

	server := startScheduleServerWithClock(t, database.Pool, contracts, fixture.Deployment, scheduleFixedClock)

	// Step 1: Produce a real Quote snapshot for this active run (turnaround = 10 Working Days).
	quote, _ := calculateQuote(t, server, quoteInputs(fixture, []any{}, []map[string]any{
		{"addOnId": quoteBasis.AddOnGroups[0].Options[0].AddOnID, "quantity": 1},
	}))
	require.Equal(t, int64(10), quote.EstimatedTurnaroundWorkingDays)
	quoteRef := &scheduling.QuoteCalculationRef{Kind: scheduling.RefKindQuoteCalculation, ID: quote.CalculationID}

	// Step 2: Case 1A — three sequential Projects + spanning proposal peak at 2 (no overload).
	beforeState := scheduleBusinessState(t, database)
	seqReq := scheduleInputs(fixture, "2027-01-04", strPtr("2027-01-15"), 10, quoteRef)
	seqRes, seqBody := calculateSchedule(t, server, seqReq)
	require.Equal(t, "2027-01-15", seqRes.Dates.ProjectedDeliveryDate)
	require.Equal(t, strPtr("2027-01-15"), seqRes.Dates.EarliestFeasibleDeliveryDate)
	require.True(t, seqRes.Turnaround.StartDateCountedAsDayOne)
	require.Equal(t, int64(2), seqRes.Capacity.PeakCount)
	require.Len(t, seqRes.Capacity.BusiestDates, 12)
	require.False(t, seqRes.Capacity.ExceedsSoftLimit)
	require.Equal(t, scheduling.RiskStateWithinCapacity, seqRes.Capacity.RiskState)
	require.False(t, seqRes.Capacity.ConfirmationRequired)
	require.Equal(t, scheduling.AlternativeOutcomeNotRequired, seqRes.Alternatives.Outcome)
	require.Equal(t, quoteRef, seqRes.QuoteRef)
	require.Equal(t, int64Ptr(2), seqRes.DraftRevision)
	assertScheduleSnapshot(t, database, fixture, seqRes, seqBody)
	assertScheduleContract(t, database, seqRes, seqBody)
	require.JSONEq(t, beforeState, scheduleBusinessState(t, database))

	// Step 3: Case 1B — add one qualifying Active Hold on Jan 7-8 -> peaks at 3 with 3 bounded alternatives.
	holdComm := uuid.New()
	holdID := uuid.New()
	otherIDs = append(otherIDs, holdComm.String(), holdID.String(), foreignComm.String(), foreignProj.String(), foreignHold.String(), foreignExt.String(),
		"Secret Foreign Client Alpha", "Secret Foreign Client Beta", "Other Client A", "Other Client B", "Other Client C", "@private.test")
	seedOtherCommission(t, database, wsID, svcID, holdComm, "Open", "Private Hold Client")
	otherIDs = append(otherIDs, "Private Hold Client")
	seedHoldRow(t, database, wsID, holdComm, holdID, "Active", "2027-01-07", "2027-01-08", "2027-01-07T09:00:00+07:00")

	holdRes, holdBody := calculateSchedule(t, server, seqReq)
	require.Equal(t, "2027-01-15", holdRes.Dates.ProjectedDeliveryDate)
	require.Equal(t, strPtr("2027-01-22"), holdRes.Dates.EarliestFeasibleDeliveryDate)
	require.Equal(t, int64(3), holdRes.Capacity.PeakCount)
	require.Equal(t, []string{"2027-01-07", "2027-01-08"}, holdRes.Capacity.BusiestDates)
	require.True(t, holdRes.Capacity.ExceedsSoftLimit)
	require.Equal(t, scheduling.RiskStateOverCapacity, holdRes.Capacity.RiskState)
	require.True(t, holdRes.Capacity.ConfirmationRequired)
	require.Equal(t, scheduling.AlternativeOutcomeFound, holdRes.Alternatives.Outcome)
	require.Equal(t, "2027-01-04", holdRes.Alternatives.SearchWindowStartDate)
	require.Equal(t, "2027-04-03", holdRes.Alternatives.SearchWindowEndDate)
	require.Len(t, holdRes.Alternatives.Items, 3)
	require.Equal(t, "2027-01-11", holdRes.Alternatives.Items[0].StartDate)
	require.Equal(t, "2027-01-22", holdRes.Alternatives.Items[0].DeliveryDate)
	require.Equal(t, int64(2), holdRes.Alternatives.Items[0].PeakCount)
	require.Equal(t, "2027-01-12", holdRes.Alternatives.Items[1].StartDate)
	require.Equal(t, "2027-01-25", holdRes.Alternatives.Items[1].DeliveryDate)
	require.Equal(t, "2027-01-13", holdRes.Alternatives.Items[2].StartDate)
	require.Equal(t, "2027-01-26", holdRes.Alternatives.Items[2].DeliveryDate)
	assertScheduleSnapshot(t, database, fixture, holdRes, holdBody)
	assertScheduleContract(t, database, holdRes, holdBody)

	// Confirm strict redaction: zero foreign or other-Client details appear in response or persisted snapshot.
	for _, secret := range otherIDs {
		require.NotContains(t, string(holdBody), secret)
	}

	// Mutate Workspace schedule, Projects, and Holds after calculation; persisted immutable snapshots must not change.
	updateWorkspaceSchedule(t, database, wsID, "Asia/Jakarta", monToFriWorkingHours(), []any{}, nil)
	execEvidenceFixture(t, database, `UPDATE holds SET status = 'Released' WHERE id = $1`, holdID)
	execEvidenceFixture(t, database, `UPDATE projects SET status = 'Completed' WHERE workspace_id = $1`, wsID)
	assertScheduleSnapshot(t, database, fixture, seqRes, seqBody)
	assertScheduleSnapshot(t, database, fixture, holdRes, holdBody)

	// Step 4: Compare directly against canonical AuthorizedScheduleCalculationResult in contracts/http/internal/v2/examples.json.
	t.Run("matches canonical internal v2 example field for field", func(t *testing.T) {
		canonical := loadCanonicalScheduleExample(t, contracts)
		db2 := testutil.NewMigratedDB(t)
		f2 := loadEvidenceHandoff(t, contracts)
		execEvidenceFixture(t, db2, `INSERT INTO analysis_queue_generations (deployment, fixture_generation) VALUES ($1, $2)`,
			f2.Deployment, f2.Generation)
		f2.Reads[0].Response["value"] = *canonical.Dates.ClientPreferredDeadline
		seedEvidenceInvocation(t, db2, f2, "canonical-sched-studio", evidencePassage)
		in2 := f2.Command["input"].(map[string]any)
		ws2, comm2, svc2 := in2["workspaceId"], in2["commissionId"], in2["serviceId"]
		updateWorkspaceSchedule(t, db2, ws2, canonical.TimeZone, monToFriWorkingHours(), []scheduling.Interval{
			{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-01-06T12:00:00+07:00", EndsAt: "2027-01-06T13:00:00+07:00"},
		}, canonical.Capacity.SoftLimit)
		qRef2 := seedRunQuoteSnapshot(t, db2, f2.Command["commandId"], comm2, svc2, int64(in2["serviceRevision"].(float64)), canonical.Turnaround.EstimatedTurnaroundWorkingDays)

		pComm := uuid.New()
		seedOtherCommission(t, db2, ws2, svc2, pComm, "Agreed", "Canonical Project Client")
		seedProjectRow(t, db2, ws2, pComm, uuid.New(), "In Progress", strPtr("2027-01-04"), strPtr("2027-01-08"), nil, nil)
		hComm := uuid.New()
		seedOtherCommission(t, db2, ws2, svc2, hComm, "Open", "Canonical Hold Client")
		seedHoldRow(t, db2, ws2, hComm, uuid.New(), "Active", "2027-01-06", "2027-01-06", "2027-01-08T09:00:00+07:00")

		srv2 := startScheduleServerWithClock(t, db2.Pool, contracts, f2.Deployment, canonical.EvaluatedAt)
		got, raw := calculateSchedule(t, srv2, scheduleInputs(f2, *canonical.Dates.ProposedStartDate, canonical.Dates.ProposedDeliveryDate, canonical.Turnaround.EstimatedTurnaroundWorkingDays, &qRef2))
		require.Equal(t, canonical.TimeZone, got.TimeZone)
		require.True(t, canonical.EvaluatedAt.Equal(got.EvaluatedAt))
		require.Equal(t, canonical.SchedulingPolicy, got.SchedulingPolicy)
		require.Equal(t, canonical.Turnaround, got.Turnaround)
		require.Equal(t, canonical.Dates, got.Dates)
		require.Equal(t, canonical.DeadlineAssessment, got.DeadlineAssessment)
		require.Equal(t, canonical.Capacity, got.Capacity)
		require.Equal(t, canonical.Alternatives, got.Alternatives)
		assertScheduleSnapshot(t, db2, f2, got, raw)
		assertScheduleContract(t, db2, got, raw)
	})
}

func TestPrivateRunScheduleWorkloadRulesAndAlternatives(t *testing.T) {
	t.Parallel()
	database := testutil.NewMigratedDB(t)
	contracts := filepath.Join(database.MigrationsDir, "..", "..", "contracts")
	fixture := loadEvidenceHandoff(t, contracts)
	execEvidenceFixture(t, database, `INSERT INTO analysis_queue_generations (deployment, fixture_generation) VALUES ($1, $2)`,
		fixture.Deployment, fixture.Generation)
	fixture.Reads[0].Response["value"] = "2027-01-07"
	seedEvidenceInvocation(t, database, fixture, "sched-rules-studio", evidencePassage)
	input := fixture.Command["input"].(map[string]any)
	wsID, commID, svcID := input["workspaceId"], input["commissionId"], input["serviceId"]

	// Mix legacy v1 timed exception (no kind field), evening exception outside working hours,
	// and v2 all_day unavailable exception on Jan 6.
	exceptions := []map[string]any{
		{"startsAt": "2027-01-05T12:00:00+07:00", "endsAt": "2027-01-05T13:00:00+07:00"},
		{"kind": "timed", "startsAt": "2027-01-04T19:00:00+07:00", "endsAt": "2027-01-04T21:00:00+07:00"},
		{"kind": "all_day", "startDate": "2027-01-06", "endDate": "2027-01-06"},
	}
	updateWorkspaceSchedule(t, database, wsID, "Asia/Jakarta", monToFriWorkingHours(), exceptions, int64Ptr(2))

	// Split Project with 2 intervals on Jan 4 (count once), gap on Jan 5 (0), and 1 interval on Jan 7;
	// Agreement Dates span Jan 4..Jan 7 so removing project_work_schedules proves fallback.
	splitComm := uuid.New()
	splitProj := uuid.New()
	seedOtherCommission(t, database, wsID, svcID, splitComm, "Agreed", "Split Client")
	seedProjectRow(t, database, wsID, splitComm, splitProj, "In Progress", strPtr("2027-01-04"), strPtr("2027-01-07"), []scheduling.Interval{
		{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-01-04T09:00:00+07:00", EndsAt: "2027-01-04T11:00:00+07:00"},
		{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-01-04T14:00:00+07:00", EndsAt: "2027-01-04T16:00:00+07:00"},
		{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-07", EndDate: "2027-01-07"},
	}, nil)

	// Excluded items: Completed Project, undated Project, expired Hold (expiresAt == evaluatedAt),
	// Released Hold, Locked Hold, and overlapping Reminder.
	completedComm := uuid.New()
	seedOtherCommission(t, database, wsID, svcID, completedComm, "Completed", "Completed Client")
	seedProjectRow(t, database, wsID, completedComm, uuid.New(), "Completed", strPtr("2027-01-04"), strPtr("2027-01-08"), nil, nil)

	undatedComm := uuid.New()
	seedOtherCommission(t, database, wsID, svcID, undatedComm, "Agreed", "Undated Client")
	seedProjectRow(t, database, wsID, undatedComm, uuid.New(), "To Do", nil, nil, nil, nil)

	expiredHoldComm := uuid.New()
	seedOtherCommission(t, database, wsID, svcID, expiredHoldComm, "Open", "Expired Hold Client")
	seedHoldRow(t, database, wsID, expiredHoldComm, uuid.New(), "Active", "2027-01-04", "2027-01-08", "2027-01-04T09:00:00+07:00")

	releasedHoldComm := uuid.New()
	seedOtherCommission(t, database, wsID, svcID, releasedHoldComm, "Open", "Released Hold Client")
	seedHoldRow(t, database, wsID, releasedHoldComm, uuid.New(), "Released", "2027-01-04", "2027-01-08", "2027-01-10T09:00:00+07:00")

	lockedHoldComm := uuid.New()
	seedOtherCommission(t, database, wsID, svcID, lockedHoldComm, "Open", "Locked Hold Client")
	seedHoldRow(t, database, wsID, lockedHoldComm, uuid.New(), "Locked", "2027-01-04", "2027-01-08", "2027-01-10T09:00:00+07:00")

	seedCalendarItemRow(t, database, wsID, uuid.New(), scheduling.WorkloadKindReminder, []scheduling.Interval{
		{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-04", EndDate: "2027-01-08"},
	})

	// External work ending at exact local midnight on Jan 5 -> counts on Jan 4 only, not Jan 5.
	seedCalendarItemRow(t, database, wsID, uuid.New(), scheduling.WorkloadKindExternalWork, []scheduling.Interval{
		{Kind: scheduling.IntervalKindTimed, StartsAt: "2027-01-04T15:00:00+07:00", EndsAt: "2027-01-05T00:00:00+07:00"},
	})

	server := startScheduleServerWithClock(t, database.Pool, contracts, fixture.Deployment, scheduleFixedClock)

	// 1. Split private Work Schedule + partial working day + unavailable day + exact midnight end.
	res, raw := calculateSchedule(t, server, scheduleInputs(fixture, "2027-01-04", nil, 3, nil))
	require.Equal(t, "2027-01-07", res.Dates.ProjectedDeliveryDate)
	require.Equal(t, int64(1), res.Turnaround.PartialWorkingDaysCount)
	require.Equal(t, []string{"2027-01-05"}, res.Turnaround.PartialWorkingDates)
	require.Equal(t, []string{"2027-01-06"}, res.Turnaround.SkippedUnavailableDates)
	require.Equal(t, int64(3), res.Capacity.PeakCount) // Jan 4: proposed(1) + splitProj(1) + external(1)
	require.Equal(t, []string{"2027-01-04"}, res.Capacity.BusiestDates)
	require.Equal(t, int64(0), res.Capacity.DailyBreakdown[1].ActiveProjectCount) // Jan 5 gap
	require.Equal(t, int64(0), res.Capacity.DailyBreakdown[1].ExternalWorkCount)  // exact midnight end excluded on Jan 5
	require.Equal(t, int64(1), res.Capacity.DailyBreakdown[1].TotalCount)
	require.Equal(t, scheduling.WorkingDayFull, res.Capacity.DailyBreakdown[0].WorkingDayState)    // evening exception did not make Jan 4 partial
	require.Equal(t, scheduling.WorkingDayPartial, res.Capacity.DailyBreakdown[1].WorkingDayState) // v1 timed exception made Jan 5 partial
	require.Equal(t, scheduling.WorkingDayNone, res.Capacity.DailyBreakdown[2].WorkingDayState)    // all_day exception blocked Jan 6
	assertScheduleContract(t, database, res, raw)

	// 2. Remove private Work Schedule -> falls back to Agreement Dates (Jan 4..Jan 7), raising Jan 5 count to 2.
	execEvidenceFixture(t, database, `DELETE FROM project_work_schedules WHERE project_id = $1`, splitProj)
	fallbackRes, _ := calculateSchedule(t, server, scheduleInputs(fixture, "2027-01-04", nil, 3, nil))
	require.Equal(t, int64(1), fallbackRes.Capacity.DailyBreakdown[1].ActiveProjectCount)
	require.Equal(t, int64(2), fallbackRes.Capacity.DailyBreakdown[1].TotalCount)

	// 3. Proposed start on an unavailable day (Jan 6) skips it and starts counting on Jan 7.
	unavailRes, _ := calculateSchedule(t, server, scheduleInputs(fixture, "2027-01-06", nil, 2, nil))
	require.False(t, unavailRes.Turnaround.StartDateCountedAsDayOne)
	require.Equal(t, "2027-01-07", unavailRes.Turnaround.FirstWorkingDate)
	require.Equal(t, "2027-01-08", unavailRes.Dates.ProjectedDeliveryDate)
	require.Equal(t, []string{"2027-01-06"}, unavailRes.Turnaround.SkippedUnavailableDates)

	// 4. Hold-to-Project transition without double counting: Project converted from Hold counts once.
	execEvidenceFixture(t, database, `DELETE FROM workspace_calendar_items WHERE workspace_id = $1`, wsID)
	execEvidenceFixture(t, database, `DELETE FROM projects WHERE workspace_id = $1`, wsID)
	execEvidenceFixture(t, database, `DELETE FROM holds WHERE workspace_id = $1`, wsID)

	transComm := uuid.New()
	transHold := uuid.New()
	seedOtherCommission(t, database, wsID, svcID, transComm, "Agreed", "Converted Client")
	// Even with an Active Hold row still linked to the same proposal_version_id as the accepted Project,
	// Go counts only the Project with zero double counting.
	seedProjectRow(t, database, wsID, transComm, uuid.New(), "To Do", strPtr("2027-01-04"), strPtr("2027-01-08"), nil, &transHold)
	transRes, _ := calculateSchedule(t, server, scheduleInputs(fixture, "2027-01-04", strPtr("2027-01-08"), 3, nil))
	require.Equal(t, int64(2), transRes.Capacity.PeakCount)
	require.Equal(t, int64(1), transRes.Capacity.DailyBreakdown[0].ActiveProjectCount)
	require.Equal(t, int64(0), transRes.Capacity.DailyBreakdown[0].ValidHoldCount)

	// 5. Disabled warnings (capacity_soft_limit = NULL) exposes visible counts with no confirmation gate.
	seedCalendarItemRow(t, database, wsID, uuid.New(), scheduling.WorkloadKindExternalWork, []scheduling.Interval{
		{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-04", EndDate: "2027-01-08"},
	})
	updateWorkspaceSchedule(t, database, wsID, "Asia/Jakarta", monToFriWorkingHours(), []any{}, nil)
	disabledRes, disabledRaw := calculateSchedule(t, server, scheduleInputs(fixture, "2027-01-04", strPtr("2027-01-08"), 3, nil))
	require.Nil(t, disabledRes.Capacity.SoftLimit)
	require.False(t, disabledRes.Capacity.WarningsEnabled)
	require.False(t, disabledRes.Capacity.ExceedsSoftLimit)
	require.Equal(t, scheduling.RiskStateWarningsDisabled, disabledRes.Capacity.RiskState)
	require.False(t, disabledRes.Capacity.ConfirmationRequired)
	require.Equal(t, int64(3), disabledRes.Capacity.PeakCount)
	require.Equal(t, scheduling.AlternativeOutcomeNotRequired, disabledRes.Alternatives.Outcome)
	assertScheduleContract(t, database, disabledRes, disabledRaw)

	// 6. Bounded 90-day alternative search returning no_feasible_alternative_in_window when saturated.
	updateWorkspaceSchedule(t, database, wsID, "Asia/Jakarta", monToFriWorkingHours(), []any{}, int64Ptr(2))
	execEvidenceFixture(t, database, `DELETE FROM workspace_calendar_items WHERE workspace_id = $1`, wsID)
	seedCalendarItemRow(t, database, wsID, uuid.New(), scheduling.WorkloadKindExternalWork, []scheduling.Interval{
		{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-04", EndDate: "2027-04-10"},
	})
	seedCalendarItemRow(t, database, wsID, uuid.New(), scheduling.WorkloadKindExternalWork, []scheduling.Interval{
		{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-04", EndDate: "2027-04-10"},
	})
	noAltRes, noAltRaw := calculateSchedule(t, server, scheduleInputs(fixture, "2027-01-04", nil, 3, nil))
	require.Equal(t, scheduling.AlternativeOutcomeNoneInWindow, noAltRes.Alternatives.Outcome)
	require.Empty(t, noAltRes.Alternatives.Items)
	require.Nil(t, noAltRes.Dates.EarliestFeasibleDeliveryDate)
	require.Contains(t, noAltRes.DeadlineAssessment.Conflicts, scheduling.ConflictEarliestFeasibleAfterPref)
	assertScheduleContract(t, database, noAltRes, noAltRaw)

	// Confirm default NewInternalRouter (real PostgreSQL clock_timestamp()) also works cleanly.
	defaultSrv := startEvidenceServer(t, database.Pool, contracts, fixture.Deployment)
	liveRes, liveRaw := calculateSchedule(t, defaultSrv, scheduleInputs(fixture, "2027-06-07", nil, 2, nil))
	require.Equal(t, uuid.MustParse(commID.(string)), liveRes.CommissionID)
	assertScheduleSnapshot(t, database, fixture, liveRes, liveRaw)
	assertScheduleContract(t, database, liveRes, liveRaw)
}

func TestPrivateRunScheduleScopedRolesImmutabilityAndUnavailableWorkload(t *testing.T) {
	t.Parallel()
	database := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, database, 17)
	execEvidenceFixture(t, database, `
		DO $$
		BEGIN
			IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'beresin_api') THEN
				CREATE ROLE beresin_api;
			END IF;
		EXCEPTION WHEN duplicate_object OR unique_violation THEN
			NULL;
		END;
		$$;
		GRANT USAGE ON SCHEMA public TO beresin_api;
		GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO beresin_api;
		GRANT EXECUTE ON FUNCTION public.lock_analysis_queue_generation(TEXT, BIGINT) TO beresin_api;
	`)
	testutil.MigrateUpTo(t, database, 18)

	cfg, err := pgxpool.ParseConfig(database.DatabaseURL)
	require.NoError(t, err)
	cfg.ConnConfig.RuntimeParams["role"] = "beresin_api"
	api, err := pgxpool.NewWithConfig(t.Context(), cfg)
	require.NoError(t, err)
	t.Cleanup(api.Close)

	contracts := filepath.Join(database.MigrationsDir, "..", "..", "contracts")
	fixture := loadEvidenceHandoff(t, contracts)
	execEvidenceFixture(t, database, `INSERT INTO analysis_queue_generations VALUES ($1, $2)`, fixture.Deployment, fixture.Generation)
	seedEvidenceInvocation(t, database, fixture, "sched-role-studio", evidencePassage)
	input := fixture.Command["input"].(map[string]any)
	wsID, svcID := input["workspaceId"], input["serviceId"]
	updateWorkspaceSchedule(t, database, wsID, "Asia/Jakarta", monToFriWorkingHours(), []any{}, int64Ptr(2))
	seedQuoteRetryBudget(t, database, fixture)

	pComm := uuid.New()
	pID := uuid.New()
	seedOtherCommission(t, database, wsID, svcID, pComm, "Agreed", "Role Client")
	seedProjectRow(t, database, wsID, pComm, pID, "In Progress", strPtr("2027-01-04"), strPtr("2027-01-08"), []scheduling.Interval{
		{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-04", EndDate: "2027-01-05"},
	}, nil)
	calID := uuid.New()
	seedCalendarItemRow(t, database, wsID, calID, scheduling.WorkloadKindExternalWork, []scheduling.Interval{
		{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-04", EndDate: "2027-01-04"},
	})

	server := startScheduleServerWithClock(t, api, contracts, fixture.Deployment, scheduleFixedClock)
	req := scheduleInputs(fixture, "2027-01-04", strPtr("2027-01-06"), 3, nil)
	first, saved := calculateSchedule(t, server, req)
	require.Equal(t, int64(3), first.Capacity.PeakCount)
	assertScheduleSnapshot(t, database, fixture, first, saved)

	// Immutability & role boundaries.
	_, err = api.Exec(t.Context(), "UPDATE run_schedule_calculations SET snapshot = '{}' WHERE id = $1", first.ScheduleRef.ID)
	expectQuotePGError(t, err, "42501")
	_, err = api.Exec(t.Context(), "DELETE FROM run_schedule_calculations WHERE id = $1", first.ScheduleRef.ID)
	expectQuotePGError(t, err, "42501")
	_, err = database.Pool.Exec(t.Context(), "UPDATE run_schedule_calculations SET snapshot = snapshot WHERE id = $1", first.ScheduleRef.ID)
	expectQuotePGError(t, err, "23514")

	agent := testutil.OpenAgentPool(t, database.DatabaseURL)
	for _, tbl := range []string{"public.run_schedule_calculations", "public.project_work_schedules", "public.workspace_calendar_items"} {
		_, err = agent.Exec(t.Context(), "SELECT count(*) FROM "+tbl)
		expectQuotePGError(t, err, "42501")
	}

	// Migration rollback refused while schedule evidence remains.
	expectQuotePGError(t, db.MigrateDown(t.Context(), database.DatabaseURL, database.MigrationsDir), "23514")
	assertScheduleSnapshot(t, database, fixture, first, saved)

	// Unavailable workload source MUST return 503 service_unavailable — never silently empty workload.
	reqBody := evidenceJSON(t, req)
	for _, tbl := range []string{"public.workspace_calendar_items", "public.project_work_schedules", "public.holds", "public.projects"} {
		t.Run("unavailable "+tbl, func(t *testing.T) {
			execEvidenceFixture(t, database, "REVOKE SELECT ON "+tbl+" FROM beresin_api")
			defer execEvidenceFixture(t, database, "GRANT SELECT ON "+tbl+" TO beresin_api")
			checkRunScheduleProblem(t, database, server, workerBearer, reqBody, http.StatusServiceUnavailable, "service_unavailable", "ServiceUnavailableProblem")
			requireScheduleCount(t, database, 1)
		})
	}

	// Corrupt persisted workload interval MUST return 503 — never silently empty workload.
	execEvidenceFixture(t, database, `UPDATE workspace_calendar_items SET periods = '[{"kind":"timed","startsAt":"2027-01-05T10:00:00+07:00","endsAt":"2027-01-05T09:00:00+07:00"}]'::jsonb WHERE id = $1`, calID)
	checkRunScheduleProblem(t, database, server, workerBearer, reqBody, http.StatusServiceUnavailable, "service_unavailable", "ServiceUnavailableProblem")
	requireScheduleCount(t, database, 1)
	execEvidenceFixture(t, database, `UPDATE workspace_calendar_items SET periods = '[{"kind":"all_day","startDate":"2027-01-04","endDate":"2027-01-04"}]'::jsonb WHERE id = $1`, calID)

	// Older role reconciler granting DELETE still cannot directly delete snapshots due to trigger.
	execEvidenceFixture(t, database, `GRANT DELETE ON public.run_schedule_calculations TO beresin_api`)
	_, err = api.Exec(t.Context(), `DELETE FROM public.run_schedule_calculations WHERE id = $1`, first.ScheduleRef.ID)
	expectQuotePGError(t, err, "23514")
	assertScheduleSnapshot(t, database, fixture, first, saved)
	requireScheduleCount(t, database, 1)

	// Fixture reset cascade through agent_commands removes snapshots cleanly.
	deleted, err := api.Exec(t.Context(), `DELETE FROM public.agent_commands WHERE id = $1`, fixture.Command["commandId"])
	require.NoError(t, err)
	require.EqualValues(t, 1, deleted.RowsAffected())
	requireScheduleCount(t, database, 0)
}

func TestPrivateRunScheduleDenialsAndPublicRouterIsolation(t *testing.T) {
	t.Parallel()
	database := testutil.NewMigratedDB(t)
	contracts := filepath.Join(database.MigrationsDir, "..", "..", "contracts")
	fixture := loadEvidenceHandoff(t, contracts)
	execEvidenceFixture(t, database, `INSERT INTO analysis_queue_generations (deployment, fixture_generation) VALUES ($1, $2)`,
		fixture.Deployment, fixture.Generation)
	seedEvidenceInvocation(t, database, fixture, "sched-deny-studio", evidencePassage)
	input := fixture.Command["input"].(map[string]any)
	wsID, commID, svcID, runID := input["workspaceId"], input["commissionId"], input["serviceId"], input["runId"]
	updateWorkspaceSchedule(t, database, wsID, "Asia/Jakarta", monToFriWorkingHours(), []any{}, int64Ptr(2))
	seedQuoteRetryBudget(t, database, fixture)

	// Seed a valid Quote snapshot for the bound Commission (turnaround 5), a Quote snapshot
	// for another Commission in the SAME Workspace, and a Quote snapshot in a FOREIGN Workspace.
	boundQuoteRef := seedRunQuoteSnapshot(t, database, fixture.Command["commandId"], commID, svcID, int64(input["serviceRevision"].(float64)), 5)

	foreign := foreignEvidenceHandoff(t, contracts)
	seedEvidenceInvocation(t, database, foreign, "sched-deny-foreign", "Foreign brief.")
	foreignInput := foreign.Command["input"].(map[string]any)
	foreignQuoteRef := seedRunQuoteSnapshot(t, database, foreign.Command["commandId"], foreignInput["commissionId"], foreignInput["serviceId"], int64(foreignInput["serviceRevision"].(float64)), 5)

	// Second Commission in the SAME Workspace with its own v2 command + Quote snapshot.
	siblingFixture := foreignEvidenceHandoff(t, contracts)
	siblingInput := siblingFixture.Command["input"].(map[string]any)
	siblingInput["workspaceId"] = wsID
	siblingInput["serviceId"] = svcID
	siblingComm := uuid.MustParse(siblingInput["commissionId"].(string))
	siblingRun := uuid.MustParse(siblingInput["runId"].(string))
	siblingBrief := uuid.MustParse(siblingFixture.Reads[0].Request["source"].(map[string]any)["id"].(string))
	execEvidenceFixture(t, database, `INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot) VALUES ($1, $2, $3, 'Illustration')`, siblingComm, wsID, svcID)
	execEvidenceFixture(t, database, `INSERT INTO briefs (id, commission_id, version, client_name, client_email, description) VALUES ($1, $2, 1, 'Sibling', 'sibling@example.test', 'Sibling brief.')`, siblingBrief, siblingComm)
	execEvidenceFixture(t, database, `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status) VALUES ($1, $2, $3, 1, 'Running')`, siblingRun, siblingComm, wsID)
	execEvidenceFixture(t, database, `INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id, payload, persisted_mode, deployment, fixture_generation)
		VALUES ($1, 'AnalyzeCommission', 2, $2, $3, $4, $5, 'CommissionAgent', $6, $7)`,
		siblingFixture.Command["commandId"], siblingRun, siblingComm, wsID, siblingFixture.Command, fixture.Deployment, fixture.Generation)
	siblingQuoteRef := seedRunQuoteSnapshot(t, database, siblingFixture.Command["commandId"], siblingComm, svcID, int64(siblingInput["serviceRevision"].(float64)), 5)

	server := startScheduleServerWithClock(t, database.Pool, contracts, fixture.Deployment, scheduleFixedClock)
	valid := scheduleInputs(fixture, "2027-01-04", strPtr("2027-01-08"), 5, &boundQuoteRef)
	invalidJSON := []byte(`{"schemaVersion":2,`)

	// 401 checks run before JSON parsing, send WWW-Authenticate: Bearer, and match WorkerUnauthorizedProblem.
	for _, header := range []string{"", "Basic synthetic-worker-fixture", "Bearer another-environment", "Bearer two values"} {
		req := runScheduleRequest(t, server, header, invalidJSON)
		if header == "" {
			req.AddCookie(&http.Cookie{Name: "account_session", Value: "synthetic-worker-fixture"})
		}
		body := evidenceResponse(t, server.Client(), req, http.StatusUnauthorized)
		expectEvidenceProblem(t, body, http.StatusUnauthorized, "worker_authentication_required")
		contractsFS := os.DirFS(filepath.Join(database.MigrationsDir, "..", "..", "contracts"))
		unauthSchema, err := httpapi.CompileWorkerContract(contractsFS, "http/internal/v2/openapi.yaml#/components/schemas/WorkerUnauthorizedProblem")
		require.NoError(t, err)
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(body))
		require.NoError(t, err)
		require.NoError(t, unauthSchema.Validate(doc))
	}
	dupAuth := runScheduleRequest(t, server, workerBearer, evidenceJSON(t, valid))
	dupAuth.Header.Add("Authorization", "Bearer other")
	checkEvidenceProblem(t, server, dupAuth, http.StatusUnauthorized, "worker_authentication_required")

	checkRunScheduleProblem(t, database, server, workerBearer, invalidJSON, http.StatusBadRequest, "invalid_request", "InvalidRequestProblem")
	dupKey := append([]byte(`{"mode":"SchedulingAssistant",`), evidenceJSON(t, valid)[1:]...)
	checkRunScheduleProblem(t, database, server, workerBearer, dupKey, http.StatusBadRequest, "invalid_request", "InvalidRequestProblem")

	wireAndAuthCases := []struct {
		name   string
		change func(map[string]any)
		status int
		code   string
		schema string
	}{
		// 400 invalid_request: model-supplied settings, workload, replacement IDs, send authority, wrong mode/origin.
		{"wrong mode SchedulingAssistant", func(r map[string]any) { r["mode"] = "SchedulingAssistant" }, 400, "invalid_request", "InvalidRequestProblem"},
		{"wrong mode ServiceSetupAssistant", func(r map[string]any) { r["mode"] = "ServiceSetupAssistant" }, 400, "invalid_request", "InvalidRequestProblem"},
		{"agreed_start forbidden on worker", func(r map[string]any) { r["projectionOrigin"] = "agreed_start" }, 400, "invalid_request", "InvalidRequestProblem"},
		{"model-supplied workingHours", func(r map[string]any) { r["workingHours"] = monToFriWorkingHours() }, 400, "invalid_request", "InvalidRequestProblem"},
		{"model-supplied calendarExceptions", func(r map[string]any) { r["calendarExceptions"] = []any{} }, 400, "invalid_request", "InvalidRequestProblem"},
		{"model-supplied capacitySoftLimit", func(r map[string]any) { r["capacitySoftLimit"] = 10 }, 400, "invalid_request", "InvalidRequestProblem"},
		{"model-supplied softLimit", func(r map[string]any) { r["softLimit"] = 10 }, 400, "invalid_request", "InvalidRequestProblem"},
		{"model-supplied timeZone", func(r map[string]any) { r["timeZone"] = "UTC" }, 400, "invalid_request", "InvalidRequestProblem"},
		{"model-supplied workloadItems", func(r map[string]any) { r["workloadItems"] = []any{} }, 400, "invalid_request", "InvalidRequestProblem"},
		{"model-supplied replacingItemId", func(r map[string]any) { r["replacingItemId"] = uuid.NewString() }, 400, "invalid_request", "InvalidRequestProblem"},
		{"model-supplied send confirmation", func(r map[string]any) { r["confirmation"] = map[string]any{"confirmedOverCapacity": true} }, 400, "invalid_request", "InvalidRequestProblem"},
		{"top-level draftRevision forbidden", func(r map[string]any) { r["draftRevision"] = 1 }, 400, "invalid_request", "InvalidRequestProblem"},
		{"turnaround zero", func(r map[string]any) { r["estimatedTurnaroundWorkingDays"] = 0 }, 400, "invalid_request", "InvalidRequestProblem"},
		{"turnaround above safe int", func(r map[string]any) { r["estimatedTurnaroundWorkingDays"] = int64(9007199254740992) }, 400, "invalid_request", "InvalidRequestProblem"},
		{"invalid calendar date", func(r map[string]any) { r["proposedStartDate"] = "2027-02-30" }, 400, "invalid_request", "InvalidRequestProblem"},

		// 403 schedule_access_denied: mismatched command, foreign scope, reordered RunInput, unauthorized quoteRef.
		{"wrong commandId", func(r map[string]any) { r["commandId"] = uuid.NewString() }, 403, "schedule_access_denied", "ScheduleAccessDeniedProblem"},
		{"foreign workspaceId", func(r map[string]any) { r["input"].(map[string]any)["workspaceId"] = foreignInput["workspaceId"] }, 403, "schedule_access_denied", "ScheduleAccessDeniedProblem"},
		{"foreign commissionId", func(r map[string]any) { r["input"].(map[string]any)["commissionId"] = foreignInput["commissionId"] }, 403, "schedule_access_denied", "ScheduleAccessDeniedProblem"},
		{"foreign runId", func(r map[string]any) { r["input"].(map[string]any)["runId"] = foreignInput["runId"] }, 403, "schedule_access_denied", "ScheduleAccessDeniedProblem"},
		{"wrong serviceRevision", func(r map[string]any) { r["input"].(map[string]any)["serviceRevision"] = 3 }, 403, "schedule_access_denied", "ScheduleAccessDeniedProblem"},
		{"reordered selectedSources", func(r map[string]any) {
			slices.Reverse(r["input"].(map[string]any)["selectedSources"].([]any))
		}, 403, "schedule_access_denied", "ScheduleAccessDeniedProblem"},
		{"reordered instructionRefs", func(r map[string]any) {
			slices.Reverse(r["input"].(map[string]any)["instructionRefs"].([]any))
		}, 403, "schedule_access_denied", "ScheduleAccessDeniedProblem"},
		{"foreign workspace quoteRef", func(r map[string]any) { r["quoteRef"] = foreignQuoteRef }, 403, "schedule_access_denied", "ScheduleAccessDeniedProblem"},
		{"sibling commission quoteRef", func(r map[string]any) { r["quoteRef"] = siblingQuoteRef }, 403, "schedule_access_denied", "ScheduleAccessDeniedProblem"},
		{"unknown quoteRef", func(r map[string]any) {
			r["quoteRef"] = scheduling.QuoteCalculationRef{Kind: scheduling.RefKindQuoteCalculation, ID: uuid.New()}
		}, 403, "schedule_access_denied", "ScheduleAccessDeniedProblem"},

		// 422 request-level domain rejections.
		{"delivery before start", func(r map[string]any) {
			r["proposedStartDate"] = "2027-01-10"
			r["proposedDeliveryDate"] = "2027-01-08"
		}, 422, "invalid_date_range", "ScheduleCalculationUnprocessableProblem"},
		{"quote turnaround mismatch", func(r map[string]any) {
			r["estimatedTurnaroundWorkingDays"] = 4
		}, 422, "quote_calculation_mismatch", "ScheduleCalculationUnprocessableProblem"},
	}

	before := scheduleBusinessState(t, database)
	for _, tc := range wireAndAuthCases {
		t.Run(tc.name, func(t *testing.T) {
			mutated := cloneEvidenceRequest(t, valid)
			tc.change(mutated)
			checkRunScheduleProblem(t, database, server, workerBearer, evidenceJSON(t, mutated), tc.status, tc.code, tc.schema)
		})
	}
	requireScheduleCount(t, database, 0)
	require.JSONEq(t, before, scheduleBusinessState(t, database))

	// 422 Workspace basis rejections (never leak internal Workspace paths).
	validBody := evidenceJSON(t, valid)
	basisRejections := []struct {
		name string
		sql  string
		args []any
		code string
	}{
		{"invalid IANA time zone", `UPDATE workspaces SET time_zone = 'Mars/Olympus' WHERE id = $1`, []any{wsID}, "invalid_time_zone"},
		{"Local time zone rejected", `UPDATE workspaces SET time_zone = 'Local' WHERE id = $1`, []any{wsID}, "invalid_time_zone"},
		{"inverted working hours", `UPDATE workspaces SET working_hours = '[{"dayOfWeek":"monday","startTime":"17:00","endTime":"09:00"}]'::jsonb WHERE id = $1`, []any{wsID}, "invalid_working_hours"},
		{"overlapping working hours", `UPDATE workspaces SET working_hours = '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"13:00"},{"dayOfWeek":"monday","startTime":"12:00","endTime":"17:00"}]'::jsonb WHERE id = $1`, []any{wsID}, "invalid_working_hours"},
		{"inverted timed exception", `UPDATE workspaces SET calendar_exceptions = '[{"kind":"timed","startsAt":"2027-01-06T09:00:00+07:00","endsAt":"2027-01-06T09:00:00+07:00"}]'::jsonb WHERE id = $1`, []any{wsID}, "invalid_calendar_exception"},
		{"explicit empty kind exception", `UPDATE workspaces SET calendar_exceptions = '[{"kind":"","startsAt":"2027-01-06T09:00:00+07:00","endsAt":"2027-01-06T10:00:00+07:00"}]'::jsonb WHERE id = $1`, []any{wsID}, "invalid_calendar_exception"},
		{"inverted all-day exception", `UPDATE workspaces SET calendar_exceptions = '[{"kind":"all_day","startDate":"2027-01-08","endDate":"2027-01-06"}]'::jsonb WHERE id = $1`, []any{wsID}, "invalid_calendar_exception"},
		{"turnaround projection exceeded", `UPDATE workspaces SET calendar_exceptions = '[{"kind":"all_day","startDate":"2027-01-01","endDate":"2037-12-31"}]'::jsonb WHERE id = $1`, []any{wsID}, "turnaround_projection_exceeded"},
	}
	for _, tc := range basisRejections {
		t.Run(tc.name, func(t *testing.T) {
			execEvidenceFixture(t, database, tc.sql, tc.args...)
			defer updateWorkspaceSchedule(t, database, wsID, "Asia/Jakarta", monToFriWorkingHours(), []any{}, int64Ptr(2))
			checkRunScheduleProblem(t, database, server, workerBearer, validBody, http.StatusUnprocessableEntity, tc.code, "ScheduleCalculationUnprocessableProblem")
			requireScheduleCount(t, database, 0)
		})
	}

	// 409 stale_run_input checks + Step 3 (403) before Step 4 (409) before Step 5 (422) ordering.
	t.Run("pending clarification supersedes no-replies input", func(t *testing.T) {
		clarID := uuid.New()
		execEvidenceFixture(t, database, `INSERT INTO clarifications (id, commission_id, run_id, status, questions)
			VALUES ($1, $2, $3, 'Pending', jsonb_build_array(jsonb_build_object('questionId', $4::uuid, 'topic', 'Other', 'question', 'Details?')))`,
			clarID, commID, runID, uuid.New())
		defer execEvidenceFixture(t, database, `DELETE FROM clarifications WHERE id = $1`, clarID)
		checkRunScheduleProblem(t, database, server, workerBearer, validBody, http.StatusConflict, "stale_run_input", "StaleRunInputProblem")
	})

	execEvidenceFixture(t, database, `UPDATE agent_runs SET status = 'Completed' WHERE id = $1`, runID)
	checkRunScheduleProblem(t, database, server, workerBearer, validBody, http.StatusConflict, "stale_run_input", "StaleRunInputProblem")

	// Ordering: Step 3 (foreign quoteRef -> 403) precedes Step 4 (stale run -> 409).
	staleForeignQuote := cloneEvidenceRequest(t, valid)
	staleForeignQuote["quoteRef"] = foreignQuoteRef
	checkRunScheduleProblem(t, database, server, workerBearer, evidenceJSON(t, staleForeignQuote), http.StatusForbidden, "schedule_access_denied", "ScheduleAccessDeniedProblem")

	// Ordering: Step 4 (stale run -> 409) precedes Step 5 (quote turnaround mismatch -> 422).
	staleMismatch := cloneEvidenceRequest(t, valid)
	staleMismatch["estimatedTurnaroundWorkingDays"] = 4
	checkRunScheduleProblem(t, database, server, workerBearer, evidenceJSON(t, staleMismatch), http.StatusConflict, "stale_run_input", "StaleRunInputProblem")

	execEvidenceFixture(t, database, `UPDATE agent_runs SET status = 'Running', invalidated = true WHERE id = $1`, runID)
	checkRunScheduleProblem(t, database, server, workerBearer, validBody, http.StatusConflict, "stale_run_input", "StaleRunInputProblem")
	execEvidenceFixture(t, database, `UPDATE agent_runs SET invalidated = false WHERE id = $1`, runID)

	// Reordered replies on a multi-reply invocation -> 403 schedule_access_denied.
	foreignReq := scheduleInputs(foreign, "2027-01-04", strPtr("2027-01-08"), 5, nil)
	updateWorkspaceSchedule(t, database, foreignInput["workspaceId"], "Asia/Jakarta", monToFriWorkingHours(), []any{}, int64Ptr(2))
	reorderedReplies := cloneEvidenceRequest(t, foreignReq)
	replies := reorderedReplies["input"].(map[string]any)["replies"].([]any)
	replies[0], replies[1] = replies[1], replies[0]
	checkRunScheduleProblem(t, database, server, workerBearer, evidenceJSON(t, reorderedReplies), http.StatusForbidden, "schedule_access_denied", "ScheduleAccessDeniedProblem")

	// Closed Commission -> 409 stale_run_input.
	execEvidenceFixture(t, database, `UPDATE commissions SET status = 'Closed', closed_at = now() WHERE id = $1`, commID)
	checkRunScheduleProblem(t, database, server, workerBearer, validBody, http.StatusConflict, "stale_run_input", "StaleRunInputProblem")
	execEvidenceFixture(t, database, `UPDATE commissions SET status = 'Open', closed_at = NULL WHERE id = $1`, commID)

	// Wrong deployment -> 409 stale_run_input.
	otherDeployServer := startScheduleServerWithClock(t, database.Pool, contracts, "other-deployment", scheduleFixedClock)
	checkRunScheduleProblem(t, database, otherDeployServer, workerBearer, validBody, http.StatusConflict, "stale_run_input", "StaleRunInputProblem")

	// Bumped Brief version -> 409 stale_run_input.
	execEvidenceFixture(t, database, `UPDATE briefs SET version = version + 1 WHERE commission_id = $1`, commID)
	checkRunScheduleProblem(t, database, server, workerBearer, validBody, http.StatusConflict, "stale_run_input", "StaleRunInputProblem")

	// Bound Draft revision drift -> 409 stale_run_input.
	draftFixture := foreignEvidenceHandoff(t, contracts)
	draftInput := draftFixture.Command["input"].(map[string]any)
	draftInput["replies"] = []any{}
	draftInput["autonomousRoundAvailable"] = false
	draftInput["draftRevision"] = 2
	seedEvidenceInvocation(t, database, draftFixture, "sched-draft-stale", "Draft bound brief.")
	updateWorkspaceSchedule(t, database, draftInput["workspaceId"], "Asia/Jakarta", monToFriWorkingHours(), []any{}, int64Ptr(2))
	execEvidenceFixture(t, database, `INSERT INTO drafts (commission_id, revision, terms) VALUES ($1, 3, '{"currency":"IDR"}')`, draftInput["commissionId"])
	draftReq := scheduleInputs(draftFixture, "2027-01-04", nil, 3, nil)
	checkRunScheduleProblem(t, database, server, workerBearer, evidenceJSON(t, draftReq), http.StatusConflict, "stale_run_input", "StaleRunInputProblem")

	// Active Service basis rebase -> 409 stale_run_input.
	execEvidenceFixture(t, database, `UPDATE drafts SET revision = 2 WHERE commission_id = $1`, draftInput["commissionId"])
	draftBasis := seedQuoteBasis(t, database, draftFixture, loadQuoteCases(t, contracts).Catalog["roundingServiceRev1"])
	newerBasis := draftBasis
	newerBasis.ServiceRevision++
	execEvidenceFixture(t, database, `UPDATE services SET base_price = base_price + 1 WHERE id = $1`, draftBasis.ServiceID)
	insertQuoteRevision(t, database, draftInput["workspaceId"], newerBasis)
	execEvidenceFixture(t, database, `UPDATE commission_service_bases SET active_service_revision = $2 WHERE commission_id = $1`,
		draftInput["commissionId"], newerBasis.ServiceRevision)
	checkRunScheduleProblem(t, database, server, workerBearer, evidenceJSON(t, draftReq), http.StatusConflict, "stale_run_input", "StaleRunInputProblem")

	// Legacy v1 command reusing the same lookup IDs cannot authorize the v2 endpoint.
	execEvidenceFixture(t, database, `DELETE FROM agent_workflow.inference_retry_budgets WHERE run_id = $1`, runID)
	commandID := fixture.Command["commandId"]
	execEvidenceFixture(t, database, `DELETE FROM agent_commands WHERE id = $1`, commandID)
	execEvidenceFixture(t, database, `INSERT INTO agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
		VALUES ($1, 'AnalyzeCommission', $2, $3, $4, '{"schemaVersion":1}')`, commandID, runID, commID, wsID)
	checkRunScheduleProblem(t, database, server, workerBearer, validBody, http.StatusForbidden, "schedule_access_denied", "ScheduleAccessDeniedProblem")
	requireScheduleCount(t, database, 0)

	// Prove NO public route is mounted.
	public := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{DB: database.Pool}))
	t.Cleanup(public.Close)
	for _, path := range []string{
		runSchedulePath,
		"/api/v2/analysis-runs/schedule-calculations",
		"/api/v1" + runSchedulePath,
	} {
		req := runScheduleRequest(t, public, workerBearer, validBody)
		req.URL.Path = path
		resp, err := public.Client().Do(req)
		require.NoError(t, err)
		require.NoError(t, resp.Body.Close())
		require.Equal(t, http.StatusNotFound, resp.StatusCode)
	}
}

func TestPrivateRunScheduleSerializesWithReset(t *testing.T) {
	t.Parallel()
	database := testutil.NewMigratedDB(t)
	contracts := filepath.Join(database.MigrationsDir, "..", "..", "contracts")
	fixture := loadEvidenceHandoff(t, contracts)
	execEvidenceFixture(t, database, `INSERT INTO analysis_queue_generations (deployment, fixture_generation) VALUES ($1, $2)`,
		fixture.Deployment, fixture.Generation)
	seedEvidenceInvocation(t, database, fixture, "sched-race-studio", evidencePassage)
	input := fixture.Command["input"].(map[string]any)
	updateWorkspaceSchedule(t, database, input["workspaceId"], "Asia/Jakarta", monToFriWorkingHours(), []any{}, int64Ptr(2))
	seedQuoteRetryBudget(t, database, fixture)

	server := startScheduleServerWithClock(t, database.Pool, contracts, fixture.Deployment, scheduleFixedClock)
	body := evidenceJSON(t, scheduleInputs(fixture, "2027-01-04", strPtr("2027-01-06"), 3, nil))
	ctx := t.Context()

	// 1. Schedule calculation acquires FOR KEY SHARE on analysis_queue_generations and holds it
	// through snapshot insert; a concurrent reset FOR UPDATE must wait until commit.
	snapshotTx, err := database.Pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = snapshotTx.Rollback(ctx) }()
	_, err = snapshotTx.Exec(ctx, "LOCK TABLE public.run_schedule_calculations IN ACCESS EXCLUSIVE MODE")
	require.NoError(t, err)

	schedFirst := startWorkerRequest(t, server, runScheduleRequest(t, server, workerBearer, body))
	schedPID := waitForEvidenceLock(t, database, snapshotTx.Conn().PgConn().PID())

	const lockGeneration = "SELECT 1 FROM analysis_queue_generations WHERE deployment = $1 FOR UPDATE"
	resetAttempt, err := database.Pool.Begin(ctx)
	require.NoError(t, err)
	resetDone := make(chan struct{})
	var resetLockErr error
	resetCtx, cancel := context.WithCancel(ctx)
	defer func() {
		cancel()
		<-resetDone
		_ = resetAttempt.Rollback(ctx)
	}()
	go func() {
		_, resetLockErr = resetAttempt.Exec(resetCtx, lockGeneration, fixture.Deployment)
		close(resetDone)
	}()
	waitForEvidenceLock(t, database, schedPID)

	require.NoError(t, snapshotTx.Commit(ctx))
	allowed := <-schedFirst
	require.NoError(t, allowed.err)
	require.Equal(t, http.StatusOK, allowed.status)
	require.Equal(t, "no-store", allowed.header.Get("Cache-Control"))
	<-resetDone
	require.NoError(t, resetLockErr)
	requireScheduleCount(t, database, 1)
	require.NoError(t, resetAttempt.Rollback(ctx))

	// 2. Reset wins the exclusive generation lock and retires the generation; the waiting
	// schedule calculation must recheck after reset commits and return 409 stale_run_input.
	before := scheduleBusinessState(t, database)
	reset, err := database.Pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = reset.Rollback(ctx) }()
	_, err = reset.Exec(ctx, lockGeneration, fixture.Deployment)
	require.NoError(t, err)
	_, err = reset.Exec(ctx, "UPDATE analysis_queue_generations SET fixture_generation = $2 WHERE deployment = $1",
		fixture.Deployment, fixture.Generation+1)
	require.NoError(t, err)

	resetFirst := startWorkerRequest(t, server, runScheduleRequest(t, server, workerBearer, body))
	waitForEvidenceLock(t, database, reset.Conn().PgConn().PID())
	require.NoError(t, reset.Commit(ctx))

	denied := <-resetFirst
	require.NoError(t, denied.err)
	require.Equal(t, http.StatusConflict, denied.status)
	require.Equal(t, "no-store", denied.header.Get("Cache-Control"))
	expectEvidenceProblem(t, denied.body, denied.status, "stale_run_input")
	requireScheduleCount(t, database, 1)
	require.JSONEq(t, before, scheduleBusinessState(t, database))
}

func TestPrivateRunScheduleConcurrentProposalAcceptanceKeepsCapacityAtomic(t *testing.T) {
	t.Parallel()
	database := testutil.NewMigratedDB(t)
	contracts := filepath.Join(database.MigrationsDir, "..", "..", "contracts")
	fixture := loadEvidenceHandoff(t, contracts)
	execEvidenceFixture(t, database, `INSERT INTO analysis_queue_generations (deployment, fixture_generation) VALUES ($1, $2)`,
		fixture.Deployment, fixture.Generation)
	seedEvidenceInvocation(t, database, fixture, "sched-accept-race", evidencePassage)
	input := fixture.Command["input"].(map[string]any)
	wsID, svcID := input["workspaceId"], input["serviceId"]
	updateWorkspaceSchedule(t, database, wsID, "Asia/Jakarta", monToFriWorkingHours(), []any{}, int64Ptr(2))

	// Seed a sibling Commission with a Valid dated Proposal Version and Active Hold on Jan 4..8,
	// with expiry strictly in the future of both fixed clock and real PostgreSQL clock_timestamp().
	siblingComm := uuid.New()
	siblingProp := uuid.New()
	siblingHold := uuid.New()
	expiresAt := time.Now().UTC().Add(48 * time.Hour).Truncate(time.Microsecond)
	if expiresAt.Before(scheduleFixedClock.Add(48 * time.Hour)) {
		expiresAt = scheduleFixedClock.Add(48 * time.Hour)
	}
	seedOtherCommission(t, database, wsID, svcID, siblingComm, "Open", "Sibling Accept Client")
	terms := `{"amount":350000,"currency":"IDR","scope":"Poster","usageRights":"Personal","includedRevisions":2,"deliverables":["PNG"],"milestoneLabels":["Draft"],"terms":"Standard","startDate":"2027-01-04","deliveryDate":"2027-01-08"}`
	execEvidenceFixture(t, database, `
		INSERT INTO proposal_versions (id, commission_id, version, status, terms, sent_at, expires_at)
		VALUES ($1, $2, 1, 'Valid', $3::jsonb, clock_timestamp() - interval '1 hour', $4)
	`, siblingProp, siblingComm, terms, expiresAt)
	execEvidenceFixture(t, database, `
		INSERT INTO holds (id, commission_id, workspace_id, proposal_version_id, status, start_date, delivery_date, expires_at)
		VALUES ($1, $2, $3, $4, 'Active', '2027-01-04', '2027-01-08', $5)
	`, siblingHold, siblingComm, wsID, siblingProp, expiresAt)
	const guestSessionHash = "synthetic-guest-session-hash"
	execEvidenceFixture(t, database, `
		INSERT INTO guest_sessions (id, commission_id, token_hash, expires_at)
		VALUES ($1, $2, $3, clock_timestamp() + interval '1 hour')
	`, uuid.New(), siblingComm, guestSessionHash)

	server := startScheduleServerWithClock(t, database.Pool, contracts, fixture.Deployment, scheduleFixedClock)
	store := commission.NewStore(database.Pool, nil)
	reqBody := evidenceJSON(t, scheduleInputs(fixture, "2027-01-04", strPtr("2027-01-08"), 5, nil))

	// Run AcceptProposal concurrently with repeated private schedule calculations.
	// Because loadScopedWorkspaceWorkload reads Projects and Holds in one atomic SQL snapshot,
	// every calculation must observe peakCount == 2 (either Active Hold or accepted Project),
	// never 1 (torn read) and never 3 (double count).
	acceptErrCh := make(chan error, 1)
	go func() {
		_, err := store.AcceptProposal(t.Context(), commission.GuestAccess{CommissionID: siblingComm, SessionHash: guestSessionHash}, siblingProp)
		acceptErrCh <- err
	}()

	for range 8 {
		body := evidenceResponse(t, server.Client(), runScheduleRequest(t, server, workerBearer, reqBody), http.StatusOK)
		var res scheduling.AuthorizedScheduleResult
		require.NoError(t, json.Unmarshal(body, &res))
		require.Equal(t, int64(2), res.Capacity.PeakCount, "atomic workload snapshot must never drop or double-count sibling acceptance")
		day := res.Capacity.DailyBreakdown[0]
		require.Equal(t, int64(1), day.ActiveProjectCount+day.ValidHoldCount)
	}
	require.NoError(t, <-acceptErrCh)

	// Confirm post-acceptance calculation sees ActiveProjectCount=1, ValidHoldCount=0, PeakCount=2.
	postRes, _ := calculateSchedule(t, server, scheduleInputs(fixture, "2027-01-04", strPtr("2027-01-08"), 5, nil))
	require.Equal(t, int64(2), postRes.Capacity.PeakCount)
	require.Equal(t, int64(1), postRes.Capacity.DailyBreakdown[0].ActiveProjectCount)
	require.Equal(t, int64(0), postRes.Capacity.DailyBreakdown[0].ValidHoldCount)
}
