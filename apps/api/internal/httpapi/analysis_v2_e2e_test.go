package httpapi_test

import (
	"context"
	"encoding/json"
	"encoding/pem"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

const (
	v2E2EDeployment        = "competition-wib-01"
	v2E2EFixtureGeneration = int64(3)
	v2E2EInvalidBearer     = "different-synthetic-worker-fixture"
)

type v2E2EEnv struct {
	t         *testing.T
	iso       *testutil.IsolatedDB
	agentPool *pgxpool.Pool
	producer  *commission.V2AnalysisProducer
	consumer  *commission.V2EventConsumer
	store     *commission.Store
	server    *httptest.Server
	caPath    string
	contracts string

	workspaceID  uuid.UUID
	serviceID    uuid.UUID
	commissionID uuid.UUID
	briefID      uuid.UUID
	blockID      uuid.UUID
}

func newV2E2EEnv(t *testing.T, slug string) *v2E2EEnv {
	t.Helper()
	ctx := t.Context()
	iso := testutil.NewMigratedDB(t)
	var migration int
	require.NoError(t, iso.Pool.QueryRow(ctx, `SELECT max(version_id) FROM goose_db_version WHERE is_applied`).Scan(&migration))
	require.GreaterOrEqual(t, migration, 15)

	apiPool := openE2EScopedAPIPool(t, iso)
	agentPool := testutil.OpenAgentPool(t, iso.DatabaseURL)
	contracts := filepath.Join(iso.MigrationsDir, "..", "..", "contracts")
	v2Schemas := filepath.Join(contracts, "messaging", "v2", "schemas")

	_, err := iso.Pool.Exec(ctx, `
		INSERT INTO analysis_queue_generations (deployment, fixture_generation)
		VALUES ($1, $2)
	`, v2E2EDeployment, v2E2EFixtureGeneration)
	require.NoError(t, err)

	env := &v2E2EEnv{
		t:            t,
		iso:          iso,
		agentPool:    agentPool,
		contracts:    contracts,
		workspaceID:  uuid.New(),
		serviceID:    uuid.New(),
		commissionID: uuid.New(),
		briefID:      uuid.New(),
	}

	designerID := uuid.New()
	_, err = iso.Pool.Exec(ctx, `INSERT INTO designers (id, email, password_hash) VALUES ($1, $2, 'fixture')`,
		designerID, slug+"@example.test")
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO workspaces (
			id, designer_id, designer_slug, working_hours,
			default_policy_included_revisions, default_policy_extra_revision_price, default_policy_terms
		)
		VALUES ($1, $2, $3, '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]', 2, 75000, 'Revisi minor termasuk dalam paket standar.')
	`, env.workspaceID, designerID, slug)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO services (
			id, workspace_id, slug, title, description, base_price, estimated_turnaround_days,
			commercial_usage_fee_type, commercial_usage_fee_amount, policy_source, default_milestone_labels
		)
		VALUES ($1, $2, 'packaging-illustration', 'Packaging Illustration', 'Fixture service',
		        350000, 5, 'fixed', 0, 'workspaceDefault', '["Sketsa konsep", "Final cetak"]'::jsonb)
	`, env.serviceID, env.workspaceID)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot)
		VALUES ($1, $2, $3, 'Packaging Illustration')
	`, env.commissionID, env.workspaceID, env.serviceID)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO briefs (
			id, commission_id, version, client_name, client_email, description,
			preferred_deadline, budget_amount, budget_currency
		)
		VALUES ($1, $2, 1, 'Rani Pratama', 'rani@example.test', $3, DATE '2027-02-10', 350000, 'IDR')
	`, env.briefID, env.commissionID, evidencePassage)
	require.NoError(t, err)
	require.NoError(t, iso.Pool.QueryRow(ctx, `
		SELECT description_block_id FROM brief_evidence_revisions WHERE brief_id = $1 AND revision = 1
	`, env.briefID).Scan(&env.blockID))

	// Revoke direct business SELECT grants from beresin_agent so the worker must read
	// Brief evidence exclusively through the private Go HTTPS listener.
	_, err = iso.Pool.Exec(ctx, `
		REVOKE SELECT ON
			public.workspaces, public.services, public.service_add_ons, public.service_brief_questions,
			public.commissions, public.clarifications, public.projects, public.holds,
			public.agent_runs, public.agent_briefs, public.agent_brief_attachments
		FROM beresin_agent
	`)
	require.NoError(t, err)

	env.producer, err = commission.NewV2AnalysisProducer(apiPool, os.DirFS(v2Schemas), v2E2EDeployment)
	require.NoError(t, err)
	env.consumer, err = commission.NewV2EventConsumer(apiPool, os.DirFS(v2Schemas), v2E2EDeployment)
	require.NoError(t, err)
	env.store = commission.NewStore(apiPool, nil)

	env.server = startEvidenceServer(t, apiPool, contracts, v2E2EDeployment)
	env.caPath = filepath.Join(t.TempDir(), "test-ca.pem")
	require.True(t, env.server.Certificate().IsCA)
	require.NoError(t, os.WriteFile(env.caPath, pem.EncodeToMemory(&pem.Block{
		Type: "CERTIFICATE", Bytes: env.server.Certificate().Raw,
	}), 0600))
	return env
}

