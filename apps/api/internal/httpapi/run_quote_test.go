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

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/db"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

const runQuotePath = "/internal/v2/analysis-runs/quote-calculations"

func runQuoteRequest(t *testing.T, server *httptest.Server, authorization string, body []byte) *http.Request {
	t.Helper()
	req := evidenceRequest(t, server, authorization, body)
	req.URL.Path = runQuotePath
	return req
}

type quotePricingCases struct {
	Catalog         map[string]pricing.ServiceBasis `json:"catalog"`
	OrderInvariance struct {
		Catalog  string                                   `json:"catalog"`
		Answers  []pricing.BriefAnswerInput               `json:"answers"`
		Orders   map[string][]pricing.BriefAddOnSelection `json:"orders"`
		Expected struct {
			TotalAmount       pricing.Money `json:"totalAmount"`
			EstimatedDays     int64         `json:"estimatedTurnaroundWorkingDays"`
			CanonicalAddOnIDs []uuid.UUID   `json:"canonicalAddOnIds"`
		} `json:"expected"`
	} `json:"orderInvariance"`
}

func loadQuoteCases(t *testing.T, contracts string) quotePricingCases {
	t.Helper()
	body, err := os.ReadFile(filepath.Join(contracts, "pricing", "v2", "conformance-cases.json"))
	require.NoError(t, err)
	var fixture quotePricingCases
	require.NoError(t, json.Unmarshal(body, &fixture))
	return fixture
}

func seedQuoteBasis(t *testing.T, db *testutil.IsolatedDB, fixture evidenceHandoff, basis pricing.ServiceBasis) pricing.ServiceBasis {
	t.Helper()
	input := fixture.Command["input"].(map[string]any)
	basis.ServiceID = uuid.MustParse(input["serviceId"].(string))
	basis.ServiceRevision = int64(input["serviceRevision"].(float64))
	basis.EffectivePolicyRef = &pricing.ServicePolicySourceRef{
		Kind: pricing.SourceKindServicePolicy, ID: basis.ServiceID, Revision: basis.ServiceRevision,
	}
	for rev := int64(1); rev < basis.ServiceRevision; rev++ {
		execEvidenceFixture(t, db, `UPDATE services SET authoring_schema_version = 2,
			estimated_turnaround_days = NULL, commercial_usage_fee_type = NULL,
			commercial_usage_fee_amount = NULL, policy_source = NULL, base_price = $2 WHERE id = $1`,
			input["serviceId"], basis.BasePrice.Amount)
	}
	insertQuoteRevision(t, db, input["workspaceId"], basis)
	execEvidenceFixture(t, db, `INSERT INTO commission_service_bases
		(commission_id, workspace_id, service_id, submitted_service_revision, active_service_revision)
		VALUES ($1, $2, $3, $4, $4)`, input["commissionId"], input["workspaceId"], basis.ServiceID, basis.ServiceRevision)
	return basis
}

func insertQuoteRevision(t *testing.T, db *testutil.IsolatedDB, workspaceID any, basis pricing.ServiceBasis) {
	t.Helper()
	execEvidenceFixture(t, db, `INSERT INTO service_authoring_revisions
		(service_id, workspace_id, service_revision, slug, name, summary, service_intake_open,
		 public_designer_name, base_price_currency, base_price_amount, base_estimated_turnaround_working_days,
		 pricing_basis, policy_configuration, effective_policy, request_form)
		VALUES ($1, $2, $3, 'illustration', 'Illustration', 'Fixture', true, 'Fixture Studio',
			$4, $5, $6, $7, '{}', '{}', '{}')`, basis.ServiceID, workspaceID, basis.ServiceRevision,
		basis.BasePrice.Currency, basis.BasePrice.Amount, basis.BaseEstimatedTurnaroundWorkingDays, basis)
}

