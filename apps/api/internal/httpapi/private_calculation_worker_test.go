package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/dipshit-labs/beresin/apps/api/internal/scheduling"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

const (
	calculationVerifiedSentinel = "private-calculations:verified"
	foreignBriefMarker          = "Confidential foreign brief marker for Workspace B."
)

type calculationWorkerFixtures struct {
	deployment      string
	fixture         evidenceHandoff
	foreign         evidenceHandoff
	quoteBasis      pricing.ServiceBasis
	foreignQuoteRef scheduling.QuoteCalculationRef
	redactedMarkers []string
	privateLabels   []string
	briefID         string
}

func TestPrivateCalculationWorker(t *testing.T) {
	if os.Getenv("BERESIN_CALCULATION_E2E") != "1" {
		t.Skip("set BERESIN_CALCULATION_E2E=1 to run the cross-runtime test")
	}
	requireEvidenceTestDatabase(t)

	for _, tc := range []struct {
		name               string
		tool               string
		workerCode         string
		status             int
		problemCode        string
		omitAuthorization  bool
		seedNewerService   bool
		seedLocalQuoteRef  bool
		useForeignQuoteRef bool
		foreignInput       string
		supersedeBrief     bool
		dropBriefBinding   bool
	}{
		{
			name:             "authorized Quote calculation",
			tool:             "calculateRunQuote",
			workerCode:       "Completed",
			status:           http.StatusOK,
			seedNewerService: true,
		},
		{
			name:              "authorized Schedule calculation",
			tool:              "calculateRunSchedule",
			workerCode:        "Completed",
			status:            http.StatusOK,
			seedLocalQuoteRef: true,
		},
		{
			name:              "Quote rejects missing authorization",
			tool:              "calculateRunQuote",
			workerCode:        "AuthorizationDenied",
			status:            http.StatusUnauthorized,
			problemCode:       "worker_authentication_required",
			omitAuthorization: true,
		},
		{
			name:              "Schedule rejects missing authorization",
			tool:              "calculateRunSchedule",
			workerCode:        "AuthorizationDenied",
			status:            http.StatusUnauthorized,
			problemCode:       "worker_authentication_required",
			omitAuthorization: true,
		},
		{
			name:         "Quote rejects foreign Workspace and Commission",
			tool:         "calculateRunQuote",
			workerCode:   "AuthorizationDenied",
			status:       http.StatusForbidden,
			problemCode:  "pricing_access_denied",
			foreignInput: "workspaceAndCommission",
		},
		{
			name:         "Schedule rejects foreign Commission",
			tool:         "calculateRunSchedule",
			workerCode:   "AuthorizationDenied",
			status:       http.StatusForbidden,
			problemCode:  "schedule_access_denied",
			foreignInput: "commission",
		},
		{
			name:               "Schedule rejects foreign Quote reference",
			tool:               "calculateRunSchedule",
			workerCode:         "AuthorizationDenied",
			status:             http.StatusForbidden,
			problemCode:        "schedule_access_denied",
			useForeignQuoteRef: true,
		},
		{
			name:           "Quote rejects superseded Brief version",
			tool:           "calculateRunQuote",
			workerCode:     "StaleInput",
			status:         http.StatusConflict,
			problemCode:    "stale_run_input",
			supersedeBrief: true,
		},
		{
			name:           "Schedule rejects superseded Brief version",
			tool:           "calculateRunSchedule",
			workerCode:     "StaleInput",
			status:         http.StatusConflict,
			problemCode:    "stale_run_input",
			supersedeBrief: true,
		},
		{
			name:             "worker rejects missing Brief binding",
			workerCode:       "RejectedInvalidBriefBinding",
			dropBriefBinding: true,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := testutil.NewMigratedDB(t)
			var migration int
			require.NoError(t, db.Pool.QueryRow(t.Context(), `SELECT max(version_id)
				FROM goose_db_version WHERE is_applied`).Scan(&migration))
			require.GreaterOrEqual(t, migration, 17)

			contracts := filepath.Join(db.MigrationsDir, "..", "..", "contracts")
			fx := seedCalculationWorkspaces(t, db, contracts, tc.dropBriefBinding, tc.seedNewerService)
			if tc.supersedeBrief {
				execEvidenceFixture(t, db, `UPDATE briefs SET version = 2, preferred_deadline = '2027-03-20',
					description = 'Fictional replacement passage.' WHERE id = $1`, fx.briefID)
			}

			server := startScheduleServerWithClock(t, db.Pool, contracts, fx.deployment, scheduleFixedClock)
			var quoteRef *scheduling.QuoteCalculationRef
			if tc.seedLocalQuoteRef {
				args := fixedQuoteToolArgs()
				quoteRes, _ := calculateQuote(t, server, quoteInputs(fx.fixture, args["answers"], args["selections"]))
				require.Equal(t, pricing.Money{Currency: "IDR", Amount: 800000}, quoteRes.TotalAmount)
				require.Equal(t, int64(10), quoteRes.EstimatedTurnaroundWorkingDays)
				quoteRef = &scheduling.QuoteCalculationRef{Kind: scheduling.RefKindQuoteCalculation, ID: quoteRes.CalculationID}
			} else if tc.useForeignQuoteRef {
				ref := fx.foreignQuoteRef
				quoteRef = &ref
			}

			var call map[string]any
			if tc.tool != "" {
				var args map[string]any
				switch tc.tool {
				case "calculateRunQuote":
					args = fixedQuoteToolArgs()
				case "calculateRunSchedule":
					args = fixedScheduleToolArgs(quoteRef)
				default:
					t.Fatalf("unexpected tool %q", tc.tool)
				}
				call = map[string]any{
					"tool":   tc.tool,
					"args":   args,
					"status": tc.status,
				}
				if tc.problemCode != "" {
					call["problem"] = map[string]any{
						"type":   "https://beresin.app/problems/" + tc.problemCode,
						"title":  http.StatusText(tc.status),
						"status": tc.status,
						"code":   tc.problemCode,
					}
				}
				if tc.omitAuthorization {
					call["omitAuthorization"] = true
				}
				foreignInput := fx.foreign.Command["input"].(map[string]any)
				switch tc.foreignInput {
				case "workspaceAndCommission":
					call["inputOverride"] = map[string]any{
						"workspaceId":  foreignInput["workspaceId"],
						"commissionId": foreignInput["commissionId"],
					}
				case "commission":
					call["inputOverride"] = map[string]any{
						"commissionId": foreignInput["commissionId"],
					}
				}
			}

			allMarkers := nonEmptyMarkers(fx.redactedMarkers, fx.privateLabels)
			caPath := filepath.Join(t.TempDir(), "test-ca.pem")
			require.True(t, server.Certificate().IsCA)
			require.NoError(t, os.WriteFile(caPath, pem.EncodeToMemory(&pem.Block{
				Type: "CERTIFICATE", Bytes: server.Certificate().Raw,
			}), 0600))
			resultPath := filepath.Join(t.TempDir(), "results.json")
			agentPool := testutil.OpenAgentPool(t, db.DatabaseURL)
			bearer := strings.TrimPrefix(workerBearer, "Bearer ")
			scenario := map[string]any{
				"deployment":     fx.deployment,
				"command":        fx.fixture.Command,
				"workerCode":     tc.workerCode,
				"privateMarkers": allMarkers,
			}
			if call != nil {
				scenario["call"] = call
			}

			quoteBefore := countCalculationRows(t, db, "run_quote_calculations")
			scheduleBefore := countCalculationRows(t, db, "run_schedule_calculations")
			stateBefore := calculationBusinessState(t, db)
			input := fx.fixture.Command["input"].(map[string]any)

			ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
			defer cancel()
			cmd := exec.CommandContext(ctx, "node", "node_modules/vitest/vitest.mjs", "run",
				"--project", "integration", "test/integration/private-calculations.test.ts", "--reporter=verbose")
			cmd.Dir = filepath.Join(contracts, "..", "apps", "agent")
			cmd.Env = []string{
				"PATH=" + os.Getenv("PATH"),
				"NO_COLOR=1",
				"NODE_EXTRA_CA_CERTS=" + caPath,
				"CALCULATION_E2E_SCENARIO=" + string(evidenceJSON(t, scenario)),
				"CALCULATION_E2E_ORIGIN=" + server.URL,
				"CALCULATION_E2E_BEARER=" + bearer,
				"CALCULATION_E2E_DB=" + agentPool.Config().ConnString(),
				"CALCULATION_E2E_RESULT=" + resultPath,
			}
			output, err := cmd.CombinedOutput()
			credRedacted := strings.NewReplacer(
				bearer, "[test credential redacted]",
				agentPool.Config().ConnString(), "[test database URL redacted]",
				db.DatabaseURL, "[test database URL redacted]",
			).Replace(string(output))
			markerPairs := make([]string, 0, len(allMarkers)*2)
			for _, marker := range allMarkers {
				markerPairs = append(markerPairs, marker, "[private marker redacted]")
			}
			logSafe := strings.NewReplacer(markerPairs...).Replace(credRedacted)
			require.NoError(t, err, "the Agent integration case must pass:\n%s", logSafe)
			verified := strings.Contains(credRedacted, calculationVerifiedSentinel)
			require.True(t, verified, "the Agent case must have run:\n%s", logSafe)
			assertNoMarkers(t, credRedacted, allMarkers, "worker output")
			t.Logf("\n%s", logSafe)

			assertBusinessStateUnchanged(t, stateBefore, calculationBusinessState(t, db))
			assertRetryBudgetEvidence(t, db, fx.fixture, tc.workerCode, !tc.dropBriefBinding)

			wantQuoteDelta := 0
			wantScheduleDelta := 0
			if tc.status == http.StatusOK && tc.tool == "calculateRunQuote" {
				wantQuoteDelta = 1
			}
			if tc.status == http.StatusOK && tc.tool == "calculateRunSchedule" {
				wantScheduleDelta = 1
			}
			require.Equal(t, quoteBefore+wantQuoteDelta, countCalculationRows(t, db, "run_quote_calculations"))
			require.Equal(t, scheduleBefore+wantScheduleDelta, countCalculationRows(t, db, "run_schedule_calculations"))

			if tc.workerCode != "Completed" {
				_, statErr := os.Stat(resultPath)
				require.ErrorIs(t, statErr, os.ErrNotExist, "non-200 scenarios must not write a result file")
				t.Logf("migration %05d, command %s, run %s: %s (quotes %d->%d, schedules %d->%d)",
					migration, fx.fixture.Command["commandId"], input["runId"], tc.workerCode,
					quoteBefore, quoteBefore+wantQuoteDelta, scheduleBefore, scheduleBefore+wantScheduleDelta)
				return
			}

			rawResult, err := os.ReadFile(resultPath)
			require.NoError(t, err, "Completed scenario must write CALCULATION_E2E_RESULT")
			var resultObject map[string]json.RawMessage
			require.NoError(t, json.Unmarshal(rawResult, &resultObject), "result file must contain a single JSON object")
			assertNoMarkers(t, string(rawResult), allMarkers, "result file")

			switch tc.tool {
			case "calculateRunQuote":
				assertAuthorizedQuoteEvidence(t, db, fx.fixture, fx.quoteBasis, rawResult)
			case "calculateRunSchedule":
				assertAuthorizedScheduleEvidence(t, db, fx.fixture, quoteRef, rawResult, allMarkers)
			}

			t.Logf("migration %05d, command %s, run %s: %s verified (quotes %d->%d, schedules %d->%d)",
				migration, fx.fixture.Command["commandId"], input["runId"], tc.tool,
				quoteBefore, quoteBefore+wantQuoteDelta, scheduleBefore, scheduleBefore+wantScheduleDelta)
		})
	}
}

