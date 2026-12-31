package catalog

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

const (
	sampleUploadPresignTTL         = 10 * time.Minute
	sampleVerifyTimeout            = 15 * time.Second
	sampleDeletePerKeyLimit        = 5 * time.Second
	sampleCleanupMaxTotal          = 30 * time.Second
	maxSamplesPerService           = 50
	maxConcurrentSampleValidations = 2

	sampleStagingPrefix = "staging"
	samplePublicPrefix  = "public"
)

var sampleValidationSlots = make(chan struct{}, maxConcurrentSampleValidations)

var allowedSampleContentTypes = map[string]string{
	"image/png":  ".png",
	"image/jpeg": ".jpg",
	"image/webp": ".webp",
}

// SampleUploadRequest holds the client-supplied metadata for reserving a public sample upload.
type SampleUploadRequest struct {
	FileName    string
	ContentType string
	SizeBytes   int64
}

// PresignedUpload matches contracts/http/v1/schemas/common.yaml#/PresignedUpload.
type PresignedUpload struct {
	FileID    uuid.UUID         `json:"fileId"`
	URL       string            `json:"url"`
	ExpiresAt time.Time         `json:"expiresAt"`
	Headers   map[string]string `json:"headers"`
}

// ReserveServiceSampleUpload validates image type/size and reserves a short-lived upload URL for an unarchived Service.
func (s *Store) ReserveServiceSampleUpload(ctx context.Context, workspaceID, serviceID uuid.UUID, in SampleUploadRequest) (PresignedUpload, error) {
	nameLen := utf8.RuneCountInString(in.FileName)
	if nameLen == 0 || nameLen > 255 {
		return PresignedUpload{}, validationErr("invalid_file_name", "File name must be between 1 and 255 characters.", FieldViolation{
			Pointer: "/fileName",
			Message: "must be between 1 and 255 characters",
		})
	}
	ext, ok := allowedSampleContentTypes[in.ContentType]
	if !ok {
		return PresignedUpload{}, validationErr("invalid_content_type", "Public work samples must be PNG, JPEG, or WebP images.", FieldViolation{
			Pointer: "/contentType",
			Message: "must be image/png, image/jpeg, or image/webp",
		})
	}
	if in.SizeBytes < 1 || in.SizeBytes > boundaries.MaxUploadSizeBytes {
		return PresignedUpload{}, validationErr("invalid_file_size", "File size must be between 1 byte and 10 MB.", FieldViolation{
			Pointer: "/sizeBytes",
			Message: "must be between 1 and 10000000",
		})
	}

	// Verify Service exists in this Workspace and is not archived before touching storage.
	var archivedAt *time.Time
	var generation *uuid.UUID
	err := s.pool.QueryRow(ctx, `
		SELECT s.archived_at, w.demo_storage_generation
		FROM services s JOIN workspaces w ON w.id = s.workspace_id
		WHERE s.workspace_id = $1 AND s.id = $2 AND s.authoring_schema_version = 1
	`, workspaceID, serviceID).Scan(&archivedAt, &generation)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return PresignedUpload{}, ErrNotFound
		}
		return PresignedUpload{}, fmt.Errorf("checking service for sample upload: %w", err)
	}
	if archivedAt != nil {
		return PresignedUpload{}, &ConflictError{
			Code:    "service_archived",
			Message: "Cannot reserve sample uploads for an archived Service.",
		}
	}

	if s.storage == nil {
		return PresignedUpload{}, ErrStorageUnavailable
	}

	fileID := uuid.New()
	storageKey := stagingSampleKey(workspaceID, serviceID, fileID, generation, ext)

	signed, err := s.storage.PresignUpload(ctx, boundaries.UploadPresignRequest{
		Key:         storageKey,
		ContentType: in.ContentType,
		SizeBytes:   in.SizeBytes,
		TTL:         sampleUploadPresignTTL,
	})
	if err != nil {
		return PresignedUpload{}, fmt.Errorf("%w: %w", ErrStorageUnavailable, err)
	}

	tag, err := s.pool.Exec(ctx, `
		INSERT INTO file_uploads (
			id, workspace_id, scope, service_id, is_public,
			file_name, content_type, size_bytes, storage_key, status, created_at
		)
		SELECT $1, w.id, 'service_sample', s.id, FALSE, $4, $5, $6, $7, 'Pending', $8
		FROM workspaces w JOIN services s ON s.workspace_id = w.id
		WHERE w.id = $2 AND s.id = $3 AND s.archived_at IS NULL AND s.authoring_schema_version = 1
		  AND w.demo_storage_generation IS NOT DISTINCT FROM $9
		FOR SHARE OF w, s
	`, fileID, workspaceID, serviceID, in.FileName, in.ContentType, in.SizeBytes, storageKey, time.Now().UTC(), generation)
	if err != nil {
		return PresignedUpload{}, fmt.Errorf("recording sample upload reservation: %w", err)
	}
	if tag.RowsAffected() != 1 {
		return PresignedUpload{}, &ConflictError{
			Code: "sample_upload_unavailable", Message: "The Service changed before the sample could be reserved.",
		}
	}

	headers := signed.Headers
	if headers == nil {
		headers = map[string]string{}
	}

	return PresignedUpload{
		FileID:    fileID,
		URL:       signed.URL,
		ExpiresAt: signed.ExpiresAt,
		Headers:   headers,
	}, nil
}

