package httpapi_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/db"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

const (
	briefEvidencePath = "/internal/v2/analysis-runs/brief-evidence"
	workerBearer      = "Bearer synthetic-worker-fixture"
	evidencePassage   = "Ilustrasi motif kakao ini akan dicetak pada kemasan cokelat batangan edisi pameran di Makassar."
)

type evidenceHandoff struct {
	Deployment string
	Generation int
	Command    map[string]any
	Reads      []struct {
		Request  map[string]any
		Response map[string]any
	} `json:"briefEvidenceReads"`
}

func loadEvidenceHandoff(t *testing.T, contracts string) evidenceHandoff {
	t.Helper()
	body, err := os.ReadFile(filepath.Join(contracts, "handoff", "v2", "example-handoff.json"))
	require.NoError(t, err)
	var fixture struct {
		Environment struct {
			Deployment        string
			FixtureGeneration int
		} `json:"activeEnvironment"`
		evidenceHandoff
	}
	require.NoError(t, json.Unmarshal(body, &fixture))
	fixture.Deployment = fixture.Environment.Deployment
	fixture.Generation = fixture.Environment.FixtureGeneration
	return fixture.evidenceHandoff
}

func execEvidenceFixture(t *testing.T, db *testutil.IsolatedDB, query string, args ...any) {
	t.Helper()
	_, err := db.Pool.Exec(t.Context(), query, args...)
	require.NoError(t, err)
}

func seedEvidenceInvocation(t *testing.T, db *testutil.IsolatedDB, fixture evidenceHandoff, slug, passage string) {
	t.Helper()
	input := fixture.Command["input"].(map[string]any)
	workspace, commission, service, run := input["workspaceId"], input["commissionId"], input["serviceId"], input["runId"]
	version := input["briefVersion"]
	brief := fixture.Reads[0].Request["source"].(map[string]any)["id"]
	designer := uuid.New()
	execEvidenceFixture(t, db, "INSERT INTO designers (id, email, password_hash) VALUES ($1, $2, 'fixture')",
		designer, slug+"@example.test")
	execEvidenceFixture(t, db, `INSERT INTO workspaces (id, designer_id, designer_slug, working_hours)
		VALUES ($1, $2, $3, '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]')`,
		workspace, designer, slug)
	execEvidenceFixture(t, db, `INSERT INTO services
		(id, workspace_id, slug, title, description, base_price, estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount, policy_source)
		VALUES ($1, $2, 'illustration', 'Illustration', 'Fixture', 350000, 5, 'fixed', 0, 'workspaceDefault')`,
		service, workspace)
	execEvidenceFixture(t, db, `INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot)
		VALUES ($1, $2, $3, 'Illustration')`, commission, workspace, service)
	execEvidenceFixture(t, db, `INSERT INTO briefs
		(id, commission_id, version, client_name, client_email, description, preferred_deadline, budget_amount, budget_currency)
		VALUES ($1, $2, $3, 'Fixture Client', 'fixture@example.test', $4, $5::date, 350000, 'IDR')`,
		brief, commission, version, passage, fixture.Reads[0].Response["value"])
	execEvidenceFixture(t, db, `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
		VALUES ($1, $2, $3, $4, 'Running')`, run, commission, workspace, version)
	execEvidenceFixture(t, db, `INSERT INTO agent_commands
		(id, command_type, schema_version, run_id, commission_id, workspace_id, payload, persisted_mode, deployment, fixture_generation)
		VALUES ($1, 'AnalyzeCommission', 2, $2, $3, $4, $5, 'CommissionAgent', $6, $7)`,
		fixture.Command["commandId"], run, commission, workspace, fixture.Command, fixture.Deployment, fixture.Generation)
}

func evidenceRequest(t *testing.T, server *httptest.Server, authorization string, body []byte) *http.Request {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, server.URL+briefEvidencePath, bytes.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	if authorization != "" {
		req.Header.Set("Authorization", authorization)
	}
	return req
}

