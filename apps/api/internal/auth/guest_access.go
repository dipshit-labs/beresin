package auth

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const (
	verificationTTL = 15 * time.Minute
	resendCooldown  = time.Minute
	GuestSessionTTL = 7 * 24 * time.Hour
)

// ErrInvalidGuestVerification covers expired, consumed, and mismatched tokens.
var ErrInvalidGuestVerification = errors.New("invalid guest verification")

// GuestVerification is a newly issued link for one Commission.
type GuestVerification struct {
	Email     string
	Token     string
	ExpiresAt time.Time
	Demo      bool
}

// IssueGuestVerification issues a link inside the caller's Commission intake transaction.
func IssueGuestVerification(ctx context.Context, tx pgx.Tx, id uuid.UUID, email string, demo bool) (GuestVerification, error) {
	token, hash, err := GenerateToken()
	if err != nil {
		return GuestVerification{}, err
	}
	out := GuestVerification{Email: email, Token: token, Demo: demo}
	err = tx.QueryRow(ctx, `
		INSERT INTO guest_verification_tokens (id, commission_id, token_hash, created_at, expires_at)
		SELECT $1, $2, $3, issued_at, issued_at + make_interval(secs => $4)
		FROM (SELECT clock_timestamp() AS issued_at) clock
		RETURNING expires_at
	`, uuid.New(), id, hash, verificationTTL.Seconds()).Scan(&out.ExpiresAt)
	if err != nil {
		return GuestVerification{}, fmt.Errorf("issuing Guest Client verification: %w", err)
	}
	return out, nil
}

// ResendGuestVerification serializes issuance per Commission. Unknown or throttled IDs
// and unavailable delivery return no verification so the caller can send the same response.
func (s *Service) ResendGuestVerification(ctx context.Context, id uuid.UUID, reserveDelivery func(demo bool) bool) (GuestVerification, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return GuestVerification{}, fmt.Errorf("starting verification resend: %w", err)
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
		return GuestVerification{}, nil
	}
	if err != nil {
		return GuestVerification{}, fmt.Errorf("locking Commission for verification resend: %w", err)
	}
	var coolingDown bool
	err = tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM guest_verification_tokens
			WHERE commission_id = $1 AND created_at > clock_timestamp() - make_interval(secs => $2)
		)
	`, id, resendCooldown.Seconds()).Scan(&coolingDown)
	if err != nil {
		return GuestVerification{}, fmt.Errorf("checking verification resend cooldown: %w", err)
	}
	if coolingDown || !reserveDelivery(demo) {
		return GuestVerification{}, nil
	}

	// Existing links keep their remaining lifetime if delivery of the replacement fails.
	out, err := IssueGuestVerification(ctx, tx, id, email, demo)
	if err != nil {
		return GuestVerification{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return GuestVerification{}, fmt.Errorf("committing verification resend: %w", err)
	}
	return out, nil
}

// RedeemGuestVerification consumes a token and issues a server-side Commission session atomically.
func (s *Service) RedeemGuestVerification(ctx context.Context, id uuid.UUID, token string) (string, error) {
	session, hash, err := GenerateToken()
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
	`, id, HashToken(token), uuid.New(), hash, GuestSessionTTL.Seconds())
	if err != nil {
		return "", fmt.Errorf("redeeming Guest Client verification: %w", err)
	}
	if tag.RowsAffected() != 1 {
		return "", ErrInvalidGuestVerification
	}
	return session, nil
}

func (s *Service) AuthenticateGuest(ctx context.Context, token string) (uuid.UUID, error) {
	var id uuid.UUID
	err := s.pool.QueryRow(ctx, `
		SELECT commission_id FROM guest_sessions
		WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > clock_timestamp()
	`, HashToken(token)).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, ErrUnauthorized
	}
	if err != nil {
		return uuid.Nil, fmt.Errorf("authenticating Guest Client session: %w", err)
	}
	return id, nil
}
