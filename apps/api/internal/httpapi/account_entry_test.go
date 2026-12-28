package httpapi_test

import (
	"encoding/json"
	"io"
	"net/http"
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

func TestPasswordAccountRegistration(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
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
	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+path, body, prior)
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
	env := testutil.NewTestEnv(t)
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
	env := testutil.NewTestEnv(t)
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
	env := testutil.NewTestEnv(t)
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
	env := testutil.NewTestEnv(t)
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
	assertAccountConfirmation(t, env, confirmation, nil, false, entryReturn{Path: brief})
	assertAccountSession(t, env, accountSessionPath, cookie, `{"accountId":"`+entry.Session["accountId"].(string)+`","emailVerified":true}`)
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

func assertAccountConfirmation(t *testing.T, env *testutil.TestEnv, body any, cookie *http.Cookie, sessionActive bool, destination entryReturn) {
	t.Helper()
	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+accountConfirmPath, body, cookie)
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
	env := testutil.NewTestEnv(t)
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
	accountID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), "INSERT INTO accounts (id) VALUES ($1)", accountID)
	require.NoError(t, err)
	now := time.Now()
	cookie := seedAccountSession(t, env, accountID, now.Add(time.Hour), nil)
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
	var consumed int
	require.NoError(t, env.Pool.QueryRow(t.Context(), "SELECT count(*) FROM account_email_tokens WHERE consumed_at IS NOT NULL").Scan(&consumed))
	assert.Zero(t, consumed)
}

func TestAccountEmailVerificationUsesOnlyTheMatchingLiveSession(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	accountID, unrelatedID, workspaceID := uuid.New(), uuid.New(), uuid.New()
	_, err := env.Pool.Exec(t.Context(), "INSERT INTO accounts (id) VALUES ($1), ($2)", accountID, unrelatedID)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), "INSERT INTO account_workspaces (id, account_id) VALUES ($1, $2)", workspaceID, accountID)
	require.NoError(t, err)
	now := time.Now()
	active := seedAccountSession(t, env, accountID, now.Add(time.Hour), nil)
	expired := seedAccountSession(t, env, accountID, now.Add(-time.Second), nil)
	revoked := seedAccountSession(t, env, accountID, now.Add(time.Hour), &now)
	unrelated := seedAccountSession(t, env, unrelatedID, now.Add(time.Hour), nil)
	invalid := &http.Cookie{Name: "account_session", Value: "unknown-fixture"}

	for _, tc := range []struct {
		name    string
		session *http.Cookie
		active  bool
	}{
		{name: "matching active", session: active, active: true},
		{name: "unrelated active", session: unrelated},
		{name: "expired", session: expired},
		{name: "revoked", session: revoked},
		{name: "invalid", session: invalid},
		{name: "absent"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			token := seedAccountEmailToken(t, env, accountID, "email_verification", now.Add(time.Hour))
			want := entryReturn{Path: "/workspace/inbox"}
			if !tc.active {
				want = entryReturn{Path: "/dashboard", Fallback: true}
			}
			assertAccountConfirmation(t, env, map[string]string{"token": token, "returnTo": "/workspace/inbox"}, tc.session, tc.active, want)
		})
	}
	assertAccountSession(t, env, accountSessionPath, unrelated, `{"accountId":"`+unrelatedID.String()+`","emailVerified":false}`)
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
	env := testutil.NewTestEnv(t)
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

func TestAccountEmailVerificationIsConsumedOnceConcurrently(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	accountID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), "INSERT INTO accounts (id) VALUES ($1)", accountID)
	require.NoError(t, err)
	token := seedAccountEmailToken(t, env, accountID, "email_verification", time.Now().Add(time.Hour))

	start := make(chan struct{})
	statuses := make(chan int, 2)
	for range 2 {
		go func() {
			<-start
			body := strings.NewReader(`{"token":"` + token + `"}`)
			req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, env.Server.URL+accountConfirmPath, body)
			if err != nil {
				statuses <- 0
				return
			}
			req.Header.Set("Content-Type", "application/json")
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
	assert.ElementsMatch(t, []int{http.StatusOK, http.StatusUnprocessableEntity}, []int{<-statuses, <-statuses})
}
