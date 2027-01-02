package commission

import (
	"context"
	"crypto/subtle"
	"encoding/json"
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
	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
)

const (
	// CodeInvalidUpload is the RFC 9457 problem code for rejected Brief upload reservation inputs.
	CodeInvalidUpload = "invalid_upload"

	expiredClaimMessage = "Upload this attachment again."
	invalidClaimMessage = "Attachment claim is invalid."
)

// ErrBriefUploadTargetChanged means the reservation should be retried with fresh Service state.
var ErrBriefUploadTargetChanged = errors.New("Brief upload target changed during reservation")

// BriefUploadReservationRequest describes one private Brief attachment upload reservation.
type BriefUploadReservationRequest struct {
	FieldID     *uuid.UUID
	FileName    string
	ContentType string
	SizeBytes   int64
}

// BriefFileFieldConstraints holds the effective file-field bounds from a v2 Request Form.
type BriefFileFieldConstraints struct {
	AllowedContentTypes []string
	MaxSizeBytes        int64
}

// BriefAttachmentClaimInput is one caller-submitted attachment claim to verify and consume.
type BriefAttachmentClaimInput struct {
	FileID     uuid.UUID
	ClaimToken brief.ClaimProof
	FieldID    *uuid.UUID
}

// BriefClaimScope identifies the target Workspace, Service, destination Commission, and
// optional Request Form file-field constraints for a batch of attachment claims.
type BriefClaimScope struct {
	WorkspaceID  uuid.UUID
	ServiceID    uuid.UUID
	CommissionID uuid.UUID
	// FileFields maps each effective "files" fieldId in the target Service revision
	// to its constraints. Every field-bound claim must match a key in FileFields
	// and satisfy its allowed content types and max byte size.
	FileFields map[uuid.UUID]BriefFileFieldConstraints
}

// ClaimedBriefAttachment records the immutable metadata of a consumed private Brief attachment.
type ClaimedBriefAttachment struct {
	FileID      uuid.UUID
	FieldID     *uuid.UUID
	Position    int
	FileName    string
	ContentType string
	SizeBytes   int64
	PrivateKey  string
}

type preparedBriefClaim struct {
	position    int
	fileID      uuid.UUID
	fieldID     *uuid.UUID
	claimHash   string
	stagingKey  string
	privateKey  string
	fileName    string
	contentType string
	sizeBytes   int64
	etag        string
}

// PreparedBriefClaims holds verified, promoted private copies ready for atomic
// single-use consumption inside a PostgreSQL transaction.
type PreparedBriefClaims struct {
	scope   BriefClaimScope
	items   []preparedBriefClaim
	storage boundaries.ObjectStorage
}

// Cleanup removes this preparation's private copies after a confirmed rollback
// or when no transaction was started. Leave the copies in place if commit may have succeeded.
func (p *PreparedBriefClaims) Cleanup(ctx context.Context) {
	if p == nil || p.storage == nil || len(p.items) == 0 {
		return
	}
	cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	for _, item := range p.items {
		if item.privateKey == "" {
			continue
		}
		if err := p.storage.DeleteObject(cleanupCtx, item.privateKey); err != nil {
			slog.WarnContext(cleanupCtx, "could not remove unlinked private Brief attachment copy", "file_id", item.fileID)
		}
	}
}

// ExtractBriefFileFields parses the effective "files" fields and their constraints
// from a persisted v2 Service Request Form JSON document.
func ExtractBriefFileFields(requestFormJSON []byte) (map[uuid.UUID]BriefFileFieldConstraints, error) {
	var form struct {
		Fields []struct {
			FieldID     uuid.UUID `json:"fieldId"`
			AnswerType  string    `json:"answerType"`
			Constraints struct {
				AllowedContentTypes []string `json:"allowedContentTypes"`
				MaxSizeBytes        int64    `json:"maxSizeBytes"`
			} `json:"constraints"`
		} `json:"fields"`
	}
	if err := json.Unmarshal(requestFormJSON, &form); err != nil {
		return nil, fmt.Errorf("decoding Request Form fields: %w", err)
	}
	fields := make(map[uuid.UUID]BriefFileFieldConstraints)
	for _, f := range form.Fields {
		if f.AnswerType != "files" || f.FieldID == uuid.Nil {
			continue
		}
		allowed := slices.Clone(f.Constraints.AllowedContentTypes)
		fields[f.FieldID] = BriefFileFieldConstraints{
			AllowedContentTypes: allowed,
			MaxSizeBytes:        f.Constraints.MaxSizeBytes,
		}
	}
	return fields, nil
}

