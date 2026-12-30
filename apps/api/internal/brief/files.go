package brief

import (
	"crypto/subtle"
	"errors"
	"fmt"
	"slices"
	"time"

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

func invalidBinding(path string, index int) error {
	return &AttachmentError{Code: "invalid_attachment_claim", Pointers: []string{fmt.Sprintf("/%s/%d", path, index)}}
}

func validateFiles(decisions []AttachmentDecision, answers []AnswerDecision) error {
	failure := AttachmentError{Code: "attachment_claim_expired"}
	positions := make(map[uuid.UUID]int)
	for index, d := range decisions {
		if d.Reason == "valid" {
			positions[d.FileID] = index
			continue
		}
		pointer := fmt.Sprintf("/attachments/%d", index)
		if d.Reason == "claim_expired" {
			pointer += "/claimToken"
		} else {
			failure.Code = "invalid_attachment_claim"
		}
		failure.Pointers = append(failure.Pointers, pointer)
	}
	if len(failure.Pointers) > 0 {
		return &failure
	}

	referenced := map[uuid.UUID]bool{}
	for i, a := range answers {
		if a.AnswerType != "files" {
			continue
		}
		if a.Reason == "constraint_incompatible" {
			return errors.New("invalid_field_answer")
		}
		for _, id := range a.DroppedFileIDs {
			if index, found := positions[id]; found {
				return invalidBinding("attachments", index)
			}
			return invalidBinding("answers", i)
		}
		ids, _ := uniqueIDs(a.RetainedValue)
		for _, id := range ids {
			referenced[id] = true
		}
	}
	for index, d := range decisions {
		if d.FieldID != uuid.Nil && !referenced[d.FileID] {
			return invalidBinding("attachments", index)
		}
	}
	return nil
}
