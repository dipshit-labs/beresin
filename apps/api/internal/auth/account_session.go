package auth

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// ErrInvalidAccountSession indicates a missing, invalid, expired, or revoked Account session.
var ErrInvalidAccountSession = errors.New("invalid account session")

// AccountIdentity is the private identity resolved from an Account session.
type AccountIdentity struct {
	AccountID     uuid.UUID
	EmailVerified bool
	WorkspaceID   *uuid.UUID
}

// AuthenticateAccount resolves a live Account session using only its opaque token.
func (s *Service) AuthenticateAccount(ctx context.Context, token string) (AccountIdentity, error) {
	return authenticateAccount(ctx, s.pool, token)
}

// SignOutAccount revokes only the presented live Account session.
func (s *Service) SignOutAccount(ctx context.Context, token string) error {
	if token == "" {
		return ErrInvalidAccountSession
	}

	tag, err := s.pool.Exec(ctx, `
		UPDATE account_sessions
		SET revoked_at = clock_timestamp()
		WHERE token_hash = $1
		  AND revoked_at IS NULL
		  AND expires_at > clock_timestamp()
	`, HashToken(token))
	if err != nil {
		return fmt.Errorf("revoking account session: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrInvalidAccountSession
	}
	return nil
}

const liveAccountSessionFrom = `
	FROM account_sessions s
	JOIN accounts a ON a.id = s.account_id
	LEFT JOIN account_workspaces w ON w.account_id = a.id
	WHERE s.token_hash = $1
	  AND s.revoked_at IS NULL
	  AND s.expires_at > clock_timestamp()
`

func authenticateAccount(ctx context.Context, db accountQueryer, token string) (AccountIdentity, error) {
	if token == "" {
		return AccountIdentity{}, ErrInvalidAccountSession
	}

	var identity AccountIdentity
	err := db.QueryRow(ctx, `SELECT a.id, a.email_verified, w.id`+liveAccountSessionFrom, HashToken(token)).Scan(&identity.AccountID, &identity.EmailVerified, &identity.WorkspaceID)
	if errors.Is(err, pgx.ErrNoRows) {
		return AccountIdentity{}, ErrInvalidAccountSession
	}
	if err != nil {
		return AccountIdentity{}, fmt.Errorf("looking up account session: %w", err)
	}
	return identity, nil
}