type sampleFileRecord struct {
	id          uuid.UUID
	contentType string
	sizeBytes   int64
	storageKey  string
	status      string
	isPublic    bool
}

type verifiedSampleObject struct {
	sourceKey    string
	publishedKey string
	contentType  string
	sizeBytes    int64
}

// verifySampleUploadsBeforeTx checks candidate sample IDs, validates the uploaded object's
// actual image bytes, and copies each newly validated sample to an immutable public key
// outside any PostgreSQL transaction so row locks are never held across network I/O.
func (s *Store) verifySampleUploadsBeforeTx(ctx context.Context, workspaceID, serviceID uuid.UUID, sampleFileIDs []uuid.UUID) (map[uuid.UUID]verifiedSampleObject, error) {
	if len(sampleFileIDs) > maxSamplesPerService {
		return nil, validationErr("too_many_samples", "Too many sample files specified.", FieldViolation{
			Pointer: "/sampleFileIds",
			Message: fmt.Sprintf("must contain at most %d items", maxSamplesPerService),
		})
	}

	seen := make(map[uuid.UUID]struct{}, len(sampleFileIDs))
	for i, id := range sampleFileIDs {
		if _, dup := seen[id]; dup {
			return nil, validationErr("duplicate_sample_file_id", "sampleFileIds must not contain duplicates.", FieldViolation{
				Pointer: "/sampleFileIds/" + strconv.Itoa(i),
				Message: "duplicate file ID",
			})
		}
		seen[id] = struct{}{}
	}

	// Verify Service exists and is not archived before running remote storage checks.
	var archivedAt *time.Time
	var generation *uuid.UUID
	err := s.pool.QueryRow(ctx, `
		SELECT s.archived_at, w.demo_storage_generation
		FROM services s JOIN workspaces w ON w.id = s.workspace_id
		WHERE s.workspace_id = $1 AND s.id = $2 AND s.authoring_schema_version = 1
	`, workspaceID, serviceID).Scan(&archivedAt, &generation)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("checking service before sample verification: %w", err)
	}
	if archivedAt != nil {
		return nil, &ConflictError{
			Code:    "service_archived",
			Message: "Archived Services cannot be modified.",
		}
	}

	if len(sampleFileIDs) == 0 {
		return nil, nil
	}

	existingAttached, err := loadAttachedSamples(ctx, s.pool, serviceID)
	if err != nil {
		return nil, err
	}

	records, err := loadCandidateSampleRecords(ctx, s.pool, workspaceID, serviceID, sampleFileIDs, false)
	if err != nil {
		return nil, err
	}

	verified := make(map[uuid.UUID]verifiedSampleObject, len(sampleFileIDs))
	promotedKeys := make([]string, 0, len(sampleFileIDs))
	success := false
	defer func() {
		if !success && len(promotedKeys) > 0 {
			s.cleanupStorageKeys(ctx, promotedKeys)
		}
	}()

	for i, fid := range sampleFileIDs {
		ptr := "/sampleFileIds/" + strconv.Itoa(i)
		rec, ok := records[fid]
		if !ok {
			return nil, validationErr("invalid_sample_file_id", "Sample file must be an upload reserved for this Service.", FieldViolation{
				Pointer: ptr,
				Message: "file not found or not reserved for this Service",
			})
		}

		// Already attached and public samples may be kept or reordered without re-verifying storage.
		if _, alreadyAttached := existingAttached[fid]; alreadyAttached && rec.status == "Claimed" && rec.isPublic {
			continue
		}

		if s.storage == nil {
			return nil, ErrStorageUnavailable
		}

		ext, allowedReserved := allowedSampleContentTypes[rec.contentType]
		if !allowedReserved {
			return nil, validationErr("invalid_uploaded_file", "Reserved content type is not an allowed sample image type.", FieldViolation{
				Pointer: ptr,
				Message: "unsupported image content type",
			})
		}

		meta, validateErr := s.verifySingleUploadedSample(ctx, rec)
		if validateErr != nil {
			if errors.Is(validateErr, boundaries.ErrObjectNotFound) {
				return nil, validationErr("upload_not_completed", "Sample upload has not been uploaded to storage.", FieldViolation{
					Pointer: ptr,
					Message: "upload is not completed",
				})
			}
			var valErr *ValidationError
			if errors.As(validateErr, &valErr) {
				for idx := range valErr.Violations {
					valErr.Violations[idx].Pointer = ptr
				}
				return nil, valErr
			}
			return nil, fmt.Errorf("%w: %w", ErrStorageUnavailable, validateErr)
		}

		// Copy the validated object to a fresh immutable public key outside the presigned PUT scope,
		// guarded by If-Match ETag so concurrent overwrites via the earlier upload grant are rejected.
		publishedKey := publishedSampleKey(workspaceID, serviceID, fid, generation, uuid.NewString(), ext)

		copyCtx, cancelCopy := context.WithTimeout(ctx, sampleVerifyTimeout)
		copyErr := s.storage.CopyObject(copyCtx, boundaries.CopyObjectRequest{
			SourceKey:   rec.storageKey,
			DestKey:     publishedKey,
			ContentType: rec.contentType,
			IfMatchETag: meta.ETag,
		})
		cancelCopy()
		if copyErr != nil {
			if errors.Is(copyErr, boundaries.ErrObjectNotFound) {
				return nil, validationErr("upload_not_completed", "Sample upload has not been uploaded to storage.", FieldViolation{
					Pointer: ptr,
					Message: "upload is not completed",
				})
			}
			if errors.Is(copyErr, boundaries.ErrPreconditionFailed) {
				return nil, validationErr("upload_modified", "Sample upload changed during verification; retry attaching the file.", FieldViolation{
					Pointer: ptr,
					Message: "uploaded object changed during verification",
				})
			}
			return nil, fmt.Errorf("%w: %w", ErrStorageUnavailable, copyErr)
		}

		promotedKeys = append(promotedKeys, publishedKey)
		verified[fid] = verifiedSampleObject{
			sourceKey:    rec.storageKey,
			publishedKey: publishedKey,
			contentType:  meta.ContentType,
			sizeBytes:    meta.SizeBytes,
		}
	}

	success = true
	return verified, nil
}

