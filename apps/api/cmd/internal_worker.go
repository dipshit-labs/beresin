package cmd

import (
	"errors"
	"log/slog"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/config"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
)

func newInternalWorkerServer(cfg config.Config, pool *pgxpool.Pool, privateStorage boundaries.ObjectStorage, logger *slog.Logger) (*http.Server, error) {
	worker := cfg.InternalWorker
	if worker == (config.InternalWorker{}) {
		return nil, nil
	}
	addr, err := netip.ParseAddrPort(worker.Addr)
	if err != nil || (!addr.Addr().IsPrivate() && !addr.Addr().IsLoopback()) {
		return nil, errors.New("INTERNAL_API_ADDR must bind an explicit private or loopback IP and port")
	}
	if worker.CertFile == "" || worker.KeyFile == "" {
		return nil, errors.New("private worker API requires INTERNAL_API_TLS_CERT_FILE and INTERNAL_API_TLS_KEY_FILE")
	}
	if worker.Credential == cfg.DemoOperatorToken {
		return nil, errors.New("private worker API requires a dedicated worker credential")
	}
	contractsDir := filepath.Join(cfg.MigrationsDir, "..", "..", "contracts")
	router, err := httpapi.NewInternalRouterWithStorage(pool, privateStorage, os.DirFS(contractsDir), worker.Credential, worker.Deployment, logger)
	if err != nil {
		return nil, err
	}
	return &http.Server{
		Addr:              worker.Addr,
		Handler:           router,
		ReadHeaderTimeout: readHeaderTimeout,
		ReadTimeout:       5 * time.Second,
		WriteTimeout:      10 * time.Second,
	}, nil
}