type v2UploadTarget struct {
	workspaceID     uuid.UUID
	serviceID       uuid.UUID
	serviceRevision int64
	generation      *uuid.UUID
	requestFormRaw  []byte
}

func loadOpenV2UploadTarget(ctx context.Context, q queryRower, slugs ServiceSlugs) (v2UploadTarget, error) {
	var target v2UploadTarget
	var intakeOpen bool
	err := q.QueryRow(ctx, `
		SELECT
			w.id,
			s.id,
			s.revision,
			w.demo_storage_generation,
			w.intake_open AND s.intake_open,
			cfg.request_form_config
		FROM public.workspace_slug_aliases alias
		JOIN public.workspaces w ON w.id = alias.workspace_id
		JOIN public.services s ON s.workspace_id = w.id
		JOIN public.service_authoring_configs cfg ON cfg.service_id = s.id
		WHERE alias.slug = $1
		  AND s.slug = $2
		  AND s.authoring_schema_version = 2
		  AND s.published = TRUE
		  AND s.archived_at IS NULL
	`, slugs.Designer, slugs.Service).Scan(
		&target.workspaceID,
		&target.serviceID,
		&target.serviceRevision,
		&target.generation,
		&intakeOpen,
		&target.requestFormRaw,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return v2UploadTarget{}, ErrNotFound
	}
	if err != nil {
		return v2UploadTarget{}, fmt.Errorf("resolving v2 Brief upload Service: %w", err)
	}
	if !intakeOpen {
		return v2UploadTarget{}, ErrIntakeClosed
	}
	return target, nil
}

func validateBriefUploadFileV2(req BriefUploadReservationRequest) error {
	if req.FieldID != nil && *req.FieldID == uuid.Nil {
		return brief.NewProblemError(http.StatusBadRequest, brief.CodeInvalidRequest, brief.ProblemViolation{
			Pointer: "/fieldId",
			Message: "fieldId must be a valid UUID.",
		})
	}
	if strings.TrimSpace(req.FileName) == "" ||
		utf8.RuneCountInString(req.FileName) > 255 ||
		strings.ContainsAny(req.FileName, "/\\") ||
		strings.ContainsFunc(req.FileName, unicode.IsControl) {
		return brief.NewProblemError(http.StatusUnprocessableEntity, CodeInvalidUpload, brief.ProblemViolation{
			Pointer: "/fileName",
			Message: "fileName must be a nonblank file name up to 255 characters without path separators or control characters.",
		})
	}
	if !boundaries.IsAllowedUploadContentType(req.ContentType) {
		return brief.NewProblemError(http.StatusUnprocessableEntity, CodeInvalidUpload, brief.ProblemViolation{
			Pointer: "/contentType",
			Message: "contentType must be image/png, image/jpeg, image/webp, or application/pdf.",
		})
	}
	if req.SizeBytes < 1 || req.SizeBytes > boundaries.MaxUploadSizeBytes {
		return brief.NewProblemError(http.StatusUnprocessableEntity, CodeInvalidUpload, brief.ProblemViolation{
			Pointer: "/sizeBytes",
			Message: "sizeBytes must be between 1 and 10000000 bytes.",
		})
	}
	return nil
}

func validateUploadAgainstFileField(req BriefUploadReservationRequest, fileFields map[uuid.UUID]BriefFileFieldConstraints) error {
	if req.FieldID == nil {
		return nil
	}
	fc, ok := fileFields[*req.FieldID]
	if !ok {
		return brief.NewProblemError(http.StatusUnprocessableEntity, CodeInvalidUpload, brief.ProblemViolation{
			Pointer: "/fieldId",
			Message: "fieldId must reference a file field on this Service's effective Request Form.",
		})
	}
	return fc.validate(req.ContentType, req.SizeBytes)
}

