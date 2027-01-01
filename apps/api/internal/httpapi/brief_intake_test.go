package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

func TestBriefIntakeQueuesAnalysisAtomically(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	workspaceID, serviceID, intakeURL := createIntakeService(t, env, "brief-designer")
	body := validBrief()
	png := makeValidPNG(t)
	claim := reserveTestAttachment(t, env, intakeURL, map[string]any{
		"fileName": "reference.png", "contentType": "image/png", "sizeBytes": len(png),
	})
	env.PrivateStorage.PutObject(env.PrivateStorage.Uploads()[0].Key, "image/png", png)
	body["attachments"] = []commission.AttachmentClaim{claim}

	// Force the last business write to fail so the transaction must roll back.
	_, err := env.Pool.Exec(t.Context(), "ALTER TABLE agent_commands ADD CONSTRAINT reject_analysis_for_test CHECK (command_type <> 'AnalyzeCommission')")
	require.NoError(t, err)
	failed := doJSONRequest(t, env.Client, http.MethodPost, intakeURL+"/briefs", body)
	require.NoError(t, failed.Body.Close())
	require.Equal(t, http.StatusInternalServerError, failed.StatusCode)
	var count int
	require.NoError(t, env.Pool.QueryRow(t.Context(), "SELECT count(*) FROM commissions").Scan(&count))
	require.Zero(t, count)
	require.Empty(t, env.Email.Sent())

	_, err = env.Pool.Exec(t.Context(), "ALTER TABLE agent_commands DROP CONSTRAINT reject_analysis_for_test")
	require.NoError(t, err)
	receipt := submitTestBrief(t, env, intakeURL, body)

	var commandID, runID uuid.UUID
	var payload []byte
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		SELECT cmd.id, run.id, cmd.payload
		FROM public.agent_commands cmd
		JOIN agent_runs run ON cmd.run_id = run.id
		JOIN commissions c ON cmd.commission_id = c.id
		JOIN requests r ON r.commission_id = c.id
		JOIN briefs b ON b.commission_id = c.id
		JOIN brief_attachments a ON a.brief_id = b.id AND a.file_id = $4
		WHERE c.id = $1 AND c.workspace_id = $2 AND c.service_id = $3 AND c.status = 'Open'
		  AND cmd.status = 'Pending' AND run.status = 'Queued'
		  AND cmd.command_type = 'AnalyzeCommission' AND cmd.schema_version = 1
		  AND b.description = 'An illustrated poster'
	`, receipt.CommissionID, workspaceID, serviceID, claim.FileID).Scan(&commandID, &runID, &payload))
	expected, err := json.Marshal(map[string]any{
		"type": "AnalyzeCommission", "schemaVersion": 1, "commandId": commandID,
		"commissionId": receipt.CommissionID, "workspaceId": workspaceID, "runId": runID, "briefVersion": 1,
	})
	require.NoError(t, err)
	require.JSONEq(t, string(expected), string(payload))
}

type briefReceipt struct {
	CommissionID        uuid.UUID `json:"commissionId"`
	CommissionURL       string    `json:"commissionUrl"`
	DemoVerificationURL string    `json:"demoVerificationUrl"`
}

func submitTestBrief(t *testing.T, env *testutil.TestEnv, intakeURL string, body map[string]any) briefReceipt {
	t.Helper()
	resp := doJSONRequest(t, env.Client, http.MethodPost, intakeURL+"/briefs", body)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusCreated, resp.StatusCode)
	var receipt briefReceipt
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&receipt))
	require.NotEqual(t, uuid.Nil, receipt.CommissionID)
	require.Equal(t, "/commissions/"+receipt.CommissionID.String(), receipt.CommissionURL)
	require.Empty(t, resp.Cookies())
	return receipt
}

func TestBriefSubmissionKeyRecoversReceipt(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	workspaceID, _, intakeURL := createIntakeService(t, env, "retry-designer")
	body := validBrief()
	png := makeValidPNG(t)
	claim := reserveTestAttachment(t, env, intakeURL, map[string]any{
		"fileName": "reference.png", "contentType": "image/png", "sizeBytes": len(png),
	})
	env.PrivateStorage.PutObject(env.PrivateStorage.Uploads()[0].Key, "image/png", png)
	body["attachments"] = []commission.AttachmentClaim{claim}
	key := uuid.NewString()
	post := func(t *testing.T, key string, body map[string]any, wantStatus int) briefReceipt {
		t.Helper()
		payload, err := json.Marshal(body)
		require.NoError(t, err)
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, intakeURL+"/briefs", bytes.NewReader(payload))
		require.NoError(t, err)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", key)
		resp, err := env.Client.Do(req)
		require.NoError(t, err)
		defer func() { _ = resp.Body.Close() }()
		require.Equal(t, wantStatus, resp.StatusCode)
		var receipt briefReceipt
		if wantStatus == http.StatusCreated {
			require.NoError(t, json.NewDecoder(resp.Body).Decode(&receipt))
			require.Empty(t, resp.Cookies())
		}
		return receipt
	}
	post(t, "malformed", body, http.StatusBadRequest)
	_, err := env.Pool.Exec(t.Context(), "ALTER TABLE agent_commands ADD CONSTRAINT reject_keyed_analysis_for_test CHECK (command_type <> 'AnalyzeCommission')")
	require.NoError(t, err)
	post(t, key, body, http.StatusInternalServerError)
	_, err = env.Pool.Exec(t.Context(), "ALTER TABLE agent_commands DROP CONSTRAINT reject_keyed_analysis_for_test")
	require.NoError(t, err)

	var first, concurrent briefReceipt
	t.Run("concurrent submissions", func(t *testing.T) {
		t.Run("original", func(t *testing.T) {
			t.Parallel()
			first = post(t, key, body, http.StatusCreated)
		})
		t.Run("retry", func(t *testing.T) {
			t.Parallel()
			concurrent = post(t, key, body, http.StatusCreated)
		})
	})
	require.NotEqual(t, uuid.Nil, first.CommissionID)
	require.Equal(t, first, concurrent)

	_, err = env.Pool.Exec(t.Context(), "UPDATE workspaces SET intake_open = false WHERE id = $1", workspaceID)
	require.NoError(t, err)
	require.Equal(t, first, post(t, key, body, http.StatusCreated))
	post(t, uuid.NewString(), body, http.StatusConflict)
	body["description"] = "A different Brief"
	post(t, key, body, http.StatusConflict)

	var commissions, attachments, commands int
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		SELECT (SELECT count(*) FROM requests), (SELECT count(*) FROM brief_attachments),
		       (SELECT count(*) FROM public.agent_commands WHERE command_type = 'AnalyzeCommission')
	`).Scan(&commissions, &attachments, &commands))
	require.Equal(t, 1, commissions)
	require.Equal(t, 1, attachments)
	require.Equal(t, 1, commands)
	require.Eventually(t, func() bool { return len(env.Email.Sent()) == 1 }, time.Second, 10*time.Millisecond)
}

