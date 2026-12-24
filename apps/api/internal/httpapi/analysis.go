package httpapi

import (
	"net/http"

	"github.com/google/uuid"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

func (h *commissionHandlers) getAnalysis(w http.ResponseWriter, r *http.Request) {
	workspace, id, ok := h.designerCommissionIDs(w, r)
	if !ok {
		return
	}
	run, err := h.store.ReadAnalysis(r.Context(), workspace, id)
	h.respond(w, r, http.StatusOK, run, err)
}

func (h *commissionHandlers) rerunAnalysis(w http.ResponseWriter, r *http.Request) {
	workspace, id, ok := h.designerCommissionIDs(w, r)
	if !ok {
		return
	}
	run, err := h.store.RerunAnalysis(r.Context(), workspace, id)
	h.respond(w, r, http.StatusAccepted, run, err)
}

func (h *commissionHandlers) applyRecommendation(w http.ResponseWriter, r *http.Request) {
	workspace, id, ok := h.designerCommissionIDs(w, r)
	if !ok {
		return
	}
	var input struct {
		RunID    uuid.UUID `json:"runId"`
		Revision int32     `json:"draftRevision"`
	}
	if decodeStrictJSON(w, r, &input) != nil || input.RunID == uuid.Nil || input.Revision < 1 {
		h.badJSON(w)
		return
	}
	draft, err := h.store.ApplyRecommendation(r.Context(), workspace, id, input.RunID, input.Revision)
	h.respond(w, r, http.StatusOK, draft, err)
}

func (h *commissionHandlers) bypassClarification(w http.ResponseWriter, r *http.Request) {
	workspace, id, ok := h.designerCommissionIDs(w, r)
	if !ok {
		return
	}
	clarification, err := h.store.BypassClarification(r.Context(), workspace, id)
	h.respond(w, r, http.StatusOK, clarification, err)
}

func (h *commissionHandlers) replyToClarification(w http.ResponseWriter, r *http.Request) {
	id, ok := h.verifiedCommissionID(w, r)
	if !ok {
		return
	}
	var input struct {
		ClarificationID uuid.UUID                        `json:"clarificationId"`
		Answers         []commission.ClarificationAnswer `json:"answers"`
	}
	if decodeStrictJSON(w, r, &input) != nil || input.ClarificationID == uuid.Nil || len(input.Answers) == 0 {
		h.badJSON(w)
		return
	}
	clarification, err := h.store.ReplyToClarification(r.Context(), id, input.ClarificationID, input.Answers)
	h.respond(w, r, http.StatusAccepted, clarification, err)
}
