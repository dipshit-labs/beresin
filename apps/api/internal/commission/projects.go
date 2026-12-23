package commission

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
)

// ProjectAccess scopes a Project to its Designer's Workspace or a verified Guest session.
type ProjectAccess struct {
	WorkspaceID, ProjectID uuid.UUID
	CommissionID           uuid.UUID
	GuestSessionHash       string
	lockCapacity           bool
}

type lockedProject struct {
	id, commissionID, workspaceID uuid.UUID
	status, commissionStatus      string
}

var (
	errProjectCompleted = &Conflict{"project_completed", "The Project has already been completed."}
	errFinalPending     = &Conflict{"final_delivery_pending", "The Project is awaiting Client acceptance of the final delivery."}
)

const projectScopeSQL = `((p.workspace_id = $1 AND p.id = $2) OR
	(p.commission_id = $3 AND $4::text <> ''))`

func projectMissing(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

func editProject[T any](ctx context.Context, s *Store, access ProjectAccess, edit func(pgx.Tx, lockedProject) (T, error)) (T, error) {
	var result T
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		args := []any{access.WorkspaceID, access.ProjectID, access.CommissionID, access.GuestSessionHash}
		// Follow Workspace -> Commission lock order. The Commission lock also
		// serializes completion, review decisions, and version number allocation.
		workspaceLock := " FOR KEY SHARE OF w"
		if access.lockCapacity {
			workspaceLock = " FOR NO KEY UPDATE OF w"
		}
		var p lockedProject
		if err := tx.QueryRow(ctx, `SELECT w.id, p.id, p.commission_id FROM projects p
			JOIN workspaces w ON w.id = p.workspace_id WHERE `+projectScopeSQL+workspaceLock,
			args...).Scan(&p.workspaceID, &p.id, &p.commissionID); err != nil {
			return projectMissing(err)
		}
		c, err := lockCommission(ctx, tx, p.commissionID, &p.workspaceID)
		if err != nil {
			return err
		}
		p.commissionStatus = c.status
		// Read status after obtaining the lock to observe any preceding Project
		// write, including writes that did not update the locked Commission row.
		if err := tx.QueryRow(ctx, `SELECT status FROM projects WHERE id = $1 AND commission_id = $2 AND workspace_id = $3`,
			p.id, p.commissionID, p.workspaceID).Scan(&p.status); err != nil {
			return projectMissing(err)
		}
		if access.GuestSessionHash != "" {
			// Recheck after taking the lock. Reset can recreate deterministic
			// demo Commission IDs, but its cascades invalidate old Guest sessions.
			var valid bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM guest_sessions
				WHERE commission_id = $1 AND token_hash = $2 AND revoked_at IS NULL
				  AND expires_at > clock_timestamp())`, p.commissionID, access.GuestSessionHash).Scan(&valid); err != nil {
				return err
			}
			if !valid {
				return auth.ErrUnauthorized
			}
		}
		result, err = edit(tx, p)
		return err
	})
	return result, err
}

func (p lockedProject) requireActive() error {
	if p.status == "Completed" || p.commissionStatus != "Agreed" {
		return errProjectCompleted
	}
	return nil
}

func (s *Store) ListProjects(ctx context.Context, workspaceID uuid.UUID) (json.RawMessage, error) {
	var result json.RawMessage
	err := s.pool.QueryRow(ctx, `
		SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
			'id', p.id, 'commissionId', p.commission_id, 'serviceTitle', c.service_title_snapshot,
			'clientName', b.client_name, 'status', p.status, 'deliveryDate', p.delivery_date
		)) ORDER BY p.created_at DESC, p.id), '[]'::jsonb)
		FROM projects p
		JOIN commissions c ON c.id = p.commission_id AND c.workspace_id = p.workspace_id
		JOIN briefs b ON b.commission_id = c.id
		WHERE p.workspace_id = $1
	`, workspaceID).Scan(&result)
	return result, err
}

func (s *Store) ReadProject(ctx context.Context, workspaceID, projectID uuid.UUID) (json.RawMessage, error) {
	return readProject(ctx, s.pool, projectID, &workspaceID)
}

func readProject(ctx context.Context, q queryRower, id uuid.UUID, workspaceID *uuid.UUID) (json.RawMessage, error) {
	var result json.RawMessage
	err := q.QueryRow(ctx, `SELECT `+projectJSON+`
		FROM projects p WHERE p.id = $1 AND ($2::uuid IS NULL OR p.workspace_id = $2)
	`, id, workspaceID).Scan(&result)
	return result, projectMissing(err)
}

func (s *Store) SetProjectStatus(ctx context.Context, access ProjectAccess, status string) (json.RawMessage, error) {
	return editProject(ctx, s, access, func(tx pgx.Tx, p lockedProject) (json.RawMessage, error) {
		if err := p.requireActive(); err != nil {
			return nil, err
		}
		var pending bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM final_deliveries
			WHERE project_id = $1 AND status = 'Pending')`, p.id).Scan(&pending); err != nil {
			return nil, err
		}
		if pending && status != "In Review" {
			return nil, errFinalPending
		}
		if _, err := tx.Exec(ctx, `UPDATE projects SET status = $2, updated_at = clock_timestamp() WHERE id = $1`, p.id, status); err != nil {
			return nil, err
		}
		return readProject(ctx, tx, p.id, nil)
	})
}

func (s *Store) SetMilestoneStatus(ctx context.Context, access ProjectAccess, milestoneID uuid.UUID, status string) (json.RawMessage, error) {
	return editProject(ctx, s, access, func(tx pgx.Tx, p lockedProject) (json.RawMessage, error) {
		if err := p.requireActive(); err != nil {
			return nil, err
		}
		var result json.RawMessage
		err := tx.QueryRow(ctx, `UPDATE milestones SET status = $3, updated_at = clock_timestamp()
			WHERE id = $1 AND project_id = $2
			RETURNING jsonb_build_object('id', id, 'label', label, 'status', status)`, milestoneID, p.id, status).Scan(&result)
		return result, projectMissing(err)
	})
}
