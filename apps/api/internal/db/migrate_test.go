package db_test

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/db"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

type minimalGraph struct {
	designerID   uuid.UUID
	workspaceID  uuid.UUID
	serviceID    uuid.UUID
	commissionID uuid.UUID
	runID        uuid.UUID
}

func seedMinimalCommission(t *testing.T, ctx context.Context, pool *pgxpool.Pool, slugPrefix string) minimalGraph {
	t.Helper()

	g := minimalGraph{
		designerID:   uuid.New(),
		workspaceID:  uuid.New(),
		serviceID:    uuid.New(),
		commissionID: uuid.New(),
		runID:        uuid.New(),
	}

	_, err := pool.Exec(ctx, `
		INSERT INTO designers (id, email, password_hash)
		VALUES ($1, $2, 'argon2id$stub')
	`, g.designerID, slugPrefix+"@example.com")
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO workspaces (id, designer_id, designer_slug, working_hours)
		VALUES ($1, $2, $3, '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]'::jsonb)
	`, g.workspaceID, g.designerID, slugPrefix+"-studio")
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO services (
			id, workspace_id, slug, title, description, base_price,
			estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount,
			policy_source
		) VALUES ($1, $2, 'avatar', 'Avatar', 'Desc', 350000, 5, 'fixed', 200000, 'workspaceDefault')
	`, g.serviceID, g.workspaceID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
		VALUES ($1, $2, $3, 'Avatar', 'Open')
	`, g.commissionID, g.workspaceID, g.serviceID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
		VALUES ($1, $2, $3, 1, 'Queued')
	`, g.runID, g.commissionID, g.workspaceID)
	require.NoError(t, err)

	return g
}

func TestServiceRevisionRollbackAlwaysRejected(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 14)
	requirePgErrorCode(t, db.MigrateDown(ctx, iso.DatabaseURL, iso.MigrationsDir), "23514")

	g := seedMinimalCommission(t, ctx, iso.Pool, "service-revision-guard")
	var revision int64
	require.NoError(t, iso.Pool.QueryRow(ctx, "UPDATE services SET title = 'Updated' WHERE id = $1 RETURNING revision", g.serviceID).Scan(&revision))
	require.Equal(t, int64(2), revision)
	requirePgErrorCode(t, db.MigrateDownToZero(ctx, iso.DatabaseURL, iso.MigrationsDir), "23514")
	require.NoError(t, iso.Pool.QueryRow(ctx, "SELECT revision FROM services WHERE id = $1", g.serviceID).Scan(&revision))
	require.Equal(t, int64(2), revision)
}