func TestPrivateRunQuotePerUnitRounding(t *testing.T) {
	t.Parallel()
	database, server, fixture, basis := newRoundingQuoteServer(t)
	request := quoteInputs(fixture, []map[string]any{{
		"fieldId": uuid.New(), "type": "number", "value": json.Number("1e131071"),
	}}, []map[string]any{{
		"addOnId": basis.AddOnGroups[0].Options[0].AddOnID, "quantity": json.Number("2e0"),
	}})
	quote, response := calculateQuote(t, server, request)
	require.Equal(t, pricing.Money{Currency: "IDR", Amount: 60007}, quote.TotalAmount)
	require.Equal(t, int64(4), quote.EstimatedTurnaroundWorkingDays)
	require.Len(t, quote.AddOnLines, 1)
	require.Equal(t, int64(5001), quote.AddOnLines[0].ResolvedUnitAmount.Amount)
	require.Equal(t, int64(10002), quote.AddOnLines[0].LineAmount.Amount)
	assertQuoteSnapshot(t, database, fixture, quote, response)
	assertQuoteContract(t, database, quote, response)
}

func newRoundingQuoteServer(t *testing.T) (*testutil.IsolatedDB, *httptest.Server, evidenceHandoff, pricing.ServiceBasis) {
	t.Helper()
	database, server, fixture := newEvidenceServer(t)
	contracts := filepath.Join(database.MigrationsDir, "..", "..", "contracts")
	basis := seedQuoteBasis(t, database, fixture, loadQuoteCases(t, contracts).Catalog["roundingServiceRev1"])
	return database, server, fixture, basis
}

func quoteInputs(fixture evidenceHandoff, answers, selections any) map[string]any {
	return map[string]any{
		"schemaVersion": 2, "commandId": fixture.Command["commandId"], "mode": "CommissionAgent", "input": fixture.Command["input"],
		"answers": answers, "selections": selections,
	}
}

func calculateQuote(t *testing.T, server *httptest.Server, inputs map[string]any) (pricing.AuthorizedQuoteResult, []byte) {
	t.Helper()
	body := evidenceJSON(t, inputs)
	response := evidenceResponse(t, server.Client(), runQuoteRequest(t, server, workerBearer, body), http.StatusOK)
	var quote pricing.AuthorizedQuoteResult
	require.NoError(t, json.Unmarshal(response, &quote))
	return quote, response
}

func assertQuoteSnapshot(t *testing.T, database *testutil.IsolatedDB, fixture evidenceHandoff, quote pricing.AuthorizedQuoteResult, response []byte) {
	t.Helper()
	require.NotEqual(t, uuid.Nil, quote.CalculationID)
	require.Equal(t, pricing.QuoteCalculationRef{Kind: "QuoteCalculation", ID: quote.CalculationID}, quote.QuoteRef)
	require.Equal(t, pricing.PathAuthorizedQuote, quote.Path)
	require.Equal(t, pricing.CommitmentQuoteNotProposal, quote.Commitment)
	require.False(t, quote.CatalogMutated)
	require.NotNil(t, quote.CustomItems)
	require.Empty(t, quote.CustomItems)
	require.NotNil(t, quote.PolicySuggestions)
	require.Empty(t, quote.PolicySuggestions)
	require.NotNil(t, quote.UndocumentedConditions)
	var commandID string
	var stored, total, line []byte
	require.NoError(t, database.Pool.QueryRow(t.Context(), `
		SELECT command_id::text, snapshot, snapshot #> '{totalAmount}', snapshot #> '{addOnLines,0,lineAmount}'
		FROM run_quote_calculations WHERE id = $1`, quote.QuoteRef.ID).Scan(&commandID, &stored, &total, &line))
	require.Equal(t, fixture.Command["commandId"], commandID)
	require.JSONEq(t, string(response), string(stored))
	require.JSONEq(t, string(evidenceJSON(t, quote.TotalAmount)), string(total))
	require.JSONEq(t, string(evidenceJSON(t, quote.AddOnLines[0].LineAmount)), string(line))
}

