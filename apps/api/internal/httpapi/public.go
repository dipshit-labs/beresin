package httpapi

import (
	"net/http"

	"github.com/go-chi/chi/v5"
)

func (h *catalogHandlers) handleListPublicServices(w http.ResponseWriter, r *http.Request) {
	if h.catalog == nil {
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Catalog service is unavailable.")
		return
	}

	designerSlug := chi.URLParam(r, "designerSlug")
	list, err := h.catalog.ListPublicServices(r.Context(), designerSlug)
	if err != nil {
		h.writeCatalogError(w, r, err)
		return
	}

	writeJSONResponse(w, h.logger, http.StatusOK, list)
}

func (h *catalogHandlers) handleGetPublicService(w http.ResponseWriter, r *http.Request) {
	if h.catalog == nil {
		writeProblem(w, h.logger, http.StatusServiceUnavailable, "service_unavailable", "Service Unavailable", "Catalog service is unavailable.")
		return
	}

	designerSlug := chi.URLParam(r, "designerSlug")
	serviceSlug := chi.URLParam(r, "serviceSlug")
	svc, err := h.catalog.GetPublicService(r.Context(), designerSlug, serviceSlug)
	if err != nil {
		h.writeCatalogError(w, r, err)
		return
	}

	writeJSONResponse(w, h.logger, http.StatusOK, svc)
}
