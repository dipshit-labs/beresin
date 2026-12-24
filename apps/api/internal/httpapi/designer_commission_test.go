package httpapi_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

func TestDesignerCommissionShowsSavedDraftAndClarification(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)
	read := func(id uuid.UUID) map[string]json.RawMessage {
		resp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/commissions/"+id.String(), nil, designer)
		defer func() { _ = resp.Body.Close() }()
		require.Equal(t, http.StatusOK, resp.StatusCode)
		var detail map[string]json.RawMessage
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&detail))
		return detail
	}

	clear := read(seed.DemoClearCommissionID)
	require.NotContains(t, clear, "clarification")
	var draft struct {
		Revision      int
		ValidityHours int
		Terms         json.RawMessage
		AISnapshot    json.RawMessage
	}
	require.NoError(t, json.Unmarshal(clear["draft"], &draft))
	require.Equal(t, 1, draft.Revision)
	require.Equal(t, 72, draft.ValidityHours)
	var terms, snapshot json.RawMessage
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		SELECT terms, ai_snapshot FROM drafts WHERE commission_id = $1
	`, seed.DemoClearCommissionID).Scan(&terms, &snapshot))
	require.JSONEq(t, string(terms), string(draft.Terms))
	require.JSONEq(t, string(snapshot), string(draft.AISnapshot))
	_, err := env.Pool.Exec(t.Context(), `
		UPDATE drafts SET ai_snapshot = NULL, ai_snapshot_run_id = NULL WHERE commission_id = $1
	`, seed.DemoClearCommissionID)
	require.NoError(t, err)
	var manual map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(read(seed.DemoClearCommissionID)["draft"], &manual))
	require.NotContains(t, manual, "aiSnapshot")
	require.JSONEq(t, string(terms), string(manual["terms"]))

	ambiguous := read(seed.DemoAmbiguousCommissionID)
	require.NotContains(t, ambiguous, "draft")
	var pending map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(ambiguous["clarification"], &pending))
	require.JSONEq(t, `"Pending"`, string(pending["status"]))
	require.NotContains(t, pending, "answers")
	var questions json.RawMessage
	require.NoError(t, env.Pool.QueryRow(t.Context(), `
		SELECT questions FROM clarifications WHERE id = $1
	`, seed.DemoAmbiguousClarificationID).Scan(&questions))
	require.JSONEq(t, string(questions), string(pending["questions"]))

	_, err = env.Pool.Exec(t.Context(), `
		UPDATE clarifications SET status = 'Answered', answered_at = now(), reply_revision = 1,
		    answers = jsonb_build_array(jsonb_build_object('questionId', $2::uuid, 'answer', 'Personal use'))
		WHERE id = $1
	`, seed.DemoAmbiguousClarificationID, seed.DemoAmbiguousQuestionID)
	require.NoError(t, err)
	var answered map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(read(seed.DemoAmbiguousCommissionID)["clarification"], &answered))
	require.JSONEq(t, `"Answered"`, string(answered["status"]))
	require.Contains(t, answered, "answeredAt")
	require.JSONEq(t, fmt.Sprintf(`[{"questionId":%q,"answer":"Personal use"}]`, seed.DemoAmbiguousQuestionID), string(answered["answers"]))
}
