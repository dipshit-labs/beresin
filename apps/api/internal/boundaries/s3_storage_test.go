package boundaries_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

func TestS3ObjectStorage(t *testing.T) {
	t.Parallel()

	t.Run("private bucket signs downloads without a public origin", func(t *testing.T) {
		t.Parallel()

		cfg := boundaries.S3Config{
			Endpoint:        "https://s3.beresin.example",
			Bucket:          "beresin-private",
			AccessKeyID:     "test-access-key",
			SecretAccessKey: "test-secret-key",
		}
		store, err := boundaries.NewS3ObjectStorage(cfg)
		require.NoError(t, err)
		assert.Empty(t, store.PublicURL("private/reference.pdf"))

		down, err := store.PresignDownload(t.Context(), "private/reference.pdf", 2*time.Minute)
		require.NoError(t, err)
		parsed, err := url.Parse(down.URL)
		require.NoError(t, err)
		assert.Equal(t, "/beresin-private/private/reference.pdf", parsed.Path)
		assert.Equal(t, "120", parsed.Query().Get("X-Amz-Expires"))
		assert.NotEmpty(t, parsed.Query().Get("X-Amz-Signature"))
	})

	t.Run("signs S3-compatible presigned upload/download URLs, builds public URL, and stats objects via HEAD", func(t *testing.T) {
		t.Parallel()

		s3Stub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodHead && r.URL.Path == "/beresin-dev/samples/ok.png" {
				w.Header().Set("Content-Type", "image/png")
				w.Header().Set("Content-Length", "4096")
				w.WriteHeader(http.StatusOK)
				return
			}
			w.WriteHeader(http.StatusNotFound)
		}))
		t.Cleanup(s3Stub.Close)

		store, err := boundaries.NewS3ObjectStorage(boundaries.S3Config{
			Endpoint:        s3Stub.URL,
			Region:          "auto",
			Bucket:          "beresin-dev",
			AccessKeyID:     "test-access-key",
			SecretAccessKey: "test-secret-key",
			PublicBaseURL:   "https://files.beresin.local/",
		})
		require.NoError(t, err)

		// Reject unsupported content type or oversized file before signing.
		_, err = store.PresignUpload(t.Context(), boundaries.UploadPresignRequest{
			Key:         "samples/bad.exe",
			ContentType: "application/octet-stream",
			SizeBytes:   100,
			TTL:         5 * time.Minute,
		})
		require.Error(t, err)

		_, err = store.PresignUpload(t.Context(), boundaries.UploadPresignRequest{
			Key:         "samples/huge.png",
			ContentType: "image/png",
			SizeBytes:   10_000_001,
			TTL:         5 * time.Minute,
		})
		require.Error(t, err)

		// Valid presigned upload URL uses path-style S3 endpoint with SigV4 query parameters.
		up, err := store.PresignUpload(t.Context(), boundaries.UploadPresignRequest{
			Key:         "samples/ok.png",
			ContentType: "image/png",
			SizeBytes:   4096,
			TTL:         5 * time.Minute,
		})
		require.NoError(t, err)
		parsedUp, err := url.Parse(up.URL)
		require.NoError(t, err)
		assert.Equal(t, "/beresin-dev/samples/ok.png", parsedUp.Path)
		assert.NotEmpty(t, parsedUp.Query().Get("X-Amz-Signature"))
		assert.Equal(t, "image/png", up.Headers["Content-Type"])
		assert.Equal(t, "4096", up.Headers["Content-Length"])
		assert.Contains(t, parsedUp.Query().Get("X-Amz-SignedHeaders"), "content-length")
		assert.Contains(t, parsedUp.Query().Get("X-Amz-SignedHeaders"), "content-type")

		// Valid presigned download URL.
		dl, err := store.PresignDownload(t.Context(), "samples/ok.png", 5*time.Minute)
		require.NoError(t, err)
		assert.Contains(t, dl.URL, "X-Amz-Signature=")

		// Public URL uses STORAGE_PUBLIC_BASE_URL without double slashes.
		assert.Equal(t, "https://files.beresin.local/samples/ok.png", store.PublicURL("samples/ok.png"))

		// HeadObject returns content type & size for existing object and ErrObjectNotFound for missing object.
		meta, err := store.HeadObject(t.Context(), "samples/ok.png")
		require.NoError(t, err)
		assert.Equal(t, "image/png", meta.ContentType)
		assert.Equal(t, int64(4096), meta.SizeBytes)

		_, err = store.HeadObject(t.Context(), "samples/missing.png")
		require.ErrorIs(t, err, boundaries.ErrObjectNotFound)
	})

	t.Run("DeletePrefix rejects empty prefix, deletes listed keys, and reports partial deletion errors", func(t *testing.T) {
		t.Parallel()

		var failDelete atomic.Bool
		var deleteCalls atomic.Int32
		s3Stub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodGet && r.URL.Query().Get("list-type") == "2" {
				w.Header().Set("Content-Type", "application/xml")
				_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>beresin-dev</Name>
  <Prefix>demo/</Prefix>
  <IsTruncated>false</IsTruncated>
  <Contents><Key>demo/a.png</Key></Contents>
</ListBucketResult>`))
				return
			}
			if r.Method == http.MethodPost && r.URL.Query().Has("delete") {
				deleteCalls.Add(1)
				w.Header().Set("Content-Type", "application/xml")
				if failDelete.Load() {
					_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?>
<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Error><Key>demo/a.png</Key><Code>AccessDenied</Code><Message>Denied</Message></Error>
</DeleteResult>`))
					return
				}
				_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?>