func TestV2ToolCallActivityMigrationAndRollbackGuard(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 15)

	// Empty table rolls back cleanly from 15 to 14 and re-applies cleanly.
	require.NoError(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 14))
	testutil.MigrateUpTo(t, iso, 15)

	g := seedMinimalCommission(t, ctx, iso.Pool, "v2-tool-activity-mig")
	v1CmdID := uuid.New()
	v2CmdID := uuid.New()
	_, err := iso.Pool.Exec(ctx, `
		INSERT INTO analysis_queue_generations (deployment, fixture_generation)
		VALUES ('mig-v2-deploy', 1)
	`)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id, payload)
		VALUES ($1, 'AnalyzeCommission', 1, $2, $3, $4, '{"schemaVersion":1}'::jsonb)
	`, v1CmdID, g.runID, g.commissionID, g.workspaceID)
	require.NoError(t, err)

	v2Payload := map[string]any{
		"schemaVersion": 2,
		"commandId":     v2CmdID,
		"input": map[string]any{
			"workspaceId":              g.workspaceID,
			"commissionId":             g.commissionID,
			"runId":                    g.runID,
			"briefVersion":             1,
			"serviceId":                g.serviceID,
			"serviceRevision":          1,
			"replies":                  []any{},
			"instructionRefs":          []any{},
			"selectedSources":          []any{},
			"autonomousRoundAvailable": true,
		},
	}
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO agent_commands (
			id, command_type, schema_version, run_id, commission_id, workspace_id,
			payload, persisted_mode, deployment, fixture_generation
		)
		VALUES ($1, 'AnalyzeCommission', 2, $2, $3, $4, $5, 'CommissionAgent', 'mig-v2-deploy', 1)
	`, v2CmdID, g.runID, g.commissionID, g.workspaceID, v2Payload)
	require.NoError(t, err)

	// Rejects referencing a v1 command via composite (command_id, schema_version = 2) FK.
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO agent_v2_tool_calls (id, run_id, command_id, sequence, tool, origin, status, duration_ms, summary, warnings, recorded_at)
		VALUES ($1, $2, $3, 1, 'readBriefEvidence', 'Model', 'Succeeded', 12, '{"kind":"SourceRead","recordCount":1}'::jsonb, '[]'::jsonb, now())
	`, uuid.New(), g.runID, v1CmdID)
	requirePgErrorCode(t, err, "23503")

	// Rejects private queue metadata keys inside summary JSON.
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO agent_v2_tool_calls (id, run_id, command_id, sequence, tool, origin, status, duration_ms, summary, warnings, recorded_at)
		VALUES ($1, $2, $3, 1, 'readBriefEvidence', 'Model', 'Succeeded', 12, '{"kind":"SourceRead","deployment":"mig-v2-deploy"}'::jsonb, '[]'::jsonb, now())
	`, uuid.New(), g.runID, v2CmdID)
	requirePgErrorCode(t, err, "23514")

	// Valid v2 tool call inserts cleanly and blocks rollback to preserve activity data.
	toolID := uuid.New()
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO agent_v2_tool_calls (id, run_id, command_id, sequence, tool, origin, status, duration_ms, summary, warnings, recorded_at)
		VALUES ($1, $2, $3, 1, 'readBriefEvidence', 'Model', 'Succeeded', 18, '{"kind":"SourceRead","recordCount":1}'::jsonb, '[]'::jsonb, now())
	`, toolID, g.runID, v2CmdID)
	require.NoError(t, err)

	requirePgErrorCode(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 14), "23514")

	var preserved int
	require.NoError(t, iso.Pool.QueryRow(ctx, `SELECT count(*) FROM agent_v2_tool_calls WHERE id = $1`, toolID).Scan(&preserved))
	require.Equal(t, 1, preserved)
}

func TestServiceAuthoringV2MigrationAndRollbackGuard(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 16)

	// Empty v2 Service authoring tables roll back cleanly from 16 to 15 and re-apply cleanly.
	require.NoError(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 15))
	testutil.MigrateUpTo(t, iso, 16)

	// Existing v1 rows stay intact and archiving a Service does not increment revision.
	g := seedMinimalCommission(t, ctx, iso.Pool, "svc-authoring-v2-mig")
	var rev int64
	require.NoError(t, iso.Pool.QueryRow(ctx, `UPDATE services SET archived_at = now(), updated_at = now() WHERE id = $1 RETURNING revision`, g.serviceID).Scan(&rev))
	require.Equal(t, int64(1), rev, "archiving a Service must not increment serviceRevision")

	// v1 Workspace default updates still advance archived inherited v1 Services so pending
	// v2 analysis runs reading live workspaces.default_policy_* settle as StaleInput.
	_, err := iso.Pool.Exec(ctx, `UPDATE workspaces SET default_policy_included_revisions = 4 WHERE id = $1`, g.workspaceID)
	require.NoError(t, err)
	require.NoError(t, iso.Pool.QueryRow(ctx, `SELECT revision FROM services WHERE id = $1`, g.serviceID).Scan(&rev))
	require.Equal(t, int64(2), rev, "v1 Workspace default update must still advance archived inherited v1 Services")

	// SQL 3-valued logic guard: v1 rows must still reject NULL commercial_usage_fee_type or NULL policy_source.
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO services (
			id, workspace_id, authoring_schema_version, slug, title, description, base_price,
			estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount, policy_source
		) VALUES ($1, $2, 1, 'v1-null-fee', 'Null Fee', 'Desc', 100000, 3, NULL, NULL, 'workspaceDefault')
	`, uuid.New(), g.workspaceID)
	requirePgErrorCode(t, err, "23514")

	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO services (
			id, workspace_id, authoring_schema_version, slug, title, description, base_price,
			estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount, policy_source
		) VALUES ($1, $2, 1, 'v1-null-policy', 'Null Policy', 'Desc', 100000, 3, 'fixed', 50000, NULL)
	`, uuid.New(), g.workspaceID)
	requirePgErrorCode(t, err, "23514")

	// Insert v2 Workspace default policy and v2 Service with immutable snapshot + Commission basis.
	policyID := uuid.New()
	v2ServiceID := uuid.New()
	v2CommissionID := uuid.New()

	var policyRev int64
	require.NoError(t, iso.Pool.QueryRow(ctx, `
		INSERT INTO workspace_default_policies (
			workspace_id, policy_id, public_designer_name, included_revision_count,
			offered_usage_rights, terms_document, private_policy_guidance
		) VALUES ($1, $2, 'Raka Studio', 2, 'Personal use.', '{}'::jsonb, NULL)
		RETURNING policy_revision
	`, g.workspaceID, policyID).Scan(&policyRev))
	require.Equal(t, int64(1), policyRev)

	// Trigger rejects policy_id mutation and monotonically bumps policy_revision.
	_, err = iso.Pool.Exec(ctx, `UPDATE workspace_default_policies SET policy_id = $2 WHERE workspace_id = $1`, g.workspaceID, uuid.New())
	requirePgErrorCode(t, err, "23514")

	require.NoError(t, iso.Pool.QueryRow(ctx, `
		INSERT INTO services (
			id, workspace_id, authoring_schema_version, slug, title, description,
			intake_open, base_price
		) VALUES ($1, $2, 2, 'character-v2', 'Character V2', 'Structured service.', TRUE, 500000)
		RETURNING revision
	`, v2ServiceID, g.workspaceID).Scan(&rev))
	require.Equal(t, int64(1), rev)

	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO service_authoring_configs (
			service_id, workspace_id, base_estimated_turnaround_working_days, service_override_policy_revision,
			inherit_included_revision_count, inherit_offered_usage_rights,
			inherit_terms_document, inherit_private_policy_guidance,
			add_on_groups, policy_configuration, service_agent_guidance, request_form_config
		) VALUES ($1, $2, 5, 0, TRUE, TRUE, TRUE, TRUE, '[]'::jsonb, '{}'::jsonb, NULL, '{}'::jsonb)
	`, v2ServiceID, g.workspaceID)
	require.NoError(t, err)

	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO service_authoring_revisions (
			service_id, service_revision, workspace_id, slug, name, summary,
			service_intake_open, public_designer_name, base_price_currency, base_price_amount,
			base_estimated_turnaround_working_days, pricing_basis, policy_configuration,
			effective_policy, service_agent_guidance, request_form
		) VALUES (
			$1, 1, $2, 'character-v2', 'Character V2', 'Structured service.',
			TRUE, 'Raka Studio', 'IDR', 500000, 5, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, NULL, '{}'::jsonb
		)
	`, v2ServiceID, g.workspaceID)
	require.NoError(t, err)

	// Revision snapshots are immutable.
	_, err = iso.Pool.Exec(ctx, `UPDATE service_authoring_revisions SET name = 'Mutated' WHERE service_id = $1 AND service_revision = 1`, v2ServiceID)
	requirePgErrorCode(t, err, "23514")

	// Commission submitted basis is immutable.
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
		VALUES ($1, $2, $3, 'Character V2', 'Open')
	`, v2CommissionID, g.workspaceID, v2ServiceID)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO commission_service_bases (commission_id, workspace_id, service_id, submitted_service_revision, active_service_revision)
		VALUES ($1, $2, $3, 1, 1)
	`, v2CommissionID, g.workspaceID, v2ServiceID)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `UPDATE commission_service_bases SET submitted_service_revision = 2 WHERE commission_id = $1`, v2CommissionID)
	requirePgErrorCode(t, err, "23514")

	// Rollback must be blocked while v2 authoring data exists.
	requirePgErrorCode(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 15), "23514")

	var preserved int
	require.NoError(t, iso.Pool.QueryRow(ctx, `SELECT count(*) FROM service_authoring_revisions WHERE service_id = $1`, v2ServiceID).Scan(&preserved))
	require.Equal(t, 1, preserved)
}

func TestMigrationsUpDownAndConstraints(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)

	// Clean up from empty database, roll down, and re-apply cleanly.
	require.Equal(t, filepath.Join("database", "migrations"), filepath.Join(filepath.Base(filepath.Dir(iso.MigrationsDir)), filepath.Base(iso.MigrationsDir)))
	testutil.MigrateUpTo(t, iso, 13)
	require.NoError(t, db.MigrateDownToZero(ctx, iso.DatabaseURL, iso.MigrationsDir))
	require.NoError(t, db.MigrateUp(ctx, iso.DatabaseURL, iso.MigrationsDir))

	pool := iso.Pool
	g := seedMinimalCommission(t, ctx, pool, "constraints")
	proposal1ID := uuid.New()
	proposal2ID := uuid.New()
	agreementID := uuid.New()
	projectID := uuid.New()

	// Rush fee CHECK must reject NULL-evaluated combinations (fee value without rush_fee_type).
	badRushCases := []struct {
		slug        string
		amount      any
		basisPoints any
	}{
		{slug: "bad-rush-amount", amount: 10, basisPoints: nil},
		{slug: "bad-rush-bps", amount: nil, basisPoints: 500},
	}
	for _, tc := range badRushCases {
		_, err := pool.Exec(ctx, `
			INSERT INTO services (
				id, workspace_id, slug, title, description, base_price,
				estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount,
				rush_fee_type, rush_fee_amount, rush_fee_basis_points, policy_source
			) VALUES ($1, $2, $3, 'Bad Rush', 'Desc', 100000, 3, 'fixed', 50000, NULL, $4, $5, 'workspaceDefault')
		`, uuid.New(), g.workspaceID, tc.slug, tc.amount, tc.basisPoints)
		requirePgErrorCode(t, err, "23514")
	}

	// Invalid Commission lifecycle status must be rejected.
	_, err := pool.Exec(ctx, `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
		VALUES ($1, $2, $3, 'Avatar', 'In Progress')
	`, uuid.New(), g.workspaceID, g.serviceID)
	requirePgErrorCode(t, err, "23514")

	// Invalid Agent run status must be rejected.
	_, err = pool.Exec(ctx, `
		INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
		VALUES ($1, $2, $3, 1, 'Open')
	`, uuid.New(), g.commissionID, g.workspaceID)
	requirePgErrorCode(t, err, "23514")

	// Non-sample file uploads cannot be marked public.
	_, err = pool.Exec(ctx, `
		INSERT INTO file_uploads (id, workspace_id, scope, is_public, file_name, content_type, size_bytes, storage_key)
		VALUES ($1, $2, 'brief_attachment', TRUE, 'ref.png', 'image/png', 1024, 'briefs/public-illegal.png')
	`, uuid.New(), g.workspaceID)
	requirePgErrorCode(t, err, "23514")

	// Bypassed Clarification cannot also contain Client answers.
	_, err = pool.Exec(ctx, `
		INSERT INTO clarifications (id, commission_id, run_id, status, questions, answers, answered_at, bypassed_at)
		VALUES ($1, $2, $3, 'Bypassed', '[{"questionId":"70000000-0000-4000-8000-000000000001","topic":"UsageRights","question":"Q?"}]'::jsonb, '[{"questionId":"70000000-0000-4000-8000-000000000001","answer":"A"}]'::jsonb, now(), now())
	`, uuid.New(), g.commissionID, g.runID)
	requirePgErrorCode(t, err, "23514")

	// Single Clarification round per Commission.
	_, err = pool.Exec(ctx, `
		INSERT INTO clarifications (id, commission_id, run_id, status, questions)
		VALUES ($1, $2, $3, 'Pending', '[{"questionId":"70000000-0000-4000-8000-000000000001","topic":"UsageRights","question":"Personal atau komersial?"}]'::jsonb)
	`, uuid.New(), g.commissionID, g.runID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO clarifications (id, commission_id, run_id, status, questions)
		VALUES ($1, $2, $3, 'Pending', '[{"questionId":"70000000-0000-4000-8000-000000000002","topic":"Scope","question":"Berapa karakter?"}]'::jsonb)
	`, uuid.New(), g.commissionID, g.runID)
	requirePgErrorCode(t, err, "23505")

	// At most one Valid Proposal Version per Commission.
	termsJSON := `{"amount":350000,"currency":"IDR","scope":"Avatar","usageRights":"Personal","includedRevisions":2,"deliverables":["PNG"],"milestoneLabels":["Sketsa"],"terms":"Standar","startDate":"2027-01-05","deliveryDate":"2027-01-12"}`
	_, err = pool.Exec(ctx, `
		INSERT INTO proposal_versions (id, commission_id, version, status, terms, expires_at)
		VALUES ($1, $2, 1, 'Valid', $3::jsonb, now() + interval '72 hours')
	`, proposal1ID, g.commissionID, termsJSON)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO proposal_versions (id, commission_id, version, status, terms, expires_at)
		VALUES ($1, $2, 2, 'Valid', $3::jsonb, now() + interval '72 hours')
	`, proposal2ID, g.commissionID, termsJSON)
	requirePgErrorCode(t, err, "23505")

	// Single Hold per Commission.
	_, err = pool.Exec(ctx, `
		INSERT INTO holds (id, commission_id, workspace_id, proposal_version_id, status, start_date, delivery_date, expires_at)
		VALUES ($1, $2, $3, $4, 'Active', '2027-01-05', '2027-01-12', now() + interval '72 hours')
	`, uuid.New(), g.commissionID, g.workspaceID, proposal1ID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO holds (id, commission_id, workspace_id, proposal_version_id, status, start_date, delivery_date, expires_at)
		VALUES ($1, $2, $3, $4, 'Active', '2027-01-06', '2027-01-13', now() + interval '72 hours')
	`, uuid.New(), g.commissionID, g.workspaceID, proposal1ID)
	requirePgErrorCode(t, err, "23505")

	// Accept proposal -> create Agreement -> create Project -> test constraints.
	_, err = pool.Exec(ctx, `UPDATE proposal_versions SET status = 'Accepted' WHERE id = $1`, proposal1ID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO agreements (id, commission_id, proposal_version_id, terms)
		VALUES ($1, $2, $3, $4::jsonb)
	`, agreementID, g.commissionID, proposal1ID, termsJSON)
	require.NoError(t, err)

	// Invalid Project status must be rejected.
	_, err = pool.Exec(ctx, `
		INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms)
		VALUES ($1, $2, $3, $4, 'Open', $5::jsonb)
	`, uuid.New(), g.commissionID, g.workspaceID, agreementID, termsJSON)
	requirePgErrorCode(t, err, "23514")

	// Project with start_date but NULL delivery_date must be rejected (OfferTerms dependentRequired).
	_, err = pool.Exec(ctx, `
		INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms, start_date, delivery_date)
		VALUES ($1, $2, $3, $4, 'To Do', $5::jsonb, '2027-01-05', NULL)
	`, uuid.New(), g.commissionID, g.workspaceID, agreementID, termsJSON)
	requirePgErrorCode(t, err, "23514")

	// Valid Project status ('To Do').
	_, err = pool.Exec(ctx, `
		INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms, start_date, delivery_date)
		VALUES ($1, $2, $3, $4, 'To Do', $5::jsonb, '2027-01-05', '2027-01-12')
	`, projectID, g.commissionID, g.workspaceID, agreementID, termsJSON)
	require.NoError(t, err)

	// Partial unique index: at most one Pending Change Offer per Project.
	changeOffer1ID := uuid.New()
	_, err = pool.Exec(ctx, `
		INSERT INTO change_offers (id, project_id, status, proposed_terms)
		VALUES ($1, $2, 'Pending', '{"amount":450000}'::jsonb)
	`, changeOffer1ID, projectID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO change_offers (id, project_id, status, proposed_terms)
		VALUES ($1, $2, 'Pending', '{"amount":500000}'::jsonb)
	`, uuid.New(), projectID)
	requirePgErrorCode(t, err, "23505")

	// Once first Change Offer is Declined, a new Pending Change Offer succeeds.
	_, err = pool.Exec(ctx, `
		UPDATE change_offers SET status = 'Declined', decided_at = now() WHERE id = $1
	`, changeOffer1ID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO change_offers (id, project_id, status, proposed_terms)
		VALUES ($1, $2, 'Pending', '{"amount":500000}'::jsonb)
	`, uuid.New(), projectID)
	require.NoError(t, err)

	// Invalid Milestone status must be rejected.
	_, err = pool.Exec(ctx, `
		INSERT INTO milestones (id, project_id, label, status, position)
		VALUES ($1, $2, 'Sketsa', 'To Do', 0)
	`, uuid.New(), projectID)
	requirePgErrorCode(t, err, "23514")

	// Valid Milestone status.
	_, err = pool.Exec(ctx, `
		INSERT INTO milestones (id, project_id, label, status, position)
		VALUES ($1, $2, 'Sketsa', 'Pending', 0)
	`, uuid.New(), projectID)
	require.NoError(t, err)
}

func TestPostgresQueueSkipLockedAndProcessedDeduplication(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewMigratedDB(t)
	pool := iso.Pool

	g := seedMinimalCommission(t, ctx, pool, "queue")
	cmd1ID := uuid.New()
	cmd2ID := uuid.New()
	eventID := uuid.New()

	// Enqueue two commands.
	for _, cmdID := range []uuid.UUID{cmd1ID, cmd2ID} {
		_, err := pool.Exec(ctx, `
			INSERT INTO agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
			VALUES ($1, 'AnalyzeCommission', $2, $3, $4, '{}'::jsonb)
		`, cmdID, g.runID, g.commissionID, g.workspaceID)
		require.NoError(t, err)
	}

	// Two concurrent transactions claiming with FOR UPDATE SKIP LOCKED must receive distinct rows.
	tx1, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx1.Rollback(ctx) }()

	tx2, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx2.Rollback(ctx) }()

	const claimQuery = `
		SELECT id FROM agent_commands
		WHERE status = 'Pending' AND available_at <= now()
		ORDER BY created_at, id
		FOR UPDATE SKIP LOCKED
		LIMIT 1
	`

	var claimed1, claimed2 uuid.UUID
	require.NoError(t, tx1.QueryRow(ctx, claimQuery).Scan(&claimed1))
	require.NoError(t, tx2.QueryRow(ctx, claimQuery).Scan(&claimed2))
	require.NotEqual(t, claimed1, claimed2)

	require.NoError(t, tx1.Commit(ctx))
	require.NoError(t, tx2.Commit(ctx))

	// Processed message deduplication rejects duplicate event IDs and command IDs.
	_, err = pool.Exec(ctx, `
		INSERT INTO processed_events (event_id, event_type, commission_id, run_id)
		VALUES ($1, 'CommissionAnalysisStarted', $2, $3)
	`, eventID, g.commissionID, g.runID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO processed_events (event_id, event_type, commission_id, run_id)
		VALUES ($1, 'CommissionAnalysisStarted', $2, $3)
	`, eventID, g.commissionID, g.runID)
	requirePgErrorCode(t, err, "23505")

	_, err = pool.Exec(ctx, `
		INSERT INTO agent_workflow.processed_commands (command_id, command_type, run_id)
		VALUES ($1, 'AnalyzeCommission', $2)
	`, cmd1ID, g.runID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO agent_workflow.processed_commands (command_id, command_type, run_id)
		VALUES ($1, 'AnalyzeCommission', $2)
	`, cmd1ID, g.runID)
	requirePgErrorCode(t, err, "23505")
}

func TestMigrationsSessionAdvisoryLock(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)

	// Hold goose's PostgreSQL session advisory lock on a separate connection; MigrateUp must block until canceled.
	lockConn, err := pgx.Connect(ctx, iso.DatabaseURL)
	require.NoError(t, err)
	defer func() { _ = lockConn.Close(context.Background()) }()

	var acquired bool
	require.NoError(t, lockConn.QueryRow(ctx, `SELECT pg_try_advisory_lock($1)`, lock.DefaultLockID).Scan(&acquired))
	require.True(t, acquired)

	blockedCtx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	err = db.MigrateUp(blockedCtx, iso.DatabaseURL, iso.MigrationsDir)
	require.Error(t, err, "MigrateUp should wait on PostgreSQL session advisory lock")

	// Release lock and confirm concurrent MigrateUp callers serialize cleanly.
	var unlocked bool
	require.NoError(t, lockConn.QueryRow(ctx, `SELECT pg_advisory_unlock($1)`, lock.DefaultLockID).Scan(&unlocked))
	require.True(t, unlocked)

	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for range 2 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs <- db.MigrateUp(ctx, iso.DatabaseURL, iso.MigrationsDir)
		}()
	}
	wg.Wait()
	close(errs)
	for runErr := range errs {
		require.NoError(t, runErr)
	}
}

func TestMigrationsPreservePublicPrivileges(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)

	// Unrelated PUBLIC grants on pre-existing tables must survive migration Up and Down.
	_, err := iso.Pool.Exec(ctx, `CREATE TABLE public.preexisting_public_check (id INT)`)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `GRANT SELECT ON public.preexisting_public_check TO PUBLIC`)
	require.NoError(t, err)

	testutil.MigrateUpTo(t, iso, 13)

	var hasPublicSelect bool
	require.NoError(t, iso.Pool.QueryRow(ctx, `SELECT has_table_privilege('public', 'public.preexisting_public_check', 'SELECT')`).Scan(&hasPublicSelect))
	require.True(t, hasPublicSelect, "migration Up must not strip unrelated PUBLIC grants")

	require.NoError(t, db.MigrateDownToZero(ctx, iso.DatabaseURL, iso.MigrationsDir))
	require.NoError(t, iso.Pool.QueryRow(ctx, `SELECT has_table_privilege('public', 'public.preexisting_public_check', 'SELECT')`).Scan(&hasPublicSelect))
	require.True(t, hasPublicSelect, "migration Down must preserve unrelated PUBLIC grants")
}

func TestMigration00007DownGuardProtectsCleanupLedger(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 7)
	pool := iso.Pool

	designerID := uuid.New()
	workspaceID := uuid.New()
	retiredGen := uuid.New()
	activeGen := uuid.New()

	_, err := pool.Exec(ctx, `INSERT INTO designers (id, email, password_hash, is_demo_locked) VALUES ($1, 'rollback-demo@example.com', 'hash', TRUE)`, designerID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `
		INSERT INTO workspaces (id, designer_id, designer_slug, is_demo, working_hours, demo_storage_generation)
		VALUES ($1, $2, 'rollback-demo', TRUE, '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]'::jsonb, $3)
	`, workspaceID, designerID, activeGen)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `
		INSERT INTO public.demo_storage_cleanup (workspace_id, generation, public_bucket, private_bucket)
		VALUES ($1, $2, TRUE, TRUE)
	`, workspaceID, retiredGen)
	require.NoError(t, err)

	// Rolling back migration 00007 must fail while pending retired generations remain.
	err = migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 6)
	requirePgErrorCode(t, err, "23514")

	var pending int
	require.NoError(t, pool.QueryRow(ctx, `SELECT count(*) FROM public.demo_storage_cleanup WHERE workspace_id = $1 AND generation = $2`,
		workspaceID, retiredGen).Scan(&pending))
	require.Equal(t, 1, pending, "failed rollback must leave pending cleanup ledger rows intact")

	// Draining the ledger allows rollback and re-application to succeed cleanly.
	_, err = pool.Exec(ctx, `DELETE FROM public.demo_storage_cleanup WHERE workspace_id = $1`, workspaceID)
	require.NoError(t, err)
	require.NoError(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 6))
	require.NoError(t, db.MigrateUp(ctx, iso.DatabaseURL, iso.MigrationsDir))
}

func TestAccountEntryMigrationRejectsRollbackWithStoredData(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name   string
		insert string
		check  string
	}{
		{
			name:   "Account email",
			insert: `UPDATE accounts SET email = 'rollback@example.com' WHERE id = $1`,
			check:  `SELECT EXISTS (SELECT 1 FROM accounts WHERE id = $1 AND email = 'rollback@example.com')`,
		},
		{
			name:   "password method",
			insert: `INSERT INTO account_password_methods (account_id, password_hash) VALUES ($1, 'fixture-hash')`,
			check:  `SELECT EXISTS (SELECT 1 FROM account_password_methods WHERE account_id = $1 AND password_hash = 'fixture-hash')`,
		},
		{
			name: "verification token",
			insert: `INSERT INTO account_email_tokens (account_id, token_hash, purpose, expires_at)
			         VALUES ($1, 'fixture-hash', 'email_verification', now() + interval '24 hours')`,
			check: `SELECT EXISTS (SELECT 1 FROM account_email_tokens WHERE account_id = $1 AND token_hash = 'fixture-hash')`,
		},
		{
			name:   "Commission ownership",
			insert: `UPDATE commissions SET client_account_id = $1 WHERE service_title_snapshot = 'Avatar'`,
			check:  `SELECT EXISTS (SELECT 1 FROM commissions WHERE client_account_id = $1 AND service_title_snapshot = 'Avatar')`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			ctx := t.Context()
			iso := testutil.NewIsolatedDB(t)
			testutil.MigrateUpTo(t, iso, 11)
			seedMinimalCommission(t, ctx, iso.Pool, "account-rollback")
			accountID := uuid.New()
			_, err := iso.Pool.Exec(ctx, `INSERT INTO accounts (id) VALUES ($1)`, accountID)
			require.NoError(t, err)
			tag, err := iso.Pool.Exec(ctx, tc.insert, accountID)
			require.NoError(t, err)
			require.EqualValues(t, 1, tag.RowsAffected())

			err = migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 10)
			requirePgErrorCode(t, err, "23514")

			var preserved bool
			require.NoError(t, iso.Pool.QueryRow(ctx, tc.check, accountID).Scan(&preserved))
			require.True(t, preserved, "failed rollback must leave the stored data intact")
		})
	}
}

func TestAccountEntryRollbackDoesNotWaitForVerification(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 11)
	accountID := uuid.New()
	_, err := iso.Pool.Exec(ctx, `INSERT INTO accounts (id) VALUES ($1)`, accountID)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO account_email_tokens (account_id, token_hash, purpose, expires_at)
		VALUES ($1, 'verification-fixture', 'email_verification', now() + interval '24 hours')
	`, accountID)
	require.NoError(t, err)

	verification, err := iso.Pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = verification.Rollback(ctx) }()
	// Pause verification after it writes the token and before it updates the Account.
	_, err = verification.Exec(ctx, `UPDATE account_email_tokens SET consumed_at = now() WHERE account_id = $1`, accountID)
	require.NoError(t, err)

	rollbackCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	err = db.MigrateDown(rollbackCtx, iso.DatabaseURL, iso.MigrationsDir)
	requirePgErrorCode(t, err, "55P03")

	// Verification can finish after rollback releases any locks it already acquired.
	_, err = verification.Exec(rollbackCtx, `UPDATE accounts SET email_verified = TRUE WHERE id = $1`, accountID)
	require.NoError(t, err)
	require.NoError(t, verification.Commit(rollbackCtx))

	err = db.MigrateDown(rollbackCtx, iso.DatabaseURL, iso.MigrationsDir)
	requirePgErrorCode(t, err, "23514")
	var verified, consumed bool
	require.NoError(t, iso.Pool.QueryRow(rollbackCtx, `
		SELECT a.email_verified, tok.consumed_at IS NOT NULL
		FROM accounts a JOIN account_email_tokens tok ON tok.account_id = a.id
		WHERE a.id = $1
	`, accountID).Scan(&verified, &consumed))
	require.True(t, verified)
	require.True(t, consumed)
}

