package httpapi_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

type presignedUploadResponse struct {
	FileID    string            `json:"fileId"`
	URL       string            `json:"url"`
	ExpiresAt time.Time         `json:"expiresAt"`
	Headers   map[string]string `json:"headers"`
}

func TestServiceSampleUploadEndpoints(t *testing.T) {
	t.Parallel()

	t.Run("reserves short-lived PNG/JPG/WebP uploads up to 10 MB, verifies completion/metadata on attach, reorders, and detaches", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		createDesignerWithWorkspace(t, env, "art@studio.test", "art-secret-pw", "art-studio")
		cookie := signInDesigner(t, env, "art@studio.test", "art-secret-pw")

		// Create a Service.
		svcResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", map[string]any{
			"slug":                    "sample-service",
			"title":                   "Sample Service",
			"description":             "Service with work samples.",
			"intakeOpen":              true,
			"basePrice":               400000,
			"estimatedTurnaroundDays": 5,
			"commercialUsageFee":      map[string]any{"type": "fixed", "amount": 100000},
			"policySelection":         map[string]any{"source": "workspaceDefault"},
		}, cookie)
		defer func() { _ = svcResp.Body.Close() }()
		require.Equal(t, http.StatusCreated, svcResp.StatusCode)
		var svc serviceResponse
		require.NoError(t, json.NewDecoder(svcResp.Body).Decode(&svc))

		// Reserve 3 allowed types: PNG (exact 10 MB boundary), JPEG, WebP.
		reserve := func(fileName, contentType string, sizeBytes int64) presignedUploadResponse {
			resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+svc.ID+"/sample-uploads", map[string]any{
				"fileName":    fileName,
				"contentType": contentType,
				"sizeBytes":   sizeBytes,
			}, cookie)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusCreated, resp.StatusCode)
			var out presignedUploadResponse
			require.NoError(t, json.NewDecoder(resp.Body).Decode(&out))
			assert.NotEmpty(t, out.FileID)
			assert.NotEmpty(t, out.URL)
			assert.True(t, out.ExpiresAt.After(time.Now()))
			assert.True(t, out.ExpiresAt.Before(time.Now().Add(20*time.Minute)), "presigned URL must be short-lived")
			assert.Equal(t, contentType, out.Headers["Content-Type"])
			return out
		}

		upPNG := reserve("cover.png", "image/png", 10_000_000)
		upJPG := reserve("detail.jpg", "image/jpeg", 512_000)
		upWebP := reserve("thumb.webp", "image/webp", 128_000)

		// Attaching before the file exists in object storage must fail with 422.
		uncompletedResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svc.ID, map[string]any{
			"sampleFileIds": []string{upPNG.FileID},
		}, cookie)
		defer func() { _ = uncompletedResp.Body.Close() }()
		require.Equal(t, http.StatusUnprocessableEntity, uncompletedResp.StatusCode)
		decodeProblem(t, uncompletedResp)

		// Simulate completed uploads in object storage.
		uploads := env.Storage.Uploads()
		require.Len(t, uploads, 3)
		env.Storage.PutObject(uploads[0].Key, "image/png", 10_000_000)
		env.Storage.PutObject(uploads[1].Key, "image/jpeg", 512_000)
		// Tamper with WebP content-type in storage (claims PDF instead of WebP) -> must be rejected!
		env.Storage.PutObject(uploads[2].Key, "application/pdf", 128_000)

		tamperedResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svc.ID, map[string]any{
			"sampleFileIds": []string{upWebP.FileID},
		}, cookie)
		defer func() { _ = tamperedResp.Body.Close() }()
		require.Equal(t, http.StatusUnprocessableEntity, tamperedResp.StatusCode)
		decodeProblem(t, tamperedResp)

		// Fix WebP metadata and attach all 3 in specific order [WebP, PNG, JPG].
		env.Storage.PutObject(uploads[2].Key, "image/webp", 128_000)
		attachResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svc.ID, map[string]any{
			"sampleFileIds": []string{upWebP.FileID, upPNG.FileID, upJPG.FileID},
		}, cookie)
		defer func() { _ = attachResp.Body.Close() }()
		require.Equal(t, http.StatusOK, attachResp.StatusCode)
		var attached serviceResponse
		require.NoError(t, json.NewDecoder(attachResp.Body).Decode(&attached))
		require.Len(t, attached.Samples, 3)
		assert.Equal(t, upWebP.FileID, attached.Samples[0].ID)
		assert.Equal(t, "thumb.webp", attached.Samples[0].FileName)
		assert.Equal(t, "image/webp", attached.Samples[0].ContentType)
		assert.Equal(t, int64(128_000), attached.Samples[0].SizeBytes)
		assert.NotEmpty(t, attached.Samples[0].URL)
		assert.Equal(t, upPNG.FileID, attached.Samples[1].ID)
		assert.Equal(t, upJPG.FileID, attached.Samples[2].ID)

		// Reorder and detach one sample: keep [JPG, PNG].
		reorderResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svc.ID, map[string]any{
			"sampleFileIds": []string{upJPG.FileID, upPNG.FileID},
		}, cookie)
		defer func() { _ = reorderResp.Body.Close() }()
		require.Equal(t, http.StatusOK, reorderResp.StatusCode)
		var reordered serviceResponse
		require.NoError(t, json.NewDecoder(reorderResp.Body).Decode(&reordered))
		require.Len(t, reordered.Samples, 2)
		assert.Equal(t, upJPG.FileID, reordered.Samples[0].ID)
		assert.Equal(t, upPNG.FileID, reordered.Samples[1].ID)
	})

	t.Run("enforces media type, size bounds, cross-Service/cross-Workspace isolation, and archived rejection", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		createDesignerWithWorkspace(t, env, "s1@studio.test", "s1-secret-pw", "s1-studio")
		createDesignerWithWorkspace(t, env, "s2@studio.test", "s2-secret-pw", "s2-studio")
		cookie1 := signInDesigner(t, env, "s1@studio.test", "s1-secret-pw")
		cookie2 := signInDesigner(t, env, "s2@studio.test", "s2-secret-pw")

		createSvc := func(cookie *http.Cookie, slug string) string {
			resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", map[string]any{
				"slug":                    slug,
				"title":                   "Svc " + slug,
				"description":             "Desc",
				"intakeOpen":              true,
				"basePrice":               100000,
				"estimatedTurnaroundDays": 3,
				"commercialUsageFee":      map[string]any{"type": "fixed", "amount": 50000},
				"policySelection":         map[string]any{"source": "workspaceDefault"},
			}, cookie)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusCreated, resp.StatusCode)
			var out serviceResponse
			require.NoError(t, json.NewDecoder(resp.Body).Decode(&out))
			return out.ID
		}

		svc1A := createSvc(cookie1, "svc-a")
		svc1B := createSvc(cookie1, "svc-b")
		svc2 := createSvc(cookie2, "svc-two")

		// Reject PDF, >10 MB, 0 bytes, empty fileName.
		invalidUploads := []struct {
			name string
			body map[string]any
		}{
			{name: "PDF rejected for public samples", body: map[string]any{"fileName": "spec.pdf", "contentType": "application/pdf", "sizeBytes": 1000}},
			{name: "SVG rejected", body: map[string]any{"fileName": "icon.svg", "contentType": "image/svg+xml", "sizeBytes": 1000}},
			{name: "over 10 MB rejected", body: map[string]any{"fileName": "huge.png", "contentType": "image/png", "sizeBytes": 10_000_001}},
			{name: "zero bytes rejected", body: map[string]any{"fileName": "empty.png", "contentType": "image/png", "sizeBytes": 0}},
			{name: "empty fileName rejected", body: map[string]any{"fileName": "", "contentType": "image/png", "sizeBytes": 1024}},
		}
		for _, tc := range invalidUploads {
			t.Run(tc.name, func(t *testing.T) {
				resp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+svc1A+"/sample-uploads", tc.body, cookie1)
				defer func() { _ = resp.Body.Close() }()
				require.Equal(t, http.StatusUnprocessableEntity, resp.StatusCode)
				decodeProblem(t, resp)
			})
		}

		// Cross-Workspace sample upload reservation returns 404.
		crossResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+svc2+"/sample-uploads", map[string]any{
			"fileName": "x.png", "contentType": "image/png", "sizeBytes": 1024,
		}, cookie1)
		defer func() { _ = crossResp.Body.Close() }()
		require.Equal(t, http.StatusNotFound, crossResp.StatusCode)

		// Reserve an upload for svc1A, complete it, then try attaching it to svc1B -> must fail with 422.
		resA := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+svc1A+"/sample-uploads", map[string]any{
			"fileName": "a.png", "contentType": "image/png", "sizeBytes": 2048,
		}, cookie1)
		defer func() { _ = resA.Body.Close() }()
		require.Equal(t, http.StatusCreated, resA.StatusCode)
		var upA presignedUploadResponse
		require.NoError(t, json.NewDecoder(resA.Body).Decode(&upA))
		uploads := env.Storage.Uploads()
		env.Storage.PutObject(uploads[len(uploads)-1].Key, "image/png", 2048)

		wrongSvcAttach := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svc1B, map[string]any{
			"sampleFileIds": []string{upA.FileID},
		}, cookie1)
		defer func() { _ = wrongSvcAttach.Body.Close() }()
		require.Equal(t, http.StatusUnprocessableEntity, wrongSvcAttach.StatusCode)
		decodeProblem(t, wrongSvcAttach)

		// Duplicate sampleFileIds must fail with 422.
		dupAttach := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svc1A, map[string]any{
			"sampleFileIds": []string{upA.FileID, upA.FileID},
		}, cookie1)
		defer func() { _ = dupAttach.Body.Close() }()
		require.Equal(t, http.StatusUnprocessableEntity, dupAttach.StatusCode)
		decodeProblem(t, dupAttach)

		// Archiving svc1A blocks further sample upload reservations with 409.
		archResp := doJSONRequest(t, env.Client, http.MethodDelete, env.Server.URL+"/api/v1/designer/services/"+svc1A, nil, cookie1)
		defer func() { _ = archResp.Body.Close() }()
		require.Equal(t, http.StatusNoContent, archResp.StatusCode)

		archivedUpload := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+svc1A+"/sample-uploads", map[string]any{
			"fileName": "late.png", "contentType": "image/png", "sizeBytes": 1024,
		}, cookie1)
		defer func() { _ = archivedUpload.Body.Close() }()
		require.Equal(t, http.StatusConflict, archivedUpload.StatusCode)
		decodeProblem(t, archivedUpload)

		// Top-level null JSON body must return 400 Bad Request.
		nullUpload := doRawJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+svc1B+"/sample-uploads", `null`, cookie1)
		defer func() { _ = nullUpload.Body.Close() }()
		require.Equal(t, http.StatusBadRequest, nullUpload.StatusCode)
		decodeProblem(t, nullUpload)
	})
}
