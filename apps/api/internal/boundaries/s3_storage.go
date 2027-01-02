package boundaries

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/aws/smithy-go"
	smithyhttp "github.com/aws/smithy-go/transport/http"
)

const s3HTTPTimeout = 15 * time.Second

// S3Config holds generic S3-compatible object storage configuration (e.g. Cloudflare R2).
type S3Config struct {
	Endpoint        string
	Region          string
	Bucket          string
	AccessKeyID     string
	SecretAccessKey string
	PublicBaseURL   string
}

// IsConfigured reports whether the fields needed to access the bucket are present.
func (c S3Config) IsConfigured() bool {
	return c.Endpoint != "" && c.Bucket != "" && c.AccessKeyID != "" && c.SecretAccessKey != ""
}

// S3ObjectStorage implements ObjectStorage against Cloudflare R2 or any S3-compatible endpoint.
type S3ObjectStorage struct {
	client        *s3.Client
	presignClient *s3.PresignClient
	bucket        string
	publicBaseURL string
}

// NewS3ObjectStorage builds an S3-compatible ObjectStorage adapter configured via generic STORAGE_* values.
func NewS3ObjectStorage(cfg S3Config) (*S3ObjectStorage, error) {
	if !cfg.IsConfigured() {
		return nil, errors.New("storage endpoint, bucket, access key ID, and secret access key are required")
	}

	region := cfg.Region
	if region == "" {
		region = "auto"
	}

	awsCfg := aws.Config{
		Region:      region,
		Credentials: credentials.NewStaticCredentialsProvider(cfg.AccessKeyID, cfg.SecretAccessKey, ""),
		HTTPClient:  &http.Client{Timeout: s3HTTPTimeout},
	}

	client := s3.NewFromConfig(awsCfg, func(o *s3.Options) {
		o.BaseEndpoint = aws.String(cfg.Endpoint)
		o.UsePathStyle = true
	})

	return &S3ObjectStorage{
		client:        client,
		presignClient: s3.NewPresignClient(client),
		bucket:        cfg.Bucket,
		publicBaseURL: strings.TrimRight(cfg.PublicBaseURL, "/"),
	}, nil
}

// PresignUpload creates a short-lived SigV4 presigned PUT URL bound to Content-Type and Content-Length.
func (s *S3ObjectStorage) PresignUpload(ctx context.Context, req UploadPresignRequest) (PresignedURL, error) {
	if err := validatePresignUploadRequest(req); err != nil {
		return PresignedURL{}, err
	}
	ttl := req.TTL
	if ttl <= 0 {
		ttl = 5 * time.Minute
	}

	key := strings.TrimLeft(req.Key, "/")
	signed, err := s.presignClient.PresignPutObject(ctx, &s3.PutObjectInput{
		Bucket:        aws.String(s.bucket),
		Key:           aws.String(key),
		ContentType:   aws.String(req.ContentType),
		ContentLength: aws.Int64(req.SizeBytes),
	}, s3.WithPresignExpires(ttl))
	if err != nil {
		return PresignedURL{}, fmt.Errorf("presigning upload for %s: %w", key, err)
	}

	headers := flattenSignedHeaders(signed.SignedHeader)
	headers["Content-Type"] = req.ContentType
	headers["Content-Length"] = strconv.FormatInt(req.SizeBytes, 10)

	return PresignedURL{
		URL:       signed.URL,
		ExpiresAt: time.Now().UTC().Add(ttl),
		Headers:   headers,
	}, nil
}