func evidenceResponse(t *testing.T, client *http.Client, req *http.Request, status int) []byte {
	t.Helper()
	resp, err := client.Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.Equal(t, status, resp.StatusCode)
	require.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	if status == http.StatusUnauthorized {
		require.Equal(t, "Bearer", resp.Header.Get("WWW-Authenticate"))
	}
	return body
}

func evidenceJSON(t *testing.T, value any) []byte {
	t.Helper()
	body, err := json.Marshal(value)
	require.NoError(t, err)
	return body
}

func newEvidenceServer(t *testing.T) (*testutil.IsolatedDB, *httptest.Server, evidenceHandoff) {
	t.Helper()
	db := testutil.NewMigratedDB(t)
	contracts := filepath.Join(db.MigrationsDir, "..", "..", "contracts")
	fixture := loadEvidenceHandoff(t, contracts)
	execEvidenceFixture(t, db, `INSERT INTO analysis_queue_generations (deployment, fixture_generation)
		VALUES ($1, $2)`, fixture.Deployment, fixture.Generation)
	seedEvidenceInvocation(t, db, fixture, "evidence-studio", evidencePassage)

	return db, startEvidenceServer(t, db.Pool, contracts, fixture.Deployment), fixture
}

func startEvidenceServer(t *testing.T, pool *pgxpool.Pool, contracts, deployment string) *httptest.Server {
	t.Helper()
	router, err := httpapi.NewInternalRouter(pool, os.DirFS(contracts), "synthetic-worker-fixture", deployment, nil)
	require.NoError(t, err)
	server := httptest.NewTLSServer(router)
	t.Cleanup(server.Close)
	return server
}

func TestPrivateBriefEvidenceField(t *testing.T) {
	t.Parallel()
	_, server, fixture := newEvidenceServer(t)
	read := fixture.Reads[0]
	req := evidenceRequest(t, server, workerBearer, evidenceJSON(t, read.Request))
	response := evidenceResponse(t, server.Client(), req, http.StatusOK)
	require.JSONEq(t, string(evidenceJSON(t, read.Response)), string(response))
}

func TestPrivateBriefEvidenceAfterMigrationWithAPIRole(t *testing.T) {
	t.Parallel()
	database := testutil.NewMigratedDB(t)
	ctx := t.Context()
	// Exercise both sides of migration 00013 even as newer migrations land.
	rollbackAfterEvidence := func() {
		for {
			var version int64
			require.NoError(t, database.Pool.QueryRow(ctx,
				"SELECT max(version_id) FROM goose_db_version WHERE is_applied").Scan(&version))
			if version <= 13 {
				require.Equal(t, int64(13), version)
				return
			}
			require.NoError(t, db.MigrateDown(ctx, database.DatabaseURL, database.MigrationsDir))
		}
	}
	rollbackAfterEvidence()
	require.NoError(t, db.MigrateDown(ctx, database.DatabaseURL, database.MigrationsDir))
	contracts := filepath.Join(database.MigrationsDir, "..", "..", "contracts")
	fixture := loadEvidenceHandoff(t, contracts)
	execEvidenceFixture(t, database, `INSERT INTO analysis_queue_generations (deployment, fixture_generation)
		VALUES ($1, $2)`, fixture.Deployment, fixture.Generation)
	seedEvidenceInvocation(t, database, fixture, "pre-migration-evidence", evidencePassage)

	// Scope the runtime role to the old schema, as it would be before a
	// separate reconciliation job runs for migration 00013.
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
	cfg, err := pgxpool.ParseConfig(database.DatabaseURL)
	require.NoError(t, err)
	cfg.ConnConfig.RuntimeParams["role"] = "beresin_api"
	apiPool, err := pgxpool.NewWithConfig(ctx, cfg)
	require.NoError(t, err)
	t.Cleanup(apiPool.Close)
	require.NoError(t, db.MigrateUp(ctx, database.DatabaseURL, database.MigrationsDir))

	// Read the backfilled evidence and capture newly inserted Briefs through the
	// same restricted role. Direct changes to the saved evidence still fail.
	server := startEvidenceServer(t, apiPool, contracts, fixture.Deployment)
	body := evidenceJSON(t, fixture.Reads[0].Request)
	evidenceResponse(t, server.Client(), evidenceRequest(t, server, workerBearer, body), http.StatusOK)
	newBrief := foreignEvidenceHandoff(t, contracts)
	seedEvidenceInvocation(t, &testutil.IsolatedDB{Pool: apiPool}, newBrief, "post-migration-evidence", evidencePassage)
	body = evidenceJSON(t, newBrief.Reads[0].Request)
	evidenceResponse(t, server.Client(), evidenceRequest(t, server, workerBearer, body), http.StatusOK)
	_, err = apiPool.Exec(ctx, "DELETE FROM brief_evidence_revisions")
	var permissionErr *pgconn.PgError
	require.ErrorAs(t, err, &permissionErr)
	require.Equal(t, "42501", permissionErr.Code)
	rollbackAfterEvidence()
	err = db.MigrateDown(ctx, database.DatabaseURL, database.MigrationsDir)
	var downgradeErr *pgconn.PgError
	require.ErrorAs(t, err, &downgradeErr)
	require.Equal(t, "23514", downgradeErr.Code)
	evidenceResponse(t, server.Client(), evidenceRequest(t, server, workerBearer, body), http.StatusOK)
}

