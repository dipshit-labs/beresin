package httpapi

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

func (h *commissionHandlers) listInbox(w http.ResponseWriter, r *http.Request) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok || !h.available(w) {
		return
	}
	items, err := h.store.ListInbox(r.Context(), identity.WorkspaceID)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, struct {
		Items []commission.InboxItem `json:"items"`
	}{Items: items})
}

func (h *commissionHandlers) getDesignerCommission(w http.ResponseWriter, r *http.Request) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok || !h.available(w) {
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "commissionId"))
	if err != nil {
		h.writeError(w, r, commission.ErrNotFound)
		return
	}
	result, err := h.store.ReadDesignerCommission(r.Context(), identity.WorkspaceID, id)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, result)
}

func (h *commissionHandlers) guestCommissionID(r *http.Request) (uuid.UUID, error) {
	cookie, err := r.Cookie(guestSessionCookieName)
	if err != nil || cookie.Value == "" {
		return uuid.Nil, auth.ErrUnauthorized
	}
	return h.store.AuthenticateGuest(r.Context(), cookie.Value)
}

func (h *commissionHandlers) getGuestCommission(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) {
		return
	}
	verifiedID, err := h.guestCommissionID(r)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "commissionId"))
	if err != nil {
		h.writeError(w, r, commission.ErrNotFound)
		return
	}
	if id != verifiedID {
		writeProblem(w, h.logger, http.StatusForbidden, "forbidden", "Forbidden", "This session does not authorize access to this Commission.")
		return
	}
	result, err := h.store.ReadGuestCommission(r.Context(), verifiedID)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, result)
}

func (h *commissionHandlers) downloadCommissionFile(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) {
		return
	}
	guestID, err := h.guestCommissionID(r)
	if err != nil && !errors.Is(err, auth.ErrUnauthorized) {
		h.writeError(w, r, err)
		return
	}

	var workspaceID uuid.UUID
	if cookie, err := r.Cookie(designerSessionCookieName); err == nil && cookie.Value != "" {
		identity, err := h.auth.AuthenticateDesigner(r.Context(), cookie.Value)
		if err != nil && !errors.Is(err, auth.ErrUnauthorized) {
			h.writeError(w, r, err)
			return
		}
		workspaceID = identity.WorkspaceID
	}
	if guestID == uuid.Nil && workspaceID == uuid.Nil {
		h.writeError(w, r, auth.ErrUnauthorized)
		return
	}

	commissionID, errCommission := uuid.Parse(chi.URLParam(r, "commissionId"))
	fileID, errFile := uuid.Parse(chi.URLParam(r, "fileId"))
	if errCommission != nil || errFile != nil {
		h.writeError(w, r, commission.ErrNotFound)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	result, err := h.store.Download(ctx, commissionID, fileID, workspaceID, guestID)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, result)
}
