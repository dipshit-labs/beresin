package httpapi_test

import (
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

const (
	accountRegisterPath = "/api/v2/accounts"
	accountPasswordPath = "/api/v2/session/password"
	accountResendPath   = "/api/v2/auth/email-verification/resend"
	accountConfirmPath  = "/api/v2/auth/email-verification/confirm"
)

type entryReturn struct {
	Path     string `json:"path"`
	Fallback bool   `json:"fallbackApplied"`
}

type entryResult struct {
	Session          map[string]any `json:"session"`
	SessionExpiresAt time.Time      `json:"sessionExpiresAt"`
	Return           entryReturn    `json:"returnTo"`
}

func TestPasswordAccountRegistrationDisabledByDefault(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	accountID := uuid.New()
	const existingEmail = "reserved@example.org"
	_, err := env.Pool.Exec(t.Context(), `INSERT INTO accounts (id, email) VALUES ($1, $2)`, accountID, existingEmail)
	require.NoError(t, err)
	cookie := seedAccountSession(t, env, accountID, time.Now().Add(time.Hour), nil)

	var disabledResponse []byte
	for _, tc := range []struct {
		body   string
		cookie *http.Cookie
	}{
		{body: `{"email":"` + existingEmail + `","password":"fixture password 123"}`, cookie: cookie},
		{body: `{"email":"new@example.org","password":"fixture password 123"}`},
		{body: `{"email":"bad-address","password":"short"}`},
		{body: `{"email":`},
	} {
		resp := doRawJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+accountRegisterPath, tc.body, tc.cookie)
		raw, err := io.ReadAll(resp.Body)
		require.NoError(t, resp.Body.Close())
		require.NoError(t, err)
		require.Equal(t, http.StatusServiceUnavailable, resp.StatusCode)
		mediaType, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
		require.NoError(t, err)
		assert.Equal(t, "application/problem+json", mediaType)
		assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
		assert.Empty(t, resp.Header.Values("Set-Cookie"))
		assert.JSONEq(t, `{"type":"https://beresin.app/problems/registration_disabled","title":"Service Unavailable","status":503,"code":"registration_disabled","detail":"Public password registration is currently disabled."}`, string(raw))
		if disabledResponse == nil {
			disabledResponse = raw
		}
		assert.Equal(t, disabledResponse, raw)
	}

	assertAccountSession(t, env, accountSessionPath, cookie, `{"accountId":"`+accountID.String()+`","emailVerified":false}`)
	var accountCount, methodCount, sessionCount, tokenCount int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT (SELECT count(*) FROM accounts),
		(SELECT count(*) FROM account_password_methods), (SELECT count(*) FROM account_sessions),
		(SELECT count(*) FROM account_email_tokens)`).Scan(&accountCount, &methodCount, &sessionCount, &tokenCount))
	assert.Equal(t, [4]int{1, 0, 1, 0}, [4]int{accountCount, methodCount, sessionCount, tokenCount})
	assert.Empty(t, env.Email.AccountVerifications())
}

func TestPasswordAccountRegistration(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)
	priorID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), "INSERT INTO accounts (id) VALUES ($1)", priorID)
	require.NoError(t, err)
	prior := seedAccountSession(t, env, priorID, time.Now().Add(time.Hour), nil)
	credentials := map[string]string{"email": "  CLIENT@example.org  ", "password": "correct fixture password"}
	result, cookie := postAccountEntry(t, env, accountRegisterPath, credentials, prior, http.StatusCreated)

	accountID, ok := result.Session["accountId"].(string)
	require.True(t, ok)
	assert.Equal(t, map[string]any{"accountId": accountID, "emailVerified": false}, result.Session)
	assert.Equal(t, entryReturn{Path: "/dashboard", Fallback: true}, result.Return)
	assertAccountSessionProblem(t, env, accountSessionPath, prior, http.StatusUnauthorized, "unauthorized")
	assertAccountSession(t, env, accountSessionPath, cookie, `{"accountId":"`+accountID+`","emailVerified":false}`)

	credentials["email"] = "client@example.org"
	conflict := assertAccountEntryProblem(t, env, accountRegisterPath, credentials, cookie, http.StatusConflict, "registration_conflict")
	assert.NotContains(t, conflict.Detail, accountID)

	var accountWorkspaces, workspaces, commissions, briefs, requests, runs int
	err = env.Pool.QueryRow(t.Context(), `SELECT (SELECT count(*) FROM account_workspaces),
		(SELECT count(*) FROM workspaces), (SELECT count(*) FROM commissions), (SELECT count(*) FROM briefs),
		(SELECT count(*) FROM requests), (SELECT count(*) FROM agent_runs)`).Scan(&accountWorkspaces, &workspaces, &commissions, &briefs, &requests, &runs)
	require.NoError(t, err)
	assert.Equal(t, [6]int{}, [6]int{accountWorkspaces, workspaces, commissions, briefs, requests, runs})
}

func postAccountEntry(t *testing.T, env *testutil.TestEnv, path string, body any, prior *http.Cookie, status int) (entryResult, *http.Cookie) {
	t.Helper()
	return assertAccountEntryResponse(t, doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+path, body, prior), status)
}

func assertAccountEntryResponse(t *testing.T, resp *http.Response, status int) (entryResult, *http.Cookie) {
	t.Helper()
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, status, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	cookie := findCookie(resp.Cookies(), "account_session")
	require.NotNil(t, cookie)
	assert.True(t, cookie.Secure)
	assert.True(t, cookie.HttpOnly)
	assert.Equal(t, http.SameSiteLaxMode, cookie.SameSite)
	assert.Equal(t, "/api/v2", cookie.Path)
	assert.Empty(t, cookie.Domain)

	var result entryResult
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&result))
	assert.WithinDuration(t, time.Now().Add(7*24*time.Hour), result.SessionExpiresAt, time.Minute)
	return result, cookie
}

func assertAccountEntryProblem(t *testing.T, env *testutil.TestEnv, path string, body any, cookie *http.Cookie, status int, code string) problemResponse {
	t.Helper()
	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+path, body, cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, status, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Empty(t, resp.Header.Values("Set-Cookie"))
	problem := decodeProblem(t, resp)
	assert.Equal(t, code, problem.Code)
	return problem
}

func TestPasswordAccountSignIn(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)
	credentials := map[string]string{"email": "client@example.org", "password": "password1234"}
	registered, prior := postAccountEntry(t, env, accountRegisterPath, credentials, nil, http.StatusCreated)

	credentials["email"] = " CLIENT@EXAMPLE.ORG "
	signedIn, cookie := postAccountEntry(t, env, accountPasswordPath, credentials, prior, http.StatusOK)
	assert.Equal(t, registered.Session, signedIn.Session)
	assert.NotEqual(t, prior.Value, cookie.Value)
	assertAccountSessionProblem(t, env, accountSessionPath, prior, http.StatusUnauthorized, "unauthorized")

	credentials["password"] = "wrong fixture password"
	incorrect := assertAccountEntryProblem(t, env, accountPasswordPath, credentials, cookie, http.StatusUnauthorized, "invalid_credentials")
	credentials["email"] = "unknown@example.org"
	unknown := assertAccountEntryProblem(t, env, accountPasswordPath, credentials, cookie, http.StatusUnauthorized, "invalid_credentials")
	assert.Equal(t, incorrect, unknown)
	_, err := env.Pool.Exec(t.Context(), `INSERT INTO accounts (id, email, email_verified) VALUES ($1, 'google-only@example.org', TRUE)`, uuid.New())
	require.NoError(t, err)
	credentials["email"] = "google-only@example.org"
	noPassword := assertAccountEntryProblem(t, env, accountPasswordPath, credentials, cookie, http.StatusUnauthorized, "invalid_credentials")
	assert.Equal(t, incorrect, noPassword)

	assertAccountSession(t, env, accountSessionPath, cookie, `{"accountId":"`+registered.Session["accountId"].(string)+`","emailVerified":false}`)
}

func TestAccountEmailVerificationResend(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)
	createIntakeService(t, env, "design-studio")
	brief := "/designers/design-studio/services/poster/brief"
	credentials := map[string]string{"email": "client@example.org", "password": "fixture password", "returnTo": brief}
	entry, cookie := postAccountEntry(t, env, accountRegisterPath, credentials, nil, http.StatusCreated)
	assert.Equal(t, entryReturn{Path: brief}, entry.Return)
	initialToken := accountEmailToken(t, env, 0, credentials["email"], brief)

	accountID, err := uuid.Parse(entry.Session["accountId"].(string))
	require.NoError(t, err)
	now := time.Now()
	expired := seedAccountSession(t, env, accountID, now.Add(-time.Second), nil)
	revoked := seedAccountSession(t, env, accountID, now.Add(time.Hour), &now)
	for _, invalid := range []*http.Cookie{nil, {Name: "account_session", Value: "unknown-fixture"}, expired, revoked} {
		assertAccountEntryProblem(t, env, accountResendPath, map[string]string{}, invalid, http.StatusUnauthorized, "unauthorized")
	}

	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+accountResendPath,
		map[string]string{"returnTo": "https://external.example.org/brief?token=fixture"}, cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusAccepted, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Empty(t, resp.Header.Values("Set-Cookie"))
	var receipt map[string]string
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&receipt))
	assert.Len(t, receipt, 2)
	assert.Equal(t, "email_verification", receipt["purpose"])
	expires, err := time.Parse(time.RFC3339, receipt["expiresAt"])
	require.NoError(t, err)
	assert.WithinDuration(t, time.Now().Add(24*time.Hour), expires, time.Minute)

	freshToken := accountEmailToken(t, env, 1, credentials["email"], "/dashboard")
	assert.NotEqual(t, initialToken, freshToken)
	assert.NotContains(t, receipt, "email")
	assert.NotContains(t, receipt, "token")
	assert.Len(t, env.Email.AccountVerifications(), 2)

	_, err = env.Pool.Exec(t.Context(), "UPDATE accounts SET email_verified = TRUE WHERE id = $1", entry.Session["accountId"])
	require.NoError(t, err)
	assertAccountEntryProblem(t, env, accountResendPath, map[string]string{}, cookie, http.StatusConflict, "email_already_verified")
	var issued int
	require.NoError(t, env.Pool.QueryRow(t.Context(), "SELECT count(*) FROM account_email_tokens").Scan(&issued))
	assert.Equal(t, 2, issued)
}

func accountEmailToken(t *testing.T, env *testutil.TestEnv, index int, to, returnTo string) string {
	t.Helper()
	require.Eventually(t, func() bool {
		return len(env.Email.AccountVerifications()) > index
	}, time.Second, 5*time.Millisecond, "waiting for controlled mail delivery")
	message := env.Email.AccountVerifications()[index]
	assert.Equal(t, to, message.To)
	assert.WithinDuration(t, time.Now().Add(24*time.Hour), message.ExpiresAt, time.Minute)
	link, err := url.Parse(message.VerifyURL)
	require.NoError(t, err)
	assert.Equal(t, "https", link.Scheme)
	assert.Equal(t, "web.test.local", link.Host)
	assert.Equal(t, "/auth/email-verification", link.Path)
	assert.Empty(t, link.RawQuery)
	fragment, err := url.ParseQuery(link.Fragment)
	require.NoError(t, err)
	require.NotEmpty(t, fragment.Get("token"))
	assert.Equal(t, returnTo, fragment.Get("returnTo"))
	assert.Len(t, fragment, 2)
	return fragment.Get("token")
}

func TestAccountEmailVerificationResendRateLimit(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)
	credentials := map[string]string{"email": "client@example.org", "password": "fixture password"}
	_, cookie := postAccountEntry(t, env, accountRegisterPath, credentials, nil, http.StatusCreated)

	for range 10 {
		resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+accountResendPath, map[string]string{}, cookie)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusAccepted, resp.StatusCode)
	}
	limited := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+accountResendPath, map[string]string{}, cookie)
	defer func() { _ = limited.Body.Close() }()
	require.Equal(t, http.StatusTooManyRequests, limited.StatusCode)
	assert.Equal(t, "rate_limited", decodeProblem(t, limited).Code)
	assert.Equal(t, "no-store", limited.Header.Get("Cache-Control"))
	retryAfter, err := strconv.Atoi(limited.Header.Get("Retry-After"))
	require.NoError(t, err)
	assert.Positive(t, retryAfter)
	require.Eventually(t, func() bool { return len(env.Email.AccountVerifications()) == 11 }, time.Second, 5*time.Millisecond)
	var issued int
	require.NoError(t, env.Pool.QueryRow(t.Context(), "SELECT count(*) FROM account_email_tokens").Scan(&issued))
	assert.Equal(t, 11, issued)
}

func TestAccountEmailVerificationConfirm(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)
	createIntakeService(t, env, "poster-studio")
	brief := "/designers/poster-studio/services/poster/brief"
	credentials := map[string]string{"email": "client@example.org", "password": "fixture password"}
	entry, cookie := postAccountEntry(t, env, accountRegisterPath, credentials, nil, http.StatusCreated)
	token := accountEmailToken(t, env, 0, "client@example.org", "/dashboard")

	for _, invalidReturn := range []any{nil, "", strings.Repeat("a", 513)} {
		assertAccountEntryProblem(t, env, accountConfirmPath, map[string]any{"token": token, "returnTo": invalidReturn},
			cookie, http.StatusBadRequest, "bad_request")
	}
	confirmation := map[string]string{"token": token, "returnTo": brief}
	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+accountConfirmPath, confirmation)
	assertAccountConfirmation(t, resp, false, entryReturn{Path: brief})
	assertAccountSessionProblem(t, env, accountSessionPath, cookie, http.StatusUnauthorized, "unauthorized")
	assertAccountSessionProblem(t, env, accountSessionPath, nil, http.StatusUnauthorized, "unauthorized")
	assertAccountEntryProblem(t, env, accountConfirmPath, confirmation, cookie, http.StatusUnprocessableEntity, "invalid_verification_token")

	credentials["returnTo"] = brief
	signedIn, _ := postAccountEntry(t, env, accountPasswordPath, credentials, cookie, http.StatusOK)
	assert.Equal(t, entryReturn{Path: brief}, signedIn.Return)
	assert.Equal(t, entry.Session["accountId"], signedIn.Session["accountId"])
	assert.Equal(t, true, signedIn.Session["emailVerified"])

	var sessionCount int
	require.NoError(t, env.Pool.QueryRow(t.Context(), "SELECT count(*) FROM account_sessions").Scan(&sessionCount))
	assert.Equal(t, 2, sessionCount)
	var commissions, briefs, requests, runs int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT
		(SELECT count(*) FROM commissions), (SELECT count(*) FROM briefs),
		(SELECT count(*) FROM requests), (SELECT count(*) FROM agent_runs)
	`).Scan(&commissions, &briefs, &requests, &runs))
	assert.Equal(t, [4]int{}, [4]int{commissions, briefs, requests, runs})
}

