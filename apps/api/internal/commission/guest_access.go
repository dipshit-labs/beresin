package commission

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
)

const (
	verificationTTL = 15 * time.Minute
	resendCooldown  = time.Minute
	GuestSessionTTL = 7 * 24 * time.Hour
)

type Verification struct {
	Email     string
	Token     string
	ExpiresAt time.Time
	Demo      bool
}

func issueVerification(ctx context.Context, tx pgx.Tx, id uuid.UUID, email string, demo bool) (Verification, error) {
	token, hash, err := auth.GenerateToken()
	if err != nil {
		return Verification{}, err
	}
	out := Verification{Email: email, Token: token, Demo: demo}
	err = tx.QueryRow(ctx, `
		INSERT INTO guest_verification_tokens (id, commission_id, token_hash, created_at, expires_at)
		SELECT $1, $2, $3, issued_at, issued_at + make_interval(secs => $4)
		FROM (SELECT clock_timestamp() AS issued_at) clock
		RETURNING expires_at
	`, uuid.New(), id, hash, verificationTTL.Seconds()).Scan(&out.ExpiresAt)
	if err != nil {
		return Verification{}, fmt.Errorf("issuing Guest Client verification: %w", err)
	}
	return out, nil
}

// ResendVerification serializes issuance per Commission. Unknown or throttled IDs
// return no verification so the caller can send the same response in either case.
func (s *Store) ResendVerification(ctx context.Context, id uuid.UUID) (Verification, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Verification{}, fmt.Errorf("starting verification resend: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var email string
	var demo bool
	err = tx.QueryRow(ctx, `
		SELECT b.client_email, w.is_demo
		FROM commissions c
		JOIN briefs b ON b.commission_id = c.id
		JOIN workspaces w ON w.id = c.workspace_id
		WHERE c.id = $1
		FOR NO KEY UPDATE OF c
	`, id).Scan(&email, &demo)
	if errors.Is(err, pgx.ErrNoRows) {
		return Verification{}, nil
	}
	if err != nil {
		return Verification{}, fmt.Errorf("locking Commission for verification resend: %w", err)
	}
	var coolingDown bool
	err = tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM guest_verification_tokens
			WHERE commission_id = $1 AND created_at > clock_timestamp() - make_interval(secs => $2)
		)
	`, id, resendCooldown.Seconds()).Scan(&coolingDown)
	if err != nil {
		return Verification{}, fmt.Errorf("checking verification resend cooldown: %w", err)
	}
	if coolingDown {
		return Verification{}, nil
	}

	if _, err := tx.Exec(ctx, `
		UPDATE guest_verification_tokens SET consumed_at = clock_timestamp()
		WHERE commission_id = $1 AND consumed_at IS NULL AND expires_at > clock_timestamp()
	`, id); err != nil {
		return Verification{}, fmt.Errorf("invalidating previous verification: %w", err)
	}
	out, err := issueVerification(ctx, tx, id, email, demo)
	if err != nil {
		return Verification{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Verification{}, fmt.Errorf("committing verification resend: %w", err)
	}
	return out, nil
}

// RedeemVerification consumes a token and issues a server-side Commission session atomically.
func (s *Store) RedeemVerification(ctx context.Context, id uuid.UUID, token string) (string, error) {
	session, hash, err := auth.GenerateToken()
	if err != nil {
		return "", err
	}
	tag, err := s.pool.Exec(ctx, `
		WITH redeemed AS (
			UPDATE guest_verification_tokens SET consumed_at = clock_timestamp()
			WHERE commission_id = $1 AND token_hash = $2
			  AND consumed_at IS NULL AND expires_at > clock_timestamp()
			RETURNING commission_id
		)
		INSERT INTO guest_sessions (id, commission_id, token_hash, expires_at)
		SELECT $3, commission_id, $4, clock_timestamp() + make_interval(secs => $5) FROM redeemed
	`, id, auth.HashToken(token), uuid.New(), hash, GuestSessionTTL.Seconds())
	if err != nil {
		return "", fmt.Errorf("redeeming Guest Client verification: %w", err)
	}
	if tag.RowsAffected() != 1 {
		return "", ErrInvalidVerification
	}
	return session, nil
}

func (s *Store) AuthenticateGuest(ctx context.Context, token string) (uuid.UUID, error) {
	var id uuid.UUID
	err := s.pool.QueryRow(ctx, `
		SELECT commission_id FROM guest_sessions
		WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > clock_timestamp()
	`, auth.HashToken(token)).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, auth.ErrUnauthorized
	}
	if err != nil {
		return uuid.Nil, fmt.Errorf("authenticating Guest Client session: %w", err)
	}
	return id, nil
}
