package commission

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

const (
	uploadTTL           = 5 * time.Minute
	claimTTL            = 30 * time.Minute
	downloadTTL         = 2 * time.Minute
	MaxBriefAttachments = 5
)

type UploadFile struct {
	FileName    string `json:"fileName"`
	ContentType string `json:"contentType"`
	SizeBytes   int64  `json:"sizeBytes"`
}

type File struct {
	ID uuid.UUID `json:"id"`
	UploadFile
}

type Upload struct {
	FileID    uuid.UUID         `json:"fileId"`
	URL       string            `json:"url"`
	ExpiresAt time.Time         `json:"expiresAt"`
	Headers   map[string]string `json:"headers"`
}

// LogValue redacts the signed storage URL if Upload is ever passed to slog.
func (u Upload) LogValue() slog.Value {
	return slog.GroupValue(
		slog.String("file_id", u.FileID.String()),
		slog.String("url", "[redacted]"),
		slog.Time("expires_at", u.ExpiresAt),
	)
}

type UploadReservation struct {
	Upload         Upload    `json:"upload"`
	ClaimToken     string    `json:"claimToken"`
	ClaimExpiresAt time.Time `json:"claimExpiresAt"`
}

// LogValue redacts the signed URL and claim token if UploadReservation is ever passed to slog.
func (r UploadReservation) LogValue() slog.Value {
	return slog.GroupValue(
		slog.Any("upload", r.Upload),
		slog.String("claim_token", "[redacted]"),
		slog.Time("claim_expires_at", r.ClaimExpiresAt),
	)
}

type AttachmentClaim struct {
	FileID     uuid.UUID `json:"fileId"`
	ClaimToken string    `json:"claimToken"`
}

type preparedAttachment struct {
	id          uuid.UUID
	position    int
	claimHash   string
	stagingKey  string
	privateKey  string
	fileName    string
	contentType string
	sizeBytes   int64
}

func validateUploadFile(file UploadFile) error {
	switch {
	case strings.TrimSpace(file.FileName) == "" || utf8.RuneCountInString(file.FileName) > 255 ||
		strings.ContainsAny(file.FileName, "/\\") || strings.ContainsFunc(file.FileName, unicode.IsControl):
		return &InvalidField{"/fileName", "must be a file name between 1 and 255 characters"}
	case !boundaries.IsAllowedUploadContentType(file.ContentType):
		return &InvalidField{"/contentType", "must be PNG, JPEG, WebP, or PDF"}
	case file.SizeBytes < 1 || file.SizeBytes > boundaries.MaxUploadSizeBytes:
		return &InvalidField{"/sizeBytes", "must be between 1 byte and 10 MB"}
	}

	return nil
}

func (s *Store) ReserveUpload(ctx context.Context, slugs ServiceSlugs, file UploadFile) (UploadReservation, error) {
	if err := validateUploadFile(file); err != nil {
		return UploadReservation{}, err
	}

	current, err := openService(ctx, s.pool, slugs, false)
	if err != nil {
		return UploadReservation{}, err
	}
	if s.storage == nil {
		return UploadReservation{}, ErrStorageUnavailable
	}
	id := uuid.New()
	token, hash, err := auth.GenerateToken()
	if err != nil {
		return UploadReservation{}, err
	}
	key := boundaries.WorkspaceStorageKey("staging", "briefs", current.workspaceID, current.generation, current.id.String()+"/"+id.String())
	signed, err := s.storage.PresignUpload(ctx, boundaries.UploadPresignRequest{
		Key: key, ContentType: file.ContentType, SizeBytes: file.SizeBytes, TTL: uploadTTL,
	})
	if err != nil {
		return UploadReservation{}, fmt.Errorf("%w: signing Brief upload: %w", ErrStorageUnavailable, err)
	}

	// Recheck the Service in the statement that creates the reservation.
	var expiresAt time.Time
	err = s.pool.QueryRow(ctx, `
		INSERT INTO file_uploads (id, workspace_id, scope, service_id, file_name, content_type, size_bytes,
		                          storage_key, claim_token_hash, claim_expires_at)
		SELECT $1, w.id, 'brief_attachment', s.id, $4, $5, $6, $7, $8,
		       clock_timestamp() + make_interval(secs => $9)
		FROM workspaces w JOIN services s ON s.workspace_id = w.id
		JOIN workspace_slug_aliases alias ON alias.workspace_id = w.id
		WHERE w.id = $2 AND s.id = $3 AND w.intake_open AND s.intake_open
		  AND s.archived_at IS NULL AND s.authoring_schema_version = 1 AND alias.slug = $10 AND s.slug = $11
		  AND w.demo_storage_generation IS NOT DISTINCT FROM $12
		FOR SHARE OF w, s
		RETURNING claim_expires_at
	`, id, current.workspaceID, current.id, file.FileName, file.ContentType, file.SizeBytes,
		key, hash, claimTTL.Seconds(), slugs.Designer, slugs.Service, current.generation).Scan(&expiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return UploadReservation{}, ErrIntakeClosed
	}
	if err != nil {
		return UploadReservation{}, fmt.Errorf("saving Brief upload reservation: %w", err)
	}
	return UploadReservation{
		Upload:     Upload{FileID: id, URL: signed.URL, ExpiresAt: signed.ExpiresAt, Headers: signed.Headers},
		ClaimToken: token, ClaimExpiresAt: expiresAt,
	}, nil
}

