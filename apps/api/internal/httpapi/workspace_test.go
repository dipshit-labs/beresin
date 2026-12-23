package httpapi_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

type workspaceResponse struct {
	ID           string `json:"id"`
	DesignerSlug string `json:"designerSlug"`
	Currency     string `json:"currency"`
	IntakeOpen   bool   `json:"intakeOpen"`
	TimeZone     string `json:"timeZone"`
	WorkingHours []struct {
		DayOfWeek string `json:"dayOfWeek"`
		StartTime string `json:"startTime"`
		EndTime   string `json:"endTime"`
	} `json:"workingHours"`
	CalendarExceptions []struct {
		StartsAt string `json:"startsAt"`
		EndsAt   string `json:"endsAt"`
	} `json:"calendarExceptions"`
	CapacitySoftLimit    *int `json:"capacitySoftLimit"`
	DefaultServicePolicy struct {
		IncludedRevisions  int    `json:"includedRevisions"`
		ExtraRevisionPrice *int64 `json:"extraRevisionPrice"`
		Terms              string `json:"terms"`
	} `json:"defaultServicePolicy"`
}

func TestWorkspaceSettingsEndpoints(t *testing.T) {
	t.Parallel()

	t.Run("requires authentication and isolates each Designer to their own Workspace", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)

		unauthResp := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/workspace", nil)
		defer func() { _ = unauthResp.Body.Close() }()
		require.Equal(t, http.StatusUnauthorized, unauthResp.StatusCode)
		decodeProblem(t, unauthResp)

		_, wsA := createDesignerWithWorkspace(t, env, "alice@studio.test", "alice-secret-pw", "alice-studio")
		_, wsB := createDesignerWithWorkspace(t, env, "bob@studio.test", "bob-secret-pw", "bob-studio")

		cookieA := signInDesigner(t, env, "alice@studio.test", "alice-secret-pw")
		cookieB := signInDesigner(t, env, "bob@studio.test", "bob-secret-pw")

		respA := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/workspace", nil, cookieA)
		defer func() { _ = respA.Body.Close() }()
		require.Equal(t, http.StatusOK, respA.StatusCode)
		var gotA workspaceResponse
		require.NoError(t, json.NewDecoder(respA.Body).Decode(&gotA))
		assert.Equal(t, wsA.String(), gotA.ID)
		assert.Equal(t, "alice-studio", gotA.DesignerSlug)
		assert.Equal(t, "IDR", gotA.Currency)
		assert.True(t, gotA.IntakeOpen)
		assert.Equal(t, "Asia/Jakarta", gotA.TimeZone)
		require.NotNil(t, gotA.CapacitySoftLimit)
		assert.Equal(t, 2, *gotA.CapacitySoftLimit)

		// Alice updates her Workspace; Bob's must remain unchanged.
		patchResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/workspace", map[string]any{
			"currency":   "USD",
			"intakeOpen": false,
		}, cookieA)
		defer func() { _ = patchResp.Body.Close() }()
		require.Equal(t, http.StatusOK, patchResp.StatusCode)

		respB := doJSONRequest(t, env.Client, http.MethodGet, env.Server.URL+"/api/v1/designer/workspace", nil, cookieB)
		defer func() { _ = respB.Body.Close() }()
		require.Equal(t, http.StatusOK, respB.StatusCode)
		var gotB workspaceResponse
		require.NoError(t, json.NewDecoder(respB.Body).Decode(&gotB))
		assert.Equal(t, wsB.String(), gotB.ID)
		assert.Equal(t, "IDR", gotB.Currency)
		assert.True(t, gotB.IntakeOpen)
	})

	t.Run("partially updates settings, replaces arrays/policy in full, and allows null capacitySoftLimit", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		createDesignerWithWorkspace(t, env, "sari@studio.test", "sari-secret-pw", "sari-studio")
		cookie := signInDesigner(t, env, "sari@studio.test", "sari-secret-pw")

		// Patch working hours, calendar exceptions, capacitySoftLimit=null, and policy without extraRevisionPrice.
		patch1 := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/workspace", map[string]any{
			"timeZone": "Asia/Singapore",
			"workingHours": []map[string]any{
				{"dayOfWeek": "monday", "startTime": "09:00", "endTime": "12:00"},
				{"dayOfWeek": "monday", "startTime": "12:00", "endTime": "17:30"},
				{"dayOfWeek": "saturday", "startTime": "10:00", "endTime": "24:00"},
			},
			"calendarExceptions": []map[string]any{
				{"startsAt": "2027-01-10T00:00:00+08:00", "endsAt": "2027-01-11T00:00:00+08:00"},
			},
			"capacitySoftLimit": nil,
			"defaultServicePolicy": map[string]any{
				"includedRevisions": 3,
				"terms":             "No rush on weekends.",
			},
		}, cookie)
		defer func() { _ = patch1.Body.Close() }()
		require.Equal(t, http.StatusOK, patch1.StatusCode)

		var rawMap map[string]any
		require.NoError(t, json.NewDecoder(patch1.Body).Decode(&rawMap))
		// capacitySoftLimit must be present as explicit null.
		val, hasKey := rawMap["capacitySoftLimit"]
		assert.True(t, hasKey)
		assert.Nil(t, val)
		// extraRevisionPrice must be omitted when cleared.
		policyMap, ok := rawMap["defaultServicePolicy"].(map[string]any)
		require.True(t, ok)
		_, hasExtra := policyMap["extraRevisionPrice"]
		assert.False(t, hasExtra)
		assert.Equal(t, "IDR", rawMap["currency"], "omitted currency must remain unchanged")
		assert.Equal(t, true, rawMap["intakeOpen"], "omitted intakeOpen must remain unchanged")

		// Patch only capacitySoftLimit back to 4; omitted arrays and policy remain intact.
		patch2 := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/workspace", map[string]any{
			"capacitySoftLimit": 4,
		}, cookie)
		defer func() { _ = patch2.Body.Close() }()
		require.Equal(t, http.StatusOK, patch2.StatusCode)

		var got workspaceResponse
		require.NoError(t, json.NewDecoder(patch2.Body).Decode(&got))
		require.NotNil(t, got.CapacitySoftLimit)
		assert.Equal(t, 4, *got.CapacitySoftLimit)
		assert.Equal(t, "Asia/Singapore", got.TimeZone)
		assert.Len(t, got.WorkingHours, 3)
		assert.Len(t, got.CalendarExceptions, 1)
		assert.Equal(t, 3, got.DefaultServicePolicy.IncludedRevisions)
		assert.Nil(t, got.DefaultServicePolicy.ExtraRevisionPrice)
		assert.Equal(t, "No rush on weekends.", got.DefaultServicePolicy.Terms)
	})

	t.Run("rejects invalid workspace patches with 400 or 422", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		createDesignerWithWorkspace(t, env, "val@studio.test", "val-secret-pw", "val-studio")
		cookie := signInDesigner(t, env, "val@studio.test", "val-secret-pw")

		cases := []struct {
			name       string
			body       string
			wantStatus int
		}{
			{name: "empty object", body: `{}`, wantStatus: http.StatusBadRequest},
			{name: "unknown field", body: `{"unknownField":true}`, wantStatus: http.StatusBadRequest},
			{name: "lowercase currency", body: `{"currency":"idr"}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "invalid timezone", body: `{"timeZone":"Mars/Olympus"}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "Local timezone rejected", body: `{"timeZone":"Local"}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "empty working hours", body: `{"workingHours":[]}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "working period end before start", body: `{"workingHours":[{"dayOfWeek":"monday","startTime":"17:00","endTime":"09:00"}]}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "overlapping working periods", body: `{"workingHours":[{"dayOfWeek":"monday","startTime":"09:00","endTime":"13:00"},{"dayOfWeek":"monday","startTime":"12:00","endTime":"17:00"}]}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "calendar exception ends before start", body: `{"calendarExceptions":[{"startsAt":"2027-01-11T00:00:00Z","endsAt":"2027-01-10T00:00:00Z"}]}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "calendar exception zero duration", body: `{"calendarExceptions":[{"startsAt":"2027-01-10T00:00:00Z","endsAt":"2027-01-10T00:00:00Z"}]}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "capacitySoftLimit zero", body: `{"capacitySoftLimit":0}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "capacitySoftLimit overflows int32", body: `{"capacitySoftLimit":3000000000}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "negative includedRevisions", body: `{"defaultServicePolicy":{"includedRevisions":-1,"terms":"x"}}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "includedRevisions overflows int32", body: `{"defaultServicePolicy":{"includedRevisions":3000000000,"terms":"x"}}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "negative extraRevisionPrice", body: `{"defaultServicePolicy":{"includedRevisions":1,"extraRevisionPrice":-10,"terms":"x"}}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "null non-nullable currency", body: `{"currency":null}`, wantStatus: http.StatusUnprocessableEntity},
			{name: "top-level null body", body: `null`, wantStatus: http.StatusBadRequest},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				resp := doRawJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/workspace", tc.body, cookie)
				defer func() { _ = resp.Body.Close() }()
				require.Equal(t, tc.wantStatus, resp.StatusCode)
				decodeProblem(t, resp)
			})
		}
	})
}
