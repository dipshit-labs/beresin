package httpapi_test

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

type analysisWorkflow struct {
	t           *testing.T
	env         *testutil.TestEnv
	designer    *http.Cookie
	designerURL string
	guestURL    string
	receipt     briefReceipt
	consumer    *commission.EventConsumer
	fixtures    string
}

func newAnalysisWorkflow(t *testing.T) analysisWorkflow {
	t.Helper()
	env := testutil.NewTestEnv(t)
	const slug = "analysis-designer"
	_, _, intake := createIntakeService(t, env, slug)
	receipt := submitTestBrief(t, env, intake, validBrief())
	designer := signInDesigner(t, env, slug+"@example.com", "test-password")
	contract := filepath.Join(env.MigrationsDir, "..", "..", "contracts", "messaging", "v1")
	consumer, err := commission.NewEventConsumer(env.Pool, os.DirFS(filepath.Join(contract, "schemas")))
	require.NoError(t, err)
	return analysisWorkflow{t, env, designer, env.Server.URL + "/api/v1/designer" + receipt.CommissionURL,
		env.Server.URL + "/api/v1" + receipt.CommissionURL, receipt, consumer, filepath.Join(contract, "fixtures")}
}

func (w analysisWorkflow) command(kind string) map[string]any {
	w.t.Helper()
	var result map[string]any
	require.NoError(w.t, w.env.AgentPool.QueryRow(w.t.Context(), `
		SELECT payload FROM public.agent_commands WHERE commission_id = $1 AND command_type = $2
		ORDER BY created_at DESC, id DESC LIMIT 1
	`, w.receipt.CommissionID, kind).Scan(&result))
	return result
}

func (w analysisWorkflow) event(filename string, command map[string]any) map[string]any {
	w.t.Helper()
	data, err := os.ReadFile(filepath.Join(w.fixtures, filename))
	require.NoError(w.t, err)
	var event map[string]any
	require.NoError(w.t, json.Unmarshal(data, &event))
	for _, key := range []string{"commandId", "runId", "commissionId", "workspaceId", "replyRevision", "clarificationId"} {
		if value, exists := command[key]; exists {
			event[key] = value
		}
	}
	event["commandType"] = command["type"]
	event["eventId"] = uuid.NewString()
	return event
}

func (w analysisWorkflow) publish(event map[string]any) {
	w.t.Helper()
	_, err := w.env.AgentPool.Exec(w.t.Context(), `
		INSERT INTO public.agent_events (id, event_type, command_id, run_id, commission_id, workspace_id, payload, occurred_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)
	`, event["eventId"], event["type"], event["commandId"], event["runId"], event["commissionId"], event["workspaceId"],
		event, event["occurredAt"])
	require.NoError(w.t, err)
}

func (w analysisWorkflow) consume() {
	w.t.Helper()
	found, err := w.consumer.ConsumeNext(w.t.Context())
	require.NoError(w.t, err)
	require.True(w.t, found)
}

