package httpapi_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

func demoGuest(t *testing.T, env *testutil.TestEnv, id uuid.UUID) *http.Cookie {
	t.Helper()
	receipt := briefReceipt{CommissionID: id, CommissionURL: "/commissions/" + id.String()}
	resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1"+receipt.CommissionURL+"/verification-resend", nil)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusAccepted, resp.StatusCode)
	var verification struct{ DemoVerificationURL string }
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&verification))
	link, err := url.Parse(verification.DemoVerificationURL)
	require.NoError(t, err)
	query, err := url.ParseQuery(link.Fragment)
	require.NoError(t, err)
	return verifyTestGuest(t, env, receipt, query.Get("token"))
}

func TestProposalAcceptanceIsAtomicWithReplacement(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)
	id := seed.DemoClearCommissionID
	guest := demoGuest(t, env, id)
	api := env.Server.URL + "/api/v1"
	sendURL := api + "/designer/commissions/" + id.String() + "/proposal-versions"
	guestURL := api + "/commissions/" + id.String()
	payload := map[string]any{"draftRevision": 1, "confirmOverCapacity": true}
	type decisionResponse struct {
		status int
		body   []byte
	}
	postDecision := func(t *testing.T, target string, body any, cookie *http.Cookie) decisionResponse {
		t.Helper()
		resp := doJSONRequest(t, env.Client, http.MethodPost, target, body, cookie)
		defer func() { _ = resp.Body.Close() }()
		raw, err := io.ReadAll(resp.Body)
		require.NoError(t, err)
		return decisionResponse{status: resp.StatusCode, body: raw}
	}
	readID := func(resp decisionResponse, status int) uuid.UUID {
		require.Equal(t, status, resp.status)
		var version struct{ ID uuid.UUID }
		require.NoError(t, json.Unmarshal(resp.body, &version))
		require.NotEqual(t, uuid.Nil, version.ID)
		return version.ID
	}
	first := readID(postDecision(t, sendURL, payload, designer), http.StatusCreated)
	acceptURL := func(version uuid.UUID) string {
		return guestURL + "/proposal-versions/" + version.String() + "/accept"
	}
	start := make(chan struct{})
	var accepted, sent decisionResponse
	t.Run("competing decisions", func(t *testing.T) {
		t.Run("accept", func(t *testing.T) {
			t.Parallel()
			<-start
			accepted = postDecision(t, acceptURL(first), nil, guest)
		})
		t.Run("send", func(t *testing.T) {
			t.Parallel()
			<-start
			sent = postDecision(t, sendURL, payload, designer)
		})
		close(start)
	})
	winningVersion := first
	if accepted.status == http.StatusOK {
		require.Equal(t, http.StatusConflict, sent.status)
	} else {
		require.Equal(t, http.StatusConflict, accepted.status)
		winningVersion = readID(sent, http.StatusCreated)
		accepted = postDecision(t, acceptURL(winningVersion), nil, guest)
	}
	readOutcome := func(resp decisionResponse) []byte {
		require.Equal(t, http.StatusOK, resp.status)
		var outcome struct {
			Agreement struct{ ID, ProposalVersionID uuid.UUID }
			Project   struct {
				ID         uuid.UUID
				Status     string
				Milestones []struct{ Label string }
			}
		}
		require.NoError(t, json.Unmarshal(resp.body, &outcome))
		require.Equal(t, winningVersion, outcome.Agreement.ProposalVersionID)
		require.NotEqual(t, uuid.Nil, outcome.Agreement.ID)
		require.NotEqual(t, uuid.Nil, outcome.Project.ID)
		require.Equal(t, "To Do", outcome.Project.Status)
		var labels []string
		for _, milestone := range outcome.Project.Milestones {
			labels = append(labels, milestone.Label)
		}
		require.Equal(t, []string{"Sketsa", "Pewarnaan", "Penyerahan"}, labels)
		return resp.body
	}
	outcome := readOutcome(accepted)
	require.JSONEq(t, string(outcome), string(readOutcome(postDecision(t, acceptURL(winningVersion), nil, guest))))
}

