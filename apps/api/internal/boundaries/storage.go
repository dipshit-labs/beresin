package boundaries

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// MaxUploadSizeBytes matches UploadSizeBytes in contracts/http/v1/schemas/common.yaml (10 MB decimal).
const MaxUploadSizeBytes = 10_000_000

// ErrObjectNotFound indicates an object does not exist in object storage.
var ErrObjectNotFound = errors.New("object not found")

// ErrPreconditionFailed indicates a conditional storage operation failed because the object changed.
var ErrPreconditionFailed = errors.New("object precondition failed")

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
	ETag        string
}

// CopyObjectRequest describes an intra-bucket object copy with optional optimistic concurrency check.
type CopyObjectRequest struct {
	SourceKey          string
	DestKey            string
	ContentType        string
	ContentDisposition string
	CacheControl       string
	IfMatchETag        string
}

// ObjectStorage defines the S3-compatible object storage boundary (Cloudflare R2).
type ObjectStorage interface {
	PresignUpload(ctx context.Context, req UploadPresignRequest) (PresignedURL, error)
	PresignDownload(ctx context.Context, key string, ttl time.Duration) (PresignedURL, error)
	HeadObject(ctx context.Context, key string) (ObjectMetadata, error)
	OpenObject(ctx context.Context, key string) (ObjectMetadata, io.ReadCloser, error)
	CopyObject(ctx context.Context, req CopyObjectRequest) error
	DeleteObject(ctx context.Context, key string) error
	PublicURL(key string) string
	DeletePrefix(ctx context.Context, prefix string) error
}

type stubObject struct {
	meta ObjectMetadata
	data []byte
}

// StubObjectStorage validates upload limits and records storage operations in memory for tests.
type StubObjectStorage struct {
	mu              sync.Mutex
	baseURL         string
	clock           func() time.Time
	uploads         []UploadPresignRequest
	downloads       []string
	deletedPrefixes []string
	objects         map[string]stubObject
}

// SetClock configures an explicit clock for presigned URL expiration timestamps in tests.
func (s *StubObjectStorage) SetClock(clock func() time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.clock = clock
}

func (s *StubObjectStorage) now() time.Time {
	if s.clock != nil {
		return s.clock().UTC()
	}
	return time.Now().UTC()
}

// NewStubObjectStorage returns an in-memory object-storage stub for tests.
func NewStubObjectStorage(baseURL string) *StubObjectStorage {
	if baseURL == "" {
		baseURL = "https://storage.stub.local"
	}
	return &StubObjectStorage{
		baseURL: strings.TrimRight(baseURL, "/"),
		objects: make(map[string]stubObject),
	}
}

// PutObject records a completed object with its exact bytes in memory for tests.
func (s *StubObjectStorage) PutObject(key, contentType string, data []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	copied := make([]byte, len(data))
	copy(copied, data)
	sizeBytes := int64(len(copied))
	s.objects[strings.TrimLeft(key, "/")] = stubObject{
		meta: ObjectMetadata{
			ContentType: contentType,
			SizeBytes:   sizeBytes,
			ETag:        computeStubETag(contentType, sizeBytes, copied),
		},
		data: copied,
	}
}

// HasObject reports whether key currently exists in the stub store.
func (s *StubObjectStorage) HasObject(key string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ok := s.objects[strings.TrimLeft(key, "/")]
	return ok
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
		ExpiresAt: s.now().Add(ttl),
		Headers: map[string]string{
			"Content-Type":   req.ContentType,
			"Content-Length": strconv.FormatInt(req.SizeBytes, 10),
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
		ExpiresAt: s.now().Add(ttl),
		Headers:   map[string]string{},
	}, nil
}

// HeadObject checks whether key has been uploaded in the stub store.
func (s *StubObjectStorage) HeadObject(_ context.Context, key string) (ObjectMetadata, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	obj, ok := s.objects[strings.TrimLeft(key, "/")]
	if !ok {
		return ObjectMetadata{}, ErrObjectNotFound
	}
	return obj.meta, nil
}

// OpenObject returns the object metadata and a reader over its stored bytes.
func (s *StubObjectStorage) OpenObject(_ context.Context, key string) (ObjectMetadata, io.ReadCloser, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	obj, ok := s.objects[strings.TrimLeft(key, "/")]
	if !ok {
		return ObjectMetadata{}, nil, ErrObjectNotFound
	}
	copied := make([]byte, len(obj.data))
	copy(copied, obj.data)
	return obj.meta, io.NopCloser(bytes.NewReader(copied)), nil
}

// CopyObject copies an object inside the stub store, enforcing IfMatchETag when non-empty.
func (s *StubObjectStorage) CopyObject(_ context.Context, req CopyObjectRequest) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	srcTrimmed := strings.TrimLeft(req.SourceKey, "/")
	dstTrimmed := strings.TrimLeft(req.DestKey, "/")
	if srcTrimmed == "" || dstTrimmed == "" {
		return errors.New("source and destination keys are required")
	}
	src, ok := s.objects[srcTrimmed]
	if !ok {
		return ErrObjectNotFound
	}
	if req.IfMatchETag != "" && src.meta.ETag != req.IfMatchETag {
		return ErrPreconditionFailed
	}
	copied := make([]byte, len(src.data))
	copy(copied, src.data)
	ct := req.ContentType
	if ct == "" {
		ct = src.meta.ContentType
	}
	s.objects[dstTrimmed] = stubObject{
		meta: ObjectMetadata{
			ContentType: ct,
			SizeBytes:   src.meta.SizeBytes,
			ETag:        computeStubETag(ct, src.meta.SizeBytes, copied),
		},
		data: copied,
	}
	return nil
}

// DeleteObject removes a single object from the stub store (idempotent when missing).
func (s *StubObjectStorage) DeleteObject(_ context.Context, key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	trimmed := strings.TrimLeft(key, "/")
	if trimmed == "" {
		return errors.New("storage key is required")
	}
	delete(s.objects, trimmed)
	return nil
}

func computeStubETag(contentType string, sizeBytes int64, data []byte) string {
	h := sha256.New()
	_, _ = h.Write([]byte(contentType))
	var sz [8]byte
	binary.LittleEndian.PutUint64(sz[:], uint64(max(sizeBytes, 0)))
	_, _ = h.Write(sz[:])
	_, _ = h.Write(data)
	sum := h.Sum(nil)
	return `"` + hex.EncodeToString(sum[:16]) + `"`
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

// IsAllowedUploadContentType reports the supported MIME types for private files.
func IsAllowedUploadContentType(contentType string) bool {
	_, ok := allowedContentTypes[contentType]
	return ok
}

func validatePresignUploadRequest(req UploadPresignRequest) error {
	if req.Key == "" {
		return fmt.Errorf("storage key is required")
	}
	if !IsAllowedUploadContentType(req.ContentType) {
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
