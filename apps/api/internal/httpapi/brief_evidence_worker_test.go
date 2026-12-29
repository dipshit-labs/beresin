package httpapi_test

import (
	"context"
	"encoding/pem"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

func TestPrivateBriefEvidenceWorker(t *testing.T) {
	if os.Getenv("BERESIN_BRIEF_EVIDENCE_E2E") != "1" {
		t.Skip("set BERESIN_BRIEF_EVIDENCE_E2E=1 to run the cross-runtime test")
	}
	requireEvidenceTestDatabase(t)

	for _, tc := range []struct {
		name       string
		reads      []int
		workerCode string
	}{
		{name: "bound Field and Block", reads: []int{http.StatusOK, http.StatusOK}, workerCode: "Completed"},
		{name: "successful and denied reads in one step", reads: []int{http.StatusOK, http.StatusUnauthorized}, workerCode: "AuthorizationDenied"},
		{name: "invalid worker credential", reads: []int{http.StatusUnauthorized}, workerCode: "AuthorizationDenied"},
		{name: "foreign Commission Brief", reads: []int{http.StatusForbidden}, workerCode: "AuthorizationDenied"},
		{name: "superseded Brief revision", reads: []int{http.StatusConflict}, workerCode: "StaleInput"},
		{name: "worker rejects missing Brief binding", workerCode: "RejectedInvalidBriefBinding"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := testutil.NewMigratedDB(t)
			var migration int
			require.NoError(t, db.Pool.QueryRow(t.Context(), `SELECT max(version_id)
				FROM goose_db_version WHERE is_applied`).Scan(&migration))
			require.GreaterOrEqual(t, migration, 13)
			contracts := filepath.Join(db.MigrationsDir, "..", "..", "contracts")
			fixture := loadEvidenceHandoff(t, contracts)
			foreign := foreignEvidenceHandoff(t, contracts)

			execEvidenceFixture(t, db, `INSERT INTO analysis_queue_generations (deployment, fixture_generation)
				VALUES ($1, $2)`, fixture.Deployment, fixture.Generation)
			seedEvidenceInvocation(t, db, foreign, "second-workspace", "Fictional Brief for a different Commission.")
			execEvidenceFixture(t, db, "UPDATE agent_commands SET available_at = 'infinity' WHERE id = $1", foreign.Command["commandId"])

			input := fixture.Command["input"].(map[string]any)
			brief := fixture.Reads[0].Request["source"].(map[string]any)["id"]
			commandID := fixture.Command["commandId"]
			switch {
			case len(tc.reads) == 0:
				input["selectedSources"] = input["selectedSources"].([]any)[1:]
			case tc.reads[0] == http.StatusForbidden:
				// Structurally valid invocation, with a selected Brief owned by the other Workspace.
				sources := input["selectedSources"].([]any)
				sources[0] = foreign.Reads[0].Request["source"]
			}
			seedEvidenceInvocation(t, db, fixture, "first-workspace", evidencePassage)
			execEvidenceFixture(t, db, `INSERT INTO drafts (commission_id, terms)
				VALUES ($1, '{"summary":"Existing fictional Designer Draft"}')`, input["commissionId"])
			if tc.workerCode == "StaleInput" {
				execEvidenceFixture(t, db, `UPDATE briefs SET version = 2, preferred_deadline = '2027-03-20',
					description = 'Fictional replacement passage.' WHERE id = $1`, brief)
			}

			if len(tc.reads) == 2 {
				var blockID string
				require.NoError(t, db.Pool.QueryRow(t.Context(), `SELECT description_block_id::text
					FROM brief_evidence_revisions WHERE brief_id = $1 AND revision = 1`, brief).Scan(&blockID))
				fixture.Reads[1].Request["locator"].(map[string]any)["blockId"] = blockID
				fixture.Reads[1].Response["locator"].(map[string]any)["blockId"] = blockID
			}
			reads := make([]map[string]any, 0, len(tc.reads))
			for i, status := range tc.reads {
				read := fixture.Reads[i]
				read.Request["input"] = input
				if status == http.StatusForbidden {
					read.Request["source"] = foreign.Reads[0].Request["source"]
				}
				response := read.Response
				code := evidenceProblemCode(status)
				if code != "" {
					response = map[string]any{
						"type": "https://beresin.app/problems/" + code, "title": http.StatusText(status),
						"status": status, "code": code,
					}
				}
				reads = append(reads, map[string]any{"Request": read.Request, "Response": response, "Status": status})
			}

			server := startEvidenceServer(t, db.Pool, contracts, fixture.Deployment)
			caPath := filepath.Join(t.TempDir(), "test-ca.pem")
			require.True(t, server.Certificate().IsCA)
			require.NoError(t, os.WriteFile(caPath, pem.EncodeToMemory(&pem.Block{
				Type: "CERTIFICATE", Bytes: server.Certificate().Raw,
			}), 0600))
			agentPool := testutil.OpenAgentPool(t, db.DatabaseURL)
			bearer := strings.TrimPrefix(workerBearer, "Bearer ")
			const invalidBearer = "different-synthetic-worker-fixture"
			scenario := map[string]any{
				"deployment": fixture.Deployment, "command": fixture.Command,
				"workerCode": tc.workerCode, "reads": reads,
			}

			before := evidenceBusinessState(t, db)
			ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
			defer cancel()
			// #130 is opt-in. Run the Agent test with only disposable endpoints and
			// credentials. The API router has no event consumer or background jobs.
			agentDir := filepath.Join(contracts, "..", "apps", "agent")
			cmd := exec.CommandContext(ctx, "node", "node_modules/vitest/vitest.mjs", "run",
				"--project", "integration", "test/integration/private-brief-evidence.test.ts", "--reporter=verbose")
			cmd.Dir = agentDir
			cmd.Env = []string{
				"PATH=" + os.Getenv("PATH"),
				"NO_COLOR=1",
				"NODE_EXTRA_CA_CERTS=" + caPath,
				"BRIEF_EVIDENCE_E2E_SCENARIO=" + string(evidenceJSON(t, scenario)),
				"BRIEF_EVIDENCE_E2E_ORIGIN=" + server.URL,
				"BRIEF_EVIDENCE_E2E_BEARER=" + bearer,
				"BRIEF_EVIDENCE_E2E_INVALID_BEARER=" + invalidBearer,
				"BRIEF_EVIDENCE_E2E_DB=" + agentPool.Config().ConnString(),
			}
			output, err := cmd.CombinedOutput()
			sanitized := strings.NewReplacer(
				invalidBearer, "[test credential redacted]",
				bearer, "[test credential redacted]",
				agentPool.Config().ConnString(), "[test database URL redacted]",
			).Replace(string(output))
			require.NoError(t, err, "the Agent integration case must pass:\n%s", sanitized)
			require.True(t, strings.Contains(sanitized, "private-brief-evidence:verified"), "the Agent case must have run:\n%s", sanitized)
			t.Logf("\n%s", sanitized)
			require.True(t, before == evidenceBusinessState(t, db), "business state changed")

			t.Logf("migration %05d, command %s: business state unchanged in both Workspaces", migration, commandID)
		})
	}
}

