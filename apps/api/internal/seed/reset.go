package seed

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

const (
	ResetInterval = 24 * time.Hour
	// Shared by API replicas and the seed command. It spans the reseed and storage cleanup.
	demoResetLock int64 = 6744218815926350
)

var (
	ErrDemoNotFound   = errors.New("demo Workspace is not seeded")
	ErrResetInFlight  = errors.New("demo reset is already running")
	ErrResetStorage   = errors.New("demo storage cleanup unavailable")
	ErrCleanupPending = errors.New("demo reset committed; retired storage cleanup pending")
)

type resetMode int

const (
	initialSeed resetMode = iota
	manualReset
	scheduledReset
	cleanupOnly
)

// Resetter manages reset and entry points for the single seeded demo Workspace.
type Resetter struct {
	pool            *pgxpool.Pool
	public, private boundaries.ObjectStorage
}

func NewResetter(pool *pgxpool.Pool, public, private boundaries.ObjectStorage) *Resetter {
	return &Resetter{pool: pool, public: public, private: private}
}

func (s *Resetter) Reset(ctx context.Context) error {
	return s.run(ctx, Options{}, manualReset)
}

// CleanRetiredStorage retries due retired demo storage sweeps under the reset
// lock without reseeding the demo Workspace or erasing active participant work.
func (s *Resetter) CleanRetiredStorage(ctx context.Context) error {
	return s.run(ctx, Options{}, cleanupOnly)
}

// ResetIfDue checks the persisted deadline while holding the same lock as a manual reset.
func (s *Resetter) ResetIfDue(ctx context.Context) error {
	err := s.run(ctx, Options{}, scheduledReset)
	if errors.Is(err, ErrDemoNotFound) || errors.Is(err, ErrResetInFlight) {
		return nil
	}
	return err
}

type DemoLauncher struct {
	ClientURL   string     `json:"clientUrl"`
	DesignerURL string     `json:"designerUrl"`
	NextResetAt *time.Time `json:"nextResetAt"`
}

func (s *Resetter) Launcher(ctx context.Context, autoReset bool) (DemoLauncher, error) {
	var designerSlug, serviceSlug string
	var lastReset time.Time
	err := s.pool.QueryRow(ctx, `
		SELECT w.designer_slug, s.slug, COALESCE(w.demo_last_reset_at, w.created_at)
		FROM workspaces w JOIN designers d ON d.id = w.designer_id
		JOIN services s ON s.workspace_id = w.id
		WHERE w.id = $1 AND w.is_demo AND d.id = $2 AND d.is_demo_locked AND s.archived_at IS NULL
		ORDER BY (s.id = $3) DESC, s.id LIMIT 1
	`, DemoWorkspaceID, DemoDesignerID, DemoServiceAvatarID).Scan(&designerSlug, &serviceSlug, &lastReset)
	if errors.Is(err, pgx.ErrNoRows) {
		return DemoLauncher{}, ErrDemoNotFound
	}
	launcher := DemoLauncher{
		ClientURL:   "/designers/" + designerSlug + "/services/" + serviceSlug,
		DesignerURL: "/login?demo=1",
	}
	if err == nil && autoReset {
		nextReset := lastReset.Add(ResetInterval)
		launcher.NextResetAt = &nextReset
	}
	return launcher, err
}

