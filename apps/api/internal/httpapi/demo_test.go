package httpapi_test

import (
	"context"
	"encoding/json"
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

func TestDemoLauncherWithoutScheduledReset(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	router := httpapi.NewRouter(httpapi.Dependencies{DB: env.Pool, DisableDemoAutoReset: true})
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/v1/demo", nil))

	require.Equal(t, http.StatusOK, recorder.Code)
	var payload map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &payload))
	require.Equal(t, "null", string(payload["nextResetAt"]))
}

func TestDemoVerificationByEmail(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	server := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{
		DB: env.Pool, Email: env.Email, WebBaseURL: "http://localhost:3000", DemoVerificationByEmail: true,
	}))
	t.Cleanup(server.Close)
	env.Server, env.Client = server, server.Client()

	receipt := submitTestBrief(t, env, server.URL+"/api/v1/public/designers/demo-studio/services/ilustrasi-avatar",
		map[string]any{"clientName": "Demo Guest", "clientEmail": "demo-guest@example.test", "description": "Demo Brief",
			"answers": []map[string]string{{"questionKey": "tujuan-penggunaan", "value": "Pribadi"}}})
	require.Empty(t, receipt.DemoVerificationURL)
	require.Eventually(t, func() bool { return len(env.Email.Sent()) == 1 }, time.Second, 10*time.Millisecond)
	sent := env.Email.Sent()[0]
	require.Equal(t, "demo-guest@example.test", sent.To)
	require.Equal(t, "http://localhost:3000"+receipt.CommissionURL+"#token="+sent.Token, sent.VerifyURL)
	verifyTestGuest(t, env, receipt, sent.Token)

	_, err := env.Pool.Exec(t.Context(), `UPDATE guest_verification_tokens SET created_at = clock_timestamp() - interval '2 minutes' WHERE commission_id = $1`, receipt.CommissionID)
	require.NoError(t, err)
	resend := doJSONRequest(t, env.Client, http.MethodPost, server.URL+"/api/v1"+receipt.CommissionURL+"/verification-resend", nil)
	t.Cleanup(func() { _ = resend.Body.Close() })
	require.Equal(t, http.StatusAccepted, resend.StatusCode)
	var resendBody map[string]json.RawMessage
	require.NoError(t, json.NewDecoder(resend.Body).Decode(&resendBody))
	require.NotContains(t, resendBody, "demoVerificationUrl")
	require.Eventually(t, func() bool { return len(env.Email.Sent()) == 2 }, time.Second, 10*time.Millisecond)
	verifyTestGuest(t, env, receipt, env.Email.Sent()[1].Token)
}