func (fc BriefFileFieldConstraints) validate(contentType string, sizeBytes int64) error {
	if len(fc.AllowedContentTypes) > 0 && !slices.Contains(fc.AllowedContentTypes, contentType) {
		return brief.NewProblemError(http.StatusUnprocessableEntity, CodeInvalidUpload, brief.ProblemViolation{
			Pointer: "/contentType",
			Message: "contentType is not allowed for this file field.",
		})
	}
	if fc.MaxSizeBytes > 0 && sizeBytes > fc.MaxSizeBytes {
		return brief.NewProblemError(http.StatusUnprocessableEntity, CodeInvalidUpload, brief.ProblemViolation{
			Pointer: "/sizeBytes",
			Message: "sizeBytes exceeds the maximum size allowed for this file field.",
		})
	}
	return nil
}

// ReserveBriefUploadV2 anonymously reserves a private staging upload and single-use
// 30-minute claim for a published, unarchived v2 Service with open Intake.
func (s *Store) ReserveBriefUploadV2(ctx context.Context, slugs ServiceSlugs, req BriefUploadReservationRequest) (UploadReservation, error) {
	if err := validateBriefUploadFileV2(req); err != nil {
		return UploadReservation{}, err
	}

	target, err := loadOpenV2UploadTarget(ctx, s.pool, slugs)
	if err != nil {
		return UploadReservation{}, err
	}

	fileFields, err := ExtractBriefFileFields(target.requestFormRaw)
	if err != nil {
		return UploadReservation{}, err
	}
	if err := validateUploadAgainstFileField(req, fileFields); err != nil {
		return UploadReservation{}, err
	}
	if s.storage == nil {
		return UploadReservation{}, ErrStorageUnavailable
	}

	fileID := uuid.New()
	token, hash, err := auth.GenerateToken()
	if err != nil {
		return UploadReservation{}, fmt.Errorf("generating Brief upload claim token: %w", err)
	}
	key := boundaries.WorkspaceStorageKey("staging", "briefs", target.workspaceID, target.generation, target.serviceID.String()+"/"+fileID.String())
	signed, err := s.storage.PresignUpload(ctx, boundaries.UploadPresignRequest{
		Key:         key,
		ContentType: req.ContentType,
		SizeBytes:   req.SizeBytes,
		TTL:         uploadTTL,
	})
	if err != nil {
		return UploadReservation{}, fmt.Errorf("%w: signing private Brief upload: %w", ErrStorageUnavailable, err)
	}
	if !strings.HasPrefix(signed.URL, "https://") {
		return UploadReservation{}, fmt.Errorf("%w: signed upload URL must use https", ErrStorageUnavailable)
	}

	reservedAt := s.now()
	claimExpiresAt := reservedAt.Add(claimTTL)

	var persistedExpiresAt time.Time
	err = s.pool.QueryRow(ctx, `
		INSERT INTO public.file_uploads (
			id, workspace_id, scope, service_id, field_id,
			file_name, content_type, size_bytes, storage_key,
			claim_token_hash, created_at, claim_expires_at
		)
		SELECT
			$1, w.id, 'brief_attachment', s.id, $4,
			$5, $6, $7, $8,
			$9, $10, $11
		FROM public.workspaces w
		JOIN public.services s ON s.workspace_id = w.id
		JOIN public.workspace_slug_aliases alias ON alias.workspace_id = w.id
		WHERE w.id = $2
		  AND s.id = $3
		  AND s.revision = $12
		  AND s.authoring_schema_version = 2
		  AND s.published = TRUE
		  AND s.archived_at IS NULL
		  AND w.intake_open
		  AND s.intake_open
		  AND alias.slug = $13
		  AND s.slug = $14
		  AND w.demo_storage_generation IS NOT DISTINCT FROM $15
		FOR SHARE OF w, s
		RETURNING claim_expires_at
	`, fileID, target.workspaceID, target.serviceID, req.FieldID,
		req.FileName, req.ContentType, req.SizeBytes, key,
		hash, reservedAt, claimExpiresAt, target.serviceRevision,
		slugs.Designer, slugs.Service, target.generation).Scan(&persistedExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return UploadReservation{}, s.classifyFailedReservation(ctx, slugs, req)
	}
	if err != nil {
		return UploadReservation{}, fmt.Errorf("saving v2 Brief upload reservation: %w", err)
	}

	return UploadReservation{
		Upload: Upload{
			FileID:    fileID,
			URL:       signed.URL,
			ExpiresAt: signed.ExpiresAt.UTC(),
			Headers:   signed.Headers,
		},
		ClaimToken:     token,
		ClaimExpiresAt: persistedExpiresAt.UTC(),
	}, nil
}

