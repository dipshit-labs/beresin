package commission

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

const (
	VisionInspectionLimit = 3
	VisionHandleTTL       = 60 * time.Second

	VisionDispositionAuthorized = "Authorized"
	VisionDispositionReused     = "Reused"

	VisionOriginModelSelected     = "ModelSelected"
	VisionOriginDesignerRequested = "DesignerRequested"

	VisionEvidenceKindImageObservation = "ImageObservation"
	VisionTrustLevelUntrusted          = "UntrustedReferenceEvidence"
	VisionBusinessAuthorityNone        = "None"
	VisionEvidenceClassObservation     = "Observation"

	VisionCodeUnsupportedImageFormat = "unsupported_image_format"
	VisionCodeInvalidImageRegion     = "invalid_image_region"
	VisionCodePurposeMismatch        = "purpose_mismatch"
	VisionCodeInvalidObservation     = "invalid_observation"
)

var (
	ErrVisionAccessDenied  = errors.New("vision access denied")
	ErrVisionLimitExceeded = errors.New("vision inspection limit exceeded")
)

// VisionProblemError describes a non-disclosing 422 Vision problem whose
// pointer is restricted to request fields.
type VisionProblemError struct {
	Code    string
	Pointer string
	Message string
}

func (e *VisionProblemError) Error() string {
	return e.Code + ": " + e.Message
}

type VisionFileSourceRef struct {
	Kind     string    `json:"kind"`
	ID       uuid.UUID `json:"id"`
	Revision jsonInt   `json:"revision"`
}

type VisionImageRegion struct {
	Kind   string  `json:"kind"`
	Left   float64 `json:"left"`
	Top    float64 `json:"top"`
	Right  float64 `json:"right"`
	Bottom float64 `json:"bottom"`
}