func TestDemoEmailCapacityIsIsolatedFromLiveVerification(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	const demoEmail = "demo-guest@example.test"
	started, release := make(chan struct{}, 16), make(chan struct{})
	sender := blockingDemoEmail{EmailSender: env.Email, recipient: demoEmail, started: started, release: release}
	server := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{
		DB: env.Pool, Email: sender, WebBaseURL: "http://localhost:3000", DemoVerificationByEmail: true,
	}))
	t.Cleanup(server.Close)
	t.Cleanup(func() { close(release) })
	env.Server, env.Client = server, server.Client()
	_, _, liveIntake := createIntakeService(t, env, "email-capacity")
	demoIntake := server.URL + "/api/v1/public/designers/demo-studio/services/ilustrasi-avatar/briefs"
	demoBrief, err := json.Marshal(map[string]any{
		"clientName": "Demo Guest", "clientEmail": demoEmail, "description": "Demo Brief",
		"answers": []map[string]string{{"questionKey": "tujuan-penggunaan", "value": "Pribadi"}},
	})
	require.NoError(t, err)
	// Use two simulated clients so this exercises delivery capacity rather than the per-IP limit.
	submitDemo := func(ip string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, demoIntake, strings.NewReader(string(demoBrief)))
		req.Header.Set("Content-Type", "application/json")
		req.RemoteAddr = ip
		out := httptest.NewRecorder()
		server.Config.Handler.ServeHTTP(out, req)
		return out
	}
	firstDemo := submitDemo("192.0.2.1:1111")
	require.Equal(t, http.StatusCreated, firstDemo.Code)
	var demo briefReceipt
	require.NoError(t, json.NewDecoder(firstDemo.Body).Decode(&demo))
	for range 7 {
		require.Equal(t, http.StatusCreated, submitDemo("192.0.2.1:1111").Code)
	}
	for range 8 {
		require.Equal(t, http.StatusCreated, submitDemo("192.0.2.2:2222").Code)
	}
	require.Eventually(t, func() bool { return len(started) == cap(started) }, time.Second, 10*time.Millisecond)
	require.Equal(t, http.StatusTooManyRequests, submitDemo("192.0.2.1:1111").Code)

	live := submitTestBrief(t, env, liveIntake, validBrief())
	require.Eventually(t, func() bool { return len(env.Email.Sent()) == 1 }, time.Second, 10*time.Millisecond)
	_, err = env.Pool.Exec(t.Context(), `UPDATE guest_verification_tokens SET created_at = clock_timestamp() - interval '2 minutes'`)
	require.NoError(t, err)

	for _, path := range []string{demo.CommissionURL, "/commissions/" + uuid.NewString(), live.CommissionURL} {
		resp := doJSONRequest(t, env.Client, http.MethodPost, server.URL+"/api/v1"+path+"/verification-resend", nil)
		require.Equal(t, http.StatusAccepted, resp.StatusCode)
		var response map[string]json.RawMessage
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&response))
		require.NoError(t, resp.Body.Close())
		require.Empty(t, response)
	}
	var demoTokens int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT count(*) FROM guest_verification_tokens WHERE commission_id = $1`, demo.CommissionID).Scan(&demoTokens))
	require.Equal(t, 1, demoTokens)
	require.Eventually(t, func() bool { return len(env.Email.Sent()) == 2 }, time.Second, 10*time.Millisecond)
	verifyTestGuest(t, env, live, env.Email.Sent()[1].Token)
}

type blockingDemoEmail struct {
	boundaries.EmailSender
	recipient string
	started   chan<- struct{}
	release   <-chan struct{}
}

func (s blockingDemoEmail) SendMagicLink(ctx context.Context, msg boundaries.MagicLinkEmail) error {
	if msg.To != s.recipient {
		return s.EmailSender.SendMagicLink(ctx, msg)
	}
	select {
	case s.started <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	select {
	case <-s.release:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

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
	require.Equal(t, "/login?demo=1", launcher.DesignerURL)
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
	var generation uuid.UUID
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT demo_storage_generation FROM workspaces WHERE id = $1`, seed.DemoWorkspaceID).Scan(&generation))
	demoSample := boundaries.DemoStoragePrefix("public", seed.DemoWorkspaceID, generation) + "sample.png"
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
	if strings.HasPrefix(prefix, "staging/") {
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

func TestDemoStorageCleanupRetriesWithoutDeletingNewUploads(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)
	projectPath := "/designer/projects/" + seed.DemoProject1ID.String()
	file := makeValidPNG(t)
	upload := func() string {
		projectRequest[any](t, env, http.MethodPost, projectPath+"/uploads",
			map[string]any{"fileName": "preview.png", "contentType": "image/png", "sizeBytes": len(file)}, 201, designer)
		uploads := env.PrivateStorage.Uploads()
		key := uploads[len(uploads)-1].Key
		env.PrivateStorage.PutObject(key, "image/png", file)
		return key
	}
	oldKey := upload()
	var oldGeneration uuid.UUID
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT demo_storage_generation FROM workspaces WHERE id = $1`,
		seed.DemoWorkspaceID).Scan(&oldGeneration))
	oldSample := boundaries.DemoStoragePrefix("public", seed.DemoWorkspaceID, oldGeneration) + "sample.png"
	env.Storage.PutObject(oldSample, "image/png", file)

	failing := &failingDemoStorage{ObjectStorage: env.PrivateStorage}
	resetter := seed.NewResetter(env.Pool, env.Storage, failing)
	err := resetter.Reset(t.Context())
	require.ErrorIs(t, err, seed.ErrCleanupPending)
	require.ErrorIs(t, err, seed.ErrResetStorage)
	require.False(t, env.Storage.HasObject(oldSample), "the public bucket was already processed")
	require.True(t, env.PrivateStorage.HasObject(oldKey))

	newKey := upload()
	failing.recovered = true
	require.NoError(t, resetter.ResetIfDue(t.Context()))
	require.False(t, env.PrivateStorage.HasObject(oldKey))
	require.True(t, env.PrivateStorage.HasObject(newKey))

	// Simulate a presigned PUT issued before reset and finished after the first sweep.
	env.PrivateStorage.PutObject(oldKey, "image/png", file)
	_, err = env.Pool.Exec(t.Context(), `UPDATE demo_storage_cleanup SET available_at = clock_timestamp() WHERE workspace_id = $1`,
		seed.DemoWorkspaceID)
	require.NoError(t, err)
	require.NoError(t, resetter.ResetIfDue(t.Context()))
	require.False(t, env.PrivateStorage.HasObject(oldKey))
	require.True(t, env.PrivateStorage.HasObject(newKey))
	var pending int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT count(*) FROM demo_storage_cleanup WHERE workspace_id = $1`,
		seed.DemoWorkspaceID).Scan(&pending))
	require.Zero(t, pending)
}

