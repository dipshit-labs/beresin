package boundaries

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"sync"
	"time"
)

const MaxUploadSizeBytes = 10 * 1024 * 1024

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

// ObjectStorage defines the S3-compatible object storage boundary (Cloudflare R2).
type ObjectStorage interface {
	PresignUpload(ctx context.Context, req UploadPresignRequest) (PresignedURL, error)
	PresignDownload(ctx context.Context, key string, ttl time.Duration) (PresignedURL, error)
	DeletePrefix(ctx context.Context, prefix string) error
}

// StubObjectStorage validates upload limits and records storage operations in memory.
type StubObjectStorage struct {
	mu              sync.Mutex
	baseURL         string
	uploads         []UploadPresignRequest
	downloads       []string
	deletedPrefixes []string
	err             error
}

// NewStubObjectStorage returns an in-memory object-storage stub for tests and local runs.
func NewStubObjectStorage(baseURL string) *StubObjectStorage {
	if baseURL == "" {
		baseURL = "https://storage.stub.local"
	}
	return &StubObjectStorage{baseURL: strings.TrimRight(baseURL, "/")}
}

// SetError injects an error returned by subsequent storage operations.
func (s *StubObjectStorage) SetError(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.err = err
}

// PresignUpload validates content type and size limits and returns a deterministic stub URL.
func (s *StubObjectStorage) PresignUpload(_ context.Context, req UploadPresignRequest) (PresignedURL, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return PresignedURL{}, s.err
	}
	if req.Key == "" {
		return PresignedURL{}, fmt.Errorf("storage key is required")
	}
	if _, ok := allowedContentTypes[req.ContentType]; !ok {
		return PresignedURL{}, fmt.Errorf("unsupported content type %q", req.ContentType)
	}
	if req.SizeBytes < 1 || req.SizeBytes > MaxUploadSizeBytes {
		return PresignedURL{}, fmt.Errorf("file size %d outside allowed range 1..%d", req.SizeBytes, MaxUploadSizeBytes)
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
	if s.err != nil {
		return PresignedURL{}, s.err
	}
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

// DeletePrefix records a prefix deletion (used by demo Workspace resets).
func (s *StubObjectStorage) DeletePrefix(_ context.Context, prefix string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return s.err
	}
	s.deletedPrefixes = append(s.deletedPrefixes, prefix)
	return nil
}

// DeletedPrefixes returns a defensive copy of recorded deleted prefixes.
func (s *StubObjectStorage) DeletedPrefixes() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]string, len(s.deletedPrefixes))
	copy(out, s.deletedPrefixes)
	return out
}

func escapeKey(key string) string {
	parts := strings.Split(strings.TrimLeft(key, "/"), "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return strings.Join(parts, "/")
}