func assertQuoteContract(t *testing.T, database *testutil.IsolatedDB, quote pricing.AuthorizedQuoteResult, response []byte) {
	t.Helper()
	contracts := os.DirFS(filepath.Join(database.MigrationsDir, "..", "..", "contracts"))
	resultSchema, err := httpapi.CompileWorkerContract(contracts, "http/v2/openapi.yaml#/components/schemas/AuthorizedQuoteCalculationResult")
	require.NoError(t, err)
	document, err := jsonschema.UnmarshalJSON(bytes.NewReader(response))
	require.NoError(t, err)
	require.NoError(t, resultSchema.Validate(document))

	citationSchema, err := httpapi.CompileWorkerContract(contracts, "messaging/v2/analysis-result.schema.json#/$defs/Citation")
	require.NoError(t, err)
	for _, pointer := range []string{"/totalAmount", "/addOnLines/0/lineAmount"} {
		citation := evidenceJSON(t, map[string]any{
			"source": quote.QuoteRef, "locator": map[string]any{"kind": "CalculationLine", "pointer": pointer},
		})
		document, err := jsonschema.UnmarshalJSON(bytes.NewReader(citation))
		require.NoError(t, err)
		require.NoError(t, citationSchema.Validate(document))
	}
}

func TestPrivateRunQuoteBoundRevisionAndScopedRoles(t *testing.T) {
	t.Parallel()
	database := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, database, 16)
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
	testutil.MigrateUpTo(t, database, 17)
	cfg, err := pgxpool.ParseConfig(database.DatabaseURL)
	require.NoError(t, err)
	cfg.ConnConfig.RuntimeParams["role"] = "beresin_api"
	api, err := pgxpool.NewWithConfig(t.Context(), cfg)
	require.NoError(t, err)
	t.Cleanup(api.Close)

	contracts := filepath.Join(database.MigrationsDir, "..", "..", "contracts")
	fixture := loadEvidenceHandoff(t, contracts)
	execEvidenceFixture(t, database, `INSERT INTO analysis_queue_generations VALUES ($1, $2)`, fixture.Deployment, fixture.Generation)
	seedEvidenceInvocation(t, database, fixture, "quote-bound-studio", evidencePassage)
	cases := loadQuoteCases(t, contracts)
	order := cases.OrderInvariance
	basis := seedQuoteBasis(t, database, fixture, cases.Catalog[order.Catalog])
	server := startEvidenceServer(t, api, contracts, fixture.Deployment)

	input := fixture.Command["input"].(map[string]any)
	seedQuoteRetryBudget(t, database, fixture)

	before := quoteInputs(fixture, order.Answers, order.Orders["AB"])
	first, savedResponse := calculateQuote(t, server, before)
	require.Equal(t, order.Expected.TotalAmount, first.TotalAmount)
	require.Equal(t, order.Expected.EstimatedDays, first.EstimatedTurnaroundWorkingDays)
	require.False(t, first.NewerServiceRevisionAvailable)
	require.Equal(t, basis.ServiceRevision, first.ServiceRevision)
	require.Equal(t, basis.EffectivePolicyRef, first.EffectivePolicyRef)
	require.Equal(t, pricing.SelectionSourceLinkedChoice, first.AddOnLines[0].SelectionSource)
	for i, line := range first.AddOnLines {
		require.Equal(t, order.Expected.CanonicalAddOnIDs[i], line.AddOnID)
		if i > 0 {
			require.Equal(t, pricing.SelectionSourceStandalone, line.SelectionSource)
		}
	}

	newer := basis
	newer.ServiceRevision++
	newer.BasePrice.Amount = 900000
	newer.EffectivePolicyRef = &pricing.ServicePolicySourceRef{
		Kind: pricing.SourceKindServicePolicy, ID: basis.ServiceID, Revision: newer.ServiceRevision,
	}
	execEvidenceFixture(t, database, `UPDATE services SET base_price = $2 WHERE id = $1`, basis.ServiceID, newer.BasePrice.Amount)
	insertQuoteRevision(t, database, input["workspaceId"], newer)
	foreign := foreignEvidenceHandoff(t, contracts)
	seedEvidenceInvocation(t, database, foreign, "quote-foreign-studio", evidencePassage)
	state := quoteBusinessState(t, database)
	answers := append(slices.Clone(order.Answers), pricing.BriefAnswerInput{
		FieldID: uuid.New(), Type: "text", Value: json.RawMessage(`"Commercial use"`),
	})
	sameQuote, _ := calculateQuote(t, server, quoteInputs(fixture, answers, order.Orders["AB"]))
	slices.Reverse(answers)
	reordered := quoteInputs(fixture, answers, order.Orders["BA"])
	reordered["intendedUse"] = "Service Policy mentions a discretionary fee"
	later, response := calculateQuote(t, server, reordered)
	require.True(t, later.NewerServiceRevisionAvailable)
	require.Equal(t, first.ServiceRevision, later.ServiceRevision)
	require.Equal(t, first.TotalAmount, later.TotalAmount)
	require.Equal(t, first.AddOnLines, later.AddOnLines)
	require.Equal(t, sameQuote.AddOnLines, later.AddOnLines)
	require.Equal(t, sameQuote.EstimatedTurnaroundWorkingDays, later.EstimatedTurnaroundWorkingDays)
	require.NotEqual(t, first.QuoteRef, later.QuoteRef)
	assertQuoteSnapshot(t, database, fixture, first, savedResponse)
	assertQuoteSnapshot(t, database, fixture, later, response)

	bad := cloneEvidenceRequest(t, reordered)
	bad["input"] = foreign.Command["input"]
	checkRunQuoteProblem(t, server, workerBearer, evidenceJSON(t, bad), http.StatusForbidden, "pricing_access_denied")
	require.JSONEq(t, state, quoteBusinessState(t, database))
	requireQuoteCount(t, database, 3)

	_, err = api.Exec(t.Context(), "UPDATE run_quote_calculations SET snapshot = '{}' WHERE id = $1", first.QuoteRef.ID)
	expectQuotePGError(t, err, "42501")
	_, err = api.Exec(t.Context(), "DELETE FROM run_quote_calculations WHERE id = $1", first.QuoteRef.ID)
	expectQuotePGError(t, err, "42501")
	_, err = database.Pool.Exec(t.Context(), "UPDATE run_quote_calculations SET snapshot = snapshot WHERE id = $1", first.QuoteRef.ID)
	expectQuotePGError(t, err, "23514")
	agent := testutil.OpenAgentPool(t, database.DatabaseURL)
	_, err = agent.Exec(t.Context(), "SELECT snapshot FROM public.run_quote_calculations")
	expectQuotePGError(t, err, "42501")
	expectQuotePGError(t, db.MigrateDown(t.Context(), database.DatabaseURL, database.MigrationsDir), "23514")
	assertQuoteSnapshot(t, database, fixture, first, savedResponse)

	// An explicit active-basis change supersedes the committed input. An old
	// reference still addresses its original snapshot after the rebase.
	execEvidenceFixture(t, database, `UPDATE commission_service_bases SET active_service_revision = $2 WHERE commission_id = $1`,
		input["commissionId"], newer.ServiceRevision)
	checkRunQuoteProblem(t, server, workerBearer, evidenceJSON(t, reordered), http.StatusConflict, "stale_run_input")
	requireQuoteCount(t, database, 3)

	// Exercise the database guard with the broader DELETE grant from the old role reconciler.
	execEvidenceFixture(t, database, `GRANT DELETE ON public.run_quote_calculations TO beresin_api`)
	_, err = api.Exec(t.Context(), `DELETE FROM public.run_quote_calculations WHERE id = $1`, first.QuoteRef.ID)
	expectQuotePGError(t, err, "23514")
	assertQuoteSnapshot(t, database, fixture, first, savedResponse)
	requireQuoteCount(t, database, 3)

	// Fixture cleanup can still remove evidence through the command's foreign key.
	deleted, err := api.Exec(t.Context(), `DELETE FROM public.agent_commands WHERE id = $1`, fixture.Command["commandId"])
	require.NoError(t, err)
	require.EqualValues(t, 1, deleted.RowsAffected())
	requireQuoteCount(t, database, 0)
}