func seedCalculationWorkspaces(t *testing.T, db *testutil.IsolatedDB, contracts string, dropBriefBinding, seedNewerService bool) calculationWorkerFixtures {
	t.Helper()
	fixture := loadEvidenceHandoff(t, contracts)
	foreign := foreignEvidenceHandoff(t, contracts)
	execEvidenceFixture(t, db, `INSERT INTO analysis_queue_generations (deployment, fixture_generation)
		VALUES ($1, $2)`, fixture.Deployment, fixture.Generation)

	// Workspace B: isolated foreign tenant with simultaneous workload (Jan 4-15)
	// so failure to scope would push Workspace A's peak from 3 to 6.
	foreignInput := foreign.Command["input"].(map[string]any)
	foreignWS, foreignSvc := foreignInput["workspaceId"], foreignInput["serviceId"]
	seedEvidenceInvocation(t, db, foreign, "second-workspace", foreignBriefMarker)
	execEvidenceFixture(t, db, `UPDATE agent_commands SET available_at = 'infinity' WHERE id = $1`, foreign.Command["commandId"])
	updateWorkspaceSchedule(t, db, foreignWS, "Asia/Jakarta", monToFriWorkingHours(), []any{}, int64Ptr(2))
	foreignComm := uuid.New()
	foreignProj := uuid.New()
	foreignHoldComm := uuid.New()
	foreignHold := uuid.New()
	foreignExt := uuid.New()
	seedOtherCommission(t, db, foreignWS, foreignSvc, foreignComm, "Agreed", "Secret Foreign Client Alpha")
	seedProjectRow(t, db, foreignWS, foreignComm, foreignProj, "In Progress", strPtr("2027-01-04"), strPtr("2027-01-15"), nil, nil)
	seedOtherCommission(t, db, foreignWS, foreignSvc, foreignHoldComm, "Open", "Secret Foreign Client Beta")
	seedHoldRow(t, db, foreignWS, foreignHoldComm, foreignHold, "Active", "2027-01-04", "2027-01-15", "2027-01-20T09:00:00+07:00")
	seedCalendarItemRow(t, db, foreignWS, foreignExt, scheduling.WorkloadKindExternalWork, []scheduling.Interval{
		{Kind: scheduling.IntervalKindAllDay, StartDate: "2027-01-04", EndDate: "2027-01-15"},
	})
	foreignQuoteRef := seedRunQuoteSnapshot(t, db, foreign.Command["commandId"], foreignInput["commissionId"], foreignSvc, 2, 10)

	// Workspace A: bound Commission with Draft rev 2, preferred deadline 2027-01-20,
	// authoritative serviceRev3 catalog bound at rev 2, 3 sequential Projects,
	// 1 qualifying Active Hold (Jan 7-8), and its own Active Hold (excluded).
	input := fixture.Command["input"].(map[string]any)
	briefID := fixture.Reads[0].Request["source"].(map[string]any)["id"].(string)
	input["draftRevision"] = 2
	fixture.Reads[0].Response["value"] = "2027-01-20"
	if dropBriefBinding {
		input["selectedSources"] = input["selectedSources"].([]any)[1:]
	}
	seedEvidenceInvocation(t, db, fixture, "first-workspace", evidencePassage)
	wsID, commID, svcID := input["workspaceId"], input["commissionId"], input["serviceId"]
	updateWorkspaceSchedule(t, db, wsID, "Asia/Jakarta", monToFriWorkingHours(), []any{}, int64Ptr(2))
	execEvidenceFixture(t, db, `INSERT INTO drafts (commission_id, revision, terms) VALUES ($1, 2, '{"currency":"IDR"}')`, commID)

	quoteBasis := seedQuoteBasis(t, db, fixture, loadQuoteCases(t, contracts).Catalog["serviceRev3"])
	if seedNewerService {
		newer := quoteBasis
		newer.ServiceRevision++
		newer.BasePrice.Amount = 900000
		newer.EffectivePolicyRef = &pricing.ServicePolicySourceRef{
			Kind: pricing.SourceKindServicePolicy, ID: quoteBasis.ServiceID, Revision: newer.ServiceRevision,
		}
		execEvidenceFixture(t, db, `UPDATE services SET base_price = $2 WHERE id = $1`, quoteBasis.ServiceID, newer.BasePrice.Amount)
		insertQuoteRevision(t, db, wsID, newer)
	}

	markers := []string{
		foreignWS.(string),
		foreignInput["commissionId"].(string),
		foreignSvc.(string),
		foreignInput["runId"].(string),
		foreign.Command["commandId"].(string),
		foreignQuoteRef.ID.String(),
		foreignComm.String(),
		foreignProj.String(),
		foreignHoldComm.String(),
		foreignHold.String(),
		foreignExt.String(),
		foreignBriefMarker,
		"Secret Foreign Client Alpha",
		"Secret Foreign Client Beta",
		"@private.test",
	}
	seqProjects := [][2]string{
		{"2027-01-04", "2027-01-06"},
		{"2027-01-07", "2027-01-11"},
		{"2027-01-12", "2027-01-15"},
	}
	for i, dates := range seqProjects {
		oc := uuid.New()
		op := uuid.New()
		clientName := "Other Client " + string(rune('A'+i))
		seedOtherCommission(t, db, wsID, svcID, oc, "Agreed", clientName)
		seedProjectRow(t, db, wsID, oc, op, "In Progress", strPtr(dates[0]), strPtr(dates[1]), nil, nil)
		markers = append(markers, oc.String(), op.String(), clientName)
	}
	holdComm := uuid.New()
	holdID := uuid.New()
	seedOtherCommission(t, db, wsID, svcID, holdComm, "Open", "Private Hold Client")
	seedHoldRow(t, db, wsID, holdComm, holdID, "Active", "2027-01-07", "2027-01-08", "2027-01-07T09:00:00+07:00")
	ownHoldID := uuid.New()
	seedHoldRow(t, db, wsID, uuid.MustParse(commID.(string)), ownHoldID, "Active", "2027-01-04", "2027-01-15", "2027-01-10T09:00:00+07:00")
	markers = append(markers, holdComm.String(), holdID.String(), ownHoldID.String(), "Private Hold Client")

	privateLabels := []string{
		"71000000-0000-4000-8000-000000000307",
		"71000000-0000-4000-8000-000000000308",
		"Private studio prep",
		"Prepress color calibration",
	}
	return calculationWorkerFixtures{
		deployment:      fixture.Deployment,
		fixture:         fixture,
		foreign:         foreign,
		quoteBasis:      quoteBasis,
		foreignQuoteRef: foreignQuoteRef,
		redactedMarkers: markers,
		privateLabels:   privateLabels,
		briefID:         briefID,
	}
}

