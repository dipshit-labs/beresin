package db_test

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/db"
)

func testAdminDatabaseURL(t *testing.T) string {
	t.Helper()
	if raw := os.Getenv("TEST_DATABASE_URL"); raw != "" {
		return raw
	}
	if raw := os.Getenv("DATABASE_URL"); raw != "" {
		return raw
	}
	t.Skip("TEST_DATABASE_URL or DATABASE_URL must be set to run PostgreSQL tests")
	return ""
}

func withDatabaseName(t *testing.T, baseURL, dbName string) string {
	t.Helper()
	parsed, err := url.Parse(baseURL)
	require.NoError(t, err)
	parsed.Path = "/" + dbName
	return parsed.String()
}

func newIsolatedDatabase(t *testing.T) (string, *pgxpool.Pool) {
	t.Helper()

	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()

	adminURL := testAdminDatabaseURL(t)
	adminConn, err := pgx.Connect(ctx, adminURL)
	require.NoError(t, err)
	defer func() {
		_ = adminConn.Close(context.Background())
	}()

	var suffix [6]byte
	_, err = rand.Read(suffix[:])
	require.NoError(t, err)
	dbName := "beresin_test_" + hex.EncodeToString(suffix[:])

	_, err = adminConn.Exec(ctx, fmt.Sprintf("CREATE DATABASE %s", pgx.Identifier{dbName}.Sanitize()))
	require.NoError(t, err)

	dbURL := withDatabaseName(t, adminURL, dbName)
	pool, err := db.NewPool(ctx, dbURL)
	require.NoError(t, err)

	t.Cleanup(func() {
		pool.Close()
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cleanupCancel()
		c, cErr := pgx.Connect(cleanupCtx, adminURL)
		if cErr != nil {
			return
		}
		defer func() { _ = c.Close(context.Background()) }()
		_, _ = c.Exec(cleanupCtx, "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", dbName)
		_, _ = c.Exec(cleanupCtx, fmt.Sprintf("DROP DATABASE IF EXISTS %s", pgx.Identifier{dbName}.Sanitize()))
	})

	return dbURL, pool
}