func (s *Store) classifyFailedReservation(ctx context.Context, slugs ServiceSlugs, req BriefUploadReservationRequest) error {
	target, err := loadOpenV2UploadTarget(ctx, s.pool, slugs)
	if err != nil {
		return err
	}
	fileFields, err := ExtractBriefFileFields(target.requestFormRaw)
	if err != nil {
		return err
	}
	if err := validateUploadAgainstFileField(req, fileFields); err != nil {
		return err
	}
	return ErrBriefUploadTargetChanged
}

type uploadClaimRow struct {
	id             uuid.UUID
	workspaceID    uuid.UUID
	scope          string
	serviceID      *uuid.UUID
	fieldID        *uuid.UUID
	isPublic       bool
	fileName       string
	contentType    string
	sizeBytes      int64
	storageKey     string
	status         string
	claimTokenHash *string
	createdAt      time.Time
	claimExpiresAt *time.Time
	claimedAt      *time.Time
}

type claimFailureKind int

const (
	claimOK claimFailureKind = iota
	claimInvalid
	claimExpired
)

func buildClaimProblemError(failures []claimViolation) *brief.ProblemError {
	code := brief.CodeAttachmentClaimExpired
	violations := make([]brief.ProblemViolation, 0, len(failures))
	for _, f := range failures {
		if f.kind == claimExpired {
			violations = append(violations, brief.ProblemViolation{
				Pointer: fmt.Sprintf("/attachments/%d/claimToken", f.index),
				Message: expiredClaimMessage,
			})
			continue
		}
		code = brief.CodeInvalidAttachmentClaim
		violations = append(violations, brief.ProblemViolation{
			Pointer: fmt.Sprintf("/attachments/%d", f.index),
			Message: invalidClaimMessage,
		})
	}
	return brief.NewProblemError(http.StatusUnprocessableEntity, code, violations...)
}

type claimViolation struct {
	index int
	kind  claimFailureKind
}

func sameOptionalUUID(a, b *uuid.UUID) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return *a == *b
}

func isClaimExpiredAt(now, reservedAt time.Time, claimExpiresAt *time.Time) bool {
	if claimExpiresAt == nil {
		return true
	}
	if now.Before(reservedAt) {
		return true
	}
	if !now.Before(*claimExpiresAt) {
		return true
	}
	return !now.Before(reservedAt.Add(claimTTL))
}

func checkClaimRowCore(c BriefAttachmentClaimInput, scope BriefClaimScope, row uploadClaimRow, exists bool) claimFailureKind {
	if c.FileID == uuid.Nil || c.ClaimToken == "" || !exists {
		return claimInvalid
	}
	if row.scope != "brief_attachment" || row.isPublic {
		return claimInvalid
	}
	if row.claimTokenHash == nil {
		return claimInvalid
	}
	expectedHash := auth.HashToken(string(c.ClaimToken))
	if subtle.ConstantTimeCompare([]byte(expectedHash), []byte(*row.claimTokenHash)) != 1 {
		return claimInvalid
	}
	if row.workspaceID != scope.WorkspaceID || row.serviceID == nil || *row.serviceID != scope.ServiceID {
		return claimInvalid
	}
	if !sameOptionalUUID(row.fieldID, c.FieldID) {
		return claimInvalid
	}
	if (row.status != "Pending" && row.status != "Completed") || row.claimedAt != nil {
		return claimInvalid
	}
	return claimOK
}

