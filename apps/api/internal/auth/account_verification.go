package auth

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// AccountVerificationPurpose identifies tokens that can verify an Account email.
const AccountVerificationPurpose = "email_verification"

var (
	ErrEmailAlreadyVerified     = errors.New("email already verified")
	ErrAccountEmailMissing      = errors.New("email is missing")
	ErrVerificationTokenExpired = errors.New("verification token expired")
	ErrInvalidVerificationToken = errors.New("invalid verification token")
)

// AccountVerification is the delivery payload for a single-use Account verification link.
type AccountVerification struct {
	Email     string
	Token     string
	ExpiresAt time.Time
	ReturnTo  ReturnDestination
}

func issueAccountVerification(ctx context.Context, tx pgx.Tx, accountID uuid.UUID, email string, destination ReturnDestination) (AccountVerification, error) {
	token, hash, err := GenerateToken()
	if err != nil {
		return AccountVerification{}, err
	}
	var expiresAt time.Time
	err = tx.QueryRow(ctx, `
		INSERT INTO account_email_tokens (token_hash, account_id, purpose, expires_at)
		VALUES ($1, $2, $3, clock_timestamp() + interval '24 hours')
		RETURNING expires_at
	`, hash, accountID, AccountVerificationPurpose).Scan(&expiresAt)
	if err != nil {
		return AccountVerification{}, fmt.Errorf("issuing Account verification token: %w", err)
	}
	return AccountVerification{Email: email, Token: token, ExpiresAt: expiresAt.UTC(), ReturnTo: destination}, nil
}

