package commission_test

import (
	"context"
	"encoding/json"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

func TestV2AnalysisProducerWorkerAdmission(t *testing.T) {
	if os.Getenv("BERESIN_V2_PRODUCER_WORKER_E2E") != "1" {
		t.Skip("set BERESIN_V2_PRODUCER_WORKER_E2E=1 to run the cross-runtime Go producer + v2 worker test")
	}
	requireLoopbackTestDatabase(t)

	ctx := t.Context()
	h := newV2ProducerHarness(t)
	var migration int
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `
		SELECT max(version_id) FROM goose_db_version WHERE is_applied
	`).Scan(&migration))
	require.GreaterOrEqual(t, migration, 13)

	// 1. Seed two legacy v1 Commissions (each with AnalyzeCommission + ResumeCommissionAnalysis):
	//    - Both are claimed by the v1 queue check (proving v1 claims only v1 rows and ignores the Pending v2 command).
	//    - v1Preserved is then returned to Pending before V2CommissionWorker runs (proving v2 ignores v1 & resume rows).
	v1Claimable := seedLegacyV1CommissionWithResume(t, ctx, h, "v1-worker-claimable", "Nadia Kusuma")
	v1Preserved := seedLegacyV1CommissionWithResume(t, ctx, h, "v1-worker-preserved", "Damar Santoso")

	// 2. Exercise a rolled-back v2 producer transaction before the committed one.
	rolledBackGraph := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-worker-rolledback", 1)
	rbTx, err := h.apiPool.Begin(ctx)
	require.NoError(t, err)
	rolledBack, err := h.producer.CommitInitialRunTx(ctx, rbTx, commission.InitialV2AnalysisInput{
		Deployment:               h.deployment,
		FixtureGeneration:        h.generation,
		WorkspaceID:              rolledBackGraph.workspaceID,
		CommissionID:             rolledBackGraph.commissionID,
		BriefID:                  rolledBackGraph.briefID,
		BriefVersion:             1,
		ServiceID:                rolledBackGraph.serviceID,
		ServiceRevision:          1,
		AutonomousRoundAvailable: true,
	})
	require.NoError(t, err)
	require.NoError(t, rbTx.Rollback(ctx))

	// 3. Commit the real v2 initial Analysis Run and AnalyzeCommission command via Go producer.
	v2Graph := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-worker-admit", 1)
	instructionA := uuid.New()
	instructionB := uuid.New()

	committed, err := h.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
		Deployment:        h.deployment,
		FixtureGeneration: h.generation,
		WorkspaceID:       v2Graph.workspaceID,
		CommissionID:      v2Graph.commissionID,
		BriefID:           v2Graph.briefID,
		BriefVersion:      1,
		ServiceID:         v2Graph.serviceID,
		ServiceRevision:   2,
		InstructionRefs: []commission.SourceRef{
			{Kind: "DesignerInstruction", ID: instructionA, Revision: revPtr(1)},
			{Kind: "DesignerInstruction", ID: instructionB, Revision: revPtr(3)},
		},
		SelectedSources: []commission.SourceRef{
			{Kind: "Brief", ID: v2Graph.briefID, Revision: revPtr(1)},
			{Kind: "ServicePolicy", ID: v2Graph.serviceID, Revision: revPtr(2)},
			{Kind: "RequestFormField", ID: v2Graph.formFieldID, Revision: revPtr(1)},
		},
		AutonomousRoundAvailable: true,
	})
	require.NoError(t, err)

	// Prove at the PostgreSQL permission layer that the v2 worker admits the Go-committed
	// command without reading any business table or legacy agent view.
	_, err = h.iso.Pool.Exec(ctx, `
		REVOKE SELECT ON
			public.workspaces,
			public.services,
			public.service_add_ons,
			public.service_brief_questions,
			public.commissions,
			public.clarifications,
			public.projects,
			public.holds,
			public.agent_runs,
			public.agent_briefs,
			public.agent_brief_attachments
		FROM beresin_agent
	`)
	require.NoError(t, err)

	var commandObj map[string]any
	require.NoError(t, json.Unmarshal(committed.Payload, &commandObj))
	scenarioBytes, err := json.Marshal(map[string]any{
		"deployment":          h.deployment,
		"fixtureGeneration":   h.generation,
		"boundBriefId":        v2Graph.briefID,
		"command":             commandObj,
		"v1ClaimableIds":      []uuid.UUID{v1Claimable.analyzeCmdID, v1Claimable.resumeCmdID},
		"v1PreservedIds":      []uuid.UUID{v1Preserved.analyzeCmdID, v1Preserved.resumeCmdID},
		"rolledBackCommandId": rolledBack.CommandID,
	})
	require.NoError(t, err)

	beforeSnapshot := producerBusinessSnapshot(t, ctx, h.iso)

	runCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	agentDir := filepath.Join(h.contracts, "..", "apps", "agent")
	cmd := exec.CommandContext(runCtx, "node", "node_modules/vitest/vitest.mjs", "run",
		"--project", "integration", "test/integration/v2-producer-admission.test.ts", "--reporter=verbose")
	cmd.Dir = agentDir
	cmd.Env = []string{
		"PATH=" + os.Getenv("PATH"),
		"NO_COLOR=1",
		"V2_PRODUCER_ADMISSION_SCENARIO=" + string(scenarioBytes),
		"V2_PRODUCER_ADMISSION_DB=" + h.agentPool.Config().ConnString(),
	}
	output, err := cmd.CombinedOutput()
	sanitized := strings.ReplaceAll(string(output), h.agentPool.Config().ConnString(), "[test database URL redacted]")
	require.NoError(t, err, "v2 worker admission case must pass:\n%s", sanitized)
	require.Contains(t, sanitized, "v2-producer-admission:verified", "the Agent admission case must have run:\n%s", sanitized)
	t.Logf("\n%s", sanitized)

	require.Equal(t, beforeSnapshot, producerBusinessSnapshot(t, ctx, h.iso), "business state must remain unchanged by worker admission")
	t.Logf("migration %05d, committed command %s, run %s: admitted by V2CommissionWorker without business table reads",
		migration, committed.CommandID, committed.RunID)
}