type VisionAccessHandle struct {
	HandleID  uuid.UUID `json:"handleId"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type VisionObservationItem struct {
	ObservationID uuid.UUID         `json:"observationId"`
	EvidenceClass string            `json:"evidenceClass"`
	Text          string            `json:"text"`
	Region        VisionImageRegion `json:"region"`
	Certainty     string            `json:"certainty"`
}

type VisionObservationEvidence struct {
	EvidenceKind                string                  `json:"evidenceKind"`
	TrustLevel                  string                  `json:"trustLevel"`
	BusinessAuthority           string                  `json:"businessAuthority"`
	EmbeddedInstructionDetected bool                    `json:"embeddedInstructionDetected"`
	Observations                []VisionObservationItem `json:"observations"`
	Unknowns                    []string                `json:"unknowns"`
}

// VisionInspectionRequest carries a wire-validated authorizeVisionInspection request.
type VisionInspectionRequest struct {
	CommandID             uuid.UUID           `json:"commandId"`
	Mode                  string              `json:"mode"`
	Input                 json.RawMessage     `json:"input"`
	InspectionID          uuid.UUID           `json:"inspectionId"`
	Source                VisionFileSourceRef `json:"source"`
	Origin                string              `json:"origin"`
	Purpose               string              `json:"purpose"`
	Region                *VisionImageRegion  `json:"region,omitempty"`
	ReuseFromInspectionID *uuid.UUID          `json:"reuseFromInspectionId,omitempty"`
}

// VisionInspectionAuthorizationResponse matches VisionInspectionAuthorizationResponse.
type VisionInspectionAuthorizationResponse struct {
	Disposition            string                     `json:"disposition"`
	InspectionID           uuid.UUID                  `json:"inspectionId"`
	ReusedFromInspectionID *uuid.UUID                 `json:"reusedFromInspectionId,omitempty"`
	Source                 VisionFileSourceRef        `json:"source"`
	ContentType            string                     `json:"contentType"`
	Origin                 string                     `json:"origin"`
	Purpose                string                     `json:"purpose"`
	Region                 *VisionImageRegion         `json:"region,omitempty"`
	InspectionsUsed        int                        `json:"inspectionsUsed"`
	InspectionLimit        int                        `json:"inspectionLimit"`
	AccessHandle           *VisionAccessHandle        `json:"accessHandle,omitempty"`
	Evidence               *VisionObservationEvidence `json:"evidence,omitempty"`
}

// VisionInspectionContentRequest carries a wire-validated readVisionInspectionContent request.
type VisionInspectionContentRequest struct {
	CommandID    uuid.UUID           `json:"commandId"`
	Mode         string              `json:"mode"`
	Input        json.RawMessage     `json:"input"`
	InspectionID uuid.UUID           `json:"inspectionId"`
	HandleID     uuid.UUID           `json:"handleId"`
	Source       VisionFileSourceRef `json:"source"`
	Purpose      string              `json:"purpose"`
}

// VisionImageContent holds verified raw image bytes ready for private HTTPS streaming.
type VisionImageContent struct {
	ContentType string
	Bytes       []byte
}

// VisionObservationRecordRequest carries a wire-validated recordVisionObservation request.
type VisionObservationRecordRequest struct {
	CommandID    uuid.UUID                 `json:"commandId"`
	Mode         string                    `json:"mode"`
	Input        json.RawMessage           `json:"input"`
	InspectionID uuid.UUID                 `json:"inspectionId"`
	Source       VisionFileSourceRef       `json:"source"`
	Origin       string                    `json:"origin"`
	Purpose      string                    `json:"purpose"`
	ContentType  string                    `json:"contentType"`
	Region       *VisionImageRegion        `json:"region,omitempty"`
	Evidence     VisionObservationEvidence `json:"evidence"`
}

// VisionEvidenceResponse matches VisionEvidenceResponse.
type VisionEvidenceResponse struct {
	InspectionID uuid.UUID                 `json:"inspectionId"`
	Source       VisionFileSourceRef       `json:"source"`
	ContentType  string                    `json:"contentType"`
	Origin       string                    `json:"origin"`
	Purpose      string                    `json:"purpose"`
	Region       *VisionImageRegion        `json:"region,omitempty"`
	Evidence     VisionObservationEvidence `json:"evidence"`
}

type lockedVisionFile struct {
	contentType string
	sizeBytes   int64
	storageKey  string
	revision    int64
}

type storedVisionInspection struct {
	inspectionID uuid.UUID
	commandID    uuid.UUID
	runID        uuid.UUID
	fileID       uuid.UUID
	fileRevision int64
	contentType  string
	origin       string
	purpose      string
	region       *VisionImageRegion
}

type storedVisionObservation struct {
	inspectionID uuid.UUID
	fileID       uuid.UUID
	fileRevision int64
	contentType  string
	origin       string
	purpose      string
	region       *VisionImageRegion
	evidence     VisionObservationEvidence
}

// AuthorizeVisionInspection authorizes one fresh scoped reference image
// inspection (up to 3 per Analysis Run) or returns an authorized reused
// observation after checking scope, exact file revision, freshness, and purpose.
func (s *Store) AuthorizeVisionInspection(
	ctx context.Context,
	deployment string,
	req VisionInspectionRequest,
) (VisionInspectionAuthorizationResponse, error) {
	input, ok := decodeAndValidateVisionRunInput(req.Input, req.Mode, req.Source)
	if !ok {
		return VisionInspectionAuthorizationResponse{}, ErrVisionAccessDenied
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return VisionInspectionAuthorizationResponse{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Step 3: Immutable invocation binding, file ownership/revision, and optional reuse scope.
	scope, err := bindWorkerVisionRun(ctx, tx, req.CommandID, req.Input, req.Mode, req.Source)
	if err != nil {
		return VisionInspectionAuthorizationResponse{}, err
	}
	var priorObservation storedVisionObservation
	if req.ReuseFromInspectionID != nil {
		priorObservation, err = scope.loadAuthorizedObservation(ctx, tx, *req.ReuseFromInspectionID)
		if err != nil {
			return VisionInspectionAuthorizationResponse{}, err
		}
	}

	// Step 4: Active generation, Commission, active run, input freshness, and file row lock.
	lockedFile, err := scope.lockCurrentForVision(ctx, tx, deployment, input, req.Source.ID, int64(req.Source.Revision))
	if err != nil {
		return VisionInspectionAuthorizationResponse{}, err
	}

	// Step 5: Format, region, and existing reservation purpose check.
	if !isSupportedVisionContentType(lockedFile.contentType) {
		return VisionInspectionAuthorizationResponse{}, visionUnsupportedFormat()
	}
	if req.Region != nil && !isValidVisionImageRegion(*req.Region) {
		return VisionInspectionAuthorizationResponse{}, visionInvalidRegion("/region")
	}

	existing, found, err := loadVisionInspectionByID(ctx, tx, req.InspectionID)
	if err != nil {
		return VisionInspectionAuthorizationResponse{}, err
	}
	if found {
		if existing.commandID == req.CommandID && existing.runID == scope.run {
			if !matchesVisionTarget(existing.fileID, existing.fileRevision, existing.purpose, req.Source, req.Purpose) {
				return VisionInspectionAuthorizationResponse{}, visionPurposeMismatch(
					"Redelivered inspectionId does not match original source and purpose.",
				)
			}
		} else if req.ReuseFromInspectionID == nil {
			return VisionInspectionAuthorizationResponse{}, ErrVisionAccessDenied
		}
	}

	// Step 6: Authorized reuse, idempotent replay, or atomic fresh slot allocation.
	usedCount, err := countVisionInspections(ctx, tx, req.CommandID)
	if err != nil {
		return VisionInspectionAuthorizationResponse{}, err
	}

	if req.ReuseFromInspectionID != nil {
		if !matchesVisionTarget(priorObservation.fileID, priorObservation.fileRevision, priorObservation.purpose, req.Source, req.Purpose) {
			return VisionInspectionAuthorizationResponse{}, visionPurposeMismatch(
				"Changed source revision or inspection purpose requires a fresh inspection.",
			)
		}
		if !isSupportedVisionContentType(priorObservation.contentType) || priorObservation.contentType != lockedFile.contentType {
			return VisionInspectionAuthorizationResponse{}, visionUnsupportedFormat()
		}
		if err := tx.Commit(ctx); err != nil {
			return VisionInspectionAuthorizationResponse{}, fmt.Errorf("committing Vision reuse authorization: %w", err)
		}
		priorID := priorObservation.inspectionID
		evidence := normalizeVisionEvidence(priorObservation.evidence)
		return VisionInspectionAuthorizationResponse{
			Disposition:            VisionDispositionReused,
			InspectionID:           req.InspectionID,
			ReusedFromInspectionID: &priorID,
			Source: VisionFileSourceRef{
				Kind:     "File",
				ID:       priorObservation.fileID,
				Revision: jsonInt(priorObservation.fileRevision),
			},
			ContentType:     priorObservation.contentType,
			Origin:          req.Origin,
			Purpose:         req.Purpose,
			Region:          req.Region,
			InspectionsUsed: usedCount,
			InspectionLimit: VisionInspectionLimit,
			Evidence:        &evidence,
		}, nil
	}

	now, err := s.visionNow(ctx, tx)
	if err != nil {
		return VisionInspectionAuthorizationResponse{}, err
	}

	if found {
		handle, err := loadOrReissueVisionHandle(ctx, tx, req.InspectionID, req.CommandID, now)
		if err != nil {
			return VisionInspectionAuthorizationResponse{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return VisionInspectionAuthorizationResponse{}, fmt.Errorf("committing Vision replay authorization: %w", err)
		}
		return VisionInspectionAuthorizationResponse{
			Disposition:  VisionDispositionAuthorized,
			InspectionID: req.InspectionID,
			Source: VisionFileSourceRef{
				Kind:     "File",
				ID:       existing.fileID,
				Revision: jsonInt(existing.fileRevision),
			},
			ContentType:     existing.contentType,
			Origin:          existing.origin,
			Purpose:         existing.purpose,
			Region:          existing.region,
			InspectionsUsed: usedCount,
			InspectionLimit: VisionInspectionLimit,
			AccessHandle:    &handle,
		}, nil
	}

	if usedCount >= VisionInspectionLimit {
		return VisionInspectionAuthorizationResponse{}, ErrVisionLimitExceeded
	}
	slotNumber := usedCount + 1
	var regionJSON []byte
	if req.Region != nil {
		regionJSON, err = json.Marshal(req.Region)
		if err != nil {
			return VisionInspectionAuthorizationResponse{}, fmt.Errorf("encoding Vision region: %w", err)
		}
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO public.vision_inspections (
			inspection_id, command_id, schema_version, run_id, workspace_id, commission_id,
			slot_number, file_id, file_revision, content_type, origin, purpose, region, created_at
		) VALUES ($1, $2, 2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
	`, req.InspectionID, req.CommandID, scope.run, scope.workspace, scope.commission,
		slotNumber, req.Source.ID, int64(req.Source.Revision), lockedFile.contentType,
		req.Origin, req.Purpose, regionJSON, now); err != nil {
		return VisionInspectionAuthorizationResponse{}, fmt.Errorf("saving Vision inspection reservation: %w", err)
	}

	handle, err := mintVisionHandle(ctx, tx, req.InspectionID, req.CommandID, now)
	if err != nil {
		return VisionInspectionAuthorizationResponse{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return VisionInspectionAuthorizationResponse{}, fmt.Errorf("committing Vision inspection authorization: %w", err)
	}
	return VisionInspectionAuthorizationResponse{
		Disposition:     VisionDispositionAuthorized,
		InspectionID:    req.InspectionID,
		Source:          req.Source,
		ContentType:     lockedFile.contentType,
		Origin:          req.Origin,
		Purpose:         req.Purpose,
		Region:          req.Region,
		InspectionsUsed: slotNumber,
		InspectionLimit: VisionInspectionLimit,
		AccessHandle:    &handle,
	}, nil
}