<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"></DeleteResult>`))
				return
			}
			w.WriteHeader(http.StatusNotFound)
		}))
		t.Cleanup(s3Stub.Close)

		store, err := boundaries.NewS3ObjectStorage(boundaries.S3Config{
			Endpoint:        s3Stub.URL,
			Region:          "auto",
			Bucket:          "beresin-dev",
			AccessKeyID:     "test-access-key",
			SecretAccessKey: "test-secret-key",
			PublicBaseURL:   "https://files.beresin.local",
		})
		require.NoError(t, err)

		require.Error(t, store.DeletePrefix(t.Context(), ""))
		require.Error(t, store.DeletePrefix(t.Context(), "/"))
		assert.Equal(t, int32(0), deleteCalls.Load())

		require.NoError(t, store.DeletePrefix(t.Context(), "demo/"))
		assert.Equal(t, int32(1), deleteCalls.Load())

		failDelete.Store(true)
		err = store.DeletePrefix(t.Context(), "demo/")
		require.Error(t, err)
		assert.Contains(t, err.Error(), "partial failure")
	})

	t.Run("OpenObject, CopyObject with If-Match ETag, and DeleteObject enforce S3 semantics", func(t *testing.T) {
		t.Parallel()

		var mu sync.Mutex
		var gotCopySource string
		var gotIfMatch string
		var gotDisposition, gotCacheControl string
		var gotDeleted atomic.Bool

		s3Stub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch {
			case r.Method == http.MethodGet && r.URL.Path == "/beresin-dev/staging/sample.png":
				w.Header().Set("Content-Type", "image/png; charset=binary")
				w.Header().Set("Content-Length", "4")
				w.Header().Set("ETag", `"etag-123"`)
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write([]byte("data"))
				return
			case r.Method == http.MethodPut && r.URL.Path == "/beresin-dev/public/sample-v1.png":
				copySrc := r.Header.Get("X-Amz-Copy-Source")
				ifMatch := r.Header.Get("X-Amz-Copy-Source-If-Match")
				mu.Lock()
				gotCopySource = copySrc
				gotIfMatch = ifMatch
				gotDisposition = r.Header.Get("Content-Disposition")
				gotCacheControl = r.Header.Get("Cache-Control")
				mu.Unlock()
				if ifMatch != "" && ifMatch != `"etag-123"` {
					w.WriteHeader(http.StatusPreconditionFailed)
					return
				}
				w.Header().Set("Content-Type", "application/xml")
				_, _ = w.Write([]byte(`<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>"etag-copy"</ETag></CopyObjectResult>`))
				return
			case r.Method == http.MethodDelete && r.URL.Path == "/beresin-dev/staging/sample.png":
				gotDeleted.Store(true)
				w.WriteHeader(http.StatusNoContent)
				return
			default:
				w.WriteHeader(http.StatusNotFound)
			}
		}))
		t.Cleanup(s3Stub.Close)

		store, err := boundaries.NewS3ObjectStorage(boundaries.S3Config{
			Endpoint:        s3Stub.URL,
			Region:          "auto",
			Bucket:          "beresin-dev",
			AccessKeyID:     "test-access-key",
			SecretAccessKey: "test-secret-key",
			PublicBaseURL:   "https://files.beresin.local",
		})
		require.NoError(t, err)

		meta, rc, err := store.OpenObject(t.Context(), "staging/sample.png")
		require.NoError(t, err)
		body, err := io.ReadAll(rc)
		require.NoError(t, rc.Close())
		require.NoError(t, err)
		assert.Equal(t, "image/png", meta.ContentType)
		assert.Equal(t, int64(4), meta.SizeBytes)
		assert.Equal(t, `"etag-123"`, meta.ETag)
		assert.Equal(t, []byte("data"), body)

		_, _, err = store.OpenObject(t.Context(), "staging/missing.png")
		require.ErrorIs(t, err, boundaries.ErrObjectNotFound)

		// Matching ETag succeeds.
		require.NoError(t, store.CopyObject(t.Context(), boundaries.CopyObjectRequest{
			SourceKey:          "staging/sample.png",
			DestKey:            "public/sample-v1.png",
			ContentType:        "image/png",
			IfMatchETag:        `"etag-123"`,
			ContentDisposition: `attachment; filename="sample.png"`,
			CacheControl:       "private, no-store",
		}))
		mu.Lock()
		assert.Equal(t, "beresin-dev/staging/sample.png", gotCopySource)
		assert.Equal(t, `"etag-123"`, gotIfMatch)
		assert.Equal(t, `attachment; filename="sample.png"`, gotDisposition)
		assert.Equal(t, "private, no-store", gotCacheControl)
		mu.Unlock()

		// Mismatched ETag maps to ErrPreconditionFailed.
		err = store.CopyObject(t.Context(), boundaries.CopyObjectRequest{
			SourceKey:   "staging/sample.png",
			DestKey:     "public/sample-v1.png",
			ContentType: "image/png",
			IfMatchETag: `"stale-etag"`,
		})
		require.ErrorIs(t, err, boundaries.ErrPreconditionFailed)

		// DeleteObject removes object and treats missing keys idempotently.
		require.NoError(t, store.DeleteObject(t.Context(), "staging/sample.png"))
		assert.True(t, gotDeleted.Load())
		require.NoError(t, store.DeleteObject(t.Context(), "staging/missing.png"))
		require.Error(t, store.DeleteObject(t.Context(), ""))
	})
}