func assertAccountConfirmation(t *testing.T, resp *http.Response, sessionActive bool, destination entryReturn) {
	t.Helper()
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	assert.Empty(t, resp.Header.Values("Set-Cookie"))
	raw, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	want, err := json.Marshal(map[string]any{"verified": true, "sessionActive": sessionActive, "returnTo": destination})
	require.NoError(t, err)
	assert.JSONEq(t, string(want), string(raw))
}

func TestPasswordAccountRegistrationPolicy(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)
	credentials := map[string]string{"email": "client@example.org", "password": "valid password"}
	credentials["role"] = "designer"
	assertAccountEntryProblem(t, env, accountRegisterPath, credentials, nil, http.StatusBadRequest, "bad_request")
	delete(credentials, "role")
	credentials["email"] = "client-at-example.org"
	assertAccountEntryProblem(t, env, accountRegisterPath, credentials, nil, http.StatusBadRequest, "bad_request")
	credentials["email"] = "client@example.org"

	for name, password := range map[string]string{
		"11 characters":                     strings.Repeat("x", 11),
		"129 characters":                    strings.Repeat("x", 129),
		"space only":                        strings.Repeat("\u00a0", 12),
		"control":                           "visible\u0085password",
		"visible only after line separator": "    \u2028password",
	} {
		t.Run(name, func(t *testing.T) {
			credentials["password"] = password
			problem := assertAccountEntryProblem(t, env, accountRegisterPath, credentials, nil, http.StatusUnprocessableEntity, "invalid_password")
			require.Len(t, problem.Errors, 1)
			assert.Equal(t, "/password", problem.Errors[0].Pointer)
		})
	}

	credentials["password"] = strings.Repeat("é", 128)
	original, cookie := postAccountEntry(t, env, accountRegisterPath, credentials, nil, http.StatusCreated)
	signedIn, _ := postAccountEntry(t, env, accountPasswordPath, credentials, cookie, http.StatusOK)
	assert.Equal(t, original.Session, signedIn.Session)
}