func cloneEvidenceRequest(t *testing.T, data map[string]any) map[string]any {
	t.Helper()
	var copy map[string]any
	require.NoError(t, json.Unmarshal(evidenceJSON(t, data), &copy))
	return copy
}

func checkEvidenceProblem(t *testing.T, server *httptest.Server, req *http.Request, status int, code string) {
	t.Helper()
	body := evidenceResponse(t, server.Client(), req, status)
	expectEvidenceProblem(t, body, status, code)
}

func expectEvidenceProblem(t *testing.T, body []byte, status int, code string) {
	t.Helper()
	expected := map[string]any{
		"type": "https://beresin.app/problems/" + code, "title": http.StatusText(status),
		"status": status, "code": code,
	}
	require.JSONEq(t, string(evidenceJSON(t, expected)), string(body))
}

// Create a second real invocation by rebinding the handoff fixture to a separate
// Workspace and commissioning graph. Its ordered replies also exercise v2's
// multi-reply binding, which the initial-run fixture keeps empty.
func foreignEvidenceHandoff(t *testing.T, contracts string) evidenceHandoff {
	t.Helper()
	fixture := loadEvidenceHandoff(t, contracts)
	input := fixture.Command["input"].(map[string]any)
	for _, key := range []string{"workspaceId", "commissionId", "runId", "serviceId"} {
		input[key] = uuid.NewString()
	}
	input["autonomousRoundAvailable"] = false
	input["replies"] = []any{
		map[string]any{"clarificationId": uuid.NewString(), "replyRevision": 1},
		map[string]any{"clarificationId": uuid.NewString(), "replyRevision": 2},
	}
	briefID := uuid.NewString()
	input["selectedSources"].([]any)[0].(map[string]any)["id"] = briefID
	input["selectedSources"].([]any)[1].(map[string]any)["id"] = input["serviceId"]
	fixture.Command["commandId"] = uuid.NewString()
	for _, read := range fixture.Reads {
		read.Request["commandId"] = fixture.Command["commandId"]
		read.Request["input"] = input
		read.Request["source"].(map[string]any)["id"] = briefID
		read.Response["source"].(map[string]any)["id"] = briefID
	}
	return fixture
}

