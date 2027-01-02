package catalog_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
	"github.com/dipshit-labs/beresin/apps/api/internal/db"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

const (
	posterDesignerSlug = "demo-studio"
	posterServiceSlug  = "ilustrasi-avatar"
)

func TestDesignerSlugMigrationPreservesExistingCatalogAndPoster(t *testing.T) {
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 18)
	ctx := t.Context()
	require.NoError(t, seed.SeedDemo(ctx, iso.Pool, seed.Options{}))
	owner, posterID := seed.DemoWorkspaceID, seed.DemoServiceAvatarID
	other := createSlugWorkspace(t, iso.Pool, "unpublished-studio")
	store := catalog.NewStore(iso.Pool, nil)
	before, err := store.GetService(ctx, owner, posterID)
	require.NoError(t, err)
	var serviceRevision int64
	require.NoError(t, iso.Pool.QueryRow(ctx, `SELECT revision FROM services WHERE id = $1`, posterID).Scan(&serviceRevision))

	require.NoError(t, db.MigrateUp(ctx, iso.DatabaseURL, iso.MigrationsDir))
	// A direct SQL Workspace update also participates in permanent ownership.
	_, err = iso.Pool.Exec(ctx, `UPDATE workspaces SET designer_slug = 'studio-nadia' WHERE id = $1`, owner)
	require.NoError(t, err)
	renamed, err := store.RenameDesignerSlug(ctx, owner, "nadia-karya", nil)
	require.NoError(t, err)
	require.Equal(t, int64(3), renamed.ProfileRevision)

	assertPoster := func() {
		t.Helper()
		poster, err := store.GetPublicService(ctx, posterDesignerSlug, posterServiceSlug)
		require.NoError(t, err)
		require.Equal(t, posterID, poster.ServiceID)
		require.Equal(t, serviceRevision, poster.ServiceRevision)
		require.Equal(t, posterServiceSlug, poster.Slug)
		require.Equal(t, catalog.SlugResolution{
			RequestedDesignerSlug: posterDesignerSlug,
			CanonicalDesignerSlug: "nadia-karya",
			ResolvedViaAlias:      true,
			CanonicalPath:         "/designers/nadia-karya/services/ilustrasi-avatar",
			DestinationKind:       "direct_service",
		}, poster.SlugResolution)
	}
	assertPoster()

	profile, err := store.ListPublicServices(ctx, posterDesignerSlug)
	require.NoError(t, err)
	require.Len(t, profile.Services, 3)
	require.Equal(t, posterServiceSlug, profile.Services[0].Slug)
	after, err := store.GetService(ctx, owner, posterID)
	require.NoError(t, err)
	require.Equal(t, before, after)

	require.NoError(t, seed.SeedDemo(ctx, iso.Pool, seed.Options{}))
	assertPoster()
	current, err := store.RenameDesignerSlug(ctx, owner, "nadia-karya", nil)
	require.NoError(t, err)
	require.Equal(t, renamed, current, "reseeding must preserve the current slug and its history")

	_, err = iso.Pool.Exec(ctx, `UPDATE workspaces SET designer_slug = $2 WHERE id = $1`, other, posterDesignerSlug)
	require.Error(t, err)
	_, err = iso.Pool.Exec(ctx, `UPDATE workspaces SET designer_slug = 'unpublished-studio' WHERE id = $1`, owner)
	require.Error(t, err)
}

func createSlugWorkspace(t *testing.T, pool *pgxpool.Pool, slug string) uuid.UUID {
	t.Helper()
	designer, workspace := uuid.New(), uuid.New()
	_, err := pool.Exec(t.Context(), `
		INSERT INTO designers (id, email, password_hash) VALUES ($1, $2, 'test-placeholder')
	`, designer, designer.String()+"@example.com")
	require.NoError(t, err)
	_, err = pool.Exec(t.Context(), `
		INSERT INTO workspaces (id, designer_id, designer_slug, working_hours)
		VALUES ($1, $2, $3, '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]')
	`, workspace, designer, slug)
	require.NoError(t, err)
	return workspace
}

