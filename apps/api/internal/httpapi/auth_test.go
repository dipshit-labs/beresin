package httpapi_test

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

func TestDesignerAuthEndpoints(t *testing.T) {
	t.Parallel()

	t.Run("signs in with Argon2id password, sets secure HTTP-only cookie, reads session, and revokes on sign-out", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))

		// Sign in with seeded demo credentials.
		signInResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/session", map[string]any{
			"email":    seed.DemoDesignerEmail,
			"password": seed.DemoDesignerPassword,
		})
		defer func() { _ = signInResp.Body.Close() }()

		require.Equal(t, http.StatusOK, signInResp.StatusCode)
		var session struct {
			DesignerID  string `json:"designerId"`
			WorkspaceID string `json:"workspaceId"`
			Email       string `json:"email"`
		}
		require.NoError(t, json.NewDecoder(signInResp.Body).Decode(&session))
		assert.Equal(t, seed.DemoDesignerID.String(), session.DesignerID)
		assert.Equal(t, seed.DemoWorkspaceID.String(), session.WorkspaceID)
		assert.Equal(t, seed.DemoDesignerEmail, session.Email)

		sessionCookie := findCookie(signInResp.Cookies(), "designer_session")
		require.NotNil(t, sessionCookie)
		assert.NotEmpty(t, sessionCookie.Value)
		assert.True(t, sessionCookie.HttpOnly)
		assert.True(t, sessionCookie.Secure)
		assert.Equal(t, http.SameSiteLaxMode, sessionCookie.SameSite)
		assert.Equal(t, "/api/v1", sessionCookie.Path)

		// Read current session using the cookie.
		getResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/session", nil, sessionCookie)
		defer func() { _ = getResp.Body.Close() }()
		require.Equal(t, http.StatusOK, getResp.StatusCode)
		var current struct {
			DesignerID  string `json:"designerId"`
			WorkspaceID string `json:"workspaceId"`
			Email       string `json:"email"`
		}
		require.NoError(t, json.NewDecoder(getResp.Body).Decode(&current))
		assert.Equal(t, session, current)

		// Sign out revokes server-side session, clears designer_session cookie, and does not touch guest_session.
		guestCookie := &http.Cookie{Name: "guest_session", Value: "guest-opaque"}
		signOutResp := doJSONRequest(t, env.Client, http.MethodDelete, env.Server.URL+"/api/v1/designer/session", nil, sessionCookie, guestCookie)
		defer func() { _ = signOutResp.Body.Close() }()
		require.Equal(t, http.StatusNoContent, signOutResp.StatusCode)

		cleared := findCookie(signOutResp.Cookies(), "designer_session")
		require.NotNil(t, cleared)
		assert.Empty(t, cleared.Value)
		assert.Equal(t, -1, cleared.MaxAge)
		assert.True(t, cleared.HttpOnly)
		assert.True(t, cleared.Secure)
		assert.Equal(t, http.SameSiteLaxMode, cleared.SameSite)
		assert.Equal(t, "/api/v1", cleared.Path)
		assert.Nil(t, findCookie(signOutResp.Cookies(), "guest_session"))

		// Reusing the revoked cookie must fail with 401.
		afterRevokeResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/session", nil, sessionCookie)
		defer func() { _ = afterRevokeResp.Body.Close() }()
		require.Equal(t, http.StatusUnauthorized, afterRevokeResp.StatusCode)
		decodeProblem(t, afterRevokeResp)
	})

	t.Run("returns identical 401 error for unknown email and wrong password", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		createDesignerWithWorkspace(t, env, "rina@studio.test", "correct-horse-battery", "rina-studio")

		unknownResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/session", map[string]any{
			"email":    "nobody@studio.test",
			"password": "wrong-password",
		})
		defer func() { _ = unknownResp.Body.Close() }()
		require.Equal(t, http.StatusUnauthorized, unknownResp.StatusCode)
		unknownProblem := decodeProblem(t, unknownResp)

		wrongPwResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/session", map[string]any{
			"email":    "rina@studio.test",
			"password": "wrong-password",
		})
		defer func() { _ = wrongPwResp.Body.Close() }()
		require.Equal(t, http.StatusUnauthorized, wrongPwResp.StatusCode)
		wrongPwProblem := decodeProblem(t, wrongPwResp)

		assert.Equal(t, unknownProblem, wrongPwProblem)
	})

	t.Run("rejects unauthenticated, guest-only, and expired sessions on designer endpoints", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))

		// No cookie.
		noCookieResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/session", nil)
		defer func() { _ = noCookieResp.Body.Close() }()
		require.Equal(t, http.StatusUnauthorized, noCookieResp.StatusCode)
		decodeProblem(t, noCookieResp)

		// Valid guest_session in DB must never grant Designer access.
		guestToken := "valid-guest-session-token"
		_, err := env.Pool.Exec(t.Context(), `
			INSERT INTO guest_sessions (id, commission_id, token_hash, expires_at)
			VALUES ($1, $2, $3, $4)
		`, uuid.New(), seed.DemoClearCommissionID, auth.HashToken(guestToken), time.Now().Add(time.Hour))
		require.NoError(t, err)

		guestOnlyResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/session", nil, &http.Cookie{
			Name:  "guest_session",
			Value: guestToken,
		})
		defer func() { _ = guestOnlyResp.Body.Close() }()
		require.Equal(t, http.StatusUnauthorized, guestOnlyResp.StatusCode)
		decodeProblem(t, guestOnlyResp)

		// Expired designer_session must be rejected.
		expiredToken := "expired-designer-token"
		_, err = env.Pool.Exec(t.Context(), `
			INSERT INTO designer_sessions (id, designer_id, token_hash, expires_at)
			VALUES ($1, $2, $3, $4)
		`, uuid.New(), seed.DemoDesignerID, auth.HashToken(expiredToken), time.Now().Add(-time.Minute))
		require.NoError(t, err)

		expiredResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/session", nil, &http.Cookie{
			Name:  "designer_session",
			Value: expiredToken,
		})
		defer func() { _ = expiredResp.Body.Close() }()
		require.Equal(t, http.StatusUnauthorized, expiredResp.StatusCode)
		decodeProblem(t, expiredResp)
	})

	t.Run("rejects malformed sign-in payloads with 400", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)

		cases := []struct {
			name string
			body string
		}{
			{name: "invalid JSON", body: `{`},
			{name: "top-level null", body: `null`},
			{name: "unknown field", body: `{"email":"a@b.com","password":"pw","extra":true}`},
			{name: "missing password", body: `{"email":"a@b.com"}`},
			{name: "empty password", body: `{"email":"a@b.com","password":""}`},
			{name: "invalid email", body: `{"email":"not-an-email","password":"pw"}`},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				resp := doRawJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/session", tc.body)
				defer func() { _ = resp.Body.Close() }()
				require.Equal(t, http.StatusBadRequest, resp.StatusCode)
				decodeProblem(t, resp)
			})
		}
	})

	t.Run("rate-limits repeated sign-in attempts with 429 and Retry-After header", func(t *testing.T) {
		t.Parallel()
		iso := testutil.NewMigratedDB(t)
		router := httpapi.NewRouter(httpapi.Dependencies{
			DB:              iso.Pool,
			Logger:          slog.New(slog.NewTextHandler(io.Discard, nil)),
			SignInRateLimit: 2,
		})
		srv := httptest.NewServer(router)
		t.Cleanup(srv.Close)

		for range 2 {
			resp := doRawJSONRequest(t, srv.Client(), http.MethodPost, srv.URL+"/api/v1/designer/session", `{}`)
			require.Equal(t, http.StatusBadRequest, resp.StatusCode)
			_ = resp.Body.Close()
		}

		limited := doRawJSONRequest(t, srv.Client(), http.MethodPost, srv.URL+"/api/v1/designer/session", `{}`)
		defer func() { _ = limited.Body.Close() }()
		require.Equal(t, http.StatusTooManyRequests, limited.StatusCode)
		retryAfter, err := strconv.Atoi(limited.Header.Get("Retry-After"))
		require.NoError(t, err)
		assert.GreaterOrEqual(t, retryAfter, 1)
		p := decodeProblem(t, limited)
		assert.Equal(t, "rate_limited", p.Code)
	})
}