func validBrief() map[string]any {
	return map[string]any{
		"clientName": "Fictional Client", "clientEmail": "guest@example.com",
		"description": "An illustrated poster",
		"answers":     []map[string]string{{"questionKey": "format", "value": "Print"}},
	}
}

func createIntakeService(t *testing.T, env *testutil.TestEnv, slug string) (uuid.UUID, uuid.UUID, string) {
	t.Helper()
	_, workspaceID := createDesignerWithWorkspace(t, env, slug+"@example.com", "test-password", slug)
	serviceID := uuid.New()
	_, err := env.Pool.Exec(t.Context(), `
		INSERT INTO services (id, workspace_id, slug, title, description, intake_open, base_price,
		    estimated_turnaround_days, commercial_usage_fee_type, commercial_usage_fee_amount, policy_source)
		VALUES ($1, $2, 'poster', 'Poster', 'A custom poster', TRUE, 100000, 3, 'fixed', 0, 'workspaceDefault')
	`, serviceID, workspaceID)
	require.NoError(t, err)
	_, err = env.Pool.Exec(t.Context(), `
		INSERT INTO service_brief_questions (id, service_id, key, prompt, question_type, required, options, position)
		VALUES ($1, $2, 'format', 'Where will it appear?', 'single_choice', TRUE, '["Print","Digital"]', 0)
	`, uuid.New(), serviceID)
	require.NoError(t, err)
	return workspaceID, serviceID, env.Server.URL + "/api/v1/public/designers/" + slug + "/services/poster"
}

