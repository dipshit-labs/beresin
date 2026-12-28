package auth

import (
	"context"
	"errors"
	"fmt"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// AccountPasswordResetPurpose identifies tokens that can reset an Account password.
const AccountPasswordResetPurpose = "password_reset"

var (
	ErrPasswordResetTokenExpired = errors.New("password reset token expired")
	ErrInvalidPasswordResetToken = errors.New("invalid password reset token")
)

// AccountPasswordReset is the delivery payload for a single-use Account password reset link.
type AccountPasswordReset struct {
	Email     string
	Token     string
	ExpiresAt time.Time
	ReturnTo  ReturnDestination
}

// AccountPasswordResetResult reports password reset completion, full session revocation,
// and the non-private return destination for fresh sign-in.
type AccountPasswordResetResult struct {
	PasswordReset   bool              `json:"passwordReset"`
	SessionsRevoked bool              `json:"sessionsRevoked"`
	SignInRequired  bool              `json:"signInRequired"`
	ReturnTo        ReturnDestination `json:"returnTo"`
}

// RequestAccountPasswordReset issues a 30-minute reset token if the normalized email belongs to
// an Account with a linked password method (including unverified Accounts). Returns ok=false
// without error for unknown addresses and Accounts without a password method.
func (s *Service) RequestAccountPasswordReset(ctx context.Context, email, returnTo string) (AccountPasswordReset, bool, error) {
	if utf8.RuneCountInString(email) > 254 {
		return AccountPasswordReset{}, false, ErrInvalidAccountEmail
	}
	normalized := normalizeAccountEmail(email)
	if !validAccountEmail(normalized) {
		return AccountPasswordReset{}, false, ErrInvalidAccountEmail
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return AccountPasswordReset{}, false, fmt.Errorf("starting password reset request: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var accountID uuid.UUID
	var storedEmail string
	err = tx.QueryRow(ctx, `
		SELECT a.id, a.email
		FROM accounts a
		JOIN account_password_methods p ON p.account_id = a.id
		WHERE a.email = $1
		FOR SHARE OF a, p
	`, normalized).Scan(&accountID, &storedEmail)
	if errors.Is(err, pgx.ErrNoRows) {
		return AccountPasswordReset{}, false, nil
	}
	if err != nil {
		return AccountPasswordReset{}, false, fmt.Errorf("looking up Account for password reset: %w", err)
	}

	destination, err := resolveAccountReturn(ctx, tx, AccountIdentity{}, returnTo)
	if err != nil {
		return AccountPasswordReset{}, false, err
	}

	token, hash, err := GenerateToken()
	if err != nil {
		return AccountPasswordReset{}, false, err
	}
	var expiresAt time.Time
	err = tx.QueryRow(ctx, `
		INSERT INTO account_email_tokens (token_hash, account_id, purpose, expires_at)
		VALUES ($1, $2, $3, clock_timestamp() + interval '30 minutes')
		RETURNING expires_at
	`, hash, accountID, AccountPasswordResetPurpose).Scan(&expiresAt)
	if err != nil {
		return AccountPasswordReset{}, false, fmt.Errorf("issuing Account password reset token: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return AccountPasswordReset{}, false, fmt.Errorf("committing password reset request: %w", err)
	}
	return AccountPasswordReset{
		Email:     storedEmail,
		Token:     token,
		ExpiresAt: expiresAt.UTC(),
		ReturnTo:  destination,
	}, true, nil
}

// ConfirmAccountPasswordReset validates the new password, then in one transaction consumes
// the reset token, invalidates all other pending reset tokens for that Account, updates the
// password hash, and revokes every active Account session without verifying email or signing in.
func (s *Service) ConfirmAccountPasswordReset(ctx context.Context, token, newPassword, returnTo string) (AccountPasswordResetResult, error) {
	if !validNewPassword(newPassword) {
		return AccountPasswordResetResult{}, ErrInvalidNewPassword
	}

	tokenHash := HashToken(token)
	if err := s.checkPasswordResetToken(ctx, tokenHash); err != nil {
		return AccountPasswordResetResult{}, err
	}

	passwordHash, err := HashPassword(newPassword)
	if err != nil {
		return AccountPasswordResetResult{}, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return AccountPasswordResetResult{}, fmt.Errorf("starting password reset confirmation: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var accountID uuid.UUID
	err = tx.QueryRow(ctx, `
		SELECT account_id
		FROM account_email_tokens
		WHERE token_hash = $1 AND purpose = $2
	`, tokenHash, AccountPasswordResetPurpose).Scan(&accountID)
	if errors.Is(err, pgx.ErrNoRows) {
		return AccountPasswordResetResult{}, ErrInvalidPasswordResetToken
	}
	if err != nil {
		return AccountPasswordResetResult{}, fmt.Errorf("reading password reset token: %w", err)
	}

	// Lock the Account and its password method first so concurrent resets and password sign-ins
	// serialize in a consistent order without deadlocking.
	var locked int
	err = tx.QueryRow(ctx, `
		SELECT 1
		FROM accounts a
		JOIN account_password_methods p ON p.account_id = a.id
		WHERE a.id = $1
		FOR UPDATE OF a, p
	`, accountID).Scan(&locked)
	if errors.Is(err, pgx.ErrNoRows) {
		return AccountPasswordResetResult{}, ErrInvalidPasswordResetToken
	}
	if err != nil {
		return AccountPasswordResetResult{}, fmt.Errorf("locking Account for password reset: %w", err)
	}

	if err := consumePasswordResetToken(ctx, tx, accountID, tokenHash); err != nil {
		return AccountPasswordResetResult{}, err
	}

	if _, err := tx.Exec(ctx, `
		UPDATE account_email_tokens
		SET consumed_at = clock_timestamp()
		WHERE account_id = $1 AND purpose = $2 AND consumed_at IS NULL
	`, accountID, AccountPasswordResetPurpose); err != nil {
		return AccountPasswordResetResult{}, fmt.Errorf("invalidating pending password reset tokens: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		UPDATE account_password_methods
		SET password_hash = $2
		WHERE account_id = $1
	`, accountID, passwordHash); err != nil {
		return AccountPasswordResetResult{}, fmt.Errorf("updating Account password: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		UPDATE account_sessions
		SET revoked_at = clock_timestamp()
		WHERE account_id = $1 AND revoked_at IS NULL
	`, accountID); err != nil {
		return AccountPasswordResetResult{}, fmt.Errorf("revoking Account sessions: %w", err)
	}

	destination, err := resolveAccountReturn(ctx, tx, AccountIdentity{}, returnTo)
	if err != nil {
		return AccountPasswordResetResult{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return AccountPasswordResetResult{}, fmt.Errorf("committing password reset confirmation: %w", err)
	}
	return AccountPasswordResetResult{
		PasswordReset:   true,
		SessionsRevoked: true,
		SignInRequired:  true,
		ReturnTo:        destination,
	}, nil
}

func (s *Service) checkPasswordResetToken(ctx context.Context, tokenHash string) error {
	var consumedAt *time.Time
	var expired bool
	err := s.pool.QueryRow(ctx, `
		SELECT t.consumed_at, t.expires_at <= clock_timestamp()
		FROM account_email_tokens t
		JOIN account_password_methods p ON p.account_id = t.account_id
		WHERE t.token_hash = $1 AND t.purpose = $2
	`, tokenHash, AccountPasswordResetPurpose).Scan(&consumedAt, &expired)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrInvalidPasswordResetToken
	}
	if err != nil {
		return fmt.Errorf("checking password reset token: %w", err)
	}
	if consumedAt != nil {
		return ErrInvalidPasswordResetToken
	}
	if expired {
		return ErrPasswordResetTokenExpired
	}
	return nil
}

func consumePasswordResetToken(ctx context.Context, tx pgx.Tx, accountID uuid.UUID, tokenHash string) error {
	tag, err := tx.Exec(ctx, `
		UPDATE account_email_tokens
		SET consumed_at = clock_timestamp()
		WHERE token_hash = $1 AND account_id = $2 AND purpose = $3
			AND consumed_at IS NULL AND expires_at > clock_timestamp()
	`, tokenHash, accountID, AccountPasswordResetPurpose)
	if err != nil {
		return fmt.Errorf("consuming password reset token: %w", err)
	}
	if tag.RowsAffected() == 1 {
		return nil
	}

	var expired bool
	err = tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM account_email_tokens
			WHERE token_hash = $1 AND account_id = $2 AND purpose = $3
				AND consumed_at IS NULL AND expires_at <= clock_timestamp()
		)
	`, tokenHash, accountID, AccountPasswordResetPurpose).Scan(&expired)
	if err != nil {
		return fmt.Errorf("checking password reset token expiry: %w", err)
	}
	if expired {
		return ErrPasswordResetTokenExpired
	}
	return ErrInvalidPasswordResetToken
}
