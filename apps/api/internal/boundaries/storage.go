package boundaries

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"sync"
	"time"
)

// MaxUploadSizeBytes matches UploadSizeBytes in contracts/http/v1/schemas/common.yaml (10 MB decimal).
const MaxUploadSizeBytes = 10_000_000

// ErrObjectNotFound indicates an object does not exist in object storage.
var ErrObjectNotFound = errors.New("object not found")

var allowedContentTypes = map[string]struct{}{
	"image/png":       {},
	"image/jpeg":      {},
	"image/webp":      {},
	"application/pdf": {},
}

// UploadPresignRequest describes a short-lived upload URL reservation.
type UploadPresignRequest struct {
	Key         string
	ContentType string
	SizeBytes   int64
	TTL         time.Duration
}

// PresignedURL is a short-lived signed object-storage URL and required headers.
type PresignedURL struct {
	URL       string
	ExpiresAt time.Time
	Headers   map[string]string
}

// ObjectMetadata reports verified metadata for a stored object.
type ObjectMetadata struct {
	ContentType string
	SizeBytes   int64
}

// ObjectStorage defines the S3-compatible object storage boundary (Cloudflare R2).
type ObjectStorage interface {
	PresignUpload(ctx context.Context, req UploadPresignRequest) (PresignedURL, error)
	PresignDownload(ctx context.Context, key string, ttl time.Duration) (PresignedURL, error)
	HeadObject(ctx context.Context, key string) (ObjectMetadata, error)
	PublicURL(key string) string
	DeletePrefix(ctx context.Context, prefix string) error
}

// StubObjectStorage validates upload limits and records storage operations in memory for tests.
type StubObjectStorage struct {
	mu              sync.Mutex
	baseURL         string
	uploads         []UploadPresignRequest
	downloads       []string
	deletedPrefixes []string
	objects         map[string]ObjectMetadata
}

// NewStubObjectStorage returns an in-memory object-storage stub for tests.
func NewStubObjectStorage(baseURL string) *StubObjectStorage {
	if baseURL == "" {
		baseURL = "https://storage.stub.local"
	}
	return &StubObjectStorage{
		baseURL: strings.TrimRight(baseURL, "/"),
		objects: make(map[string]ObjectMetadata),
	}
}

// PutObject records a completed object in memory so HeadObject verifies it during tests.
func (s *StubObjectStorage) PutObject(key, contentType string, sizeBytes int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.objects[strings.TrimLeft(key, "/")] = ObjectMetadata{
		ContentType: contentType,
		SizeBytes:   sizeBytes,
	}
}

// PresignUpload validates content type and size limits and returns a deterministic stub URL.
func (s *StubObjectStorage) PresignUpload(_ context.Context, req UploadPresignRequest) (PresignedURL, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := validatePresignUploadRequest(req); err != nil {
		return PresignedURL{}, err
	}
	ttl := req.TTL
	if ttl <= 0 {
		ttl = 5 * time.Minute
	}

	s.uploads = append(s.uploads, req)
	return PresignedURL{
		URL:       fmt.Sprintf("%s/upload/%s?sig=stub", s.baseURL, escapeKey(req.Key)),
		ExpiresAt: time.Now().UTC().Add(ttl),
		Headers: map[string]string{
			"Content-Type": req.ContentType,
		},
	}, nil
}

// PresignDownload returns a deterministic short-lived stub download URL.
func (s *StubObjectStorage) PresignDownload(_ context.Context, key string, ttl time.Duration) (PresignedURL, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if key == "" {
		return PresignedURL{}, fmt.Errorf("storage key is required")
	}
	if ttl <= 0 {
		ttl = 5 * time.Minute
	}

	s.downloads = append(s.downloads, key)
	return PresignedURL{
		URL:       fmt.Sprintf("%s/download/%s?sig=stub", s.baseURL, escapeKey(key)),
		ExpiresAt: time.Now().UTC().Add(ttl),
		Headers:   map[string]string{},
	}, nil
}

// HeadObject checks whether key has been uploaded in the stub store.
func (s *StubObjectStorage) HeadObject(_ context.Context, key string) (ObjectMetadata, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	meta, ok := s.objects[strings.TrimLeft(key, "/")]
	if !ok {
		return ObjectMetadata{}, ErrObjectNotFound
	}
	return meta, nil
}

// PublicURL builds a public URL for an attached public sample object.
func (s *StubObjectStorage) PublicURL(key string) string {
	return fmt.Sprintf("%s/%s", s.baseURL, escapeKey(key))
}

// DeletePrefix records a prefix deletion (used by demo Workspace resets) and removes matching stub objects.
func (s *StubObjectStorage) DeletePrefix(_ context.Context, prefix string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.deletedPrefixes = append(s.deletedPrefixes, prefix)
	trimmed := strings.TrimLeft(prefix, "/")
	for k := range s.objects {
		if strings.HasPrefix(k, trimmed) {
			delete(s.objects, k)
		}
	}
	return nil
}

// Uploads returns a defensive copy of all recorded upload presign requests.
func (s *StubObjectStorage) Uploads() []UploadPresignRequest {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]UploadPresignRequest, len(s.uploads))
	copy(out, s.uploads)
	return out
}

// Downloads returns a defensive copy of all recorded download keys.
func (s *StubObjectStorage) Downloads() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]string, len(s.downloads))
	copy(out, s.downloads)
	return out
}

// DeletedPrefixes returns a defensive copy of recorded deleted prefixes.
func (s *StubObjectStorage) DeletedPrefixes() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]string, len(s.deletedPrefixes))
	copy(out, s.deletedPrefixes)
	return out
}

func validatePresignUploadRequest(req UploadPresignRequest) error {
	if req.Key == "" {
		return fmt.Errorf("storage key is required")
	}
	if _, ok := allowedContentTypes[req.ContentType]; !ok {
		return fmt.Errorf("unsupported content type %q", req.ContentType)
	}
	if req.SizeBytes < 1 || req.SizeBytes > MaxUploadSizeBytes {
		return fmt.Errorf("file size %d outside allowed range 1..%d", req.SizeBytes, MaxUploadSizeBytes)
	}
	return nil
}

func escapeKey(key string) string {
	parts := strings.Split(strings.TrimLeft(key, "/"), "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return strings.Join(parts, "/")
}