func TestOperatorResetDistinguishesPendingCleanupAndSupportsCleanupOnly(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))

	const operator = "test-demo-operator"
	failing := &failingDemoStorage{ObjectStorage: env.PrivateStorage}
	server := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{
		DB: env.Pool, Email: env.Email, Storage: env.Storage, PrivateStorage: failing,
		WebBaseURL: "https://web.test.local", DemoOperatorToken: operator,
	}))
	t.Cleanup(server.Close)
	env.Server, env.Client = server, server.Client()

	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)
	oldGuest := demoGuest(t, env, seed.DemoProject1CommissionID)
	projectPath := "/designer/projects/" + seed.DemoProject1ID.String()
	file := makeValidPNG(t)
	upload := func() string {
		projectRequest[any](t, env, http.MethodPost, projectPath+"/uploads",
			map[string]any{"fileName": "preview.png", "contentType": "image/png", "sizeBytes": len(file)}, 201, designer)
		uploads := env.PrivateStorage.Uploads()
		key := uploads[len(uploads)-1].Key
		env.PrivateStorage.PutObject(key, "image/png", file)
		return key
	}
	oldKey := upload()

	callReset := func(query string) *http.Response {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, server.URL+"/api/v1/demo/reset"+query, nil)
		require.NoError(t, err)
		req.Header.Set("Authorization", "Bearer "+operator)
		resp, err := env.Client.Do(req)
		require.NoError(t, err)
		return resp
	}

	// Post-commit storage sweep failure must return 202 Accepted rather than an error.
	resp := callReset("")
	var accepted struct {
		ResetCommitted        bool `json:"resetCommitted"`
		StorageCleanupPending bool `json:"storageCleanupPending"`
	}
	require.Equal(t, http.StatusAccepted, resp.StatusCode)
	require.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&accepted))
	require.NoError(t, resp.Body.Close())
	require.True(t, accepted.ResetCommitted)
	require.True(t, accepted.StorageCleanupPending)

	// Old guest session is gone because the reset committed, while old private object awaits cleanup.
	projectRequest[any](t, env, http.MethodGet, "/commissions/"+seed.DemoProject1CommissionID.String(), nil, http.StatusUnauthorized, oldGuest)
	require.True(t, env.PrivateStorage.HasObject(oldKey))

	// Participant starts new work in the freshly reset demo.
	project2Path := "/designer/projects/" + seed.DemoProject2ID.String()
	projectRequest[any](t, env, http.MethodPatch, project2Path, map[string]string{"status": "In Progress"}, http.StatusOK, designer)
	newKey := upload()

	// Invalid cleanupOnly parameter returns 400.
	badResp := callReset("?cleanupOnly=maybe")
	require.Equal(t, http.StatusBadRequest, badResp.StatusCode)
	require.NoError(t, badResp.Body.Close())

	// cleanupOnly=true reports 503 while storage is still unavailable without wiping new work.
	stillFailing := callReset("?cleanupOnly=true")
	require.Equal(t, http.StatusServiceUnavailable, stillFailing.StatusCode)
	require.NoError(t, stillFailing.Body.Close())
	require.Equal(t, "In Progress", projectRequest[struct{ Status string }](t, env, http.MethodGet, project2Path, nil, http.StatusOK, designer).Status)
	require.True(t, env.PrivateStorage.HasObject(newKey))

	// Once storage recovers, cleanupOnly=true sweeps retired prefixes without reseeding.
	failing.recovered = true
	recovered := callReset("?cleanupOnly=true")
	require.Equal(t, http.StatusNoContent, recovered.StatusCode)
	require.NoError(t, recovered.Body.Close())
	require.False(t, env.PrivateStorage.HasObject(oldKey))
	require.True(t, env.PrivateStorage.HasObject(newKey))
	require.Equal(t, "In Progress", projectRequest[struct{ Status string }](t, env, http.MethodGet, project2Path, nil, http.StatusOK, designer).Status)
}

