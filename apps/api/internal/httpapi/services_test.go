package httpapi_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

type feeResponse struct {
	Type        string `json:"type"`
	Amount      *int64 `json:"amount,omitempty"`
	BasisPoints *int   `json:"basisPoints,omitempty"`
}

type serviceResponse struct {
	ID                      string       `json:"id"`
	Slug                    string       `json:"slug"`
	Title                   string       `json:"title"`
	Description             string       `json:"description"`
	IntakeOpen              bool         `json:"intakeOpen"`
	BasePrice               int64        `json:"basePrice"`
	EstimatedTurnaroundDays int          `json:"estimatedTurnaroundDays"`
	Currency                string       `json:"currency"`
	CommercialUsageFee      feeResponse  `json:"commercialUsageFee"`
	RushFee                 *feeResponse `json:"rushFee"`
	AddOns                  []struct {
		Key   string `json:"key"`
		Label string `json:"label"`
		Price int64  `json:"price"`
	} `json:"addOns"`
	PolicySelection struct {
		Source string `json:"source"`
		Policy *struct {
			IncludedRevisions  int    `json:"includedRevisions"`
			ExtraRevisionPrice *int64 `json:"extraRevisionPrice,omitempty"`
			Terms              string `json:"terms"`
		} `json:"policy,omitempty"`
	} `json:"policySelection"`
	DefaultMilestoneLabels []string `json:"defaultMilestoneLabels"`
	BriefQuestions         []struct {
		Key      string   `json:"key"`
		Prompt   string   `json:"prompt"`
		Type     string   `json:"type"`
		Required bool     `json:"required"`
		Options  []string `json:"options,omitempty"`
	} `json:"briefQuestions"`
	Samples []struct {
		ID          string `json:"id"`
		FileName    string `json:"fileName"`
		ContentType string `json:"contentType"`
		SizeBytes   int64  `json:"sizeBytes"`
		URL         string `json:"url"`
	} `json:"samples"`
	ArchivedAt *string `json:"archivedAt"`
}

