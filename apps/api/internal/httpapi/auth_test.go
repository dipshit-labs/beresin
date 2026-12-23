package httpapi_test

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strconv"
	"strings"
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

	t.Run("protects sign-in and mutating endpoints against cross-site session replacement and non-JSON media types", func(t *testing.T) {
		t.Parallel()
		iso := testutil.NewMigratedDB(t)
		require.NoError(t, seed.SeedDemo(t.Context(), iso.Pool, seed.Options{}))

		router := httpapi.NewRouter(httpapi.Dependencies{
			DB:             iso.Pool,
			Logger:         slog.New(slog.NewTextHandler(io.Discard, nil)),
			AllowedOrigins: []string{"https://app.beresin.local"},
		})
		srv := httptest.NewServer(router)
		t.Cleanup(srv.Close)

		credsJSON := `{"email":"` + seed.DemoDesignerEmail + `","password":"` + seed.DemoDesignerPassword + `"}`

		// 1. Cross-site text/plain HTML form submission producing valid JSON must be rejected without setting a cookie.
		formReq, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srv.URL+"/api/v1/designer/session", strings.NewReader(credsJSON))
		require.NoError(t, err)
		formReq.Header.Set("Content-Type", "text/plain; charset=utf-8")
		formReq.Header.Set("Origin", "https://evil.example")
		formReq.Header.Set("Sec-Fetch-Site", "cross-site")
		formResp, err := srv.Client().Do(formReq)
		require.NoError(t, err)
		defer func() { _ = formResp.Body.Close() }()
		require.Equal(t, http.StatusForbidden, formResp.StatusCode)
		assert.Nil(t, findCookie(formResp.Cookies(), "designer_session"))
		p := decodeProblem(t, formResp)
		assert.Equal(t, "cross_origin_forbidden", p.Code)

		// 2. Non-JSON Content-Type (text/plain) even without Origin/Sec-Fetch-Site must be rejected with 400.
		plainReq, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srv.URL+"/api/v1/designer/session", strings.NewReader(credsJSON))
		require.NoError(t, err)
		plainReq.Header.Set("Content-Type", "text/plain")
		plainResp, err := srv.Client().Do(plainReq)
		require.NoError(t, err)
		defer func() { _ = plainResp.Body.Close() }()
		require.Equal(t, http.StatusBadRequest, plainResp.StatusCode)
		assert.Nil(t, findCookie(plainResp.Cookies(), "designer_session"))
		decodeProblem(t, plainResp)

		// 3. Cross-site application/json request from an untrusted Origin must be rejected with 403.
		untrustedReq, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srv.URL+"/api/v1/designer/session", strings.NewReader(credsJSON))
		require.NoError(t, err)
		untrustedReq.Header.Set("Content-Type", "application/json")
		untrustedReq.Header.Set("Origin", "https://evil.example")
		untrustedResp, err := srv.Client().Do(untrustedReq)
		require.NoError(t, err)
		defer func() { _ = untrustedResp.Body.Close() }()
		require.Equal(t, http.StatusForbidden, untrustedResp.StatusCode)
		assert.Nil(t, findCookie(untrustedResp.Cookies(), "designer_session"))
		decodeProblem(t, untrustedResp)

		// 4. Same-origin application/json sign-in succeeds.
		sameOriginReq, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srv.URL+"/api/v1/designer/session", strings.NewReader(credsJSON))
		require.NoError(t, err)
		sameOriginReq.Header.Set("Content-Type", "application/json; charset=utf-8")
		sameOriginReq.Header.Set("Sec-Fetch-Site", "same-origin")
		sameOriginResp, err := srv.Client().Do(sameOriginReq)
		require.NoError(t, err)
		defer func() { _ = sameOriginResp.Body.Close() }()
		require.Equal(t, http.StatusOK, sameOriginResp.StatusCode)
		sessionCookie := findCookie(sameOriginResp.Cookies(), "designer_session")
		require.NotNil(t, sessionCookie)

		// 5. Configured allowed web origin receives CORS preflight and succeeds on cross-origin sign-in.
		preflightReq, err := http.NewRequestWithContext(t.Context(), http.MethodOptions, srv.URL+"/api/v1/designer/session", nil)
		require.NoError(t, err)
		preflightReq.Header.Set("Origin", "https://app.beresin.local")
		preflightReq.Header.Set("Access-Control-Request-Method", http.MethodPost)
		preflightReq.Header.Set("Access-Control-Request-Headers", "content-type")
		preflightResp, err := srv.Client().Do(preflightReq)
		require.NoError(t, err)
		defer func() { _ = preflightResp.Body.Close() }()
		require.Equal(t, http.StatusNoContent, preflightResp.StatusCode)
		assert.Equal(t, "https://app.beresin.local", preflightResp.Header.Get("Access-Control-Allow-Origin"))
		assert.Equal(t, "true", preflightResp.Header.Get("Access-Control-Allow-Credentials"))
		assert.Contains(t, preflightResp.Header.Get("Access-Control-Allow-Headers"), "Content-Type")

		// Untrusted origin preflight receives no Access-Control-Allow-Origin header.
		badPreflightReq, err := http.NewRequestWithContext(t.Context(), http.MethodOptions, srv.URL+"/api/v1/designer/session", nil)
		require.NoError(t, err)
		badPreflightReq.Header.Set("Origin", "https://evil.example")
		badPreflightReq.Header.Set("Access-Control-Request-Method", http.MethodPost)
		badPreflightResp, err := srv.Client().Do(badPreflightReq)
		require.NoError(t, err)
		defer func() { _ = badPreflightResp.Body.Close() }()
		assert.Empty(t, badPreflightResp.Header.Get("Access-Control-Allow-Origin"))

		allowedReq, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srv.URL+"/api/v1/designer/session", strings.NewReader(credsJSON))
		require.NoError(t, err)
		allowedReq.Header.Set("Content-Type", "application/json")
		allowedReq.Header.Set("Origin", "https://app.beresin.local")
		allowedReq.Header.Set("Sec-Fetch-Site", "cross-site")
		allowedResp, err := srv.Client().Do(allowedReq)
		require.NoError(t, err)
		defer func() { _ = allowedResp.Body.Close() }()
		require.Equal(t, http.StatusOK, allowedResp.StatusCode)
		assert.Equal(t, "https://app.beresin.local", allowedResp.Header.Get("Access-Control-Allow-Origin"))
		assert.Equal(t, "true", allowedResp.Header.Get("Access-Control-Allow-Credentials"))
		assert.NotNil(t, findCookie(allowedResp.Cookies(), "designer_session"))

		// 6. Cross-site authenticated sign-out from an untrusted Origin is also blocked with 403.
		crossSignOutReq, err := http.NewRequestWithContext(t.Context(), http.MethodDelete, srv.URL+"/api/v1/designer/session", nil)
		require.NoError(t, err)
		crossSignOutReq.AddCookie(sessionCookie)
		crossSignOutReq.Header.Set("Origin", "https://evil.example")
		crossSignOutReq.Header.Set("Sec-Fetch-Site", "cross-site")
		crossSignOutResp, err := srv.Client().Do(crossSignOutReq)
		require.NoError(t, err)
		defer func() { _ = crossSignOutResp.Body.Close() }()
		require.Equal(t, http.StatusForbidden, crossSignOutResp.StatusCode)
		decodeProblem(t, crossSignOutResp)
	})

	t.Run("extracts sign-in rate-limit IP from X-Forwarded-For only when peer is a trusted proxy", func(t *testing.T) {
		t.Parallel()
		iso := testutil.NewMigratedDB(t)

		sendWithXFF := func(client *http.Client, url, xff string) *http.Response {
			req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, url, strings.NewReader(`{}`))
			require.NoError(t, err)
			req.Header.Set("Content-Type", "application/json")
			if xff != "" {
				req.Header.Set("X-Forwarded-For", xff)
			}
			resp, err := client.Do(req)
			require.NoError(t, err)
			return resp
		}

		// Without TrustedProxies, spoofed X-Forwarded-For headers must be ignored.
		untrustedSrv := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{
			DB:              iso.Pool,
			Logger:          slog.New(slog.NewTextHandler(io.Discard, nil)),
			SignInRateLimit: 2,
		}))
		t.Cleanup(untrustedSrv.Close)

		for _, xff := range []string{"198.51.100.1", "198.51.100.2"} {
			resp := sendWithXFF(untrustedSrv.Client(), untrustedSrv.URL+"/api/v1/designer/session", xff)
			require.Equal(t, http.StatusBadRequest, resp.StatusCode)
			_ = resp.Body.Close()
		}
		spoofed := sendWithXFF(untrustedSrv.Client(), untrustedSrv.URL+"/api/v1/designer/session", "198.51.100.3")
		defer func() { _ = spoofed.Body.Close() }()
		require.Equal(t, http.StatusTooManyRequests, spoofed.StatusCode)

		// With TrustedProxies including loopback, rightmost untrusted IP in X-Forwarded-For buckets clients independently.
		trustedSrv := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{
			DB:              iso.Pool,
			Logger:          slog.New(slog.NewTextHandler(io.Discard, nil)),
			SignInRateLimit: 2,
			TrustedProxies: []netip.Prefix{
				netip.MustParsePrefix("127.0.0.1/32"),
				netip.MustParsePrefix("::1/128"),
			},
		}))
		t.Cleanup(trustedSrv.Close)

		for range 2 {
			resp := sendWithXFF(trustedSrv.Client(), trustedSrv.URL+"/api/v1/designer/session", "198.51.100.10")
			require.Equal(t, http.StatusBadRequest, resp.StatusCode)
			_ = resp.Body.Close()
		}
		// Client A is now limited, even if it prepends a fake leftmost IP or passes through another trusted proxy.
		for _, xff := range []string{"198.51.100.10", "203.0.113.99, 198.51.100.10", "198.51.100.10, 127.0.0.1"} {
			resp := sendWithXFF(trustedSrv.Client(), trustedSrv.URL+"/api/v1/designer/session", xff)
			require.Equal(t, http.StatusTooManyRequests, resp.StatusCode, "XFF=%q should remain rate-limited", xff)
			_ = resp.Body.Close()
		}
		// Client B behind the same trusted proxy gets its own independent budget.
		clientB := sendWithXFF(trustedSrv.Client(), trustedSrv.URL+"/api/v1/designer/session", "198.51.100.20")
		defer func() { _ = clientB.Body.Close() }()
		require.Equal(t, http.StatusBadRequest, clientB.StatusCode)
	})
}
