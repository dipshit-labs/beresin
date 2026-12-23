package commission

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

type ProjectSubmission struct {
	Note    *string
	FileIDs []uuid.UUID
}

type projectFileUse string

const (
	workVersionFile projectFileUse = "work version"
	deliveryFile    projectFileUse = "final delivery"
)

var errDeliveryID = &Conflict{"final_delivery_not_current", "The specified delivery is no longer the current final delivery."}

func (s *Store) ReserveProjectUpload(ctx context.Context, access ProjectAccess, file UploadFile) (Upload, error) {
	if err := validateUploadFile(file); err != nil {
		return Upload{}, err
	}
	return editProject(ctx, s, access, func(tx pgx.Tx, p lockedProject) (Upload, error) {
		if err := p.requireActive(); err != nil {
			return Upload{}, err
		}
		if s.storage == nil {
			return Upload{}, ErrStorageUnavailable
		}
		id := uuid.New()
		key := boundaries.WorkspaceStorageKey("staging", "projects", p.workspaceID, p.generation, p.id.String()+"/"+id.String())
		signed, err := s.storage.PresignUpload(ctx, boundaries.UploadPresignRequest{
			Key: key, ContentType: file.ContentType, SizeBytes: file.SizeBytes, TTL: uploadTTL,
		})
		if err != nil {
			return Upload{}, fmt.Errorf("%w: signing Project upload: %w", ErrStorageUnavailable, err)
		}
		_, err = tx.Exec(ctx, `
			INSERT INTO file_uploads (id, workspace_id, scope, project_id, file_name, content_type, size_bytes, storage_key)
			VALUES ($1, $2, 'project_file', $3, $4, $5, $6, $7)
		`, id, p.workspaceID, p.id, file.FileName, file.ContentType, file.SizeBytes, key)
		return Upload{FileID: id, URL: signed.URL, ExpiresAt: signed.ExpiresAt, Headers: signed.Headers}, err
	})
}

func (s *Store) PostProjectVersion(ctx context.Context, access ProjectAccess, in ProjectSubmission) (json.RawMessage, error) {
	return s.postProjectSubmission(ctx, access, in, workVersionFile)
}

func (s *Store) SubmitFinalDelivery(ctx context.Context, access ProjectAccess, in ProjectSubmission) (json.RawMessage, error) {
	return s.postProjectSubmission(ctx, access, in, deliveryFile)
}

func (s *Store) postProjectSubmission(ctx context.Context, access ProjectAccess, in ProjectSubmission, use projectFileUse) (json.RawMessage, error) {
	if len(in.FileIDs) > 5 {
		return nil, &InvalidField{"/fileIds", "a submission can attach at most five files"}
	}
	seen := make(map[uuid.UUID]struct{}, len(in.FileIDs))
	for _, id := range in.FileIDs {
		if _, repeated := seen[id]; repeated || id == uuid.Nil {
			return nil, &InvalidField{"/fileIds", "file IDs must be valid and distinct"}
		}
		seen[id] = struct{}{}
	}

	promoted := make([]preparedAttachment, 0, len(in.FileIDs))
	var readyToCommit bool
	result, err := editProject(ctx, s, access, func(tx pgx.Tx, p lockedProject) (json.RawMessage, error) {
		if err := p.requireActive(); err != nil {
			return nil, err
		}
		id := uuid.New()
		if use == deliveryFile {
			tag, err := tx.Exec(ctx, `
				INSERT INTO final_deliveries (id, project_id, note, submitted_at) VALUES ($1, $2, $3, clock_timestamp())
				ON CONFLICT (project_id) WHERE status = 'Pending' DO NOTHING
			`, id, p.id, in.Note)
			if err != nil {
				return nil, err
			}
			if tag.RowsAffected() != 1 {
				return nil, errFinalPending
			}
		} else if _, err := tx.Exec(ctx, `
			INSERT INTO work_versions (id, project_id, version_number, note, created_at)
			SELECT $1, $2, COALESCE(max(version_number), 0) + 1, $3, clock_timestamp()
			FROM work_versions WHERE project_id = $2
		`, id, p.id, in.Note); err != nil {
			return nil, err
		}

		for pos, fileID := range in.FileIDs {
			file, err := s.readProjectUpload(ctx, tx, p, id, fileID, pos)
			if err != nil {
				return nil, err
			}
			promoted = append(promoted, file)
			if err := s.promotePrivateFile(ctx, file, "/fileIds"); err != nil {
				return nil, err
			}
			if err := claimProjectUpload(ctx, tx, id, file, use); err != nil {
				return nil, err
			}
		}

		var out json.RawMessage
		var err error
		if use == deliveryFile {
			if _, err := tx.Exec(ctx, `UPDATE projects SET status = 'In Review', updated_at = clock_timestamp() WHERE id = $1`, p.id); err != nil {
				return nil, err
			}
			out, err = readProject(ctx, tx, p.id, nil)
		} else {
			err = tx.QueryRow(ctx, `SELECT `+workVersionJSON+`
				FROM work_versions v JOIN projects p ON p.id = v.project_id WHERE v.id = $1`, id).Scan(&out)
		}
		readyToCommit = err == nil
		return out, err
	})
	// If the commit acknowledgement was lost, keep the copies that may now be attached.
	if err != nil && (!readyToCommit || errors.Is(err, pgx.ErrTxCommitRollback)) {
		s.cleanupFiles(ctx, promoted)
	}
	return result, err
}

