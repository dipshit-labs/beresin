package cmd

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
)

// Sweep retired storage at startup and each minute, with scheduled resets
// enabled only when the deployment uses them.
func runDemoMaintenance(ctx context.Context, resetter *seed.Resetter, autoReset bool, logger *slog.Logger) {
	maintain := resetter.CleanRetiredStorage
	if autoReset {
		maintain = resetter.ResetIfDue
	}

	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for ctx.Err() == nil {
		attempt, cancel := context.WithTimeout(ctx, 45*time.Second)
		err := maintain(attempt)
		cancel()
		if err != nil && ctx.Err() == nil && !errors.Is(err, seed.ErrDemoNotFound) && !errors.Is(err, seed.ErrResetInFlight) {
			logger.ErrorContext(ctx, "maintaining demo Workspace", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
