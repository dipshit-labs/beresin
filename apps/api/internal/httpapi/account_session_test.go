package httpapi_test

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

const (
	accountSessionPath           = "/api/v2/session"
	accountReturnDestinationPath = "/api/v2/session/return-destination"
)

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

	fixture := seedInvalidAccountSessionFixture(t, env, accountID)
	for _, tc := range fixture.cases {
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

func TestAccountSignOutRevokesOnlyCurrentSession(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)

	accountID, otherAccountID := uuid.New(), uuid.New()
	_, err := env.Pool.Exec(t.Context(), `
		INSERT INTO accounts (id, email_verified) VALUES ($1, TRUE), ($2, FALSE)
	`, accountID, otherAccountID)
	require.NoError(t, err)

	expires := time.Now().Add(time.Hour)
	sessionA := seedAccountSession(t, env, accountID, expires, nil)
	sessionB := seedAccountSession(t, env, accountID, expires, nil)
	otherSession := seedAccountSession(t, env, otherAccountID, expires, nil)

	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	guestCookie := demoGuest(t, env, seed.DemoClearCommissionID)
	designerCookie := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)

	// Sign out sessionA while also carrying unrelated legacy v1 cookies on the request.
	resp := doJSONRequest(t, env.Client, http.MethodDelete, env.Server.URL+accountSessionPath, nil, sessionA, designerCookie, guestCookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	assert.Empty(t, body)

	setCookies := resp.Header.Values("Set-Cookie")
	require.Len(t, setCookies, 1, "sign-out must expire only the account_session cookie")
	assert.Contains(t, setCookies[0], "Max-Age=0")
	cleared := findCookie(resp.Cookies(), "account_session")
	require.NotNil(t, cleared)
	assert.Empty(t, cleared.Value)
	assert.Equal(t, "/api/v2", cleared.Path)
	assert.Equal(t, -1, cleared.MaxAge)
	assert.True(t, cleared.HttpOnly)
	assert.True(t, cleared.Secure)
	assert.Equal(t, http.SameSiteLaxMode, cleared.SameSite)
	assert.Empty(t, cleared.Domain)

	// Replaying the revoked session fails with 401 across v2 session endpoints.
	assertAccountSessionProblem(t, env, accountSessionPath, sessionA, http.StatusUnauthorized, "unauthorized")
	assertAccountSessionRequestProblem(t, env, http.MethodDelete, accountSessionPath, nil, sessionA, http.StatusUnauthorized, "unauthorized")
	assertAccountSessionRequestProblem(t, env, http.MethodPost, accountReturnDestinationPath, map[string]string{"returnTo": "/dashboard"}, sessionA, http.StatusUnauthorized, "unauthorized")

	// The second session for the same Account remains active.
	assertAccountSession(t, env, accountSessionPath, sessionB, fmt.Sprintf(`{"accountId":%q,"emailVerified":true}`, accountID))
	assertAccountReturn(t, env, map[string]string{"returnTo": "/dashboard"}, sessionB, `{"path":"/dashboard","fallbackApplied":false}`)

	// An unrelated Account remains unaffected.
	assertAccountSession(t, env, accountSessionPath, otherSession, fmt.Sprintf(`{"accountId":%q,"emailVerified":false}`, otherAccountID))

	// Existing legacy non-Account cookies remain unaffected.
	designerResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/session", nil, designerCookie)
	defer func() { _ = designerResp.Body.Close() }()
	require.Equal(t, http.StatusOK, designerResp.StatusCode)

	guestResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/commissions/"+seed.DemoClearCommissionID.String(), nil, guestCookie)
	defer func() { _ = guestResp.Body.Close() }()
	require.Equal(t, http.StatusOK, guestResp.StatusCode)
}

