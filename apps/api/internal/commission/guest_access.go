package commission

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
)

// GuestAccess identifies the current verified session scoped to a Commission.
type GuestAccess struct {
	CommissionID uuid.UUID
	SessionHash  string
}

func (g GuestAccess) verify(ctx context.Context, tx pgx.Tx) error {
	var valid bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM guest_sessions
		WHERE commission_id = $1 AND token_hash = $2 AND revoked_at IS NULL
		  AND expires_at > clock_timestamp())
	`, g.CommissionID, g.SessionHash).Scan(&valid)
	if err != nil {
		return err
	}
	if !valid {
		return auth.ErrUnauthorized
	}
	return nil
}

func lockGuestCommission(ctx context.Context, tx pgx.Tx, guest GuestAccess) (lockedCommission, error) {
	var workspaceID uuid.UUID
	err := tx.QueryRow(ctx, `SELECT w.id FROM commissions c JOIN workspaces w ON w.id = c.workspace_id
		WHERE c.id = $1 FOR KEY SHARE OF w`, guest.CommissionID).Scan(&workspaceID)
	if err != nil {
		return lockedCommission{}, projectMissing(err)
	}
	c, err := lockCommission(ctx, tx, guest.CommissionID, &workspaceID)
	if err != nil {
		return lockedCommission{}, err
	}
	return c, guest.verify(ctx, tx)
}
