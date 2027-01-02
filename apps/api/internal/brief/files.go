package brief

import (
	"crypto/subtle"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/google/uuid"
)

// ClaimProof is only compared at the private input boundary.
type ClaimProof string

func (ClaimProof) String() string               { return "[redacted]" }
func (ClaimProof) GoString() string             { return "[redacted]" }
func (ClaimProof) MarshalJSON() ([]byte, error) { return []byte("null"), nil }

// Claims and reservations are private inputs, never part of a compatibility result.
type Claim struct {
	FileID, FieldID uuid.UUID
	ClaimToken      ClaimProof `json:"claimToken"`
}

type Reservation struct {
	FileID, FieldID, WorkspaceID, ServiceID uuid.UUID
	ClaimToken                              ClaimProof
	ReservedAt, ClaimExpiresAt              time.Time
	DeclaredContentType, ActualContentType  string
	DeclaredSizeBytes, ActualSizeBytes      int
	Consumed, UploadCompleted               bool
}

type AttachmentDecision struct {
	FileID, FieldID  uuid.UUID
	Reason           string
	RequiresReupload bool
}

func (r *Revision) checkClaim(in Input, c Claim, res Reservation) (string, bool) {
	if c.FileID == uuid.Nil || res.FileID != c.FileID {
		return "scope_mismatch", true
	}
	if c.ClaimToken == "" || subtle.ConstantTimeCompare([]byte(c.ClaimToken), []byte(res.ClaimToken)) != 1 {
		return "invalid_claim_token", true
	}
	if res.WorkspaceID != in.WorkspaceID || in.WorkspaceID == uuid.Nil || res.ServiceID != r.basis.ServiceID || res.FieldID != c.FieldID {
		return "scope_mismatch", true
	}
	f, exists := r.fields[c.FieldID]
	if c.FieldID != uuid.Nil {
		if !exists {
			return "field_removed", false
		}
		if f.AnswerType != "files" {
			return "field_type_changed", false
		}
	}
	if res.Consumed {
		return "claim_already_used", true
	}
	if !res.UploadCompleted {
		return "upload_incomplete", true
	}
	switch res.ActualContentType {
	case "image/png", "image/jpeg", "image/webp", "application/pdf":
	default:
		return "metadata_mismatch", true
	}
	if res.ActualContentType != res.DeclaredContentType || res.ActualSizeBytes != res.DeclaredSizeBytes || res.ActualSizeBytes < 1 || res.ActualSizeBytes > 10000000 {
		return "metadata_mismatch", true
	}
	// A completed upload only needs its claim window, regardless of PUT expiry.
	if in.Now.Before(res.ReservedAt) || !in.Now.Before(res.ClaimExpiresAt) || !in.Now.Before(res.ReservedAt.Add(30*time.Minute)) {
		return "claim_expired", true
	}
	if exists && (!slices.Contains(f.Constraints.AllowedContentTypes, res.ActualContentType) || res.ActualSizeBytes > f.Constraints.MaxSizeBytes) {
		return "constraint_incompatible", true
	}
	return "valid", false
}

const maxAttachments = 5

func (r *Revision) attachments(in Input) ([]AttachmentDecision, map[uuid.UUID]uuid.UUID) {
	records := map[uuid.UUID]Reservation{}
	for _, res := range in.Reservations {
		records[res.FileID] = res
	}
	first := map[uuid.UUID]bool{}
	retained := map[uuid.UUID]uuid.UUID{}
	decisions := make([]AttachmentDecision, 0, len(in.Attachments))
	for _, c := range in.Attachments {
		upload, seen := first[c.FileID]
		reason := "duplicate_file_id"
		if !seen {
			reason, upload = r.checkClaim(in, c, records[c.FileID])
			if reason == "valid" {
				if len(retained) >= maxAttachments {
					reason = "total_limit_exceeded"
					upload = false
				} else {
					retained[c.FileID] = c.FieldID
				}
			}
			first[c.FileID] = upload
		}
		decisions = append(decisions, AttachmentDecision{c.FileID, c.FieldID, reason, upload})
	}
	return decisions, retained
}

// AttachmentError locates failed claims without returning upload proof or storage URLs.
type AttachmentError struct {
	Code     string
	Pointers []string
}

func (e *AttachmentError) Error() string { return e.Code }

func validateFiles(decisions []AttachmentDecision, answers []pricing.BriefAnswerInput) error {
	code := CodeAttachmentClaimExpired
	var violations []ProblemViolation
	positions := make(map[uuid.UUID]int, len(decisions))
	for index, d := range decisions {
		if d.Reason == "valid" {
			positions[d.FileID] = index
			continue
		}
		if d.Reason == "claim_expired" {
			violations = append(violations, ProblemViolation{
				Pointer: fmt.Sprintf("/attachments/%d/claimToken", index),
				Message: "Upload this attachment again.",
			})
			continue
		}
		code = CodeInvalidAttachmentClaim
		violations = append(violations, ProblemViolation{
			Pointer: fmt.Sprintf("/attachments/%d", index),
			Message: "Attachment claim is invalid.",
		})
	}
	if len(violations) > 0 {
		return newProblemError(http.StatusUnprocessableEntity, code, violations...)
	}

	referenced := make(map[uuid.UUID]struct{}, len(decisions))
	for i, a := range answers {
		if a.Type != "files" {
			continue
		}
		ids, _ := uniqueIDs(a.Value)
		for _, id := range ids {
			index, found := positions[id]
			if !found {
				return newProblemError(http.StatusUnprocessableEntity, CodeInvalidAttachmentClaim, ProblemViolation{
					Pointer: fmt.Sprintf("/answers/%d", i),
					Message: "Attachment claim is missing.",
				})
			}
			if decisions[index].FieldID != a.FieldID {
				return newProblemError(http.StatusUnprocessableEntity, CodeInvalidAttachmentClaim, ProblemViolation{
					Pointer: fmt.Sprintf("/attachments/%d", index),
					Message: "Attachment claim is not bound to this field.",
				})
			}
			referenced[id] = struct{}{}
		}
	}
	for index, d := range decisions {
		if d.FieldID != uuid.Nil {
			if _, ok := referenced[d.FileID]; !ok {
				return newProblemError(http.StatusUnprocessableEntity, CodeInvalidAttachmentClaim, ProblemViolation{
					Pointer: fmt.Sprintf("/attachments/%d", index),
					Message: "Field-bound claim must appear in its file answer.",
				})
			}
		}
	}
	return nil
}

// ValidateFileReferences binds already verified, distinct uploads to their answers.
func ValidateFileReferences(d Draft) error {
	decisions := make([]AttachmentDecision, len(d.Attachments))
	for i, c := range d.Attachments {
		decisions[i] = AttachmentDecision{FileID: c.FileID, FieldID: c.FieldID, Reason: "valid"}
	}
	return validateFiles(decisions, d.Answers)
}
