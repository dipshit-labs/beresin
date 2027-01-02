package cmd

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/config"
	"github.com/dipshit-labs/beresin/apps/api/internal/db"
	"github.com/dipshit-labs/beresin/apps/api/internal/httpapi"
	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
)

const (
	readHeaderTimeout = 5 * time.Second
	shutdownTimeout   = 10 * time.Second
)

// Execute runs the root API command (serve, migrate, or seed).
func Execute() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(os.Args[1:], logger); err != nil {
		logger.Error("command failed", "error", err)
		os.Exit(1)
	}
}

func run(args []string, logger *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("loading config: %w", err)
	}

	subcommand := "serve"
	if len(args) > 0 {
		subcommand = args[0]
	}

	switch subcommand {
	case "serve":
		return runServe(cfg, logger)
	case "migrate":
		action := "up"
		if len(args) > 1 {
			action = args[1]
		}
		return runMigrate(cfg, action, logger)
	case "seed":
		return runSeed(cfg, logger, args[1:])
	default:
		return fmt.Errorf("unknown command %q (expected serve, migrate, or seed)", subcommand)
	}
}

func runServe(cfg config.Config, logger *slog.Logger) error {
	dbURL, err := cfg.RequireDatabaseURL()
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := db.NewPool(ctx, dbURL)
	if err != nil {
		return fmt.Errorf("connecting to PostgreSQL: %w", err)
	}
	defer pool.Close()

	var storage boundaries.ObjectStorage
	if cfg.Storage.IsConfigured() && cfg.Storage.PublicBaseURL != "" {
		s3Store, err := boundaries.NewS3ObjectStorage(cfg.Storage)
		if err != nil {
			return fmt.Errorf("configuring object storage: %w", err)
		}
		storage = s3Store
	}

	var privateStorage boundaries.ObjectStorage
	if cfg.PrivateBucket != "" {
		if cfg.PrivateBucket == cfg.Storage.Bucket {
			return errors.New("STORAGE_PRIVATE_BUCKET must be distinct from STORAGE_BUCKET")
		}
		privateConfig := cfg.Storage
		privateConfig.Bucket = cfg.PrivateBucket
		privateConfig.PublicBaseURL = ""
		privateStorage, err = boundaries.NewS3ObjectStorage(privateConfig)
		if err != nil {
			return fmt.Errorf("configuring private object storage: %w", err)
		}
	}
	if cfg.DemoVerificationByEmail && (cfg.Email.SMTPAddr != "127.0.0.1:1025" || cfg.Email.SMTPUser != "") {
		return errors.New("DEMO_VERIFICATION_BY_EMAIL requires local unauthenticated SMTP at 127.0.0.1:1025")
	}
	email, err := boundaries.NewEmailSender(cfg.Email, cfg.WebBaseURL, logger)
	if err != nil {
		return fmt.Errorf("configuring Guest Client email: %w", err)
	}

	schemasDir := os.Getenv("AGENT_EVENT_SCHEMAS_DIR")
	if schemasDir == "" {
		schemasDir = filepath.Join(cfg.MigrationsDir, "..", "..", "contracts", "messaging", "v1", "schemas")
	}
	consumer, err := commission.NewEventConsumer(pool, os.DirFS(schemasDir))
	if err != nil {
		return fmt.Errorf("loading agent event schemas: %w", err)
	}
	jobCtx, stopJobs := context.WithCancel(ctx)
	var jobs sync.WaitGroup
	jobs.Go(func() { consumeAgentEvents(jobCtx, consumer, logger) })
	jobs.Go(func() { sweepExpiredProposals(jobCtx, commission.NewStore(pool, privateStorage), logger) })
	jobs.Go(func() {
		runDemoMaintenance(jobCtx, seed.NewResetter(pool, storage, privateStorage), cfg.DemoAutoReset, logger)
	})
	defer func() {
		stopJobs()
		jobs.Wait()
	}()

	var emailPending sync.WaitGroup
	accountEmail, _ := email.(boundaries.AccountEmailSender)
	router := httpapi.NewRouter(httpapi.Dependencies{
		AnalysisDeployment:      cfg.InternalWorker.Deployment,
		DB:                      pool,
		Contracts:               os.DirFS(filepath.Join(cfg.MigrationsDir, "..", "..", "contracts")),
		DisableDemoAutoReset:    !cfg.DemoAutoReset,
		DemoVerificationByEmail: cfg.DemoVerificationByEmail,
		DemoOperatorToken:       cfg.DemoOperatorToken,
		Storage:                 storage,
		PrivateStorage:          privateStorage,
		Email:                   email,
		AccountEmail:            accountEmail,
		EmailPending:            &emailPending,
		WebBaseURL:              cfg.WebBaseURL,
		Logger:                  logger,
		AllowedOrigins:          cfg.AllowedOrigins,
		TrustedProxies:          cfg.TrustedProxies,
	})

	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           router,
		ReadHeaderTimeout: readHeaderTimeout,
	}

	privateServer, err := newInternalWorkerServer(cfg, pool, logger)
	if err != nil {
		return err
	}

	errCh := make(chan error, 2)
	if privateServer != nil {
		go func() {
			logger.Info("starting private worker API server", "addr", privateServer.Addr)
			listenErr := privateServer.ListenAndServeTLS(cfg.InternalWorker.CertFile, cfg.InternalWorker.KeyFile)
			if listenErr != nil && !errors.Is(listenErr, http.ErrServerClosed) {
				errCh <- fmt.Errorf("serving private worker API: %w", listenErr)
			}
		}()
	}
	go func() {
		logger.Info("starting Beresin API server", "addr", cfg.Addr)
		if listenErr := srv.ListenAndServe(); listenErr != nil && !errors.Is(listenErr, http.ErrServerClosed) {
			errCh <- listenErr
		}
	}()

	var serveErr error
	select {
	case <-ctx.Done():
	case serveErr = <-errCh:
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	if privateServer != nil {
		serveErr = errors.Join(serveErr, privateServer.Shutdown(shutdownCtx))
	}
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return errors.Join(serveErr, fmt.Errorf("shutting down Beresin API server: %w", err))
	}
	emailDone := make(chan struct{})
	go func() {
		emailPending.Wait()
		close(emailDone)
	}()
	select {
	case <-emailDone:
		return serveErr
	case <-shutdownCtx.Done():
		return errors.Join(serveErr, shutdownCtx.Err())
	}
}

