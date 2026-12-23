package boundaries_test

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

func TestS3ObjectStorage(t *testing.T) {
	t.Parallel()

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
}
