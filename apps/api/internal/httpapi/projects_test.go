package httpapi_test

import (
	"encoding/json"
	"net/http"
	"strconv"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

func projectRequest[T any](t *testing.T, env *testutil.TestEnv, method, path string, body any, status int, cookie *http.Cookie) T {
	t.Helper()
	res := doJSONRequest(t, env.Client, method, env.Server.URL+"/api/v1"+path, body, cookie)
	defer func() { _ = res.Body.Close() }()
	require.Equal(t, status, res.StatusCode, "%s %s", method, path)
	var result T
	if status == http.StatusOK || status == http.StatusCreated {
		require.NoError(t, json.NewDecoder(res.Body).Decode(&result))
	}
	return result
}

func TestProjectTrackerAndOrderedMilestones(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)
	_, _ = createDesignerWithWorkspace(t, env, "other@example.test", "test-password", "other")
	other := signInDesigner(t, env, "other@example.test", "test-password")

	const tracker = "/designer/projects"
	result := projectRequest[struct{ Projects []struct{ ID uuid.UUID } }](t, env, http.MethodGet, tracker, nil, 200, designer)
	require.Len(t, result.Projects, 2)
	empty := projectRequest[struct{ Projects []struct{ ID uuid.UUID } }](t, env, http.MethodGet, tracker, nil, 200, other)
	require.NotNil(t, empty.Projects)
	require.Empty(t, empty.Projects)

	path := tracker + "/" + seed.DemoProject2ID.String()
	projectRequest[any](t, env, http.MethodGet, path, nil, 404, other)
	type milestone struct {
		ID            uuid.UUID
		Label, Status string
	}
	type project struct {
		Status     string
		Milestones []milestone
	}
	original := projectRequest[project](t, env, http.MethodGet, path, nil, 200, designer)
	require.Equal(t, "To Do", original.Status)
	require.GreaterOrEqual(t, len(original.Milestones), 2)
	milestonePath := path + "/milestones/" + original.Milestones[1].ID.String()
	change := projectRequest[milestone](t, env, http.MethodPatch, milestonePath, map[string]string{"status": "Done"}, 200, designer)
	require.Equal(t, "Done", change.Status)
	updated := projectRequest[project](t, env, http.MethodPatch, path, map[string]string{"status": "In Progress"}, 200, designer)
	require.Equal(t, "In Progress", updated.Status)
	original.Milestones[1].Status = "Done"
	require.Equal(t, original.Milestones, updated.Milestones)
	projectRequest[any](t, env, http.MethodPatch, path, map[string]string{"status": "Completed"}, 400, designer)
}

