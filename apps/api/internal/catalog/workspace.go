package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
)

const workspaceSelectColumns = `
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
`

// Store implements Workspace settings, Service catalog, sample uploads, and public Service discovery.
type Store struct {
	pool    *pgxpool.Pool
	storage boundaries.ObjectStorage
}

// NewStore constructs a catalog Store backed by PostgreSQL and object storage.
func NewStore(pool *pgxpool.Pool, storage boundaries.ObjectStorage) *Store {
	return &Store{
		pool:    pool,
		storage: storage,
	}
}

// GetWorkspace returns the personal Workspace owned by workspaceID.
func (s *Store) GetWorkspace(ctx context.Context, workspaceID uuid.UUID) (Workspace, error) {
	return scanWorkspace(s.pool.QueryRow(ctx,
		`SELECT `+workspaceSelectColumns+` FROM workspaces WHERE id = $1`,
		workspaceID,
	))
}

// UpdateWorkspace applies validated partial updates to the authenticated Designer's Workspace.
func (s *Store) UpdateWorkspace(ctx context.Context, workspaceID uuid.UUID, patch WorkspacePatch) (Workspace, error) {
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
	if patch.CapacitySoftLimitSet && patch.CapacitySoftLimit != nil && (*patch.CapacitySoftLimit < 1 || *patch.CapacitySoftLimit > math.MaxInt32) {
		return Workspace{}, validationErr("invalid_capacity_soft_limit", "Capacity soft limit must be between 1 and 2147483647, or null.", FieldViolation{
			Pointer: "/capacitySoftLimit",
			Message: "must be between 1 and 2147483647, or null",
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

	current, err := scanWorkspace(tx.QueryRow(ctx,
		`SELECT `+workspaceSelectColumns+` FROM workspaces WHERE id = $1 FOR UPDATE`,
		workspaceID,
	))
	if err != nil {
		return Workspace{}, err
	}

	if patch.Currency != nil && *patch.Currency != current.Currency {
		var hasV2Services bool
		if err := tx.QueryRow(ctx, `
			SELECT EXISTS (
				SELECT 1
				FROM services
				WHERE workspace_id = $1
				  AND authoring_schema_version = 2
			)
		`, workspaceID).Scan(&hasV2Services); err != nil {
			return Workspace{}, fmt.Errorf("checking versioned services for currency change: %w", err)
		}
		if hasV2Services {
			return Workspace{}, &ConflictError{
				Code:    "workspace_currency_locked",
				Message: "Workspace currency cannot be changed while versioned Services exist.",
			}
		}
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
		time.Now().UTC(),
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
