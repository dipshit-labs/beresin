package seed_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

func TestSeedDemoDeterministicAndIsolated(t *testing.T) {
	t.Parallel()

	ctx := t.Context()
	pool := testutil.NewMigratedDB(t).Pool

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
	// Tuesday 2027-01-05 -> 5 working days (Mon-Fri) = Tuesday 2027-01-12.
	refTime := time.Date(2027, 1, 5, 10, 0, 0, 0, jakarta)

	// Run SeedDemo twice to prove determinism and idempotency.
	startedAt := time.Now()
	require.NoError(t, seed.SeedDemo(ctx, pool, seed.Options{ReferenceTime: refTime}))
	require.NoError(t, seed.SeedDemo(ctx, pool, seed.Options{ReferenceTime: refTime}))
	launcher, err := seed.NewResetter(pool, nil, nil).Launcher(ctx, true)
	require.NoError(t, err)
	require.NotNil(t, launcher.NextResetAt)
	require.WithinRange(t, *launcher.NextResetAt, startedAt.Add(seed.ResetInterval), time.Now().Add(seed.ResetInterval))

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

	// 4. Every seeded Commission has an agent_runs row (required by InboxItem/DesignerCommission contracts).
	var missingRuns int
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT count(*)
		FROM commissions c
		LEFT JOIN agent_runs ar ON ar.commission_id = c.id
		WHERE c.workspace_id = $1 AND ar.id IS NULL
	`, demoWorkspaceID).Scan(&missingRuns))
	require.Equal(t, 0, missingRuns)

	// 5. Exactly 2 active overlapping Projects.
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

	// 6. Clear Request ready for Draft review (Open Commission + Completed agent run + Draft with valid ai_snapshot).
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

	var snapshot struct {
		Schedule struct {
			ReferenceDate         string `json:"referenceDate"`
			ProjectedDeliveryDate string `json:"projectedDeliveryDate"`
			ProposedStartDate     string `json:"proposedStartDate"`
			ProposedDeliveryDate  string `json:"proposedDeliveryDate"`
		} `json:"schedule"`
	}
	require.NoError(t, json.Unmarshal(clearSnapshot, &snapshot))
	require.Equal(t, "2027-01-05", snapshot.Schedule.ReferenceDate)
	require.Equal(t, "2027-01-12", snapshot.Schedule.ProjectedDeliveryDate)
	require.Equal(t, "2027-01-18", snapshot.Schedule.ProposedStartDate)
	require.Equal(t, "2027-01-25", snapshot.Schedule.ProposedDeliveryDate)

	// 7. Ambiguous Request with unclear commercial usage rights and deadline overlapping BOTH active Projects.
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

func TestSeedDemoRejectsNonDemoCollisions(t *testing.T) {
	t.Parallel()

	t.Run("rejects non-demo workspace at DemoWorkspaceID without deleting its data", func(t *testing.T) {
		t.Parallel()
		ctx := t.Context()
		pool := testutil.NewMigratedDB(t).Pool

		ownerID := uuid.New()
		serviceID := uuid.New()
		_, err := pool.Exec(ctx, `INSERT INTO designers (id, email, password_hash, is_demo_locked) VALUES ($1, 'owner@example.com', 'real-hash', FALSE)`, ownerID)
		require.NoError(t, err)
		_, err = pool.Exec(ctx, `
			INSERT INTO workspaces (id, designer_id, designer_slug, is_demo, working_hours)
			VALUES ($1, $2, 'real-studio', FALSE, '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]'::jsonb)
		`, seed.DemoWorkspaceID, ownerID)
		require.NoError(t, err)
		_, err = pool.Exec(ctx, `
			INSERT INTO services (
				id, workspace_id, slug, title, description, base_price,
				estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount,
				policy_source
			) VALUES ($1, $2, 'real-service', 'Real Service', 'Desc', 500000, 5, 'fixed', 100000, 'workspaceDefault')
		`, serviceID, seed.DemoWorkspaceID)
		require.NoError(t, err)

		err = seed.SeedDemo(ctx, pool, seed.Options{})
		require.Error(t, err)

		var slug string
		var isDemo bool
		require.NoError(t, pool.QueryRow(ctx, `SELECT designer_slug, is_demo FROM workspaces WHERE id = $1`, seed.DemoWorkspaceID).Scan(&slug, &isDemo))
		require.Equal(t, "real-studio", slug)
		require.False(t, isDemo)

		var serviceCount int
		require.NoError(t, pool.QueryRow(ctx, `SELECT count(*) FROM services WHERE id = $1`, serviceID).Scan(&serviceCount))
		require.Equal(t, 1, serviceCount)
	})

	t.Run("rejects non-demo designer at DemoDesignerID without overwriting credentials", func(t *testing.T) {
		t.Parallel()
		ctx := t.Context()
		pool := testutil.NewMigratedDB(t).Pool

		_, err := pool.Exec(ctx, `INSERT INTO designers (id, email, password_hash, is_demo_locked) VALUES ($1, 'real@example.com', 'real-hash', FALSE)`, seed.DemoDesignerID)
		require.NoError(t, err)

		err = seed.SeedDemo(ctx, pool, seed.Options{})
		require.Error(t, err)

		var email, passwordHash string
		var isDemoLocked bool
		require.NoError(t, pool.QueryRow(ctx, `SELECT email, password_hash, is_demo_locked FROM designers WHERE id = $1`, seed.DemoDesignerID).Scan(&email, &passwordHash, &isDemoLocked))
		require.Equal(t, "real@example.com", email)
		require.Equal(t, "real-hash", passwordHash)
		require.False(t, isDemoLocked)
	})
}