func TestPrivateBriefEvidenceAuthorization(t *testing.T) {
	t.Parallel()
	db, server, original := newEvidenceServer(t)
	foreign := foreignEvidenceHandoff(t, filepath.Join(db.MigrationsDir, "..", "..", "contracts"))
	seedEvidenceInvocation(t, db, foreign, "separate-evidence-studio", "Private Brief for another Workspace.")
	read := original.Reads[0].Request
	foreignRead := foreign.Reads[0].Request

	for _, header := range []string{"", "Basic synthetic-worker-fixture", "Bearer other-environment", "Bearer two values"} {
		req := evidenceRequest(t, server, header, []byte("{malformed"))
		if header == "" {
			req.AddCookie(&http.Cookie{Name: "account_session", Value: "synthetic-worker-fixture"})
			req.AddCookie(&http.Cookie{Name: "guest_session", Value: "synthetic-worker-fixture"})
		}
		checkEvidenceProblem(t, server, req, http.StatusUnauthorized, "worker_authentication_required")
	}
	duplicateHeader := evidenceRequest(t, server, workerBearer, evidenceJSON(t, read))
	duplicateHeader.Header.Add("Authorization", "Bearer other-environment")
	checkEvidenceProblem(t, server, duplicateHeader, http.StatusUnauthorized, "worker_authentication_required")

	for _, tc := range []struct {
		name   string
		mutate func(map[string]any)
	}{
		{"wire mode", func(r map[string]any) { r["mode"] = "SchedulingAssistant" }},
		{"model-selected fallback", func(r map[string]any) { r["fallbackToLatest"] = true }},
		{"body credential", func(r map[string]any) { r["credential"] = "synthetic" }},
		{"caller-supplied quote", func(r map[string]any) {
			r["locator"] = map[string]any{"kind": "Block", "blockId": uuid.NewString(), "quote": "forged"}
		}},
		{"untyped selector", func(r map[string]any) { r["locator"] = map[string]any{"jsonPath": "$.description"} }},
		{"invalid JSON pointer", func(r map[string]any) { r["locator"].(map[string]any)["pointer"] = "/~2" }},
		{"missing binding", func(r map[string]any) { delete(r["input"].(map[string]any), "replies") }},
		{"null binding", func(r map[string]any) { r["input"].(map[string]any)["replies"] = nil }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mutated := cloneEvidenceRequest(t, read)
			tc.mutate(mutated)
			req := evidenceRequest(t, server, workerBearer, evidenceJSON(t, mutated))
			checkEvidenceProblem(t, server, req, http.StatusBadRequest, "invalid_request")
		})
	}
	duplicateJSON := append([]byte(`{"mode":"SchedulingAssistant",`), evidenceJSON(t, read)[1:]...)
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, duplicateJSON), http.StatusBadRequest, "invalid_request")

	for _, key := range []string{"workspaceId", "commissionId", "runId", "serviceId", "briefVersion",
		"serviceRevision", "draftRevision", "autonomousRoundAvailable", "replies", "instructionRefs", "selectedSources"} {
		t.Run("bound "+key, func(t *testing.T) {
			mutated := cloneEvidenceRequest(t, read)
			input := mutated["input"].(map[string]any)
			switch key {
			case "workspaceId", "commissionId", "runId", "serviceId", "autonomousRoundAvailable":
				input[key] = foreignRead["input"].(map[string]any)[key]
			case "briefVersion", "serviceRevision", "draftRevision":
				input[key] = 9
			case "replies":
				input["autonomousRoundAvailable"] = false
				input[key] = foreignRead["input"].(map[string]any)[key]
			default:
				items := input[key].([]any)
				items[0], items[1] = items[1], items[0]
			}
			checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, mutated)),
				http.StatusForbidden, "evidence_access_denied")
		})
	}

	for _, key := range []string{"commandId", "source"} {
		t.Run("foreign "+key, func(t *testing.T) {
			mutated := cloneEvidenceRequest(t, read)
			mutated[key] = foreignRead[key]
			checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, mutated)),
				http.StatusForbidden, "evidence_access_denied")
		})
	}
	mutated := cloneEvidenceRequest(t, read)
	mutated["source"].(map[string]any)["revision"] = 2
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, mutated)),
		http.StatusForbidden, "evidence_access_denied")

	body := evidenceResponse(t, server.Client(), evidenceRequest(t, server, workerBearer, evidenceJSON(t, foreignRead)), http.StatusOK)
	require.JSONEq(t, string(evidenceJSON(t, foreign.Reads[0].Response)), string(body))
	reordered := cloneEvidenceRequest(t, foreignRead)
	replies := reordered["input"].(map[string]any)["replies"].([]any)
	replies[0], replies[1] = replies[1], replies[0]
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, reordered)),
		http.StatusForbidden, "evidence_access_denied")

	// Legacy invocations remain in the queue but cannot authorize reads.
	input := original.Command["input"].(map[string]any)
	legacyID := uuid.NewString()
	execEvidenceFixture(t, db, `INSERT INTO agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
		VALUES ($1, 'AnalyzeCommission', $2, $3, $4, '{}')`,
		legacyID, input["runId"], input["commissionId"], input["workspaceId"])
	mutated = cloneEvidenceRequest(t, read)
	mutated["commandId"] = legacyID
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, mutated)),
		http.StatusForbidden, "evidence_access_denied")
}