func (w analysisWorkflow) request(method, target string, payload any, cookie *http.Cookie, status int) map[string]json.RawMessage {
	w.t.Helper()
	resp := doJSONRequest(w.t, w.env.Client, method, target, payload, cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(w.t, status, resp.StatusCode)
	if status == http.StatusNoContent {
		return nil
	}
	var data map[string]json.RawMessage
	require.NoError(w.t, json.NewDecoder(resp.Body).Decode(&data))
	return data
}

func (w analysisWorkflow) run() map[string]json.RawMessage {
	return w.request(http.MethodGet, w.designerURL+"/analysis", nil, w.designer, http.StatusOK)
}

func (w analysisWorkflow) draft() map[string]json.RawMessage {
	w.t.Helper()
	detail := w.request(http.MethodGet, w.designerURL, nil, w.designer, http.StatusOK)
	var draft map[string]json.RawMessage
	if raw := detail["draft"]; raw != nil {
		require.NoError(w.t, json.Unmarshal(raw, &draft))
	}
	return draft
}

func TestAnalysisQueueCreatesDraftAndKeepsEditsAcrossRerun(t *testing.T) {
	t.Parallel()
	w := newAnalysisWorkflow(t)
	first := w.command("AnalyzeCommission")
	start := w.event("clear-brief/02-analysis-started.json", first)
	tool := w.event("clear-brief/03-tool-call-recorded.json", first)
	complete := w.event("clear-brief/04-analysis-completed.json", first)
	for _, event := range []map[string]any{start, tool, complete} {
		w.publish(event)
	}
	// Another consumer owns the first row. The current consumer can claim the next event.
	tx, err := w.env.Pool.Begin(t.Context())
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(t.Context()) }()
	_, err = tx.Exec(t.Context(), `SELECT 1 FROM public.agent_events WHERE id = $1 FOR UPDATE`, start["eventId"])
	require.NoError(t, err)
	w.consume()
	require.Contains(t, string(w.run()["toolCalls"]), "CheckCapacity")
	require.NoError(t, tx.Rollback(t.Context()))
	w.consume()
	require.JSONEq(t, `"Running"`, string(w.run()["status"]))
	w.consume()
	require.JSONEq(t, `"Completed"`, string(w.run()["status"]))
	original := w.draft()
	require.JSONEq(t, `72`, string(original["validityHours"]))
	require.Contains(t, string(original["aiSnapshot"]), "350000")

	// Replay the same event ID even if its queue row is delivered again.
	_, err = w.env.Pool.Exec(t.Context(), `UPDATE public.agent_events SET status = 'Pending' WHERE id = $1`, complete["eventId"])
	require.NoError(t, err)
	w.consume()
	require.Equal(t, original, w.draft())

	w.request(http.MethodPut, w.designerURL+"/draft", map[string]any{
		"draftRevision": 1, "terms": map[string]any{"currency": "IDR", "amount": nil},
	}, w.designer, http.StatusBadRequest)
	edited := w.request(http.MethodPut, w.designerURL+"/draft", map[string]any{
		"draftRevision": 1, "terms": map[string]any{"currency": "IDR", "amount": 420000, "scope": "Designer edit"},
		"validityHours": 24,
	}, w.designer, http.StatusOK)
	require.JSONEq(t, string(original["aiSnapshot"]), string(edited["aiSnapshot"]))
	rerun := w.request(http.MethodPost, w.designerURL+"/analysis", nil, w.designer, http.StatusAccepted)
	second := w.command("AnalyzeCommission")
	require.NotEqual(t, first["runId"], second["runId"])
	w.publish(w.event("clear-brief/04-analysis-completed.json", first))
	w.consume()
	require.JSONEq(t, `"Queued"`, string(w.run()["status"]))
	w.publish(w.event("clear-brief/04-analysis-completed.json", second))
	w.consume()
	require.Contains(t, w.run(), "candidate")
	current := w.draft()
	for key, value := range edited {
		require.JSONEq(t, string(value), string(current[key]))
	}

	applied := w.request(http.MethodPost, w.designerURL+"/draft/apply-recommendation", map[string]any{
		"runId": rerun["id"], "draftRevision": 2,
	}, w.designer, http.StatusOK)
	require.JSONEq(t, `3`, string(applied["revision"]))
	require.JSONEq(t, `24`, string(applied["validityHours"]))
	require.Contains(t, string(applied["terms"]), "350000")
	require.JSONEq(t, string(original["aiSnapshot"]), string(applied["aiSnapshot"]))
}

func TestClarificationResumesSameRunWithExactReply(t *testing.T) {
	t.Parallel()
	w := newAnalysisWorkflow(t)
	first := w.command("AnalyzeCommission")
	pending := w.event("ambiguous-commercial-overlap/03-clarification-needed.json", first)
	w.publish(pending)
	w.consume()
	require.JSONEq(t, `"WaitingClarification"`, string(w.run()["status"]))
	require.Eventually(t, func() bool { return len(w.env.Email.Sent()) == 1 }, time.Second, 10*time.Millisecond)
	guest := verifyTestGuest(t, w.env, w.receipt, w.env.Email.Sent()[0].Token)
	view := w.request(http.MethodGet, w.guestURL, nil, guest, http.StatusOK)
	require.Contains(t, string(view["clarification"]), "UsageRights")

	questions := pending["questions"].([]any)
	question := questions[0].(map[string]any)
	w.request(http.MethodPost, w.guestURL+"/clarification-reply", map[string]any{
		"clarificationId": pending["clarificationId"],
		"answers":         []map[string]any{{"questionId": question["questionId"], "answer": "Untuk promosi bisnis."}},
	}, guest, http.StatusAccepted)
	resume := w.command("ResumeCommissionAnalysis")
	require.Equal(t, first["runId"], resume["runId"])
	require.Equal(t, pending["clarificationId"], resume["clarificationId"])
	require.EqualValues(t, 1, resume["replyRevision"])
	delayedCall := w.event("clear-brief/03-tool-call-recorded.json", first)
	w.publish(delayedCall)
	w.consume()
	w.publish(w.event("clear-brief/04-analysis-completed.json", first))
	w.consume()
	require.Nil(t, w.draft())
	for _, path := range []string{"05-analysis-started", "06-tool-call-recorded", "07-analysis-completed"} {
		w.publish(w.event("ambiguous-commercial-overlap/"+path+".json", resume))
		w.consume()
	}
	require.JSONEq(t, `"Completed"`, string(w.run()["status"]))
	require.NotNil(t, w.draft())
	var calls []struct {
		ID string `json:"toolCallId"`
	}
	require.NoError(t, json.Unmarshal(w.run()["toolCalls"], &calls))
	require.Len(t, calls, 2)
	require.Equal(t, delayedCall["toolCallId"], calls[0].ID)
	w.request(http.MethodPost, w.designerURL+"/analysis", nil, w.designer, http.StatusAccepted)
	rerun := w.command("AnalyzeCommission")
	require.NotEqual(t, first["runId"], rerun["runId"])
	require.Equal(t, resume["clarificationId"], rerun["clarificationId"])
	require.Equal(t, resume["replyRevision"], rerun["replyRevision"])
}