func TestPasswordAccountCrossOriginProtection(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	for _, path := range []string{accountRegisterPath, accountPasswordPath, accountResendPath, accountConfirmPath} {
		t.Run(path, func(t *testing.T) {
			req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, env.Server.URL+path, strings.NewReader("invalid JSON"))
			require.NoError(t, err)
			req.Header.Set("Origin", "https://other.example.org")
			req.Header.Set("Sec-Fetch-Site", "cross-site")
			resp, err := env.Client.Do(req)
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusForbidden, resp.StatusCode)
			assert.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
			assert.Empty(t, resp.Header.Values("Set-Cookie"))
			assert.Equal(t, "cross_origin_forbidden", decodeProblem(t, resp).Code)
		})
	}
}

func TestAccountEmailVerificationRejectsInvalidTokens(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	server := httptest.NewTLSServer(env.Server.Config.Handler)
	t.Cleanup(server.Close)
	accountID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), "INSERT INTO accounts (id) VALUES ($1)", accountID)
	require.NoError(t, err)
	now := time.Now()
	cookie := seedAccountSession(t, env, accountID, now.Add(time.Hour), nil)
	independent := newAccountBrowser(t, server, seedAccountSession(t, env, accountID, now.Add(time.Hour), nil))
	expired := seedAccountEmailToken(t, env, accountID, "email_verification", now.Add(-time.Second))
	wrongPurpose := seedAccountEmailToken(t, env, accountID, "password_reset", now.Add(time.Hour))

	for _, tc := range []struct {
		token string
		code  string
	}{
		{token: expired, code: "verification_token_expired"},
		{token: wrongPurpose, code: "invalid_verification_token"},
		{token: "unknown-verification-fixture", code: "invalid_verification_token"},
	} {
		assertAccountEntryProblem(t, env, accountConfirmPath, map[string]string{"token": tc.token}, cookie,
			http.StatusUnprocessableEntity, tc.code)
	}
	assertAccountSession(t, env, accountSessionPath, cookie, `{"accountId":"`+accountID.String()+`","emailVerified":false}`)
	assertAccountBrowserSession(t, server, independent, http.StatusOK, false)
	var consumed int
	require.NoError(t, env.Pool.QueryRow(t.Context(), "SELECT count(*) FROM account_email_tokens WHERE consumed_at IS NOT NULL").Scan(&consumed))
	assert.Zero(t, consumed)
}

