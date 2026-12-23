package httpapi_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

type publicServiceSummaryResponse struct {
	Slug          string `json:"slug"`
	Title         string `json:"title"`
	Description   string `json:"description"`
	StartingPrice struct {
		Amount   int64  `json:"amount"`
		Currency string `json:"currency"`
	} `json:"startingPrice"`
	EstimatedTurnaroundDays int      `json:"estimatedTurnaroundDays"`
	SampleURLs              []string `json:"sampleUrls"`
	ServiceIntakeOpen       bool     `json:"serviceIntakeOpen"`
}

type publicServiceListResponse struct {
	WorkspaceIntakeOpen bool                           `json:"workspaceIntakeOpen"`
	Services            []publicServiceSummaryResponse `json:"services"`
}

type publicServiceDetailResponse struct {
	publicServiceSummaryResponse
	WorkspaceIntakeOpen bool `json:"workspaceIntakeOpen"`
	PolicySummary       struct {
		IncludedRevisions  int    `json:"includedRevisions"`
		ExtraRevisionPrice *int64 `json:"extraRevisionPrice,omitempty"`
		Terms              string `json:"terms"`
	} `json:"policySummary"`
	BriefQuestions []struct {
		Key      string   `json:"key"`
		Prompt   string   `json:"prompt"`
		Type     string   `json:"type"`
		Required bool     `json:"required"`
		Options  []string `json:"options,omitempty"`
	} `json:"briefQuestions"`
}

