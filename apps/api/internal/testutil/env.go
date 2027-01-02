package testutil

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/db"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
)

// agentRoleProvisionLockID is a shared PostgreSQL advisory lock ID used across
// test processes when initializing a passwordless beresin_agent role on a fresh cluster.
const agentRoleProvisionLockID int64 = 7492816350123456

// IsolatedDB holds a temporary PostgreSQL database and owner pool cleaned up with t.
type IsolatedDB struct {
	DatabaseURL   string
	MigrationsDir string
	Pool          *pgxpool.Pool
}

// TestEnv bundles an isolated migrated PostgreSQL database, worker-role pool,
// stubbed external boundaries, and a live httptest.Server running the real API router.
type TestEnv struct {
	DatabaseURL    string
	MigrationsDir  string
	Pool           *pgxpool.Pool
	AgentPool      *pgxpool.Pool
	Email          *boundaries.StubEmailSender
	Storage        *boundaries.StubObjectStorage
	PrivateStorage *boundaries.StubObjectStorage
	Server         *httptest.Server
	Client         *http.Client
}

// NewIsolatedDB creates an empty temporary PostgreSQL database and returns a connected owner pool.
func NewIsolatedDB(t *testing.T) *IsolatedDB {
	t.Helper()

	adminURL := resolveAdminURL()
	if adminURL == "" {
		t.Skip("TEST_DATABASE_URL or DATABASE_URL must be set to run PostgreSQL integration tests")
	}

	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()

	adminConn, err := pgx.Connect(ctx, adminURL)
	require.NoError(t, err)
	defer func() { _ = adminConn.Close(context.Background()) }()

	var suffix [6]byte
	_, err = rand.Read(suffix[:])
	require.NoError(t, err)
	dbName := "beresin_test_" + hex.EncodeToString(suffix[:])

	_, err = adminConn.Exec(ctx, fmt.Sprintf("CREATE DATABASE %s", pgx.Identifier{dbName}.Sanitize()))
	require.NoError(t, err)

	// Register database cleanup immediately so failures during migration discovery
	// or pool initialization never leak temporary databases.
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cleanupCancel()
		c, cErr := pgx.Connect(cleanupCtx, adminURL)
		if cErr != nil {
			return
		}
		defer func() { _ = c.Close(context.Background()) }()
		_, _ = c.Exec(cleanupCtx, "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", dbName)
		_, _ = c.Exec(cleanupCtx, fmt.Sprintf("DROP DATABASE IF EXISTS %s", pgx.Identifier{dbName}.Sanitize()))
	})

	dbURL := replaceDatabaseName(t, adminURL, dbName)
	migrationsDir, err := db.DefaultMigrationsDir()
	require.NoError(t, err)

	pool, err := db.NewPool(ctx, dbURL)
	require.NoError(t, err)
	// t.Cleanup runs LIFO, so pool.Close runs before DROP DATABASE above.
	t.Cleanup(pool.Close)

	return &IsolatedDB{
		DatabaseURL:   dbURL,
		MigrationsDir: migrationsDir,
		Pool:          pool,
	}
}

// MigrateUpTo exercises historical migration boundaries without crossing
// irreversible migrations. Each test owns its isolated database.
func MigrateUpTo(t *testing.T, iso *IsolatedDB, version int64) {
	t.Helper()
	conn := stdlib.OpenDBFromPool(iso.Pool)
	defer func() { _ = conn.Close() }()
	provider, err := goose.NewProvider(goose.DialectPostgres, conn, os.DirFS(iso.MigrationsDir))
	require.NoError(t, err)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	_, err = provider.UpTo(ctx, version)
	require.NoError(t, err)
}

// NewMigratedDB creates an isolated PostgreSQL database and applies all shared goose migrations.
func NewMigratedDB(t *testing.T) *IsolatedDB {
	t.Helper()

	iso := NewIsolatedDB(t)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	require.NoError(t, db.MigrateUp(ctx, iso.DatabaseURL, iso.MigrationsDir))
	return iso
}

// OpenAgentPool connects to dbURL as the fixed restricted Commission Agent worker role (beresin_agent).
func OpenAgentPool(t *testing.T, dbURL string) *pgxpool.Pool {
	t.Helper()

	agentPassword := os.Getenv("AGENT_DB_PASSWORD")
	if agentPassword == "" {
		agentPassword = "beresin_agent"
	}

	parsed, err := url.Parse(dbURL)
	require.NoError(t, err)
	parsed.User = url.UserPassword(db.AgentRoleName, agentPassword)
	agentURL := parsed.String()

	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()

	pool, err := db.NewPool(ctx, agentURL)
	if err != nil {
		// On a fresh cluster where 01-agent-role.sh did not run (e.g. CI service container),
		// migration 00002 creates beresin_agent without a password. Under a cross-process
		// PostgreSQL advisory lock on the shared admin database, assign the password ONLY
		// if rolpassword IS NULL so existing developer cluster credentials are never overwritten.
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "28P01" {
			retry, provisionErr := provisionPasswordlessAgentRole(ctx, resolveAdminURL(), agentPassword)
			require.NoError(t, provisionErr)
			if retry {
				pool, err = db.NewPool(ctx, agentURL)
			}
		}
	}
	require.NoError(t, err, "connecting as %s failed (if this cluster already configured a password, set AGENT_DB_PASSWORD)", db.AgentRoleName)
	t.Cleanup(pool.Close)
	return pool
}

