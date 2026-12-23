package seed_test

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/db"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
)

func newMigratedDB(t *testing.T) *pgxpool.Pool {
	t.Helper()

	adminURL := os.Getenv("TEST_DATABASE_URL")
	if adminURL == "" {
		adminURL = os.Getenv("DATABASE_URL")
	}
	if adminURL == "" {
		t.Skip("TEST_DATABASE_URL or DATABASE_URL must be set to run PostgreSQL tests")
	}

	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()

	adminConn, err := pgx.Connect(ctx, adminURL)
	require.NoError(t, err)
	defer func() { _ = adminConn.Close(context.Background()) }()

	var suffix [6]byte
	_, err = rand.Read(suffix[:])
	require.NoError(t, err)
	dbName := "beresin_seed_" + hex.EncodeToString(suffix[:])

	_, err = adminConn.Exec(ctx, fmt.Sprintf("CREATE DATABASE %s", pgx.Identifier{dbName}.Sanitize()))
	require.NoError(t, err)

	parsed, err := url.Parse(adminURL)
	require.NoError(t, err)
	parsed.Path = "/" + dbName
	dbURL := parsed.String()

	migrationsDir, err := db.DefaultMigrationsDir()
	require.NoError(t, err)
	require.NoError(t, db.MigrateUp(ctx, dbURL, migrationsDir))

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

	return pool
}

func TestSeedDemoDeterministicAndIsolated(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	pool := newMigratedDB(t)

	// Create an unrelated live (non-demo) Workspace to ensure seeding/resetting never touches it.
	liveDesignerID := uuid.New()
	liveWorkspaceID := uuid.New()
	_, err := pool.Exec(ctx, `INSERT INTO designers (id, email, password_hash) VALUES ($1, 'live@example.com', 'hash')`, liveDesignerID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `
		INSERT INTO workspaces (id, designer_id, designer_slug, is_demo, working_hours)
		VALUES ($1, $2, 'live-studio', FALSE, '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]'::jsonb)
	`, liveWorkspaceID, liveDesignerID)
	require.NoError(t, err)

	jakarta, err := time.LoadLocation("Asia/Jakarta")
	require.NoError(t, err)
	refTime := time.Date(2027, 1, 5, 10, 0, 0, 0, jakarta)

	// Run SeedDemo twice to prove determinism and idempotency.
	require.NoError(t, seed.SeedDemo(ctx, pool, seed.Options{ReferenceTime: refTime}))
	require.NoError(t, seed.SeedDemo(ctx, pool, seed.Options{ReferenceTime: refTime}))

	// 1. Live Workspace must be untouched.
	var liveSlug string
	require.NoError(t, pool.QueryRow(ctx, `SELECT designer_slug FROM workspaces WHERE id = $1`, liveWorkspaceID).Scan(&liveSlug))
	require.Equal(t, "live-studio", liveSlug)

	// 2. Exactly one is_demo Workspace with locked demo Designer account.
	var demoWorkspaceID uuid.UUID
	var isDemo, isDemoLocked bool
	var currency, timeZone string
	var softLimit int
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT w.id, w.is_demo, d.is_demo_locked, w.currency, w.time_zone, w.capacity_soft_limit
		FROM workspaces w
		JOIN designers d ON d.id = w.designer_id
		WHERE w.is_demo = TRUE
	`).Scan(&demoWorkspaceID, &isDemo, &isDemoLocked, &currency, &timeZone, &softLimit))
	require.Equal(t, seed.DemoWorkspaceID, demoWorkspaceID)
	require.True(t, isDemo)
	require.True(t, isDemoLocked)
	require.Equal(t, "IDR", currency)
	require.Equal(t, "Asia/Jakarta", timeZone)
	require.Equal(t, 2, softLimit)

	// 3. Exactly 3 fictional Services in the demo Workspace.
	var serviceCount int
	require.NoError(t, pool.QueryRow(ctx, `SELECT count(*) FROM services WHERE workspace_id = $1`, demoWorkspaceID).Scan(&serviceCount))
	require.Equal(t, 3, serviceCount)

	// 4. Exactly 2 active overlapping Projects.
	rows, err := pool.Query(ctx, `
		SELECT id, status, start_date, delivery_date
		FROM projects
		WHERE workspace_id = $1 AND status <> 'Completed'
		ORDER BY start_date, id
	`, demoWorkspaceID)
	require.NoError(t, err)
	defer rows.Close()

	type projWindow struct {
		id           uuid.UUID
		status       string
		startDate    time.Time
		deliveryDate time.Time
	}
	var activeProjects []projWindow
	for rows.Next() {
		var p projWindow
		require.NoError(t, rows.Scan(&p.id, &p.status, &p.startDate, &p.deliveryDate))
		activeProjects = append(activeProjects, p)
	}
	require.NoError(t, rows.Err())
	require.Len(t, activeProjects, 2)
	// Confirm the two active Projects overlap each other (p0.start <= p1.delivery && p1.start <= p0.delivery).
	require.False(t, activeProjects[0].deliveryDate.Before(activeProjects[1].startDate))
	require.False(t, activeProjects[1].deliveryDate.Before(activeProjects[0].startDate))

	// 5. Clear Request ready for Draft review (Open Commission + Completed agent run + Draft with ai_snapshot).
	var clearStatus, clearRunStatus string
	var clearDraftTerms, clearSnapshot []byte
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT c.status, ar.status, d.terms, d.ai_snapshot
		FROM commissions c
		JOIN agent_runs ar ON ar.commission_id = c.id
		JOIN drafts d ON d.commission_id = c.id
		WHERE c.id = $1
	`, seed.DemoClearCommissionID).Scan(&clearStatus, &clearRunStatus, &clearDraftTerms, &clearSnapshot))
	require.Equal(t, "Open", clearStatus)
	require.Equal(t, "Completed", clearRunStatus)
	require.True(t, json.Valid(clearDraftTerms))
	require.True(t, json.Valid(clearSnapshot))

	// 6. Ambiguous Request with unclear commercial usage rights and deadline overlapping BOTH active Projects.
	var ambStatus, ambRunStatus, clarStatus string
	var ambDeadline time.Time
	var ambQuestions []byte
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT c.status, ar.status, cl.status, b.preferred_deadline, cl.questions
		FROM commissions c
		JOIN briefs b ON b.commission_id = c.id
		JOIN agent_runs ar ON ar.commission_id = c.id
		JOIN clarifications cl ON cl.commission_id = c.id
		WHERE c.id = $1
	`, seed.DemoAmbiguousCommissionID).Scan(&ambStatus, &ambRunStatus, &clarStatus, &ambDeadline, &ambQuestions))
	require.Equal(t, "Open", ambStatus)
	require.Equal(t, "WaitingClarification", ambRunStatus)
	require.Equal(t, "Pending", clarStatus)
	require.Contains(t, string(ambQuestions), "UsageRights")
	// Preferred deadline must fall within BOTH active Projects' windows (creating a deadline overlap).
	for _, p := range activeProjects {
		require.False(t, ambDeadline.Before(p.startDate), "ambiguous request deadline should overlap project %s", p.id)
		require.False(t, ambDeadline.After(p.deliveryDate), "ambiguous request deadline should overlap project %s", p.id)
	}
}