func TestPublicServiceEndpoints(t *testing.T) {
	t.Parallel()

	t.Run("serves unauthenticated public catalog with live Intake, work samples, resolved policies, and excludes archived Services", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		createDesignerWithWorkspace(t, env, "pub@studio.test", "pub-secret-pw", "pub-studio")
		cookie := signInDesigner(t, env, "pub@studio.test", "pub-secret-pw")

		// Service 1: open, workspaceDefault policy, 1 attached sample + 1 pending unattached upload.
		s1Resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", map[string]any{
			"slug":                    "avatar-art",
			"title":                   "Avatar Art",
			"description":             "Stylized portrait avatar.",
			"intakeOpen":              true,
			"basePrice":               300000,
			"estimatedTurnaroundDays": 4,
			"commercialUsageFee":      map[string]any{"type": "fixed", "amount": 150000},
			"policySelection":         map[string]any{"source": "workspaceDefault"},
			"briefQuestions": []map[string]any{
				{"key": "mood", "prompt": "Preferred mood?", "type": "short_text", "required": true},
			},
		}, cookie)
		defer func() { _ = s1Resp.Body.Close() }()
		require.Equal(t, http.StatusCreated, s1Resp.StatusCode)
		var s1 serviceResponse
		require.NoError(t, json.NewDecoder(s1Resp.Body).Decode(&s1))

		pngBytes := makeValidPNG(t)

		// Upload 2 samples, attach only the first so the second remains pending and hidden.
		res1 := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+s1.ID+"/sample-uploads", map[string]any{
			"fileName": "s1.png", "contentType": "image/png", "sizeBytes": len(pngBytes),
		}, cookie)
		defer func() { _ = res1.Body.Close() }()
		require.Equal(t, http.StatusCreated, res1.StatusCode)
		var up1 presignedUploadResponse
		require.NoError(t, json.NewDecoder(res1.Body).Decode(&up1))

		res2 := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+s1.ID+"/sample-uploads", map[string]any{
			"fileName": "pending.webp", "contentType": "image/webp", "sizeBytes": len(makeValidWebP()),
		}, cookie)
		defer func() { _ = res2.Body.Close() }()
		require.Equal(t, http.StatusCreated, res2.StatusCode)

		uploads := env.Storage.Uploads()
		require.Len(t, uploads, 2)
		env.Storage.PutObject(uploads[0].Key, "image/png", pngBytes)

		attachResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+s1.ID, map[string]any{
			"sampleFileIds": []string{up1.FileID},
		}, cookie)
		defer func() { _ = attachResp.Body.Close() }()
		require.Equal(t, http.StatusOK, attachResp.StatusCode)

		// Service 2: closed per-Service intake, serviceSpecific policy (still visible publicly!).
		s2Resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", map[string]any{
			"slug":                    "mascot-pack",
			"title":                   "Mascot Pack",
			"description":             "Full mascot suite.",
			"intakeOpen":              false,
			"basePrice":               900000,
			"estimatedTurnaroundDays": 10,
			"commercialUsageFee":      map[string]any{"type": "percentage", "basisPoints": 3000},
			"policySelection": map[string]any{
				"source": "serviceSpecific",
				"policy": map[string]any{
					"includedRevisions":  4,
					"extraRevisionPrice": 200000,
					"terms":              "Service-specific terms.",
				},
			},
		}, cookie)
		defer func() { _ = s2Resp.Body.Close() }()
		require.Equal(t, http.StatusCreated, s2Resp.StatusCode)

		// Service 3: archived (must NOT appear in public list or public detail).
		s3Resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", map[string]any{
			"slug":                    "retired-service",
			"title":                   "Retired",
			"description":             "Archived offering.",
			"intakeOpen":              true,
			"basePrice":               100000,
			"estimatedTurnaroundDays": 2,
			"commercialUsageFee":      map[string]any{"type": "fixed", "amount": 50000},
			"policySelection":         map[string]any{"source": "workspaceDefault"},
		}, cookie)
		defer func() { _ = s3Resp.Body.Close() }()
		require.Equal(t, http.StatusCreated, s3Resp.StatusCode)
		var s3 serviceResponse
		require.NoError(t, json.NewDecoder(s3Resp.Body).Decode(&s3))

		archResp := doJSONRequest(t, env.Client, http.MethodDelete, env.Server.URL+"/api/v1/designer/services/"+s3.ID, nil, cookie)
		defer func() { _ = archResp.Body.Close() }()
		require.Equal(t, http.StatusNoContent, archResp.StatusCode)

		// Unauthenticated public list returns s1 and s2, excludes s3, and contains no private fields.
		pubListResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/public/designers/pub-studio/services", nil)
		defer func() { _ = pubListResp.Body.Close() }()
		require.Equal(t, http.StatusOK, pubListResp.StatusCode)

		var rawList map[string]any
		require.NoError(t, json.NewDecoder(pubListResp.Body).Decode(&rawList))
		assert.Equal(t, map[string]bool{"workspaceIntakeOpen": true, "services": true}, keysOf(rawList))

		rawListBytes, err := json.Marshal(rawList)
		require.NoError(t, err)
		var pubList publicServiceListResponse
		require.NoError(t, json.Unmarshal(rawListBytes, &pubList))
		assert.True(t, pubList.WorkspaceIntakeOpen)
		require.Len(t, pubList.Services, 2)
		assert.Equal(t, "avatar-art", pubList.Services[0].Slug)
		assert.Equal(t, int64(300000), pubList.Services[0].StartingPrice.Amount)
		assert.Equal(t, "IDR", pubList.Services[0].StartingPrice.Currency)
		assert.Equal(t, 4, pubList.Services[0].EstimatedTurnaroundDays)
		assert.True(t, pubList.Services[0].ServiceIntakeOpen)
		assert.Len(t, pubList.Services[0].SampleURLs, 1, "only attached public samples should appear")
		assert.Equal(t, "mascot-pack", pubList.Services[1].Slug)
		assert.False(t, pubList.Services[1].ServiceIntakeOpen)
		assert.Empty(t, pubList.Services[1].SampleURLs)

		// Unauthenticated public detail for workspaceDefault Service resolves Workspace default policy.
		d1Resp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/public/designers/pub-studio/services/avatar-art", nil)
		defer func() { _ = d1Resp.Body.Close() }()
		require.Equal(t, http.StatusOK, d1Resp.StatusCode)
		var d1 publicServiceDetailResponse
		require.NoError(t, json.NewDecoder(d1Resp.Body).Decode(&d1))
		assert.True(t, d1.WorkspaceIntakeOpen)
		assert.Equal(t, 2, d1.PolicySummary.IncludedRevisions)
		require.NotNil(t, d1.PolicySummary.ExtraRevisionPrice)
		assert.Equal(t, int64(50000), *d1.PolicySummary.ExtraRevisionPrice)
		assert.Equal(t, "Standard terms", d1.PolicySummary.Terms)
		require.Len(t, d1.BriefQuestions, 1)
		assert.Equal(t, "mood", d1.BriefQuestions[0].Key)

		// Unauthenticated public detail for serviceSpecific Service uses its own policy even when Intake is closed.
		d2Resp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/public/designers/pub-studio/services/mascot-pack", nil)
		defer func() { _ = d2Resp.Body.Close() }()
		require.Equal(t, http.StatusOK, d2Resp.StatusCode)
		var d2 publicServiceDetailResponse
		require.NoError(t, json.NewDecoder(d2Resp.Body).Decode(&d2))
		assert.False(t, d2.ServiceIntakeOpen)
		assert.Equal(t, 4, d2.PolicySummary.IncludedRevisions)
		require.NotNil(t, d2.PolicySummary.ExtraRevisionPrice)
		assert.Equal(t, int64(200000), *d2.PolicySummary.ExtraRevisionPrice)
		assert.Equal(t, "Service-specific terms.", d2.PolicySummary.Terms)

		// Toggling global Intake closed updates live public responses immediately.
		closeGlobal := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/workspace", map[string]any{
			"intakeOpen": false,
		}, cookie)
		defer func() { _ = closeGlobal.Body.Close() }()
		require.Equal(t, http.StatusOK, closeGlobal.StatusCode)

		afterClose := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/public/designers/pub-studio/services/avatar-art", nil)
		defer func() { _ = afterClose.Body.Close() }()
		require.Equal(t, http.StatusOK, afterClose.StatusCode)
		var d1After publicServiceDetailResponse
		require.NoError(t, json.NewDecoder(afterClose.Body).Decode(&d1After))
		assert.False(t, d1After.WorkspaceIntakeOpen)
		assert.True(t, d1After.ServiceIntakeOpen)

		// Archived Service and unknown designer/service slugs return 404.
		for _, path := range []string{
			"/api/v1/public/designers/pub-studio/services/retired-service",
			"/api/v1/public/designers/pub-studio/services/does-not-exist",
			"/api/v1/public/designers/nobody-studio/services",
			"/api/v1/public/designers/nobody-studio/services/avatar-art",
		} {
			resp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+path, nil)
			_ = resp.Body.Close()
			assert.Equal(t, http.StatusNotFound, resp.StatusCode, "path %s should return 404", path)
		}
	})

	t.Run("serves seeded demo studio public catalog without login", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		require.NoError(t, seed.SeedDemo(t.Context(), env.Pool, seed.Options{}))

		resp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/public/designers/"+seed.DemoDesignerSlug+"/services", nil)
		defer func() { _ = resp.Body.Close() }()
		require.Equal(t, http.StatusOK, resp.StatusCode)
		var list publicServiceListResponse
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&list))
		assert.True(t, list.WorkspaceIntakeOpen)
		assert.Len(t, list.Services, 3)
	})
}

func keysOf(m map[string]any) map[string]bool {
	out := make(map[string]bool, len(m))
	for k := range m {
		out[k] = true
	}
	return out
}