func TestAccountEmailVerificationUsesOnlyTheMatchingLiveSession(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	server := httptest.NewTLSServer(env.Server.Config.Handler)
	t.Cleanup(server.Close)
	unrelatedID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), "INSERT INTO accounts (id) VALUES ($1)", unrelatedID)
	require.NoError(t, err)
	now := time.Now()
	unrelated := seedAccountSession(t, env, unrelatedID, now.Add(time.Hour), nil)
	unrelatedBrowser := newAccountBrowser(t, server, unrelated)

	for _, tc := range []struct {
		name       string
		wantActive bool
	}{
		{name: "matching active", wantActive: true},
		{name: "unrelated active"},
		{name: "expired"},
		{name: "revoked"},
		{name: "invalid"},
		{name: "absent"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			accountID, workspaceID := uuid.New(), uuid.New()
			_, err := env.Pool.Exec(t.Context(), "INSERT INTO accounts (id) VALUES ($1)", accountID)
			require.NoError(t, err)
			_, err = env.Pool.Exec(t.Context(), "INSERT INTO account_workspaces (id, account_id) VALUES ($1, $2)", workspaceID, accountID)
			require.NoError(t, err)
			first := seedAccountSession(t, env, accountID, now.Add(time.Hour), nil)
			second := seedAccountSession(t, env, accountID, now.Add(time.Hour), nil)
			firstBrowser := newAccountBrowser(t, server, first)
			secondBrowser := newAccountBrowser(t, server, second)
			browser := firstBrowser
			switch tc.name {
			case "unrelated active":
				browser = unrelatedBrowser
			case "expired":
				browser = newAccountBrowser(t, server, seedAccountSession(t, env, accountID, now.Add(-time.Second), nil))
			case "revoked":
				browser = newAccountBrowser(t, server, seedAccountSession(t, env, accountID, now.Add(time.Hour), &now))
			case "invalid":
				browser = newAccountBrowser(t, server, &http.Cookie{Name: "account_session", Value: "unknown-fixture"})
			case "absent":
				browser = newAccountBrowser(t, server, nil)
			}

			token := seedAccountEmailToken(t, env, accountID, "email_verification", now.Add(time.Hour))
			body := map[string]string{"token": token, "returnTo": "/workspace/inbox"}
			want := entryReturn{Path: "/dashboard", Fallback: true}
			if tc.wantActive {
				want = entryReturn{Path: "/workspace/inbox"}
			}
			assertAccountConfirmation(t, doJSONRequest(t, browser, http.MethodPost, server.URL+accountConfirmPath, body), tc.wantActive, want)
			assertAccountBrowserSession(t, server, secondBrowser, http.StatusUnauthorized, false)
			if tc.wantActive {
				assertAccountEntryProblem(t, env, accountConfirmPath, body, second, http.StatusUnprocessableEntity, "invalid_verification_token")
				assertAccountBrowserSession(t, server, firstBrowser, http.StatusOK, true)
			} else {
				assertAccountBrowserSession(t, server, firstBrowser, http.StatusUnauthorized, false)
			}
			assertAccountBrowserSession(t, server, unrelatedBrowser, http.StatusOK, false)

			privateReturn := doJSONRequest(t, secondBrowser, http.MethodPost, server.URL+accountReturnDestinationPath, map[string]string{"returnTo": "/workspace/inbox"})
			assert.Equal(t, http.StatusUnauthorized, privateReturn.StatusCode)
			require.NoError(t, privateReturn.Body.Close())
		})
	}
}