func (e *v2E2EEnv) runWorker(mode, expectedTerminalCode string, cmdObj map[string]any, questionID *uuid.UUID) string {
	e.t.Helper()
	scenario := map[string]any{
		"mode":                 mode,
		"expectedTerminalCode": expectedTerminalCode,
		"deployment":           v2E2EDeployment,
		"fixtureGeneration":    v2E2EFixtureGeneration,
		"command":              cmdObj,
		"briefId":              e.briefID,
		"blockId":              e.blockID,
		"serviceId":            e.serviceID,
	}
	if questionID != nil {
		scenario["questionId"] = *questionID
	}

	bearer := strings.TrimPrefix(workerBearer, "Bearer ")
	ctx, cancel := context.WithTimeout(e.t.Context(), 45*time.Second)
	defer cancel()

	agentDir := filepath.Join(e.contracts, "..", "apps", "agent")
	cmd := exec.CommandContext(ctx, "node", "node_modules/vitest/vitest.mjs", "run",
		"--project", "integration", "test/integration/v2-event-consumer-e2e.test.ts", "--reporter=verbose")
	cmd.Dir = agentDir
	cmd.Env = []string{
		"PATH=" + os.Getenv("PATH"),
		"NO_COLOR=1",
		"NODE_EXTRA_CA_CERTS=" + e.caPath,
		"V2_EVENT_CONSUMER_E2E_SCENARIO=" + string(evidenceJSON(e.t, scenario)),
		"V2_EVENT_CONSUMER_E2E_ORIGIN=" + e.server.URL,
		"V2_EVENT_CONSUMER_E2E_BEARER=" + bearer,
		"V2_EVENT_CONSUMER_E2E_INVALID_BEARER=" + v2E2EInvalidBearer,
		"V2_EVENT_CONSUMER_E2E_DB=" + e.agentPool.Config().ConnString(),
	}
	output, err := cmd.CombinedOutput()
	sanitized := strings.NewReplacer(
		v2E2EInvalidBearer, "[test credential redacted]",
		bearer, "[test credential redacted]",
		e.agentPool.Config().ConnString(), "[test database URL redacted]",
	).Replace(string(output))
	require.NoError(e.t, err, "v2 E2E worker run must pass:\n%s", sanitized)
	require.Contains(e.t, sanitized, "v2-event-consumer-e2e:verified", "v2 E2E worker test must run:\n%s", sanitized)
	return sanitized
}

