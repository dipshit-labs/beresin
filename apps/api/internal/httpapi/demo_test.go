package httpapi_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

func TestDemoResetIsolatedFromLiveWorkspace(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	const operator = "test-demo-operator"
	storage := &blockingDemoStorage{
		ObjectStorage: env.PrivateStorage,
		started:       make(chan struct{}),
		release:       make(chan struct{}),
	}
	server := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{
		DB: env.Pool, Email: env.Email, Storage: env.Storage, PrivateStorage: storage,
		WebBaseURL: "https://web.test.local", DemoOperatorToken: operator,
	}))
	t.Cleanup(server.Close)
	env.Server, env.Client = server, server.Client()

	launcher := projectRequest[struct {
		ClientURL, DesignerURL string
		NextResetAt            time.Time
	}](t, env, http.MethodGet, "/demo", nil, 200, nil)
	require.Contains(t, launcher.ClientURL, "demo-studio")
	require.NotEmpty(t, launcher.DesignerURL)
	require.WithinDuration(t, time.Now().Add(24*time.Hour), launcher.NextResetAt, time.Minute)
	session := doJSONRequest(t, env.Client, http.MethodPost, server.URL+"/api/v1/demo/designer-session", nil)
	require.NoError(t, session.Body.Close())
	require.Equal(t, 204, session.StatusCode)
	designer := findCookie(session.Cookies(), "designer_session")
	require.NotNil(t, designer)
	require.True(t, designer.HttpOnly && designer.Secure)
	demoGuestCookie := demoGuest(t, env, seed.DemoProject1CommissionID)
	demoProject := "/designer/projects/" + seed.DemoProject1ID.String()
	file := makeValidPNG(t)
	reserved := projectRequest[struct{ FileID uuid.UUID }](t, env, http.MethodPost, demoProject+"/uploads",
		map[string]any{"fileName": "preview.png", "contentType": "image/png", "sizeBytes": len(file)}, 201, designer)
	demoKey := env.PrivateStorage.Uploads()[0].Key
	env.PrivateStorage.PutObject(demoKey, "image/png", file)
	projectRequest[any](t, env, http.MethodPost, demoProject+"/work-versions",
		map[string][]uuid.UUID{"fileIds": {reserved.FileID}}, 201, designer)

	demoReceipt := submitTestBrief(t, env, server.URL+"/api/v1/public/designers/demo-studio/services/ilustrasi-avatar",
		map[string]any{"clientName": "Demo Guest", "clientEmail": "demo-guest@example.test", "description": "Demo Brief",
			"answers": []map[string]string{{"questionKey": "tujuan-penggunaan", "value": "Pribadi"}}})
	require.NotEmpty(t, demoReceipt.DemoVerificationURL)
	liveWorkspace, _, liveIntake := createIntakeService(t, env, "reset-live")
	claim := reserveTestAttachment(t, env, liveIntake, map[string]any{"fileName": "live.png", "contentType": "image/png", "sizeBytes": len(file)})
	liveKey := env.PrivateStorage.Uploads()[1].Key
	env.PrivateStorage.PutObject(liveKey, "image/png", file)
	body := validBrief()
	body["attachments"] = []map[string]any{{"fileId": claim.FileID, "claimToken": claim.ClaimToken}}
	live := submitTestBrief(t, env, liveIntake, body)
	require.Empty(t, live.DemoVerificationURL)
	require.Eventually(t, func() bool { return len(env.Email.Sent()) == 1 }, time.Second, 10*time.Millisecond)
	liveGuest := verifyTestGuest(t, env, live, env.Email.Sent()[0].Token)

	liveDesigner := signInDesigner(t, env, "reset-live@example.com", "test-password")
	liveDesignerCommission := "/designer" + live.CommissionURL
	type draftInput struct {
		Revision int            `json:"draftRevision"`
		Terms    map[string]any `json:"terms"`
	}
	projectRequest[any](t, env, http.MethodPut, liveDesignerCommission+"/draft", draftInput{
		Terms: map[string]any{"amount": 150000, "currency": "IDR", "scope": "Poster",
			"usageRights": "Personal", "includedRevisions": 1, "deliverables": []string{"Poster"},
			"milestoneLabels": []string{"Sketch"}, "terms": "One poster"},
	}, 201, liveDesigner)
	liveOffer := projectRequest[struct{ ID uuid.UUID }](t, env, http.MethodPost,
		liveDesignerCommission+"/proposal-versions", map[string]int{"draftRevision": 1}, 201, liveDesigner)
	liveProject := projectRequest[struct{ Project struct{ ID uuid.UUID } }](t, env, http.MethodPost,
		live.CommissionURL+"/proposal-versions/"+liveOffer.ID.String()+"/accept", nil, 200, liveGuest)
	demoSample := "public/workspaces/" + seed.DemoWorkspaceID.String() + "/sample.png"
	liveSample := "public/workspaces/" + liveWorkspace.String() + "/sample.png"
	env.Storage.PutObject(demoSample, "image/png", file)
	env.Storage.PutObject(liveSample, "image/png", file)

	for _, id := range []uuid.UUID{demoReceipt.CommissionID, live.CommissionID} {
		_, err := env.AgentPool.Exec(t.Context(), `
			INSERT INTO agent_workflow.workflow_checkpoints (run_id, commission_id, workspace_id, status)
			SELECT id, commission_id, workspace_id, 'Running' FROM agent_runs WHERE commission_id = $1
		`, id)
		require.NoError(t, err)
		_, err = env.AgentPool.Exec(t.Context(), `
			INSERT INTO agent_workflow.processed_commands (command_id, command_type, run_id)
			SELECT id, command_type, run_id FROM agent_commands WHERE commission_id = $1
		`, id)
		require.NoError(t, err)
	}

	// The public demo cookie can manage Projects but cannot trigger a reset.
	projectRequest[any](t, env, http.MethodPost, "/demo/reset", nil, 401, designer)
	reset := func() (int, error) {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, server.URL+"/api/v1/demo/reset", nil)
		if err != nil {
			return 0, err
		}
		req.Header.Set("Authorization", "Bearer "+operator)
		out, err := env.Client.Do(req)
		if err != nil {
			return 0, err
		}
		return out.StatusCode, out.Body.Close()
	}
	done := make(chan error, 1)
	go func() {
		status, err := reset()
		if err == nil && status != 204 {
			err = errors.New(http.StatusText(status))
		}
		done <- err
	}()
	t.Cleanup(func() {
		select {
		case <-storage.release:
		default:
			close(storage.release)
		}
	})
	select {
	case <-storage.started:
	case err := <-done:
		t.Fatalf("reset returned before storage cleanup: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("reset never reached storage cleanup")
	}
	status, err := reset()
	require.NoError(t, err)
	require.Equal(t, 409, status)
	projectRequest[any](t, env, http.MethodGet, live.CommissionURL, nil, 200, liveGuest)
	close(storage.release)
	require.NoError(t, <-done)

	require.False(t, env.PrivateStorage.HasObject(demoKey))
	require.False(t, env.Storage.HasObject(demoSample))
	require.True(t, env.Storage.HasObject(liveSample))
	require.Equal(t, "To Do", projectRequest[struct{ Status string }](t, env, http.MethodGet, "/designer/projects/"+liveProject.Project.ID.String(), nil, 200, liveDesigner).Status)
	require.NotEmpty(t, env.PrivateStorage.DeletedPrefixes())
	for _, prefix := range env.PrivateStorage.DeletedPrefixes() {
		require.Contains(t, prefix, seed.DemoWorkspaceID.String()+"/")
		require.NotContains(t, prefix, liveWorkspace.String())
	}
	projectRequest[any](t, env, http.MethodGet, "/commissions/"+seed.DemoProject1CommissionID.String(), nil, 401, demoGuestCookie)
	got := projectRequest[struct{ WorkVersions []any }](t, env, http.MethodGet, demoProject, nil, 200, designer)
	require.Empty(t, got.WorkVersions)
	projectRequest[any](t, env, http.MethodGet, live.CommissionURL+"/files/"+claim.FileID.String()+"/download", nil, 200, liveGuest)
	require.True(t, env.PrivateStorage.HasObject(env.PrivateStorage.Downloads()[0]))

	var remaining, commands int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		SELECT count(*), (SELECT count(*) FROM agent_workflow.processed_commands)
		FROM agent_workflow.workflow_checkpoints WHERE workspace_id = $1`, liveWorkspace).Scan(&remaining, &commands))
	require.Equal(t, 1, remaining)
	require.Equal(t, 1, commands)
	var demoCount int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT count(*) FROM commissions WHERE workspace_id = $1`, seed.DemoWorkspaceID).Scan(&demoCount))
	require.Equal(t, 4, demoCount)
}

