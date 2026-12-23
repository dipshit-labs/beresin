package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

// Service implements Workspace settings, Service catalog, sample uploads, and public Service discovery.
type Service struct {
	pool    *pgxpool.Pool
	storage boundaries.ObjectStorage
	now     func() time.Time
}

// NewService constructs a catalog Service backed by PostgreSQL and object storage.
func NewService(pool *pgxpool.Pool, storage boundaries.ObjectStorage) *Service {
	return &Service{
		pool:    pool,
		storage: storage,
		now:     func() time.Time { return time.Now().UTC() },
	}
}

// GetWorkspace returns the personal Workspace owned by workspaceID.
func (s *Service) GetWorkspace(ctx context.Context, workspaceID uuid.UUID) (Workspace, error) {
	return scanWorkspace(s.pool.QueryRow(ctx, `
		SELECT
			id,
			designer_slug,
			currency,
			intake_open,
			time_zone,
			working_hours,
			calendar_exceptions,
			capacity_soft_limit,
			default_policy_included_revisions,
			default_policy_extra_revision_price,
			default_policy_terms
		FROM workspaces
		WHERE id = $1
	`, workspaceID))
}

// UpdateWorkspace applies validated partial updates to the authenticated Designer's Workspace.
func (s *Service) UpdateWorkspace(ctx context.Context, workspaceID uuid.UUID, patch WorkspacePatch) (Workspace, error) {
	if patch.Currency != nil {
		if err := ValidateCurrency(*patch.Currency); err != nil {
			return Workspace{}, err
		}
	}
	if patch.TimeZone != nil {
		if err := ValidateTimeZone(*patch.TimeZone); err != nil {
			return Workspace{}, err
		}
	}
	if patch.WorkingHours != nil {
		if err := ValidateWorkingHours(*patch.WorkingHours); err != nil {
			return Workspace{}, err
		}
	}
	if patch.CalendarExceptions != nil {
		if err := ValidateCalendarExceptions(*patch.CalendarExceptions); err != nil {
			return Workspace{}, err
		}
	}
	if patch.CapacitySoftLimitSet && patch.CapacitySoftLimit != nil && *patch.CapacitySoftLimit < 1 {
		return Workspace{}, validationErr("invalid_capacity_soft_limit", "Capacity soft limit must be at least 1 or null.", FieldViolation{
			Pointer: "/capacitySoftLimit",
			Message: "must be >= 1 or null",
		})
	}
	if patch.DefaultServicePolicy != nil {
		if err := ValidateServicePolicy(*patch.DefaultServicePolicy, "/defaultServicePolicy"); err != nil {
			return Workspace{}, err
		}
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return Workspace{}, fmt.Errorf("beginning workspace update transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	current, err := scanWorkspace(tx.QueryRow(ctx, `
		SELECT
			id,
			designer_slug,
			currency,
			intake_open,
			time_zone,
			working_hours,
			calendar_exceptions,
			capacity_soft_limit,
			default_policy_included_revisions,
			default_policy_extra_revision_price,
			default_policy_terms
		FROM workspaces
		WHERE id = $1
		FOR UPDATE
	`, workspaceID))
	if err != nil {
		return Workspace{}, err
	}

	if patch.Currency != nil {
		current.Currency = *patch.Currency
	}
	if patch.IntakeOpen != nil {
		current.IntakeOpen = *patch.IntakeOpen
	}
	if patch.TimeZone != nil {
		current.TimeZone = *patch.TimeZone
	}
	if patch.WorkingHours != nil {
		current.WorkingHours = *patch.WorkingHours
	}
	if patch.CalendarExceptions != nil {
		current.CalendarExceptions = *patch.CalendarExceptions
	}
	if patch.CapacitySoftLimitSet {
		current.CapacitySoftLimit = patch.CapacitySoftLimit
	}
	if patch.DefaultServicePolicy != nil {
		current.DefaultServicePolicy = *patch.DefaultServicePolicy
	}

	if current.CalendarExceptions == nil {
		current.CalendarExceptions = []CalendarException{}
	}

	workingHoursJSON, err := json.Marshal(current.WorkingHours)
	if err != nil {
		return Workspace{}, fmt.Errorf("marshaling working hours: %w", err)
	}
	calendarExceptionsJSON, err := json.Marshal(current.CalendarExceptions)
	if err != nil {
		return Workspace{}, fmt.Errorf("marshaling calendar exceptions: %w", err)
	}

	_, err = tx.Exec(ctx, `
		UPDATE workspaces
		SET currency = $2,
		    intake_open = $3,
		    time_zone = $4,
		    working_hours = $5::jsonb,
		    calendar_exceptions = $6::jsonb,
		    capacity_soft_limit = $7,
		    default_policy_included_revisions = $8,
		    default_policy_extra_revision_price = $9,
		    default_policy_terms = $10,
		    updated_at = $11
		WHERE id = $1
	`,
		workspaceID,
		current.Currency,
		current.IntakeOpen,
		current.TimeZone,
		workingHoursJSON,
		calendarExceptionsJSON,
		current.CapacitySoftLimit,
		current.DefaultServicePolicy.IncludedRevisions,
		current.DefaultServicePolicy.ExtraRevisionPrice,
		current.DefaultServicePolicy.Terms,
		s.now(),
	)
	if err != nil {
		return Workspace{}, fmt.Errorf("updating workspace: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return Workspace{}, fmt.Errorf("committing workspace update: %w", err)
	}

	return current, nil
}

func scanWorkspace(row pgx.Row) (Workspace, error) {
	var ws Workspace
	var workingHoursRaw, exceptionsRaw []byte
	err := row.Scan(
		&ws.ID,
		&ws.DesignerSlug,
		&ws.Currency,
		&ws.IntakeOpen,
		&ws.TimeZone,
		&workingHoursRaw,
		&exceptionsRaw,
		&ws.CapacitySoftLimit,
		&ws.DefaultServicePolicy.IncludedRevisions,
		&ws.DefaultServicePolicy.ExtraRevisionPrice,
		&ws.DefaultServicePolicy.Terms,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Workspace{}, ErrNotFound
		}
		return Workspace{}, fmt.Errorf("scanning workspace: %w", err)
	}

	if err := json.Unmarshal(workingHoursRaw, &ws.WorkingHours); err != nil {
		return Workspace{}, fmt.Errorf("decoding working hours: %w", err)
	}
	if err := json.Unmarshal(exceptionsRaw, &ws.CalendarExceptions); err != nil {
		return Workspace{}, fmt.Errorf("decoding calendar exceptions: %w", err)
	}
	if ws.WorkingHours == nil {
		ws.WorkingHours = []WorkingPeriod{}
	}
	if ws.CalendarExceptions == nil {
		ws.CalendarExceptions = []CalendarException{}
	}
	return ws, nil
}
