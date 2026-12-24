package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// DefaultSessionTTL is the lifetime of an authenticated Designer session.
const DefaultSessionTTL = 7 * 24 * time.Hour

const sessionTokenBytes = 32

var (
	// ErrInvalidCredentials is returned for unknown email addresses and wrong passwords alike.
	ErrInvalidCredentials = errors.New("invalid email or password")
	// ErrUnauthorized is returned when a Designer session is missing, invalid, revoked, or expired.
	ErrUnauthorized = errors.New("unauthorized designer session")
)

// DesignerIdentity holds the authenticated Designer and their personal 1:1 Workspace.
type DesignerIdentity struct {
	SessionID   uuid.UUID
	DesignerID  uuid.UUID
	WorkspaceID uuid.UUID
	Email       string
}

type designerContextKey struct{}

// WithDesigner attaches the authenticated DesignerIdentity to ctx.
func WithDesigner(ctx context.Context, identity DesignerIdentity) context.Context {
	return context.WithValue(ctx, designerContextKey{}, identity)
}

// DesignerFromContext retrieves the authenticated DesignerIdentity from ctx.
func DesignerFromContext(ctx context.Context) (DesignerIdentity, bool) {
	identity, ok := ctx.Value(designerContextKey{}).(DesignerIdentity)
	return identity, ok
}

// GenerateToken produces an opaque cryptographically random token and its SHA-256 hex digest.
func GenerateToken() (rawToken, tokenHash string, err error) {
	buf := make([]byte, sessionTokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", "", fmt.Errorf("generating random token: %w", err)
	}
	raw := base64.RawURLEncoding.EncodeToString(buf)
	return raw, HashToken(raw), nil
}

// HashToken hashes an opaque session or verification token using SHA-256 hex encoding.
func HashToken(rawToken string) string {
	sum := sha256.Sum256([]byte(rawToken))
	return hex.EncodeToString(sum[:])
}

// Service manages Designer credential verification and database-backed sessions.
type Service struct {
	pool       *pgxpool.Pool
	sessionTTL time.Duration
}

// NewService constructs a Designer authentication service backed by PostgreSQL.
func NewService(pool *pgxpool.Pool) *Service {
	return &Service{
		pool:       pool,
		sessionTTL: DefaultSessionTTL,
	}
}

// SessionTTL returns the configured Designer session duration.
func (s *Service) SessionTTL() time.Duration {
	return s.sessionTTL
}

// SignIn verifies a Designer's email and password and creates a new database-backed session.
func (s *Service) SignIn(ctx context.Context, email, password string) (DesignerIdentity, string, error) {
	normalizedEmail := strings.ToLower(strings.TrimSpace(email))

	var designerID, workspaceID uuid.UUID
	var storedEmail, passwordHash string
	err := s.pool.QueryRow(ctx, `
		SELECT d.id, w.id, d.email, d.password_hash
		FROM designers d
		JOIN workspaces w ON w.designer_id = d.id
		WHERE LOWER(d.email) = $1
	`, normalizedEmail).Scan(&designerID, &workspaceID, &storedEmail, &passwordHash)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			// Run Argon2id against a dummy hash so unknown email and wrong password have comparable timing.
			_, _ = VerifyPassword(password, dummyPasswordHash)
			return DesignerIdentity{}, "", ErrInvalidCredentials
		}
		return DesignerIdentity{}, "", fmt.Errorf("looking up designer by email: %w", err)
	}

	ok, err := VerifyPassword(password, passwordHash)
	if err != nil {
		return DesignerIdentity{}, "", fmt.Errorf("verifying stored password hash: %w", err)
	}
	if !ok {
		return DesignerIdentity{}, "", ErrInvalidCredentials
	}

	return s.startDesignerSession(ctx, DesignerIdentity{DesignerID: designerID, WorkspaceID: workspaceID, Email: storedEmail})
}

// StartDemoDesignerSession creates a normal session scoped to the locked demo account.
func (s *Service) StartDemoDesignerSession(ctx context.Context) (DesignerIdentity, string, error) {
	var identity DesignerIdentity
	err := s.pool.QueryRow(ctx, `
		SELECT d.id, w.id, d.email FROM workspaces w
		JOIN designers d ON d.id = w.designer_id
		WHERE w.is_demo AND d.is_demo_locked
	`).Scan(&identity.DesignerID, &identity.WorkspaceID, &identity.Email)
	if err != nil {
		return DesignerIdentity{}, "", err
	}
	return s.startDesignerSession(ctx, identity)
}

func (s *Service) startDesignerSession(ctx context.Context, identity DesignerIdentity) (DesignerIdentity, string, error) {
	rawToken, tokenHash, err := GenerateToken()
	if err != nil {
		return DesignerIdentity{}, "", err
	}

	identity.SessionID = uuid.New()
	now := time.Now().UTC()
	expiresAt := now.Add(s.sessionTTL)

	if _, err := s.pool.Exec(ctx, `
		INSERT INTO designer_sessions (id, designer_id, token_hash, expires_at, created_at)
		VALUES ($1, $2, $3, $4, $5)
	`, identity.SessionID, identity.DesignerID, tokenHash, expiresAt, now); err != nil {
		return DesignerIdentity{}, "", fmt.Errorf("creating designer session: %w", err)
	}

	return identity, rawToken, nil
}

// AuthenticateDesigner resolves an active, non-expired, non-revoked Designer session token.
func (s *Service) AuthenticateDesigner(ctx context.Context, rawToken string) (DesignerIdentity, error) {
	if rawToken == "" {
		return DesignerIdentity{}, ErrUnauthorized
	}

	tokenHash := HashToken(rawToken)
	var identity DesignerIdentity
	err := s.pool.QueryRow(ctx, `
		SELECT s.id, d.id, w.id, d.email
		FROM designer_sessions s
		JOIN designers d ON d.id = s.designer_id
		JOIN workspaces w ON w.designer_id = d.id
		WHERE s.token_hash = $1
		  AND s.revoked_at IS NULL
		  AND s.expires_at > $2
	`, tokenHash, time.Now().UTC()).Scan(&identity.SessionID, &identity.DesignerID, &identity.WorkspaceID, &identity.Email)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return DesignerIdentity{}, ErrUnauthorized
		}
		return DesignerIdentity{}, fmt.Errorf("authenticating designer session: %w", err)
	}

	return identity, nil
}

// SignOut revokes the Designer session on the server.
func (s *Service) SignOut(ctx context.Context, sessionID uuid.UUID) error {
	if _, err := s.pool.Exec(ctx, `
		UPDATE designer_sessions
		SET revoked_at = COALESCE(revoked_at, $2)
		WHERE id = $1
	`, sessionID, time.Now().UTC()); err != nil {
		return fmt.Errorf("revoking designer session: %w", err)
	}
	return nil
}