func fixedQuoteToolArgs() map[string]any {
	return map[string]any{
		"intendedUse": "Service Policy mentions a discretionary fee",
		"answers": []map[string]any{
			{
				"fieldId": "72000000-0000-4000-8000-000000000301",
				"type":    "choice",
				"value":   []string{"73000000-0000-4000-8000-000000000301"},
			},
		},
		// Submitted in reverse catalog order to verify canonical ordering.
		"selections": []map[string]any{
			{"addOnId": "71000000-0000-4000-8000-000000000306", "quantity": 1},
			{"addOnId": "71000000-0000-4000-8000-000000000305", "quantity": 1},
			{"addOnId": "71000000-0000-4000-8000-000000000304", "quantity": 1},
			{"addOnId": "71000000-0000-4000-8000-000000000303", "quantity": 1},
		},
	}
}

func fixedScheduleToolArgs(quoteRef *scheduling.QuoteCalculationRef) map[string]any {
	args := map[string]any{
		"projectionOrigin":               "proposed_start",
		"proposedStartDate":              "2027-01-04",
		"proposedDeliveryDate":           "2027-01-15",
		"estimatedTurnaroundWorkingDays": 10,
	}
	if quoteRef != nil {
		args["quoteRef"] = quoteRef
	}
	return args
}

