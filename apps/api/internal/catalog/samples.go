package catalog

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

const (
	sampleUploadPresignTTL = 10 * time.Minute
	sampleHeadTimeout      = 10 * time.Second
	maxSamplesPerService   = 50
)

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
	err := s.pool.QueryRow(ctx, `
		SELECT archived_at
		FROM services
		WHERE workspace_id = $1 AND id = $2
	`, workspaceID, serviceID).Scan(&archivedAt)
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
	storageKey := fmt.Sprintf("workspaces/%s/services/%s/samples/%s%s", workspaceID.String(), serviceID.String(), fileID.String(), ext)

	signed, err := s.storage.PresignUpload(ctx, boundaries.UploadPresignRequest{
		Key:         storageKey,
		ContentType: in.ContentType,
		SizeBytes:   in.SizeBytes,
		TTL:         sampleUploadPresignTTL,
	})
	if err != nil {
		return PresignedUpload{}, fmt.Errorf("%w: %w", ErrStorageUnavailable, err)
	}

	if _, err := s.pool.Exec(ctx, `
		INSERT INTO file_uploads (
			id, workspace_id, scope, service_id, is_public,
			file_name, content_type, size_bytes, storage_key, status, created_at
		) VALUES (
			$1, $2, 'service_sample', $3, FALSE,
			$4, $5, $6, $7, 'Pending', $8
		)
	`, fileID, workspaceID, serviceID, in.FileName, in.ContentType, in.SizeBytes, storageKey, time.Now().UTC()); err != nil {
		return PresignedUpload{}, fmt.Errorf("recording sample upload reservation: %w", err)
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
	storageKey  string
	contentType string
	sizeBytes   int64
}

// verifySampleUploadsBeforeTx checks candidate sample IDs and verifies unattached uploads
// via HeadObject outside any PostgreSQL transaction so row locks are never held across network I/O.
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

	// Verify Service exists and is not archived before running remote storage HEAD checks.
	var archivedAt *time.Time
	err := s.pool.QueryRow(ctx, `
		SELECT archived_at
		FROM services
		WHERE workspace_id = $1 AND id = $2
	`, workspaceID, serviceID).Scan(&archivedAt)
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

	existingAttached, err := loadAttachedSampleIDs(ctx, s.pool, serviceID)
	if err != nil {
		return nil, err
	}

	records, err := loadCandidateSampleRecords(ctx, s.pool, workspaceID, serviceID, sampleFileIDs, false)
	if err != nil {
		return nil, err
	}

	verified := make(map[uuid.UUID]verifiedSampleObject, len(sampleFileIDs))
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

		headCtx, cancel := context.WithTimeout(ctx, sampleHeadTimeout)
		meta, err := s.storage.HeadObject(headCtx, rec.storageKey)
		cancel()
		if err != nil {
			if errors.Is(err, boundaries.ErrObjectNotFound) {
				return nil, validationErr("upload_not_completed", "Sample upload has not been uploaded to storage.", FieldViolation{
					Pointer: ptr,
					Message: "upload is not completed",
				})
			}
			return nil, fmt.Errorf("%w: %w", ErrStorageUnavailable, err)
		}

		if _, allowed := allowedSampleContentTypes[meta.ContentType]; !allowed || meta.ContentType != rec.contentType {
			return nil, validationErr("invalid_uploaded_file", "Uploaded file content type does not match allowed image type.", FieldViolation{
				Pointer: ptr,
				Message: "uploaded content type mismatch",
			})
		}
		if meta.SizeBytes < 1 || meta.SizeBytes > boundaries.MaxUploadSizeBytes || meta.SizeBytes != rec.sizeBytes {
			return nil, validationErr("invalid_uploaded_file", "Uploaded file size is invalid or does not match reservation.", FieldViolation{
				Pointer: ptr,
				Message: "uploaded file size invalid or mismatched",
			})
		}

		verified[fid] = verifiedSampleObject{
			storageKey:  rec.storageKey,
			contentType: meta.ContentType,
			sizeBytes:   meta.SizeBytes,
		}
	}

	return verified, nil
}

