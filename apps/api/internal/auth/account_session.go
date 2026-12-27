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
	if token == "" {
		return AccountIdentity{}, ErrInvalidAccountSession
	}

	var identity AccountIdentity
	err := s.pool.QueryRow(ctx, `
		SELECT a.id, a.email_verified, w.id
		FROM account_sessions s
		JOIN accounts a ON a.id = s.account_id
		LEFT JOIN account_workspaces w ON w.account_id = a.id
		WHERE s.token_hash = $1
		  AND s.revoked_at IS NULL
		  AND s.expires_at > clock_timestamp()
	`, HashToken(token)).Scan(&identity.AccountID, &identity.EmailVerified, &identity.WorkspaceID)
	if errors.Is(err, pgx.ErrNoRows) {
		return AccountIdentity{}, ErrInvalidAccountSession
	}
	if err != nil {
		return AccountIdentity{}, fmt.Errorf("looking up account session: %w", err)
	}
	return identity, nil
}