func expectQuotePGError(t *testing.T, err error, code string) {
	t.Helper()
	var postgresErr *pgconn.PgError
	require.ErrorAs(t, err, &postgresErr)
	require.Equal(t, code, postgresErr.Code)
}

func seedQuoteRetryBudget(t *testing.T, database *testutil.IsolatedDB, fixture evidenceHandoff) {
	t.Helper()
	input := fixture.Command["input"].(map[string]any)
	ledger := map[string]any{"schemaVersion": 2, "commandId": fixture.Command["commandId"], "runId": input["runId"], "extraAttempts": []any{}}
	execEvidenceFixture(t, database, `
		INSERT INTO agent_workflow.inference_retry_budgets (run_id, command_id, commission_id, workspace_id, ledger)
		VALUES ($1, $2, $3, $4, $5)
	`, input["runId"], fixture.Command["commandId"], input["commissionId"], input["workspaceId"], ledger)
}

func quoteBusinessState(t *testing.T, database *testutil.IsolatedDB) string {
	t.Helper()
	var state string
	require.NoError(t, database.Pool.QueryRow(t.Context(), `
		SELECT jsonb_build_object(
			'commands', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM agent_commands c),
			'runs', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM agent_runs r),
			'services', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM services s),
			'bases', (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.commission_id) FROM commission_service_bases b),
			'revisions', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.service_id, r.service_revision) FROM service_authoring_revisions r),
			'budget', (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.run_id) FROM agent_workflow.inference_retry_budgets b),
			'drafts', (SELECT count(*) FROM drafts),
			'proposals', (SELECT count(*) FROM proposal_versions),
			'holds', (SELECT count(*) FROM holds),
			'projects', (SELECT count(*) FROM projects)
		)
	`).Scan(&state))
	return state
}