type blockingDemoStorage struct {
	boundaries.ObjectStorage
	started, release chan struct{}
}

func (s *blockingDemoStorage) DeletePrefix(ctx context.Context, prefix string) error {
	if strings.HasPrefix(prefix, "staging/briefs/") {
		close(s.started)
		select {
		case <-s.release:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return s.ObjectStorage.DeletePrefix(ctx, prefix)
}

func TestScheduledDemoResetUsesPersistedDeadlineAndProtectsDesigner(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	resetter := seed.NewResetter(env.Pool, env.Storage, env.PrivateStorage)
	require.NoError(t, resetter.ResetIfDue(t.Context()))
	projectRequest[any](t, env, http.MethodGet, "/demo", nil, 404, nil)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{ReferenceTime: time.Now().Add(-23 * time.Hour)}))
	for _, query := range []string{
		`UPDATE designers SET email = 'replacement@example.test' WHERE id = $1`,
		`UPDATE designers SET password_hash = 'replacement' WHERE id = $1`,
		`UPDATE designers SET is_demo_locked = FALSE WHERE id = $1`,
		`DELETE FROM designers WHERE id = $1`,
	} {
		_, err := env.Pool.Exec(t.Context(), query, seed.DemoDesignerID)
		var pgErr *pgconn.PgError
		require.ErrorAs(t, err, &pgErr)
		require.Equal(t, "23514", pgErr.Code)
	}
	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)
	path := "/designer/projects/" + seed.DemoProject2ID.String()
	projectRequest[any](t, env, http.MethodPatch, path, map[string]string{"status": "In Progress"}, 200, designer)
	require.NoError(t, resetter.ResetIfDue(t.Context()))
	require.Empty(t, env.PrivateStorage.DeletedPrefixes())

	_, err := env.Pool.Exec(t.Context(), `UPDATE workspaces SET demo_last_reset_at = clock_timestamp() - interval '24 hours' WHERE id = $1`, seed.DemoWorkspaceID)
	require.NoError(t, err)
	require.NoError(t, resetter.ResetIfDue(t.Context()))
	require.NotEmpty(t, env.PrivateStorage.DeletedPrefixes())
	require.Equal(t, "To Do", projectRequest[struct{ Status string }](t, env, http.MethodGet, path, nil, 200, designer).Status)
	count := len(env.PrivateStorage.DeletedPrefixes())
	require.NoError(t, resetter.ResetIfDue(t.Context()))
	require.Len(t, env.PrivateStorage.DeletedPrefixes(), count)
}