func (s *Store) inspectStagingObject(ctx context.Context, row uploadClaimRow) (string, claimFailureKind, error) {
	meta, body, err := s.storage.OpenObject(ctx, row.storageKey)
	if errors.Is(err, boundaries.ErrObjectNotFound) {
		return "", claimInvalid, nil
	}
	if err != nil {
		return "", claimInvalid, fmt.Errorf("%w: opening private Brief upload: %w", ErrStorageUnavailable, err)
	}
	defer func() { _ = body.Close() }()

	if meta.ETag == "" ||
		!boundaries.IsAllowedUploadContentType(meta.ContentType) ||
		meta.ContentType != row.contentType ||
		meta.SizeBytes < 1 ||
		meta.SizeBytes > boundaries.MaxUploadSizeBytes ||
		meta.SizeBytes != row.sizeBytes {
		return "", claimInvalid, nil
	}

	header, err := io.ReadAll(io.LimitReader(body, 512))
	if err != nil {
		return "", claimInvalid, fmt.Errorf("%w: reading private Brief upload header: %w", ErrStorageUnavailable, err)
	}
	if http.DetectContentType(header) != row.contentType {
		return "", claimInvalid, nil
	}

	remainingLimit := int64(boundaries.MaxUploadSizeBytes) + 1 - int64(len(header))
	rest, err := io.Copy(io.Discard, io.LimitReader(body, remainingLimit))
	if err != nil {
		return "", claimInvalid, fmt.Errorf("%w: reading private Brief upload body: %w", ErrStorageUnavailable, err)
	}
	if int64(len(header))+rest != row.sizeBytes {
		return "", claimInvalid, nil
	}
	return meta.ETag, claimOK, nil
}