// PresignDownload creates a short-lived SigV4 presigned GET URL for private object downloads.
func (s *S3ObjectStorage) PresignDownload(ctx context.Context, key string, ttl time.Duration) (PresignedURL, error) {
	if key == "" {
		return PresignedURL{}, errors.New("storage key is required")
	}
	if ttl <= 0 {
		ttl = 5 * time.Minute
	}

	trimmed := strings.TrimLeft(key, "/")
	signed, err := s.presignClient.PresignGetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(trimmed),
	}, s3.WithPresignExpires(ttl))
	if err != nil {
		return PresignedURL{}, fmt.Errorf("presigning download for %s: %w", trimmed, err)
	}

	return PresignedURL{
		URL:       signed.URL,
		ExpiresAt: time.Now().UTC().Add(ttl),
		Headers:   flattenSignedHeaders(signed.SignedHeader),
	}, nil
}

// HeadObject verifies object existence and returns its stored Content-Type, Content-Length, and ETag.
func (s *S3ObjectStorage) HeadObject(ctx context.Context, key string) (ObjectMetadata, error) {
	trimmed := strings.TrimLeft(key, "/")
	out, err := s.client.HeadObject(ctx, &s3.HeadObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(trimmed),
	})
	if err != nil {
		if isS3NotFound(err) {
			return ObjectMetadata{}, ErrObjectNotFound
		}
		return ObjectMetadata{}, fmt.Errorf("head object %s: %w", trimmed, err)
	}

	return ObjectMetadata{
		ContentType: normalizeContentType(out.ContentType),
		SizeBytes:   aws.ToInt64(out.ContentLength),
		ETag:        aws.ToString(out.ETag),
	}, nil
}

// OpenObject opens a stored object and returns its metadata alongside a streaming reader.
func (s *S3ObjectStorage) OpenObject(ctx context.Context, key string) (ObjectMetadata, io.ReadCloser, error) {
	trimmed := strings.TrimLeft(key, "/")
	if trimmed == "" {
		return ObjectMetadata{}, nil, errors.New("storage key is required")
	}
	out, err := s.client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(trimmed),
	})
	if err != nil {
		if isS3NotFound(err) {
			return ObjectMetadata{}, nil, ErrObjectNotFound
		}
		return ObjectMetadata{}, nil, fmt.Errorf("get object %s: %w", trimmed, err)
	}

	return ObjectMetadata{
		ContentType: normalizeContentType(out.ContentType),
		SizeBytes:   aws.ToInt64(out.ContentLength),
		ETag:        aws.ToString(out.ETag),
	}, out.Body, nil
}

// CopyObject copies an object within the bucket, optionally replacing Content-Type and enforcing CopySourceIfMatch.
func (s *S3ObjectStorage) CopyObject(ctx context.Context, req CopyObjectRequest) error {
	trimmedSrc := strings.TrimLeft(req.SourceKey, "/")
	trimmedDst := strings.TrimLeft(req.DestKey, "/")
	if trimmedSrc == "" || trimmedDst == "" {
		return errors.New("source and destination keys are required")
	}

	copySource := fmt.Sprintf("%s/%s", url.PathEscape(s.bucket), escapeKey(trimmedSrc))
	input := &s3.CopyObjectInput{
		Bucket:     aws.String(s.bucket),
		Key:        aws.String(trimmedDst),
		CopySource: aws.String(copySource),
	}
	if req.ContentType != "" {
		input.MetadataDirective = types.MetadataDirectiveReplace
		input.ContentType = aws.String(req.ContentType)
	}
	if req.ContentDisposition != "" {
		input.MetadataDirective = types.MetadataDirectiveReplace
		input.ContentDisposition = aws.String(req.ContentDisposition)
	}
	if req.CacheControl != "" {
		input.MetadataDirective = types.MetadataDirectiveReplace
		input.CacheControl = aws.String(req.CacheControl)
	}
	if req.IfMatchETag != "" {
		input.CopySourceIfMatch = aws.String(req.IfMatchETag)
	}

	if _, err := s.client.CopyObject(ctx, input); err != nil {
		if isS3PreconditionFailed(err) {
			return ErrPreconditionFailed
		}
		if isS3NotFound(err) {
			return ErrObjectNotFound
		}
		return fmt.Errorf("copying object %s to %s: %w", trimmedSrc, trimmedDst, err)
	}
	return nil
}