func TestProjectReviewsAndFinalDelivery(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)
	guest := demoGuest(t, env, seed.DemoProject1CommissionID)
	otherGuest := demoGuest(t, env, seed.DemoProject2CommissionID)
	path := "/designer/projects/" + seed.DemoProject1ID.String()
	portal := "/commissions/" + seed.DemoProject1CommissionID.String()

	type idResult struct{ ID uuid.UUID }
	update := projectRequest[idResult](t, env, http.MethodPost, path+"/work-versions", map[string]string{"note": "Sketch ready"}, 201, designer)
	versionPath := "/work-versions/" + update.ID.String()
	projectRequest[any](t, env, http.MethodPost, path+versionPath+"/comments", map[string]string{"body": "First sketch"}, 201, designer)
	projectRequest[any](t, env, http.MethodPost, portal+versionPath+"/comments", map[string]string{"body": "Looks good"}, 403, otherGuest)
	projectRequest[any](t, env, http.MethodPost, portal+versionPath+"/comments", map[string]string{"body": "Looks good"}, 201, guest)

	type state struct {
		Status               string
		UsedRevisions        int
		RevisionLimitReached bool
		CurrentTerms         struct{ IncludedRevisions int }
		WorkVersions         []struct{ Comments []json.RawMessage }
		FinalDelivery        idResult
	}
	before := projectRequest[state](t, env, http.MethodGet, path, nil, 200, designer)
	require.Len(t, before.WorkVersions, 1)
	require.Len(t, before.WorkVersions[0].Comments, 2)
	decide := func(decision string) state {
		review := projectRequest[idResult](t, env, http.MethodPost, path+versionPath+"/reviews", nil, 201, designer)
		request := map[string]string{"decision": decision, "note": "Feedback"}
		target := portal + "/reviews/" + review.ID.String() + "/decision"
		projectRequest[any](t, env, http.MethodPost, target, request, 401, nil)
		updated := projectRequest[state](t, env, http.MethodPost, target, request, 200, guest)
		projectRequest[any](t, env, http.MethodPost, target, request, 409, guest)
		return updated
	}
	require.Equal(t, before.UsedRevisions, decide("approve").UsedRevisions)
	for i := before.UsedRevisions + 1; i <= before.CurrentTerms.IncludedRevisions+1; i++ {
		updated := decide("requestChanges")
		require.Equal(t, i, updated.UsedRevisions)
		require.Equal(t, i >= updated.CurrentTerms.IncludedRevisions, updated.RevisionLimitReached)
	}

	file := makeValidPNG(t)
	type upload struct{ FileID uuid.UUID }
	reservation := map[string]any{"fileName": "final.png", "contentType": "image/png", "sizeBytes": len(file)}
	reserved := projectRequest[upload](t, env, http.MethodPost, path+"/uploads", reservation, 201, designer)
	final := map[string]any{"fileIds": []uuid.UUID{reserved.FileID}}
	projectRequest[any](t, env, http.MethodPost, path+"/final-delivery", final, 422, designer)
	key := env.PrivateStorage.Uploads()[0].Key
	env.PrivateStorage.PutObject(key, "image/png", make([]byte, len(file)))
	projectRequest[any](t, env, http.MethodPost, path+"/final-delivery", final, 422, designer)
	env.PrivateStorage.PutObject(key, "image/png", file)
	download := portal + "/files/" + reserved.FileID.String() + "/download"
	projectRequest[any](t, env, http.MethodGet, download, nil, 404, guest)
	submitted := projectRequest[state](t, env, http.MethodPost, path+"/final-delivery", final, 201, designer)
	require.Equal(t, "In Review", submitted.Status)
	require.Equal(t, "In Review", decide("approve").Status)
	projectRequest[any](t, env, http.MethodGet, download, nil, 404, otherGuest)
	projectRequest[any](t, env, http.MethodGet, download, nil, 200, guest)
	require.NotEqual(t, key, env.PrivateStorage.Downloads()[0])
	projectRequest[any](t, env, http.MethodPatch, path, map[string]string{"status": "To Do"}, 409, designer)

	type commissionView struct {
		Status  string
		Project state
	}
	view := projectRequest[commissionView](t, env, http.MethodGet, portal, nil, 200, guest)
	require.Equal(t, "Agreed", view.Status)
	require.Equal(t, submitted.FinalDelivery, view.Project.FinalDelivery)
	require.Equal(t, "In Review", view.Project.Status)
	accept := portal + "/final-delivery/accept"
	projectRequest[any](t, env, http.MethodPost, accept, map[string]uuid.UUID{"deliveryId": uuid.New()}, 409, guest)
	type outcome struct {
		CommissionStatus string
		Project          state
	}
	body := map[string]uuid.UUID{"deliveryId": submitted.FinalDelivery.ID}
	completed := projectRequest[outcome](t, env, http.MethodPost, accept, body, 200, guest)
	require.Equal(t, "Completed", completed.Project.Status)
	require.Equal(t, "Completed", completed.CommissionStatus)
	require.Equal(t, completed, projectRequest[outcome](t, env, http.MethodPost, accept, body, 200, guest))
	require.Equal(t, "Completed", projectRequest[commissionView](t, env, http.MethodGet, portal, nil, 200, guest).Status)
}

func TestProjectChangeOffersKeepAgreementAndApplyOnlyAcceptedTerms(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)
	guest := demoGuest(t, env, seed.DemoProject1CommissionID)
	path := "/designer/projects/" + seed.DemoProject1ID.String()
	portal := "/commissions/" + seed.DemoProject1CommissionID.String()
	offers := path + "/change-offers"
	type terms struct {
		Amount                                   int
		Scope, Currency, StartDate, DeliveryDate string
	}
	type state struct{ CurrentTerms terms }
	original := projectRequest[state](t, env, http.MethodGet, path, nil, 200, designer).CurrentTerms
	type offer struct{ ID uuid.UUID }
	var outcomes [2]*http.Response
	t.Run("concurrent offers", func(t *testing.T) {
		for i := range outcomes {
			t.Run(strconv.Itoa(i+1), func(t *testing.T) {
				t.Parallel()
				outcomes[i] = doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1"+offers, map[string]int{"amount": i + 1}, designer)
			})
		}
	})
	var first offer
	var statuses []int
	for _, outcome := range outcomes {
		require.NotNil(t, outcome)
		statuses = append(statuses, outcome.StatusCode)
		if outcome.StatusCode == http.StatusCreated {
			require.NoError(t, json.NewDecoder(outcome.Body).Decode(&first))
		}
		require.NoError(t, outcome.Body.Close())
	}
	require.ElementsMatch(t, []int{201, 409}, statuses)
	require.Equal(t, original, projectRequest[state](t, env, http.MethodGet, path, nil, 200, designer).CurrentTerms)
	decide := func(id uuid.UUID, decision string) terms {
		target := portal + "/change-offers/" + id.String() + "/decision"
		return projectRequest[state](t, env, http.MethodPost, target, map[string]string{"decision": decision}, 200, guest).CurrentTerms
	}
	require.Equal(t, original, decide(first.ID, "decline"))
	projectRequest[any](t, env, http.MethodPost, offers, map[string]string{"deliveryDate": "2000-01-01"}, 422, designer)
	accepted := projectRequest[offer](t, env, http.MethodPost, offers, map[string]any{"amount": 0, "scope": "Updated scope", "deliveryDate": "2099-06-10"}, 201, designer)
	want := original
	want.Amount, want.Scope, want.DeliveryDate = 0, "Updated scope", "2099-06-10"
	require.Equal(t, want, decide(accepted.ID, "accept"))
	var view = projectRequest[struct {
		Agreement struct{ Terms terms }
		Project   state
	}](t, env, http.MethodGet, portal, nil, 200, guest)
	require.Equal(t, original, view.Agreement.Terms)
	require.Equal(t, want, view.Project.CurrentTerms)
}