func (s *Store) verifySingleUploadedSample(ctx context.Context, rec sampleFileRecord) (boundaries.ObjectMetadata, error) {
	openCtx, cancel := context.WithTimeout(ctx, sampleVerifyTimeout)
	defer cancel()

	// Limit open storage responses and decode buffers together.
	select {
	case sampleValidationSlots <- struct{}{}:
		defer func() { <-sampleValidationSlots }()
	case <-openCtx.Done():
		return boundaries.ObjectMetadata{}, openCtx.Err()
	}

	meta, rc, err := s.storage.OpenObject(openCtx, rec.storageKey)
	if err != nil {
		return boundaries.ObjectMetadata{}, err
	}
	defer func() { _ = rc.Close() }()

	if meta.ETag == "" {
		return boundaries.ObjectMetadata{}, errors.New("object storage did not return an ETag for conditional copy")
	}
	if _, allowed := allowedSampleContentTypes[meta.ContentType]; !allowed || meta.ContentType != rec.contentType {
		return boundaries.ObjectMetadata{}, validationErr("invalid_uploaded_file", "Uploaded file content type does not match allowed image type.", FieldViolation{
			Message: "uploaded content type mismatch",
		})
	}
	if meta.SizeBytes < 1 || meta.SizeBytes > boundaries.MaxUploadSizeBytes || meta.SizeBytes != rec.sizeBytes {
		return boundaries.ObjectMetadata{}, validationErr("invalid_uploaded_file", "Uploaded file size is invalid or does not match reservation.", FieldViolation{
			Message: "uploaded file size invalid or mismatched",
		})
	}
	if err := validateSampleImage(rc, rec.contentType, meta.SizeBytes); err != nil {
		if fmtErr, ok := errors.AsType[*imageFormatError](err); ok {
			return boundaries.ObjectMetadata{}, validationErr("invalid_uploaded_file", "Uploaded file is not a valid PNG, JPEG, or WebP image matching the reserved type.", FieldViolation{
				Message: fmtErr.message,
			})
		}
		return boundaries.ObjectMetadata{}, err
	}

	return meta, openCtx.Err()
}