func (s *Store) prepareAttachments(ctx context.Context, slugs ServiceSlugs, commissionID uuid.UUID, claims []AttachmentClaim) ([]preparedAttachment, error) {
	if len(claims) == 0 {
		return nil, nil
	}
	current, err := openService(ctx, s.pool, slugs, false)
	if err != nil {
		return nil, err
	}
	if s.storage == nil {
		return nil, ErrStorageUnavailable
	}

	prepared := make([]preparedAttachment, 0, len(claims))
	for position, claim := range claims {
		file, err := s.readAttachmentClaim(ctx, current, commissionID, claim, position)
		if err == nil {
			prepared = append(prepared, file)
			err = s.promotePrivateFile(ctx, file, "/attachments")
		}
		if err != nil {
			s.cleanupFiles(ctx, prepared)
			return nil, err
		}
	}
	// Acquire upload row locks in the same order across simultaneous submissions.
	slices.SortFunc(prepared, func(a, b preparedAttachment) int { return bytes.Compare(a.id[:], b.id[:]) })
	return prepared, nil
}

func invalidClaim() error {
	return &InvalidField{"/attachments", "each attachment requires a completed upload and its unused, unexpired claim token"}
}

func (s *Store) readAttachmentClaim(ctx context.Context, current service, commissionID uuid.UUID, claim AttachmentClaim, position int) (preparedAttachment, error) {
	file := preparedAttachment{
		id:         claim.FileID,
		position:   position,
		claimHash:  auth.HashToken(claim.ClaimToken),
		privateKey: boundaries.WorkspaceStorageKey("private", "commissions", current.workspaceID, current.generation, commissionID.String()+"/"+claim.FileID.String()),
	}
	err := s.pool.QueryRow(ctx, `
		SELECT storage_key, file_name, content_type, size_bytes FROM file_uploads
		WHERE id = $1 AND workspace_id = $2 AND service_id = $3 AND scope = 'brief_attachment'
		  AND claim_token_hash = $4 AND status IN ('Pending', 'Completed') AND claim_expires_at > clock_timestamp()
	`, file.id, current.workspaceID, current.id, file.claimHash).Scan(&file.stagingKey, &file.fileName, &file.contentType, &file.sizeBytes)
	if errors.Is(err, pgx.ErrNoRows) {
		return preparedAttachment{}, invalidClaim()
	}
	if err != nil {
		return preparedAttachment{}, fmt.Errorf("reading attachment claim: %w", err)
	}
	return file, nil
}

func (s *Store) promotePrivateFile(ctx context.Context, file preparedAttachment, pointer string) error {
	unavailable := &InvalidField{pointer, "each file requires a completed and available upload"}

	meta, body, err := s.storage.OpenObject(ctx, file.stagingKey)
	if errors.Is(err, boundaries.ErrObjectNotFound) {
		return unavailable
	}
	if err != nil {
		return fmt.Errorf("%w: opening private upload: %w", ErrStorageUnavailable, err)
	}
	defer func() { _ = body.Close() }()
	if meta.ContentType != file.contentType || meta.SizeBytes != file.sizeBytes || meta.ETag == "" {
		return &InvalidField{pointer, "uploaded file must match its reserved type and size"}
	}
	header, err := io.ReadAll(io.LimitReader(body, 512))
	if err != nil {
		return fmt.Errorf("%w: reading private upload: %w", ErrStorageUnavailable, err)
	}
	if http.DetectContentType(header) != file.contentType {
		return &InvalidField{pointer, "uploaded file contents must match its reserved media type"}
	}
	// Copy conditionally so the uploader cannot replace the inspected bytes
	// before promotion. The mutable staging key is never attached to a Commission.
	err = s.storage.CopyObject(ctx, boundaries.CopyObjectRequest{
		SourceKey: file.stagingKey, DestKey: file.privateKey, ContentType: file.contentType, IfMatchETag: meta.ETag,
		ContentDisposition: mime.FormatMediaType("attachment", map[string]string{"filename": file.fileName}),
		CacheControl:       "private, no-store",
	})
	if errors.Is(err, boundaries.ErrPreconditionFailed) || errors.Is(err, boundaries.ErrObjectNotFound) {
		return unavailable
	}
	if err != nil {
		return fmt.Errorf("%w: promoting private upload: %w", ErrStorageUnavailable, err)
	}
	return nil
}

