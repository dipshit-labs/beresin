package httpapi_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

type problemResponse struct {
	Type   string `json:"type"`
	Title  string `json:"title"`
	Status int    `json:"status"`
	Code   string `json:"code"`
	Detail string `json:"detail"`
	Errors []struct {
		Pointer string `json:"pointer"`
		Message string `json:"message"`
	} `json:"errors"`
}

func doJSONRequest(t *testing.T, client *http.Client, method, url string, body any, cookies ...*http.Cookie) *http.Response {
	t.Helper()

	var reader *bytes.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		require.NoError(t, err)
		reader = bytes.NewReader(raw)
	} else {
		reader = bytes.NewReader(nil)
	}

	req, err := http.NewRequestWithContext(t.Context(), method, url, reader)
	require.NoError(t, err)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for _, c := range cookies {
		if c != nil {
			req.AddCookie(c)
		}
	}

	resp, err := client.Do(req)
	require.NoError(t, err)
	return resp
}

func doRawJSONRequest(t *testing.T, client *http.Client, method, url, rawBody string, cookies ...*http.Cookie) *http.Response {
	t.Helper()

	req, err := http.NewRequestWithContext(t.Context(), method, url, strings.NewReader(rawBody))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	for _, c := range cookies {
		if c != nil {
			req.AddCookie(c)
		}
	}

	resp, err := client.Do(req)
	require.NoError(t, err)
	return resp
}

func findCookie(cookies []*http.Cookie, name string) *http.Cookie {
	for _, c := range cookies {
		if c.Name == name {
			return c
		}
	}
	return nil
}

func decodeProblem(t *testing.T, resp *http.Response) problemResponse {
	t.Helper()
	assert.Contains(t, resp.Header.Get("Content-Type"), "application/problem+json")
	var p problemResponse
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&p))
	assert.Equal(t, resp.StatusCode, p.Status)
	assert.NotEmpty(t, p.Type)
	assert.NotEmpty(t, p.Title)
	assert.NotEmpty(t, p.Code)
	return p
}

func createDesignerWithWorkspace(t *testing.T, env *testutil.TestEnv, email, password, slug string) (uuid.UUID, uuid.UUID) {
	t.Helper()
	ctx := t.Context()

	designerID := uuid.New()
	workspaceID := uuid.New()
	hash, err := auth.HashPassword(password)
	require.NoError(t, err)
	require.True(t, strings.HasPrefix(hash, "$argon2id$"))

	_, err = env.Pool.Exec(ctx, `
		INSERT INTO designers (id, email, password_hash)
		VALUES ($1, $2, $3)
	`, designerID, email, hash)
	require.NoError(t, err)

	_, err = env.Pool.Exec(ctx, `
		INSERT INTO workspaces (
			id, designer_id, designer_slug, is_demo, currency, intake_open, time_zone,
			working_hours, calendar_exceptions, capacity_soft_limit,
			default_policy_included_revisions, default_policy_extra_revision_price, default_policy_terms
		)
		VALUES (
			$1, $2, $3, FALSE, 'IDR', TRUE, 'Asia/Jakarta',
			'[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]'::jsonb,
			'[]'::jsonb, 2, 2, 50000, 'Standard terms'
		)
	`, workspaceID, designerID, slug)
	require.NoError(t, err)

	return designerID, workspaceID
}

func signInDesigner(t *testing.T, env *testutil.TestEnv, email, password string) *http.Cookie {
	t.Helper()
	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/session", map[string]any{
		"email":    email,
		"password": password,
	})
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	cookie := findCookie(resp.Cookies(), "designer_session")
	require.NotNil(t, cookie)
	return cookie
}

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
}