func TestBypassAndCloseIgnoreLateAnalysis(t *testing.T) {
	t.Parallel()
	w := newAnalysisWorkflow(t)
	first := w.command("AnalyzeCommission")
	w.publish(w.event("ambiguous-commercial-overlap/03-clarification-needed.json", first))
	w.consume()
	w.request(http.MethodPost, w.designerURL+"/clarifications/bypass", nil, w.designer, http.StatusOK)
	w.publish(w.event("clear-brief/04-analysis-completed.json", first))
	w.consume()
	require.Nil(t, w.draft())
	require.JSONEq(t, `true`, string(w.run()["invalidated"]))
	w.request(http.MethodPost, w.designerURL+"/analysis", nil, w.designer, http.StatusAccepted)
	rerun := w.command("AnalyzeCommission")
	w.publish(w.event("terminal-failure/03-analysis-failed.json", rerun))
	w.consume()
	require.JSONEq(t, `"Failed"`, string(w.run()["status"]))
	require.Contains(t, w.run(), "failure")
	w.request(http.MethodPost, w.designerURL+"/analysis", nil, w.designer, http.StatusAccepted)
	w.request(http.MethodPost, w.designerURL+"/close", nil, w.designer, http.StatusNoContent)
	w.publish(w.event("clear-brief/04-analysis-completed.json", w.command("AnalyzeCommission")))
	w.consume()
	require.Nil(t, w.draft())
	require.JSONEq(t, `true`, string(w.run()["invalidated"]))
}

func TestEventConsumerRejectsPayloadOutsideSharedSchema(t *testing.T) {
	t.Parallel()
	w := newAnalysisWorkflow(t)
	event := w.event("clear-brief/03-tool-call-recorded.json", w.command("AnalyzeCommission"))
	event["inputSummary"].(map[string]any)["rawArguments"] = "private data"
	w.publish(event)
	w.consume()
	require.JSONEq(t, `[]`, string(w.run()["toolCalls"]))
	var status string
	require.NoError(t, w.env.AgentPool.QueryRow(t.Context(), `SELECT status FROM public.agent_events WHERE id = $1`,
		event["eventId"]).Scan(&status))
	require.Equal(t, "DeadLettered", status)
}

func TestFailedEventEffectRollsBackItsProcessedMarker(t *testing.T) {
	t.Parallel()
	w := newAnalysisWorkflow(t)
	event := w.event("clear-brief/04-analysis-completed.json", w.command("AnalyzeCommission"))
	w.publish(event)
	_, err := w.env.Pool.Exec(t.Context(), `ALTER TABLE drafts ADD CONSTRAINT reject_event_draft CHECK (false)`)
	require.NoError(t, err)
	w.consume()
	require.Nil(t, w.draft())
	var status string
	var attempts int
	var processed bool
	require.NoError(t, w.env.Pool.QueryRow(t.Context(), `
		SELECT status, attempts, EXISTS (SELECT 1 FROM processed_events WHERE event_id = e.id)
		FROM public.agent_events e WHERE e.id = $1
	`, event["eventId"]).Scan(&status, &attempts, &processed))
	require.Equal(t, "Pending", status)
	require.Equal(t, 1, attempts)
	require.False(t, processed)
	_, err = w.env.Pool.Exec(t.Context(), `ALTER TABLE drafts DROP CONSTRAINT reject_event_draft`)
	require.NoError(t, err)
	_, err = w.env.Pool.Exec(t.Context(), `UPDATE public.agent_events SET available_at = clock_timestamp() WHERE id = $1`, event["eventId"])
	require.NoError(t, err)
	w.consume()
	require.NotNil(t, w.draft())
	require.NoError(t, w.env.Pool.QueryRow(t.Context(), `
		SELECT status, EXISTS (SELECT 1 FROM processed_events WHERE event_id = e.id)
		FROM public.agent_events e WHERE e.id = $1
	`, event["eventId"]).Scan(&status, &processed))
	require.Equal(t, "Completed", status)
	require.True(t, processed)
}