func TestAnalysisQueueV2MigrationPreservesLegacyRowsAndRejectsDataLoss(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 11)
	g := seedMinimalCommission(t, ctx, iso.Pool, "queue-v2-migration")
	commandID, eventID := uuid.New(), uuid.New()
	_, err := iso.Pool.Exec(ctx, `
		INSERT INTO agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
		VALUES ($1, 'ResumeCommissionAnalysis', $2, $3, $4, '{"schemaVersion":1}'::jsonb)
	`, commandID, g.runID, g.commissionID, g.workspaceID)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO agent_events (id, event_type, command_id, run_id, commission_id, workspace_id, payload, occurred_at)
		VALUES ($1, 'CommissionAnalysisStarted', $2, $3, $4, $5, '{"schemaVersion":1}'::jsonb, now())
	`, eventID, commandID, g.runID, g.commissionID, g.workspaceID)
	require.NoError(t, err)

	assertLegacyRows := func() {
		t.Helper()
		var preserved bool
		require.NoError(t, iso.Pool.QueryRow(ctx, `
			SELECT c.schema_version = 1 AND e.schema_version = 1
			   AND c.command_type = 'ResumeCommissionAnalysis'
			   AND c.payload = '{"schemaVersion":1}'::jsonb AND e.payload = c.payload
			FROM agent_commands c JOIN agent_events e ON e.command_id = c.id
			WHERE c.id = $1 AND e.id = $2
		`, commandID, eventID).Scan(&preserved))
		require.True(t, preserved)
	}

	testutil.MigrateUpTo(t, iso, 12)
	assertLegacyRows()
	var unbound bool
	require.NoError(t, iso.Pool.QueryRow(ctx, `
		SELECT c.persisted_mode IS NULL AND c.deployment IS NULL AND c.fixture_generation IS NULL
		   AND e.deployment IS NULL AND e.fixture_generation IS NULL
		FROM agent_commands c JOIN agent_events e ON e.command_id = c.id
		WHERE c.id = $1 AND e.id = $2
	`, commandID, eventID).Scan(&unbound))
	require.True(t, unbound)

	require.NoError(t, db.MigrateDown(ctx, iso.DatabaseURL, iso.MigrationsDir))
	assertLegacyRows()
	testutil.MigrateUpTo(t, iso, 12)

	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO analysis_queue_generations (deployment, fixture_generation) VALUES ('competition-test', 3)
	`)
	require.NoError(t, err)
	requirePgErrorCode(t, db.MigrateDown(ctx, iso.DatabaseURL, iso.MigrationsDir), "23514")
	var generation int64
	require.NoError(t, iso.Pool.QueryRow(ctx, `
		SELECT fixture_generation FROM analysis_queue_generations WHERE deployment = 'competition-test'
	`).Scan(&generation))
	require.EqualValues(t, 3, generation)
	assertLegacyRows()
}

