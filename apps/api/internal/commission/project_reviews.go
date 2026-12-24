package commission

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

var errReviewDecided = &Conflict{"review_not_pending", "The review has already been decided."}

func (s *Store) CommentOnVersion(ctx context.Context, access ProjectAccess, versionID uuid.UUID, body string) (json.RawMessage, error) {
	return editProject(ctx, s, access, func(tx pgx.Tx, p lockedProject) (json.RawMessage, error) {
		if err := p.requireActive(); err != nil {
			return nil, err
		}
		role := "designer"
		if access.SessionHash != "" {
			role = "client"
		}
		var result json.RawMessage
		err := tx.QueryRow(ctx, `INSERT INTO work_version_comments AS wc (id, work_version_id, author_role, body, created_at)
			SELECT $1, v.id, $4, $5, clock_timestamp() FROM work_versions v WHERE v.id = $2 AND v.project_id = $3
			RETURNING `+commentJSON, uuid.New(), versionID, p.id, role, body).Scan(&result)
		return result, projectMissing(err)
	})
}

func (s *Store) RequestProjectReview(ctx context.Context, access ProjectAccess, versionID uuid.UUID) (json.RawMessage, error) {
	return editProject(ctx, s, access, func(tx pgx.Tx, p lockedProject) (json.RawMessage, error) {
		if err := p.requireActive(); err != nil {
			return nil, err
		}
		var result json.RawMessage
		err := tx.QueryRow(ctx, `INSERT INTO reviews AS r (id, work_version_id, requested_at)
			SELECT $1, v.id, clock_timestamp() FROM work_versions v WHERE v.id = $2 AND v.project_id = $3
			RETURNING `+reviewJSON, uuid.New(), versionID, p.id).Scan(&result)
		return result, projectMissing(err)
	})
}

func (s *Store) DecideProjectReview(ctx context.Context, access ProjectAccess, reviewID uuid.UUID, requestChanges bool, note string) (json.RawMessage, error) {
	return editProject(ctx, s, access, func(tx pgx.Tx, p lockedProject) (json.RawMessage, error) {
		if err := p.requireActive(); err != nil {
			return nil, err
		}
		var status string
		err := tx.QueryRow(ctx, `SELECT r.status FROM reviews r JOIN work_versions v ON v.id = r.work_version_id
			WHERE r.id = $1 AND v.project_id = $2`, reviewID, p.id).Scan(&status)
		if err != nil {
			return nil, projectMissing(err)
		}
		if status != "Pending" {
			return nil, errReviewDecided
		}
		status = "Approved"
		if requestChanges {
			status = "Changes Requested"
			if _, err := tx.Exec(ctx, `UPDATE projects SET used_revisions = used_revisions + 1, updated_at = clock_timestamp()
				WHERE id = $1`, p.id); err != nil {
				return nil, err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE reviews SET status = $2, decision_note = $3, decided_at = clock_timestamp()
			WHERE id = $1`, reviewID, status, note); err != nil {
			return nil, err
		}
		return readProject(ctx, tx, p.id, nil)
	})
}