func TestUndeliverableCompletionAllowsAnalysisRerun(t *testing.T) {
	t.Parallel()
	for _, mode := range []string{"invalid payload", "missing commandType", "missing briefVersion", "includedRevisions overflow", "exhausted attempts"} {
		t.Run(mode, func(t *testing.T) {
			t.Parallel()
			w := newAnalysisWorkflow(t)
			command := w.command("AnalyzeCommission")
			event := w.event("clear-brief/04-analysis-completed.json", command)
			wantCode := "InvalidRecommendation"
			switch mode {
			case "invalid payload":
				delete(event, "recommendation")
			case "missing commandType":
				delete(event, "commandType")
			case "missing briefVersion":
				delete(event, "briefVersion")
			case "includedRevisions overflow":
				revisions := event["recommendation"].(map[string]any)["revisions"].(map[string]any)
				revisions["includedRevisions"] = int64(2147483648)
			default:
				wantCode = "WorkflowFailed"
				_, err := w.env.Pool.Exec(t.Context(), `ALTER TABLE drafts ADD CONSTRAINT reject_event_draft CHECK (false)`)
				require.NoError(t, err)
			}
			w.publish(event)
			if mode == "exhausted attempts" {
				_, err := w.env.Pool.Exec(t.Context(), `UPDATE public.agent_events SET max_attempts = 1 WHERE id = $1`, event["eventId"])
				require.NoError(t, err)
			}
			w.consume()
			run := w.run()
			require.JSONEq(t, `"Failed"`, string(run["status"]))
			var failure struct{ Code string }
			require.NoError(t, json.Unmarshal(run["failure"], &failure))
			require.Equal(t, wantCode, failure.Code)
			require.Nil(t, w.draft())
			w.request(http.MethodPost, w.designerURL+"/analysis", nil, w.designer, http.StatusAccepted)
			require.NotEqual(t, command["runId"], w.command("AnalyzeCommission")["runId"])
		})
	}
}

func TestMalformedTerminalEventRespectsReplyRevision(t *testing.T) {
	t.Parallel()
	w := newAnalysisWorkflow(t)
	first := w.command("AnalyzeCommission")
	pending := w.event("ambiguous-commercial-overlap/03-clarification-needed.json", first)
	w.publish(pending)
	w.consume()
	require.Eventually(t, func() bool { return len(w.env.Email.Sent()) == 1 }, time.Second, 10*time.Millisecond)
	guest := verifyTestGuest(t, w.env, w.receipt, w.env.Email.Sent()[0].Token)
	question := pending["questions"].([]any)[0].(map[string]any)
	w.request(http.MethodPost, w.guestURL+"/clarification-reply", map[string]any{
		"clarificationId": pending["clarificationId"],
		"answers":         []map[string]any{{"questionId": question["questionId"], "answer": "Untuk promosi bisnis."}},
	}, guest, http.StatusAccepted)
	resume := w.command("ResumeCommissionAnalysis")

	// A malformed event from the pre-reply command must not fail the resumed analysis.
	stale := w.event("clear-brief/04-analysis-completed.json", first)
	delete(stale, "commandType")
	w.publish(stale)
	w.consume()
	require.JSONEq(t, `"Queued"`, string(w.run()["status"]))

	// A malformed event from the current resume command fails the run even when payload input fields are missing.
	malformed := w.event("ambiguous-commercial-overlap/07-analysis-completed.json", resume)
	delete(malformed, "commandType")
	delete(malformed, "replyRevision")
	w.publish(malformed)
	w.consume()
	require.JSONEq(t, `"Failed"`, string(w.run()["status"]))
	var failure struct{ Code string }
	require.NoError(t, json.Unmarshal(w.run()["failure"], &failure))
	require.Equal(t, "InvalidRecommendation", failure.Code)
	w.request(http.MethodPost, w.designerURL+"/analysis", nil, w.designer, http.StatusAccepted)

	// A schema-valid terminal event with replyRevision above int32 also fails the run instead of stranding it.
	rerun := w.command("AnalyzeCommission")
	oversizedReply := w.event("ambiguous-commercial-overlap/07-analysis-completed.json", rerun)
	oversizedReply["replyRevision"] = int64(2147483648)
	w.publish(oversizedReply)
	w.consume()
	require.JSONEq(t, `"Failed"`, string(w.run()["status"]))
	var status string
	require.NoError(t, w.env.AgentPool.QueryRow(t.Context(), `SELECT status FROM public.agent_events WHERE id = $1`,
		oversizedReply["eventId"]).Scan(&status))
	require.Equal(t, "DeadLettered", status)
	w.request(http.MethodPost, w.designerURL+"/analysis", nil, w.designer, http.StatusAccepted)
}

