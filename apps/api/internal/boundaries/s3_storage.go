package boundaries

import (
	"context"
	"errors"
	"fmt"
	"net/http"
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

// IsConfigured reports whether the required S3/R2 storage fields are present.
func (c S3Config) IsConfigured() bool {
	return c.Endpoint != "" && c.Bucket != "" && c.AccessKeyID != "" && c.SecretAccessKey != "" && c.PublicBaseURL != ""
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
		return nil, errors.New("storage endpoint, bucket, access key ID, secret access key, and public base URL are required")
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

// HeadObject verifies object existence and returns its stored Content-Type and Content-Length.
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

	contentType := ""
	if out.ContentType != nil {
		contentType = strings.TrimSpace(strings.Split(*out.ContentType, ";")[0])
	}
	var sizeBytes int64
	if out.ContentLength != nil {
		sizeBytes = *out.ContentLength
	}
	return ObjectMetadata{
		ContentType: contentType,
		SizeBytes:   sizeBytes,
	}, nil
}

// PublicURL returns the public URI for a public object key under STORAGE_PUBLIC_BASE_URL.
func (s *S3ObjectStorage) PublicURL(key string) string {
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

func isS3NotFound(err error) bool {
	if respErr, ok := errors.AsType[*smithyhttp.ResponseError](err); ok && respErr.HTTPStatusCode() == http.StatusNotFound {
		return true
	}
	if apiErr, ok := errors.AsType[smithy.APIError](err); ok {
		code := apiErr.ErrorCode()
		return code == "NotFound" || code == "NoSuchKey" || code == "404"
	}
	return false
}