func TestBriefIntakeValidatesCurrentServiceAndIntake(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	workspaceID, serviceID, intakeURL := createIntakeService(t, env, "intake-designer")
	post := func(body map[string]any, status int) {
		t.Helper()
		resp := doJSONRequest(t, env.Client, http.MethodPost, intakeURL+"/briefs", body)
		defer func() { _ = resp.Body.Close() }()
		require.Equal(t, status, resp.StatusCode)
	}
	for _, answers := range []any{
		nil, []any{}, []map[string]string{{"questionKey": "format", "value": "Radio"}},
		[]map[string]string{{"questionKey": "unknown", "value": "Print"}},
		[]map[string]string{{"questionKey": "format", "value": "Print"}, {"questionKey": "format", "value": "Digital"}},
	} {
		body := validBrief()
		body["answers"] = answers
		post(body, http.StatusUnprocessableEntity)
	}
	body := validBrief()
	body["budget"] = map[string]any{"amount": 1000, "currency": "USD"}
	post(body, http.StatusUnprocessableEntity)

	for _, change := range []struct {
		close, open string
		id          uuid.UUID
	}{
		{"UPDATE workspaces SET intake_open = FALSE WHERE id = $1", "UPDATE workspaces SET intake_open = TRUE WHERE id = $1", workspaceID},
		{"UPDATE services SET intake_open = FALSE WHERE id = $1", "UPDATE services SET intake_open = TRUE WHERE id = $1", serviceID},
	} {
		_, err := env.Pool.Exec(t.Context(), change.close, change.id)
		require.NoError(t, err)
		post(validBrief(), http.StatusConflict)
		resp := doJSONRequest(t, env.Client, http.MethodPost, intakeURL+"/brief-uploads",
			map[string]any{"fileName": "ref.png", "sizeBytes": 12, "contentType": "image/png"})
		require.Equal(t, http.StatusConflict, resp.StatusCode)
		require.NoError(t, resp.Body.Close())
		_, err = env.Pool.Exec(t.Context(), change.open, change.id)
		require.NoError(t, err)
	}

	var count int
	require.NoError(t, env.Pool.QueryRow(t.Context(), "SELECT count(*) FROM commissions").Scan(&count))
	require.Zero(t, count)
	require.Empty(t, env.Email.Sent())
}

