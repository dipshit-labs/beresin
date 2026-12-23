package catalog

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

const sampleUploadPresignTTL = 10 * time.Minute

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
func (s *Service) ReserveServiceSampleUpload(ctx context.Context, workspaceID, serviceID uuid.UUID, in SampleUploadRequest) (PresignedUpload, error) {
	if len(in.FileName) == 0 || len(in.FileName) > 255 {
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
	`, fileID, workspaceID, serviceID, in.FileName, in.ContentType, in.SizeBytes, storageKey, s.now()); err != nil {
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

func (s *Service) replaceServiceSamples(ctx context.Context, tx pgx.Tx, workspaceID, serviceID uuid.UUID, sampleFileIDs []uuid.UUID) error {
	// Reject duplicate file IDs.
	seen := make(map[uuid.UUID]struct{}, len(sampleFileIDs))
	for i, id := range sampleFileIDs {
		if _, dup := seen[id]; dup {
			return validationErr("duplicate_sample_file_id", "sampleFileIds must not contain duplicates.", FieldViolation{
				Pointer: "/sampleFileIds/" + strconv.Itoa(i),
				Message: "duplicate file ID",
			})
		}
		seen[id] = struct{}{}
	}

	// Load existing attached sample IDs for this Service.
	existingAttached := make(map[uuid.UUID]struct{})
	attRows, err := tx.Query(ctx, `SELECT file_id FROM service_samples WHERE service_id = $1`, serviceID)
	if err != nil {
		return fmt.Errorf("loading existing service samples: %w", err)
	}
	for attRows.Next() {
		var fid uuid.UUID
		if err := attRows.Scan(&fid); err != nil {
			attRows.Close()
			return fmt.Errorf("scanning existing sample id: %w", err)
		}
		existingAttached[fid] = struct{}{}
	}
	attRows.Close()
	if err := attRows.Err(); err != nil {
		return fmt.Errorf("iterating existing sample ids: %w", err)
	}

	// Load and lock requested file_uploads scoped strictly to this Workspace and Service.
	records := make(map[uuid.UUID]sampleFileRecord, len(sampleFileIDs))
	if len(sampleFileIDs) > 0 {
		fRows, err := tx.Query(ctx, `
			SELECT id, content_type, size_bytes, storage_key, status, is_public
			FROM file_uploads
			WHERE id = ANY($1)
			  AND workspace_id = $2
			  AND service_id = $3
			  AND scope = 'service_sample'
			FOR UPDATE
		`, sampleFileIDs, workspaceID, serviceID)
		if err != nil {
			return fmt.Errorf("loading candidate sample uploads: %w", err)
		}
		for fRows.Next() {
			var rec sampleFileRecord
			if err := fRows.Scan(&rec.id, &rec.contentType, &rec.sizeBytes, &rec.storageKey, &rec.status, &rec.isPublic); err != nil {
				fRows.Close()
				return fmt.Errorf("scanning candidate sample upload: %w", err)
			}
			records[rec.id] = rec
		}
		fRows.Close()
		if err := fRows.Err(); err != nil {
			return fmt.Errorf("iterating candidate sample uploads: %w", err)
		}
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

		// Already attached and public samples may be kept or reordered without re-verifying storage.
		if _, alreadyAttached := existingAttached[fid]; alreadyAttached && rec.status == "Claimed" && rec.isPublic {
			continue
		}

		if s.storage == nil {
			return ErrStorageUnavailable
		}

		meta, err := s.storage.HeadObject(ctx, rec.storageKey)
		if err != nil {
			if errors.Is(err, boundaries.ErrObjectNotFound) {
				return validationErr("upload_not_completed", "Sample upload has not been uploaded to storage.", FieldViolation{
					Pointer: ptr,
					Message: "upload is not completed",
				})
			}
			return fmt.Errorf("%w: %w", ErrStorageUnavailable, err)
		}

		if _, allowed := allowedSampleContentTypes[meta.ContentType]; !allowed || meta.ContentType != rec.contentType {
			return validationErr("invalid_uploaded_file", "Uploaded file content type does not match allowed image type.", FieldViolation{
				Pointer: ptr,
				Message: "uploaded content type mismatch",
			})
		}
		if meta.SizeBytes < 1 || meta.SizeBytes > boundaries.MaxUploadSizeBytes || meta.SizeBytes != rec.sizeBytes {
			return validationErr("invalid_uploaded_file", "Uploaded file size is invalid or does not match reservation.", FieldViolation{
				Pointer: ptr,
				Message: "uploaded file size invalid or mismatched",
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

	now := s.now()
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
