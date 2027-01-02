package httpapi_test

import (
	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"

	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/dipshit-labs/beresin/apps/api/internal/serviceauthoring"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestSubmitBriefV2(t *testing.T) {
	env := testutil.NewTestEnv(t)
	fx := loadAuthoringFixtures(t, env)
	ws := seedFixtureWorkspace(t, env, fx, "raka-studio")
	resp := doJSONRequest(t, env.Client, "POST", env.Server.URL+"/api/v2/workspace/services", expandFixtureTerms(t, fx.Services["serviceB"].Request, fx.TermsDocuments), ws.cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, 201, resp.StatusCode)
	var svc serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&svc))
	ctx := t.Context()
	_, err := env.Pool.Exec(ctx, "UPDATE services SET published=true,intake_open=true WHERE id=$1", svc.ServiceID)
	require.NoError(t, err)
	account := uuid.New()
	_, err = env.Pool.Exec(ctx, "INSERT INTO accounts(id,email_verified,email) VALUES ($1,true,'client@example.test')", account)
	require.NoError(t, err)
	cookie := seedAccountSession(t, env, account, time.Now().Add(time.Hour), nil)
	url := env.Server.URL + "/api/v2/public/designers/raka-studio/services/" + svc.Slug + "/briefs"
	key := uuid.NewString()
	body := `{"serviceRevision":1,"description":"Logo","answers":[],"selections":[],"attachments":[]}`
	request := func(payload string, session *http.Cookie, keys ...string) *http.Request {
		req, err := http.NewRequestWithContext(ctx, "POST", url, bytes.NewBufferString(payload))
		require.NoError(t, err)
		req.Header.Set("Content-Type", "application/json")
		if session != nil {
			req.AddCookie(session)
		}
		for _, k := range keys {
			req.Header.Add("Idempotency-Key", k)
		}
		return req
	}
	submit := func(payload string, session *http.Cookie, keys ...string) *http.Response {
		res, err := env.Client.Do(request(payload, session, keys...))
		require.NoError(t, err)
		t.Cleanup(func() { _ = res.Body.Close() })
		return res
	}
	require.Equal(t, 401, submit(body, nil, key).StatusCode)
	require.Equal(t, 400, submit(body, cookie, uuid.NewString()+"x").StatusCode)
	require.Equal(t, 400, submit(body, cookie, "00000000-0000-1000-8000-000000000001").StatusCode)
	crossSite := request(body, cookie, key)
	crossSite.Header.Set("Origin", "https://unrelated.example.test")
	crossSite.Header.Set("Sec-Fetch-Site", "cross-site")
	blocked, err := env.Client.Do(crossSite)
	require.NoError(t, err)
	_ = blocked.Body.Close()
	require.Equal(t, 403, blocked.StatusCode)
	require.Equal(t, 400, submit(strings.Replace(body, "[]", "null", 1), cookie, key).StatusCode)
	require.Equal(t, 400, submit(strings.Replace(body, "{", `{"clientAccountId":"`+account.String()+`",`, 1), cookie, key).StatusCode)
	require.Equal(t, 422, submit(strings.Replace(body, `"answers":[]`, `"answers":[{"fieldId":"`+uuid.NewString()+`","type":"text","value":"unknown"}]`, 1), cookie, key).StatusCode)
	require.Equal(t, 422, submit(strings.Replace(body, "{", `{"budget":{"currency":"USD","amount":42},`, 1), cookie, key).StatusCode)
	require.Equal(t, 403, submit(body, ws.cookie, key).StatusCode)
	require.Equal(t, 400, submit(body, cookie).StatusCode)
	require.Equal(t, 400, submit(body, cookie, key, key).StatusCode)
	require.Equal(t, 400, submit(body, cookie, "bad").StatusCode)
	require.Equal(t, 400, submit(`{"price":0,`+body[1:], cookie, key).StatusCode)
	require.Equal(t, 409, submit(strings.Replace(body, ":1", ":2", 1), cookie, key).StatusCode)
	_, err = env.Pool.Exec(ctx, "UPDATE accounts SET email_verified=false WHERE id=$1", account)
	require.NoError(t, err)
	require.Equal(t, 403, submit(body, cookie, key).StatusCode)
	_, err = env.Pool.Exec(ctx, "UPDATE accounts SET email_verified=true WHERE id=$1", account)
	require.NoError(t, err)
	forged, err := http.NewRequestWithContext(ctx, "POST", url, strings.NewReader(body))
	require.NoError(t, err)
	forged.AddCookie(cookie)
	forged.Header.Set("Sec-Fetch-Site", "cross-site")
	forged.Header.Set("Content-Type", "application/json")
	forged.Header.Set("Idempotency-Key", key)
	denied, err := env.Client.Do(forged)
	require.NoError(t, err)
	_ = denied.Body.Close()
	require.Equal(t, 403, denied.StatusCode)
	_, err = env.Pool.Exec(ctx, "UPDATE workspaces SET intake_open=false WHERE id=$1", ws.workspaceID)
	require.NoError(t, err)
	require.Equal(t, 409, submit(body, cookie, key).StatusCode)
	_, err = env.Pool.Exec(ctx, "UPDATE workspaces SET intake_open=true WHERE id=$1", ws.workspaceID)
	require.NoError(t, err)

	reserve := func(upload bool) string {
		data := makeValidPNG(t)
		res := doJSONRequest(t, env.Client, "POST", strings.TrimSuffix(url, "briefs")+"brief-uploads", map[string]any{"fileName": "logo.png", "contentType": "image/png", "sizeBytes": len(data)})
		defer func() { _ = res.Body.Close() }()
		require.Equal(t, 201, res.StatusCode)
		var reservation struct {
			Upload     struct{ FileID uuid.UUID }
			ClaimToken string
		}
		require.NoError(t, json.NewDecoder(res.Body).Decode(&reservation))
		if upload {
			var path string
			require.NoError(t, env.Pool.QueryRow(ctx, "SELECT storage_key FROM file_uploads WHERE id=$1", reservation.Upload.FileID).Scan(&path))
			env.PrivateStorage.PutObject(path, "image/png", data)
		}
		return fmt.Sprintf(`{"fileId":"%s","claimToken":"%s"}`, reservation.Upload.FileID, reservation.ClaimToken)
	}
	require.Equal(t, 503, submit(body, cookie, key).StatusCode)
	_, err = env.Pool.Exec(ctx, "INSERT INTO analysis_queue_generations(deployment,fixture_generation) VALUES ('test',1)")
	require.NoError(t, err)
	first := reserve(true)
	absent := reserve(false)
	withFiles := func(files ...string) string {
		return strings.Replace(body, `"attachments":[]`, `"attachments":[`+strings.Join(files, ",")+"]", 1)
	}
	require.Equal(t, 400, submit(withFiles(first, first), cookie, key).StatusCode)
	require.Equal(t, 422, submit(withFiles(first, strings.Replace(first, `"claimToken":"`, `"claimToken":"wrong`, 1)), cookie, key).StatusCode)
	require.Equal(t, 400, submit(withFiles(first, first, first, first, first, first), cookie, key).StatusCode)
	wrongField := strings.Replace(first, "{", `{"fieldId":"`+uuid.NewString()+`",`, 1)
	require.Equal(t, 422, submit(withFiles(wrongField), cookie, key).StatusCode)
	expired := reserve(true)
	var expiredFile struct{ FileID uuid.UUID }
	require.NoError(t, json.Unmarshal([]byte(expired), &expiredFile))
	_, err = env.Pool.Exec(ctx, "UPDATE file_uploads SET claim_expires_at=now()-interval '1 minute',created_at=now()-interval '31 minutes' WHERE id=$1", expiredFile.FileID)
	require.NoError(t, err)
	expiredRes := submit(withFiles(first, expired), cookie, key)
	require.Equal(t, 422, expiredRes.StatusCode)
	expiredProblem, err := io.ReadAll(expiredRes.Body)
	require.NoError(t, err)
	require.Contains(t, string(expiredProblem), "attachment_claim_expired")
	require.Contains(t, string(expiredProblem), "/attachments/1")
	missing := submit(withFiles(first, absent), cookie, key)
	require.Equal(t, 422, missing.StatusCode)
	failure, err := io.ReadAll(missing.Body)
	require.NoError(t, err)
	require.Contains(t, string(failure), "/attachments/1")
	second := reserve(true)
	third, fourth, fifth := reserve(true), reserve(true), reserve(true)
	require.Equal(t, 400, submit(withFiles(first, second, third, fourth, fifth, absent), cookie, key).StatusCode)
	payload := withFiles(first, second, third, fourth, fifth)
	swapped := withFiles(second, first, third, fourth, fifth)
	// Fail after file consumption to exercise rollback of the whole transaction.
	_, err = env.Pool.Exec(ctx, "ALTER TABLE agent_commands ADD CONSTRAINT fail_enqueue CHECK(false) NOT VALID")
	require.NoError(t, err)
	require.GreaterOrEqual(t, submit(payload, cookie, key).StatusCode, 500)
	_, err = env.Pool.Exec(ctx, "ALTER TABLE agent_commands DROP CONSTRAINT fail_enqueue")
	require.NoError(t, err)
	var effects int
	require.NoError(t, env.Pool.QueryRow(ctx, "SELECT (SELECT count(*) FROM file_uploads WHERE claimed_at IS NOT NULL)+(SELECT count(*) FROM commissions)+(SELECT count(*) FROM brief_receipts)").Scan(&effects))
	require.Zero(t, effects)
	// Change only the unavailable file, keeping the previous reservation.
	key = uuid.NewString()
	alt := doJSONRequest(t, env.Client, "POST", env.Server.URL+"/api/v2/workspace/services", expandFixtureTerms(t, fx.Services["serviceA"].Request, fx.TermsDocuments), ws.cookie)
	defer func() { _ = alt.Body.Close() }()
	require.Equal(t, 201, alt.StatusCode)
	var otherService serviceauthoring.AuthorizedServiceAuthoringRecord
	require.NoError(t, json.NewDecoder(alt.Body).Decode(&otherService))
	body = payload
	store := catalog.NewStore(env.Pool, nil)
	_, err = store.RenameDesignerSlug(ctx, ws.workspaceID, "current-studio", nil)
	require.NoError(t, err)
	// Submit via the retired alias. The receipt must also resolve on the live slug.
	type outcome struct {
		response *http.Response
		err      error
	}
	results := make(chan outcome, 2)
	for range 2 {
		req := request(body, cookie, key)
		go func() { res, err := env.Client.Do(req); results <- outcome{res, err} }()
	}
	var original []byte
	for range 2 {
		result := <-results
		require.NoError(t, result.err)
		res := result.response
		t.Cleanup(func() { _ = res.Body.Close() })
		data, err := io.ReadAll(res.Body)
		require.NoError(t, err)
		require.Equal(t, 201, res.StatusCode)
		require.Equal(t, "no-store", res.Header.Get("Cache-Control"))
		var receipt map[string]any
		require.NoError(t, json.Unmarshal(data, &receipt))
		require.Len(t, receipt, 3)
		require.IsType(t, "", receipt["commissionId"])
		require.Equal(t, "/commissions/"+receipt["commissionId"].(string), receipt["commissionUrl"])
		require.Equal(t, float64(1), receipt["briefVersion"])
		if original != nil {
			require.JSONEq(t, string(original), string(data))
		}
		original = data
	}
	// Simulate a post-commit worker failure and a charged redelivery.
	_, err = env.Pool.Exec(ctx, "UPDATE agent_runs SET status='Failed',failure_code='worker_error',failure_message='test failure'")
	require.NoError(t, err)
	_, err = env.Pool.Exec(ctx, "UPDATE agent_commands SET attempts=2")
	require.NoError(t, err)
	url = strings.Replace(url, "/raka-studio/", "/current-studio/", 1)
	require.Equal(t, 201, submit(body, cookie, key).StatusCode)
	require.Equal(t, 403, submit(body, ws.cookie, key).StatusCode)
	require.Equal(t, 422, submit(body, cookie, uuid.NewString()).StatusCode)
	_, err = env.Pool.Exec(ctx, "UPDATE services SET intake_open=false WHERE id=$1", svc.ServiceID)
	require.NoError(t, err)
	require.Equal(t, 201, submit(body, cookie, key).StatusCode)
	_, err = env.Pool.Exec(ctx, "UPDATE services SET published=false,intake_open=false WHERE id=$1", svc.ServiceID)
	require.NoError(t, err)
	previousURL := url
	url = strings.Replace(url, "/"+svc.Slug+"/", "/"+otherService.Slug+"/", 1)
	require.NotEqual(t, previousURL, url)
	require.Equal(t, 404, submit(body, cookie, key).StatusCode)
	url = previousURL
	replay := submit(strings.Replace(body, `"serviceRevision":1,"description":"Logo"`, `"description":"Logo","serviceRevision":1`, 1), cookie, key)
	require.Equal(t, 201, replay.StatusCode)
	data, err := io.ReadAll(replay.Body)
	require.NoError(t, err)
	require.JSONEq(t, string(original), string(data))
	require.Equal(t, 409, submit(strings.Replace(body, "Logo", "Poster", 1), cookie, key).StatusCode)
	require.Equal(t, 404, submit(body, cookie, uuid.NewString()).StatusCode)
	require.Equal(t, 409, submit(swapped, cookie, key).StatusCode)
	other := uuid.New()
	_, err = env.Pool.Exec(ctx, "INSERT INTO accounts(id,email_verified,email) VALUES ($1,true,'other@example.test')", other)
	require.NoError(t, err)
	otherCookie := seedAccountSession(t, env, other, time.Now().Add(time.Hour), nil)
	require.Equal(t, 404, submit(body, otherCookie, key).StatusCode)
	require.NoError(t, env.Pool.QueryRow(ctx, "SELECT count(*) FROM brief_attachments").Scan(&effects))
	require.Equal(t, 5, effects)
	var attempts int
	require.NoError(t, env.Pool.QueryRow(ctx, "SELECT attempts FROM agent_commands").Scan(&attempts))
	require.Equal(t, 2, attempts)
	var failed bool
	require.NoError(t, env.Pool.QueryRow(ctx, "SELECT status='Failed' FROM agent_runs").Scan(&failed))
	require.True(t, failed)
	for _, table := range []string{"brief_receipts", "requests", "commissions", "briefs", "brief_evidence_revisions", "commission_service_bases", "agent_runs", "agent_commands"} {
		var count int
		require.NoError(t, env.Pool.QueryRow(ctx, "SELECT count(*) FROM "+table).Scan(&count))
		require.Equal(t, 1, count, table)
	}

	// Service A has a required choice linked to a percentage Add-on.
	url = strings.Replace(url, "/"+svc.Slug+"/", "/"+otherService.Slug+"/", 1)
	_, err = env.Pool.Exec(ctx, "UPDATE services SET published=true,intake_open=true WHERE id=$1", otherService.ServiceID)
	require.NoError(t, err)
	empty := `{"serviceRevision":1,"description":"Logo","answers":[],"selections":[],"attachments":[]}`
	require.Equal(t, 422, submit(empty, cookie, key).StatusCode)
	choice := strings.Replace(empty, `"answers":[]`, `"answers":[{"fieldId":"70000000-0000-4000-8000-000000000001","type":"choice","value":["71000000-0000-4000-8000-000000000001"]}]`, 1)
	duplicate := strings.Replace(choice, `"selections":[]`, `"selections":[{"addOnId":"60000000-0000-4000-8000-000000000001","quantity":1}]`, 1)
	conflict := submit(duplicate, cookie, key)
	require.Equal(t, 422, conflict.StatusCode)
	rejection, err := io.ReadAll(conflict.Body)
	require.NoError(t, err)
	require.Contains(t, string(rejection), "duplicate_linked_addon_selection")
	fresh := submit(choice, cookie, uuid.NewString())
	require.Equal(t, 201, fresh.StatusCode)
	var lines int
	require.NoError(t, env.Pool.QueryRow(ctx, "SELECT jsonb_array_length(estimate->'addOnLines') FROM brief_receipts WHERE service_id=$1", otherService.ServiceID).Scan(&lines))
	require.Equal(t, 1, lines)
}
