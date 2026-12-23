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
	workspace, id, ok := h.designerCommissionIDs(w, r)
	if !ok {
		return
	}
	result, err := h.store.ReadDesignerCommission(r.Context(), workspace, id)
	h.respond(w, r, http.StatusOK, result, err)
}

func (h *commissionHandlers) guestAccess(r *http.Request) (commission.GuestAccess, error) {
	cookie, err := r.Cookie(guestSessionCookieName)
	if err != nil || cookie.Value == "" {
		return commission.GuestAccess{}, auth.ErrUnauthorized
	}
	id, err := h.auth.AuthenticateGuest(r.Context(), cookie.Value)
	if err != nil {
		return commission.GuestAccess{}, err
	}
	return commission.GuestAccess{CommissionID: id, SessionHash: auth.HashToken(cookie.Value)}, nil
}

func (h *commissionHandlers) getGuestCommission(w http.ResponseWriter, r *http.Request) {
	guest, ok := h.verifiedGuest(w, r)
	if !ok {
		return
	}
	result, err := h.store.ReadGuestCommission(r.Context(), guest)
	h.respond(w, r, http.StatusOK, result, err)
}

func (h *commissionHandlers) downloadCommissionFile(w http.ResponseWriter, r *http.Request) {
	if !h.available(w) {
		return
	}
	guest, err := h.guestAccess(r)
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
	if guest.CommissionID == uuid.Nil && workspaceID == uuid.Nil {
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
	result, err := h.store.Download(ctx, commissionID, fileID, workspaceID, guest)
	if err != nil {
		h.writeError(w, r, err)
		return
	}
	writeJSONResponse(w, h.logger, http.StatusOK, result)
}