func (s *Store) replaceServiceSamplesInTx(ctx context.Context, tx pgx.Tx, workspaceID, serviceID uuid.UUID, sampleFileIDs []uuid.UUID, verified map[uuid.UUID]verifiedSampleObject) ([]string, error) {
	seen := make(map[uuid.UUID]struct{}, len(sampleFileIDs))
	for _, id := range sampleFileIDs {
		seen[id] = struct{}{}
	}

	existingAttached, err := loadAttachedSamples(ctx, tx, serviceID)
	if err != nil {
		return nil, err
	}

	records, err := loadCandidateSampleRecords(ctx, tx, workspaceID, serviceID, sampleFileIDs, true)
	if err != nil {
		return nil, err
	}

	keysToDeleteAfterCommit := make([]string, 0, len(verified))
	for i, fid := range sampleFileIDs {
		ptr := "/sampleFileIds/" + strconv.Itoa(i)
		rec, ok := records[fid]
		if !ok {
			return nil, validationErr("invalid_sample_file_id", "Sample file must be an upload reserved for this Service.", FieldViolation{
				Pointer: ptr,
				Message: "file not found or not reserved for this Service",
			})
		}
		if _, alreadyAttached := existingAttached[fid]; alreadyAttached && rec.status == "Claimed" && rec.isPublic {
			// A concurrent PATCH may have already promoted and attached this sample before our TX locked the row.
			// Keep the already-committed public key and schedule our unused duplicate copy for deletion after commit.
			if v, hadPromoted := verified[fid]; hadPromoted {
				if v.publishedKey != "" && v.publishedKey != rec.storageKey {
					keysToDeleteAfterCommit = append(keysToDeleteAfterCommit, v.publishedKey)
				}
				delete(verified, fid)
			}
			continue
		}
		v, ok := verified[fid]
		if !ok || v.sourceKey != rec.storageKey || v.contentType != rec.contentType || v.sizeBytes != rec.sizeBytes {
			return nil, validationErr("upload_not_completed", "Sample upload verification state changed; retry update.", FieldViolation{
				Pointer: ptr,
				Message: "upload was not verified",
			})
		}
	}

	// Detach samples removed from sampleFileIds and mark them non-public.
	removedIDs := make([]uuid.UUID, 0)
	for existingID, existingKey := range existingAttached {
		if _, keep := seen[existingID]; !keep {
			removedIDs = append(removedIDs, existingID)
			if existingKey != "" {
				keysToDeleteAfterCommit = append(keysToDeleteAfterCommit, existingKey)
			}
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM service_samples WHERE service_id = $1`, serviceID); err != nil {
		return nil, fmt.Errorf("clearing service samples: %w", err)
	}
	if len(removedIDs) > 0 {
		if _, err := tx.Exec(ctx, `
			UPDATE file_uploads
			SET is_public = FALSE, status = 'Completed'
			WHERE id = ANY($1) AND workspace_id = $2 AND service_id = $3
		`, removedIDs, workspaceID, serviceID); err != nil {
			return nil, fmt.Errorf("marking removed samples non-public: %w", err)
		}
	}

	now := time.Now().UTC()
	for pos, fid := range sampleFileIDs {
		if v, promoted := verified[fid]; promoted {
			if _, err := tx.Exec(ctx, `
				UPDATE file_uploads
				SET storage_key = $2,
				    status = 'Claimed',
				    is_public = TRUE,
				    claimed_at = COALESCE(claimed_at, $3)
				WHERE id = $1
			`, fid, v.publishedKey, now); err != nil {
				return nil, fmt.Errorf("claiming promoted sample file %s: %w", fid, err)
			}
			if v.sourceKey != "" && v.sourceKey != v.publishedKey {
				keysToDeleteAfterCommit = append(keysToDeleteAfterCommit, v.sourceKey)
			}
		} else {
			if _, err := tx.Exec(ctx, `
				UPDATE file_uploads
				SET status = 'Claimed',
				    is_public = TRUE,
				    claimed_at = COALESCE(claimed_at, $2)
				WHERE id = $1
			`, fid, now); err != nil {
				return nil, fmt.Errorf("claiming sample file %s: %w", fid, err)
			}
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO service_samples (service_id, file_id, position)
			VALUES ($1, $2, $3)
		`, serviceID, fid, pos); err != nil {
			return nil, fmt.Errorf("attaching sample file %s: %w", fid, err)
		}
	}

	return keysToDeleteAfterCommit, nil
}