func TestDesignerSlugRenameAndReclaim(t *testing.T) {
	iso := testutil.NewIsolatedDB(t)
	testutil.MigrateUpTo(t, iso, 19)
	ctx := t.Context()
	owner := createSlugWorkspace(t, iso.Pool, posterDesignerSlug)
	store := catalog.NewStore(iso.Pool, nil)

	initial, err := store.RenameDesignerSlug(ctx, owner, posterDesignerSlug, nil)
	require.NoError(t, err)
	require.Equal(t, int64(1), initial.ProfileRevision)
	require.Empty(t, initial.RetiredSlugs)

	first, err := store.RenameDesignerSlug(ctx, owner, "studio-nadia", &initial.ProfileRevision)
	require.NoError(t, err)
	require.Equal(t, int64(2), first.ProfileRevision)
	require.Equal(t, owner, first.WorkspaceID)
	require.Len(t, first.RetiredSlugs, 1)
	require.Equal(t, posterDesignerSlug, first.RetiredSlugs[0].Slug)
	require.False(t, first.RetiredSlugs[0].RetiredAt.IsZero())

	// Neither current nor historical slugs expose the unpublished Profile.
	for _, slug := range []string{posterDesignerSlug, "studio-nadia"} {
		_, err := store.ResolveDesignerProfile(ctx, slug)
		require.ErrorIs(t, err, catalog.ErrNotFound)
	}
	_, err = iso.Pool.Exec(ctx, `UPDATE workspaces SET profile_published = true WHERE id = $1`, owner)
	require.NoError(t, err)

	second, err := store.RenameDesignerSlug(ctx, owner, "nadia-karya", nil)
	require.NoError(t, err)
	require.Equal(t, int64(3), second.ProfileRevision)
	require.Equal(t, owner, second.WorkspaceID)
	require.Len(t, second.RetiredSlugs, 2)
	require.Contains(t, second.RetiredSlugs, first.RetiredSlugs[0])
	noOp, err := store.RenameDesignerSlug(ctx, owner, "nadia-karya", &second.ProfileRevision)
	require.NoError(t, err)
	require.Equal(t, second, noOp)
	otherRetired := catalog.RetiredDesignerSlug{}
	for _, retired := range second.RetiredSlugs {
		if retired.Slug == "studio-nadia" {
			otherRetired = retired
		}
	}
	require.False(t, otherRetired.RetiredAt.IsZero())

	for _, slug := range []string{posterDesignerSlug, "studio-nadia", "nadia-karya"} {
		assertProfileResolution(t, store, owner, slug, "nadia-karya")
	}

	reclaimed, err := store.RenameDesignerSlug(ctx, owner, posterDesignerSlug, nil)
	require.NoError(t, err)
	require.Equal(t, int64(4), reclaimed.ProfileRevision)
	require.Equal(t, owner, reclaimed.WorkspaceID)
	require.Equal(t, posterDesignerSlug, reclaimed.DesignerSlug)
	require.Len(t, reclaimed.RetiredSlugs, 2)
	require.Contains(t, reclaimed.RetiredSlugs, otherRetired)
	for _, retired := range reclaimed.RetiredSlugs {
		switch retired.Slug {
		case "studio-nadia":
			require.Equal(t, otherRetired, retired)
		case "nadia-karya":
			require.False(t, retired.RetiredAt.Before(otherRetired.RetiredAt))
		default:
			t.Fatalf("unexpected retired slug %q", retired.Slug)
		}
	}

	for _, slug := range []string{posterDesignerSlug, "studio-nadia", "nadia-karya"} {
		assertProfileResolution(t, store, owner, slug, posterDesignerSlug)
	}

	_, err = store.ResolveDesignerProfile(ctx, "missing-studio")
	require.ErrorIs(t, err, catalog.ErrNotFound)
	var pgErr *pgconn.PgError
	require.ErrorAs(t, db.MigrateDown(ctx, iso.DatabaseURL, iso.MigrationsDir), &pgErr)
	require.Equal(t, "23514", pgErr.Code, "rollback must preserve alias history")
	assertProfileResolution(t, store, owner, "studio-nadia", posterDesignerSlug)
}

func TestDesignerSlugRevisionLimitPreservesReservations(t *testing.T) {
	iso := testutil.NewMigratedDB(t)
	ctx := t.Context()
	owner := createSlugWorkspace(t, iso.Pool, posterDesignerSlug)
	other := createSlugWorkspace(t, iso.Pool, "other-studio")
	store := catalog.NewStore(iso.Pool, nil)
	const limit = int64(9_007_199_254_740_991)
	_, err := iso.Pool.Exec(ctx, `UPDATE workspaces SET profile_revision = $2 WHERE id = $1`, owner, limit)
	require.NoError(t, err)

	_, err = store.RenameDesignerSlug(ctx, owner, "studio-nadia", nil)
	assertSlugConflict(t, err, "revision_exhausted", "/profileRevision")
	state, err := store.RenameDesignerSlug(ctx, owner, posterDesignerSlug, nil)
	require.NoError(t, err)
	require.Equal(t, limit, state.ProfileRevision)
	require.Empty(t, state.RetiredSlugs)

	_, err = store.RenameDesignerSlug(ctx, other, "studio-nadia", nil)
	require.NoError(t, err, "the failed rename must leave the candidate slug unclaimed")
	_, err = store.RenameDesignerSlug(ctx, other, posterDesignerSlug, nil)
	assertSlugConflict(t, err, "designer_slug_conflict", "/designerSlug")
}