func (e *v2E2EEnv) drainConsumer() int {
	e.t.Helper()
	count := 0
	for {
		claimed, err := e.consumer.ConsumeNext(e.t.Context())
		require.NoError(e.t, err)
		if !claimed {
			return count
		}
		count++
	}
}

func (e *v2E2EEnv) eventOrder(commandID uuid.UUID) []string {
	e.t.Helper()
	rows, err := e.iso.Pool.Query(e.t.Context(), `
		SELECT event_type
		FROM agent_events
		WHERE command_id = $1
		ORDER BY occurred_at,
		         CASE event_type
		             WHEN 'CommissionAnalysisStarted' THEN 0
		             WHEN 'CommissionToolCallRecorded' THEN 1
		             ELSE 2
		         END,
		         created_at,
		         id
	`, commandID)
	require.NoError(e.t, err)
	defer rows.Close()
	var types []string
	for rows.Next() {
		var typ string
		require.NoError(e.t, rows.Scan(&typ))
		types = append(types, typ)
	}
	require.NoError(e.t, rows.Err())
	return types
}

func (e *v2E2EEnv) redeliverCommandAndEvents(
	commandID uuid.UUID,
	expectedTerminalCode string,
	expectedEventCount int,
	cmdObj map[string]any,
	questionID *uuid.UUID,
) string {
	e.t.Helper()
	ctx := e.t.Context()
	_, err := e.iso.Pool.Exec(ctx, `
		UPDATE agent_commands
		SET status = 'Pending', attempts = 0, claimed_by = NULL, lease_expires_at = NULL, completed_at = NULL
		WHERE id = $1
	`, commandID)
	require.NoError(e.t, err)

	replayOut := e.runWorker("replay_only", expectedTerminalCode, cmdObj, questionID)
	require.Len(e.t, e.eventOrder(commandID), expectedEventCount, "command replay must not emit duplicate events")

	_, err = e.iso.Pool.Exec(ctx, `
		UPDATE agent_events SET status = 'Pending', available_at = clock_timestamp()
		WHERE command_id = $1
	`, commandID)
	require.NoError(e.t, err)
	require.Equal(e.t, expectedEventCount, e.drainConsumer())
	return replayOut
}