func TestBriefAttachmentsAndInboxKeepWorkspaceAndCommissionScope(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	workspaceID, serviceID, intakeURL := createIntakeService(t, env, "files-designer")
	_, _, otherURL := createIntakeService(t, env, "other-designer")
	// Keep using the original Service address for uploads and submission after the rename.
	_, renameErr := catalog.NewStore(env.Pool, nil).RenameDesignerSlug(t.Context(), workspaceID, "files-studio", nil)
	require.NoError(t, renameErr)

	png := makeValidPNG(t)
	uploadBody := map[string]any{"fileName": "reference.png", "sizeBytes": len(png), "contentType": "image/png"}
	for _, invalid := range []map[string]any{
		{"fileName": "file.txt", "contentType": "text/plain", "sizeBytes": 1},
		{"fileName": "large.png", "contentType": "image/png", "sizeBytes": 10_000_001},
	} {
		resp := doJSONRequest(t, env.Client, http.MethodPost, intakeURL+"/brief-uploads", invalid)
		require.Equal(t, http.StatusUnprocessableEntity, resp.StatusCode)
		require.NoError(t, resp.Body.Close())
	}
	claim := reserveTestAttachment(t, env, intakeURL, uploadBody)
	unattached := reserveTestAttachment(t, env, intakeURL, uploadBody)
	stagingKey := env.PrivateStorage.Uploads()[0].Key
	body := validBrief()
	body["attachments"] = []commission.AttachmentClaim{claim}
	for _, rejected := range []struct {
		url  string
		data []byte
	}{
		{intakeURL, nil}, {intakeURL, make([]byte, len(png))}, {intakeURL, png[:len(png)-1]}, {otherURL, png},
	} {
		if rejected.data != nil {
			env.PrivateStorage.PutObject(stagingKey, "image/png", rejected.data)
		}
		resp := doJSONRequest(t, env.Client, http.MethodPost, rejected.url+"/briefs", body)
		require.Equal(t, http.StatusUnprocessableEntity, resp.StatusCode)
		require.NoError(t, resp.Body.Close())
	}
	overLimit := validBrief()
	overLimit["attachments"] = make([]commission.AttachmentClaim, 6)
	resp := doJSONRequest(t, env.Client, http.MethodPost, intakeURL+"/briefs", overLimit)
	require.Equal(t, http.StatusUnprocessableEntity, resp.StatusCode)
	require.NoError(t, resp.Body.Close())

	receipt := submitTestBrief(t, env, intakeURL, body)
	other := submitTestBrief(t, env, otherURL, validBrief())
	resp = doJSONRequest(t, env.Client, http.MethodPost, intakeURL+"/briefs", body)
	require.Equal(t, http.StatusUnprocessableEntity, resp.StatusCode)
	require.NoError(t, resp.Body.Close())
	_, err := env.Pool.Exec(t.Context(), "UPDATE service_brief_questions SET prompt = 'Edited question' WHERE service_id = $1", serviceID)
	require.NoError(t, err)

	owner := signInDesigner(t, env, "files-designer@example.com", "test-password")
	otherDesigner := signInDesigner(t, env, "other-designer@example.com", "test-password")
	api := env.Server.URL + "/api/v1"
	detail := api + "/designer" + receipt.CommissionURL
	resp = doJSONRequest(t, env.Client, http.MethodGet, detail, nil, otherDesigner)
	require.Equal(t, http.StatusNotFound, resp.StatusCode)
	require.NoError(t, resp.Body.Close())
	resp = doJSONRequest(t, env.Client, http.MethodGet, api+"/designer/inbox", nil, owner)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var inbox struct{ Items []commission.InboxItem }
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&inbox))
	require.NoError(t, resp.Body.Close())
	require.Len(t, inbox.Items, 1)
	require.Equal(t, receipt.CommissionID, inbox.Items[0].ID)

	resp = doJSONRequest(t, env.Client, http.MethodGet, detail, nil, owner)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var saved commission.DesignerCommission
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&saved))
	require.NoError(t, resp.Body.Close())
	require.Equal(t, []commission.Answer{
		{QuestionKey: "format", Prompt: "Where will it appear?", Type: "single_choice", Value: "Print"},
	}, saved.Brief.Answers)
	require.Equal(t, []commission.File{
		{ID: claim.FileID, UploadFile: commission.UploadFile{FileName: "reference.png", ContentType: "image/png", SizeBytes: int64(len(png))}},
	}, saved.Brief.Attachments)

	download := api + receipt.CommissionURL + "/files/" + claim.FileID.String() + "/download"
	require.Eventually(t, func() bool { return len(env.Email.Sent()) == 2 }, time.Second, 10*time.Millisecond)
	messages := env.Email.Sent()
	tokens := make(map[uuid.UUID]string, len(messages))
	for _, msg := range messages {
		tokens[msg.CommissionID] = msg.Token
	}
	guest := verifyTestGuest(t, env, receipt, tokens[receipt.CommissionID])
	otherGuest := verifyTestGuest(t, env, other, tokens[other.CommissionID])
	resp = doJSONRequest(t, env.Client, http.MethodGet, api+receipt.CommissionURL, nil, otherGuest)
	require.Equal(t, http.StatusForbidden, resp.StatusCode)
	require.NoError(t, resp.Body.Close())
	for _, access := range []struct {
		url    string
		cookie *http.Cookie
		status int
	}{
		{download, nil, http.StatusUnauthorized},
		{download, otherDesigner, http.StatusNotFound},
		{download, otherGuest, http.StatusNotFound},
		{api + receipt.CommissionURL + "/files/" + unattached.FileID.String() + "/download", owner, http.StatusNotFound},
		{download, owner, http.StatusOK},
		{download, guest, http.StatusOK},
	} {
		resp := doJSONRequest(t, env.Client, http.MethodGet, access.url, nil, access.cookie)
		require.Equal(t, access.status, resp.StatusCode)
		require.Equal(t, "no-store", resp.Header.Get("Cache-Control"))
		require.NoError(t, resp.Body.Close())
	}
	keys := env.PrivateStorage.Downloads()
	require.Empty(t, env.Storage.Uploads())
	require.Empty(t, env.Storage.Downloads())
	require.Len(t, keys, 2)
	require.NotEqual(t, stagingKey, keys[0])
	require.Equal(t, keys[0], keys[1])
	require.True(t, env.PrivateStorage.HasObject(keys[0]))
}