// ReadVisionInspectionContent verifies an unexpired opaque access handle bound
// to the active invocation and streams verified PNG, JPEG, or WebP bytes from
// private object storage without exposing storage keys or signed URLs.
func (s *Store) ReadVisionInspectionContent(
	ctx context.Context,
	deployment string,
	req VisionInspectionContentRequest,
) (VisionImageContent, error) {
	input, ok := decodeAndValidateVisionRunInput(req.Input, req.Mode, req.Source)
	if !ok {
		return VisionImageContent{}, ErrVisionAccessDenied
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return VisionImageContent{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Step 3: Invocation binding and file authorization.
	scope, err := bindWorkerVisionRun(ctx, tx, req.CommandID, req.Input, req.Mode, req.Source)
	if err != nil {
		return VisionImageContent{}, err
	}

	// Step 4: Active generation, Commission, active run, input freshness, and file row lock.
	lockedFile, err := scope.lockCurrentForVision(ctx, tx, deployment, input, req.Source.ID, int64(req.Source.Revision))
	if err != nil {
		return VisionImageContent{}, err
	}

	now, err := s.visionNow(ctx, tx)
	if err != nil {
		return VisionImageContent{}, err
	}

	var reservedContentType string
	var expiresAt time.Time
	err = tx.QueryRow(ctx, `
		SELECT vi.content_type, h.expires_at
		FROM public.vision_access_handles h
		JOIN public.vision_inspections vi
		  ON vi.inspection_id = h.inspection_id
		 AND vi.command_id = h.command_id
		 AND vi.schema_version = h.schema_version
		WHERE h.handle_id = $1
		  AND h.inspection_id = $2
		  AND h.command_id = $3
		  AND h.schema_version = 2
		  AND vi.run_id = $4
		  AND vi.workspace_id = $5
		  AND vi.commission_id = $6
		  AND vi.file_id = $7
		  AND vi.file_revision = $8
		  AND vi.purpose = $9
	`, req.HandleID, req.InspectionID, req.CommandID, scope.run, scope.workspace, scope.commission,
		req.Source.ID, int64(req.Source.Revision), req.Purpose).Scan(&reservedContentType, &expiresAt)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !expiresAt.UTC().After(now)) {
		return VisionImageContent{}, ErrVisionAccessDenied
	}
	if err != nil {
		return VisionImageContent{}, err
	}

	if !isSupportedVisionContentType(lockedFile.contentType) || reservedContentType != lockedFile.contentType {
		return VisionImageContent{}, visionUnsupportedFormat()
	}

	// Release database locks before reading object storage.
	if err := tx.Commit(ctx); err != nil {
		return VisionImageContent{}, fmt.Errorf("committing Vision content check: %w", err)
	}

	if s.storage == nil {
		return VisionImageContent{}, ErrStorageUnavailable
	}
	meta, body, err := s.storage.OpenObject(ctx, lockedFile.storageKey)
	if err != nil {
		return VisionImageContent{}, fmt.Errorf("%w: opening Vision image object: %w", ErrStorageUnavailable, err)
	}
	defer func() { _ = body.Close() }()

	if !isSupportedVisionContentType(meta.ContentType) ||
		meta.ContentType != lockedFile.contentType ||
		meta.SizeBytes < 1 ||
		meta.SizeBytes > boundaries.MaxUploadSizeBytes ||
		meta.SizeBytes != lockedFile.sizeBytes {
		return VisionImageContent{}, visionUnsupportedFormat()
	}

	data, err := io.ReadAll(io.LimitReader(body, lockedFile.sizeBytes+1))
	if err != nil {
		return VisionImageContent{}, fmt.Errorf("%w: reading Vision image object: %w", ErrStorageUnavailable, err)
	}
	if int64(len(data)) != lockedFile.sizeBytes {
		return VisionImageContent{}, visionUnsupportedFormat()
	}
	sniffLen := min(len(data), 512)
	if http.DetectContentType(data[:sniffLen]) != lockedFile.contentType {
		return VisionImageContent{}, visionUnsupportedFormat()
	}

	return VisionImageContent{
		ContentType: lockedFile.contentType,
		Bytes:       data,
	}, nil
}

// RecordVisionObservation persists screened untrusted visual observations bound
// to an authorized inspection reservation, exact file revision, and purpose.
func (s *Store) RecordVisionObservation(
	ctx context.Context,
	deployment string,
	req VisionObservationRecordRequest,
) (VisionEvidenceResponse, error) {
	input, ok := decodeAndValidateVisionRunInput(req.Input, req.Mode, req.Source)
	if !ok {
		return VisionEvidenceResponse{}, ErrVisionAccessDenied
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return VisionEvidenceResponse{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Step 3: Invocation binding, file authorization, and authorized inspectionId ownership.
	scope, err := bindWorkerVisionRun(ctx, tx, req.CommandID, req.Input, req.Mode, req.Source)
	if err != nil {
		return VisionEvidenceResponse{}, err
	}
	reservation, found, err := loadVisionInspectionByID(ctx, tx, req.InspectionID)
	if err != nil {
		return VisionEvidenceResponse{}, err
	}
	if !found || reservation.commandID != req.CommandID || reservation.runID != scope.run {
		return VisionEvidenceResponse{}, ErrVisionAccessDenied
	}

	// Step 4: Active generation, Commission, active run, input freshness, and file row lock.
	lockedFile, err := scope.lockCurrentForVision(ctx, tx, deployment, input, req.Source.ID, int64(req.Source.Revision))
	if err != nil {
		return VisionEvidenceResponse{}, err
	}

	// Step 5: Format, region ordering, untrusted evidence invariants, and purpose/revision match.
	if !isSupportedVisionContentType(req.ContentType) ||
		!isSupportedVisionContentType(lockedFile.contentType) ||
		req.ContentType != lockedFile.contentType {
		return VisionEvidenceResponse{}, visionUnsupportedFormat()
	}
	if req.Region != nil && !isValidVisionImageRegion(*req.Region) {
		return VisionEvidenceResponse{}, visionInvalidRegion("/region")
	}
	evidence := normalizeVisionEvidence(req.Evidence)
	if err := validateVisionObservationEvidence(evidence); err != nil {
		return VisionEvidenceResponse{}, err
	}
	if !matchesVisionTarget(reservation.fileID, reservation.fileRevision, reservation.purpose, req.Source, req.Purpose) {
		return VisionEvidenceResponse{}, visionPurposeMismatch(
			"Observation does not match reserved source, revision, and purpose.",
		)
	}
	if req.ContentType != reservation.contentType {
		return VisionEvidenceResponse{}, visionUnsupportedFormat()
	}

	response := VisionEvidenceResponse{
		InspectionID: req.InspectionID,
		Source:       req.Source,
		ContentType:  req.ContentType,
		Origin:       req.Origin,
		Purpose:      req.Purpose,
		Region:       req.Region,
		Evidence:     evidence,
	}

	existingObs, obsFound, err := loadVisionObservationByID(ctx, tx, req.InspectionID)
	if err != nil {
		return VisionEvidenceResponse{}, err
	}
	if obsFound {
		storedResp := VisionEvidenceResponse{
			InspectionID: existingObs.inspectionID,
			Source: VisionFileSourceRef{
				Kind:     "File",
				ID:       existingObs.fileID,
				Revision: jsonInt(existingObs.fileRevision),
			},
			ContentType: existingObs.contentType,
			Origin:      existingObs.origin,
			Purpose:     existingObs.purpose,
			Region:      existingObs.region,
			Evidence:    normalizeVisionEvidence(existingObs.evidence),
		}
		same, err := canonicalJSONEqual(storedResp, response)
		if err != nil {
			return VisionEvidenceResponse{}, err
		}
		if !same {
			return VisionEvidenceResponse{}, &VisionProblemError{
				Code:    VisionCodeInvalidObservation,
				Pointer: "/evidence",
				Message: "Prior persisted observation is immutable and cannot be overwritten.",
			}
		}
		if err := tx.Commit(ctx); err != nil {
			return VisionEvidenceResponse{}, fmt.Errorf("committing Vision observation replay: %w", err)
		}
		return storedResp, nil
	}

	var regionJSON []byte
	if req.Region != nil {
		regionJSON, err = json.Marshal(req.Region)
		if err != nil {
			return VisionEvidenceResponse{}, fmt.Errorf("encoding Vision observation region: %w", err)
		}
	}
	evidenceJSON, err := json.Marshal(evidence)
	if err != nil {
		return VisionEvidenceResponse{}, fmt.Errorf("encoding Vision observation evidence: %w", err)
	}
	now, err := s.visionNow(ctx, tx)
	if err != nil {
		return VisionEvidenceResponse{}, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO public.vision_observations (
			inspection_id, command_id, schema_version, workspace_id, commission_id,
			file_id, file_revision, content_type, origin, purpose, region, evidence, recorded_at
		) VALUES ($1, $2, 2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
	`, req.InspectionID, req.CommandID, scope.workspace, scope.commission,
		req.Source.ID, int64(req.Source.Revision), req.ContentType, req.Origin,
		req.Purpose, regionJSON, evidenceJSON, now); err != nil {
		return VisionEvidenceResponse{}, fmt.Errorf("saving Vision observation evidence: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return VisionEvidenceResponse{}, fmt.Errorf("committing Vision observation evidence: %w", err)
	}
	return response, nil
}

func decodeAndValidateVisionRunInput(rawInput json.RawMessage, mode string, source VisionFileSourceRef) (v2EventRunInput, bool) {
	var input v2EventRunInput
	if err := json.Unmarshal(rawInput, &input); err != nil || !validV2RunInputBounds(input) {
		return v2EventRunInput{}, false
	}
	if mode != "CommissionAgent" ||
		!matchesV2ServicePolicy(input) ||
		(len(input.Replies) > 0 && input.AutonomousRoundAvailable) {
		return v2EventRunInput{}, false
	}
	if source.Kind != "File" || source.ID == uuid.Nil || source.Revision < 1 || int64(source.Revision) > v2MaxSafeJSONInteger {
		return v2EventRunInput{}, false
	}
	var hasFileSources, matchedFile bool
	for _, ref := range input.SelectedSources {
		if ref.Kind != "File" {
			continue
		}
		hasFileSources = true
		if ref.ID == source.ID {
			if ref.Revision == nil || int64(*ref.Revision) != int64(source.Revision) {
				return v2EventRunInput{}, false
			}
			matchedFile = true
		}
	}
	if hasFileSources && !matchedFile {
		return v2EventRunInput{}, false
	}
	return input, true
}

func matchesVisionTarget(fileID uuid.UUID, fileRevision int64, purpose string, source VisionFileSourceRef, reqPurpose string) bool {
	return fileID == source.ID && fileRevision == int64(source.Revision) && purpose == reqPurpose
}

func bindWorkerVisionRun(
	ctx context.Context,
	tx pgx.Tx,
	commandID uuid.UUID,
	input json.RawMessage,
	mode string,
	source VisionFileSourceRef,
) (evidenceScope, error) {
	var scope evidenceScope
	err := tx.QueryRow(ctx, `
		SELECT cmd.run_id, cmd.workspace_id, cmd.commission_id, b.id, c.service_id,
		       (cmd.payload #>> '{input,briefVersion}')::numeric::bigint,
		       cmd.deployment, cmd.fixture_generation
		FROM public.agent_commands cmd
		JOIN public.commissions c ON c.id = cmd.commission_id AND c.workspace_id = cmd.workspace_id
		JOIN public.briefs b ON b.commission_id = c.id
		JOIN public.brief_attachments ba ON ba.brief_id = b.id
		JOIN public.file_uploads f ON f.id = ba.file_id
		WHERE cmd.id = $1 AND cmd.command_type = 'AnalyzeCommission' AND cmd.schema_version = 2
		  AND cmd.persisted_mode = $3
		  AND cmd.payload = jsonb_build_object('schemaVersion', 2, 'commandId', cmd.id, 'input', $2::jsonb)
		  AND cmd.run_id::text = ($2::jsonb ->> 'runId')
		  AND cmd.workspace_id::text = ($2::jsonb ->> 'workspaceId')
		  AND cmd.commission_id::text = ($2::jsonb ->> 'commissionId')
		  AND c.service_id::text = ($2::jsonb ->> 'serviceId')
		  AND (
		      NOT EXISTS (
		          SELECT 1
		          FROM jsonb_array_elements($2::jsonb -> 'selectedSources') AS src
		          WHERE src ->> 'kind' = 'Brief'
		      )
		      OR (
		          SELECT jsonb_agg(src)
		          FROM jsonb_array_elements($2::jsonb -> 'selectedSources') AS src
		          WHERE src ->> 'kind' = 'Brief'
		      ) = jsonb_build_array(jsonb_build_object('kind', 'Brief', 'id', b.id, 'revision', $2::jsonb -> 'briefVersion'))
		  )
		  AND f.id = $4
		  AND f.workspace_id = cmd.workspace_id
		  AND f.service_id = c.service_id
		  AND f.scope = 'brief_attachment'
		  AND f.status = 'Claimed'
		  AND NOT f.is_public
		  AND f.revision = $5
	`, commandID, input, mode, source.ID, int64(source.Revision)).
		Scan(&scope.run, &scope.workspace, &scope.commission, &scope.brief, &scope.service,
			&scope.revision, &scope.deployment, &scope.generation)
	if errors.Is(err, pgx.ErrNoRows) {
		return evidenceScope{}, ErrVisionAccessDenied
	}
	return scope, err
}

func (scope evidenceScope) lockCurrentForVision(
	ctx context.Context,
	tx pgx.Tx,
	deployment string,
	input v2EventRunInput,
	fileID uuid.UUID,
	fileRevision int64,
) (lockedVisionFile, error) {
	if err := scope.lockGeneration(ctx, tx, deployment); err != nil {
		return lockedVisionFile{}, err
	}
	if _, err := scope.lockActiveCommissionAndRun(ctx, tx); err != nil {
		return lockedVisionFile{}, err
	}

	var activeServiceRev int64
	err := tx.QueryRow(ctx, `
		SELECT active_service_revision
		FROM public.commission_service_bases
		WHERE commission_id = $1 AND workspace_id = $2 AND service_id = $3
		FOR SHARE
	`, scope.commission, scope.workspace, scope.service).Scan(&activeServiceRev)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return lockedVisionFile{}, err
	}
	if err == nil {
		if int64(input.ServiceRevision) < activeServiceRev {
			return lockedVisionFile{}, ErrStaleRunInput
		}
		if int64(input.ServiceRevision) != activeServiceRev {
			return lockedVisionFile{}, ErrVisionAccessDenied
		}
	}

	current, err := currentV2DraftAndReplies(ctx, tx, input)
	if err != nil {
		return lockedVisionFile{}, err
	}
	if !current {
		return lockedVisionFile{}, ErrStaleRunInput
	}

	var file lockedVisionFile
	var status string
	var isPublic bool
	err = tx.QueryRow(ctx, `
		SELECT f.content_type, f.size_bytes, f.storage_key, f.revision, f.status, f.is_public
		FROM public.file_uploads f
		JOIN public.brief_attachments ba ON ba.file_id = f.id
		WHERE f.id = $1 AND f.workspace_id = $2 AND f.service_id = $3
		  AND f.scope = 'brief_attachment' AND ba.brief_id = $4
		FOR SHARE OF f
	`, fileID, scope.workspace, scope.service, scope.brief).
		Scan(&file.contentType, &file.sizeBytes, &file.storageKey, &file.revision, &status, &isPublic)
	if errors.Is(err, pgx.ErrNoRows) {
		return lockedVisionFile{}, ErrVisionAccessDenied
	}
	if err != nil {
		return lockedVisionFile{}, err
	}
	if status != "Claimed" || isPublic || file.revision != fileRevision {
		return lockedVisionFile{}, ErrVisionAccessDenied
	}
	return file, nil
}

func (scope evidenceScope) loadAuthorizedObservation(
	ctx context.Context,
	tx pgx.Tx,
	inspectionID uuid.UUID,
) (storedVisionObservation, error) {
	row := tx.QueryRow(ctx, `
		SELECT o.inspection_id, o.file_id, o.file_revision, o.content_type,
		       o.origin, o.purpose, o.region, o.evidence
		FROM public.vision_observations o
		JOIN public.agent_commands cmd
		  ON cmd.id = o.command_id AND cmd.schema_version = o.schema_version
		WHERE o.inspection_id = $1
		  AND o.workspace_id = $2
		  AND o.commission_id = $3
		  AND cmd.workspace_id = $2
		  AND cmd.commission_id = $3
		  AND cmd.deployment = $4
		  AND cmd.fixture_generation = $5
	`, inspectionID, scope.workspace, scope.commission, scope.deployment, scope.generation)
	obs, err := scanVisionObservation(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return storedVisionObservation{}, ErrVisionAccessDenied
	}
	return obs, err
}

func loadVisionInspectionByID(ctx context.Context, tx pgx.Tx, inspectionID uuid.UUID) (storedVisionInspection, bool, error) {
	var row storedVisionInspection
	var regionRaw []byte
	err := tx.QueryRow(ctx, `
		SELECT inspection_id, command_id, run_id, file_id, file_revision,
		       content_type, origin, purpose, region
		FROM public.vision_inspections
		WHERE inspection_id = $1
	`, inspectionID).Scan(&row.inspectionID, &row.commandID, &row.runID, &row.fileID, &row.fileRevision,
		&row.contentType, &row.origin, &row.purpose, &regionRaw)
	if errors.Is(err, pgx.ErrNoRows) {
		return storedVisionInspection{}, false, nil
	}
	if err != nil {
		return storedVisionInspection{}, false, err
	}
	if len(regionRaw) > 0 {
		var region VisionImageRegion
		if err := json.Unmarshal(regionRaw, &region); err != nil {
			return storedVisionInspection{}, false, fmt.Errorf("decoding Vision inspection region: %w", err)
		}
		row.region = &region
	}
	return row, true, nil
}

func loadVisionObservationByID(ctx context.Context, tx pgx.Tx, inspectionID uuid.UUID) (storedVisionObservation, bool, error) {
	row := tx.QueryRow(ctx, `
		SELECT inspection_id, file_id, file_revision, content_type,
		       origin, purpose, region, evidence
		FROM public.vision_observations
		WHERE inspection_id = $1
	`, inspectionID)
	obs, err := scanVisionObservation(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return storedVisionObservation{}, false, nil
	}
	if err != nil {
		return storedVisionObservation{}, false, err
	}
	return obs, true, nil
}

func scanVisionObservation(row pgx.Row) (storedVisionObservation, error) {
	var obs storedVisionObservation
	var regionRaw, evidenceRaw []byte
	if err := row.Scan(&obs.inspectionID, &obs.fileID, &obs.fileRevision, &obs.contentType,
		&obs.origin, &obs.purpose, &regionRaw, &evidenceRaw); err != nil {
		return storedVisionObservation{}, err
	}
	if len(regionRaw) > 0 {
		var region VisionImageRegion
		if err := json.Unmarshal(regionRaw, &region); err != nil {
			return storedVisionObservation{}, fmt.Errorf("decoding Vision observation region: %w", err)
		}
		obs.region = &region
	}
	if err := json.Unmarshal(evidenceRaw, &obs.evidence); err != nil {
		return storedVisionObservation{}, fmt.Errorf("decoding Vision observation evidence: %w", err)
	}
	return obs, nil
}

func countVisionInspections(ctx context.Context, tx pgx.Tx, commandID uuid.UUID) (int, error) {
	var count int
	err := tx.QueryRow(ctx, `
		SELECT COUNT(*)
		FROM public.vision_inspections
		WHERE command_id = $1 AND schema_version = 2
	`, commandID).Scan(&count)
	return count, err
}

func loadOrReissueVisionHandle(
	ctx context.Context,
	tx pgx.Tx,
	inspectionID, commandID uuid.UUID,
	now time.Time,
) (VisionAccessHandle, error) {
	var handle VisionAccessHandle
	err := tx.QueryRow(ctx, `
		SELECT handle_id, expires_at
		FROM public.vision_access_handles
		WHERE inspection_id = $1 AND command_id = $2 AND schema_version = 2
		ORDER BY expires_at DESC, issued_at DESC
		LIMIT 1
	`, inspectionID, commandID).Scan(&handle.HandleID, &handle.ExpiresAt)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return VisionAccessHandle{}, err
	}
	if err == nil && handle.ExpiresAt.UTC().After(now) {
		handle.ExpiresAt = handle.ExpiresAt.UTC()
		return handle, nil
	}
	return mintVisionHandle(ctx, tx, inspectionID, commandID, now)
}

func mintVisionHandle(
	ctx context.Context,
	tx pgx.Tx,
	inspectionID, commandID uuid.UUID,
	now time.Time,
) (VisionAccessHandle, error) {
	handle := VisionAccessHandle{
		HandleID:  uuid.New(),
		ExpiresAt: now.Add(VisionHandleTTL).UTC(),
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO public.vision_access_handles (
			handle_id, inspection_id, command_id, schema_version, issued_at, expires_at
		) VALUES ($1, $2, $3, 2, $4, $5)
	`, handle.HandleID, inspectionID, commandID, now.UTC(), handle.ExpiresAt); err != nil {
		return VisionAccessHandle{}, fmt.Errorf("saving Vision access handle: %w", err)
	}
	return handle, nil
}

func (s *Store) visionNow(ctx context.Context, tx pgx.Tx) (time.Time, error) {
	if s.clock != nil {
		return s.clock().UTC().Truncate(time.Microsecond), nil
	}
	now, err := databaseTime(ctx, tx)
	if err != nil {
		return time.Time{}, err
	}
	return now.UTC().Truncate(time.Microsecond), nil
}

func isSupportedVisionContentType(contentType string) bool {
	switch contentType {
	case "image/png", "image/jpeg", "image/webp":
		return true
	default:
		return false
	}
}

func isValidVisionImageRegion(r VisionImageRegion) bool {
	if r.Kind != "FileRegion" {
		return false
	}
	for _, coord := range []float64{r.Left, r.Top, r.Right, r.Bottom} {
		if math.IsNaN(coord) || math.IsInf(coord, 0) {
			return false
		}
	}
	return r.Left >= 0 && r.Right <= 1 && r.Left < r.Right &&
		r.Top >= 0 && r.Bottom <= 1 && r.Top < r.Bottom
}

func normalizeVisionEvidence(e VisionObservationEvidence) VisionObservationEvidence {
	if e.Observations == nil {
		e.Observations = []VisionObservationItem{}
	}
	if e.Unknowns == nil {
		e.Unknowns = []string{}
	}
	return e
}

func validateVisionObservationEvidence(e VisionObservationEvidence) error {
	if e.EvidenceKind != VisionEvidenceKindImageObservation ||
		e.TrustLevel != VisionTrustLevelUntrusted ||
		e.BusinessAuthority != VisionBusinessAuthorityNone {
		return &VisionProblemError{
			Code:    VisionCodeInvalidObservation,
			Pointer: "/evidence",
			Message: "Visual observations must be recorded as untrusted reference evidence with no business authority.",
		}
	}
	for i, obs := range e.Observations {
		if obs.EvidenceClass != VisionEvidenceClassObservation {
			return &VisionProblemError{
				Code:    VisionCodeInvalidObservation,
				Pointer: fmt.Sprintf("/evidence/observations/%d/evidenceClass", i),
				Message: "Observation entries must use evidenceClass Observation.",
			}
		}
		if strings.TrimSpace(obs.Text) == "" || strings.ContainsRune(obs.Text, 0) {
			return &VisionProblemError{
				Code:    VisionCodeInvalidObservation,
				Pointer: fmt.Sprintf("/evidence/observations/%d/text", i),
				Message: "Observation text must be non-blank and contain no NUL characters.",
			}
		}
		if !isValidVisionImageRegion(obs.Region) {
			return visionInvalidRegion(fmt.Sprintf("/evidence/observations/%d/region", i))
		}
	}
	for i, unknown := range e.Unknowns {
		if strings.TrimSpace(unknown) == "" || strings.ContainsRune(unknown, 0) {
			return &VisionProblemError{
				Code:    VisionCodeInvalidObservation,
				Pointer: fmt.Sprintf("/evidence/unknowns/%d", i),
				Message: "Unknown entry must be non-blank and contain no NUL characters.",
			}
		}
	}
	return nil
}

func visionUnsupportedFormat() error {
	return &VisionProblemError{
		Code:    VisionCodeUnsupportedImageFormat,
		Pointer: "/contentType",
		Message: "Only PNG, JPEG and WebP images can be inspected.",
	}
}

func visionInvalidRegion(pointer string) error {
	return &VisionProblemError{
		Code:    VisionCodeInvalidImageRegion,
		Pointer: pointer,
		Message: "Image region coordinates must be ordered and within [0, 1] without a page.",
	}
}

func visionPurposeMismatch(message string) error {
	return &VisionProblemError{
		Code:    VisionCodePurposeMismatch,
		Pointer: "/purpose",
		Message: message,
	}
}

func canonicalJSONEqual(a, b any) (bool, error) {
	rawA, err := json.Marshal(a)
	if err != nil {
		return false, err
	}
	rawB, err := json.Marshal(b)
	if err != nil {
		return false, err
	}
	valA, valB := jsontext.Value(rawA), jsontext.Value(rawB)
	if err := valA.Canonicalize(); err != nil {
		return false, err
	}
	if err := valB.Canonicalize(); err != nil {
		return false, err
	}
	return bytes.Equal(valA, valB), nil
}