func assertAuthorizedQuoteEvidence(t *testing.T, db *testutil.IsolatedDB, fixture evidenceHandoff, basis pricing.ServiceBasis, raw json.RawMessage) {
	t.Helper()
	var quote pricing.AuthorizedQuoteResult
	require.NoError(t, json.Unmarshal(raw, &quote))
	input := fixture.Command["input"].(map[string]any)

	require.Equal(t, uuid.MustParse(input["commissionId"].(string)), quote.CommissionID)
	require.Equal(t, basis.ServiceID, quote.ServiceID)
	require.Equal(t, int64(2), quote.ServiceRevision)
	require.Equal(t, basis.EffectivePolicyRef, quote.EffectivePolicyRef)
	require.True(t, quote.NewerServiceRevisionAvailable)
	require.Equal(t, pricing.Money{Currency: "IDR", Amount: 500000}, quote.BasePrice)
	require.Equal(t, pricing.Money{Currency: "IDR", Amount: 300000}, quote.AddOnsSubtotal)
	require.Equal(t, pricing.Money{Currency: "IDR", Amount: 0}, quote.CustomItemsSubtotal)
	require.Equal(t, pricing.Money{Currency: "IDR", Amount: 800000}, quote.TotalAmount)
	require.Equal(t, int64(5), quote.BaseEstimatedTurnaroundWorkingDays)
	require.Equal(t, int64(5), quote.AdditionalWorkingDays)
	require.Equal(t, int64(10), quote.EstimatedTurnaroundWorkingDays)

	wantLines := []struct {
		id     string
		source pricing.SelectionSource
		unit   int64
		line   int64
		days   int64
		en     bool
	}{
		{"71000000-0000-4000-8000-000000000301", pricing.SelectionSourceLinkedChoice, 0, 0, 0, false},
		{"71000000-0000-4000-8000-000000000303", pricing.SelectionSourceStandalone, 50000, 50000, 2, true},
		{"71000000-0000-4000-8000-000000000304", pricing.SelectionSourceStandalone, 50000, 50000, 2, true},
		{"71000000-0000-4000-8000-000000000305", pricing.SelectionSourceStandalone, 75000, 75000, 1, true},
		{"71000000-0000-4000-8000-000000000306", pricing.SelectionSourceStandalone, 125000, 125000, 0, false},
	}
	require.Len(t, quote.AddOnLines, len(wantLines))
	for i, want := range wantLines {
		got := quote.AddOnLines[i]
		require.Equal(t, uuid.MustParse(want.id), got.AddOnID)
		require.Equal(t, want.source, got.SelectionSource)
		require.Equal(t, int64(1), got.Quantity)
		require.Equal(t, pricing.Money{Currency: "IDR", Amount: want.unit}, got.ResolvedUnitAmount)
		require.Equal(t, pricing.Money{Currency: "IDR", Amount: want.line}, got.LineAmount)
		require.Equal(t, want.en, got.AdditionalTurnaroundEnabled)
		require.Equal(t, want.days, got.AdditionalWorkingDays)
	}

	assertQuoteSnapshot(t, db, fixture, quote, raw)
	assertQuoteContract(t, db, quote, raw)

	contracts := os.DirFS(filepath.Join(db.MigrationsDir, "..", "..", "contracts"))
	citationSchema, err := httpapi.CompileWorkerContract(contracts, "messaging/v2/analysis-result.schema.json#/$defs/Citation")
	require.NoError(t, err)
	for _, pointer := range []string{
		"/addOnsSubtotal",
		"/customItemsSubtotal",
		"/estimatedTurnaroundWorkingDays",
		"/addOnLines/1/lineAmount",
		"/addOnLines/2/lineAmount",
		"/addOnLines/3/lineAmount",
		"/addOnLines/4/lineAmount",
	} {
		citation := evidenceJSON(t, map[string]any{
			"source":  quote.QuoteRef,
			"locator": map[string]any{"kind": "CalculationLine", "pointer": pointer},
		})
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(citation))
		require.NoError(t, err)
		require.NoError(t, citationSchema.Validate(doc))
	}
}