func TestDesignerSlugConcurrentClaims(t *testing.T) {
	t.Run("two Workspaces compete for a free slug", func(t *testing.T) {
		iso := testutil.NewMigratedDB(t)
		store := catalog.NewStore(iso.Pool, nil)
		first := createSlugWorkspace(t, iso.Pool, "first-studio")
		second := createSlugWorkspace(t, iso.Pool, "second-studio")
		const target = "shared-studio"
		results := raceSlugRenames(t, store,
			slugRename{workspace: first, slug: target},
			slugRename{workspace: second, slug: target},
		)
		winnerIndex, loserIndex := 0, 1
		if results[0].err != nil {
			winnerIndex, loserIndex = 1, 0
		}
		owners := []uuid.UUID{first, second}
		originalSlugs := []string{"first-studio", "second-studio"}
		winner := results[winnerIndex]
		require.NoError(t, winner.err)
		require.Equal(t, owners[winnerIndex], winner.state.WorkspaceID)
		require.Equal(t, target, winner.state.DesignerSlug)
		require.Equal(t, int64(2), winner.state.ProfileRevision)
		require.Len(t, winner.state.RetiredSlugs, 1)
		require.Equal(t, originalSlugs[winnerIndex], winner.state.RetiredSlugs[0].Slug)
		assertSlugConflict(t, results[loserIndex].err, "designer_slug_conflict", "/designerSlug")

		loser, err := store.RenameDesignerSlug(t.Context(), owners[loserIndex], originalSlugs[loserIndex], nil)
		require.NoError(t, err)
		require.Equal(t, int64(1), loser.ProfileRevision)
		require.Empty(t, loser.RetiredSlugs)
	})

	t.Run("two edits of the same Profile revision", func(t *testing.T) {
		iso := testutil.NewMigratedDB(t)
		store := catalog.NewStore(iso.Pool, nil)
		owner := createSlugWorkspace(t, iso.Pool, posterDesignerSlug)
		revision := int64(1)
		results := raceSlugRenames(t, store,
			slugRename{workspace: owner, slug: "studio-nadia", revision: &revision},
			slugRename{workspace: owner, slug: "nadia-karya", revision: &revision},
		)
		winner, loser := results[0], results[1]
		if winner.err != nil {
			winner, loser = loser, winner
		}
		require.NoError(t, winner.err)
		require.Equal(t, int64(2), winner.state.ProfileRevision)
		require.Len(t, winner.state.RetiredSlugs, 1)
		require.Equal(t, posterDesignerSlug, winner.state.RetiredSlugs[0].Slug)
		assertSlugConflict(t, loser.err, "profile_revision_conflict", "/expectedProfileRevision")

		current, err := store.RenameDesignerSlug(t.Context(), owner, winner.state.DesignerSlug, nil)
		require.NoError(t, err)
		require.Equal(t, winner.state, current)
	})

	for _, target := range []string{"studio-nadia", posterDesignerSlug} {
		t.Run("another Workspace cannot claim "+target+" during reclaim", func(t *testing.T) {
			iso := testutil.NewMigratedDB(t)
			ctx := t.Context()
			store := catalog.NewStore(iso.Pool, nil)
			owner := createSlugWorkspace(t, iso.Pool, posterDesignerSlug)
			other := createSlugWorkspace(t, iso.Pool, "other-studio")
			_, err := iso.Pool.Exec(ctx, `UPDATE workspaces SET profile_published = true WHERE id = $1`, owner)
			require.NoError(t, err)
			before, err := store.RenameDesignerSlug(ctx, owner, "studio-nadia", nil)
			require.NoError(t, err)

			results := raceSlugRenames(t, store,
				slugRename{workspace: owner, slug: posterDesignerSlug},
				slugRename{workspace: other, slug: target},
			)
			require.NoError(t, results[0].err)
			require.Equal(t, before.ProfileRevision+1, results[0].state.ProfileRevision)
			require.Len(t, results[0].state.RetiredSlugs, 1)
			require.Equal(t, "studio-nadia", results[0].state.RetiredSlugs[0].Slug)
			assertSlugConflict(t, results[1].err, "designer_slug_conflict", "/designerSlug")
			loser, err := store.RenameDesignerSlug(ctx, other, "other-studio", nil)
			require.NoError(t, err)
			require.Equal(t, int64(1), loser.ProfileRevision)
			require.Empty(t, loser.RetiredSlugs)
			assertProfileResolution(t, store, owner, target, posterDesignerSlug)
		})
	}
}