func TestPrivateBriefEvidenceRevisionAndLocator(t *testing.T) {
	t.Parallel()
	db, server, fixture := newEvidenceServer(t)
	read := fixture.Reads[0].Request
	brief := read["source"].(map[string]any)["id"]
	block := cloneEvidenceRequest(t, fixture.Reads[1].Request)
	var blockID string
	require.NoError(t, db.Pool.QueryRow(t.Context(), `
		SELECT description_block_id::text FROM brief_evidence_revisions WHERE brief_id = $1 AND revision = 1
	`, brief).Scan(&blockID))
	block["locator"].(map[string]any)["blockId"] = blockID
	expected := cloneEvidenceRequest(t, fixture.Reads[1].Response)
	expected["locator"].(map[string]any)["blockId"] = blockID

	// Different source text at the same base row cannot change a committed block.
	execEvidenceFixture(t, db, "UPDATE briefs SET description = 'Synthetic mutable text' WHERE id = $1", brief)
	body := evidenceResponse(t, server.Client(), evidenceRequest(t, server, workerBearer, evidenceJSON(t, block)), http.StatusOK)
	require.JSONEq(t, string(evidenceJSON(t, expected)), string(body))

	for _, pointer := range []string{"/clientEmail", "/attachments/0", "/attachments/0/claimToken",
		"/attachments/0/privateUrl", "/attachments/0/signedUrl", "/description/0", "/answers/0/rawJSON", "/"} {
		mutated := cloneEvidenceRequest(t, read)
		mutated["locator"].(map[string]any)["pointer"] = pointer
		checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, mutated)),
			http.StatusUnprocessableEntity, "invalid_evidence_locator")
	}
	unknownBlock := cloneEvidenceRequest(t, block)
	unknownBlock["locator"].(map[string]any)["blockId"] = uuid.NewString()
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, unknownBlock)),
		http.StatusUnprocessableEntity, "invalid_evidence_locator")

	// A current invocation may not retrieve a block from another Brief or a
	// passage containing a signed private link.
	foreign := foreignEvidenceHandoff(t, filepath.Join(db.MigrationsDir, "..", "..", "contracts"))
	seedEvidenceInvocation(t, db, foreign, "url-evidence-studio", "See https://files.example.test/private?X-Amz-Signature=synthetic")
	var foreignBlockID string
	require.NoError(t, db.Pool.QueryRow(t.Context(), `
		SELECT description_block_id::text FROM brief_evidence_revisions WHERE brief_id = $1 AND revision = 1
	`, foreign.Reads[0].Request["source"].(map[string]any)["id"]).Scan(&foreignBlockID))
	graft := cloneEvidenceRequest(t, block)
	graft["locator"].(map[string]any)["blockId"] = foreignBlockID
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, graft)),
		http.StatusUnprocessableEntity, "invalid_evidence_locator")
	urlBlock := cloneEvidenceRequest(t, foreign.Reads[1].Request)
	urlBlock["locator"].(map[string]any)["blockId"] = foreignBlockID
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, urlBlock)),
		http.StatusUnprocessableEntity, "invalid_evidence_locator")

	claim := foreignEvidenceHandoff(t, filepath.Join(db.MigrationsDir, "..", "..", "contracts"))
	opaqueClaim := base64.RawURLEncoding.EncodeToString(make([]byte, 32))
	seedEvidenceInvocation(t, db, claim, "claim-evidence-studio", "Use this reference "+opaqueClaim+" today.")
	claimRead := cloneEvidenceRequest(t, claim.Reads[0].Request)
	claimRead["locator"].(map[string]any)["pointer"] = "/description"
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, claimRead)),
		http.StatusUnprocessableEntity, "invalid_evidence_locator")

	execEvidenceFixture(t, db, "UPDATE briefs SET version = 2 WHERE id = $1", brief)
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, read)),
		http.StatusConflict, "stale_run_input")
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, unknownBlock)),
		http.StatusConflict, "stale_run_input")
}

