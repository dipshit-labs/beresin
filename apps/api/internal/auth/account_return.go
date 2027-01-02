package auth

import (
	"context"
	"fmt"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const dashboardPath = "/dashboard"

var (
	returnSlug = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	returnID   = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
)

type accountQueryer interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

// ReturnDestination is the in-app destination Go authorized for this action.
type ReturnDestination struct {
	Path            string `json:"path"`
	FallbackApplied bool   `json:"fallbackApplied"`
}

// ResolveAccountReturn resolves a candidate path against allowed in-app routes and the Account's authority.
func (s *Service) ResolveAccountReturn(ctx context.Context, identity AccountIdentity, path string) (ReturnDestination, error) {
	return resolveAccountReturn(ctx, s.pool, identity, path)
}

func resolveAccountReturn(ctx context.Context, db accountQueryer, identity AccountIdentity, path string) (ReturnDestination, error) {
	fallback := ReturnDestination{Path: dashboardPath, FallbackApplied: true}
	if len(path) == 0 || len(path) > 256 || path[0] != '/' {
		return fallback, nil
	}

	segments := strings.Split(path[1:], "/")
	var allowed bool
	var err error
	switch segments[0] {
	case "dashboard":
		allowed = len(segments) == 1
	case "designers":
		allowed, err = publicAccountReturn(ctx, db, segments)
	case "commissions":
		if identity.AccountID != uuid.Nil && len(segments) == 2 && returnID.MatchString(segments[1]) {
			err = db.QueryRow(ctx, `
				SELECT EXISTS (
					SELECT 1 FROM commissions
					WHERE id = $1 AND (client_account_id = $2 OR workspace_id = $3)
				)
			`, segments[1], identity.AccountID, identity.WorkspaceID).Scan(&allowed)
		}
	case "workspace":
		if identity.WorkspaceID != nil {
			allowed, err = workspaceAccountReturn(ctx, db, *identity.WorkspaceID, segments)
		}
	}
	if err != nil {
		return fallback, fmt.Errorf("resolving Account return: %w", err)
	}
	if allowed {
		return ReturnDestination{Path: path}, nil
	}
	return fallback, nil
}

func publicAccountReturn(ctx context.Context, db accountQueryer, segments []string) (bool, error) {
	if len(segments) < 2 || !validReturnSlug(segments[1]) {
		return false, nil
	}
	var exists bool
	if len(segments) == 2 {
		err := db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM workspace_slug_aliases WHERE slug = $1)`, segments[1]).Scan(&exists)
		return exists, err
	}
	if (len(segments) != 4 && (len(segments) != 5 || segments[4] != "brief")) ||
		segments[2] != "services" || !validReturnSlug(segments[3]) {
		return false, nil
	}
	err := db.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM workspace_slug_aliases alias JOIN services s ON s.workspace_id = alias.workspace_id
			WHERE alias.slug = $1 AND s.slug = $2 AND s.archived_at IS NULL
		)
	`, segments[1], segments[3]).Scan(&exists)
	return exists, err
}

func validReturnSlug(slug string) bool {
	return len(slug) <= 80 && returnSlug.MatchString(slug)
}

func workspaceAccountReturn(ctx context.Context, db accountQueryer, workspaceID uuid.UUID, segments []string) (bool, error) {
	switch len(segments) {
	case 1:
		return true, nil
	case 2:
		switch segments[1] {
		case "inbox", "projects", "services", "settings":
			return true, nil
		}
	case 3:
		if !returnID.MatchString(segments[2]) {
			return false, nil
		}
		var exists bool
		switch segments[1] {
		case "inbox":
			err := db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM commissions WHERE workspace_id = $1 AND id = $2)`, workspaceID, segments[2]).Scan(&exists)
			return exists, err
		case "projects":
			err := db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM projects WHERE workspace_id = $1 AND id = $2)`, workspaceID, segments[2]).Scan(&exists)
			return exists, err
		}
	}
	return false, nil
}
