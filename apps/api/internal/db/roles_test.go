package db_test

import (
	"context"
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/db"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

func TestWorkerDatabaseRoleLeastPrivilege(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewMigratedDB(t)
	adminPool := iso.Pool

	g := seedMinimalCommission(t, ctx, adminPool, "role")
	briefID := uuid.New()
	cmdID := uuid.New()

	_, err := adminPool.Exec(ctx, `
		INSERT INTO briefs (id, commission_id, client_name, client_email, description)
		VALUES ($1, $2, 'Budi', 'budi@example.com', 'Butuh ilustrasi')
	`, briefID, g.commissionID)
	require.NoError(t, err)

	_, err = adminPool.Exec(ctx, `
		INSERT INTO agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
		VALUES ($1, 'AnalyzeCommission', $2, $3, $4, '{}'::jsonb)
	`, cmdID, g.runID, g.commissionID, g.workspaceID)
	require.NoError(t, err)

	agentPool := testutil.OpenAgentPool(t, iso.DatabaseURL)

	t.Run("can read approved business tables and views", func(t *testing.T) {
		approvedQueries := []string{
			"SELECT count(*) FROM workspaces",
			"SELECT count(*) FROM services",
			"SELECT count(*) FROM service_add_ons",
			"SELECT count(*) FROM service_brief_questions",
			"SELECT count(*) FROM commissions",
			"SELECT count(*) FROM clarifications",
			"SELECT count(*) FROM projects",
			"SELECT count(*) FROM holds",
			"SELECT count(*) FROM agent_runs",
			"SELECT count(*) FROM agent_briefs",
			"SELECT count(*) FROM agent_brief_attachments",
		}
		for _, q := range approvedQueries {
			var count int
			require.NoError(t, agentPool.QueryRow(ctx, q).Scan(&count), "query should succeed: %s", q)
		}
	})

	t.Run("denied reading sensitive and non-approved tables", func(t *testing.T) {
		deniedTables := []string{
			"designers",
			"designer_sessions",
			"guest_verification_tokens",
			"guest_sessions",
			"briefs",
			"file_uploads",
			"drafts",
			"proposal_versions",
			"agreements",
			"processed_events",
			"agent_v2_tool_calls",
			"demo_reset_locks",
			"workspace_default_policies",
			"service_authoring_configs",
			"service_authoring_revisions",
			"commission_service_bases",
			"run_quote_calculations",
			"run_schedule_calculations",
			"project_work_schedules",
			"workspace_calendar_items",
			"vision_inspections",
			"vision_access_handles",
			"vision_observations",
		}
		for _, tbl := range deniedTables {
			var count int
			err := agentPool.QueryRow(ctx, "SELECT count(*) FROM "+tbl).Scan(&count)
			requirePgErrorCode(t, err, "42501")
		}
	})

	t.Run("denied writing any business table", func(t *testing.T) {
		deniedWrites := []struct {
			name string
			sql  string
			args []any
		}{
			{
				name: "update workspaces",
				sql:  "UPDATE workspaces SET intake_open = FALSE WHERE id = $1",
				args: []any{g.workspaceID},
			},
			{
				name: "update commissions",
				sql:  "UPDATE commissions SET status = 'Closed' WHERE id = $1",
				args: []any{g.commissionID},
			},
			{
				name: "insert drafts",
				sql:  "INSERT INTO drafts (commission_id, terms) VALUES ($1, '{}'::jsonb)",
				args: []any{g.commissionID},
			},
			{
				name: "update agent_runs",
				sql:  "UPDATE agent_runs SET status = 'Completed' WHERE id = $1",
				args: []any{g.runID},
			},
			{
				name: "delete services",
				sql:  "DELETE FROM services WHERE id = $1",
				args: []any{g.serviceID},
			},
			{
				name: "create table in public schema",
				sql:  "CREATE TABLE public.should_fail (id INT)",
			},
		}
		for _, tc := range deniedWrites {
			_, err := agentPool.Exec(ctx, tc.sql, tc.args...)
			requirePgErrorCode(t, err, "42501")
		}
	})

	t.Run("scoped queue privileges per ADR 0005", func(t *testing.T) {
		// Can claim/update claim and status columns on agent_commands.
		var claimedID uuid.UUID
		err := agentPool.QueryRow(ctx, `
			UPDATE agent_commands
			SET status = 'Claimed',
			    attempts = attempts + 1,
			    available_at = now(),
			    claimed_by = 'worker-1',
			    lease_expires_at = now() + interval '5 minutes',
			    last_error = NULL,
			    updated_at = now(),
			    completed_at = NULL
			WHERE id = $1
			RETURNING id
		`, cmdID).Scan(&claimedID)
		require.NoError(t, err)
		require.Equal(t, cmdID, claimedID)

		// Cannot update Go-owned command columns on agent_commands.
		deniedCommandUpdates := []struct {
			name string
			sql  string
			args []any
		}{
			{
				name: "update payload",
				sql:  `UPDATE agent_commands SET payload = '{"tampered":true}'::jsonb WHERE id = $1`,
				args: []any{cmdID},
			},
			{
				name: "update command_type",
				sql:  `UPDATE agent_commands SET command_type = 'ResumeCommissionAnalysis' WHERE id = $1`,
				args: []any{cmdID},
			},
			{
				name: "update max_attempts",
				sql:  `UPDATE agent_commands SET max_attempts = 99 WHERE id = $1`,
				args: []any{cmdID},
			},
			{
				name: "update run_id",
				sql:  `UPDATE agent_commands SET run_id = $2 WHERE id = $1`,
				args: []any{cmdID, g.runID},
			},
		}
		for _, tc := range deniedCommandUpdates {
			t.Run(tc.name, func(t *testing.T) {
				_, execErr := agentPool.Exec(ctx, tc.sql, tc.args...)
				requirePgErrorCode(t, execErr, "42501")
			})
		}

		// Cannot insert or delete agent_commands.
		_, err = agentPool.Exec(ctx, `
			INSERT INTO agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
			VALUES ($1, 'AnalyzeCommission', $2, $3, $4, '{}'::jsonb)
		`, uuid.New(), g.runID, g.commissionID, g.workspaceID)
		requirePgErrorCode(t, err, "42501")

		_, err = agentPool.Exec(ctx, `DELETE FROM agent_commands WHERE id = $1`, cmdID)
		requirePgErrorCode(t, err, "42501")

		// Can insert agent_events with producer-owned columns; status defaults to Pending.
		eventID := uuid.New()
		var insertedStatus string
		err = agentPool.QueryRow(ctx, `
			INSERT INTO agent_events (id, event_type, schema_version, command_id, run_id, commission_id, workspace_id, payload, occurred_at)
			VALUES ($1, 'CommissionAnalysisStarted', 1, $2, $3, $4, $5, '{}'::jsonb, now())
			RETURNING status
		`, eventID, cmdID, g.runID, g.commissionID, g.workspaceID).Scan(&insertedStatus)
		require.NoError(t, err)
		require.Equal(t, "Pending", insertedStatus)

		// Cannot insert agent_events with explicit Go-owned queue state columns.
		deniedEventInserts := []struct {
			name string
			sql  string
		}{
			{
				name: "explicit Completed status",
				sql: `
					INSERT INTO agent_events (id, event_type, command_id, run_id, commission_id, workspace_id, payload, occurred_at, status)
					VALUES ($1, 'CommissionAnalysisStarted', $2, $3, $4, $5, '{}'::jsonb, now(), 'Completed')
				`,
			},
			{
				name: "explicit DeadLettered status",
				sql: `
					INSERT INTO agent_events (id, event_type, command_id, run_id, commission_id, workspace_id, payload, occurred_at, status)
					VALUES ($1, 'CommissionAnalysisStarted', $2, $3, $4, $5, '{}'::jsonb, now(), 'DeadLettered')
				`,
			},
			{
				name: "explicit attempts",
				sql: `
					INSERT INTO agent_events (id, event_type, command_id, run_id, commission_id, workspace_id, payload, occurred_at, attempts)
					VALUES ($1, 'CommissionAnalysisStarted', $2, $3, $4, $5, '{}'::jsonb, now(), 5)
				`,
			},
		}
		for _, tc := range deniedEventInserts {
			t.Run(tc.name, func(t *testing.T) {
				_, execErr := agentPool.Exec(ctx, tc.sql, uuid.New(), cmdID, g.runID, g.commissionID, g.workspaceID)
				requirePgErrorCode(t, execErr, "42501")
			})
		}

		// Cannot update or delete agent_events.
		_, err = agentPool.Exec(ctx, `UPDATE agent_events SET status = 'Completed' WHERE id = $1`, eventID)
		requirePgErrorCode(t, err, "42501")

		_, err = agentPool.Exec(ctx, `DELETE FROM agent_events WHERE id = $1`, eventID)
		requirePgErrorCode(t, err, "42501")
	})

	t.Run("full read/write access in agent_workflow schema", func(t *testing.T) {
		_, err := agentPool.Exec(ctx, `
			INSERT INTO agent_workflow.workflow_checkpoints (run_id, commission_id, workspace_id, status, state)
			VALUES ($1, $2, $3, 'Running', '{"step":"read_brief"}'::jsonb)
		`, g.runID, g.commissionID, g.workspaceID)
		require.NoError(t, err)

		_, err = agentPool.Exec(ctx, `
			UPDATE agent_workflow.workflow_checkpoints SET status = 'Completed' WHERE run_id = $1
		`, g.runID)
		require.NoError(t, err)

		_, err = agentPool.Exec(ctx, `
			INSERT INTO agent_workflow.processed_commands (command_id, command_type, run_id)
			VALUES ($1, 'AnalyzeCommission', $2)
		`, cmdID, g.runID)
		require.NoError(t, err)

		// Mastra storage can also create tables inside agent_workflow.
		_, err = agentPool.Exec(ctx, `CREATE TABLE agent_workflow.mastra_smoke (id TEXT PRIMARY KEY)`)
		require.NoError(t, err)
		_, err = agentPool.Exec(ctx, `DROP TABLE agent_workflow.mastra_smoke`)
		require.NoError(t, err)
	})
}

const (
	testQueueDeployment = "competition-test"
	testQueueGeneration = 3
)

func TestAnalysisQueueV2WorkerRole(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 12)
	owner := iso.Pool
	worker := testutil.OpenAgentPool(t, iso.DatabaseURL)
	g := seedMinimalCommission(t, ctx, owner, "queue-v2-worker")
	commandID, eventID, legacyCommandID := uuid.New(), uuid.New(), uuid.New()
	command, event := queueV2Example(t, iso.MigrationsDir, g, commandID, eventID)

	_, err := owner.Exec(ctx, `
		INSERT INTO analysis_queue_generations (deployment, fixture_generation)
		VALUES ($1, $2), ('other-deployment', $2)
	`, testQueueDeployment, testQueueGeneration)
	require.NoError(t, err)

	var role string
	require.NoError(t, worker.QueryRow(ctx, `SELECT current_user`).Scan(&role))
	require.Equal(t, "beresin_agent", role)

	const insertCommand = `
		INSERT INTO agent_commands
		    (id, command_type, schema_version, run_id, commission_id, workspace_id, payload, persisted_mode, deployment, fixture_generation)
		VALUES ($1, $2, 2, $3, $4, $5, $6, $7, $8, $9)
	`
	for _, tc := range []struct {
		name, commandType            string
		mode, deployment, generation any
	}{
		{"legacy resume", "ResumeCommissionAnalysis", "CommissionAgent", testQueueDeployment, testQueueGeneration},
		{"missing mode", "AnalyzeCommission", nil, testQueueDeployment, testQueueGeneration},
		{"wrong mode", "AnalyzeCommission", "SchedulingAssistant", testQueueDeployment, testQueueGeneration},
		{"missing deployment", "AnalyzeCommission", "CommissionAgent", nil, testQueueGeneration},
		{"missing generation", "AnalyzeCommission", "CommissionAgent", testQueueDeployment, nil},
		{"invalid generation", "AnalyzeCommission", "CommissionAgent", testQueueDeployment, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := owner.Exec(ctx, insertCommand, commandID, tc.commandType, g.runID, g.commissionID,
				g.workspaceID, command, tc.mode, tc.deployment, tc.generation)
			requirePgErrorCode(t, err, "23514")
		})
	}
	leakedCommand := maps.Clone(command)
	leakedInput := maps.Clone(command["input"].(map[string]any))
	leakedInput["fixtureGeneration"] = testQueueGeneration
	leakedCommand["input"] = leakedInput
	_, err = owner.Exec(ctx, insertCommand, commandID, "AnalyzeCommission", g.runID, g.commissionID,
		g.workspaceID, leakedCommand, "CommissionAgent", testQueueDeployment, testQueueGeneration)
	requirePgErrorCode(t, err, "23514")

	_, err = owner.Exec(ctx, insertCommand, commandID, "AnalyzeCommission", g.runID, g.commissionID,
		g.workspaceID, command, "CommissionAgent", testQueueDeployment, testQueueGeneration)
	require.NoError(t, err)
	_, err = owner.Exec(ctx, `
		INSERT INTO agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
		VALUES ($1, 'AnalyzeCommission', $2, $3, $4, '{"schemaVersion":1}'::jsonb)
	`, legacyCommandID, g.runID, g.commissionID, g.workspaceID)
	require.NoError(t, err)

	_, err = owner.Exec(ctx, `UPDATE agent_commands SET fixture_generation = 4 WHERE id = $1`, commandID)
	requirePgErrorCode(t, err, "23514")

	promoted := maps.Clone(command)
	promoted["commandId"] = legacyCommandID
	_, err = owner.Exec(ctx, `
		UPDATE agent_commands
		SET schema_version = 2, persisted_mode = 'CommissionAgent', deployment = $2, fixture_generation = $3, payload = $4
		WHERE id = $1
	`, legacyCommandID, testQueueDeployment, testQueueGeneration, promoted)
	requirePgErrorCode(t, err, "23514")

	var selectedID uuid.UUID
	err = worker.QueryRow(ctx, `
		UPDATE agent_commands
		SET status = 'Claimed', attempts = attempts + 1, claimed_by = 'synthetic-worker',
		    lease_expires_at = clock_timestamp() + interval '5 minutes', updated_at = now()
		WHERE id = $1 AND schema_version = 2 AND persisted_mode = 'CommissionAgent'
		    AND deployment = $2 AND fixture_generation = $3 AND status = 'Pending'
		RETURNING id
	`, commandID, testQueueDeployment, testQueueGeneration).Scan(&selectedID)
	require.NoError(t, err)
	require.Equal(t, commandID, selectedID)

	for _, column := range []string{
		"id", "command_type", "schema_version", "run_id", "commission_id",
		"workspace_id", "payload", "persisted_mode", "deployment", "fixture_generation",
	} {
		identifier := pgx.Identifier{column}.Sanitize()
		_, err = worker.Exec(ctx, "UPDATE agent_commands SET "+identifier+" = "+identifier+" WHERE id = $1", commandID)
		requirePgErrorCode(t, err, "42501")
	}
	_, err = worker.Exec(ctx, `SELECT fixture_generation FROM analysis_queue_generations`)
	requirePgErrorCode(t, err, "42501")
	_, err = worker.Exec(ctx, `UPDATE analysis_queue_generations SET fixture_generation = 4`)
	requirePgErrorCode(t, err, "42501")

	const insertEvent = `
		INSERT INTO agent_events
		    (id, event_type, schema_version, command_id, run_id, commission_id, workspace_id, payload, occurred_at, deployment, fixture_generation)
		VALUES ($1, 'CommissionAnalysisStarted', $2, $3, $4, $5, $6, $7,
		        ($7::jsonb ->> 'occurredAt')::timestamptz, $8, $9)
	`
	for _, tc := range []struct {
		name                   string
		deployment, generation any
	}{
		{"missing event deployment", nil, testQueueGeneration},
		{"other active deployment", "other-deployment", testQueueGeneration},
		{"missing event generation", testQueueDeployment, nil},
		{"wrong event generation", testQueueDeployment, testQueueGeneration + 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := worker.Exec(ctx, insertEvent, eventID, 2, commandID, g.runID, g.commissionID,
				g.workspaceID, event, tc.deployment, tc.generation)
			requirePgErrorCode(t, err, "23514")
		})
	}
	wrongInput := maps.Clone(event)
	input := maps.Clone(event["input"].(map[string]any))
	input["briefVersion"] = 2
	wrongInput["input"] = input
	_, err = worker.Exec(ctx, insertEvent, eventID, 2, commandID, g.runID, g.commissionID, g.workspaceID,
		wrongInput, testQueueDeployment, testQueueGeneration)
	requirePgErrorCode(t, err, "23514")
	wrongCommand := maps.Clone(event)
	wrongCommand["commandId"] = legacyCommandID
	_, err = worker.Exec(ctx, insertEvent, eventID, 2, legacyCommandID, g.runID, g.commissionID, g.workspaceID,
		wrongCommand, testQueueDeployment, testQueueGeneration)
	requirePgErrorCode(t, err, "23514")
	leakedEvent := maps.Clone(event)
	leakedEvent["deployment"] = testQueueDeployment
	_, err = worker.Exec(ctx, insertEvent, eventID, 2, commandID, g.runID, g.commissionID, g.workspaceID,
		leakedEvent, testQueueDeployment, testQueueGeneration)
	requirePgErrorCode(t, err, "23514")
	_, err = worker.Exec(ctx, insertEvent, eventID, 1, commandID, g.runID, g.commissionID, g.workspaceID, event, nil, nil)
	requirePgErrorCode(t, err, "23503")

	_, err = worker.Exec(ctx, insertEvent, eventID, 2, commandID, g.runID, g.commissionID, g.workspaceID,
		event, testQueueDeployment, testQueueGeneration)
	require.NoError(t, err)
	t.Run("legacy Go consumer quarantines only the v1 event", func(t *testing.T) {
		legacyEventID := uuid.New()
		_, err := worker.Exec(ctx, insertEvent, legacyEventID, 1, legacyCommandID, g.runID, g.commissionID,
			g.workspaceID, `{"occurredAt":"2027-01-04T02:00:00Z"}`, nil, nil)
		require.NoError(t, err)
		consumer, err := commission.NewEventConsumer(owner, os.DirFS(filepath.Join(iso.MigrationsDir,
			"..", "..", "contracts", "messaging", "v1", "schemas")))
		require.NoError(t, err)
		_, err = owner.Exec(ctx, `
			UPDATE agent_events
			SET schema_version = 1, command_id = $2, deployment = NULL, fixture_generation = NULL,
			    payload = '{"occurredAt":"2027-01-04T02:00:00Z"}'::jsonb
			WHERE id = $1
		`, eventID, legacyCommandID)
		requirePgErrorCode(t, err, "23514")
		reclassified := maps.Clone(event)
		reclassified["eventId"] = legacyEventID
		_, err = owner.Exec(ctx, `
			UPDATE agent_events
			SET schema_version = 2, command_id = $2, deployment = $3, fixture_generation = $4, payload = $5
			WHERE id = $1
		`, legacyEventID, commandID, testQueueDeployment, testQueueGeneration, reclassified)
		requirePgErrorCode(t, err, "23514")

		// The v2 fixture is older than the malformed v1 record. Only the v1 record is quarantined.
		consumed, err := consumer.ConsumeNext(ctx)
		require.NoError(t, err)
		require.True(t, consumed)
		consumed, err = consumer.ConsumeNext(ctx)
		require.NoError(t, err)
		require.False(t, consumed)
		var legacyStatus string
		require.NoError(t, owner.QueryRow(ctx, `SELECT status FROM agent_events WHERE id = $1`, legacyEventID).Scan(&legacyStatus))
		require.Equal(t, "DeadLettered", legacyStatus)
	})

	// A retired generation cannot publish even with the same invocation and fixture IDs.
	_, err = owner.Exec(ctx, `UPDATE analysis_queue_generations SET fixture_generation = 4 WHERE deployment = $1`, testQueueDeployment)
	require.NoError(t, err)
	lateEventID := uuid.New()
	lateEvent := maps.Clone(event)
	lateEvent["eventId"] = lateEventID
	_, err = worker.Exec(ctx, insertEvent, lateEventID, 2, commandID, g.runID, g.commissionID, g.workspaceID,
		lateEvent, testQueueDeployment, testQueueGeneration)
	requirePgErrorCode(t, err, "23514")

	_, err = owner.Exec(ctx, `
		UPDATE analysis_queue_generations SET fixture_generation = $2 WHERE deployment = $1
	`, testQueueDeployment, testQueueGeneration)
	requirePgErrorCode(t, err, "23514")

	t.Run("downgrade preserves bound command and event", func(t *testing.T) {
		// Exercise the downgrade check for queue data independently of registered generations.
		_, err := owner.Exec(ctx, `DELETE FROM analysis_queue_generations`)
		require.NoError(t, err)
		requirePgErrorCode(t, db.MigrateDown(ctx, iso.DatabaseURL, iso.MigrationsDir), "23514")

		var preserved bool
		require.NoError(t, owner.QueryRow(ctx, `
		SELECT c.payload = $3::jsonb AND e.payload = $4::jsonb
		   AND c.persisted_mode = 'CommissionAgent' AND c.schema_version = 2 AND e.schema_version = 2
		   AND c.deployment = e.deployment AND c.fixture_generation = e.fixture_generation
		   AND e.status = 'Pending'
		FROM agent_commands c JOIN agent_events e ON e.command_id = c.id
		WHERE c.id = $1 AND e.id = $2
	`, commandID, eventID, command, event).Scan(&preserved))
		require.True(t, preserved)
	})
}

