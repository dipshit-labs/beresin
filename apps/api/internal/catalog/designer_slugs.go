package catalog

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// DesignerSlugState is the owner-visible slug history and its current Profile revision.
type DesignerSlugState struct {
	WorkspaceID     uuid.UUID             `json:"workspaceId"`
	DesignerSlug    string                `json:"designerSlug"`
	ProfileRevision int64                 `json:"profileRevision"`
	RetiredSlugs    []RetiredDesignerSlug `json:"retiredSlugs"`
}

type RetiredDesignerSlug struct {
	Slug      string    `json:"slug"`
	RetiredAt time.Time `json:"retiredAt"`
}

// SlugResolution is the public v2 metadata for the requested Profile or Service destination.
type SlugResolution struct {
	RequestedDesignerSlug string `json:"requestedDesignerSlug"`
	CanonicalDesignerSlug string `json:"canonicalDesignerSlug"`
	ResolvedViaAlias      bool   `json:"resolvedViaAlias"`
	CanonicalPath         string `json:"canonicalPath"`
	DestinationKind       string `json:"destinationKind"`
}

type DesignerProfileResolution struct {
	WorkspaceID uuid.UUID `json:"-"`
	SlugResolution
}

// RenameDesignerSlug changes the slug of the caller's authorized Workspace. The
// database trigger reserves the new slug and retires the old one in the same write.
func (s *Store) RenameDesignerSlug(ctx context.Context, workspaceID uuid.UUID, slug string, expectedRevision *int64) (DesignerSlugState, error) {
	if !validSlug(slug) {
		return DesignerSlugState{}, validationErr("invalid_profile_configuration", "Designer slug is invalid.", FieldViolation{
			Pointer: "/designerSlug",
			Message: "must be lowercase kebab-case and be at most 80 characters",
		})
	}

	state := DesignerSlugState{WorkspaceID: workspaceID}
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `
			SELECT designer_slug, profile_revision
			FROM public.workspaces WHERE id = $1 FOR UPDATE
		`, workspaceID).Scan(&state.DesignerSlug, &state.ProfileRevision)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("locking Workspace for Designer slug change: %w", err)
		}
		if expectedRevision != nil && *expectedRevision != state.ProfileRevision {
			return slugConflict("profile_revision_conflict", "/expectedProfileRevision", "Profile revision does not match the current revision.")
		}
		if state.DesignerSlug != slug {
			err = tx.QueryRow(ctx, `
				UPDATE public.workspaces SET designer_slug = $2 WHERE id = $1
				RETURNING designer_slug, profile_revision
			`, workspaceID, slug).Scan(&state.DesignerSlug, &state.ProfileRevision)
			if err != nil {
				return fmt.Errorf("changing Designer slug: %w", err)
			}
		}

		rows, err := tx.Query(ctx, `
			SELECT slug, retired_at FROM public.workspace_slug_aliases
			WHERE workspace_id = $1 AND retired_at IS NOT NULL
			ORDER BY retired_at, slug
		`, workspaceID)
		if err != nil {
			return fmt.Errorf("reading retired Designer slugs: %w", err)
		}
		state.RetiredSlugs, err = pgx.CollectRows(rows, pgx.RowToStructByPos[RetiredDesignerSlug])
		if err != nil {
			return fmt.Errorf("reading retired Designer slugs: %w", err)
		}
		for i := range state.RetiredSlugs {
			state.RetiredSlugs[i].RetiredAt = state.RetiredSlugs[i].RetiredAt.UTC()
		}
		return nil
	})
	if err != nil {
		if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok {
			switch pgErr.ConstraintName {
			case "workspace_slug_aliases_pkey", "workspaces_designer_slug_key":
				return DesignerSlugState{}, slugConflict("designer_slug_conflict", "/designerSlug", "Designer slug is already reserved.")
			case "workspaces_profile_revision_check":
				return DesignerSlugState{}, slugConflict("revision_exhausted", "/profileRevision", "Profile revision limit reached.")
			}
		}
		return DesignerSlugState{}, err
	}
	return state, nil
}

// ResolveDesignerProfile resolves a published Profile directly to its current Workspace slug.
func (s *Store) ResolveDesignerProfile(ctx context.Context, requestedSlug string) (DesignerProfileResolution, error) {
	var resolution DesignerProfileResolution
	var canonicalSlug string
	err := s.pool.QueryRow(ctx, `
		SELECT w.id, w.designer_slug
		FROM public.workspace_slug_aliases alias
		JOIN public.workspaces w ON w.id = alias.workspace_id
		WHERE alias.slug = $1 AND w.profile_published
	`, requestedSlug).Scan(&resolution.WorkspaceID, &canonicalSlug)
	if errors.Is(err, pgx.ErrNoRows) {
		return DesignerProfileResolution{}, ErrNotFound
	}
	if err != nil {
		return DesignerProfileResolution{}, fmt.Errorf("resolving Designer Profile slug: %w", err)
	}
	resolution.SlugResolution = SlugResolution{
		RequestedDesignerSlug: requestedSlug,
		CanonicalDesignerSlug: canonicalSlug,
		ResolvedViaAlias:      requestedSlug != canonicalSlug,
		CanonicalPath:         "/designers/" + canonicalSlug,
		DestinationKind:       "designer_profile",
	}
	return resolution, nil
}

// DirectServiceSlugResolution builds the canonical destination from the resolved Service.
func DirectServiceSlugResolution(requestedSlug, canonicalSlug, serviceSlug string) SlugResolution {
	return SlugResolution{
		RequestedDesignerSlug: requestedSlug,
		CanonicalDesignerSlug: canonicalSlug,
		ResolvedViaAlias:      requestedSlug != canonicalSlug,
		CanonicalPath:         "/designers/" + canonicalSlug + "/services/" + serviceSlug,
		DestinationKind:       "direct_service",
	}
}

func slugConflict(code, pointer, message string) *ConflictError {
	return &ConflictError{
		Code:       code,
		Message:    message,
		Violations: []FieldViolation{{Pointer: pointer, Message: message}},
	}
}