func (s *Store) replaceServiceSamplesInTx(ctx context.Context, tx pgx.Tx, workspaceID, serviceID uuid.UUID, sampleFileIDs []uuid.UUID, verified map[uuid.UUID]verifiedSampleObject) error {
	seen := make(map[uuid.UUID]struct{}, len(sampleFileIDs))
	for _, id := range sampleFileIDs {
		seen[id] = struct{}{}
	}

	existingAttached, err := loadAttachedSampleIDs(ctx, tx, serviceID)
	if err != nil {
		return err
	}

	records, err := loadCandidateSampleRecords(ctx, tx, workspaceID, serviceID, sampleFileIDs, true)
	if err != nil {
		return err
	}

	for i, fid := range sampleFileIDs {
		ptr := "/sampleFileIds/" + strconv.Itoa(i)
		rec, ok := records[fid]
		if !ok {
			return validationErr("invalid_sample_file_id", "Sample file must be an upload reserved for this Service.", FieldViolation{
				Pointer: ptr,
				Message: "file not found or not reserved for this Service",
			})
		}
		if _, alreadyAttached := existingAttached[fid]; alreadyAttached && rec.status == "Claimed" && rec.isPublic {
			continue
		}
		v, ok := verified[fid]
		if !ok || v.storageKey != rec.storageKey || v.contentType != rec.contentType || v.sizeBytes != rec.sizeBytes {
			return validationErr("upload_not_completed", "Sample upload verification state changed; retry update.", FieldViolation{
				Pointer: ptr,
				Message: "upload was not verified",
			})
		}
	}

	// Detach samples removed from sampleFileIds and mark them non-public.
	removedIDs := make([]uuid.UUID, 0)
	for existingID := range existingAttached {
		if _, keep := seen[existingID]; !keep {
			removedIDs = append(removedIDs, existingID)
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM service_samples WHERE service_id = $1`, serviceID); err != nil {
		return fmt.Errorf("clearing service samples: %w", err)
	}
	if len(removedIDs) > 0 {
		if _, err := tx.Exec(ctx, `
			UPDATE file_uploads
			SET is_public = FALSE, status = 'Completed'
			WHERE id = ANY($1) AND workspace_id = $2 AND service_id = $3
		`, removedIDs, workspaceID, serviceID); err != nil {
			return fmt.Errorf("marking removed samples non-public: %w", err)
		}
	}

	now := time.Now().UTC()
	for pos, fid := range sampleFileIDs {
		if _, err := tx.Exec(ctx, `
			UPDATE file_uploads
			SET status = 'Claimed',
			    is_public = TRUE,
			    claimed_at = COALESCE(claimed_at, $2)
			WHERE id = $1
		`, fid, now); err != nil {
			return fmt.Errorf("claiming sample file %s: %w", fid, err)
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO service_samples (service_id, file_id, position)
			VALUES ($1, $2, $3)
		`, serviceID, fid, pos); err != nil {
			return fmt.Errorf("attaching sample file %s: %w", fid, err)
		}
	}

	return nil
}

func loadAttachedSampleIDs(ctx context.Context, q dbQuerier, serviceID uuid.UUID) (map[uuid.UUID]struct{}, error) {
	rows, err := q.Query(ctx, `SELECT file_id FROM service_samples WHERE service_id = $1`, serviceID)
	if err != nil {
		return nil, fmt.Errorf("loading existing service samples: %w", err)
	}
	defer rows.Close()

	attached := make(map[uuid.UUID]struct{})
	for rows.Next() {
		var fid uuid.UUID
		if err := rows.Scan(&fid); err != nil {
			return nil, fmt.Errorf("scanning existing sample id: %w", err)
		}
		attached[fid] = struct{}{}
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