func (s *Resetter) run(ctx context.Context, opts Options, mode resetMode) error {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()

	var locked bool
	if err := conn.QueryRow(ctx, `SELECT pg_try_advisory_lock($1)`, demoResetLock).Scan(&locked); err != nil {
		// On a lost acknowledgement the lock may have been acquired.
		_ = conn.Hijack().Close(context.WithoutCancel(ctx))
		return err
	}
	if !locked {
		return ErrResetInFlight
	}
	defer func() {
		releaseCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
		defer cancel()
		var released bool
		if err := conn.QueryRow(releaseCtx, `SELECT pg_advisory_unlock($1)`, demoResetLock).Scan(&released); err != nil || !released {
			// Never return a connection with a potentially held session lock.
			_ = conn.Hijack().Close(releaseCtx)
		}
	}()

	if mode == cleanupOnly {
		var exists bool
		if err := conn.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM workspaces WHERE id = $1 AND is_demo)`, DemoWorkspaceID).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return ErrDemoNotFound
		}
	} else if err := s.seed(ctx, conn, opts, mode); err != nil || mode == initialSeed {
		return err
	}
	if err := s.cleanRetiredStorage(ctx, conn); err != nil {
		if mode == manualReset {
			return fmt.Errorf("%w: %w", ErrCleanupPending, err)
		}
		return err
	}
	return nil
}

func (s *Resetter) prepareReset(ctx context.Context, tx pgx.Tx, ref time.Time, mode resetMode) (bool, error) {
	if err := verifyDemoOwnership(ctx, tx); err != nil {
		return false, err
	}
	if mode == initialSeed {
		return true, nil
	}

	var lastReset time.Time
	err := tx.QueryRow(ctx, `SELECT COALESCE(demo_last_reset_at, created_at) FROM workspaces WHERE id = $1 AND is_demo`,
		DemoWorkspaceID).Scan(&lastReset)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, ErrDemoNotFound
	}
	if err != nil {
		return false, err
	}
	return mode == manualReset || !ref.Before(lastReset.Add(ResetInterval)), nil
}

// Record the retired generation in the same commit that removes its file
// references. Cloudflare can fail partway through deletion without leaving
// the active demo database pointing at deleted objects.
func (s *Resetter) scheduleStorageCleanup(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `
		WITH retired AS (
			SELECT w.id, COALESCE(w.demo_storage_generation, $2) AS generation,
			       ($3 OR EXISTS (SELECT 1 FROM file_uploads f WHERE f.workspace_id = w.id AND f.scope = 'service_sample')) AS public_bucket,
			       ($4 OR EXISTS (SELECT 1 FROM file_uploads f WHERE f.workspace_id = w.id AND f.scope <> 'service_sample')) AS private_bucket
			FROM workspaces w WHERE w.id = $1 AND w.is_demo
		)
		INSERT INTO demo_storage_cleanup (workspace_id, generation, public_bucket, private_bucket)
		SELECT id, generation, public_bucket, private_bucket FROM retired WHERE public_bucket OR private_bucket
		ON CONFLICT DO NOTHING
	`, DemoWorkspaceID, uuid.Nil, s.public != nil, s.private != nil)
	return err
}

type storageCleanup struct {
	generation                   uuid.UUID
	public, private, repeatSweep bool
}

func (s *Resetter) cleanRetiredStorage(ctx context.Context, conn *pgxpool.Conn) error {
	rows, err := conn.Query(ctx, `
		SELECT c.generation, c.public_bucket, c.private_bucket, c.repeat_sweep
		FROM demo_storage_cleanup c JOIN workspaces w ON w.id = c.workspace_id
		WHERE w.id = $1 AND w.is_demo AND c.available_at <= clock_timestamp()
		  AND c.generation <> COALESCE(w.demo_storage_generation, $2)
		ORDER BY c.available_at, c.generation
	`, DemoWorkspaceID, uuid.Nil)
	if err != nil {
		return err
	}
	jobs, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (storageCleanup, error) {
		var job storageCleanup
		err := row.Scan(&job.generation, &job.public, &job.private, &job.repeatSweep)
		return job, err
	})
	if err != nil {
		return err
	}

	var cleanupErr error
	for _, job := range jobs {
		if err := s.clearStorage(ctx, job); err != nil {
			cleanupErr = errors.Join(cleanupErr, err)
			continue
		}
		if job.repeatSweep {
			_, err = conn.Exec(ctx, `DELETE FROM demo_storage_cleanup WHERE workspace_id = $1 AND generation = $2`,
				DemoWorkspaceID, job.generation)
		} else {
			// Recheck retired prefixes after the longest upload URL TTL (10 min)
			// to remove any late PUT or copy issued against the previous generation.
			_, err = conn.Exec(ctx, `UPDATE demo_storage_cleanup SET repeat_sweep = TRUE, available_at = clock_timestamp() + interval '15 minutes'
				WHERE workspace_id = $1 AND generation = $2`, DemoWorkspaceID, job.generation)
		}
		if err != nil {
			return errors.Join(cleanupErr, err)
		}
	}
	return cleanupErr
}

func (s *Resetter) clearStorage(ctx context.Context, job storageCleanup) error {
	workspace := DemoWorkspaceID.String() + "/"
	publicPrefixes := []string{"staging/workspaces/" + workspace, "public/workspaces/" + workspace}
	privatePrefixes := []string{
		"staging/briefs/" + workspace, "private/commissions/" + workspace,
		"staging/projects/" + workspace, "private/projects/" + workspace,
	}
	if job.generation != uuid.Nil {
		staging := boundaries.DemoStoragePrefix("staging", DemoWorkspaceID, job.generation)
		publicPrefixes = []string{staging, boundaries.DemoStoragePrefix("public", DemoWorkspaceID, job.generation)}
		privatePrefixes = []string{staging, boundaries.DemoStoragePrefix("private", DemoWorkspaceID, job.generation)}
	}
	for _, bucket := range []struct {
		enabled  bool
		storage  boundaries.ObjectStorage
		prefixes []string
	}{
		{job.public, s.public, publicPrefixes},
		{job.private, s.private, privatePrefixes},
	} {
		if !bucket.enabled {
			continue
		}
		if bucket.storage == nil {
			return ErrResetStorage
		}
		for _, prefix := range bucket.prefixes {
			if err := bucket.storage.DeletePrefix(ctx, prefix); err != nil {
				return fmt.Errorf("%w: %w", ErrResetStorage, err)
			}
		}
	}
	return nil
}