func TestMigrationsUpDownAndConstraints(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	dbURL, pool := newIsolatedDatabase(t)

	migrationsDir, err := db.DefaultMigrationsDir()
	require.NoError(t, err)

	// Clean up from empty database, roll down, and re-apply cleanly.
	require.NoError(t, db.MigrateUp(ctx, dbURL, migrationsDir))
	require.NoError(t, db.MigrateDownToZero(ctx, dbURL, migrationsDir))
	require.NoError(t, db.MigrateUp(ctx, dbURL, migrationsDir))

	// Seed minimal parent graph to exercise constraints.
	designerID := uuid.New()
	workspaceID := uuid.New()
	serviceID := uuid.New()
	commissionID := uuid.New()
	runID := uuid.New()
	proposal1ID := uuid.New()
	proposal2ID := uuid.New()
	agreementID := uuid.New()
	projectID := uuid.New()

	_, err = pool.Exec(ctx, `
		INSERT INTO designers (id, email, password_hash)
		VALUES ($1, 'designer@example.com', 'argon2id$stub')
	`, designerID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO workspaces (id, designer_id, designer_slug, working_hours)
		VALUES ($1, $2, 'studio-test', '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]'::jsonb)
	`, workspaceID, designerID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO services (
			id, workspace_id, slug, title, description, base_price,
			estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount,
			policy_source
		) VALUES ($1, $2, 'avatar', 'Avatar', 'Desc', 350000, 5, 'fixed', 200000, 'workspaceDefault')
	`, serviceID, workspaceID)
	require.NoError(t, err)

	// Invalid Commission lifecycle status must be rejected.
	_, err = pool.Exec(ctx, `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
		VALUES ($1, $2, $3, 'Avatar', 'In Progress')
	`, uuid.New(), workspaceID, serviceID)
	requirePgErrorCode(t, err, "23514")

	// Valid Commission lifecycle ('Open').
	_, err = pool.Exec(ctx, `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, status)
		VALUES ($1, $2, $3, 'Avatar', 'Open')
	`, commissionID, workspaceID, serviceID)
	require.NoError(t, err)

	// Invalid Agent run status must be rejected.
	_, err = pool.Exec(ctx, `
		INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
		VALUES ($1, $2, $3, 1, 'Open')
	`, uuid.New(), commissionID, workspaceID)
	requirePgErrorCode(t, err, "23514")

	// Valid Agent run status ('Queued').
	_, err = pool.Exec(ctx, `
		INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
		VALUES ($1, $2, $3, 1, 'Queued')
	`, runID, commissionID, workspaceID)
	require.NoError(t, err)

	// Single Clarification round per Commission.
	_, err = pool.Exec(ctx, `
		INSERT INTO clarifications (id, commission_id, run_id, status, questions)
		VALUES ($1, $2, $3, 'Pending', '[{"questionId":"70000000-0000-4000-8000-000000000001","topic":"UsageRights","question":"Personal atau komersial?"}]'::jsonb)
	`, uuid.New(), commissionID, runID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO clarifications (id, commission_id, run_id, status, questions)
		VALUES ($1, $2, $3, 'Pending', '[{"questionId":"70000000-0000-4000-8000-000000000002","topic":"Scope","question":"Berapa karakter?"}]'::jsonb)
	`, uuid.New(), commissionID, runID)
	requirePgErrorCode(t, err, "23505")

	// At most one Valid Proposal Version per Commission.
	termsJSON := `{"amount":350000,"currency":"IDR","scope":"Avatar","usageRights":"Personal","includedRevisions":2,"deliverables":["PNG"],"milestoneLabels":["Sketsa"],"terms":"Standar","startDate":"2027-01-05","deliveryDate":"2027-01-12"}`
	_, err = pool.Exec(ctx, `
		INSERT INTO proposal_versions (id, commission_id, version, status, terms, expires_at)
		VALUES ($1, $2, 1, 'Valid', $3::jsonb, now() + interval '72 hours')
	`, proposal1ID, commissionID, termsJSON)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO proposal_versions (id, commission_id, version, status, terms, expires_at)
		VALUES ($1, $2, 2, 'Valid', $3::jsonb, now() + interval '72 hours')
	`, proposal2ID, commissionID, termsJSON)
	requirePgErrorCode(t, err, "23505")

	// Single Hold per Commission.
	_, err = pool.Exec(ctx, `
		INSERT INTO holds (id, commission_id, workspace_id, proposal_version_id, status, start_date, delivery_date, expires_at)
		VALUES ($1, $2, $3, $4, 'Active', '2027-01-05', '2027-01-12', now() + interval '72 hours')
	`, uuid.New(), commissionID, workspaceID, proposal1ID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO holds (id, commission_id, workspace_id, proposal_version_id, status, start_date, delivery_date, expires_at)
		VALUES ($1, $2, $3, $4, 'Active', '2027-01-06', '2027-01-13', now() + interval '72 hours')
	`, uuid.New(), commissionID, workspaceID, proposal1ID)
	requirePgErrorCode(t, err, "23505")

	// Accept proposal -> create Agreement -> create Project -> test Change Offer partial unique index.
	_, err = pool.Exec(ctx, `UPDATE proposal_versions SET status = 'Accepted' WHERE id = $1`, proposal1ID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO agreements (id, commission_id, proposal_version_id, terms)
		VALUES ($1, $2, $3, $4::jsonb)
	`, agreementID, commissionID, proposal1ID, termsJSON)
	require.NoError(t, err)

	// Invalid Project status must be rejected.
	_, err = pool.Exec(ctx, `
		INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms)
		VALUES ($1, $2, $3, $4, 'Open', $5::jsonb)
	`, uuid.New(), commissionID, workspaceID, agreementID, termsJSON)
	requirePgErrorCode(t, err, "23514")

	// Valid Project status ('To Do').
	_, err = pool.Exec(ctx, `
		INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms, start_date, delivery_date)
		VALUES ($1, $2, $3, $4, 'To Do', $5::jsonb, '2027-01-05', '2027-01-12')
	`, projectID, commissionID, workspaceID, agreementID, termsJSON)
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
	dbURL, pool := newIsolatedDatabase(t)

	migrationsDir, err := db.DefaultMigrationsDir()
	require.NoError(t, err)
	require.NoError(t, db.MigrateUp(ctx, dbURL, migrationsDir))

	designerID := uuid.New()
	workspaceID := uuid.New()
	serviceID := uuid.New()
	commissionID := uuid.New()
	runID := uuid.New()
	cmd1ID := uuid.New()
	cmd2ID := uuid.New()
	eventID := uuid.New()

	_, err = pool.Exec(ctx, `INSERT INTO designers (id, email, password_hash) VALUES ($1, 'q@example.com', 'hash')`, designerID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `INSERT INTO workspaces (id, designer_id, designer_slug, working_hours) VALUES ($1, $2, 'q-studio', '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]'::jsonb)`, workspaceID, designerID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `INSERT INTO services (id, workspace_id, slug, title, description, base_price, estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount, policy_source) VALUES ($1, $2, 'svc', 'Svc', 'Desc', 100000, 3, 'fixed', 50000, 'workspaceDefault')`, serviceID, workspaceID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot) VALUES ($1, $2, $3, 'Svc')`, commissionID, workspaceID, serviceID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version) VALUES ($1, $2, $3, 1)`, runID, commissionID, workspaceID)
	require.NoError(t, err)

	// Enqueue two commands.
	for _, cmdID := range []uuid.UUID{cmd1ID, cmd2ID} {
		_, err = pool.Exec(ctx, `
			INSERT INTO agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
			VALUES ($1, 'AnalyzeCommission', $2, $3, $4, '{}'::jsonb)
		`, cmdID, runID, commissionID, workspaceID)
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
	`, eventID, commissionID, runID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO processed_events (event_id, event_type, commission_id, run_id)
		VALUES ($1, 'CommissionAnalysisStarted', $2, $3)
	`, eventID, commissionID, runID)
	requirePgErrorCode(t, err, "23505")

	_, err = pool.Exec(ctx, `
		INSERT INTO agent_workflow.processed_commands (command_id, command_type, run_id)
		VALUES ($1, 'AnalyzeCommission', $2)
	`, cmd1ID, runID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO agent_workflow.processed_commands (command_id, command_type, run_id)
		VALUES ($1, 'AnalyzeCommission', $2)
	`, cmd1ID, runID)
	requirePgErrorCode(t, err, "23505")
}

func requirePgErrorCode(t *testing.T, err error, wantCode string) {
	t.Helper()
	require.Error(t, err)
	var pgErr *pgconn.PgError
	require.True(t, errors.As(err, &pgErr), "expected *pgconn.PgError, got %T: %v", err, err)
	require.Equal(t, wantCode, pgErr.Code, "unexpected PostgreSQL error code (%s): %s", pgErr.Code, pgErr.Message)
}