func TestAnalysisQueueV2GenerationGuardSerializesReset(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewMigratedDB(t)
	owner := iso.Pool
	worker := testutil.OpenAgentPool(t, iso.DatabaseURL)
	const guard = `SELECT public.lock_analysis_queue_generation($1, $2)`
	const resetLock = `SELECT fixture_generation FROM public.analysis_queue_generations WHERE deployment = $1 FOR UPDATE`

	_, err := owner.Exec(ctx, `
		INSERT INTO analysis_queue_generations (deployment, fixture_generation) VALUES ($1, $2)
	`, testQueueDeployment, testQueueGeneration)
	require.NoError(t, err)

	for _, values := range [][2]any{{nil, testQueueGeneration}, {testQueueDeployment, nil}, {"other-deployment", testQueueGeneration}} {
		var active bool
		require.NoError(t, worker.QueryRow(ctx, guard, values[:]...).Scan(&active))
		require.False(t, active)
	}

	admission, err := worker.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = admission.Rollback(ctx) }()
	var active bool
	require.NoError(t, admission.QueryRow(ctx, guard, testQueueDeployment, testQueueGeneration).Scan(&active))
	require.True(t, active)

	var generation int64
	err = owner.QueryRow(ctx, resetLock+" NOWAIT", testQueueDeployment).Scan(&generation)
	requirePgErrorCode(t, err, "55P03")
	require.NoError(t, admission.Commit(ctx))

	reset, err := owner.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = reset.Rollback(ctx) }()
	require.NoError(t, reset.QueryRow(ctx, resetLock, testQueueDeployment).Scan(&generation))
	require.EqualValues(t, testQueueGeneration, generation)
	_, err = reset.Exec(ctx, `
		UPDATE analysis_queue_generations SET fixture_generation = $2 WHERE deployment = $1
	`, testQueueDeployment, testQueueGeneration+1)
	require.NoError(t, err)

	waiting, err := worker.Acquire(ctx)
	require.NoError(t, err)
	defer waiting.Release()
	pid := waiting.Conn().PgConn().PID()
	type guardResult struct {
		active bool
		err    error
	}
	results := make(chan guardResult, 1)
	waitCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	go func() {
		defer close(results)
		var result guardResult
		result.err = waiting.QueryRow(waitCtx, guard, testQueueDeployment, testQueueGeneration).Scan(&result.active)
		results <- result
	}()
	defer func() {
		cancel()
		// Ensure the query has returned before releasing its connection on failure.
		for range results {
		}
	}()
	require.EventuallyWithT(t, func(c *assert.CollectT) {
		var blocked bool
		err := owner.QueryRow(ctx, `SELECT cardinality(pg_blocking_pids($1)) > 0`, pid).Scan(&blocked)
		require.NoError(c, err)
		require.True(c, blocked, "admission should wait on the reset transaction")
	}, 4*time.Second, 10*time.Millisecond)
	require.NoError(t, reset.Commit(ctx))
	result := <-results
	require.NoError(t, result.err)
	require.False(t, result.active, "the waiting admission must recheck the generation after reset")

	require.NoError(t, worker.QueryRow(ctx, guard, testQueueDeployment, testQueueGeneration+1).Scan(&active))
	require.True(t, active)
}

func queueV2Example(t *testing.T, migrationsDir string, g minimalGraph, commandID, eventID uuid.UUID) (map[string]any, map[string]any) {
	t.Helper()

	source, err := os.ReadFile(filepath.Join(migrationsDir, "..", "..", "contracts", "handoff", "v2", "example-handoff.json"))
	require.NoError(t, err)
	var example struct {
		Command map[string]any
		Events  []map[string]any
	}
	require.NoError(t, json.Unmarshal(source, &example))
	require.NotEmpty(t, example.Events)
	event := example.Events[0]
	for _, message := range []map[string]any{example.Command, event} {
		message["commandId"] = commandID
		input, ok := message["input"].(map[string]any)
		require.True(t, ok)
		input["runId"] = g.runID
		input["commissionId"] = g.commissionID
		input["workspaceId"] = g.workspaceID
	}
	event["eventId"] = eventID
	return example.Command, event
}
