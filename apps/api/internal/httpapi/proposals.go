package httpapi

import (
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

func (h *commissionHandlers) designerCommissionIDs(w http.ResponseWriter, r *http.Request) (uuid.UUID, uuid.UUID, bool) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok || !h.available(w) {
		return uuid.Nil, uuid.Nil, false
	}
	id, err := uuid.Parse(chi.URLParam(r, "commissionId"))
	if err != nil {
		h.writeError(w, r, commission.ErrNotFound)
		return uuid.Nil, uuid.Nil, false
	}
	return identity.WorkspaceID, id, true
}

func (h *commissionHandlers) verifiedGuest(w http.ResponseWriter, r *http.Request) (commission.GuestAccess, bool) {
	if !h.available(w) {
		return commission.GuestAccess{}, false
	}
	guest, err := h.guestAccess(r)
	if err != nil {
		h.writeError(w, r, err)
		return commission.GuestAccess{}, false
	}
	id, err := uuid.Parse(chi.URLParam(r, "commissionId"))
	if err != nil {
		h.writeError(w, r, commission.ErrNotFound)
		return commission.GuestAccess{}, false
	}
	if id != guest.CommissionID {
		writeProblem(w, h.logger, http.StatusForbidden, "forbidden", "Forbidden", "This session does not authorize access to this Commission.")
		return commission.GuestAccess{}, false
	}
	return guest, true
}

func (h *commissionHandlers) proposalIDs(w http.ResponseWriter, r *http.Request) (commission.GuestAccess, uuid.UUID, bool) {
	guest, ok := h.verifiedGuest(w, r)
	if !ok {
		return commission.GuestAccess{}, uuid.Nil, false
	}
	version, err := uuid.Parse(chi.URLParam(r, "proposalVersionId"))
	if err != nil {
		h.writeError(w, r, commission.ErrNotFound)
		return commission.GuestAccess{}, uuid.Nil, false
	}
	return guest, version, true
}

func (h *commissionHandlers) saveDraft(w http.ResponseWriter, r *http.Request) {
	workspace, id, ok := h.designerCommissionIDs(w, r)
	if !ok {
		return
	}
	var input struct {
		Revision      *int32               `json:"draftRevision"`
		Terms         json.RawMessage      `json:"terms"`
		ValidityHours OptionalField[int32] `json:"validityHours"`
	}
	if decodeStrictJSON(w, r, &input) != nil || input.Revision == nil || *input.Revision < 0 || input.ValidityHours.Null {
		h.badJSON(w)
		return
	}
	var fields map[string]json.RawMessage
	var terms commission.DraftTerms
	if decodeJSONObject(input.Terms, &fields) != nil || decodeJSONObject(input.Terms, &terms) != nil {
		h.badJSON(w)
		return
	}
	for _, value := range fields {
		if string(value) == "null" {
			h.badJSON(w)
			return
		}
	}
	var hours *int32
	if input.ValidityHours.Present {
		hours = &input.ValidityHours.Value
	}
	draft, err := h.store.SaveDraft(r.Context(), workspace, id, *input.Revision, terms, hours)
	status := http.StatusOK
	if *input.Revision == 0 {
		status = http.StatusCreated
	}
	h.respond(w, r, status, draft, err)
}

func (h *commissionHandlers) sendProposal(w http.ResponseWriter, r *http.Request) {
	workspace, id, ok := h.designerCommissionIDs(w, r)
	if !ok {
		return
	}
	var input struct {
		Revision int32               `json:"draftRevision"`
		Confirm  OptionalField[bool] `json:"confirmOverCapacity"`
	}
	if decodeStrictJSON(w, r, &input) != nil || input.Revision < 1 || input.Confirm.Null {
		h.badJSON(w)
		return
	}
	proposal, err := h.store.SendProposal(r.Context(), workspace, id, input.Revision, input.Confirm.Value)
	h.respond(w, r, http.StatusCreated, proposal, err)
}

func (h *commissionHandlers) closeCommission(w http.ResponseWriter, r *http.Request) {
	workspace, id, ok := h.designerCommissionIDs(w, r)
	if !ok {
		return
	}
	if err := h.store.Close(r.Context(), workspace, id); err != nil {
		h.writeError(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

func (h *commissionHandlers) declineProposal(w http.ResponseWriter, r *http.Request) {
	guest, version, ok := h.proposalIDs(w, r)
	if !ok {
		return
	}
	var input struct {
		Decision string                `json:"decision"`
		Note     OptionalField[string] `json:"note"`
	}
	if decodeStrictJSON(w, r, &input) != nil || input.Decision == "" || input.Note.Null {
		h.badJSON(w)
		return
	}
	var note *string
	if input.Note.Present {
		note = &input.Note.Value
	}
	proposal, err := h.store.DeclineProposal(r.Context(), guest, version, input.Decision, note)
	h.respond(w, r, http.StatusOK, proposal, err)
}

func (h *commissionHandlers) acceptProposal(w http.ResponseWriter, r *http.Request) {
	guest, version, ok := h.proposalIDs(w, r)
	if !ok {
		return
	}
	result, err := h.store.AcceptProposal(r.Context(), guest, version)
	h.respond(w, r, http.StatusOK, result, err)
}

func (h *commissionHandlers) respond(w http.ResponseWriter, r *http.Request, status int, response any, err error) {
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	writeJSONResponse(w, h.logger, status, response)
}