func evidenceProblemCode(status int) string {
	switch status {
	case http.StatusUnauthorized:
		return "worker_authentication_required"
	case http.StatusForbidden:
		return "evidence_access_denied"
	case http.StatusConflict:
		return "stale_run_input"
	default:
		return ""
	}
}

func requireEvidenceTestDatabase(t *testing.T) {
	t.Helper()
	databaseURL, err := url.Parse(os.Getenv("TEST_DATABASE_URL"))
	require.True(t, err == nil, "TEST_DATABASE_URL is malformed")
	ip, err := netip.ParseAddr(databaseURL.Hostname())
	require.True(t, err == nil && ip.IsLoopback(), "TEST_DATABASE_URL must name a loopback IP")
	require.True(t, databaseURL.Scheme == "postgres" || databaseURL.Scheme == "postgresql", "TEST_DATABASE_URL must be a PostgreSQL URL")
	require.True(t, databaseURL.Port() != "" && databaseURL.User.Username() != "" && len(databaseURL.Path) > 1,
		"TEST_DATABASE_URL must explicitly name the port, test role and database")
	options, err := url.ParseQuery(databaseURL.RawQuery)
	require.True(t, err == nil && len(options) == 1 && len(options["sslmode"]) == 1 && options.Get("sslmode") == "disable",
		"TEST_DATABASE_URL must use sslmode=disable as its only option")
	// Ensure the PostgreSQL URL is the only source of target settings.
	t.Setenv("PGSERVICE", "")
	t.Setenv("AGENT_DB_PASSWORD", "beresin_agent")
}

func evidenceBusinessState(t *testing.T, db *testutil.IsolatedDB) string {
	t.Helper()
	var state string
	require.NoError(t, db.Pool.QueryRow(t.Context(), `
		SELECT jsonb_build_object(
			'commissions', (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM commissions c),
			'briefs', (SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM briefs b),
			'evidence', (SELECT jsonb_agg(to_jsonb(e) ORDER BY brief_id, revision) FROM brief_evidence_revisions e),
			'runs', (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM agent_runs r),
			'drafts', (SELECT jsonb_agg(to_jsonb(d) ORDER BY commission_id) FROM drafts d),
			'clarifications', (SELECT count(*) FROM clarifications),
			'proposals', (SELECT count(*) FROM proposal_versions),
			'holds', (SELECT count(*) FROM holds),
			'agreements', (SELECT count(*) FROM agreements),
			'projects', (SELECT count(*) FROM projects),
			'appliedEvents', (SELECT count(*) FROM processed_events),
			'toolCalls', (SELECT count(*) FROM agent_tool_calls)
		)
	`).Scan(&state))
	return state
}