func TestDemoStorageGenerationTriggerBlocksLegacyUploads(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))

	var generation uuid.UUID
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT demo_storage_generation FROM workspaces WHERE id = $1`,
		seed.DemoWorkspaceID).Scan(&generation))
	require.NotEqual(t, uuid.Nil, generation)

	// Legacy and wrong-generation demo upload inserts must be rejected by PostgreSQL.
	for _, badKey := range []string{
		"staging/workspaces/" + seed.DemoWorkspaceID.String() + "/services/" + seed.DemoServiceAvatarID.String() + "/samples/a.png",
		"public/workspaces/" + seed.DemoWorkspaceID.String() + "/services/" + seed.DemoServiceAvatarID.String() + "/samples/a.png",
		"staging/briefs/" + seed.DemoWorkspaceID.String() + "/a",
		"private/commissions/" + seed.DemoWorkspaceID.String() + "/a",
		boundaries.DemoStoragePrefix("staging", seed.DemoWorkspaceID, uuid.New()) + "workspaces/a.png",
	} {
		_, err := env.Pool.Exec(t.Context(), `
			INSERT INTO file_uploads (id, workspace_id, scope, service_id, file_name, content_type, size_bytes, storage_key)
			VALUES ($1, $2, 'service_sample', $3, 'legacy.png', 'image/png', 100, $4)
		`, uuid.New(), seed.DemoWorkspaceID, seed.DemoServiceAvatarID, badKey)
		var pgErr *pgconn.PgError
		require.ErrorAs(t, err, &pgErr, "key %q must be rejected", badKey)
		require.Equal(t, "23514", pgErr.Code)
	}

	// Active-generation staging insert succeeds, but promoting to a legacy public prefix fails.
	fileID := uuid.New()
	validStaging := boundaries.DemoStoragePrefix("staging", seed.DemoWorkspaceID, generation) + "workspaces/a.png"
	_, err := env.Pool.Exec(t.Context(), `
		INSERT INTO file_uploads (id, workspace_id, scope, service_id, file_name, content_type, size_bytes, storage_key)
		VALUES ($1, $2, 'service_sample', $3, 'sample.png', 'image/png', 100, $4)
	`, fileID, seed.DemoWorkspaceID, seed.DemoServiceAvatarID, validStaging)
	require.NoError(t, err)

	legacyPublic := "public/workspaces/" + seed.DemoWorkspaceID.String() + "/services/" + seed.DemoServiceAvatarID.String() + "/samples/a.png"
	_, err = env.Pool.Exec(t.Context(), `UPDATE file_uploads SET storage_key = $2 WHERE id = $1`, fileID, legacyPublic)
	var pgErr *pgconn.PgError
	require.ErrorAs(t, err, &pgErr)
	require.Equal(t, "23514", pgErr.Code)

	validPublic := boundaries.DemoStoragePrefix("public", seed.DemoWorkspaceID, generation) + "workspaces/a.png"
	_, err = env.Pool.Exec(t.Context(), `UPDATE file_uploads SET storage_key = $2 WHERE id = $1`, fileID, validPublic)
	require.NoError(t, err)

	// Non-demo live Workspaces continue to accept standard non-generation prefixes.
	liveWorkspace, liveService, _ := createIntakeService(t, env, "trigger-live")
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO file_uploads (id, workspace_id, scope, service_id, file_name, content_type, size_bytes, storage_key)
		VALUES ($1, $2, 'service_sample', $3, 'live.png', 'image/png', 100, $4)
	`, uuid.New(), liveWorkspace, liveService, "public/workspaces/"+liveWorkspace.String()+"/sample.png")
	require.NoError(t, err)
}

type failingDemoStorage struct {
	boundaries.ObjectStorage
	recovered bool
}

func (s *failingDemoStorage) DeletePrefix(ctx context.Context, prefix string) error {
	if !s.recovered {
		return errors.New("storage unavailable")
	}
	return s.ObjectStorage.DeletePrefix(ctx, prefix)
}

func TestGuestCommissionReadRechecksSessionAfterLock(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	id := seed.DemoProject1CommissionID
	guest := demoGuest(t, env, id)
	tx, err := env.Pool.Begin(t.Context())
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(t.Context()) }()
	_, err = tx.Exec(t.Context(), `SELECT id FROM commissions WHERE id = $1 FOR UPDATE`, id)
	require.NoError(t, err)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, env.Server.URL+"/api/v1/commissions/"+id.String(), nil)
	require.NoError(t, err)
	req.AddCookie(guest)
	done := make(chan error, 1)
	go func() {
		resp, err := env.Client.Do(req)
		if err != nil {
			done <- err
			return
		}
		if resp.StatusCode != http.StatusUnauthorized {
			done <- errors.Join(errors.New(resp.Status), resp.Body.Close())
			return
		}
		done <- resp.Body.Close()
	}()

	require.Eventually(t, func() bool {
		var blocked bool
		err := env.Pool.QueryRow(t.Context(), `SELECT EXISTS (
			SELECT 1 FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FROM commissions%'
		)`).Scan(&blocked)
		return err == nil && blocked
	}, 3*time.Second, 10*time.Millisecond)
	_, err = tx.Exec(t.Context(), `DELETE FROM guest_sessions WHERE commission_id = $1`, id)
	require.NoError(t, err)
	require.NoError(t, tx.Commit(t.Context()))
	select {
	case err := <-done:
		require.NoError(t, err)
	case <-time.After(3 * time.Second):
		t.Fatal("private Commission read did not finish after releasing its lock")
	}
}
