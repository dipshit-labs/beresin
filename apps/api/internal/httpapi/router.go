package httpapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

const healthCheckTimeout = 2 * time.Second

// Dependencies holds the runtime boundaries wired into the HTTP router.
type Dependencies struct {
	DB      *pgxpool.Pool
	Email   boundaries.EmailSender
	Storage boundaries.ObjectStorage
	Logger  *slog.Logger
}

type healthResponse struct {
	Status   string `json:"status"`
	Database string `json:"database"`
}

// NewRouter builds the HTTP router for the Beresin API.
func NewRouter(deps Dependencies) http.Handler {
	logger := deps.Logger
	if logger == nil {
		logger = slog.Default()
	}

	r := chi.NewRouter()
	r.Use(middleware.Recoverer)

	r.Get("/healthz", handleHealthz(deps.DB, logger))

	return r
}

func handleHealthz(pool *pgxpool.Pool, logger *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), healthCheckTimeout)
		defer cancel()

		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")

		if pool == nil {
			writeJSON(w, logger, http.StatusServiceUnavailable, healthResponse{
				Status:   "unavailable",
				Database: "unavailable",
			})
			return
		}

		if err := pingPool(ctx, pool); err != nil {
			logger.WarnContext(ctx, "healthz database check failed", "error", err)
			writeJSON(w, logger, http.StatusServiceUnavailable, healthResponse{
				Status:   "unavailable",
				Database: "unavailable",
			})
			return
		}

		writeJSON(w, logger, http.StatusOK, healthResponse{
			Status:   "ok",
			Database: "ok",
		})
	}
}

func pingPool(ctx context.Context, pool *pgxpool.Pool) error {
	var ok int
	return pool.QueryRow(ctx, "SELECT 1").Scan(&ok)
}

func writeJSON(w http.ResponseWriter, logger *slog.Logger, status int, payload any) {
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(payload); err != nil {
		logger.Error("writing JSON response", "error", err)
	}
}