func TestRunScheduleMigrationAndRollbackGuard(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 18)

	// Empty scheduling tables roll back cleanly from 18 to 17 and re-apply cleanly.
	require.NoError(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 17))
	testutil.MigrateUpTo(t, iso, 18)

	g := seedMinimalCommission(t, ctx, iso.Pool, "sched-mig-guard")

	// Guard 1: workspace_calendar_items blocks rollback.
	calID := uuid.New()
	_, err := iso.Pool.Exec(ctx, `
		INSERT INTO workspace_calendar_items (id, workspace_id, item_kind, periods)
		VALUES ($1, $2, 'external_work', '[{"kind":"all_day","startDate":"2027-01-04","endDate":"2027-01-05"}]'::jsonb)
	`, calID, g.workspaceID)
	require.NoError(t, err)
	requirePgErrorCode(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 17), "23514")
	_, err = iso.Pool.Exec(ctx, `DELETE FROM workspace_calendar_items WHERE id = $1`, calID)
	require.NoError(t, err)

	// Guard 2: project_work_schedules blocks rollback.
	propID, agrID, projID := uuid.New(), uuid.New(), uuid.New()
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO proposal_versions (id, commission_id, version, status, terms, expires_at)
		VALUES ($1, $2, 1, 'Accepted', '{}'::jsonb, now() + interval '72 hours')
	`, propID, g.commissionID)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO agreements (id, commission_id, proposal_version_id, terms)
		VALUES ($1, $2, $3, '{}'::jsonb)
	`, agrID, g.commissionID, propID)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms)
		VALUES ($1, $2, $3, $4, 'In Progress', '{}'::jsonb)
	`, projID, g.commissionID, g.workspaceID, agrID)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO project_work_schedules (project_id, periods)
		VALUES ($1, '[{"kind":"all_day","startDate":"2027-01-04","endDate":"2027-01-04"}]'::jsonb)
	`, projID)
	require.NoError(t, err)
	requirePgErrorCode(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 17), "23514")
	_, err = iso.Pool.Exec(ctx, `DELETE FROM project_work_schedules WHERE project_id = $1`, projID)
	require.NoError(t, err)

	// Draining both tables allows rollback to 17 and re-apply to 18.
	require.NoError(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 17))
	testutil.MigrateUpTo(t, iso, 18)
}