// ResendAccountVerification issues a fresh token using a live Account session.
func (s *Service) ResendAccountVerification(ctx context.Context, sessionToken, returnTo string) (AccountVerification, error) {
	if sessionToken == "" {
		return AccountVerification{}, ErrInvalidAccountSession
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return AccountVerification{}, fmt.Errorf("starting verification resend: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var identity AccountIdentity
	var email *string
	err = tx.QueryRow(ctx, `SELECT a.id, a.email_verified, w.id, a.email`+liveAccountSessionFrom+`FOR UPDATE OF a`, HashToken(sessionToken)).
		Scan(&identity.AccountID, &identity.EmailVerified, &identity.WorkspaceID, &email)
	if errors.Is(err, pgx.ErrNoRows) {
		return AccountVerification{}, ErrInvalidAccountSession
	}
	if err != nil {
		return AccountVerification{}, fmt.Errorf("reading Account for verification resend: %w", err)
	}
	if identity.EmailVerified {
		return AccountVerification{}, ErrEmailAlreadyVerified
	}
	if email == nil {
		return AccountVerification{}, ErrAccountEmailMissing
	}
	destination, err := resolveAccountReturn(ctx, tx, identity, returnTo)
	if err != nil {
		return AccountVerification{}, err
	}
	verification, err := issueAccountVerification(ctx, tx, identity.AccountID, *email, destination)
	if err != nil {
		return AccountVerification{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AccountVerification{}, fmt.Errorf("committing verification resend: %w", err)
	}
	return verification, nil
}

// AccountVerificationResult reports verification and the authority available for the return.
type AccountVerificationResult struct {
	Verified      bool              `json:"verified"`
	SessionActive bool              `json:"sessionActive"`
	ReturnTo      ReturnDestination `json:"returnTo"`
}

// ConfirmAccountVerification consumes the token, retires other pending verification tokens,
// verifies its Account and revokes sibling sessions in one transaction.
func (s *Service) ConfirmAccountVerification(ctx context.Context, token, sessionToken, returnTo string) (AccountVerificationResult, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return AccountVerificationResult{}, fmt.Errorf("starting email verification: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	tokenHash := HashToken(token)
	var accountID uuid.UUID
	err = tx.QueryRow(ctx, `
		SELECT account_id
		FROM account_email_tokens
		WHERE token_hash = $1 AND purpose = $2
	`, tokenHash, AccountVerificationPurpose).Scan(&accountID)
	if errors.Is(err, pgx.ErrNoRows) {
		return AccountVerificationResult{}, ErrInvalidVerificationToken
	}
	if err != nil {
		return AccountVerificationResult{}, fmt.Errorf("reading verification token: %w", err)
	}

	// Lock the Account before updating tokens or sessions so verification serializes
	// consistently with password sign-in, resend, password reset and competing tokens.
	var emailVerified bool
	err = tx.QueryRow(ctx, `SELECT email_verified FROM accounts WHERE id = $1 FOR UPDATE`, accountID).Scan(&emailVerified)
	if errors.Is(err, pgx.ErrNoRows) {
		return AccountVerificationResult{}, ErrInvalidVerificationToken
	}
	if err != nil {
		return AccountVerificationResult{}, fmt.Errorf("locking Account for email verification: %w", err)
	}
	if emailVerified {
		return AccountVerificationResult{}, ErrInvalidVerificationToken
	}

	if err := consumeAccountVerification(ctx, tx, accountID, tokenHash); err != nil {
		return AccountVerificationResult{}, err
	}
	if _, err := tx.Exec(ctx, `
		UPDATE account_email_tokens
		SET consumed_at = clock_timestamp()
		WHERE account_id = $1 AND purpose = $2 AND consumed_at IS NULL
	`, accountID, AccountVerificationPurpose); err != nil {
		return AccountVerificationResult{}, fmt.Errorf("retiring pending verification tokens: %w", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE accounts SET email_verified = TRUE WHERE id = $1`, accountID); err != nil {
		return AccountVerificationResult{}, fmt.Errorf("verifying Account email: %w", err)
	}

	identity, err := revokeOtherVerificationSessions(ctx, tx, accountID, sessionToken)
	if err != nil {
		return AccountVerificationResult{}, err
	}
	destination, err := resolveAccountReturn(ctx, tx, identity, returnTo)
	if err != nil {
		return AccountVerificationResult{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AccountVerificationResult{}, fmt.Errorf("committing email verification: %w", err)
	}
	return AccountVerificationResult{Verified: true, SessionActive: identity.AccountID == accountID, ReturnTo: destination}, nil
}

func revokeOtherVerificationSessions(ctx context.Context, tx pgx.Tx, accountID uuid.UUID, sessionToken string) (AccountIdentity, error) {
	var identity AccountIdentity
	var retainedSessionID *uuid.UUID
	if sessionToken != "" {
		var sessionID uuid.UUID
		var workspaceID *uuid.UUID
		err := tx.QueryRow(ctx, `SELECT s.id, w.id`+liveAccountSessionFrom+`
			AND s.account_id = $2
			FOR UPDATE OF s
		`, HashToken(sessionToken), accountID).Scan(&sessionID, &workspaceID)
		switch {
		case err == nil:
			retainedSessionID = &sessionID
			identity = AccountIdentity{AccountID: accountID, EmailVerified: true, WorkspaceID: workspaceID}
		case !errors.Is(err, pgx.ErrNoRows):
			return AccountIdentity{}, fmt.Errorf("checking Account session for email verification: %w", err)
		}
	}
	if _, err := tx.Exec(ctx, `
		UPDATE account_sessions
		SET revoked_at = clock_timestamp()
		WHERE account_id = $1 AND revoked_at IS NULL AND id IS DISTINCT FROM $2::uuid
	`, accountID, retainedSessionID); err != nil {
		return AccountIdentity{}, fmt.Errorf("revoking Account sessions on email verification: %w", err)
	}
	return identity, nil
}

func consumeAccountVerification(ctx context.Context, tx pgx.Tx, accountID uuid.UUID, tokenHash string) error {
	tag, err := tx.Exec(ctx, `
		UPDATE account_email_tokens
		SET consumed_at = clock_timestamp()
		WHERE token_hash = $1 AND account_id = $2 AND purpose = $3
			AND consumed_at IS NULL AND expires_at > clock_timestamp()
	`, tokenHash, accountID, AccountVerificationPurpose)
	if err != nil {
		return fmt.Errorf("consuming verification token: %w", err)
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
	`, tokenHash, accountID, AccountVerificationPurpose).Scan(&expired)
	if err != nil {
		return fmt.Errorf("checking verification token expiry: %w", err)
	}
	if expired {
		return ErrVerificationTokenExpired
	}
	return ErrInvalidVerificationToken
}