func TestWorkVersionUploadsValidateLimitsAndProjectScope(t *testing.T) {
	t.Parallel()
	env := testutil.NewTestEnv(t)
	require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))
	designer := signInDesigner(t, env, seed.DemoDesignerEmail, seed.DemoDesignerPassword)
	guest := demoGuest(t, env, seed.DemoProject1CommissionID)
	base := "/designer/projects/"
	path := base + seed.DemoProject1ID.String()
	projectRequest[any](t, env, http.MethodPost, path+"/uploads",
		map[string]any{"fileName": "archive.zip", "contentType": "application/zip", "sizeBytes": 1024}, 422, designer)
	projectRequest[any](t, env, http.MethodPost, path+"/uploads",
		map[string]any{"fileName": "huge.pdf", "contentType": "application/pdf", "sizeBytes": 10_000_001}, 422, designer)

	ids := make([]uuid.UUID, 0, 5)
	files := []struct {
		name, mime string
		data       []byte
	}{
		{"work.png", "image/png", makeValidPNG(t)},
		{"work.jpg", "image/jpeg", makeValidJPEG(t)},
		{"work.webp", "image/webp", makeValidWebP()},
		{"work.pdf", "application/pdf", []byte("%PDF-1.7\n%%EOF")},
		{"extra.png", "image/png", makeValidPNG(t)},
	}
	type upload struct{ FileID uuid.UUID }
	for i, file := range files {
		body := map[string]any{"fileName": file.name, "contentType": file.mime, "sizeBytes": len(file.data)}
		upload := projectRequest[upload](t, env, http.MethodPost, path+"/uploads", body, 201, designer)
		env.PrivateStorage.PutObject(env.PrivateStorage.Uploads()[i].Key, file.mime, file.data)
		ids = append(ids, upload.FileID)
	}
	projectRequest[any](t, env, http.MethodPost, path+"/work-versions",
		map[string]any{"fileIds": append(append([]uuid.UUID{}, ids...), uuid.New())}, 422, designer)
	projectRequest[any](t, env, http.MethodPost, path+"/work-versions",
		map[string]any{"fileIds": []uuid.UUID{ids[0], ids[0]}}, 422, designer)
	projectRequest[any](t, env, http.MethodPost, base+seed.DemoProject2ID.String()+"/work-versions",
		map[string]any{"fileIds": ids}, 422, designer)

	type workVersion struct {
		Files []struct {
			ID       uuid.UUID
			FileName string
		}
	}
	version := projectRequest[workVersion](t, env, http.MethodPost, path+"/work-versions",
		map[string]any{"fileIds": ids}, 201, designer)
	require.Len(t, version.Files, len(ids))
	for i, id := range ids {
		require.Equal(t, id, version.Files[i].ID)
		require.Equal(t, files[i].name, version.Files[i].FileName)
	}

	portal := "/commissions/" + seed.DemoProject1CommissionID.String()
	view := projectRequest[struct {
		Project struct {
			WorkVersions  []workVersion
			UsedRevisions int
		}
	}](t, env, http.MethodGet, portal, nil, 200, guest)
	require.Equal(t, []workVersion{version}, view.Project.WorkVersions)
	require.Zero(t, view.Project.UsedRevisions)
	projectRequest[any](t, env, http.MethodGet, portal+"/files/"+ids[0].String()+"/download", nil, 200, guest)
	projectRequest[any](t, env, http.MethodPost, path+"/work-versions",
		map[string]any{"fileIds": ids}, 422, designer)
}