func newAccountBrowser(t *testing.T, server *httptest.Server, cookie *http.Cookie) *http.Client {
	t.Helper()
	jar, err := cookiejar.New(nil)
	require.NoError(t, err)
	if cookie != nil {
		base, err := url.Parse(server.URL + accountSessionPath)
		require.NoError(t, err)
		jar.SetCookies(base, []*http.Cookie{cookie})
	}
	client := *server.Client()
	client.Jar = jar
	return &client
}

func assertAccountBrowserSession(t *testing.T, server *httptest.Server, browser *http.Client, status int, verified bool) {
	t.Helper()
	resp := doJSONRequest(t, browser, http.MethodGet, server.URL+accountSessionPath, nil)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, status, resp.StatusCode)
	if status == http.StatusOK {
		var session struct {
			EmailVerified *bool `json:"emailVerified"`
		}
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&session))
		require.NotNil(t, session.EmailVerified)
		assert.Equal(t, verified, *session.EmailVerified)
	}
}

func seedAccountEmailToken(t *testing.T, env *testutil.TestEnv, accountID uuid.UUID, purpose string, expiresAt time.Time) string {
	t.Helper()
	token, hash, err := auth.GenerateToken()
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO account_email_tokens (token_hash, account_id, purpose, expires_at) VALUES ($1, $2, $3, $4)
	`, hash, accountID, purpose, expiresAt)
	require.NoError(t, err)
	return token
}

func TestPasswordAccountReturnChecksResourceAuthority(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)
	workspace, service, _ := createIntakeService(t, env, "public-studio")
	unrelatedWorkspace, unrelatedService, _ := createIntakeService(t, env, "other-studio")
	credentials := map[string]string{"email": "client@example.org", "password": "fixture password", "returnTo": "/workspace/settings"}
	entry, cookie := postAccountEntry(t, env, accountRegisterPath, credentials, nil, http.StatusCreated)
	assert.Equal(t, entryReturn{Path: "/dashboard", Fallback: true}, entry.Return)

	accountID := entry.Session["accountId"]
	owned, unrelated, asClient := uuid.New(), uuid.New(), uuid.New()
	_, err := env.Pool.Exec(t.Context(), "INSERT INTO account_workspaces (id, account_id) VALUES ($1, $2)", workspace, accountID)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot, client_account_id)
		VALUES ($1, $4, $5, 'Poster', NULL), ($2, $6, $7, 'Poster', NULL), ($3, $6, $7, 'Poster', $8)
	`, owned, unrelated, asClient, workspace, service, unrelatedWorkspace, unrelatedService, accountID)
	require.NoError(t, err)

	for _, tc := range []struct {
		path  string
		allow bool
	}{
		{path: "/dashboard", allow: true},
		{path: "/designers/public-studio", allow: true},
		{path: "/designers/public-studio/services/poster", allow: true},
		{path: "/designers/public-studio/services/poster/brief", allow: true},
		{path: "/designers/missing/services/poster/brief"},
		{path: "/commissions/" + owned.String(), allow: true},
		{path: "/commissions/" + asClient.String(), allow: true},
		{path: "/commissions/" + unrelated.String()},
		{path: "/workspace/inbox/" + owned.String(), allow: true},
		{path: "/workspace/inbox/" + asClient.String()},
		{path: "/workspace/projects/" + uuid.NewString()},
		{path: "/workspace/settings?next=https://external.example.org"},
		{path: "/designers/public-studio/services/poster/%62rief"},
		{path: "//external.example.org/dashboard"},
		{path: "/\\external.example.org/dashboard"},
	} {
		t.Run(tc.path, func(t *testing.T) {
			credentials["returnTo"] = tc.path
			result, updated := postAccountEntry(t, env, accountPasswordPath, credentials, cookie, http.StatusOK)
			cookie = updated
			want := entryReturn{Path: "/dashboard", Fallback: true}
			if tc.allow {
				want = entryReturn{Path: tc.path}
			}
			assert.Equal(t, want, result.Return)
			assert.Equal(t, workspace.String(), result.Session["workspaceId"])
		})
	}
}