func TestProposalDeclineAndExpiryReleaseHold(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{ReferenceTime: time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)}))
	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)
	id := seed.DemoClearCommissionID
	guest := demoGuest(t, env, id)
	api := env.Server.URL + "/api/v1"
	designerURL := api + "/designer/commissions/" + id.String()
	guestURL := api + "/commissions/" + id.String()
	request := func(method, target string, body any, cookie *http.Cookie, want int) map[string]json.RawMessage {
		t.Helper()
		resp := doJSONRequest(t, env.Client, method, target, body, cookie)
		defer func() { _ = resp.Body.Close() }()
		require.Equal(t, want, resp.StatusCode)
		var data map[string]json.RawMessage
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&data))
		return data
	}
	send := func(revision int, confirmed bool) uuid.UUID {
		data := request(http.MethodPost, designerURL+"/proposal-versions",
			map[string]any{"draftRevision": revision, "confirmOverCapacity": confirmed}, designer, http.StatusCreated)
		var id uuid.UUID
		require.NoError(t, json.Unmarshal(data["id"], &id))
		return id
	}
	first := send(1, false)
	view := request(http.MethodGet, guestURL, nil, guest, http.StatusOK)
	require.Contains(t, view, "activeProposalVersion")
	require.NotContains(t, view, "draft")
	require.NotContains(t, view, "hold")
	declined := request(http.MethodPost, guestURL+"/proposal-versions/"+first.String()+"/decline",
		map[string]string{"decision": "RequestChanges", "note": "Mohon ubah tenggat."}, guest, http.StatusOK)
	require.JSONEq(t, `"Declined"`, string(declined["status"]))
	inbox := request(http.MethodGet, api+"/designer/inbox", nil, designer, http.StatusOK)
	require.Contains(t, string(inbox["items"]), "Mohon ubah tenggat.")
	detail := request(http.MethodGet, designerURL, nil, designer, http.StatusOK)
	var hold struct {
		ID     uuid.UUID
		Status string
	}
	require.NoError(t, json.Unmarshal(detail["hold"], &hold))
	require.Equal(t, "Released", hold.Status)

	var draft struct{ Terms map[string]any }
	require.NoError(t, json.Unmarshal(detail["draft"], &draft))
	overflowTerms := map[string]any{"currency": "IDR", "includedRevisions": int64(2147483648)}
	overflow := request(http.MethodPut, designerURL+"/draft", map[string]any{"draftRevision": 1, "terms": overflowTerms}, designer, http.StatusUnprocessableEntity)
	require.Contains(t, string(overflow["errors"]), "/terms/includedRevisions")
	draft.Terms["startDate"] = "2027-01-05"
	draft.Terms["deliveryDate"] = "2027-01-08"
	request(http.MethodPut, designerURL+"/draft", map[string]any{"draftRevision": 1, "terms": draft.Terms}, designer, http.StatusOK)
	request(http.MethodPatch, api+"/designer/workspace", map[string]int{"capacitySoftLimit": 1}, designer, http.StatusOK)
	conflict := request(http.MethodPost, designerURL+"/proposal-versions", map[string]int{"draftRevision": 2}, designer, http.StatusConflict)
	require.JSONEq(t, `"capacity_confirmation_required"`, string(conflict["code"]))
	require.JSONEq(t, `{"overlappingProjects":2,"overlappingHolds":0,"softLimit":1}`, string(conflict["capacity"]))
	second := send(2, true)
	_, err := env.Pool.Exec(t.Context(), `
		UPDATE proposal_versions SET sent_at = clock_timestamp() - interval '2 hours',
		    expires_at = clock_timestamp() - interval '1 hour' WHERE id = $1
	`, second)
	require.NoError(t, err)
	request(http.MethodPost, guestURL+"/proposal-versions/"+second.String()+"/accept", nil, guest, http.StatusConflict)
	view = request(http.MethodGet, guestURL, nil, guest, http.StatusOK)
	require.NotContains(t, view, "activeProposalVersion")
	require.JSONEq(t, `"Open"`, string(view["status"]))
	detail = request(http.MethodGet, designerURL, nil, designer, http.StatusOK)
	var released struct {
		ID     uuid.UUID
		Status string
	}
	require.NoError(t, json.Unmarshal(detail["hold"], &released))
	require.Equal(t, hold.ID, released.ID)
	require.Equal(t, "Released", released.Status)
	require.Contains(t, string(detail["proposalVersions"]), "Expired")

	third := send(2, true)
	_, err = env.Pool.Exec(t.Context(), `
		UPDATE proposal_versions SET sent_at = $2, expires_at = $3 WHERE id = $1
	`, third, time.Now().Add(-2*time.Hour), time.Now().Add(-time.Hour))
	require.NoError(t, err)
	require.NoError(t, commission.NewStore(env.Pool, nil).SweepExpiredProposals(t.Context()))
	var status string
	require.NoError(t, env.Pool.QueryRow(t.Context(), `SELECT status FROM proposal_versions WHERE id = $1`, third).Scan(&status))
	require.Equal(t, "Expired", status)
}