func requireQuoteCount(t *testing.T, database *testutil.IsolatedDB, want int) {
	t.Helper()
	var count int
	require.NoError(t, database.Pool.QueryRow(t.Context(), "SELECT count(*) FROM run_quote_calculations").Scan(&count))
	require.Equal(t, want, count)
}

func checkRunQuoteProblem(t *testing.T, server *httptest.Server, authorization string, request []byte, status int, code string) {
	t.Helper()
	checkEvidenceProblem(t, server, runQuoteRequest(t, server, authorization, request), status, code)
}

func TestPrivateRunQuoteDenials(t *testing.T) {
	t.Parallel()
	database, server, fixture, basis := newRoundingQuoteServer(t)
	seedQuoteRetryBudget(t, database, fixture)
	addOnID := basis.AddOnGroups[0].Options[0].AddOnID.String()
	valid := quoteInputs(fixture, []any{}, []map[string]any{{"addOnId": addOnID, "quantity": 2}})
	invalidBody := []byte(`{"schemaVersion":2,`)
	checkRunQuoteProblem(t, server, "", invalidBody, http.StatusUnauthorized, "worker_authentication_required")
	checkRunQuoteProblem(t, server, "Bearer another-environment", invalidBody, http.StatusUnauthorized, "worker_authentication_required")
	checkRunQuoteProblem(t, server, workerBearer, invalidBody, http.StatusBadRequest, "invalid_request")

	tests := []struct {
		name   string
		change func(map[string]any)
		status int
		code   string
	}{
		{"custom items", func(r map[string]any) { r["customItems"] = []any{} }, 400, "invalid_request"},
		{"duplicate array item", func(r map[string]any) {
			list := r["selections"].([]any)
			r["selections"] = append(list, list[0])
		}, 400, "invalid_request"},
		{"numerically equivalent array items", func(r map[string]any) {
			id := uuid.New()
			r["answers"] = []map[string]any{
				{"fieldId": id, "type": "number", "value": json.Number("1.25")},
				{"fieldId": id, "type": "number", "value": json.Number("125e-2")},
			}
		}, 400, "invalid_request"},
		{"malformed choice", func(r map[string]any) {
			r["answers"] = []any{map[string]any{"fieldId": uuid.NewString(), "type": "choice", "value": true}}
		}, 400, "invalid_request"},
		{"wrong wire mode", func(r map[string]any) { r["mode"] = "OtherMode" }, 400, "invalid_request"},
		{"wrong command", func(r map[string]any) { r["commandId"] = uuid.NewString() }, 403, "pricing_access_denied"},
		{"wrong commission", func(r map[string]any) { r["input"].(map[string]any)["commissionId"] = uuid.NewString() }, 403, "pricing_access_denied"},
		{"wrong revision", func(r map[string]any) { r["input"].(map[string]any)["serviceRevision"] = 3 }, 403, "pricing_access_denied"},
		{"reordered bindings", func(r map[string]any) {
			slices.Reverse(r["input"].(map[string]any)["selectedSources"].([]any))
		}, 403, "pricing_access_denied"},
		{"semantic duplicate answers", func(r map[string]any) {
			id := "abcdef00-0000-4000-8000-000000000000"
			r["answers"] = []any{
				map[string]any{"fieldId": id, "type": "text", "value": "Same answer"},
				map[string]any{"fieldId": strings.ToUpper(id), "type": "text", "value": "Same answer"},
			}
		}, 422, "duplicate_addon_selection"},
		{"repeated add-on", func(r map[string]any) {
			r["selections"] = []map[string]any{{"addOnId": addOnID, "quantity": 2}, {"addOnId": addOnID, "quantity": 1}}
		}, 422, "duplicate_addon_selection"},
		{"repeated add-on with quantity over maximum", func(r map[string]any) {
			r["selections"] = []map[string]any{{"addOnId": addOnID, "quantity": 6}, {"addOnId": addOnID, "quantity": 2}}
		}, 422, "duplicate_addon_selection"},
		{"exceeds maximum", func(r map[string]any) {
			r["selections"] = []map[string]any{{"addOnId": addOnID, "quantity": 6}}
		}, 422, "addon_quantity_exceeds_maximum"},
	}
	before := quoteBusinessState(t, database)
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			request := cloneEvidenceRequest(t, valid)
			tc.change(request)
			checkRunQuoteProblem(t, server, workerBearer, evidenceJSON(t, request), tc.status, tc.code)
		})
	}
	requireQuoteCount(t, database, 0)
	require.JSONEq(t, before, quoteBusinessState(t, database))

	body := evidenceJSON(t, valid)
	input := fixture.Command["input"].(map[string]any)
	runID := input["runId"]
	t.Run("pending clarification supersedes the no-replies input", func(t *testing.T) {
		clarificationID := uuid.New()
		execEvidenceFixture(t, database, `INSERT INTO clarifications (id, commission_id, run_id, status, questions)
			VALUES ($1, $2, $3, 'Pending', jsonb_build_array(jsonb_build_object(
				'questionId', $4::uuid, 'topic', 'Other', 'question', 'What print size is needed?'
			)))`, clarificationID, input["commissionId"], runID, uuid.New())
		defer execEvidenceFixture(t, database, `DELETE FROM clarifications WHERE id = $1`, clarificationID)

		before := quoteBusinessState(t, database)
		checkRunQuoteProblem(t, server, workerBearer, body, http.StatusConflict, "stale_run_input")
		requireQuoteCount(t, database, 0)
		require.JSONEq(t, before, quoteBusinessState(t, database))
	})

	execEvidenceFixture(t, database, `UPDATE agent_runs SET status = 'Completed' WHERE id = $1`, runID)
	before = quoteBusinessState(t, database)
	checkRunQuoteProblem(t, server, workerBearer, body, http.StatusConflict, "stale_run_input")
	require.JSONEq(t, before, quoteBusinessState(t, database))
	execEvidenceFixture(t, database, `UPDATE agent_runs SET status = 'Running', invalidated = true WHERE id = $1`, runID)
	checkRunQuoteProblem(t, server, workerBearer, body, http.StatusConflict, "stale_run_input")
	execEvidenceFixture(t, database, `UPDATE agent_runs SET invalidated = false WHERE id = $1`, runID)
	execEvidenceFixture(t, database, `UPDATE briefs SET version = version + 1 WHERE commission_id = $1`, input["commissionId"])
	checkRunQuoteProblem(t, server, workerBearer, body, http.StatusConflict, "stale_run_input")
	execEvidenceFixture(t, database, `DELETE FROM agent_workflow.inference_retry_budgets WHERE run_id = $1`, runID)

	// Storage rejects a v2 command without its persisted mode. A legacy
	// command using the same lookup IDs cannot authorize the v2 endpoint.
	commandID := fixture.Command["commandId"]
	_, err := database.Pool.Exec(t.Context(), `UPDATE agent_commands SET persisted_mode = NULL WHERE id = $1`, commandID)
	expectQuotePGError(t, err, "23514")
	execEvidenceFixture(t, database, `DELETE FROM agent_commands WHERE id = $1`, commandID)
	execEvidenceFixture(t, database, `INSERT INTO agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
		VALUES ($1, 'AnalyzeCommission', $2, $3, $4, '{"schemaVersion":1}')`, commandID, runID, input["commissionId"], input["workspaceId"])
	checkRunQuoteProblem(t, server, workerBearer, body, http.StatusForbidden, "pricing_access_denied")
	requireQuoteCount(t, database, 0)

	public := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{DB: database.Pool}))
	t.Cleanup(public.Close)
	for _, path := range []string{runQuotePath, "/api/v2/analysis-runs/quote-calculations", "/api/v1" + runQuotePath} {
		request := runQuoteRequest(t, public, workerBearer, body)
		request.URL.Path = path
		response, err := public.Client().Do(request)
		require.NoError(t, err)
		require.NoError(t, response.Body.Close())
		require.Equal(t, http.StatusNotFound, response.StatusCode)
	}
}

