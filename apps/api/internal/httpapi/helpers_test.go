package httpapi_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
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