func TestPublicServiceStorefrontMigrationAndRollbackGuard(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 20)

	// Empty storefront state rolls back cleanly from 20 to 19 and re-applies cleanly.
	require.NoError(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 19))
	testutil.MigrateUpTo(t, iso, 20)

	g := seedMinimalCommission(t, ctx, iso.Pool, "pub-svc-storefront")
	other := seedMinimalCommission(t, ctx, iso.Pool, "pub-svc-other")

	// Services start unpublished, and toggling published preserves service_revision.
	var published bool
	var rev int64
	require.NoError(t, iso.Pool.QueryRow(ctx, `SELECT published, revision FROM public.services WHERE id = $1`, g.serviceID).Scan(&published, &rev))
	require.False(t, published)
	require.Equal(t, int64(1), rev)

	require.NoError(t, iso.Pool.QueryRow(ctx, `UPDATE public.services SET published = TRUE WHERE id = $1 RETURNING published, revision`, g.serviceID).Scan(&published, &rev))
	require.True(t, published)
	require.Equal(t, int64(1), rev, "publishing a Service must not increment service_revision")

	// Rollback is blocked while any Service is published.
	requirePgErrorCode(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 19), "23514")

	// Archiving an active published Service automatically unpublishes it without bumping revision.
	require.NoError(t, iso.Pool.QueryRow(ctx, `UPDATE public.services SET archived_at = now(), updated_at = now() WHERE id = $1 RETURNING published, revision`, g.serviceID).Scan(&published, &rev))
	require.False(t, published)
	require.Equal(t, int64(1), rev, "archiving a published Service must clear published without bumping revision")

	// Publishing an archived Service is rejected by CHECK constraint.
	_, err := iso.Pool.Exec(ctx, `UPDATE public.services SET published = TRUE WHERE id = $1`, g.serviceID)
	requirePgErrorCode(t, err, "23514")

	// service_samples.alt_text rejects blank strings and strings > 200 code points.
	sampleFileID := uuid.New()
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO public.file_uploads (
			id, workspace_id, scope, service_id, is_public,
			file_name, content_type, size_bytes, storage_key, status
		) VALUES ($1, $2, 'service_sample', $3, TRUE, 'sample.png', 'image/png', 1024, 'public/sample.png', 'Claimed')
	`, sampleFileID, other.workspaceID, other.serviceID)
	require.NoError(t, err)
	for _, badAlt := range []string{"   ", strings.Repeat("a", 201)} {
		_, err = iso.Pool.Exec(ctx, `
			INSERT INTO public.service_samples (service_id, file_id, position, alt_text)
			VALUES ($1, $2, 0, $3)
		`, other.serviceID, sampleFileID, badAlt)
		requirePgErrorCode(t, err, "23514")
	}
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO public.service_samples (service_id, file_id, position, alt_text)
		VALUES ($1, $2, 0, 'Sample artwork description')
	`, other.serviceID, sampleFileID)
	require.NoError(t, err)
	requirePgErrorCode(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 19), "23514")
	_, err = iso.Pool.Exec(ctx, `UPDATE public.service_samples SET alt_text = NULL WHERE service_id = $1 AND file_id = $2`, other.serviceID, sampleFileID)
	require.NoError(t, err)

	// profile_media validates filenames and workspaces.avatar_media_id enforces same-Workspace ownership.
	for _, badName := range []string{"..", " . ", "dir/avatar.png", "bad\\name.png", "ctrl\x07.png", "c1\u0085.png"} {
		_, err = iso.Pool.Exec(ctx, `
			INSERT INTO public.profile_media (
				id, workspace_id, purpose, file_name, content_type, size_bytes, storage_key, is_public, status
			) VALUES ($1, $2, 'avatar', $3, 'image/png', 1024, $4, TRUE, 'Claimed')
		`, uuid.New(), g.workspaceID, badName, "public/bad-"+uuid.NewString()+".png")
		requirePgErrorCode(t, err, "23514")
	}

	avatarID := uuid.New()
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO public.profile_media (
			id, workspace_id, purpose, file_name, content_type, size_bytes, storage_key, is_public, status, alt_text
		) VALUES ($1, $2, 'avatar', 'studio-avatar.webp', 'image/webp', 2048, 'public/workspaces/avatar.webp', TRUE, 'Claimed', 'Studio avatar')
	`, avatarID, g.workspaceID)
	require.NoError(t, err)

	// Cross-Workspace avatar reference is rejected by composite FK.
	_, err = iso.Pool.Exec(ctx, `UPDATE public.workspaces SET avatar_media_id = $2 WHERE id = $1`, other.workspaceID, avatarID)
	requirePgErrorCode(t, err, "23503")

	// Same-Workspace avatar reference succeeds and blocks rollback.
	_, err = iso.Pool.Exec(ctx, `UPDATE public.workspaces SET avatar_media_id = $2 WHERE id = $1`, g.workspaceID, avatarID)
	require.NoError(t, err)
	requirePgErrorCode(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 19), "23514")

	// Clearing storefront data allows rollback to 19 and re-apply to 20.
	_, err = iso.Pool.Exec(ctx, `UPDATE public.workspaces SET avatar_media_id = NULL WHERE id = $1`, g.workspaceID)
	require.NoError(t, err)
	_, err = iso.Pool.Exec(ctx, `DELETE FROM public.profile_media WHERE id = $1`, avatarID)
	require.NoError(t, err)
	require.NoError(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 19))
	testutil.MigrateUpTo(t, iso, 20)
}

func TestBriefUploadClaimsMigrationAndRollbackGuard(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 22)
	g := seedMinimalCommission(t, ctx, iso.Pool, "brief-upload-mig")
	_, err := iso.Pool.Exec(ctx, "UPDATE services SET published = TRUE WHERE id = $1", g.serviceID)
	require.NoError(t, err)

	// Rolling back claim bindings preserves the independent storefront state.
	require.NoError(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 20))
	var published bool
	require.NoError(t, iso.Pool.QueryRow(ctx, "SELECT published FROM services WHERE id = $1", g.serviceID).Scan(&published))
	require.True(t, published)
	testutil.MigrateUpTo(t, iso, 22)

	// field_id is only allowed on brief_attachment uploads.
	fieldID := uuid.New()
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO file_uploads (id, workspace_id, scope, service_id, field_id, file_name, content_type, size_bytes, storage_key)
		VALUES ($1, $2, 'service_sample', $3, $4, 'sample.png', 'image/png', 100, 'staging/sample-bad-field.png')
	`, uuid.New(), g.workspaceID, g.serviceID, fieldID)
	requirePgErrorCode(t, err, "23514")

	fileID := uuid.New()
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO file_uploads (id, workspace_id, scope, service_id, field_id, file_name, content_type, size_bytes, storage_key)
		VALUES ($1, $2, 'brief_attachment', $3, $4, 'brief-ref.png', 'image/png', 100, 'staging/brief-field.png')
	`, fileID, g.workspaceID, g.serviceID, fieldID)
	require.NoError(t, err)

	// Rollback must be blocked while field_id bindings exist.
	requirePgErrorCode(t, migrateDownTo(ctx, iso.DatabaseURL, iso.MigrationsDir, 20), "23514")

	var preserved int
	require.NoError(t, iso.Pool.QueryRow(ctx, `SELECT count(*) FROM file_uploads WHERE id = $1 AND field_id = $2`, fileID, fieldID).Scan(&preserved))
	require.Equal(t, 1, preserved)
}

func migrateDownTo(ctx context.Context, databaseURL, migrationsDir string, version int64) error {
	sqlDB, err := sql.Open("pgx", databaseURL)
	if err != nil {
		return err
	}
	defer func() { _ = sqlDB.Close() }()

	sessionLocker, err := lock.NewPostgresSessionLocker()
	if err != nil {
		return err
	}
	provider, err := goose.NewProvider(
		goose.DialectPostgres,
		sqlDB,
		os.DirFS(migrationsDir),
		goose.WithSessionLocker(sessionLocker),
	)
	if err != nil {
		return err
	}
	_, err = provider.DownTo(ctx, version)
	return err
}

func requirePgErrorCode(t *testing.T, err error, wantCode string) {
	t.Helper()
	require.Error(t, err)
	var pgErr *pgconn.PgError
	require.True(t, errors.As(err, &pgErr), "expected *pgconn.PgError, got %T: %v", err, err)
	require.Equal(t, wantCode, pgErr.Code, "unexpected PostgreSQL error code (%s): %s", pgErr.Code, pgErr.Message)
}