func TestAccountSignOutIsAtomicConcurrently(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)

	accountID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), `INSERT INTO accounts (id) VALUES ($1)`, accountID)
	require.NoError(t, err)
	session := seedAccountSession(t, env, accountID, time.Now().Add(time.Hour), nil)

	start := make(chan struct{})
	statuses := make(chan int, 2)
	for range 2 {
		go func() {
			<-start
			req, err := http.NewRequestWithContext(t.Context(), http.MethodDelete, env.Server.URL+accountSessionPath, nil)
			if err != nil {
				statuses <- 0
				return
			}
			req.AddCookie(session)
			resp, err := env.Client.Do(req)
			if err != nil {
				statuses <- 0
				return
			}
			defer func() { _ = resp.Body.Close() }()
			statuses <- resp.StatusCode
		}()
	}
	close(start)

	assert.ElementsMatch(t, []int{http.StatusNoContent, http.StatusUnauthorized}, []int{<-statuses, <-statuses})
	assertAccountSessionProblem(t, env, accountSessionPath, session, http.StatusUnauthorized, "unauthorized")
}

func TestAccountSignOutAndReturnRejectInvalidSessions(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)

	accountID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), `INSERT INTO accounts (id) VALUES ($1)`, accountID)
	require.NoError(t, err)

	live := seedAccountSession(t, env, accountID, time.Now().Add(time.Hour), nil)
	fixture := seedInvalidAccountSessionFixture(t, env, accountID)

	for _, tc := range fixture.cases {
		t.Run("signOut/"+tc.name, func(t *testing.T) {
			assertAccountSessionRequestProblem(t, env, http.MethodDelete, accountSessionPath, nil, tc.cookie, http.StatusUnauthorized, "unauthorized")
		})
		t.Run("returnDestination/"+tc.name, func(t *testing.T) {
			assertAccountSessionRequestProblem(t, env, http.MethodPost, accountReturnDestinationPath, map[string]string{"returnTo": "/dashboard"}, tc.cookie, http.StatusUnauthorized, "unauthorized")
		})
	}

	// Valid Account session, expired row revocation state, and legacy sessions remain unaffected.
	assertAccountSession(t, env, accountSessionPath, live, fmt.Sprintf(`{"accountId":%q,"emailVerified":false}`, accountID))
	var expiredRevokedAt *time.Time
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT revoked_at FROM account_sessions WHERE token_hash = $1`, auth.HashToken(fixture.expired.Value)).Scan(&expiredRevokedAt))
	assert.Nil(t, expiredRevokedAt)

	designerResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/session", nil, fixture.designer)
	defer func() { _ = designerResp.Body.Close() }()
	require.Equal(t, http.StatusOK, designerResp.StatusCode)

	guestResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/commissions/"+seed.DemoClearCommissionID.String(), nil, fixture.guest)
	defer func() { _ = guestResp.Body.Close() }()
	require.Equal(t, http.StatusOK, guestResp.StatusCode)
}

func TestAccountSessionOperationsEnforceCrossOriginAndCSRF(t *testing.T) {
	t.Parallel()
	iso := testutil.NewMigratedDB(t)

	accountID := uuid.New()
	_, err := iso.Pool.Exec(t.Context(), `INSERT INTO accounts (id, email_verified) VALUES ($1, TRUE)`, accountID)
	require.NoError(t, err)
	rawToken, tokenHash, err := auth.GenerateToken()
	require.NoError(t, err)
	_, err = iso.Pool.Exec(t.Context(), `
		INSERT INTO account_sessions (id, account_id, token_hash, expires_at)
		VALUES ($1, $2, $3, $4)
	`, uuid.New(), accountID, tokenHash, time.Now().Add(time.Hour))
	require.NoError(t, err)
	sessionCookie := &http.Cookie{Name: "account_session", Value: rawToken}

	router := httpapi.NewRouter(httpapi.Dependencies{
		DB:             iso.Pool,
		Logger:         slog.New(slog.NewTextHandler(io.Discard, nil)),
		AllowedOrigins: []string{"https://app.beresin.local"},
	})
	srv := httptest.NewServer(router)
	t.Cleanup(srv.Close)

	crossOriginCases := []struct {
		name         string
		method       string
		path         string
		contentType  string
		body         string
		origin       string
		secFetchSite string
	}{
		{
			name:         "signOut untrusted origin and cross-site fetch",
			method:       http.MethodDelete,
			path:         accountSessionPath,
			origin:       "https://evil.example",
			secFetchSite: "cross-site",
		},
		{
			name:   "signOut untrusted origin only",
			method: http.MethodDelete,
			path:   accountSessionPath,
			origin: "https://evil.example",
		},
		{
			name:         "signOut cross-site fetch only",
			method:       http.MethodDelete,
			path:         accountSessionPath,
			secFetchSite: "cross-site",
		},
		{
			name:         "returnDestination untrusted origin with text/plain",
			method:       http.MethodPost,
			path:         accountReturnDestinationPath,
			contentType:  "text/plain",
			body:         "invalid JSON",
			origin:       "https://evil.example",
			secFetchSite: "cross-site",
		},
		{
			name:        "returnDestination untrusted origin with JSON",
			method:      http.MethodPost,
			path:        accountReturnDestinationPath,
			contentType: "application/json",
			body:        `{"returnTo":"/dashboard"}`,
			origin:      "https://evil.example",
		},
		{
			name:         "returnDestination cross-site fetch only",
			method:       http.MethodPost,
			path:         accountReturnDestinationPath,
			contentType:  "application/json",
			body:         `{"returnTo":"/dashboard"}`,
			secFetchSite: "cross-site",
		},
	}

	for _, tc := range crossOriginCases {
		t.Run(tc.name, func(t *testing.T) {
			req, err := http.NewRequestWithContext(t.Context(), tc.method, srv.URL+tc.path, strings.NewReader(tc.body))
			require.NoError(t, err)
			req.AddCookie(sessionCookie)
			if tc.contentType != "" {
				req.Header.Set("Content-Type", tc.contentType)
			}
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			if tc.secFetchSite != "" {
				req.Header.Set("Sec-Fetch-Site", tc.secFetchSite)
			}
			resp, err := srv.Client().Do(req)
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusForbidden, resp.StatusCode)
			assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
			assert.Empty(t, resp.Header.Values("Set-Cookie"))
			assert.Equal(t, "cross_origin_forbidden", decodeProblem(t, resp).Code)
		})
	}

	// None of the cross-origin attempts revoked the session.
	checkResp := doJSONRequest(t, srv.Client(), http.MethodGet, srv.URL+accountSessionPath, nil, sessionCookie)
	defer func() { _ = checkResp.Body.Close() }()
	require.Equal(t, http.StatusOK, checkResp.StatusCode)

	// Same-origin return destination succeeds.
	sameOriginReq, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srv.URL+accountReturnDestinationPath, strings.NewReader(`{"returnTo":"/dashboard"}`))
	require.NoError(t, err)
	sameOriginReq.Header.Set("Content-Type", "application/json")
	sameOriginReq.Header.Set("Sec-Fetch-Site", "same-origin")
	sameOriginReq.AddCookie(sessionCookie)
	sameOriginResp, err := srv.Client().Do(sameOriginReq)
	require.NoError(t, err)
	defer func() { _ = sameOriginResp.Body.Close() }()
	require.Equal(t, http.StatusOK, sameOriginResp.StatusCode)
	assert.Equal(t, "no-store", sameOriginResp.Header.Get("Cache-Control"))

	// Trusted allowed origin succeeds for return destination and sign-out.
	trustedReturnReq, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srv.URL+accountReturnDestinationPath, strings.NewReader(`{}`))
	require.NoError(t, err)
	trustedReturnReq.Header.Set("Content-Type", "application/json")
	trustedReturnReq.Header.Set("Origin", "https://app.beresin.local")
	trustedReturnReq.Header.Set("Sec-Fetch-Site", "cross-site")
	trustedReturnReq.AddCookie(sessionCookie)
	trustedReturnResp, err := srv.Client().Do(trustedReturnReq)
	require.NoError(t, err)
	defer func() { _ = trustedReturnResp.Body.Close() }()
	require.Equal(t, http.StatusOK, trustedReturnResp.StatusCode)
	assert.Equal(t, "no-store", trustedReturnResp.Header.Get("Cache-Control"))
	assert.Equal(t, "https://app.beresin.local", trustedReturnResp.Header.Get("Access-Control-Allow-Origin"))
	assert.Equal(t, "true", trustedReturnResp.Header.Get("Access-Control-Allow-Credentials"))

	trustedSignOutReq, err := http.NewRequestWithContext(t.Context(), http.MethodDelete, srv.URL+accountSessionPath, nil)
	require.NoError(t, err)
	trustedSignOutReq.Header.Set("Origin", "https://app.beresin.local")
	trustedSignOutReq.Header.Set("Sec-Fetch-Site", "cross-site")
	trustedSignOutReq.AddCookie(sessionCookie)
	trustedSignOutResp, err := srv.Client().Do(trustedSignOutReq)
	require.NoError(t, err)
	defer func() { _ = trustedSignOutResp.Body.Close() }()
	require.Equal(t, http.StatusNoContent, trustedSignOutResp.StatusCode)
	assert.Equal(t, "no-store", trustedSignOutResp.Header.Get("Cache-Control"))
	assert.Equal(t, "https://app.beresin.local", trustedSignOutResp.Header.Get("Access-Control-Allow-Origin"))
	assert.Equal(t, "true", trustedSignOutResp.Header.Get("Access-Control-Allow-Credentials"))
	assert.NotNil(t, findCookie(trustedSignOutResp.Cookies(), "account_session"))
}

func TestAccountReturnDestinationResolvesAuthorizedAndFallbackPaths(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)

	workspaceA, serviceA, _ := createIntakeService(t, env, "studio-nusa")
	archivedServiceA := uuid.New()
	_, err := env.Pool.Exec(t.Context(), `
		INSERT INTO services (
			id, workspace_id, slug, title, description, intake_open, base_price,
			estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount,
			policy_source, archived_at
		)
		VALUES ($1, $2, 'archived-poster', 'Archived Poster', 'Archived', TRUE, 100000, 3, 'fixed', 0, 'workspaceDefault', now())
	`, archivedServiceA, workspaceA)
	require.NoError(t, err)

	workspaceC, serviceC, _ := createIntakeService(t, env, "other-studio")

	accountA, accountB, accountC := uuid.New(), uuid.New(), uuid.New()
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO accounts (id, email_verified) VALUES ($1, TRUE), ($2, TRUE), ($3, TRUE)
	`, accountA, accountB, accountC)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO account_workspaces (id, account_id) VALUES ($1, $2), ($3, $4)
	`, workspaceA, accountA, workspaceC, accountC)
	require.NoError(t, err)

	designerCommissionA := uuid.New()
	clientCommissionA := uuid.New()
	otherCommissionC := uuid.New()
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, client_account_id)
		VALUES ($1, $4, $5, 'Poster', NULL), ($2, $6, $7, 'Poster', $8), ($3, $6, $7, 'Poster', NULL)
	`, designerCommissionA, clientCommissionA, otherCommissionC, workspaceA, serviceA, workspaceC, serviceC, accountA)
	require.NoError(t, err)

	projectA := seedProjectForCommission(t, env, workspaceA, designerCommissionA)
	projectC := seedProjectForCommission(t, env, workspaceC, otherCommissionC)

	expires := time.Now().Add(time.Hour)
	cookieA := seedAccountSession(t, env, accountA, expires, nil)
	cookieB := seedAccountSession(t, env, accountB, expires, nil)
	cookieC := seedAccountSession(t, env, accountC, expires, nil)

	type sideEffectCounts struct {
		commissions   int
		briefs        int
		requests      int
		agentRuns     int
		agentCommands int
		projects      int
	}
	readCounts := func(t *testing.T) sideEffectCounts {
		t.Helper()
		var c sideEffectCounts
		require.NoError(t, env.Pool.QueryRow(t.Context(), `
			SELECT
				(SELECT count(*) FROM commissions),
				(SELECT count(*) FROM briefs),
				(SELECT count(*) FROM requests),
				(SELECT count(*) FROM agent_runs),
				(SELECT count(*) FROM agent_commands),
				(SELECT count(*) FROM projects)
		`).Scan(&c.commissions, &c.briefs, &c.requests, &c.agentRuns, &c.agentCommands, &c.projects))
		return c
	}
	_, err = catalog.NewStore(env.Pool, nil).RenameDesignerSlug(t.Context(), workspaceA, "nusa-karya", nil)
	require.NoError(t, err)
	countsBefore := readCounts(t)

	allowedCases := []struct {
		name   string
		cookie *http.Cookie
		path   string
	}{
		{name: "dashboard", cookie: cookieA, path: "/dashboard"},
		{name: "public designer profile alias", cookie: cookieA, path: "/designers/studio-nusa"},
		{name: "current public designer profile", cookie: cookieA, path: "/designers/nusa-karya"},
		{name: "public service alias", cookie: cookieA, path: "/designers/studio-nusa/services/poster"},
		{name: "public brief as designer", cookie: cookieA, path: "/designers/studio-nusa/services/poster/brief"},
		{name: "public brief as client without workspace", cookie: cookieB, path: "/designers/studio-nusa/services/poster/brief"},
		{name: "owned commission as designer", cookie: cookieA, path: "/commissions/" + designerCommissionA.String()},
		{name: "owned commission as client", cookie: cookieA, path: "/commissions/" + clientCommissionA.String()},
		{name: "authorized workspace root", cookie: cookieA, path: "/workspace"},
		{name: "authorized workspace inbox", cookie: cookieA, path: "/workspace/inbox"},
		{name: "authorized workspace projects", cookie: cookieA, path: "/workspace/projects"},
		{name: "authorized workspace services", cookie: cookieA, path: "/workspace/services"},
		{name: "authorized workspace settings", cookie: cookieA, path: "/workspace/settings"},
		{name: "authorized workspace inbox commission", cookie: cookieA, path: "/workspace/inbox/" + designerCommissionA.String()},
		{name: "authorized workspace project", cookie: cookieA, path: "/workspace/projects/" + projectA.String()},
	}
	for _, tc := range allowedCases {
		t.Run("allow/"+tc.name, func(t *testing.T) {
			want, err := json.Marshal(map[string]any{"path": tc.path, "fallbackApplied": false})
			require.NoError(t, err)
			assertAccountReturn(t, env, map[string]string{"returnTo": tc.path}, tc.cookie, string(want))
		})
	}

	const wantFallback = `{"path":"/dashboard","fallbackApplied":true}`
	fallbackCases := []struct {
		name   string
		cookie *http.Cookie
		body   any
	}{
		{name: "missing returnTo", cookie: cookieA, body: map[string]any{}},
		{name: "external https URL", cookie: cookieA, body: map[string]string{"returnTo": "https://external.example.org/phish"}},
		{name: "external http URL", cookie: cookieA, body: map[string]string{"returnTo": "http://evil.example/dashboard"}},
		{name: "javascript scheme", cookie: cookieA, body: map[string]string{"returnTo": "javascript:alert(1)"}},
		{name: "protocol-relative path", cookie: cookieA, body: map[string]string{"returnTo": "//external.example.org/dashboard"}},
		{name: "backslash path", cookie: cookieA, body: map[string]string{"returnTo": `/\external.example.org/dashboard`}},
		{name: "query string injection", cookie: cookieA, body: map[string]string{"returnTo": "/workspace/settings?next=https://external.example.org"}},
		{name: "fragment injection", cookie: cookieA, body: map[string]string{"returnTo": "/dashboard#fragment"}},
		{name: "percent-encoded brief segment", cookie: cookieA, body: map[string]string{"returnTo": "/designers/studio-nusa/services/poster/%62rief"}},
		{name: "malformed commission UUID", cookie: cookieA, body: map[string]string{"returnTo": "/commissions/not-a-uuid"}},
		{name: "unknown workspace subpath", cookie: cookieA, body: map[string]string{"returnTo": "/workspace/unknown"}},
		{name: "max input length exceeds safe return path", cookie: cookieA, body: map[string]string{"returnTo": "/" + strings.Repeat("a", 511)}},
		{name: "nonexistent commission", cookie: cookieA, body: map[string]string{"returnTo": "/commissions/" + uuid.NewString()}},
		{name: "nonexistent workspace inbox commission", cookie: cookieA, body: map[string]string{"returnTo": "/workspace/inbox/" + uuid.NewString()}},
		{name: "nonexistent workspace project", cookie: cookieA, body: map[string]string{"returnTo": "/workspace/projects/" + uuid.NewString()}},
		{name: "nonexistent designer brief", cookie: cookieA, body: map[string]string{"returnTo": "/designers/missing-studio/services/poster/brief"}},
		{name: "archived service brief", cookie: cookieA, body: map[string]string{"returnTo": "/designers/studio-nusa/services/archived-poster/brief"}},
		{name: "unauthorized unrelated commission", cookie: cookieA, body: map[string]string{"returnTo": "/commissions/" + otherCommissionC.String()}},
		{name: "client commission via workspace inbox", cookie: cookieA, body: map[string]string{"returnTo": "/workspace/inbox/" + clientCommissionA.String()}},
		{name: "other workspace inbox commission", cookie: cookieA, body: map[string]string{"returnTo": "/workspace/inbox/" + otherCommissionC.String()}},
		{name: "other workspace project", cookie: cookieA, body: map[string]string{"returnTo": "/workspace/projects/" + projectC.String()}},
		// Another Account without a Workspace against Account A's private URLs.
		{name: "other account without workspace on designer commission", cookie: cookieB, body: map[string]string{"returnTo": "/commissions/" + designerCommissionA.String()}},
		{name: "other account without workspace on client commission", cookie: cookieB, body: map[string]string{"returnTo": "/commissions/" + clientCommissionA.String()}},
		{name: "other account without workspace on workspace root", cookie: cookieB, body: map[string]string{"returnTo": "/workspace"}},
		{name: "other account without workspace on workspace inbox", cookie: cookieB, body: map[string]string{"returnTo": "/workspace/inbox"}},
		{name: "other account without workspace on workspace inbox item", cookie: cookieB, body: map[string]string{"returnTo": "/workspace/inbox/" + designerCommissionA.String()}},
		{name: "other account without workspace on workspace project", cookie: cookieB, body: map[string]string{"returnTo": "/workspace/projects/" + projectA.String()}},
		// Another Account with its own Workspace against Account A's private URLs.
		{name: "other workspace account on A commission", cookie: cookieC, body: map[string]string{"returnTo": "/commissions/" + designerCommissionA.String()}},
		{name: "other workspace account on A inbox commission", cookie: cookieC, body: map[string]string{"returnTo": "/workspace/inbox/" + designerCommissionA.String()}},
		{name: "other workspace account on A project", cookie: cookieC, body: map[string]string{"returnTo": "/workspace/projects/" + projectA.String()}},
	}

	var firstFallbackRaw string
	for _, tc := range fallbackCases {
		t.Run("fallback/"+tc.name, func(t *testing.T) {
			raw := assertAccountReturn(t, env, tc.body, tc.cookie, wantFallback)
			if firstFallbackRaw == "" {
				firstFallbackRaw = raw
			} else {
				assert.Equal(t, firstFallbackRaw, raw, "every fallback outcome must be identical")
			}
		})
	}

	// Malformed JSON request bodies return 400 bad_request.
	badBodyCases := []struct {
		name        string
		contentType string
		rawBody     string
	}{
		{name: "null returnTo", contentType: "application/json", rawBody: `{"returnTo":null}`},
		{name: "empty returnTo", contentType: "application/json", rawBody: `{"returnTo":""}`},
		{name: "too long returnTo", contentType: "application/json", rawBody: fmt.Sprintf(`{"returnTo":%q}`, strings.Repeat("a", 513))},
		{name: "non-string returnTo", contentType: "application/json", rawBody: `{"returnTo":123}`},
		{name: "unknown field", contentType: "application/json", rawBody: `{"returnTo":"/dashboard","autoSubmit":true}`},
		{name: "non-object JSON", contentType: "application/json", rawBody: `[]`},
		{name: "empty body", contentType: "application/json", rawBody: ``},
		{name: "non-JSON content type", contentType: "text/plain", rawBody: `{}`},
	}
	for _, tc := range badBodyCases {
		t.Run("badRequest/"+tc.name, func(t *testing.T) {
			req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, env.Server.URL+accountReturnDestinationPath, strings.NewReader(tc.rawBody))
			require.NoError(t, err)
			req.Header.Set("Content-Type", tc.contentType)
			req.AddCookie(cookieA)
			resp, err := env.Client.Do(req)
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusBadRequest, resp.StatusCode)
			assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
			assert.Empty(t, resp.Header.Values("Set-Cookie"))
			assert.Equal(t, "bad_request", decodeProblem(t, resp).Code)
		})
	}

	// Resolving return destinations creates no Request, Inbox entry, Brief, Analysis Run, or Project.
	assert.Equal(t, countsBefore, readCounts(t))
}

