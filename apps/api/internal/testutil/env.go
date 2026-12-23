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
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/db"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
)

// TestEnv bundles an isolated migrated PostgreSQL database, worker-role pool,
// stubbed external boundaries, and a live httptest.Server running the real API router.
type TestEnv struct {
	DatabaseURL   string
	MigrationsDir string
	Pool          *pgxpool.Pool
	AgentPool     *pgxpool.Pool
	Email         *boundaries.StubEmailSender
	Storage       *boundaries.StubObjectStorage
	Server        *httptest.Server
	Client        *http.Client
}

// NewTestEnv provisions an isolated PostgreSQL database, runs all shared goose
// migrations, wires stubbed email and object-storage boundaries, and starts an
// HTTP test server. All resources are cleaned up automatically when t finishes.
func NewTestEnv(t *testing.T) *TestEnv {
	t.Helper()

	adminURL := os.Getenv("TEST_DATABASE_URL")
	if adminURL == "" {
		adminURL = os.Getenv("DATABASE_URL")
	}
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
	dbName := "beresin_api_" + hex.EncodeToString(suffix[:])

	_, err = adminConn.Exec(ctx, fmt.Sprintf("CREATE DATABASE %s", pgx.Identifier{dbName}.Sanitize()))
	require.NoError(t, err)

	dbURL := replaceDatabaseName(t, adminURL, dbName)
	migrationsDir, err := db.DefaultMigrationsDir()
	require.NoError(t, err)
	require.NoError(t, db.MigrateUp(ctx, dbURL, migrationsDir))

	pool, err := db.NewPool(ctx, dbURL)
	require.NoError(t, err)

	agentPool := openAgentPool(t, ctx, adminConn, dbURL)

	emailStub := boundaries.NewStubEmailSender()
	storageStub := boundaries.NewStubObjectStorage("https://storage.test.local")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	router := httpapi.NewRouter(httpapi.Dependencies{
		DB:      pool,
		Email:   emailStub,
		Storage: storageStub,
		Logger:  logger,
	})
	server := httptest.NewServer(router)

	t.Cleanup(func() {
		server.Close()
		agentPool.Close()
		pool.Close()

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

	return &TestEnv{
		DatabaseURL:   dbURL,
		MigrationsDir: migrationsDir,
		Pool:          pool,
		AgentPool:     agentPool,
		Email:         emailStub,
		Storage:       storageStub,
		Server:        server,
		Client:        server.Client(),
	}
}

func replaceDatabaseName(t *testing.T, rawURL, dbName string) string {
	t.Helper()
	parsed, err := url.Parse(rawURL)
	require.NoError(t, err)
	parsed.Path = "/" + dbName
	return parsed.String()
}

func openAgentPool(t *testing.T, ctx context.Context, adminConn *pgx.Conn, dbURL string) *pgxpool.Pool {
	t.Helper()

	agentUser := os.Getenv("AGENT_DB_USER")
	if agentUser == "" {
		agentUser = db.AgentRoleName
	}
	agentPassword := os.Getenv("AGENT_DB_PASSWORD")
	if agentPassword == "" {
		agentPassword = "beresin_agent"
	}

	parsed, err := url.Parse(dbURL)
	require.NoError(t, err)
	parsed.User = url.UserPassword(agentUser, agentPassword)
	agentURL := parsed.String()

	pool, err := db.NewPool(ctx, agentURL)
	if err == nil {
		return pool
	}

	// If password auth is active on a fresh PostgreSQL instance (e.g. CI service container)
	// where the Docker init script did not run, assign the configured password and retry once.
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "28P01" {
		_, alterErr := adminConn.Exec(ctx, fmt.Sprintf("ALTER ROLE %s WITH LOGIN PASSWORD %s",
			pgx.Identifier{agentUser}.Sanitize(),
			quoteLiteral(agentPassword),
		))
		require.NoError(t, alterErr)

		pool, err = db.NewPool(ctx, agentURL)
		require.NoError(t, err)
		return pool
	}

	require.NoError(t, err)
	return nil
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