func TestAccountEmailVerificationRetiresOutstandingTokensAndProtectsVerifiedSessions(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnvWithPasswordRegistration(t)
	server := httptest.NewTLSServer(env.Server.Config.Handler)
	t.Cleanup(server.Close)

	credentials := map[string]string{"email": "client@example.org", "password": "fixture password"}
	entry, initialCookie := postAccountEntry(t, env, accountRegisterPath, credentials, nil, http.StatusCreated)
	accountID, err := uuid.Parse(entry.Session["accountId"].(string))
	require.NoError(t, err)
	workspaceID := uuid.New()
	_, err = env.Pool.Exec(t.Context(), "INSERT INTO account_workspaces (id, account_id) VALUES ($1, $2)", workspaceID, accountID)
	require.NoError(t, err)

	firstToken := accountEmailToken(t, env, 0, credentials["email"], "/dashboard")
	resendResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+accountResendPath, map[string]string{}, initialCookie)
	require.Equal(t, http.StatusAccepted, resendResp.StatusCode)
	require.NoError(t, resendResp.Body.Close())
	secondToken := accountEmailToken(t, env, 1, credentials["email"], "/dashboard")
	require.NotEqual(t, firstToken, secondToken)

	// A pending password reset token for the same Account must remain unaffected by verification.
	seedAccountEmailToken(t, env, accountID, auth.AccountPasswordResetPurpose, time.Now().Add(30*time.Minute))

	confirmResp := doJSONRequest(t, newAccountBrowser(t, server, nil), http.MethodPost, server.URL+accountConfirmPath, map[string]string{"token": secondToken})
	assertAccountConfirmation(t, confirmResp, false, entryReturn{Path: "/dashboard", Fallback: true})

	verifiedBrowser := newAccountBrowser(t, server, nil)
	signInResp := doJSONRequest(t, verifiedBrowser, http.MethodPost, server.URL+accountPasswordPath, credentials)
	signedIn, _ := assertAccountEntryResponse(t, signInResp, http.StatusOK)
	assert.Equal(t, true, signedIn.Session["emailVerified"])

	// Redeeming the earlier verification link without a session must fail and keep the fresh verified session intact.
	staleResp := doJSONRequest(t, newAccountBrowser(t, server, nil), http.MethodPost, server.URL+accountConfirmPath, map[string]string{"token": firstToken})
	defer func() { _ = staleResp.Body.Close() }()
	require.Equal(t, http.StatusUnprocessableEntity, staleResp.StatusCode)
	assert.Equal(t, "no-store", staleResp.Header.Get("Cache-Control"))
	assert.Empty(t, staleResp.Header.Values("Set-Cookie"))
	assert.Equal(t, "invalid_verification_token", decodeProblem(t, staleResp).Code)

	assertAccountBrowserSession(t, server, verifiedBrowser, http.StatusOK, true)
	privateReturn := doJSONRequest(t, verifiedBrowser, http.MethodPost, server.URL+accountReturnDestinationPath, map[string]string{"returnTo": "/workspace/inbox"})
	defer func() { _ = privateReturn.Body.Close() }()
	require.Equal(t, http.StatusOK, privateReturn.StatusCode)

	var pendingVerification, pendingReset int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT
		(SELECT count(*) FROM account_email_tokens WHERE account_id = $1 AND purpose = $2 AND consumed_at IS NULL),
		(SELECT count(*) FROM account_email_tokens WHERE account_id = $1 AND purpose = $3 AND consumed_at IS NULL)
	`, accountID, auth.AccountVerificationPurpose, auth.AccountPasswordResetPurpose).Scan(&pendingVerification, &pendingReset))
	assert.Zero(t, pendingVerification)
	assert.Equal(t, 1, pendingReset)

	// Defense in depth: even a pre-existing unconsumed verification token for an already-verified Account
	// cannot redeem or revoke active verified sessions.
	preexistingToken := seedAccountEmailToken(t, env, accountID, auth.AccountVerificationPurpose, time.Now().Add(time.Hour))
	legacyResp := doJSONRequest(t, newAccountBrowser(t, server, nil), http.MethodPost, server.URL+accountConfirmPath, map[string]string{"token": preexistingToken})
	defer func() { _ = legacyResp.Body.Close() }()
	require.Equal(t, http.StatusUnprocessableEntity, legacyResp.StatusCode)
	assert.Equal(t, "no-store", legacyResp.Header.Get("Cache-Control"))
	assert.Empty(t, legacyResp.Header.Values("Set-Cookie"))
	assert.Equal(t, "invalid_verification_token", decodeProblem(t, legacyResp).Code)
	assertAccountBrowserSession(t, server, verifiedBrowser, http.StatusOK, true)
}

func TestAccountEmailVerificationIsConsumedOnceConcurrently(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name           string
		distinctTokens bool
	}{
		{name: "same token", distinctTokens: false},
		{name: "two distinct tokens", distinctTokens: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := testutil.NewTestEnv(t)
			server := httptest.NewTLSServer(env.Server.Config.Handler)
			t.Cleanup(server.Close)
			accountID := uuid.New()
			_, err := env.Pool.Exec(t.Context(), "INSERT INTO accounts (id) VALUES ($1)", accountID)
			require.NoError(t, err)
			expiresAt := time.Now().Add(time.Hour)
			firstToken := seedAccountEmailToken(t, env, accountID, "email_verification", expiresAt)
			tokens := []string{firstToken, firstToken}
			if tc.distinctTokens {
				tokens[1] = seedAccountEmailToken(t, env, accountID, "email_verification", expiresAt)
			}

			type attempt struct {
				browser  *http.Client
				response *http.Response
				err      error
			}
			start := make(chan struct{})
			results := make(chan attempt, 2)
			for _, token := range tokens {
				browser := newAccountBrowser(t, server, seedAccountSession(t, env, accountID, expiresAt, nil))
				body, err := json.Marshal(map[string]string{"token": token})
				require.NoError(t, err)
				req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, server.URL+accountConfirmPath, strings.NewReader(string(body)))
				require.NoError(t, err)
				req.Header.Set("Content-Type", "application/json")
				go func() {
					<-start
					resp, err := browser.Do(req)
					results <- attempt{browser: browser, response: resp, err: err}
				}()
			}
			close(start)
			var statuses []int
			for range 2 {
				result := <-results
				require.NoError(t, result.err)
				resp := result.response
				statuses = append(statuses, resp.StatusCode)
				if resp.StatusCode == http.StatusOK {
					assertAccountConfirmation(t, resp, true, entryReturn{Path: "/dashboard", Fallback: true})
					assertAccountBrowserSession(t, server, result.browser, http.StatusOK, true)
					continue
				}
				defer func() { _ = resp.Body.Close() }()
				assert.Equal(t, "invalid_verification_token", decodeProblem(t, resp).Code)
				assert.Empty(t, resp.Header.Values("Set-Cookie"))
				assertAccountBrowserSession(t, server, result.browser, http.StatusUnauthorized, false)
			}
			assert.ElementsMatch(t, []int{http.StatusOK, http.StatusUnprocessableEntity}, statuses)

			var unconsumed int
			require.NoError(t, env.Pool.QueryRow(t.Context(), `
				SELECT count(*) FROM account_email_tokens
				WHERE account_id = $1 AND purpose = $2 AND consumed_at IS NULL
			`, accountID, auth.AccountVerificationPurpose).Scan(&unconsumed))
			assert.Zero(t, unconsumed)
		})
	}
}
