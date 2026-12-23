package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

func (h *commissionHandlers) designerProject(w http.ResponseWriter, r *http.Request) (commission.ProjectAccess, bool) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok || !h.available(w) {
		return commission.ProjectAccess{}, false
	}
	id, ok := h.projectResourceID(w, r, "projectId")
	return commission.ProjectAccess{WorkspaceID: identity.WorkspaceID, ProjectID: id}, ok
}

func (h *commissionHandlers) projectResourceID(w http.ResponseWriter, r *http.Request, parameter string) (uuid.UUID, bool) {
	id, err := uuid.Parse(chi.URLParam(r, parameter))
	if err != nil {
		h.writeError(w, r, commission.ErrNotFound)
		return uuid.Nil, false
	}
	return id, true
}

func (h *commissionHandlers) listProjects(w http.ResponseWriter, r *http.Request) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok || !h.available(w) {
		return
	}
	projects, err := h.store.ListProjects(r.Context(), identity.WorkspaceID)
	h.respond(w, r, http.StatusOK, struct {
		Projects json.RawMessage `json:"projects"`
	}{projects}, err)
}

func (h *commissionHandlers) getProject(w http.ResponseWriter, r *http.Request) {
	access, ok := h.designerProject(w, r)
	if !ok {
		return
	}
	out, err := h.store.ReadProject(r.Context(), access.WorkspaceID, access.ProjectID)
	h.respond(w, r, http.StatusOK, out, err)
}

func (h *commissionHandlers) setProjectStatus(w http.ResponseWriter, r *http.Request) {
	access, ok := h.designerProject(w, r)
	if !ok {
		return
	}
	var input struct {
		Status string `json:"status"`
	}
	if decodeStrictJSON(w, r, &input) != nil || (input.Status != "To Do" && input.Status != "In Progress" && input.Status != "In Review") {
		h.badJSON(w)
		return
	}
	out, err := h.store.SetProjectStatus(r.Context(), access, input.Status)
	h.respond(w, r, http.StatusOK, out, err)
}

func (h *commissionHandlers) setMilestoneStatus(w http.ResponseWriter, r *http.Request) {
	access, ok := h.designerProject(w, r)
	if !ok {
		return
	}
	id, ok := h.projectResourceID(w, r, "milestoneId")
	if !ok {
		return
	}
	var input struct {
		Status string `json:"status"`
	}
	if decodeStrictJSON(w, r, &input) != nil || (input.Status != "Pending" && input.Status != "In Progress" && input.Status != "Done") {
		h.badJSON(w)
		return
	}
	out, err := h.store.SetMilestoneStatus(r.Context(), access, id, input.Status)
	h.respond(w, r, http.StatusOK, out, err)
}

func (h *commissionHandlers) guestProject(w http.ResponseWriter, r *http.Request) (commission.ProjectAccess, bool) {
	id, ok := h.verifiedCommissionID(w, r)
	if !ok {
		return commission.ProjectAccess{}, false
	}
	cookie, _ := r.Cookie(guestSessionCookieName) // verifiedCommissionID requires this cookie.
	return commission.ProjectAccess{CommissionID: id, GuestSessionHash: auth.HashToken(cookie.Value)}, true
}