func TestDesignerSlugNewWorkspaceRacesWithRename(t *testing.T) {
	iso := testutil.NewMigratedDB(t)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	store := catalog.NewStore(iso.Pool, nil)
	owner := createSlugWorkspace(t, iso.Pool, posterDesignerSlug)

	// Pause the new Workspace after its unique key is acquired and before its
	// permanent reservation is written, so the competing rename must wait.
	_, err := iso.Pool.Exec(ctx, `
		CREATE FUNCTION public.pause_slug_insertion() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN
			PERFORM pg_advisory_xact_lock(184);
			RETURN NEW;
		END;
		$$;
		CREATE TRIGGER a_pause_slug_insertion AFTER INSERT ON public.workspaces
		FOR EACH ROW EXECUTE FUNCTION public.pause_slug_insertion();
	`)
	require.NoError(t, err)
	gate, err := iso.Pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = gate.Rollback(ctx) }()
	_, err = gate.Exec(ctx, `SELECT pg_advisory_xact_lock(184)`)
	require.NoError(t, err)

	designer, newcomer := uuid.New(), uuid.New()
	_, err = iso.Pool.Exec(ctx, `
		INSERT INTO designers (id, email, password_hash) VALUES ($1, 'new-studio@example.com', 'test-placeholder')
	`, designer)
	require.NoError(t, err)
	createConn, err := iso.Pool.Acquire(ctx)
	require.NoError(t, err)
	createPID := createConn.Conn().PgConn().PID()
	created := make(chan error, 1)
	go func() {
		defer createConn.Release()
		_, err := createConn.Exec(ctx, `
			INSERT INTO workspaces (id, designer_id, designer_slug, working_hours)
			VALUES ($1, $2, 'shared-studio', '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]')
		`, newcomer, designer)
		created <- err
	}()

	waitForBlocker := func(pid uint32) {
		t.Helper()
		require.Eventually(t, func() bool {
			var waiting bool
			err := iso.Pool.QueryRow(ctx, `
				SELECT EXISTS (
					SELECT 1 FROM pg_stat_activity
					WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))
				)
			`, int32(pid)).Scan(&waiting)
			return err == nil && waiting
		}, 5*time.Second, 10*time.Millisecond)
	}
	waitForBlocker(gate.Conn().PgConn().PID())

	renamed := make(chan error, 1)
	go func() {
		_, err := store.RenameDesignerSlug(ctx, owner, "shared-studio", nil)
		renamed <- err
	}()
	waitForBlocker(createPID)

	require.NoError(t, gate.Commit(ctx))
	require.NoError(t, <-created)
	assertSlugConflict(t, <-renamed, "designer_slug_conflict", "/designerSlug")

	newState, err := store.RenameDesignerSlug(ctx, newcomer, "shared-studio", nil)
	require.NoError(t, err)
	require.Equal(t, int64(1), newState.ProfileRevision)
	require.Empty(t, newState.RetiredSlugs)
	oldState, err := store.RenameDesignerSlug(ctx, owner, posterDesignerSlug, nil)
	require.NoError(t, err)
	require.Equal(t, int64(1), oldState.ProfileRevision)
	require.Empty(t, oldState.RetiredSlugs)
}

func assertProfileResolution(t *testing.T, store *catalog.Store, owner uuid.UUID, requested, canonical string) {
	t.Helper()
	resolution, err := store.ResolveDesignerProfile(t.Context(), requested)
	require.NoError(t, err)
	require.Equal(t, owner, resolution.WorkspaceID)
	require.Equal(t, catalog.SlugResolution{
		RequestedDesignerSlug: requested,
		CanonicalDesignerSlug: canonical,
		ResolvedViaAlias:      requested != canonical,
		CanonicalPath:         "/designers/" + canonical,
		DestinationKind:       "designer_profile",
	}, resolution.SlugResolution)
}

func assertSlugConflict(t *testing.T, err error, code, pointer string) {
	t.Helper()
	var conflict *catalog.ConflictError
	require.ErrorAs(t, err, &conflict)
	require.Equal(t, code, conflict.Code)
	require.Len(t, conflict.Violations, 1)
	require.Equal(t, pointer, conflict.Violations[0].Pointer)
}

type slugRename struct {
	workspace uuid.UUID
	slug      string
	revision  *int64
}

type slugRenameResult struct {
	state catalog.DesignerSlugState
	err   error
}

func raceSlugRenames(t *testing.T, store *catalog.Store, requests ...slugRename) []slugRenameResult {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()

	var ready, done sync.WaitGroup
	start := make(chan struct{})
	results := make([]slugRenameResult, len(requests))
	ready.Add(len(requests))
	for i, request := range requests {
		done.Go(func() {
			ready.Done()
			<-start
			results[i].state, results[i].err = store.RenameDesignerSlug(ctx, request.workspace, request.slug, request.revision)
		})
	}
	ready.Wait()
	close(start)
	done.Wait()
	return results
}