func (s *Store) cleanupPromotedSamples(ctx context.Context, verified map[uuid.UUID]verifiedSampleObject) {
	if len(verified) == 0 {
		return
	}
	keys := make([]string, 0, len(verified))
	for _, v := range verified {
		if v.publishedKey != "" {
			keys = append(keys, v.publishedKey)
		}
	}
	s.cleanupStorageKeys(ctx, keys)
}

func (s *Store) cleanupStorageKeys(ctx context.Context, keys []string) {
	if s.storage == nil || len(keys) == 0 {
		return
	}
	totalCtx, cancelTotal := context.WithTimeout(context.WithoutCancel(ctx), sampleCleanupMaxTotal)
	defer cancelTotal()
	for _, key := range keys {
		if key == "" {
			continue
		}
		if totalCtx.Err() != nil {
			slog.Default().WarnContext(totalCtx, "sample object cleanup timed out with remaining keys", "next_key", key, "error", totalCtx.Err())
			return
		}
		keyCtx, cancelKey := context.WithTimeout(totalCtx, sampleDeletePerKeyLimit)
		err := s.storage.DeleteObject(keyCtx, key)
		cancelKey()
		if err != nil {
			slog.Default().WarnContext(totalCtx, "best-effort sample object deletion failed", "storage_key", key, "error", err)
		}
	}
}

func stagingSampleKey(workspaceID, serviceID, fileID uuid.UUID, generation *uuid.UUID, ext string) string {
	return boundaries.WorkspaceStorageKey(sampleStagingPrefix, "workspaces", workspaceID, generation,
		"services/"+serviceID.String()+"/samples/"+fileID.String()+ext)
}

func publishedSampleKey(workspaceID, serviceID, fileID uuid.UUID, generation *uuid.UUID, publishID, ext string) string {
	return boundaries.WorkspaceStorageKey(samplePublicPrefix, "workspaces", workspaceID, generation,
		"services/"+serviceID.String()+"/samples/"+fileID.String()+"-"+publishID+ext)
}

func loadAttachedSamples(ctx context.Context, q dbQuerier, serviceID uuid.UUID) (map[uuid.UUID]string, error) {
	rows, err := q.Query(ctx, `
		SELECT ss.file_id, f.storage_key
		FROM service_samples ss
		JOIN file_uploads f ON f.id = ss.file_id
		WHERE ss.service_id = $1
	`, serviceID)
	if err != nil {
		return nil, fmt.Errorf("loading existing service samples: %w", err)
	}
	defer rows.Close()

	attached := make(map[uuid.UUID]string)
	for rows.Next() {
		var fid uuid.UUID
		var storageKey string
		if err := rows.Scan(&fid, &storageKey); err != nil {
			return nil, fmt.Errorf("scanning existing sample id: %w", err)
		}
		attached[fid] = storageKey
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterating existing sample ids: %w", err)
	}
	return attached, nil
}

func loadCandidateSampleRecords(ctx context.Context, q dbQuerier, workspaceID, serviceID uuid.UUID, sampleFileIDs []uuid.UUID, forUpdate bool) (map[uuid.UUID]sampleFileRecord, error) {
	records := make(map[uuid.UUID]sampleFileRecord, len(sampleFileIDs))
	if len(sampleFileIDs) == 0 {
		return records, nil
	}

	query := `
		SELECT id, content_type, size_bytes, storage_key, status, is_public
		FROM file_uploads
		WHERE id = ANY($1)
		  AND workspace_id = $2
		  AND service_id = $3
		  AND scope = 'service_sample'
	`
	if forUpdate {
		query += ` FOR UPDATE`
	}

	rows, err := q.Query(ctx, query, sampleFileIDs, workspaceID, serviceID)
	if err != nil {
		return nil, fmt.Errorf("loading candidate sample uploads: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var rec sampleFileRecord
		if err := rows.Scan(&rec.id, &rec.contentType, &rec.sizeBytes, &rec.storageKey, &rec.status, &rec.isPublic); err != nil {
			return nil, fmt.Errorf("scanning candidate sample upload: %w", err)
		}
		records[rec.id] = rec
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterating candidate sample uploads: %w", err)
	}
	return records, nil
}