func TestV2ProducerWorkerBriefEvidenceConsumerE2E(t *testing.T) {
	if os.Getenv("BERESIN_V2_EVENT_CONSUMER_E2E") != "1" {
		t.Skip("set BERESIN_V2_EVENT_CONSUMER_E2E=1 to run the full Go producer -> worker -> private Brief read -> Go consumer E2E test")
	}
	requireEvidenceTestDatabase(t)

	t.Run("success journey from Go producer through private Brief reads to Go Draft creation and redelivery", func(t *testing.T) {
		ctx := t.Context()
		env := newV2E2EEnv(t, "e2e-v2-success")

		briefRev, serviceRev := int64(1), int64(1)
		committed, err := env.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
			Deployment:        v2E2EDeployment,
			FixtureGeneration: v2E2EFixtureGeneration,
			WorkspaceID:       env.workspaceID,
			CommissionID:      env.commissionID,
			BriefID:           env.briefID,
			BriefVersion:      briefRev,
			ServiceID:         env.serviceID,
			ServiceRevision:   serviceRev,
			SelectedSources: []commission.SourceRef{
				{Kind: "Brief", ID: env.briefID, Revision: &briefRev},
				{Kind: "ServicePolicy", ID: env.serviceID, Revision: &serviceRev},
			},
			AutonomousRoundAvailable: true,
		})
		require.NoError(t, err)

		beforeRun, err := env.store.ReadV2Analysis(ctx, env.workspaceID, env.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Queued", beforeRun.Status)
		require.Empty(t, beforeRun.ToolCalls)

		var cmdObj map[string]any
		require.NoError(t, json.Unmarshal(committed.Payload, &cmdObj))
		t.Logf("\n%s", env.runWorker("completed", "Completed", cmdObj, nil))

		eventOrder := env.eventOrder(committed.CommandID)
		require.Equal(t, []string{
			"CommissionAnalysisStarted",
			"CommissionToolCallRecorded",
			"CommissionToolCallRecorded",
			"CommissionAnalysisCompleted",
		}, eventOrder)

		require.Equal(t, 4, env.drainConsumer())

		afterRun, err := env.store.ReadV2Analysis(ctx, env.workspaceID, env.commissionID)
		require.NoError(t, err)
		require.Equal(t, committed.RunID, afterRun.ID)
		require.Equal(t, "Completed", afterRun.Status)
		require.Len(t, afterRun.ToolCalls, 2)
		for _, tc := range afterRun.ToolCalls {
			require.Equal(t, "readBriefEvidence", tc.Tool)
			require.Equal(t, "Model", tc.Origin)
			require.Equal(t, "Succeeded", tc.Status)
		}
		require.NotEmpty(t, afterRun.Recommendation)
		require.Nil(t, afterRun.Failure)

		var draftRev int32
		var draftTerms commission.DraftTerms
		var snapshotRunID uuid.UUID
		require.NoError(t, env.iso.Pool.QueryRow(ctx, `
			SELECT revision, terms, ai_snapshot_run_id FROM drafts WHERE commission_id = $1
		`, env.commissionID).Scan(&draftRev, &draftTerms, &snapshotRunID))
		require.Equal(t, int32(1), draftRev)
		require.Equal(t, committed.RunID, snapshotRunID)
		require.Equal(t, "IDR", draftTerms.Currency)
		require.NotNil(t, draftTerms.UsageRights)
		require.Equal(t, "Commercial", *draftTerms.UsageRights)
		require.NotNil(t, draftTerms.IncludedRevisions)
		require.Equal(t, int64(2), *draftTerms.IncludedRevisions)

		// Designer edits Draft, then both command and all 4 events are redelivered.
		editedScope := "Designer edited scope after E2E completion"
		editedAmount := int64(450000)
		edited, err := env.store.SaveDraft(ctx, env.workspaceID, env.commissionID, 1, commission.DraftTerms{
			Currency: "IDR", Amount: &editedAmount, Scope: &editedScope,
		}, nil)
		require.NoError(t, err)
		require.Equal(t, int32(2), edited.Revision)

		t.Logf("\n%s", env.redeliverCommandAndEvents(committed.CommandID, "Completed", 4, cmdObj, nil))

		replayedRun, err := env.store.ReadV2Analysis(ctx, env.workspaceID, env.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Completed", replayedRun.Status)
		require.Len(t, replayedRun.ToolCalls, 2)
		require.NoError(t, env.iso.Pool.QueryRow(ctx, `SELECT revision, terms FROM drafts WHERE commission_id = $1`, env.commissionID).Scan(&draftRev, &draftTerms))
		require.Equal(t, int32(2), draftRev)
		require.Equal(t, editedScope, *draftTerms.Scope)
		require.Equal(t, editedAmount, *draftTerms.Amount)

		t.Logf("E2E success+redelivery verified: command_id=%s run_id=%s workspace_id=%s commission_id=%s brief_id=%s block_id=%s events=%v before_status=%s after_status=%s draft_revision_after_replay=%d",
			committed.CommandID, committed.RunID, env.workspaceID, env.commissionID, env.briefID, env.blockID, eventOrder, beforeRun.Status, replayedRun.Status, draftRev)
	})

	t.Run("denial 401 journey preserves manual Designer Draft and zero retry spend across redelivery", func(t *testing.T) {
		ctx := t.Context()
		env := newV2E2EEnv(t, "e2e-v2-denied")

		briefRev, serviceRev := int64(1), int64(1)
		committed, err := env.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
			Deployment:        v2E2EDeployment,
			FixtureGeneration: v2E2EFixtureGeneration,
			WorkspaceID:       env.workspaceID,
			CommissionID:      env.commissionID,
			BriefID:           env.briefID,
			BriefVersion:      briefRev,
			ServiceID:         env.serviceID,
			ServiceRevision:   serviceRev,
			SelectedSources: []commission.SourceRef{
				{Kind: "Brief", ID: env.briefID, Revision: &briefRev},
			},
			AutonomousRoundAvailable: true,
		})
		require.NoError(t, err)

		manualScope := "Manual Designer Draft before denied run"
		manualAmount := int64(510000)
		_, err = env.store.SaveDraft(ctx, env.workspaceID, env.commissionID, 0, commission.DraftTerms{
			Currency: "IDR", Amount: &manualAmount, Scope: &manualScope,
		}, nil)
		require.NoError(t, err)

		var cmdObj map[string]any
		require.NoError(t, json.Unmarshal(committed.Payload, &cmdObj))
		t.Logf("\n%s", env.runWorker("denied_401", "AuthorizationDenied", cmdObj, nil))

		eventOrder := env.eventOrder(committed.CommandID)
		require.Equal(t, []string{
			"CommissionAnalysisStarted",
			"CommissionToolCallRecorded",
			"CommissionAnalysisFailed",
		}, eventOrder)

		require.Equal(t, 3, env.drainConsumer())

		afterRun, err := env.store.ReadV2Analysis(ctx, env.workspaceID, env.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Failed", afterRun.Status)
		require.NotNil(t, afterRun.Failure)
		require.Equal(t, "AuthorizationDenied", afterRun.Failure.Code)
		require.Equal(t, "Analysis could not access its inputs.", afterRun.Failure.SafeMessage)
		require.False(t, afterRun.Failure.Retryable)
		require.Len(t, afterRun.ToolCalls, 1)
		require.Equal(t, "Failed", afterRun.ToolCalls[0].Status)
		require.JSONEq(t, `{"kind":"NoResult"}`, string(afterRun.ToolCalls[0].Summary))

		t.Logf("\n%s", env.redeliverCommandAndEvents(committed.CommandID, "AuthorizationDenied", 3, cmdObj, nil))

		var draftRev int32
		var draftTerms commission.DraftTerms
		require.NoError(t, env.iso.Pool.QueryRow(ctx, `SELECT revision, terms FROM drafts WHERE commission_id = $1`, env.commissionID).Scan(&draftRev, &draftTerms))
		require.Equal(t, int32(1), draftRev)
		require.Equal(t, manualScope, *draftTerms.Scope)
		require.Equal(t, manualAmount, *draftTerms.Amount)

		t.Logf("E2E denial+redelivery verified: command_id=%s run_id=%s events=%v after_status=%s failure_code=%s manual_draft_preserved=true",
			committed.CommandID, committed.RunID, eventOrder, afterRun.Status, afterRun.Failure.Code)
	})

	t.Run("clarification journey creates single Pending Clarification and resists redelivery", func(t *testing.T) {
		ctx := t.Context()
		env := newV2E2EEnv(t, "e2e-v2-clarify")

		briefRev, serviceRev := int64(1), int64(1)
		committed, err := env.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
			Deployment:        v2E2EDeployment,
			FixtureGeneration: v2E2EFixtureGeneration,
			WorkspaceID:       env.workspaceID,
			CommissionID:      env.commissionID,
			BriefID:           env.briefID,
			BriefVersion:      briefRev,
			ServiceID:         env.serviceID,
			ServiceRevision:   serviceRev,
			SelectedSources: []commission.SourceRef{
				{Kind: "Brief", ID: env.briefID, Revision: &briefRev},
			},
			AutonomousRoundAvailable: true,
		})
		require.NoError(t, err)

		questionID := uuid.New()
		var cmdObj map[string]any
		require.NoError(t, json.Unmarshal(committed.Payload, &cmdObj))
		t.Logf("\n%s", env.runWorker("clarification", "ClarificationNeeded", cmdObj, &questionID))

		eventOrder := env.eventOrder(committed.CommandID)
		require.Equal(t, []string{
			"CommissionAnalysisStarted",
			"CommissionToolCallRecorded",
			"CommissionClarificationNeeded",
		}, eventOrder)

		require.Equal(t, 3, env.drainConsumer())

		afterRun, err := env.store.ReadV2Analysis(ctx, env.workspaceID, env.commissionID)
		require.NoError(t, err)
		require.Equal(t, "WaitingClarification", afterRun.Status)
		require.Len(t, afterRun.ToolCalls, 1)

		var clarStatus string
		var clarQuestions json.RawMessage
		require.NoError(t, env.iso.Pool.QueryRow(ctx, `
			SELECT status, questions FROM clarifications WHERE commission_id = $1
		`, env.commissionID).Scan(&clarStatus, &clarQuestions))
		require.Equal(t, "Pending", clarStatus)
		require.Contains(t, string(clarQuestions), questionID.String())

		t.Logf("\n%s", env.redeliverCommandAndEvents(committed.CommandID, "ClarificationNeeded", 3, cmdObj, &questionID))

		var clarCount, draftCount int
		require.NoError(t, env.iso.Pool.QueryRow(ctx, `
			SELECT (SELECT count(*) FROM clarifications WHERE commission_id = $1),
			       (SELECT count(*) FROM drafts WHERE commission_id = $1)
		`, env.commissionID).Scan(&clarCount, &draftCount))
		require.Equal(t, 1, clarCount)
		require.Zero(t, draftCount)

		t.Logf("E2E clarification+redelivery verified: command_id=%s run_id=%s events=%v after_status=%s clarifications=%d",
			committed.CommandID, committed.RunID, eventOrder, afterRun.Status, clarCount)
	})
}