func (s *Store) readProjectUpload(ctx context.Context, tx pgx.Tx, p lockedProject, submissionID, id uuid.UUID, position int) (preparedAttachment, error) {
	if s.storage == nil {
		return preparedAttachment{}, ErrStorageUnavailable
	}
	file := preparedAttachment{
		id: id, position: position,
		privateKey: boundaries.WorkspaceStorageKey("private", "projects", p.workspaceID, p.generation, p.id.String()+"/"+submissionID.String()+"/"+id.String()),
	}
	err := tx.QueryRow(ctx, `
		SELECT storage_key, file_name, content_type, size_bytes FROM file_uploads
		WHERE id = $1 AND workspace_id = $2 AND project_id = $3
		  AND scope = 'project_file' AND NOT is_public AND status IN ('Pending', 'Completed')
	`, id, p.workspaceID, p.id).Scan(&file.stagingKey, &file.fileName, &file.contentType, &file.sizeBytes)
	if errors.Is(err, pgx.ErrNoRows) {
		return preparedAttachment{}, &InvalidField{"/fileIds", "each file requires an unused upload reserved for this Project"}
	}
	return file, err
}

func claimProjectUpload(ctx context.Context, tx pgx.Tx, submissionID uuid.UUID, file preparedAttachment, use projectFileUse) error {
	if _, err := tx.Exec(ctx, `UPDATE file_uploads SET storage_key = $2, status = 'Claimed', claimed_at = clock_timestamp()
		WHERE id = $1`, file.id, file.privateKey); err != nil {
		return err
	}
	if use == deliveryFile {
		_, err := tx.Exec(ctx, `INSERT INTO final_delivery_files (final_delivery_id, file_id, position) VALUES ($1, $2, $3)`,
			submissionID, file.id, file.position)
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO work_version_files (work_version_id, file_id, position) VALUES ($1, $2, $3)`,
		submissionID, file.id, file.position)
	return err
}

type FinalAcceptance struct {
	Project          json.RawMessage `json:"project"`
	CommissionStatus string          `json:"commissionStatus"`
}

func (s *Store) AcceptFinalDelivery(ctx context.Context, access ProjectAccess, id uuid.UUID) (FinalAcceptance, error) {
	access.lockCapacity = true
	return editProject(ctx, s, access, func(tx pgx.Tx, p lockedProject) (FinalAcceptance, error) {
		var status string
		err := tx.QueryRow(ctx, `SELECT status FROM final_deliveries WHERE id = $1 AND project_id = $2`, id, p.id).Scan(&status)
		if errors.Is(err, pgx.ErrNoRows) {
			return FinalAcceptance{}, errDeliveryID
		}
		if err != nil {
			return FinalAcceptance{}, err
		}
		if status == "Pending" {
			if p.status != "In Review" || p.commissionStatus != "Agreed" {
				return FinalAcceptance{}, errDeliveryID
			}
			if _, err := tx.Exec(ctx, `UPDATE final_deliveries SET status = 'Accepted', accepted_at = clock_timestamp() WHERE id = $1`, id); err != nil {
				return FinalAcceptance{}, err
			}
			if _, err := tx.Exec(ctx, `UPDATE projects SET status = 'Completed', updated_at = clock_timestamp() WHERE id = $1`, p.id); err != nil {
				return FinalAcceptance{}, err
			}
			if _, err := tx.Exec(ctx, `UPDATE commissions SET status = 'Completed', updated_at = clock_timestamp() WHERE id = $1`, p.commissionID); err != nil {
				return FinalAcceptance{}, err
			}
		}
		result, err := readProject(ctx, tx, p.id, nil)
		return FinalAcceptance{Project: result, CommissionStatus: "Completed"}, err
	})
}