func resolveAdminURL() string {
	if u := os.Getenv("TEST_DATABASE_URL"); u != "" {
		return u
	}
	return os.Getenv("DATABASE_URL")
}

// provisionPasswordlessAgentRole sets an initial password for beresin_agent only when
// rolpassword IS NULL (a fresh cluster where 01-agent-role.sh did not run). It returns
// shouldRetry=true when the caller should retry connecting once (either because this call
// set the password or because a concurrent test process may have just set it).
func provisionPasswordlessAgentRole(ctx context.Context, adminURL, agentPassword string) (shouldRetry bool, err error) {
	if adminURL == "" {
		return false, nil
	}

	conn, err := pgx.Connect(ctx, adminURL)
	if err != nil {
		return false, fmt.Errorf("connecting to admin database to provision %s: %w", db.AgentRoleName, err)
	}
	defer func() { _ = conn.Close(context.Background()) }()

	tx, err := conn.Begin(ctx)
	if err != nil {
		return false, fmt.Errorf("starting transaction to provision %s: %w", db.AgentRoleName, err)
	}
	defer func() { _ = tx.Rollback(context.Background()) }()

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, agentRoleProvisionLockID); err != nil {
		return false, fmt.Errorf("acquiring advisory lock to provision %s: %w", db.AgentRoleName, err)
	}

	var passwordIsNull bool
	err = tx.QueryRow(ctx, `SELECT rolpassword IS NULL FROM pg_authid WHERE rolname = $1`, db.AgentRoleName).Scan(&passwordIsNull)
	if err != nil {
		// Non-superuser admin roles cannot inspect pg_authid; do not blindly overwrite credentials.
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "42501" {
			return false, nil
		}
		return false, fmt.Errorf("checking password state for %s: %w", db.AgentRoleName, err)
	}

	if passwordIsNull {
		if _, err := tx.Exec(ctx, fmt.Sprintf("ALTER ROLE %s WITH LOGIN PASSWORD %s",
			pgx.Identifier{db.AgentRoleName}.Sanitize(),
			quoteLiteral(agentPassword),
		)); err != nil {
			return false, fmt.Errorf("setting initial password for %s: %w", db.AgentRoleName, err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return false, fmt.Errorf("committing %s provisioning transaction: %w", db.AgentRoleName, err)
	}

	// Retry once whether we set the password or a concurrent test process just set it.
	return true, nil
}

// NewTestEnv provisions an isolated PostgreSQL database, runs all shared goose
// migrations, wires stubbed email and object-storage boundaries, and starts an
// HTTP test server. All resources are cleaned up automatically when t finishes.
func NewTestEnv(t *testing.T) *TestEnv {
	t.Helper()
	return newTestEnv(t, false)
}

// NewTestEnvWithPasswordRegistration enables registration on an isolated fixture router.
func NewTestEnvWithPasswordRegistration(t *testing.T) *TestEnv {
	t.Helper()
	return newTestEnv(t, true)
}

func newTestEnv(t *testing.T, enablePasswordRegistration bool) *TestEnv {
	t.Helper()

	iso := NewMigratedDB(t)
	agentPool := OpenAgentPool(t, iso.DatabaseURL)

	emailStub := boundaries.NewStubEmailSender()
	storageStub := boundaries.NewStubObjectStorage("https://storage.test.local")
	privateStub := boundaries.NewStubObjectStorage("https://private-storage.test.local")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	router := httpapi.NewRouter(httpapi.Dependencies{
		AnalysisDeployment: "test",
		DB:                 iso.Pool,
		Contracts:          os.DirFS(filepath.Join(iso.MigrationsDir, "..", "..", "contracts")),
		Email:              emailStub,
		AccountEmail:       emailStub,
		Storage:            storageStub,
		PrivateStorage:     privateStub,
		WebBaseURL:         "https://web.test.local",
		Logger:             logger,

		EnablePasswordRegistrationForTests: enablePasswordRegistration,
	})
	server := httptest.NewServer(router)
	t.Cleanup(server.Close)

	return &TestEnv{
		DatabaseURL:    iso.DatabaseURL,
		MigrationsDir:  iso.MigrationsDir,
		Pool:           iso.Pool,
		AgentPool:      agentPool,
		Email:          emailStub,
		Storage:        storageStub,
		PrivateStorage: privateStub,
		Server:         server,
		Client:         server.Client(),
	}
}

func replaceDatabaseName(t *testing.T, rawURL, dbName string) string {
	t.Helper()
	parsed, err := url.Parse(rawURL)
	require.NoError(t, err)
	parsed.Path = "/" + dbName
	return parsed.String()
}

func quoteLiteral(s string) string {
	out := make([]byte, 0, len(s)+2)
	out = append(out, '\'')
	for i := range len(s) {
		if s[i] == '\'' {
			out = append(out, '\'', '\'')
		} else {
			out = append(out, s[i])
		}
	}
	out = append(out, '\'')
	return string(out)
}
