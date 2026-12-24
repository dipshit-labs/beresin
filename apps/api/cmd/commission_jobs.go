package cmd

import (
	"context"
	"log/slog"
	"time"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

func consumeAgentEvents(ctx context.Context, consumer *commission.EventConsumer, logger *slog.Logger) {
	for ctx.Err() == nil {
		jobCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		claimed, err := consumer.ConsumeNext(jobCtx)
		cancel()
		if err == nil && claimed {
			continue
		}
		delay := 250 * time.Millisecond
		if err != nil && ctx.Err() == nil {
			logger.WarnContext(ctx, "Agent event consumer iteration failed", "error", err)
			delay = time.Second
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
		case <-timer.C:
		}
		timer.Stop()
	}
}

func sweepExpiredProposals(ctx context.Context, store *commission.Store, logger *slog.Logger) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for ctx.Err() == nil {
		jobCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		err := store.SweepExpiredProposals(jobCtx)
		cancel()
		if err != nil && ctx.Err() == nil {
			logger.WarnContext(ctx, "Proposal expiry sweep failed", "error", err)
		}
		select {
		case <-ctx.Done():
		case <-ticker.C:
		}
	}
}