func TestAccountSignOutAndReturnStoreFailure(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)

	accountID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), `INSERT INTO accounts (id) VALUES ($1)`, accountID)
	require.NoError(t, err)
	cookie := seedAccountSession(t, env, accountID, time.Now().Add(time.Hour), nil)

	env.Pool.Close()
	assertAccountSessionRequestProblem(t, env, http.MethodDelete, accountSessionPath, nil, cookie, http.StatusInternalServerError, "internal_error")
	assertAccountSessionRequestProblem(t, env, http.MethodPost, accountReturnDestinationPath, map[string]string{"returnTo": "/dashboard"}, cookie, http.StatusInternalServerError, "internal_error")
}

type invalidAccountSessionCase struct {
	name   string
	cookie *http.Cookie
}

type invalidAccountSessionFixture struct {
	expired  *http.Cookie
	guest    *http.Cookie
	designer *http.Cookie
	cases    []invalidAccountSessionCase
}

func seedInvalidAccountSessionFixture(t *testing.T, env *testutil.TestEnv, accountID uuid.UUID) invalidAccountSessionFixture {
	t.Helper()
	now := time.Now()
	expired := seedAccountSession(t, env, accountID, now.Add(-time.Minute), nil)
	revoked := seedAccountSession(t, env, accountID, now.Add(time.Hour), &now)
	unknown, _, err := auth.GenerateToken()
	require.NoError(t, err)

	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	guest := demoGuest(t, env, seed.DemoClearCommissionID)
	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)

	return invalidAccountSessionFixture{
		expired:  expired,
		guest:    guest,
		designer: designer,
		cases: []invalidAccountSessionCase{
			{name: "missing"},
			{name: "empty", cookie: &http.Cookie{Name: "account_session"}},
			{name: "unknown", cookie: &http.Cookie{Name: "account_session", Value: unknown}},
			{name: "expired", cookie: expired},
			{name: "revoked", cookie: revoked},
			{name: "legacy Guest cookie", cookie: guest},
			{name: "legacy Guest token in Account cookie", cookie: &http.Cookie{Name: "account_session", Value: guest.Value}},
			{name: "legacy Designer cookie", cookie: designer},
			{name: "legacy Designer token in Account cookie", cookie: &http.Cookie{Name: "account_session", Value: designer.Value}},
		},
	}
}

