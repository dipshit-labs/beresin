package auth

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

var (
	ErrRegistrationConflict = errors.New("registration conflict")
	ErrInvalidNewPassword   = errors.New("invalid new password")
	ErrInvalidAccountEmail  = errors.New("invalid email address")
)

// AccountPasswordInput carries credentials and browser context for password entry.
type AccountPasswordInput struct {
	Email         string
	Password      string
	PreviousToken string
	ReturnTo      string
}

// AccountEntry is the newly issued session and authorized destination.
type AccountEntry struct {
	Identity  AccountIdentity
	Token     string
	ExpiresAt time.Time
	ReturnTo  ReturnDestination
}

// RegisterPasswordAccount creates an unverified Account, verification token and rotated session together.
func (s *Service) RegisterPasswordAccount(ctx context.Context, input AccountPasswordInput) (AccountEntry, AccountVerification, error) {
	email := normalizeAccountEmail(input.Email)
	if !validAccountEmail(email) {
		return AccountEntry{}, AccountVerification{}, ErrInvalidAccountEmail
	}
	if !validNewPassword(input.Password) {
		return AccountEntry{}, AccountVerification{}, ErrInvalidNewPassword
	}
	passwordHash, err := HashPassword(input.Password)
	if err != nil {
		return AccountEntry{}, AccountVerification{}, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return AccountEntry{}, AccountVerification{}, fmt.Errorf("starting Account registration: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	identity := AccountIdentity{AccountID: uuid.New()}
	tag, err := tx.Exec(ctx, `INSERT INTO accounts (id, email) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING`, identity.AccountID, email)
	if err != nil {
		return AccountEntry{}, AccountVerification{}, fmt.Errorf("creating Account: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return AccountEntry{}, AccountVerification{}, ErrRegistrationConflict
	}
	_, err = tx.Exec(ctx, `INSERT INTO account_password_methods (account_id, password_hash) VALUES ($1, $2)`, identity.AccountID, passwordHash)
	if err != nil {
		return AccountEntry{}, AccountVerification{}, fmt.Errorf("saving password method: %w", err)
	}
	entry, err := s.startAccountSession(ctx, tx, identity, input.PreviousToken, input.ReturnTo)
	if err != nil {
		return AccountEntry{}, AccountVerification{}, err
	}
	verification, err := issueAccountVerification(ctx, tx, identity.AccountID, email, entry.ReturnTo)
	if err != nil {
		return AccountEntry{}, AccountVerification{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AccountEntry{}, AccountVerification{}, fmt.Errorf("committing Account registration: %w", err)
	}
	return entry, verification, nil
}

func normalizeAccountEmail(email string) string { return strings.ToLower(strings.TrimSpace(email)) }

func validAccountEmail(email string) bool {
	return utf8.RuneCountInString(email) <= 254 && IsValidEmail(email)
}

func validNewPassword(password string) bool {
	if length := utf8.RuneCountInString(password); length < 12 || length > 128 || !utf8.ValidString(password) {
		return false
	}
	// Match the OpenAPI pattern's control ranges and ECMAScript whitespace.
	for _, char := range password {
		if char <= 0x1f || (char >= 0x7f && char <= 0x9f) {
			return false
		}
	}
	// The contract's lookahead only searches before the first line separator.
	if separator := strings.IndexAny(password, "\u2028\u2029"); separator >= 0 {
		password = password[:separator]
	}
	return strings.Trim(password, " \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000\ufeff") != ""
}

func (s *Service) startAccountSession(ctx context.Context, tx pgx.Tx, identity AccountIdentity, previousToken, returnTo string) (AccountEntry, error) {
	destination, err := resolveAccountReturn(ctx, tx, identity, returnTo)
	if err != nil {
		return AccountEntry{}, err
	}
	rawToken, tokenHash, err := GenerateToken()
	if err != nil {
		return AccountEntry{}, err
	}
	if previousToken != "" {
		_, err = tx.Exec(ctx, `UPDATE account_sessions SET revoked_at = clock_timestamp() WHERE token_hash = $1 AND revoked_at IS NULL`, HashToken(previousToken))
		if err != nil {
			return AccountEntry{}, fmt.Errorf("revoking previous Account session: %w", err)
		}
	}
	var expiresAt time.Time
	err = tx.QueryRow(ctx, `
		INSERT INTO account_sessions (id, account_id, token_hash, expires_at)
		VALUES ($1, $2, $3, clock_timestamp() + make_interval(secs => $4))
		RETURNING expires_at
	`, uuid.New(), identity.AccountID, tokenHash, s.sessionTTL.Seconds()).Scan(&expiresAt)
	if err != nil {
		return AccountEntry{}, fmt.Errorf("creating Account session: %w", err)
	}
	return AccountEntry{Identity: identity, Token: rawToken, ExpiresAt: expiresAt.UTC(), ReturnTo: destination}, nil
}

// SignInPasswordAccount verifies a password and rotates the presented Account session.
func (s *Service) SignInPasswordAccount(ctx context.Context, input AccountPasswordInput) (AccountEntry, error) {
	email := normalizeAccountEmail(input.Email)
	if !validAccountEmail(email) {
		return AccountEntry{}, ErrInvalidAccountEmail
	}
	var accountID uuid.UUID
	var passwordHash string
	err := s.pool.QueryRow(ctx, `
		SELECT a.id, p.password_hash
		FROM accounts a JOIN account_password_methods p ON p.account_id = a.id
		WHERE a.email = $1
	`, email).Scan(&accountID, &passwordHash)
	if errors.Is(err, pgx.ErrNoRows) {
		_, _ = VerifyPassword(input.Password, dummyPasswordHash)
		return AccountEntry{}, ErrInvalidCredentials
	}
	if err != nil {
		return AccountEntry{}, fmt.Errorf("looking up Account password method: %w", err)
	}
	correct, err := VerifyPassword(input.Password, passwordHash)
	if err != nil {
		return AccountEntry{}, fmt.Errorf("verifying Account password: %w", err)
	}
	if !correct {
		return AccountEntry{}, ErrInvalidCredentials
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return AccountEntry{}, fmt.Errorf("starting Account sign-in: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	identity := AccountIdentity{AccountID: accountID}
	err = tx.QueryRow(ctx, `
		SELECT a.email_verified, w.id
		FROM accounts a
		JOIN account_password_methods p ON p.account_id = a.id
		LEFT JOIN account_workspaces w ON w.account_id = a.id
		WHERE a.id = $1 AND p.password_hash = $2
		FOR SHARE OF a, p
	`, accountID, passwordHash).Scan(&identity.EmailVerified, &identity.WorkspaceID)
	if errors.Is(err, pgx.ErrNoRows) {
		return AccountEntry{}, ErrInvalidCredentials
	}
	if err != nil {
		return AccountEntry{}, fmt.Errorf("reading current Account for sign-in: %w", err)
	}

	entry, err := s.startAccountSession(ctx, tx, identity, input.PreviousToken, input.ReturnTo)
	if err != nil {
		return AccountEntry{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AccountEntry{}, fmt.Errorf("committing Account sign-in: %w", err)
	}
	return entry, nil
}