// PrepareBriefClaims validates every submitted attachment claim against persisted
// reservations and actual private storage objects, then promotes immutable private
// copies for atomic consumption in ConsumeBriefClaims.
//
// No database rows are mutated and no objects are promoted when any claim fails.
func (s *Store) PrepareBriefClaims(ctx context.Context, scope BriefClaimScope, claims []BriefAttachmentClaimInput) (*PreparedBriefClaims, error) {
	if len(claims) == 0 {
		return &PreparedBriefClaims{scope: scope, storage: s.storage}, nil
	}
	if len(claims) > MaxBriefAttachments {
		return nil, brief.NewProblemError(http.StatusBadRequest, brief.CodeInvalidRequest, brief.ProblemViolation{
			Pointer: "/attachments",
			Message: "Brief cannot include more than five attachments.",
		})
	}
	if scope.WorkspaceID == uuid.Nil || scope.ServiceID == uuid.Nil || scope.CommissionID == uuid.Nil {
		return nil, errors.New("workspaceId, serviceId, and commissionId are required to prepare Brief claims")
	}
	if s.storage == nil {
		return nil, ErrStorageUnavailable
	}

	var generation *uuid.UUID
	if err := s.pool.QueryRow(ctx, `
		SELECT demo_storage_generation FROM public.workspaces WHERE id = $1
	`, scope.WorkspaceID).Scan(&generation); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("reading Workspace storage generation: %w", err)
	}

	uniqueIDs := make([]uuid.UUID, 0, len(claims))
	seenLookup := make(map[uuid.UUID]struct{}, len(claims))
	for _, c := range claims {
		if c.FileID == uuid.Nil {
			continue
		}
		if _, ok := seenLookup[c.FileID]; !ok {
			seenLookup[c.FileID] = struct{}{}
			uniqueIDs = append(uniqueIDs, c.FileID)
		}
	}

	rowsByID, err := loadUploadClaimRows(ctx, s.pool, uniqueIDs, false)
	if err != nil {
		return nil, err
	}

	now := s.now()
	preparationID := uuid.New().String()
	seenFileID := make(map[uuid.UUID]struct{}, len(claims))
	var failures []claimViolation
	candidates := make([]preparedBriefClaim, 0, len(claims))

	for i, c := range claims {
		if c.FileID != uuid.Nil {
			if _, dup := seenFileID[c.FileID]; dup {
				failures = append(failures, claimViolation{index: i, kind: claimInvalid})
				continue
			}
			seenFileID[c.FileID] = struct{}{}
		}

		row, exists := rowsByID[c.FileID]
		if kind := checkClaimRowCore(c, scope, row, exists); kind != claimOK {
			failures = append(failures, claimViolation{index: i, kind: kind})
			continue
		}
		var constraints BriefFileFieldConstraints
		if row.fieldID != nil {
			var found bool
			constraints, found = scope.FileFields[*row.fieldID]
			if !found {
				failures = append(failures, claimViolation{index: i, kind: claimInvalid})
				continue
			}
		}

		etag, kind, inspectErr := s.inspectStagingObject(ctx, row)
		if inspectErr != nil {
			return nil, inspectErr
		}
		if kind != claimOK {
			failures = append(failures, claimViolation{index: i, kind: kind})
			continue
		}

		// Independent of signed PUT expiry: a completed upload stays claimable
		// until its 30-minute claim window expires.
		if isClaimExpiredAt(now, row.createdAt, row.claimExpiresAt) {
			failures = append(failures, claimViolation{index: i, kind: claimExpired})
			continue
		}
		if err := constraints.validate(row.contentType, row.sizeBytes); err != nil {
			failures = append(failures, claimViolation{index: i, kind: claimInvalid})
			continue
		}

		// Overlapping preparations for one Commission must own different copies.
		privateKey := boundaries.WorkspaceStorageKey(
			"private",
			"commissions",
			scope.WorkspaceID,
			generation,
			scope.CommissionID.String()+"/"+preparationID+"/"+row.id.String(),
		)
		candidates = append(candidates, preparedBriefClaim{
			position:    i,
			fileID:      row.id,
			fieldID:     cloneUUIDPtr(row.fieldID),
			claimHash:   *row.claimTokenHash,
			stagingKey:  row.storageKey,
			privateKey:  privateKey,
			fileName:    row.fileName,
			contentType: row.contentType,
			sizeBytes:   row.sizeBytes,
			etag:        etag,
		})
	}

	if len(failures) > 0 {
		return nil, buildClaimProblemError(failures)
	}

	prepared := &PreparedBriefClaims{
		scope:   scope,
		items:   make([]preparedBriefClaim, 0, len(candidates)),
		storage: s.storage,
	}
	for _, item := range candidates {
		err := s.storage.CopyObject(ctx, boundaries.CopyObjectRequest{
			SourceKey:          item.stagingKey,
			DestKey:            item.privateKey,
			ContentType:        item.contentType,
			IfMatchETag:        item.etag,
			ContentDisposition: mime.FormatMediaType("attachment", map[string]string{"filename": item.fileName}),
			CacheControl:       "private, no-store",
		})
		if err != nil {
			prepared.Cleanup(ctx)
			if errors.Is(err, boundaries.ErrPreconditionFailed) || errors.Is(err, boundaries.ErrObjectNotFound) {
				return nil, buildClaimProblemError([]claimViolation{{index: item.position, kind: claimInvalid}})
			}
			return nil, fmt.Errorf("%w: promoting private Brief upload: %w", ErrStorageUnavailable, err)
		}
		prepared.items = append(prepared.items, item)
	}

	return prepared, nil
}