func seedProjectForCommission(t *testing.T, env *testutil.TestEnv, workspaceID, commissionID uuid.UUID) uuid.UUID {
	t.Helper()
	proposalID, agreementID, projectID := uuid.New(), uuid.New(), uuid.New()
	_, err := env.Pool.Exec(t.Context(), `
		INSERT INTO proposal_versions (id, commission_id, version, status, terms, expires_at)
		VALUES ($1, $2, 1, 'Accepted', '{}'::jsonb, now() + interval '72 hours')
	`, proposalID, commissionID)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO agreements (id, commission_id, proposal_version_id, terms)
		VALUES ($1, $2, $3, '{}'::jsonb)
	`, agreementID, commissionID, proposalID)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO projects (id, commission_id, workspace_id, agreement_id, status, current_terms)
		VALUES ($1, $2, $3, $4, 'To Do', '{}'::jsonb)
	`, projectID, commissionID, workspaceID, agreementID)
	require.NoError(t, err)
	return projectID
}

func assertAccountReturn(t *testing.T, env *testutil.TestEnv, body any, cookie *http.Cookie, wantJSON string) string {
	t.Helper()
	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+accountReturnDestinationPath, body, cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Empty(t, resp.Header.Values("Set-Cookie"))
	assert.Contains(t, resp.Header.Get("Content-Type"), "application/json")
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	assert.JSONEq(t, wantJSON, string(raw))
	return string(raw)
}

func assertAccountSessionRequestProblem(t *testing.T, env *testutil.TestEnv, method, path string, body any, cookie *http.Cookie, status int, code string) {
	t.Helper()
	resp := doJSONRequest(t, env.Client, method, env.Server.URL+path, body, cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, status, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Empty(t, resp.Header.Values("Set-Cookie"))
	assert.Equal(t, code, decodeProblem(t, resp).Code)
}