type evidenceHTTPResult struct {
	status int
	header http.Header
	body   []byte
	err    error
}

func startEvidenceRead(t *testing.T, server *httptest.Server, body []byte) <-chan evidenceHTTPResult {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)
	request := evidenceRequest(t, server, workerBearer, body).WithContext(ctx)
	result := make(chan evidenceHTTPResult, 1)
	go func() {
		resp, err := server.Client().Do(request)
		if err != nil {
			result <- evidenceHTTPResult{err: err}
			return
		}
		defer func() { _ = resp.Body.Close() }()
		body, err := io.ReadAll(resp.Body)
		result <- evidenceHTTPResult{status: resp.StatusCode, header: resp.Header, body: body, err: err}
	}()
	return result
}

func waitForEvidenceLock(t *testing.T, db *testutil.IsolatedDB, blocker uint32) {
	t.Helper()
	require.EventuallyWithT(t, func(c *assert.CollectT) {
		var blocked bool
		err := db.Pool.QueryRow(t.Context(), `
			SELECT EXISTS (
			    SELECT FROM pg_stat_activity
			    WHERE datname = current_database() AND $1::int = ANY(pg_blocking_pids(pid))
			)
		`, int32(blocker)).Scan(&blocked)
		require.NoError(c, err)
		require.True(c, blocked, "the HTTP read must wait for the competing transaction")
	}, 3*time.Second, 10*time.Millisecond)
}

func TestPrivateBriefEvidenceSerializesWithReset(t *testing.T) {
	t.Parallel()
	db, server, fixture := newEvidenceServer(t)
	body := evidenceJSON(t, fixture.Reads[0].Request)
	commissionID := fixture.Command["input"].(map[string]any)["commissionId"]
	ctx := t.Context()

	// Pause the read behind an actual Commission lock, after it has acquired the
	// generation guard. Reset must still be blocked at this point.
	commissionWriter, err := db.Pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = commissionWriter.Rollback(ctx) }()
	_, err = commissionWriter.Exec(ctx, "SELECT 1 FROM commissions WHERE id = $1 FOR UPDATE", commissionID)
	require.NoError(t, err)
	readerFirst := startEvidenceRead(t, server, body)
	waitForEvidenceLock(t, db, commissionWriter.Conn().PgConn().PID())
	_, err = db.Pool.Exec(ctx, "SELECT 1 FROM analysis_queue_generations WHERE deployment = $1 FOR UPDATE NOWAIT", fixture.Deployment)
	var lockErr *pgconn.PgError
	require.ErrorAs(t, err, &lockErr)
	require.Equal(t, "55P03", lockErr.Code)
	require.NoError(t, commissionWriter.Commit(ctx))
	success := <-readerFirst
	require.NoError(t, success.err)
	require.Equal(t, http.StatusOK, success.status)
	require.Equal(t, "no-store", success.header.Get("Cache-Control"))
	require.JSONEq(t, string(evidenceJSON(t, fixture.Reads[0].Response)), string(success.body))

	// Now let reset win and ensure the read waits for the real PostgreSQL lock,
	// then rechecks the generation after reset commits.
	reset, err := db.Pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = reset.Rollback(ctx) }()
	_, err = reset.Exec(ctx, "SELECT 1 FROM analysis_queue_generations WHERE deployment = $1 FOR UPDATE", fixture.Deployment)
	require.NoError(t, err)
	_, err = reset.Exec(ctx, "UPDATE analysis_queue_generations SET fixture_generation = $2 WHERE deployment = $1",
		fixture.Deployment, fixture.Generation+1)
	require.NoError(t, err)
	resetFirst := startEvidenceRead(t, server, body)
	waitForEvidenceLock(t, db, reset.Conn().PgConn().PID())
	require.NoError(t, reset.Commit(ctx))
	stale := <-resetFirst
	require.NoError(t, stale.err)
	require.Equal(t, http.StatusConflict, stale.status)
	require.Equal(t, "no-store", stale.header.Get("Cache-Control"))
	expectEvidenceProblem(t, stale.body, stale.status, "stale_run_input")

	invalidBinding := cloneEvidenceRequest(t, fixture.Reads[0].Request)
	invalidBinding["input"].(map[string]any)["runId"] = uuid.NewString()
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, invalidBinding)),
		http.StatusForbidden, "evidence_access_denied")
}

