package seed

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

const (
	ResetInterval = 24 * time.Hour
	// Shared by API replicas and the seed command. PostgreSQL releases it at transaction end.
	demoResetLock int64 = 6744218815926350
)

var (
	ErrDemoNotFound  = errors.New("demo Workspace is not seeded")
	ErrResetInFlight = errors.New("demo reset is already running")
	ErrResetStorage  = errors.New("demo storage cleanup unavailable")
)

type resetMode int

const (
	initialSeed resetMode = iota
	manualReset
	scheduledReset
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
	return s.seed(ctx, Options{}, manualReset)
}

// ResetIfDue checks the persisted deadline while holding the same lock as a manual reset.
func (s *Resetter) ResetIfDue(ctx context.Context) error {
	err := s.seed(ctx, Options{}, scheduledReset)
	if errors.Is(err, ErrDemoNotFound) || errors.Is(err, ErrResetInFlight) {
		return nil
	}
	return err
}

type DemoLauncher struct {
	ClientURL   string    `json:"clientUrl"`
	DesignerURL string    `json:"designerUrl"`
	NextResetAt time.Time `json:"nextResetAt"`
}

func (s *Resetter) Launcher(ctx context.Context) (DemoLauncher, error) {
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
	return DemoLauncher{
		ClientURL:   "/designers/" + designerSlug + "/services/" + serviceSlug,
		DesignerURL: "/login?demo=1",
		NextResetAt: lastReset.Add(ResetInterval),
	}, err
}

func (s *Resetter) prepareReset(ctx context.Context, tx pgx.Tx, ref time.Time, mode resetMode) (bool, error) {
	var acquired bool
	if err := tx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock($1)`, demoResetLock).Scan(&acquired); err != nil {
		return false, err
	}
	if !acquired {
		return false, ErrResetInFlight
	}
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

func (s *Resetter) checkStorage(ctx context.Context, tx pgx.Tx) error {
	var publicFiles, privateFiles bool
	if err := tx.QueryRow(ctx, `
		SELECT COALESCE(bool_or(scope = 'service_sample'), FALSE),
		       COALESCE(bool_or(scope <> 'service_sample'), FALSE)
		FROM file_uploads WHERE workspace_id = $1
	`, DemoWorkspaceID).Scan(&publicFiles, &privateFiles); err != nil {
		return err
	}
	if (publicFiles && s.public == nil) || (privateFiles && s.private == nil) {
		return ErrResetStorage
	}
	return nil
}

func (s *Resetter) clearStorage(ctx context.Context) error {
	workspace := DemoWorkspaceID.String() + "/"
	for _, bucket := range []struct {
		storage  boundaries.ObjectStorage
		prefixes []string
	}{
		{s.public, []string{"staging/workspaces/", "public/workspaces/"}},
		{s.private, []string{"staging/briefs/", "private/commissions/", "staging/projects/", "private/projects/"}},
	} {
		if bucket.storage == nil {
			continue
		}
		for _, prefix := range bucket.prefixes {
			if err := bucket.storage.DeletePrefix(ctx, prefix+workspace); err != nil {
				return fmt.Errorf("%w: %w", ErrResetStorage, err)
			}
		}
	}
	return nil
}