func requireLoopbackTestDatabase(t *testing.T) {
	t.Helper()
	databaseURL, err := url.Parse(os.Getenv("TEST_DATABASE_URL"))
	require.NoError(t, err, "TEST_DATABASE_URL is malformed")
	ip, err := netip.ParseAddr(databaseURL.Hostname())
	require.True(t, err == nil && ip.IsLoopback(), "TEST_DATABASE_URL must name a loopback IP")
	require.True(t, databaseURL.Scheme == "postgres" || databaseURL.Scheme == "postgresql", "TEST_DATABASE_URL must be a PostgreSQL URL")
	require.True(t, databaseURL.Port() != "" && databaseURL.User.Username() != "" && len(databaseURL.Path) > 1,
		"TEST_DATABASE_URL must explicitly name port, test role, and database")
	options, err := url.ParseQuery(databaseURL.RawQuery)
	require.True(t, err == nil && len(options) == 1 && len(options["sslmode"]) == 1 && options.Get("sslmode") == "disable",
		"TEST_DATABASE_URL must use sslmode=disable as its only option")
	t.Setenv("PGSERVICE", "")
	t.Setenv("AGENT_DB_PASSWORD", "beresin_agent")
}

func producerBusinessSnapshot(t *testing.T, ctx context.Context, iso *testutil.IsolatedDB) string {
	t.Helper()
	var snapshot string
	require.NoError(t, iso.Pool.QueryRow(ctx, `
		SELECT jsonb_build_object(
			'commissions', (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM commissions c),
			'briefs', (SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM briefs b),
			'evidence', (SELECT jsonb_agg(to_jsonb(e) ORDER BY brief_id, revision) FROM brief_evidence_revisions e),
			'runs', (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM agent_runs r),
			'clarifications', (SELECT jsonb_agg(to_jsonb(cl) ORDER BY id) FROM clarifications cl),
			'drafts', (SELECT count(*) FROM drafts)
		)
	`).Scan(&snapshot))
	return snapshot
}