func assertAuthorizedScheduleEvidence(t *testing.T, db *testutil.IsolatedDB, fixture evidenceHandoff, quoteRef *scheduling.QuoteCalculationRef, raw json.RawMessage, markers []string) {
	t.Helper()
	var result scheduling.AuthorizedScheduleResult
	require.NoError(t, json.Unmarshal(raw, &result))
	input := fixture.Command["input"].(map[string]any)

	require.Equal(t, uuid.MustParse(input["commissionId"].(string)), result.CommissionID)
	require.Equal(t, quoteRef, result.QuoteRef)
	require.Equal(t, int64Ptr(2), result.DraftRevision)
	require.Equal(t, "Asia/Jakarta", result.TimeZone)
	require.Equal(t, int64(10), result.Turnaround.EstimatedTurnaroundWorkingDays)
	require.True(t, result.Turnaround.StartDateCountedAsDayOne)
	require.Equal(t, strPtr("2027-01-20"), result.Dates.ClientPreferredDeadline)
	require.Equal(t, strPtr("2027-01-04"), result.Dates.ProposedStartDate)
	require.Equal(t, strPtr("2027-01-15"), result.Dates.ProposedDeliveryDate)
	require.Equal(t, "2027-01-15", result.Dates.ProjectedDeliveryDate)
	require.True(t, result.DeadlineAssessment.HasDeadlineConflict)
	require.Contains(t, result.DeadlineAssessment.Conflicts, scheduling.ConflictEarliestFeasibleAfterPref)
	require.NotNil(t, result.DeadlineAssessment.PreferredDeadlineMetByProjectedDelivery)
	require.True(t, *result.DeadlineAssessment.PreferredDeadlineMetByProjectedDelivery)
	require.NotNil(t, result.DeadlineAssessment.PreferredDeadlineMetByProposedDelivery)
	require.True(t, *result.DeadlineAssessment.PreferredDeadlineMetByProposedDelivery)

	require.Equal(t, int64(3), result.Capacity.PeakCount)
	require.Equal(t, []string{"2027-01-07", "2027-01-08"}, result.Capacity.BusiestDates)
	require.True(t, result.Capacity.ExceedsSoftLimit)
	require.Equal(t, scheduling.RiskStateOverCapacity, result.Capacity.RiskState)
	require.True(t, result.Capacity.ConfirmationRequired)

	// Independently verify scoped daily counts across 2027-01-04..2027-01-15:
	// 1 proposed + 1 sequential active Project every day, +1 qualifying Hold on Jan 7-8,
	// bound Commission's own Hold excluded, and Workspace B's simultaneous workload/external work excluded.
	require.Len(t, result.Capacity.DailyBreakdown, 12)
	for i, day := range result.Capacity.DailyBreakdown {
		wantDate := time.Date(2027, 1, 4+i, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
		wantHold := int64(0)
		wantTotal := int64(2)
		wantOver := false
		if wantDate == "2027-01-07" || wantDate == "2027-01-08" {
			wantHold = 1
			wantTotal = 3
			wantOver = true
		}
		require.Equal(t, wantDate, day.Date)
		require.Equal(t, int64(1), day.ProposedWorkCount, "day %s proposedWorkCount", wantDate)
		require.Equal(t, int64(1), day.ActiveProjectCount, "day %s activeProjectCount", wantDate)
		require.Equal(t, wantHold, day.ValidHoldCount, "day %s validHoldCount", wantDate)
		require.Equal(t, int64(0), day.ExternalWorkCount, "day %s externalWorkCount", wantDate)
		require.Equal(t, wantTotal, day.TotalCount, "day %s totalCount", wantDate)
		require.Equal(t, wantOver, day.ExceedsSoftLimit, "day %s exceedsSoftLimit", wantDate)
	}

	assertScheduleSnapshot(t, db, fixture, result, raw)
	assertScheduleContract(t, db, result, raw)

	var stored string
	require.NoError(t, db.Pool.QueryRow(t.Context(), `
		SELECT snapshot::text FROM run_schedule_calculations WHERE id = $1
	`, result.ScheduleRef.ID).Scan(&stored))
	assertNoMarkers(t, stored, markers, "persisted Schedule snapshot")
}

func assertRetryBudgetEvidence(t *testing.T, db *testutil.IsolatedDB, fixture evidenceHandoff, wantCode string, expectRow bool) {
	t.Helper()
	input := fixture.Command["input"].(map[string]any)
	runID := input["runId"]
	var count int
	require.NoError(t, db.Pool.QueryRow(t.Context(), `
		SELECT count(*) FROM agent_workflow.inference_retry_budgets WHERE run_id = $1
	`, runID).Scan(&count))
	if !expectRow {
		require.Equal(t, 0, count, "pre-dispatch rejection must not create a retry budget row")
		return
	}
	require.Equal(t, 1, count)
	var commandID, commissionID, workspaceID, status, terminalCode string
	var extraAttempts []byte
	require.NoError(t, db.Pool.QueryRow(t.Context(), `
		SELECT command_id::text, commission_id::text, workspace_id::text, status,
		       COALESCE(terminal_failure_code, ''), ledger -> 'extraAttempts'
		FROM agent_workflow.inference_retry_budgets
		WHERE run_id = $1
	`, runID).Scan(&commandID, &commissionID, &workspaceID, &status, &terminalCode, &extraAttempts))
	require.Equal(t, fixture.Command["commandId"], commandID)
	require.Equal(t, input["commissionId"], commissionID)
	require.Equal(t, input["workspaceId"], workspaceID)
	require.Equal(t, "Terminal", status)
	require.Equal(t, wantCode, terminalCode)
	require.JSONEq(t, "[]", string(extraAttempts))
}

func assertNoMarkers(t *testing.T, text string, markers []string, label string) {
	t.Helper()
	for i, marker := range markers {
		if marker == "" {
			continue
		}
		require.False(t, strings.Contains(text, marker), "sensitive marker #%d leaked in %s", i, label)
	}
}
func nonEmptyMarkers(groups ...[]string) []string {
	var out []string
	seen := make(map[string]struct{})
	for _, group := range groups {
		for _, marker := range group {
			if marker == "" {
				continue
			}
			if _, exists := seen[marker]; exists {
				continue
			}
			seen[marker] = struct{}{}
			out = append(out, marker)
		}
	}
	return out
}

func assertBusinessStateUnchanged(t *testing.T, before, after string) {
	t.Helper()
	var beforeTables, afterTables map[string]json.RawMessage
	require.NoError(t, json.Unmarshal([]byte(before), &beforeTables))
	require.NoError(t, json.Unmarshal([]byte(after), &afterTables))
	var changed []string
	for table, want := range beforeTables {
		if got, ok := afterTables[table]; !ok || string(want) != string(got) {
			changed = append(changed, table)
		}
	}
	for table := range afterTables {
		if _, ok := beforeTables[table]; !ok {
			changed = append(changed, table)
		}
	}
	require.Empty(t, changed, "business tables changed: %v", changed)
}

func countCalculationRows(t *testing.T, db *testutil.IsolatedDB, table string) int {
	t.Helper()
	var count int
	require.NoError(t, db.Pool.QueryRow(t.Context(), "SELECT count(*) FROM public."+table).Scan(&count))
	return count
}

func calculationBusinessState(t *testing.T, db *testutil.IsolatedDB) string {
	t.Helper()
	var state string
	require.NoError(t, db.Pool.QueryRow(t.Context(), `
		SELECT jsonb_build_object(
			'workspaces', (SELECT jsonb_agg(to_jsonb(w) ORDER BY w.id) FROM workspaces w),
			'commissions', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM commissions c),
			'briefs', (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM briefs b),
			'runs', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM agent_runs r),
			'evidence', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.brief_id, e.revision) FROM brief_evidence_revisions e),
			'services', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM services s),
			'commissionServiceBases', (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.commission_id) FROM commission_service_bases b),
			'serviceAuthoringRevisions', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.service_id, r.service_revision) FROM service_authoring_revisions r),
			'drafts', (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.commission_id) FROM drafts d),
			'clarifications', (SELECT count(*) FROM clarifications),
			'proposals', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM proposal_versions p),
			'holds', (SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM holds h),
			'agreements', (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM agreements a),
			'projects', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM projects p),
			'workSchedules', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.project_id) FROM project_work_schedules s),
			'calendarItems', (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM workspace_calendar_items i),
			'appliedEvents', (SELECT count(*) FROM processed_events),
			'toolCalls', (SELECT count(*) FROM agent_tool_calls)
		)
	`).Scan(&state))
	return state
}