func runMigrate(cfg config.Config, action string, logger *slog.Logger) error {
	dbURL, err := cfg.RequireDatabaseURL()
	if err != nil {
		return err
	}
	if cfg.MigrationsDir == "" {
		return fmt.Errorf("migrations directory could not be located; set MIGRATIONS_DIR")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	switch action {
	case "up":
		if err := db.MigrateUp(ctx, dbURL, cfg.MigrationsDir); err != nil {
			return err
		}
		logger.Info("migrations applied", "dir", cfg.MigrationsDir)
		return nil
	case "down":
		if err := db.MigrateDown(ctx, dbURL, cfg.MigrationsDir); err != nil {
			return err
		}
		logger.Info("last migration rolled back", "dir", cfg.MigrationsDir)
		return nil
	case "status":
		statuses, err := db.MigrateStatus(ctx, dbURL, cfg.MigrationsDir)
		if err != nil {
			return err
		}
		for _, s := range statuses {
			logger.Info("migration status", "version", s.Source.Version, "state", s.State, "applied_at", s.AppliedAt)
		}
		return nil
	default:
		return fmt.Errorf("unknown migrate action %q (expected up, down, or status)", action)
	}
}

func runSeed(cfg config.Config, logger *slog.Logger, args []string) error {
	var opts seed.Options
	switch len(args) {
	case 0:
	case 1:
		ref, err := time.Parse(time.RFC3339, args[0])
		if err != nil {
			return fmt.Errorf("seed reference time must be RFC 3339: %w", err)
		}
		opts.ReferenceTime = ref
	default:
		return errors.New("expected seed [reference-time]")
	}

	dbURL, err := cfg.RequireDatabaseURL()
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	pool, err := db.NewPool(ctx, dbURL)
	if err != nil {
		return fmt.Errorf("connecting to PostgreSQL: %w", err)
	}
	defer pool.Close()

	if err := seed.SeedDemo(ctx, pool, opts); err != nil {
		return fmt.Errorf("seeding demo workspace: %w", err)
	}

	logger.Info("demo workspace seeded", "workspace_id", seed.DemoWorkspaceID.String(), "designer_email", seed.DemoDesignerEmail)
	return nil
}