func openE2EScopedAPIPool(t *testing.T, iso *testutil.IsolatedDB) *pgxpool.Pool {
	t.Helper()
	ctx := t.Context()
	_, err := iso.Pool.Exec(ctx, `
		DO $$
		BEGIN
			IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'beresin_api') THEN
				CREATE ROLE beresin_api;
			END IF;
		EXCEPTION WHEN duplicate_object OR unique_violation THEN
			NULL;
		END;
		$$;
		GRANT USAGE ON SCHEMA public, agent_workflow TO beresin_api;
		GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO beresin_api;
		REVOKE ALL ON public.goose_db_version FROM beresin_api;
		GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO beresin_api;
		REVOKE INSERT, UPDATE, DELETE ON public.analysis_queue_generations FROM beresin_api;
		GRANT UPDATE (fixture_generation) ON public.analysis_queue_generations TO beresin_api;
		GRANT EXECUTE ON FUNCTION public.lock_analysis_queue_generation(TEXT, BIGINT) TO beresin_api;
		REVOKE INSERT, UPDATE, DELETE ON public.brief_evidence_revisions FROM beresin_api;
		REVOKE UPDATE, DELETE ON public.agent_v2_tool_calls FROM beresin_api;
		GRANT SELECT, DELETE ON agent_workflow.processed_commands TO beresin_api;
		GRANT SELECT, INSERT, DELETE ON agent_workflow.workflow_checkpoints TO beresin_api;
	`)
	require.NoError(t, err)

	cfg, err := pgxpool.ParseConfig(iso.DatabaseURL)
	require.NoError(t, err)
	cfg.ConnConfig.RuntimeParams["role"] = "beresin_api"
	apiPool, err := pgxpool.NewWithConfig(ctx, cfg)
	require.NoError(t, err)
	t.Cleanup(apiPool.Close)

	var currentUser string
	require.NoError(t, apiPool.QueryRow(ctx, `SELECT current_user`).Scan(&currentUser))
	require.Equal(t, "beresin_api", currentUser)
	return apiPool
}
