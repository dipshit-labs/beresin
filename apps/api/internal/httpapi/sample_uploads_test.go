package httpapi_test

import (
	"encoding/binary"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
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

		pngBytes := makeValidPNGOfExactSize(t, 10_000_000)
		jpgBytes := makeValidJPEG(t)
		webpBytes := makeValidWebP()

		upPNG := reserve("cover.png", "image/png", int64(len(pngBytes)))
		upJPG := reserve("detail.jpg", "image/jpeg", int64(len(jpgBytes)))
		upWebP := reserve("thumb.webp", "image/webp", int64(len(webpBytes)))

		// Attaching before the file exists in object storage must fail with 422.
		uncompletedResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svc.ID, map[string]any{
			"sampleFileIds": []string{upPNG.FileID},
		}, cookie)
		defer func() { _ = uncompletedResp.Body.Close() }()
		require.Equal(t, http.StatusUnprocessableEntity, uncompletedResp.StatusCode)
		decodeProblem(t, uncompletedResp)

		// Simulate completed uploads in object storage (exact 10 MB boundary for PNG, real bytes for all three).
		uploads := env.Storage.Uploads()
		require.Len(t, uploads, 3)
		assert.True(t, strings.HasPrefix(uploads[0].Key, "staging/"), "reservations should target a staging prefix")
		env.Storage.PutObject(uploads[0].Key, "image/png", pngBytes)
		env.Storage.PutObject(uploads[1].Key, "image/jpeg", jpgBytes)
		// Tamper with WebP content-type in storage (claims PDF instead of WebP) -> must be rejected!
		env.Storage.PutObject(uploads[2].Key, "application/pdf", webpBytes)

		tamperedResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svc.ID, map[string]any{
			"sampleFileIds": []string{upWebP.FileID},
		}, cookie)
		defer func() { _ = tamperedResp.Body.Close() }()
		require.Equal(t, http.StatusUnprocessableEntity, tamperedResp.StatusCode)
		decodeProblem(t, tamperedResp)

		// Fix WebP metadata and attach all 3 in specific order [WebP, PNG, JPG].
		env.Storage.PutObject(uploads[2].Key, "image/webp", webpBytes)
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
		assert.Equal(t, int64(len(webpBytes)), attached.Samples[0].SizeBytes)
		assert.NotEmpty(t, attached.Samples[0].URL)
		assert.Equal(t, upPNG.FileID, attached.Samples[1].ID)
		assert.Equal(t, upJPG.FileID, attached.Samples[2].ID)

		// Published samples live at immutable public keys distinct from the staging upload keys,
		// and staging objects are cleaned up after promotion.
		parsedWebPURL, err := url.Parse(attached.Samples[0].URL)
		require.NoError(t, err)
		publishedWebPKey := strings.TrimLeft(parsedWebPURL.Path, "/")
		assert.True(t, strings.HasPrefix(publishedWebPKey, "public/"), "attached sample URL should use immutable public prefix")
		assert.NotEqual(t, uploads[2].Key, publishedWebPKey)
		assert.True(t, env.Storage.HasObject(publishedWebPKey))
		assert.False(t, env.Storage.HasObject(uploads[2].Key), "staging object should be deleted after promotion")

		// Reorder and detach one sample: keep [JPG, PNG] and verify the detached WebP object is deleted from storage.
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
		assert.False(t, env.Storage.HasObject(publishedWebPKey), "detached public sample object should be deleted from storage")
	})

	t.Run("rejects non-image bytes and mismatched image formats even when storage HEAD metadata matches", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		createDesignerWithWorkspace(t, env, "img@studio.test", "img-secret-pw", "img-studio")
		cookie := signInDesigner(t, env, "img@studio.test", "img-secret-pw")

		svcResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", map[string]any{
			"slug":                    "image-validation-service",
			"title":                   "Image Validation Service",
			"description":             "Validates actual uploaded bytes.",
			"intakeOpen":              true,
			"basePrice":               250000,
			"estimatedTurnaroundDays": 3,
			"commercialUsageFee":      map[string]any{"type": "fixed", "amount": 50000},
			"policySelection":         map[string]any{"source": "workspaceDefault"},
		}, cookie)
		defer func() { _ = svcResp.Body.Close() }()
		require.Equal(t, http.StatusCreated, svcResp.StatusCode)
		var svc serviceResponse
		require.NoError(t, json.NewDecoder(svcResp.Body).Decode(&svc))

		pngBytes := makeValidPNG(t)
		webpWithExtraData := func(extra []byte) []byte {
			data := append(makeValidWebP(), extra...)
			binary.LittleEndian.PutUint32(data[4:8], uint32(len(data)-8))
			return data
		}
		webpImageChunk := makeValidWebP()[12:]
		extendedWebP := makeValidWebPVP8X()
		webpExtendedHeader := extendedWebP[12 : len(extendedWebP)-len(webpImageChunk)]

		cases := []struct {
			name        string
			fileName    string
			contentType string
			data        []byte
		}{
			{name: "plain text oops claimed as PNG", fileName: "fake.png", contentType: "image/png", data: []byte("oops")},
			{name: "HTML script claimed as JPEG", fileName: "xss.jpg", contentType: "image/jpeg", data: []byte("<html><script>alert(1)</script></html>")},
			{name: "valid PNG bytes claimed as JPEG", fileName: "wrong-type.jpg", contentType: "image/jpeg", data: pngBytes},
			{name: "truncated PNG header", fileName: "trunc.png", contentType: "image/png", data: []byte("\x89PNG\r\n\x1a\n")},
			{name: "valid PNG IHDR with no IDAT", fileName: "no-idat.png", contentType: "image/png", data: makePNGHeaderOnly(2, 2)},
			{name: "oversized PNG pixel dimensions exceeding resource limit", fileName: "bomb.png", contentType: "image/png", data: makePNGHeaderOnly(10000, 10000)},
			{name: "valid JPEG SOF header with no scan data", fileName: "no-sos.jpg", contentType: "image/jpeg", data: makeJPEGHeaderOnly(t)},
			{name: "truncated WebP header", fileName: "trunc.webp", contentType: "image/webp", data: []byte("RIFF\x0c\x00\x00\x00WEBP")},
			{name: "header-only WebP VP8X without bitstream", fileName: "stub.webp", contentType: "image/webp", data: []byte{
				'R', 'I', 'F', 'F', 0x16, 0x00, 0x00, 0x00, 'W', 'E', 'B', 'P',
				'V', 'P', '8', 'X', 0x0a, 0x00, 0x00, 0x00,
				0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
			}},
			{name: "WebP VP8L header with truncated bitstream", fileName: "trunc-vp8l.webp", contentType: "image/webp", data: []byte{
				'R', 'I', 'F', 'F', 0x12, 0x00, 0x00, 0x00, 'W', 'E', 'B', 'P',
				'V', 'P', '8', 'L', 0x06, 0x00, 0x00, 0x00,
				0x2f, 0x00, 0x00, 0x00, 0x00, 0xff,
			}},
			{name: "WebP RIFF size mismatch", fileName: "badsize.webp", contentType: "image/webp", data: append(makeValidWebP(), 'X', 'Y')},
			{name: "WebP with truncated trailing chunk", fileName: "trunc-exif.webp", contentType: "image/webp", data: webpWithExtraData([]byte("EXIF"))},
			{name: "WebP with multiple image chunks", fileName: "extra-image.webp", contentType: "image/webp", data: webpWithExtraData(webpImageChunk)},
			{name: "WebP with a misplaced extended header", fileName: "late-header.webp", contentType: "image/webp", data: webpWithExtraData(webpExtendedHeader)},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				resResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+svc.ID+"/sample-uploads", map[string]any{
					"fileName":    tc.fileName,
					"contentType": tc.contentType,
					"sizeBytes":   len(tc.data),
				}, cookie)
				defer func() { _ = resResp.Body.Close() }()
				require.Equal(t, http.StatusCreated, resResp.StatusCode)
				var up presignedUploadResponse
				require.NoError(t, json.NewDecoder(resResp.Body).Decode(&up))

				uploads := env.Storage.Uploads()
				env.Storage.PutObject(uploads[len(uploads)-1].Key, tc.contentType, tc.data)

				attachResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svc.ID, map[string]any{
					"sampleFileIds": []string{up.FileID},
				}, cookie)
				defer func() { _ = attachResp.Body.Close() }()
				require.Equal(t, http.StatusUnprocessableEntity, attachResp.StatusCode)
				p := decodeProblem(t, attachResp)
				assert.Equal(t, "invalid_uploaded_file", p.Code)
			})
		}

		// Valid extended WebP (VP8X + VP8L bitstream) is accepted.
		vp8xBytes := makeValidWebPVP8X()
		resVP8X := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+svc.ID+"/sample-uploads", map[string]any{
			"fileName": "extended.webp", "contentType": "image/webp", "sizeBytes": len(vp8xBytes),
		}, cookie)
		defer func() { _ = resVP8X.Body.Close() }()
		require.Equal(t, http.StatusCreated, resVP8X.StatusCode)
		var upVP8X presignedUploadResponse
		require.NoError(t, json.NewDecoder(resVP8X.Body).Decode(&upVP8X))
		uploads := env.Storage.Uploads()
		env.Storage.PutObject(uploads[len(uploads)-1].Key, "image/webp", vp8xBytes)

		attachVP8X := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svc.ID, map[string]any{
			"sampleFileIds": []string{upVP8X.FileID},
		}, cookie)
		defer func() { _ = attachVP8X.Body.Close() }()
		require.Equal(t, http.StatusOK, attachVP8X.StatusCode)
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
		pngBytes := makeValidPNG(t)
		resA := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+svc1A+"/sample-uploads", map[string]any{
			"fileName": "a.png", "contentType": "image/png", "sizeBytes": len(pngBytes),
		}, cookie1)
		defer func() { _ = resA.Body.Close() }()
		require.Equal(t, http.StatusCreated, resA.StatusCode)
		var upA presignedUploadResponse
		require.NoError(t, json.NewDecoder(resA.Body).Decode(&upA))
		uploads := env.Storage.Uploads()
		env.Storage.PutObject(uploads[len(uploads)-1].Key, "image/png", pngBytes)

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

	t.Run("keeps catalog reads, edits, and sample detachment working when optional storage is unconfigured", func(t *testing.T) {
		t.Parallel()
		env := testutil.NewTestEnv(t)
		createDesignerWithWorkspace(t, env, "nostore@studio.test", "nostore-secret-pw", "nostore-studio")
		cookie := signInDesigner(t, env, "nostore@studio.test", "nostore-secret-pw")

		// Create a Service and attach a sample while storage is configured.
		svcResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services", map[string]any{
			"slug":                    "resilient-service",
			"title":                   "Resilient Service",
			"description":             "Survives missing storage config.",
			"intakeOpen":              true,
			"basePrice":               300000,
			"estimatedTurnaroundDays": 4,
			"commercialUsageFee":      map[string]any{"type": "fixed", "amount": 50000},
			"policySelection":         map[string]any{"source": "workspaceDefault"},
		}, cookie)
		defer func() { _ = svcResp.Body.Close() }()
		require.Equal(t, http.StatusCreated, svcResp.StatusCode)
		var svc serviceResponse
		require.NoError(t, json.NewDecoder(svcResp.Body).Decode(&svc))

		pngBytes := makeValidPNG(t)
		resResp := doJSONRequest(t, env.Client, http.MethodPost, env.Server.URL+"/api/v1/designer/services/"+svc.ID+"/sample-uploads", map[string]any{
			"fileName": "cover.png", "contentType": "image/png", "sizeBytes": len(pngBytes),
		}, cookie)
		defer func() { _ = resResp.Body.Close() }()
		require.Equal(t, http.StatusCreated, resResp.StatusCode)
		var up presignedUploadResponse
		require.NoError(t, json.NewDecoder(resResp.Body).Decode(&up))
		uploads := env.Storage.Uploads()
		env.Storage.PutObject(uploads[len(uploads)-1].Key, "image/png", pngBytes)

		attachResp := doJSONRequest(t, env.Client, http.MethodPatch, env.Server.URL+"/api/v1/designer/services/"+svc.ID, map[string]any{
			"sampleFileIds": []string{up.FileID},
		}, cookie)
		defer func() { _ = attachResp.Body.Close() }()
		require.Equal(t, http.StatusOK, attachResp.StatusCode)

		// Restart API router against the same database without Storage configured.
		noStorageSrv := httptest.NewServer(httpapi.NewRouter(httpapi.Dependencies{
			DB:     env.Pool,
			Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		}))
		t.Cleanup(noStorageSrv.Close)

		// Designer and public catalog reads remain available instead of failing with 503.
		for _, tc := range []struct {
			path   string
			cookie *http.Cookie
		}{
			{path: "/api/v1/designer/services", cookie: cookie},
			{path: "/api/v1/designer/services/" + svc.ID, cookie: cookie},
			{path: "/api/v1/public/designers/nostore-studio/services"},
			{path: "/api/v1/public/designers/nostore-studio/services/resilient-service"},
		} {
			resp := doJSONRequest(t, noStorageSrv.Client(), http.MethodGet, noStorageSrv.URL+tc.path, nil, tc.cookie)
			_ = resp.Body.Close()
			assert.Equal(t, http.StatusOK, resp.StatusCode, "GET %s should stay available without storage", tc.path)
		}

		// Service metadata edits and sample detachment still work without storage.
		editResp := doJSONRequest(t, noStorageSrv.Client(), http.MethodPatch, noStorageSrv.URL+"/api/v1/designer/services/"+svc.ID, map[string]any{
			"title": "Updated Without Storage",
		}, cookie)
		defer func() { _ = editResp.Body.Close() }()
		require.Equal(t, http.StatusOK, editResp.StatusCode)

		detachResp := doJSONRequest(t, noStorageSrv.Client(), http.MethodPatch, noStorageSrv.URL+"/api/v1/designer/services/"+svc.ID, map[string]any{
			"sampleFileIds": []string{},
		}, cookie)
		defer func() { _ = detachResp.Body.Close() }()
		require.Equal(t, http.StatusOK, detachResp.StatusCode)

		// New sample upload reservations still report 503 storage_unavailable.
		uploadResp := doJSONRequest(t, noStorageSrv.Client(), http.MethodPost, noStorageSrv.URL+"/api/v1/designer/services/"+svc.ID+"/sample-uploads", map[string]any{
			"fileName": "new.png", "contentType": "image/png", "sizeBytes": len(pngBytes),
		}, cookie)
		defer func() { _ = uploadResp.Body.Close() }()
		require.Equal(t, http.StatusServiceUnavailable, uploadResp.StatusCode)
		p := decodeProblem(t, uploadResp)
		assert.Equal(t, "storage_unavailable", p.Code)
	})
}