func TestEventConsumerAcceptsSchemaValidIntegralDecimals(t *testing.T) {
	t.Parallel()
	w := newAnalysisWorkflow(t)
	command := w.command("AnalyzeCommission")
	tool := w.event("clear-brief/03-tool-call-recorded.json", command)
	tool["durationMs"] = int64(3000000000)
	tool["occurredAt"] = "0001-01-01T00:00:00Z"
	w.publish(tool)
	w.consume()
	require.Contains(t, string(w.run()["toolCalls"]), `"durationMs":3000000000`)

	event := w.event("clear-brief/04-analysis-completed.json", command)
	event["schemaVersion"] = json.RawMessage("1.0")
	event["briefVersion"] = json.RawMessage("1e0")
	event["occurredAt"] = "2027-01-04T02:00:00.1234567Z"
	revisions := event["recommendation"].(map[string]any)["revisions"].(map[string]any)
	revisions["includedRevisions"] = json.RawMessage("2.0")
	revisions["extraRevisionPrice"] = json.RawMessage("75000.0")
	quote := event["quote"].(map[string]any)
	quote["baseAmount"] = json.RawMessage("350000.0")
	quote["usageRightsAmount"] = json.RawMessage("0.0")
	quote["rushFeeAmount"] = json.RawMessage("0.0")
	quote["totalAmount"] = json.RawMessage("350000.0")
	w.publish(event)
	w.consume()
	require.JSONEq(t, `"Completed"`, string(w.run()["status"]))
	draft := w.draft()
	require.NotNil(t, draft)
	require.Contains(t, string(draft["terms"]), `"amount":350000`)
	require.Contains(t, string(draft["terms"]), `"includedRevisions":2`)
	var status string
	require.NoError(t, w.env.AgentPool.QueryRow(t.Context(), `SELECT status FROM public.agent_events WHERE id = $1`,
		event["eventId"]).Scan(&status))
	require.Equal(t, "Completed", status)
}

func TestLockedCommissionBacksOffAndLeavesOtherEventsClaimable(t *testing.T) {
	t.Parallel()
	w := newAnalysisWorkflow(t)
	other := w
	other.receipt = submitTestBrief(t, w.env, w.env.Server.URL+"/api/v1/public/designers/analysis-designer/services/poster", validBrief())
	other.designerURL = w.env.Server.URL + "/api/v1/designer" + other.receipt.CommissionURL
	blocked := w.event("clear-brief/02-analysis-started.json", w.command("AnalyzeCommission"))
	next := other.event("clear-brief/02-analysis-started.json", other.command("AnalyzeCommission"))
	next["occurredAt"] = "2027-01-04T02:00:07Z"
	w.publish(blocked)
	other.publish(next)
	tx, err := w.env.Pool.Begin(t.Context())
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(t.Context()) }()
	_, err = tx.Exec(t.Context(), `SELECT 1 FROM commissions WHERE id = $1 FOR UPDATE`, w.receipt.CommissionID)
	require.NoError(t, err)
	w.consume()
	var status string
	var attempts int
	require.NoError(t, w.env.AgentPool.QueryRow(t.Context(), `
		SELECT status, attempts FROM public.agent_events WHERE id = $1
	`, blocked["eventId"]).Scan(&status, &attempts))
	require.Equal(t, "Pending", status)
	require.Equal(t, 1, attempts)
	w.consume()
	require.JSONEq(t, `"Running"`, string(other.run()["status"]))
	require.NoError(t, tx.Rollback(t.Context()))
	_, err = w.env.Pool.Exec(t.Context(), `UPDATE public.agent_events SET available_at = clock_timestamp() WHERE id = $1`, blocked["eventId"])
	require.NoError(t, err)
	w.consume()
	require.JSONEq(t, `"Running"`, string(w.run()["status"]))
}