func TestPrivateRunQuoteSerializesWithReset(t *testing.T) {
	t.Parallel()
	database, server, fixture, basis := newRoundingQuoteServer(t)
	seedQuoteRetryBudget(t, database, fixture)
	input := quoteInputs(fixture, []any{}, []pricing.BriefAddOnSelection{{
		AddOnID: basis.AddOnGroups[0].Options[0].AddOnID, Quantity: 2,
	}})
	body := evidenceJSON(t, input)
	ctx := t.Context()
	snapshotTx, err := database.Pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = snapshotTx.Rollback(ctx) }()
	_, err = snapshotTx.Exec(ctx, "LOCK TABLE public.run_quote_calculations IN ACCESS EXCLUSIVE MODE")
	require.NoError(t, err)
	quoteFirst := startWorkerRequest(t, server, runQuoteRequest(t, server, workerBearer, body))
	quotePID := waitForEvidenceLock(t, database, snapshotTx.Conn().PgConn().PID())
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
	waitForEvidenceLock(t, database, quotePID)
	require.NoError(t, snapshotTx.Commit(ctx))
	allowed := <-quoteFirst
	require.NoError(t, allowed.err)
	require.Equal(t, http.StatusOK, allowed.status)
	require.Equal(t, "no-store", allowed.header.Get("Cache-Control"))
	<-resetDone
	require.NoError(t, resetLockErr)
	requireQuoteCount(t, database, 1)
	require.NoError(t, resetAttempt.Rollback(ctx))

	before := quoteBusinessState(t, database)
	reset, err := database.Pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = reset.Rollback(ctx) }()
	_, err = reset.Exec(ctx, lockGeneration, fixture.Deployment)
	require.NoError(t, err)
	_, err = reset.Exec(ctx, "UPDATE analysis_queue_generations SET fixture_generation = $2 WHERE deployment = $1",
		fixture.Deployment, fixture.Generation+1)
	require.NoError(t, err)
	resetFirst := startWorkerRequest(t, server, runQuoteRequest(t, server, workerBearer, body))
	waitForEvidenceLock(t, database, reset.Conn().PgConn().PID())
	require.NoError(t, reset.Commit(ctx))
	denied := <-resetFirst
	require.NoError(t, denied.err)
	require.Equal(t, http.StatusConflict, denied.status)
	require.Equal(t, "no-store", denied.header.Get("Cache-Control"))
	expectEvidenceProblem(t, denied.body, denied.status, "stale_run_input")
	requireQuoteCount(t, database, 1)
	require.JSONEq(t, before, quoteBusinessState(t, database))
}
