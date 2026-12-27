package httpapi_test

import (
	"fmt"
	"io"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

const accountSessionPath = "/api/v2/session"

func TestAccountSessionClientWithoutWorkspace(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	accountID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), `INSERT INTO accounts (id, email_verified) VALUES ($1, TRUE)`, accountID)
	require.NoError(t, err)
	cookie := seedAccountSession(t, env, accountID, time.Now().Add(time.Hour), nil)

	assertAccountSession(t, env, accountSessionPath, cookie, fmt.Sprintf(`{"accountId":%q,"emailVerified":true}`, accountID))
}

func TestAccountSessionReturnsOnlyOwnedWorkspace(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	clientID, designerID, otherID := uuid.New(), uuid.New(), uuid.New()
	ownedWorkspaceID, otherWorkspaceID := uuid.New(), uuid.New()
	_, err := env.Pool.Exec(t.Context(), `INSERT INTO accounts (id) VALUES ($1), ($2), ($3)`, clientID, designerID, otherID)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO account_workspaces (id, account_id) VALUES ($1, $2), ($3, $4)
	`, ownedWorkspaceID, designerID, otherWorkspaceID, otherID)
	require.NoError(t, err)

	query := url.Values{"accountId": {otherID.String()}, "workspaceId": {otherWorkspaceID.String()}}
	path := accountSessionPath + "?" + query.Encode()
	expires := time.Now().Add(time.Hour)

	designerCookie := seedAccountSession(t, env, designerID, expires, nil)
	assertAccountSession(t, env, path, designerCookie, fmt.Sprintf(
		`{"accountId":%q,"emailVerified":false,"workspaceId":%q}`, designerID, ownedWorkspaceID))

	clientCookie := seedAccountSession(t, env, clientID, expires, nil)
	assertAccountSession(t, env, path, clientCookie, fmt.Sprintf(`{"accountId":%q,"emailVerified":false}`, clientID))
	var workspaceCount int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT count(*) FROM account_workspaces`).Scan(&workspaceCount))
	assert.Equal(t, 2, workspaceCount)
}

func TestAccountSessionRejectsInvalidAndLegacySessions(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	accountID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), `INSERT INTO accounts (id) VALUES ($1)`, accountID)
	require.NoError(t, err)

	now := time.Now()
	expired := seedAccountSession(t, env, accountID, now.Add(-time.Minute), nil)
	revoked := seedAccountSession(t, env, accountID, now.Add(time.Hour), &now)
	unknown, _, err := auth.GenerateToken()
	require.NoError(t, err)

	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	guest := demoGuest(t, env, seed.DemoClearCommissionID)
	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)

	cases := []struct {
		name   string
		cookie *http.Cookie
	}{
		{name: "missing"},
		{name: "empty", cookie: &http.Cookie{Name: "account_session"}},
		{name: "unknown", cookie: &http.Cookie{Name: "account_session", Value: unknown}},
		{name: "expired", cookie: expired},
		{name: "revoked", cookie: revoked},
		{name: "legacy Guest cookie", cookie: guest},
		{name: "legacy Guest token in Account cookie", cookie: &http.Cookie{Name: "account_session", Value: guest.Value}},
		{name: "legacy Designer cookie", cookie: designer},
		{name: "legacy Designer token in Account cookie", cookie: &http.Cookie{Name: "account_session", Value: designer.Value}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			path := accountSessionPath + "?accountId=" + accountID.String()
			assertAccountSessionProblem(t, env, path, tc.cookie, http.StatusUnauthorized, "unauthorized")
		})
	}
	var accountWorkspaces, legacyWorkspaces int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		SELECT (SELECT count(*) FROM account_workspaces), (SELECT count(*) FROM workspaces)
	`).Scan(&accountWorkspaces, &legacyWorkspaces))
	assert.Zero(t, accountWorkspaces)
	assert.Equal(t, 1, legacyWorkspaces)
}

func TestAccountSessionStoreFailure(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	accountID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), `INSERT INTO accounts (id) VALUES ($1)`, accountID)
	require.NoError(t, err)
	cookie := seedAccountSession(t, env, accountID, time.Now().Add(time.Hour), nil)
	assertAccountSession(t, env, accountSessionPath, cookie, fmt.Sprintf(`{"accountId":%q,"emailVerified":false}`, accountID))

	env.Pool.Close()
	assertAccountSessionProblem(t, env, accountSessionPath, cookie, http.StatusInternalServerError, "internal_error")
}

func assertAccountSession(t *testing.T, env *testutil.TestEnv, path string, cookie *http.Cookie, wantJSON string) {
	t.Helper()
	resp := readPrivateAccountSession(t, env, path, cookie, http.StatusOK)
	assert.Contains(t, resp.Header.Get("Content-Type"), "application/json")
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	assert.JSONEq(t, wantJSON, string(body))
}

func assertAccountSessionProblem(t *testing.T, env *testutil.TestEnv, path string, cookie *http.Cookie, status int, code string) {
	t.Helper()
	resp := readPrivateAccountSession(t, env, path, cookie, status)
	assert.Equal(t, code, decodeProblem(t, resp).Code)
}

func readPrivateAccountSession(t *testing.T, env *testutil.TestEnv, path string, cookie *http.Cookie, status int) *http.Response {
	t.Helper()
	resp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+path, nil, cookie)
	t.Cleanup(func() { _ = resp.Body.Close() })
	require.Equal(t, status, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.True(t, resp.Header.Get("Set-Cookie") == "", "session reads must not set a cookie")
	return resp
}

func seedAccountSession(t *testing.T, env *testutil.TestEnv, accountID uuid.UUID, expiresAt time.Time, revokedAt *time.Time) *http.Cookie {
	t.Helper()
	raw, hash, err := auth.GenerateToken()
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO account_sessions (id, account_id, token_hash, expires_at, revoked_at)
		VALUES ($1, $2, $3, $4, $5)
	`, uuid.New(), accountID, hash, expiresAt, revokedAt)
	require.NoError(t, err)
	return &http.Cookie{Name: "account_session", Value: raw}
}