func TestPrivateBriefEvidenceHasNoBusinessEffects(t *testing.T) {
	t.Parallel()
	db, server, fixture := newEvidenceServer(t)
	input := fixture.Command["input"].(map[string]any)
	runID, commandID := input["runId"], fixture.Command["commandId"]
	ledger := map[string]any{"schemaVersion": 2, "commandId": commandID, "runId": runID, "extraAttempts": []any{}}
	execEvidenceFixture(t, db, `
		INSERT INTO agent_workflow.inference_retry_budgets (run_id, command_id, commission_id, workspace_id, ledger)
		VALUES ($1, $2, $3, $4, $5)
	`, runID, commandID, input["commissionId"], input["workspaceId"], ledger)
	const record = `
		SELECT jsonb_build_object(
			'commands', (SELECT jsonb_agg(to_jsonb(c)) FROM agent_commands c),
			'events', (SELECT jsonb_agg(to_jsonb(e)) FROM agent_events e),
			'runs', (SELECT jsonb_agg(to_jsonb(r)) FROM agent_runs r),
			'budget', (SELECT jsonb_agg(to_jsonb(b)) FROM agent_workflow.inference_retry_budgets b),
			'drafts', (SELECT jsonb_agg(to_jsonb(d)) FROM drafts d),
			'toolCalls', (SELECT jsonb_agg(to_jsonb(t)) FROM agent_tool_calls t)
		)
	`
	var before, after string
	require.NoError(t, db.Pool.QueryRow(t.Context(), record).Scan(&before))
	request := fixture.Reads[0].Request
	body := evidenceJSON(t, request)
	req := evidenceRequest(t, server, workerBearer, body)
	evidenceResponse(t, server.Client(), req, http.StatusOK)
	refused := cloneEvidenceRequest(t, request)
	refused["locator"].(map[string]any)["pointer"] = "/signedUrl"
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, evidenceJSON(t, refused)),
		http.StatusUnprocessableEntity, "invalid_evidence_locator")
	require.NoError(t, db.Pool.QueryRow(t.Context(), record).Scan(&after))
	require.JSONEq(t, before, after)

	// A newer run on the same Brief supersedes the old one even if its row is
	// still marked Running.
	execEvidenceFixture(t, db, `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, created_at)
		VALUES ($1, $2, $3, 1, now() + interval '1 second')`, uuid.New(), input["commissionId"], input["workspaceId"])
	checkEvidenceProblem(t, server, evidenceRequest(t, server, workerBearer, body), http.StatusConflict, "stale_run_input")

	public := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{DB: db.Pool}))
	t.Cleanup(public.Close)
	for _, path := range []string{briefEvidencePath, "/api/v1" + briefEvidencePath, "/api/v2/analysis-runs/brief-evidence"} {
		t.Run(fmt.Sprintf("public router %s", path), func(t *testing.T) {
			req := evidenceRequest(t, public, workerBearer, body)
			req.URL.Path = path
			resp, err := public.Client().Do(req)
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusNotFound, resp.StatusCode)
		})
	}
}
