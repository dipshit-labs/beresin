package db_test

import (
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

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

	agentPool := testutil.OpenAgentPool(t, adminPool, iso.DatabaseURL)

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
			"demo_reset_locks",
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
		// Can claim/update agent_commands.
		var claimedID uuid.UUID
		err := agentPool.QueryRow(ctx, `
			UPDATE agent_commands
			SET status = 'Claimed', attempts = attempts + 1, claimed_by = 'worker-1', lease_expires_at = now() + interval '5 minutes'
			WHERE id = $1
			RETURNING id
		`, cmdID).Scan(&claimedID)
		require.NoError(t, err)
		require.Equal(t, cmdID, claimedID)

		// Cannot insert or delete agent_commands.
		_, err = agentPool.Exec(ctx, `
			INSERT INTO agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
			VALUES ($1, 'AnalyzeCommission', $2, $3, $4, '{}'::jsonb)
		`, uuid.New(), g.runID, g.commissionID, g.workspaceID)
		requirePgErrorCode(t, err, "42501")

		_, err = agentPool.Exec(ctx, `DELETE FROM agent_commands WHERE id = $1`, cmdID)
		requirePgErrorCode(t, err, "42501")

		// Can insert agent_events.
		eventID := uuid.New()
		_, err = agentPool.Exec(ctx, `
			INSERT INTO agent_events (id, event_type, command_id, run_id, commission_id, workspace_id, payload, occurred_at)
			VALUES ($1, 'CommissionAnalysisStarted', $2, $3, $4, $5, '{}'::jsonb, now())
		`, eventID, cmdID, g.runID, g.commissionID, g.workspaceID)
		require.NoError(t, err)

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