func claimAttachments(ctx context.Context, tx pgx.Tx, current service, briefID uuid.UUID, files []preparedAttachment) error {
	for _, file := range files {
		tag, err := tx.Exec(ctx, `
			UPDATE file_uploads
			SET storage_key = $5, status = 'Claimed', claim_token_hash = NULL, claimed_at = clock_timestamp()
			WHERE id = $1 AND workspace_id = $2 AND service_id = $3 AND scope = 'brief_attachment'
			  AND claim_token_hash = $4 AND storage_key = $6 AND content_type = $7 AND size_bytes = $8
			  AND status IN ('Pending', 'Completed')
			  AND claim_expires_at > clock_timestamp()
		`, file.id, current.workspaceID, current.id, file.claimHash, file.privateKey, file.stagingKey, file.contentType, file.sizeBytes)
		if err != nil {
			return fmt.Errorf("claiming Brief attachment: %w", err)
		}
		if tag.RowsAffected() != 1 {
			return invalidClaim()
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO brief_attachments (brief_id, file_id, position) VALUES ($1, $2, $3)
		`, briefID, file.id, file.position); err != nil {
			return fmt.Errorf("linking Brief attachment: %w", err)
		}
	}
	return nil
}

func (s *Store) cleanupFiles(ctx context.Context, files []preparedAttachment) {
	if len(files) == 0 {
		return
	}
	cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	for _, file := range files {
		if err := s.storage.DeleteObject(cleanupCtx, file.privateKey); err != nil {
			slog.WarnContext(cleanupCtx, "could not remove unlinked private attachment", "file_id", file.id)
		}
	}
}

type Download struct {
	URL       string    `json:"url"`
	ExpiresAt time.Time `json:"expiresAt"`
}

// Download signs an attached file after checking the Designer's Workspace or the verified Guest Commission.
func (s *Store) Download(ctx context.Context, commissionID, fileID, designerWorkspaceID uuid.UUID, guest GuestAccess) (Download, error) {
	var key string
	err := s.pool.QueryRow(ctx, `
		SELECT f.storage_key
		FROM commissions c JOIN file_uploads f ON f.workspace_id = c.workspace_id
		WHERE c.id = $1 AND f.id = $2 AND f.status = 'Claimed' AND NOT f.is_public
		  AND (c.workspace_id = $3 OR (c.id = $4 AND EXISTS (
		    SELECT 1 FROM guest_sessions g WHERE g.commission_id = c.id AND g.token_hash = $5
		      AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()
		  )))
		  AND (
		    (f.scope = 'brief_attachment' AND f.service_id = c.service_id AND EXISTS (
		      SELECT 1 FROM briefs b JOIN brief_attachments a ON a.brief_id = b.id
		      WHERE b.commission_id = c.id AND a.file_id = f.id
		    ))
		    OR (f.scope = 'project_file' AND EXISTS (
		      SELECT 1 FROM projects p
		      WHERE p.id = f.project_id AND p.commission_id = c.id AND p.workspace_id = c.workspace_id
		        AND (
		          EXISTS (SELECT 1 FROM work_versions v JOIN work_version_files vf ON vf.work_version_id = v.id
		                  WHERE v.project_id = p.id AND vf.file_id = f.id)
		          OR EXISTS (SELECT 1 FROM final_deliveries d JOIN final_delivery_files df ON df.final_delivery_id = d.id
		                     WHERE d.project_id = p.id AND df.file_id = f.id)
		        )
		    ))
		  )
	`, commissionID, fileID, designerWorkspaceID, guest.CommissionID, guest.SessionHash).Scan(&key)
	if errors.Is(err, pgx.ErrNoRows) {
		return Download{}, ErrNotFound
	}
	if err != nil {
		return Download{}, fmt.Errorf("authorizing private file download: %w", err)
	}
	if s.storage == nil {
		return Download{}, ErrStorageUnavailable
	}
	signed, err := s.storage.PresignDownload(ctx, key, downloadTTL)
	if err != nil {
		return Download{}, fmt.Errorf("%w: signing private file download: %w", ErrStorageUnavailable, err)
	}
	return Download{URL: signed.URL, ExpiresAt: signed.ExpiresAt}, nil
}