func TestServiceCatalogCRUDEndpoints(t *testing.T) {
	t.Parallel()

	t.Run("creates, lists, reads, updates, and idempotently archives Services with full pricing, policy, add-ons, milestones, and brief questions", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		createDesignerWithWorkspace(t, env, "maya@studio.test", "maya-secret-pw", "maya-studio")
		cookie := signInDesigner(t, env, "maya@studio.test", "maya-secret-pw")

		// Empty list initially (must be [] not null).
		listResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/services", nil, cookie)
		defer func() { _ = listResp.Body.Close() }()
		require.Equal(t, http.StatusOK, listResp.StatusCode)
		var emptyList struct {
			Services []serviceResponse `json:"services"`
		}
		require.NoError(t, json.NewDecoder(listResp.Body).Decode(&emptyList))
		require.NotNil(t, emptyList.Services)
		assert.Empty(t, emptyList.Services)

		// Create minimal Service (workspaceDefault policy, omitted optional arrays, omitted rushFee).
		createMinResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", map[string]any{
			"slug":                    "simple-portrait",
			"title":                   "Simple Portrait",
			"description":             "Bust portrait illustration.",
			"intakeOpen":              true,
			"basePrice":               250000,
			"estimatedTurnaroundDays": 4,
			"commercialUsageFee": map[string]any{
				"type":   "fixed",
				"amount": 150000,
			},
			"policySelection": map[string]any{
				"source": "workspaceDefault",
			},
		}, cookie)
		defer func() { _ = createMinResp.Body.Close() }()
		require.Equal(t, http.StatusCreated, createMinResp.StatusCode)
		var svcMin serviceResponse
		require.NoError(t, json.NewDecoder(createMinResp.Body).Decode(&svcMin))
		assert.NotEmpty(t, svcMin.ID)
		assert.Equal(t, "simple-portrait", svcMin.Slug)
		assert.Equal(t, "IDR", svcMin.Currency)
		assert.Equal(t, "fixed", svcMin.CommercialUsageFee.Type)
		require.NotNil(t, svcMin.CommercialUsageFee.Amount)
		assert.Equal(t, int64(150000), *svcMin.CommercialUsageFee.Amount)
		assert.Nil(t, svcMin.RushFee)
		assert.Equal(t, "workspaceDefault", svcMin.PolicySelection.Source)
		assert.Nil(t, svcMin.PolicySelection.Policy)
		assert.Empty(t, svcMin.AddOns)
		assert.Empty(t, svcMin.DefaultMilestoneLabels)
		assert.Empty(t, svcMin.BriefQuestions)
		assert.Empty(t, svcMin.Samples)
		assert.Nil(t, svcMin.ArchivedAt)

		// Create full-featured Service (serviceSpecific policy, percentage fees, add-ons, milestones, 3 brief questions).
		createFullResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", map[string]any{
			"slug":                    "brand-mascot",
			"title":                   "Brand Mascot",
			"description":             "Custom mascot illustration for SMEs.",
			"intakeOpen":              false,
			"basePrice":               800000,
			"estimatedTurnaroundDays": 10,
			"commercialUsageFee": map[string]any{
				"type":        "percentage",
				"basisPoints": 3500,
			},
			"rushFee": map[string]any{
				"type":        "percentage",
				"basisPoints": 2000,
			},
			"addOns": []map[string]any{
				{"key": "source-file", "label": "Layered PSD/AI file", "price": 200000},
				{"key": "extra-pose", "label": "Additional character pose", "price": 300000},
			},
			"policySelection": map[string]any{
				"source": "serviceSpecific",
				"policy": map[string]any{
					"includedRevisions":  3,
					"extraRevisionPrice": 100000,
					"terms":              "Commercial channel scope required before Proposal.",
				},
			},
			"defaultMilestoneLabels": []string{"Concept", "Sketch", "Color", "Delivery"},
			"briefQuestions": []map[string]any{
				{"key": "brand-name", "prompt": "What is your brand name?", "type": "short_text", "required": true},
				{"key": "visual-notes", "prompt": "Describe mood and references", "type": "long_text", "required": false},
				{"key": "usage-channel", "prompt": "Primary usage channel?", "type": "single_choice", "required": true, "options": []string{"Social media", "Packaging", "Both"}},
			},
		}, cookie)
		defer func() { _ = createFullResp.Body.Close() }()
		require.Equal(t, http.StatusCreated, createFullResp.StatusCode)
		var svcFull serviceResponse
		require.NoError(t, json.NewDecoder(createFullResp.Body).Decode(&svcFull))
		assert.False(t, svcFull.IntakeOpen)
		assert.Equal(t, "percentage", svcFull.CommercialUsageFee.Type)
		require.NotNil(t, svcFull.CommercialUsageFee.BasisPoints)
		assert.Equal(t, 3500, *svcFull.CommercialUsageFee.BasisPoints)
		require.NotNil(t, svcFull.RushFee)
		assert.Equal(t, "percentage", svcFull.RushFee.Type)
		require.NotNil(t, svcFull.RushFee.BasisPoints)
		assert.Equal(t, 2000, *svcFull.RushFee.BasisPoints)
		assert.Len(t, svcFull.AddOns, 2)
		assert.Equal(t, "source-file", svcFull.AddOns[0].Key)
		assert.Equal(t, "extra-pose", svcFull.AddOns[1].Key)
		assert.Equal(t, "serviceSpecific", svcFull.PolicySelection.Source)
		require.NotNil(t, svcFull.PolicySelection.Policy)
		assert.Equal(t, 3, svcFull.PolicySelection.Policy.IncludedRevisions)
		require.NotNil(t, svcFull.PolicySelection.Policy.ExtraRevisionPrice)
		assert.Equal(t, int64(100000), *svcFull.PolicySelection.Policy.ExtraRevisionPrice)
		assert.Equal(t, []string{"Concept", "Sketch", "Color", "Delivery"}, svcFull.DefaultMilestoneLabels)
		require.Len(t, svcFull.BriefQuestions, 3)
		assert.Equal(t, []string{"Social media", "Packaging", "Both"}, svcFull.BriefQuestions[2].Options)

		// Patch svcFull: toggle intakeOpen, disable rushFee (null), switch to workspaceDefault, replace addOns & questions.
		patchResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svcFull.ID, map[string]any{
			"intakeOpen": true,
			"rushFee":    nil,
			"addOns": []map[string]any{
				{"key": "social-pack", "label": "Social media pack", "price": 150000},
			},
			"policySelection": map[string]any{
				"source": "workspaceDefault",
			},
			"briefQuestions": []map[string]any{
				{"key": "brand-story", "prompt": "Tell us about your brand", "type": "long_text", "required": true},
			},
		}, cookie)
		defer func() { _ = patchResp.Body.Close() }()
		require.Equal(t, http.StatusOK, patchResp.StatusCode)
		var patched serviceResponse
		require.NoError(t, json.NewDecoder(patchResp.Body).Decode(&patched))
		assert.True(t, patched.IntakeOpen)
		assert.Nil(t, patched.RushFee)
		assert.Equal(t, "workspaceDefault", patched.PolicySelection.Source)
		assert.Nil(t, patched.PolicySelection.Policy)
		require.Len(t, patched.AddOns, 1)
		assert.Equal(t, "social-pack", patched.AddOns[0].Key)
		require.Len(t, patched.BriefQuestions, 1)
		assert.Equal(t, "brand-story", patched.BriefQuestions[0].Key)
		// Unchanged fields stay intact.
		assert.Equal(t, "Brand Mascot", patched.Title)
		assert.Equal(t, []string{"Concept", "Sketch", "Color", "Delivery"}, patched.DefaultMilestoneLabels)

		// Archive svcMin (204), read back (still readable with archivedAt set), repeat archive (idempotent 204).
		del1 := doJSONRequest(t, env.Client, http.MethodDelete, env.Server.URL+"/api/v1/designer/services/"+svcMin.ID, nil, cookie)
		defer func() { _ = del1.Body.Close() }()
		require.Equal(t, http.StatusNoContent, del1.StatusCode)

		getArchived := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/services/"+svcMin.ID, nil, cookie)
		defer func() { _ = getArchived.Body.Close() }()
		require.Equal(t, http.StatusOK, getArchived.StatusCode)
		var archivedSvc serviceResponse
		require.NoError(t, json.NewDecoder(getArchived.Body).Decode(&archivedSvc))
		require.NotNil(t, archivedSvc.ArchivedAt)
		firstArchivedAt := *archivedSvc.ArchivedAt

		del2 := doJSONRequest(t, env.Client, http.MethodDelete, env.Server.URL+"/api/v1/designer/services/"+svcMin.ID, nil, cookie)
		defer func() { _ = del2.Body.Close() }()
		require.Equal(t, http.StatusNoContent, del2.StatusCode)

		getArchived2 := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/services/"+svcMin.ID, nil, cookie)
		defer func() { _ = getArchived2.Body.Close() }()
		require.Equal(t, http.StatusOK, getArchived2.StatusCode)
		var archivedSvc2 serviceResponse
		require.NoError(t, json.NewDecoder(getArchived2.Body).Decode(&archivedSvc2))
		require.NotNil(t, archivedSvc2.ArchivedAt)
		assert.Equal(t, firstArchivedAt, *archivedSvc2.ArchivedAt)

		// Updating an archived Service must fail with 409 Conflict.
		patchArchived := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svcMin.ID, map[string]any{
			"title": "Cannot Edit Archived",
		}, cookie)
		defer func() { _ = patchArchived.Body.Close() }()
		require.Equal(t, http.StatusConflict, patchArchived.StatusCode)
		decodeProblem(t, patchArchived)

		// List includes both active and archived Services.
		listAll := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/services", nil, cookie)
		defer func() { _ = listAll.Body.Close() }()
		require.Equal(t, http.StatusOK, listAll.StatusCode)
		var all struct {
			Services []serviceResponse `json:"services"`
		}
		require.NoError(t, json.NewDecoder(listAll.Body).Decode(&all))
		assert.Len(t, all.Services, 2)
	})

	t.Run("enforces Workspace ownership and per-Workspace slug uniqueness", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)

		createDesignerWithWorkspace(t, env, "d1@studio.test", "d1-secret-pw", "d1-studio")
		createDesignerWithWorkspace(t, env, "d2@studio.test", "d2-secret-pw", "d2-studio")
		cookie1 := signInDesigner(t, env, "d1@studio.test", "d1-secret-pw")
		cookie2 := signInDesigner(t, env, "d2@studio.test", "d2-secret-pw")

		payload := map[string]any{
			"slug":                    "shared-slug",
			"title":                   "Shared Slug Service",
			"description":             "Owned by designer.",
			"intakeOpen":              true,
			"basePrice":               100000,
			"estimatedTurnaroundDays": 3,
			"commercialUsageFee":      map[string]any{"type": "fixed", "amount": 50000},
			"policySelection":         map[string]any{"source": "workspaceDefault"},
		}

		// Designer 1 creates service.
		c1 := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", payload, cookie1)
		defer func() { _ = c1.Body.Close() }()
		require.Equal(t, http.StatusCreated, c1.StatusCode)
		var svc1 serviceResponse
		require.NoError(t, json.NewDecoder(c1.Body).Decode(&svc1))

		// Duplicate slug in same Workspace fails with 409.
		dup1 := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", payload, cookie1)
		defer func() { _ = dup1.Body.Close() }()
		require.Equal(t, http.StatusConflict, dup1.StatusCode)
		decodeProblem(t, dup1)

		// Same slug in Designer 2's Workspace succeeds with 201.
		c2 := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", payload, cookie2)
		defer func() { _ = c2.Body.Close() }()
		require.Equal(t, http.StatusCreated, c2.StatusCode)

		// Designer 2 cannot GET, PATCH, or DELETE Designer 1's Service (all 404).
		for _, method := range []string{http.MethodGet, http.MethodPatch, http.MethodDelete} {
			var body any
			if method == http.MethodPatch {
				body = map[string]any{"title": "Hijacked"}
			}
			resp := doJSONRequest(t, env.Client, method, env.Server.URL+"/api/v1/designer/services/"+svc1.ID, body, cookie2)
			_ = resp.Body.Close()
			assert.Equal(t, http.StatusNotFound, resp.StatusCode, "method %s must reject cross-Workspace access", method)
		}

		// Designer 2's list only contains Designer 2's Service.
		l2 := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/services", nil, cookie2)
		defer func() { _ = l2.Body.Close() }()
		require.Equal(t, http.StatusOK, l2.StatusCode)
		var list2 struct {
			Services []serviceResponse `json:"services"`
		}
		require.NoError(t, json.NewDecoder(l2.Body).Decode(&list2))
		require.Len(t, list2.Services, 1)
		assert.NotEqual(t, svc1.ID, list2.Services[0].ID)
	})

	t.Run("rejects invalid Service creation payloads with 422", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		createDesignerWithWorkspace(t, env, "v@studio.test", "v-secret-pw", "v-studio")
		cookie := signInDesigner(t, env, "v@studio.test", "v-secret-pw")

		base := func() map[string]any {
			return map[string]any{
				"slug":                    "valid-slug",
				"title":                   "Valid",
				"description":             "Valid desc",
				"intakeOpen":              true,
				"basePrice":               100000,
				"estimatedTurnaroundDays": 3,
				"commercialUsageFee":      map[string]any{"type": "fixed", "amount": 50000},
				"policySelection":         map[string]any{"source": "workspaceDefault"},
			}
		}

		cases := []struct {
			name   string
			mutate func(m map[string]any)
		}{
			{
				name:   "invalid slug uppercase",
				mutate: func(m map[string]any) { m["slug"] = "Bad_Slug" },
			},
			{
				name:   "zero turnaround days",
				mutate: func(m map[string]any) { m["estimatedTurnaroundDays"] = 0 },
			},
			{
				name:   "negative basePrice",
				mutate: func(m map[string]any) { m["basePrice"] = -1 },
			},
			{
				name: "fixed fee with basisPoints",
				mutate: func(m map[string]any) {
					m["commercialUsageFee"] = map[string]any{"type": "fixed", "basisPoints": 1000}
				},
			},
			{
				name: "percentage fee with amount",
				mutate: func(m map[string]any) {
					m["commercialUsageFee"] = map[string]any{"type": "percentage", "amount": 1000}
				},
			},
			{
				name: "workspaceDefault with policy object",
				mutate: func(m map[string]any) {
					m["policySelection"] = map[string]any{
						"source": "workspaceDefault",
						"policy": map[string]any{"includedRevisions": 1, "terms": "x"},
					}
				},
			},
			{
				name: "serviceSpecific missing policy object",
				mutate: func(m map[string]any) {
					m["policySelection"] = map[string]any{"source": "serviceSpecific"}
				},
			},
			{
				name: "duplicate add-on keys",
				mutate: func(m map[string]any) {
					m["addOns"] = []map[string]any{
						{"key": "dup", "label": "One", "price": 10},
						{"key": "dup", "label": "Two", "price": 20},
					}
				},
			},
			{
				name: "more than 3 brief questions",
				mutate: func(m map[string]any) {
					m["briefQuestions"] = []map[string]any{
						{"key": "q1", "prompt": "Q1", "type": "short_text", "required": false},
						{"key": "q2", "prompt": "Q2", "type": "short_text", "required": false},
						{"key": "q3", "prompt": "Q3", "type": "short_text", "required": false},
						{"key": "q4", "prompt": "Q4", "type": "short_text", "required": false},
					}
				},
			},
			{
				name: "duplicate brief question keys",
				mutate: func(m map[string]any) {
					m["briefQuestions"] = []map[string]any{
						{"key": "q1", "prompt": "Q1", "type": "short_text", "required": false},
						{"key": "q1", "prompt": "Q2", "type": "long_text", "required": false},
					}
				},
			},
			{
				name: "single_choice with fewer than 2 options",
				mutate: func(m map[string]any) {
					m["briefQuestions"] = []map[string]any{
						{"key": "q1", "prompt": "Q1", "type": "single_choice", "required": true, "options": []string{"Only one"}},
					}
				},
			},
			{
				name: "single_choice with duplicate options",
				mutate: func(m map[string]any) {
					m["briefQuestions"] = []map[string]any{
						{"key": "q1", "prompt": "Q1", "type": "single_choice", "required": true, "options": []string{"Same", "Same"}},
					}
				},
			},
			{
				name: "short_text with options supplied",
				mutate: func(m map[string]any) {
					m["briefQuestions"] = []map[string]any{
						{"key": "q1", "prompt": "Q1", "type": "short_text", "required": false, "options": []string{"A", "B"}},
					}
				},
			},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				payload := base()
				tc.mutate(payload)
				resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", payload, cookie)
				defer func() { _ = resp.Body.Close() }()
				require.Equal(t, http.StatusUnprocessableEntity, resp.StatusCode)
				decodeProblem(t, resp)
			})
		}

		// workspaceDefault with empty policy object must point at /policySelection/policy, not nested fields.
		wsDefaultWithEmptyPolicy := base()
		wsDefaultWithEmptyPolicy["policySelection"] = map[string]any{"source": "workspaceDefault", "policy": map[string]any{}}
		pResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", wsDefaultWithEmptyPolicy, cookie)
		defer func() { _ = pResp.Body.Close() }()
		require.Equal(t, http.StatusUnprocessableEntity, pResp.StatusCode)
		p := decodeProblem(t, pResp)
		assert.Equal(t, "invalid_policy_selection", p.Code)
		require.NotEmpty(t, p.Errors)
		assert.Equal(t, "/policySelection/policy", p.Errors[0].Pointer)

		// Top-level null body on create, and malformed/empty/invalid-UUID requests on patch return 400.
		nullCreate := doRawJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", `null`, cookie)
		defer func() { _ = nullCreate.Body.Close() }()
		require.Equal(t, http.StatusBadRequest, nullCreate.StatusCode)
		decodeProblem(t, nullCreate)

		created := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", base(), cookie)
		defer func() { _ = created.Body.Close() }()
		require.Equal(t, http.StatusCreated, created.StatusCode)
		var svc serviceResponse
		require.NoError(t, json.NewDecoder(created.Body).Decode(&svc))

		for _, bad := range []struct {
			name string
			path string
			body string
		}{
			{name: "invalid UUID path param", path: "/api/v1/designer/services/not-a-uuid", body: `{"title":"x"}`},
			{name: "empty patch object", path: "/api/v1/designer/services/" + svc.ID, body: `{}`},
			{name: "malformed patch JSON", path: "/api/v1/designer/services/" + svc.ID, body: `{`},
			{name: "top-level null patch", path: "/api/v1/designer/services/" + svc.ID, body: `null`},
		} {
			t.Run(bad.name, func(t *testing.T) {
				resp := doRawJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+bad.path, bad.body, cookie)
				defer func() { _ = resp.Body.Close() }()
				require.Equal(t, http.StatusBadRequest, resp.StatusCode)
				decodeProblem(t, resp)
			})
		}
	})
}