func (h *commissionHandlers) reserveProjectUpload(w http.ResponseWriter, r *http.Request) {
	access, ok := h.designerProject(w, r)
	if !ok {
		return
	}
	var file commission.UploadFile
	if decodeStrictJSON(w, r, &file) != nil {
		h.badJSON(w)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	upload, err := h.store.ReserveProjectUpload(ctx, access, file)
	h.respond(w, r, http.StatusCreated, upload, err)
}

func projectText(value string) bool {
	return strings.TrimSpace(value) != "" && !strings.ContainsRune(value, 0)
}

func (h *commissionHandlers) projectSubmission(w http.ResponseWriter, r *http.Request, final bool) {
	access, ok := h.designerProject(w, r)
	if !ok {
		return
	}
	var input struct {
		Note    OptionalField[string]      `json:"note"`
		FileIDs OptionalField[[]uuid.UUID] `json:"fileIds"`
	}
	if decodeStrictJSON(w, r, &input) != nil || input.Note.Null || input.FileIDs.Null ||
		(input.Note.Present && !projectText(input.Note.Value)) ||
		(input.FileIDs.Present && len(input.FileIDs.Value) == 0) ||
		(!input.FileIDs.Present && (final || !input.Note.Present)) {
		h.badJSON(w)
		return
	}
	submission := commission.ProjectSubmission{FileIDs: input.FileIDs.Value}
	if input.Note.Present {
		submission.Note = &input.Note.Value
	}

	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if final {
		out, err := h.store.SubmitFinalDelivery(ctx, access, submission)
		h.respond(w, r, http.StatusCreated, out, err)
		return
	}
	out, err := h.store.PostProjectVersion(ctx, access, submission)
	h.respond(w, r, http.StatusCreated, out, err)
}

func (h *commissionHandlers) postWorkVersion(w http.ResponseWriter, r *http.Request) {
	h.projectSubmission(w, r, false)
}

func (h *commissionHandlers) submitFinalDelivery(w http.ResponseWriter, r *http.Request) {
	h.projectSubmission(w, r, true)
}

func (h *commissionHandlers) acceptFinalDelivery(w http.ResponseWriter, r *http.Request) {
	access, ok := h.guestProject(w, r)
	if !ok {
		return
	}
	var input struct {
		DeliveryID uuid.UUID `json:"deliveryId"`
	}
	if decodeStrictJSON(w, r, &input) != nil || input.DeliveryID == uuid.Nil {
		h.badJSON(w)
		return
	}
	out, err := h.store.AcceptFinalDelivery(r.Context(), access, input.DeliveryID)
	h.respond(w, r, http.StatusOK, out, err)
}

func (h *commissionHandlers) createWorkVersionComment(w http.ResponseWriter, r *http.Request, access commission.ProjectAccess) {
	id, ok := h.projectResourceID(w, r, "workVersionId")
	if !ok {
		return
	}
	var input struct {
		Body string `json:"body"`
	}
	if decodeStrictJSON(w, r, &input) != nil || !projectText(input.Body) {
		h.badJSON(w)
		return
	}
	out, err := h.store.CommentOnVersion(r.Context(), access, id, input.Body)
	h.respond(w, r, http.StatusCreated, out, err)
}

func (h *commissionHandlers) designerWorkVersionComment(w http.ResponseWriter, r *http.Request) {
	if access, ok := h.designerProject(w, r); ok {
		h.createWorkVersionComment(w, r, access)
	}
}

func (h *commissionHandlers) guestWorkVersionComment(w http.ResponseWriter, r *http.Request) {
	if access, ok := h.guestProject(w, r); ok {
		h.createWorkVersionComment(w, r, access)
	}
}

func (h *commissionHandlers) requestProjectReview(w http.ResponseWriter, r *http.Request) {
	access, ok := h.designerProject(w, r)
	if !ok {
		return
	}
	version, ok := h.projectResourceID(w, r, "workVersionId")
	if !ok {
		return
	}
	out, err := h.store.RequestProjectReview(r.Context(), access, version)
	h.respond(w, r, http.StatusCreated, out, err)
}

func (h *commissionHandlers) decideProjectReview(w http.ResponseWriter, r *http.Request) {
	access, ok := h.guestProject(w, r)
	if !ok {
		return
	}
	id, ok := h.projectResourceID(w, r, "reviewId")
	if !ok {
		return
	}
	var input struct {
		Decision string `json:"decision"`
		Note     string `json:"note"`
	}
	if decodeStrictJSON(w, r, &input) != nil || !projectText(input.Note) ||
		(input.Decision != "approve" && input.Decision != "requestChanges") {
		h.badJSON(w)
		return
	}
	out, err := h.store.DecideProjectReview(r.Context(), access, id, input.Decision == "requestChanges", input.Note)
	h.respond(w, r, http.StatusOK, out, err)
}

func (h *commissionHandlers) sendChangeOffer(w http.ResponseWriter, r *http.Request) {
	access, ok := h.designerProject(w, r)
	if !ok {
		return
	}
	var input struct {
		Amount       OptionalField[int64]  `json:"amount"`
		Scope        OptionalField[string] `json:"scope"`
		DeliveryDate OptionalField[string] `json:"deliveryDate"`
	}
	if decodeStrictJSON(w, r, &input) != nil || input.Amount.Null || input.Scope.Null || input.DeliveryDate.Null ||
		(input.Scope.Present && !projectText(input.Scope.Value)) ||
		(!input.Amount.Present && !input.Scope.Present && !input.DeliveryDate.Present) {
		h.badJSON(w)
		return
	}
	var terms commission.ChangeOfferTerms
	if input.Amount.Present {
		terms.Amount = &input.Amount.Value
	}
	if input.Scope.Present {
		terms.Scope = &input.Scope.Value
	}
	if input.DeliveryDate.Present {
		terms.DeliveryDate = &input.DeliveryDate.Value
	}
	out, err := h.store.SendChangeOffer(r.Context(), access, terms)
	h.respond(w, r, http.StatusCreated, out, err)
}

func (h *commissionHandlers) decideChangeOffer(w http.ResponseWriter, r *http.Request) {
	access, ok := h.guestProject(w, r)
	if !ok {
		return
	}
	id, ok := h.projectResourceID(w, r, "changeOfferId")
	if !ok {
		return
	}
	var input struct {
		Decision string `json:"decision"`
	}
	if decodeStrictJSON(w, r, &input) != nil || (input.Decision != "accept" && input.Decision != "decline") {
		h.badJSON(w)
		return
	}
	out, err := h.store.DecideChangeOffer(r.Context(), access, id, input.Decision == "accept")
	h.respond(w, r, http.StatusOK, out, err)
}