// ConsumeBriefClaims atomically locks, re-verifies, and consumes every prepared claim
// inside the caller's PostgreSQL transaction.
//
// If any claim fails under the row lock (for example, a racing transaction already
// consumed it or the claim window elapsed), zero rows are updated and a structured
// *brief.ProblemError is returned. Rolling back tx preserves every claim unconsumed.
func (s *Store) ConsumeBriefClaims(ctx context.Context, tx pgx.Tx, prepared *PreparedBriefClaims) ([]ClaimedBriefAttachment, error) {
	if prepared == nil || len(prepared.items) == 0 {
		return nil, nil
	}

	// The SELECT locks all matching rows in UUID order before any UPDATE.
	lockIDs := make([]uuid.UUID, len(prepared.items))
	for i, item := range prepared.items {
		lockIDs[i] = item.fileID
	}

	rowsByID, err := loadUploadClaimRows(ctx, tx, lockIDs, true)
	if err != nil {
		return nil, err
	}

	now := s.now()
	var failures []claimViolation
	for _, item := range prepared.items {
		row, exists := rowsByID[item.fileID]
		if !exists ||
			row.scope != "brief_attachment" ||
			row.isPublic ||
			row.claimTokenHash == nil ||
			subtle.ConstantTimeCompare([]byte(item.claimHash), []byte(*row.claimTokenHash)) != 1 ||
			row.workspaceID != prepared.scope.WorkspaceID ||
			row.serviceID == nil || *row.serviceID != prepared.scope.ServiceID ||
			!sameOptionalUUID(row.fieldID, item.fieldID) ||
			row.storageKey != item.stagingKey ||
			row.fileName != item.fileName ||
			row.contentType != item.contentType ||
			row.sizeBytes != item.sizeBytes ||
			(row.status != "Pending" && row.status != "Completed") ||
			row.claimedAt != nil {
			failures = append(failures, claimViolation{index: item.position, kind: claimInvalid})
			continue
		}
		if isClaimExpiredAt(now, row.createdAt, row.claimExpiresAt) {
			failures = append(failures, claimViolation{index: item.position, kind: claimExpired})
			continue
		}
	}
	if len(failures) > 0 {
		return nil, buildClaimProblemError(failures)
	}

	for _, item := range prepared.items {
		tag, err := tx.Exec(ctx, `
			UPDATE public.file_uploads
			SET storage_key = $2,
			    status = 'Claimed',
			    claim_token_hash = NULL,
			    claimed_at = $3
			WHERE id = $1
			  AND workspace_id = $4
			  AND service_id = $5
			  AND field_id IS NOT DISTINCT FROM $6
			  AND scope = 'brief_attachment'
			  AND is_public = FALSE
			  AND claim_token_hash = $7
			  AND storage_key = $8
			  AND content_type = $9
			  AND size_bytes = $10
			  AND status IN ('Pending', 'Completed')
			  AND claimed_at IS NULL
			  AND claim_expires_at > $3
			  AND file_name = $11
		`, item.fileID, item.privateKey, now,
			prepared.scope.WorkspaceID, prepared.scope.ServiceID, item.fieldID,
			item.claimHash, item.stagingKey, item.contentType, item.sizeBytes, item.fileName)
		if err != nil {
			return nil, fmt.Errorf("consuming Brief attachment claim: %w", err)
		}
		if tag.RowsAffected() != 1 {
			return nil, buildClaimProblemError([]claimViolation{{index: item.position, kind: claimInvalid}})
		}
	}

	claimed := make([]ClaimedBriefAttachment, len(prepared.items))
	for i, item := range prepared.items {
		claimed[i] = ClaimedBriefAttachment{
			FileID:      item.fileID,
			FieldID:     cloneUUIDPtr(item.fieldID),
			Position:    item.position,
			FileName:    item.fileName,
			ContentType: item.contentType,
			SizeBytes:   item.sizeBytes,
			PrivateKey:  item.privateKey,
		}
	}
	return claimed, nil
}

type rowsQuerier interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func loadUploadClaimRows(ctx context.Context, q rowsQuerier, ids []uuid.UUID, lock bool) (map[uuid.UUID]uploadClaimRow, error) {
	result := make(map[uuid.UUID]uploadClaimRow, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	query := `
		SELECT id, workspace_id, scope, service_id, field_id, is_public,
		       file_name, content_type, size_bytes, storage_key,
		       status, claim_token_hash, created_at, claim_expires_at, claimed_at
		FROM public.file_uploads
		WHERE id = ANY($1)
	`
	if lock {
		query += " ORDER BY id FOR UPDATE"
	}
	rows, err := q.Query(ctx, query, ids)
	if err != nil {
		return nil, fmt.Errorf("reading Brief upload reservations: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var row uploadClaimRow
		if err := rows.Scan(
			&row.id,
			&row.workspaceID,
			&row.scope,
			&row.serviceID,
			&row.fieldID,
			&row.isPublic,
			&row.fileName,
			&row.contentType,
			&row.sizeBytes,
			&row.storageKey,
			&row.status,
			&row.claimTokenHash,
			&row.createdAt,
			&row.claimExpiresAt,
			&row.claimedAt,
		); err != nil {
			return nil, fmt.Errorf("scanning Brief upload reservation: %w", err)
		}
		result[row.id] = row
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterating Brief upload reservations: %w", err)
	}
	return result, nil
}

func cloneUUIDPtr(id *uuid.UUID) *uuid.UUID {
	if id == nil {
		return nil
	}
	cp := *id
	return &cp
}
