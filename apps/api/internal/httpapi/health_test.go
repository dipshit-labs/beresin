package httpapi_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

func TestHealthzEndpointAndHarness(t *testing.T) {
	t.Parallel()

	t.Run("returns 200 when database is reachable", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)

		resp, err := env.Client.Get(env.Server.URL + "/healthz")
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()

		require.Equal(t, http.StatusOK, resp.StatusCode)
		require.Contains(t, resp.Header.Get("Content-Type"), "application/json")

		var body struct {
			Status   string `json:"status"`
			Database string `json:"database"`
		}
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
		require.Equal(t, "ok", body.Status)
		require.Equal(t, "ok", body.Database)
	})

	t.Run("returns 503 when database pool is unavailable", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)

		// Close pool to simulate lost PostgreSQL connectivity.
		env.Pool.Close()

		resp, err := env.Client.Get(env.Server.URL + "/healthz")
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()

		require.Equal(t, http.StatusServiceUnavailable, resp.StatusCode)
		require.Contains(t, resp.Header.Get("Content-Type"), "application/json")

		var body struct {
			Status   string `json:"status"`
			Database string `json:"database"`
		}
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&body))
		require.Equal(t, "unavailable", body.Status)
		require.Equal(t, "unavailable", body.Database)
	})

	t.Run("harness wires real migrated DB, demo seed, and stubbed email/storage boundaries", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)

		ctx := t.Context()
		require.NoError(t, seed.SeedDemo(ctx, env.Pool, seed.Options{}))

		// Worker pool sees seeded demo Workspace read-only.
		var serviceCount int
		require.NoError(t, env.AgentPool.QueryRow(ctx, `SELECT count(*) FROM services WHERE workspace_id = $1`, seed.DemoWorkspaceID).Scan(&serviceCount))
		require.Equal(t, 3, serviceCount)

		// Stub email boundary records outgoing magic links.
		require.NoError(t, env.Email.SendMagicLink(ctx, boundaries.MagicLinkEmail{
			To:           "client@example.com",
			CommissionID: seed.DemoClearCommissionID,
			Token:        "opaque-token-123",
			ExpiresAt:    time.Now().Add(15 * time.Minute),
		}))
		sent := env.Email.Sent()
		require.Len(t, sent, 1)
		require.Equal(t, "client@example.com", sent[0].To)
		require.Equal(t, seed.DemoClearCommissionID, sent[0].CommissionID)
		require.Equal(t, "opaque-token-123", sent[0].Token)

		// Stub object storage boundary enforces 10,000,000 byte OpenAPI limit and records operations.
		_, err := env.Storage.PresignUpload(ctx, boundaries.UploadPresignRequest{
			Key:         "demo/briefs/too-big.png",
			ContentType: "image/png",
			SizeBytes:   10_000_001,
			TTL:         5 * time.Minute,
		})
		require.Error(t, err)

		upload, err := env.Storage.PresignUpload(ctx, boundaries.UploadPresignRequest{
			Key:         "demo/briefs/ref.png",
			ContentType: "image/png",
			SizeBytes:   10_000_000,
			TTL:         5 * time.Minute,
		})
		require.NoError(t, err)
		require.Contains(t, upload.URL, "demo/briefs/ref.png")
		require.Len(t, env.Storage.Uploads(), 1)

		download, err := env.Storage.PresignDownload(ctx, "demo/briefs/ref.png", 5*time.Minute)
		require.NoError(t, err)
		require.Contains(t, download.URL, "demo/briefs/ref.png")
		require.Equal(t, []string{"demo/briefs/ref.png"}, env.Storage.Downloads())

		require.NoError(t, env.Storage.DeletePrefix(ctx, "demo/"))
		require.Equal(t, []string{"demo/"}, env.Storage.DeletedPrefixes())
	})
}