func TestGuestVerificationExpiryResendAndCookie(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	_, _, intakeURL := createIntakeService(t, env, "guest-designer")
	receipt := submitTestBrief(t, env, intakeURL, validBrief())
	require.Empty(t, receipt.DemoVerificationURL)
	privateURL := env.Server.URL + "/api/v1" + receipt.CommissionURL

	resp := doJSONRequest(t, env.Client, http.MethodGet, privateURL, nil)
	require.Equal(t, http.StatusUnauthorized, resp.StatusCode)
	require.NoError(t, resp.Body.Close())

	require.Eventually(t, func() bool { return len(env.Email.Sent()) == 1 }, time.Second, 10*time.Millisecond)
	initial := env.Email.Sent()[0]
	require.Equal(t, "guest@example.com", initial.To)
	require.Equal(t, "https://web.test.local"+receipt.CommissionURL+"#token="+initial.Token, initial.VerifyURL)
	var storedHash string
	var ttlSeconds int64
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		SELECT token_hash, extract(epoch FROM expires_at - created_at)::bigint
		FROM guest_verification_tokens WHERE commission_id = $1
	`, receipt.CommissionID).Scan(&storedHash, &ttlSeconds))
	require.Equal(t, auth.HashToken(initial.Token), storedHash)
	require.Equal(t, 15*time.Minute, time.Duration(ttlSeconds)*time.Second)

	resend := func(path string) {
		t.Helper()
		resp := doJSONRequest(t, env.Client, http.MethodPost, path+"/verification-resend", nil)
		defer func() { _ = resp.Body.Close() }()
		require.Equal(t, http.StatusAccepted, resp.StatusCode)
		var result map[string]any
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&result))
		require.Empty(t, result)
	}
	resend(privateURL)
	resend(env.Server.URL + "/api/v1/commissions/" + uuid.NewString())
	require.Len(t, env.Email.Sent(), 1)

	_, err := env.Pool.Exec(t.Context(), `
		UPDATE guest_verification_tokens
		SET created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute'
		WHERE commission_id = $1
	`, receipt.CommissionID)
	require.NoError(t, err)
	redeem := func(token string, status int) {
		t.Helper()
		resp := doJSONRequest(t, env.Client, http.MethodPost, privateURL+"/verify", map[string]string{"token": token})
		require.Equal(t, status, resp.StatusCode)
		require.NoError(t, resp.Body.Close())
	}
	redeem(initial.Token, http.StatusUnauthorized)
	resend(privateURL)
	require.Eventually(t, func() bool { return len(env.Email.Sent()) == 2 }, time.Second, 10*time.Millisecond)
	newToken := env.Email.Sent()[1].Token
	require.NotEqual(t, initial.Token, newToken)

	// Exactly one simultaneous redemption gets a session.
	type redemption struct {
		status int
		err    error
	}
	data, err := json.Marshal(map[string]string{"token": newToken})
	require.NoError(t, err)
	results := make(chan redemption, 2)
	for range 2 {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, privateURL+"/verify", bytes.NewReader(data))
		require.NoError(t, err)
		req.Header.Set("Content-Type", "application/json")
		go func() {
			resp, err := env.Client.Do(req)
			result := redemption{err: err}
			if err == nil {
				result.status = resp.StatusCode
				result.err = resp.Body.Close()
			}
			results <- result
		}()
	}
	first, second := <-results, <-results
	require.NoError(t, first.err)
	require.NoError(t, second.err)
	require.ElementsMatch(t, []int{http.StatusNoContent, http.StatusUnauthorized}, []int{first.status, second.status})
	redeem(newToken, http.StatusUnauthorized)

	_, err = env.Pool.Exec(t.Context(), `
		UPDATE guest_verification_tokens SET created_at = now() - interval '2 minutes'
		WHERE commission_id = $1
	`, receipt.CommissionID)
	require.NoError(t, err)
	resend(privateURL)
	require.Eventually(t, func() bool { return len(env.Email.Sent()) == 3 }, time.Second, 10*time.Millisecond)
	guest := verifyTestGuest(t, env, receipt, env.Email.Sent()[2].Token)
	resp = doJSONRequest(t, env.Client, http.MethodGet, privateURL, nil, guest)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var view map[string]json.RawMessage
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&view))
	require.NoError(t, resp.Body.Close())
	require.Contains(t, view, "brief")
	require.NotContains(t, view, "analysis")
	require.NotContains(t, view, "draft")
	for range 6 {
		resend(privateURL)
	}
	resp = doJSONRequest(t, env.Client, http.MethodPost, privateURL+"/verification-resend", nil)
	require.Equal(t, http.StatusTooManyRequests, resp.StatusCode)
	require.NotEmpty(t, resp.Header.Get("Retry-After"))
	require.NoError(t, resp.Body.Close())
}

func reserveTestAttachment(t *testing.T, env *testutil.TestEnv, intakeURL string, file map[string]any) commission.AttachmentClaim {
	t.Helper()
	resp := doJSONRequest(t, env.Client, http.MethodPost, intakeURL+"/brief-uploads", file)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusCreated, resp.StatusCode)
	var reserved commission.UploadReservation
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&reserved))
	require.NotEqual(t, uuid.Nil, reserved.Upload.FileID)
	require.NotEmpty(t, reserved.ClaimToken)
	require.True(t, reserved.ClaimExpiresAt.After(reserved.Upload.ExpiresAt))
	return commission.AttachmentClaim{FileID: reserved.Upload.FileID, ClaimToken: reserved.ClaimToken}
}

func verifyTestGuest(t *testing.T, env *testutil.TestEnv, receipt briefReceipt, token string) *http.Cookie {
	t.Helper()
	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1"+receipt.CommissionURL+"/verify",
		map[string]string{"token": token})
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)
	cookie := findCookie(resp.Cookies(), "guest_session")
	require.NotNil(t, cookie)
	require.True(t, cookie.HttpOnly)
	require.True(t, cookie.Secure)
	require.Equal(t, http.SameSiteLaxMode, cookie.SameSite)
	require.Equal(t, "/api/v1", cookie.Path)
	require.NotEqual(t, token, cookie.Value)
	return cookie
}

func TestSeededAgreedCommissionRetainsGuestAndDesignerViews(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	id := seed.DemoProject1CommissionID
	receipt := briefReceipt{CommissionID: id, CommissionURL: "/commissions/" + id.String()}
	api := env.Server.URL + "/api/v1"

	resend := doJSONRequest(t, env.Client, http.MethodPost, api+receipt.CommissionURL+"/verification-resend", nil)
	require.Equal(t, http.StatusAccepted, resend.StatusCode)
	var verification struct{ DemoVerificationURL string }
	require.NoError(t, json.NewDecoder(resend.Body).Decode(&verification))
	require.NoError(t, resend.Body.Close())
	link, err := url.Parse(verification.DemoVerificationURL)
	require.NoError(t, err)
	require.Equal(t, receipt.CommissionURL, link.Path)
	query, err := url.ParseQuery(link.Fragment)
	require.NoError(t, err)
	require.NotEmpty(t, query.Get("token"))
	guest := verifyTestGuest(t, env, receipt, query.Get("token"))

	resp := doJSONRequest(t, env.Client, http.MethodGet, api+receipt.CommissionURL, nil, guest)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	var view struct {
		Status    string
		Agreement struct{ ID uuid.UUID }
		Project   struct {
			ID           uuid.UUID
			Milestones   []struct{ Label string }
			WorkVersions []json.RawMessage
			ChangeOffers []json.RawMessage
		}
	}
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&view))
	require.NoError(t, resp.Body.Close())
	require.Equal(t, "Agreed", view.Status)
	require.Equal(t, seed.DemoProject1AgreementID, view.Agreement.ID)
	require.Equal(t, seed.DemoProject1ID, view.Project.ID)
	require.Len(t, view.Project.Milestones, 3)
	require.NotNil(t, view.Project.WorkVersions)
	require.NotNil(t, view.Project.ChangeOffers)
	require.Empty(t, env.Email.Sent())

	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)
	detail := doJSONRequest(t, env.Client, http.MethodGet, api+"/designer"+receipt.CommissionURL, nil, designer)
	require.Equal(t, http.StatusOK, detail.StatusCode)
	var result struct {
		ProjectID        uuid.UUID
		ProposalVersions []struct {
			ID     uuid.UUID
			Status string
		}
	}
	require.NoError(t, json.NewDecoder(detail.Body).Decode(&result))
	require.NoError(t, detail.Body.Close())
	require.Equal(t, seed.DemoProject1ID, result.ProjectID)
	require.Len(t, result.ProposalVersions, 1)
	require.Equal(t, seed.DemoProject1ProposalID, result.ProposalVersions[0].ID)
	require.Equal(t, "Accepted", result.ProposalVersions[0].Status)
}

type blockedVerificationEmail struct{ release <-chan struct{} }

func (b blockedVerificationEmail) SendMagicLink(ctx context.Context, _ boundaries.MagicLinkEmail) error {
	select {
	case <-b.release:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func TestBriefIntakeReservesEmailDeliveryBeforeAcceptingRequest(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	_, _, intakeURL := createIntakeService(t, env, "busy-designer")
	payload, err := json.Marshal(validBrief())
	require.NoError(t, err)

	post := func(router http.Handler, sender, key string, status int) briefReceipt {
		t.Helper()
		req := httptest.NewRequestWithContext(t.Context(), http.MethodPost, intakeURL+"/briefs", bytes.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", key)
		req.RemoteAddr = sender + ":32000"
		resp := httptest.NewRecorder()
		router.ServeHTTP(resp, req)
		require.Equal(t, status, resp.Code)
		var receipt briefReceipt
		if status == http.StatusCreated {
			require.NoError(t, json.NewDecoder(resp.Body).Decode(&receipt))
		}
		return receipt
	}
	logger := slog.New(slog.DiscardHandler)
	post(httpapi.NewRouter(httpapi.Dependencies{DB: env.Pool, Logger: logger}), "127.0.0.1", uuid.NewString(), http.StatusServiceUnavailable)

	release := make(chan struct{})
	var pending sync.WaitGroup
	defer pending.Wait()
	defer close(release)
	router := httpapi.NewRouter(httpapi.Dependencies{
		DB:           env.Pool,
		Email:        blockedVerificationEmail{release: release},
		EmailPending: &pending,
		Logger:       logger,
	})
	key := uuid.NewString()
	first := post(router, "127.0.0.1", key, http.StatusCreated)
	for i := 2; i <= 16; i++ {
		post(router, fmt.Sprintf("127.0.0.%d", i), uuid.NewString(), http.StatusCreated)
	}
	post(router, "127.0.0.17", uuid.NewString(), http.StatusTooManyRequests)
	require.Equal(t, first, post(router, "127.0.0.1", key, http.StatusCreated))
	var count int
	require.NoError(t, env.Pool.QueryRow(t.Context(), "SELECT count(*) FROM commissions").Scan(&count))
	require.Equal(t, 16, count)
}
