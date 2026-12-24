package cmd

import (
	"context"
	"log/slog"
	"time"

	"github.com/dipshit-labs/beresin/apps/api/internal/seed"
)

// Recheck the persisted 24-hour deadline at startup and each minute, so
// restarts, failed attempts, and multiple replicas do not skip a scheduled reset.
func runDemoResets(ctx context.Context, resetter *seed.Resetter, logger *slog.Logger) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for ctx.Err() == nil {
		attempt, cancel := context.WithTimeout(ctx, 45*time.Second)
		err := resetter.ResetIfDue(attempt)
		cancel()
		if err != nil && ctx.Err() == nil {
			logger.ErrorContext(ctx, "resetting demo Workspace", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