// DeleteObject deletes a single object key (idempotent if the object does not exist).
func (s *S3ObjectStorage) DeleteObject(ctx context.Context, key string) error {
	trimmed := strings.TrimLeft(key, "/")
	if trimmed == "" {
		return errors.New("storage key is required")
	}
	if _, err := s.client.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(trimmed),
	}); err != nil {
		if isS3NotFound(err) {
			return nil
		}
		return fmt.Errorf("deleting object %s: %w", trimmed, err)
	}
	return nil
}

// PublicURL returns the public URI for a public object key under STORAGE_PUBLIC_BASE_URL.
func (s *S3ObjectStorage) PublicURL(key string) string {
	if s.publicBaseURL == "" {
		return ""
	}
	return fmt.Sprintf("%s/%s", s.publicBaseURL, escapeKey(key))
}

// DeletePrefix deletes all objects sharing the given non-empty key prefix.
func (s *S3ObjectStorage) DeletePrefix(ctx context.Context, prefix string) error {
	trimmed := strings.TrimLeft(prefix, "/")
	if trimmed == "" {
		return errors.New("storage delete prefix must not be empty")
	}

	paginator := s3.NewListObjectsV2Paginator(s.client, &s3.ListObjectsV2Input{
		Bucket: aws.String(s.bucket),
		Prefix: aws.String(trimmed),
	})

	for paginator.HasMorePages() {
		page, err := paginator.NextPage(ctx)
		if err != nil {
			return fmt.Errorf("listing objects under prefix %s: %w", trimmed, err)
		}
		if len(page.Contents) == 0 {
			continue
		}
		ids := make([]types.ObjectIdentifier, 0, len(page.Contents))
		for _, obj := range page.Contents {
			if obj.Key != nil {
				ids = append(ids, types.ObjectIdentifier{Key: obj.Key})
			}
		}
		if len(ids) == 0 {
			continue
		}
		delOut, err := s.client.DeleteObjects(ctx, &s3.DeleteObjectsInput{
			Bucket: aws.String(s.bucket),
			Delete: &types.Delete{Objects: ids, Quiet: aws.Bool(true)},
		})
		if err != nil {
			return fmt.Errorf("deleting objects under prefix %s: %w", trimmed, err)
		}
		if len(delOut.Errors) > 0 {
			return fmt.Errorf("partial failure deleting objects under prefix %s (%d errors, first key=%q code=%q)",
				trimmed,
				len(delOut.Errors),
				aws.ToString(delOut.Errors[0].Key),
				aws.ToString(delOut.Errors[0].Code),
			)
		}
	}
	return nil
}

func flattenSignedHeaders(signed http.Header) map[string]string {
	headers := make(map[string]string, len(signed))
	for k, vals := range signed {
		if len(vals) > 0 && !strings.EqualFold(k, "Host") {
			headers[k] = vals[0]
		}
	}
	return headers
}

func normalizeContentType(raw *string) string {
	if raw == nil {
		return ""
	}
	return strings.TrimSpace(strings.Split(*raw, ";")[0])
}

func isS3NotFound(err error) bool {
	return isS3Error(err, http.StatusNotFound, "NotFound", "NoSuchKey", "404")
}

func isS3PreconditionFailed(err error) bool {
	return isS3Error(err, http.StatusPreconditionFailed, "PreconditionFailed", "412")
}

func isS3Error(err error, statusCode int, codes ...string) bool {
	if respErr, ok := errors.AsType[*smithyhttp.ResponseError](err); ok && respErr.HTTPStatusCode() == statusCode {
		return true
	}
	if apiErr, ok := errors.AsType[smithy.APIError](err); ok {
		got := apiErr.ErrorCode()
		for _, code := range codes {
			if got == code {
				return true
			}
		}
	}
	return false
}
