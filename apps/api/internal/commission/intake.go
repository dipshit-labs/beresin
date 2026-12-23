package commission

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/boundaries"
	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
)

const originalBriefVersion = 1

var (
	ErrNotFound           = errors.New("resource not found")
	ErrIntakeClosed       = errors.New("intake is closed")
	ErrEmailUnavailable   = errors.New("guest verification email unavailable")
	ErrEmailBusy          = errors.New("guest verification delivery is busy")
	ErrStorageUnavailable = errors.New("private storage unavailable")
)

// InvalidField identifies a Brief submission or upload field that failed validation.
type InvalidField struct {
	Pointer string
	Message string
}

func (e *InvalidField) Error() string { return e.Message }

// Store manages intake and the resulting Commission.
type Store struct {
	pool    *pgxpool.Pool
	storage boundaries.ObjectStorage
}

func NewStore(pool *pgxpool.Pool, storage boundaries.ObjectStorage) *Store {
	return &Store{pool: pool, storage: storage}
}

type ServiceSlugs struct {
	Designer string
	Service  string
}

type service struct {
	workspaceID uuid.UUID
	id          uuid.UUID
	title       string
	currency    string
	demo        bool
}

type queryRower interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func openService(ctx context.Context, q queryRower, slugs ServiceSlugs, lock bool) (service, error) {
	query := `
		SELECT w.id, s.id, s.title, w.currency, w.is_demo, w.intake_open AND s.intake_open
		FROM workspaces w
		JOIN services s ON s.workspace_id = w.id
		WHERE w.designer_slug = $1 AND s.slug = $2 AND s.archived_at IS NULL
	`
	if lock {
		query += " FOR SHARE OF w, s"
	}
	var row service
	var open bool
	err := q.QueryRow(ctx, query, slugs.Designer, slugs.Service).
		Scan(&row.workspaceID, &row.id, &row.title, &row.currency, &row.demo, &open)
	if errors.Is(err, pgx.ErrNoRows) {
		return service{}, ErrNotFound
	}
	if err != nil {
		return service{}, fmt.Errorf("reading intake settings: %w", err)
	}
	if !open {
		return service{}, ErrIntakeClosed
	}
	return row, nil
}

type AnswerInput struct {
	QuestionKey string `json:"questionKey"`
	Value       string `json:"value"`
}

type Answer struct {
	QuestionKey string `json:"questionKey"`
	Prompt      string `json:"prompt"`
	Type        string `json:"type"`
	Value       string `json:"value"`
}

type BriefSubmission struct {
	ClientName        string
	ClientEmail       string
	Description       string
	PreferredDeadline *time.Time
	Budget            *catalog.PricedAmount
	Attachments       []AttachmentClaim
	Answers           []AnswerInput
}

type Submission struct {
	CommissionID uuid.UUID
	Verification auth.GuestVerification
}

// SubmitBrief records the Request, Brief, attachment claims, and analysis command together.
// Only a new live submission reserves email delivery capacity before committing.
func (s *Store) SubmitBrief(ctx context.Context, slugs ServiceSlugs, in BriefSubmission, keyID uuid.UUID, reserveEmail func() error) (Submission, error) {
	key, err := newSubmissionKey(keyID, slugs, in)
	if err != nil {
		return Submission{}, err
	}
	if existing, err := key.receipt(ctx, s.pool); existing != uuid.Nil || err != nil {
		return Submission{CommissionID: existing}, err
	}
	id := uuid.New()

	// Stage validated, immutable copies before the transaction. Recheck every claim
	// and Intake after opening the transaction, before linking any copied object.
	storageCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	prepared, prepareErr := s.prepareAttachments(storageCtx, slugs, id, in.Attachments)
	cancel()
	if prepareErr != nil && keyID == uuid.Nil {
		return Submission{}, prepareErr
	}
	cleanupPromoted := true
	defer func() {
		if cleanupPromoted {
			s.cleanupFiles(ctx, prepared)
		}
	}()

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Submission{}, fmt.Errorf("starting Brief transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if existing, err := key.reserve(ctx, tx, id); existing != uuid.Nil || err != nil {
		return Submission{CommissionID: existing}, err
	}
	// If promotion failed, the reservation still lets a concurrent submission
	// that has already claimed these attachments finish and provide its receipt.
	if prepareErr != nil {
		return Submission{}, prepareErr
	}

	current, err := openService(ctx, tx, slugs, true)
	if err != nil {
		return Submission{}, err
	}
	if !current.demo {
		if err := reserveEmail(); err != nil {
			return Submission{}, err
		}
	}
	var amount *int64
	var currency *string
	if in.Budget != nil {
		if in.Budget.Currency != current.currency {
			return Submission{}, &InvalidField{"/budget/currency", "must match the current Workspace currency"}
		}
		amount, currency = &in.Budget.Amount, &in.Budget.Currency
	}

	answers, err := snapshotAnswers(ctx, tx, current.id, in.Answers)
	if err != nil {
		return Submission{}, err
	}
	briefID := uuid.New()
	if _, err := tx.Exec(ctx, `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot)
		VALUES ($1, $2, $3, $4)
	`, id, current.workspaceID, current.id, current.title); err != nil {
		return Submission{}, fmt.Errorf("creating Commission: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO briefs (id, commission_id, version, client_name, client_email, description,
		                    preferred_deadline, budget_amount, budget_currency, answers)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
	`, briefID, id, originalBriefVersion, in.ClientName, in.ClientEmail, in.Description,
		in.PreferredDeadline, amount, currency, answers); err != nil {
		return Submission{}, fmt.Errorf("creating original Brief: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO requests (commission_id, submitted_at)
		SELECT $1, submitted_at FROM briefs WHERE id = $2
	`, id, briefID); err != nil {
		return Submission{}, fmt.Errorf("creating Request: %w", err)
	}
	if err := claimAttachments(ctx, tx, current, briefID, prepared); err != nil {
		return Submission{}, err
	}
	verification, err := auth.IssueGuestVerification(ctx, tx, id, in.ClientEmail, current.demo)
	if err != nil {
		return Submission{}, err
	}
	if err := enqueueAnalysis(ctx, tx, id, current.workspaceID); err != nil {
		return Submission{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		cleanupPromoted = errors.Is(err, pgx.ErrTxCommitRollback)
		// Check for the saved Request on a fresh connection after a lost COMMIT
		// acknowledgement. Keep private copies if the outcome remains uncertain.
		if cleanupPromoted || !s.requestCommitted(ctx, id) {
			return Submission{}, fmt.Errorf("committing Brief submission: %w", err)
		}
	}
	cleanupPromoted = false

	// Staging is expired by the bucket lifecycle. A still-valid PUT only targets
	// staging, while the saved Brief points to the immutable promoted object.
	return Submission{CommissionID: id, Verification: verification}, nil
}

func (s *Store) requestCommitted(ctx context.Context, id uuid.UUID) bool {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	var committed bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM public.requests WHERE commission_id = $1)`, id).Scan(&committed)
	return err == nil && committed
}

func snapshotAnswers(ctx context.Context, tx pgx.Tx, serviceID uuid.UUID, inputs []AnswerInput) ([]Answer, error) {
	values := make(map[string]string, len(inputs))
	for _, input := range inputs {
		if _, exists := values[input.QuestionKey]; exists || strings.TrimSpace(input.Value) == "" {
			return nil, &InvalidField{"/answers", "each answer needs a unique question key and a non-empty value"}
		}
		values[input.QuestionKey] = input.Value
	}

	rows, err := tx.Query(ctx, `
		SELECT key, prompt, question_type, required, options
		FROM service_brief_questions WHERE service_id = $1 ORDER BY position
	`, serviceID)
	if err != nil {
		return nil, fmt.Errorf("reading Service Brief questions: %w", err)
	}
	defer rows.Close()

	answers := make([]Answer, 0, len(inputs))
	for rows.Next() {
		var answer Answer
		var required bool
		var options []string
		if err := rows.Scan(&answer.QuestionKey, &answer.Prompt, &answer.Type, &required, &options); err != nil {
			return nil, fmt.Errorf("reading Brief question: %w", err)
		}
		value, present := values[answer.QuestionKey]
		if !present {
			if required {
				return nil, &InvalidField{"/answers", "all required Service questions must be answered"}
			}
			continue
		}
		if answer.Type == "single_choice" && !slices.Contains(options, value) {
			return nil, &InvalidField{"/answers", "select an option offered by the Service"}
		}
		delete(values, answer.QuestionKey)
		answer.Value = value
		answers = append(answers, answer)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("reading Brief questions: %w", err)
	}
	if len(values) > 0 {
		return nil, &InvalidField{"/answers", "answer keys must match the current Service questions"}
	}
	return answers, nil
}

func enqueueAnalysis(ctx context.Context, tx pgx.Tx, commissionID, workspaceID uuid.UUID) error {
	runID, commandID := uuid.New(), uuid.New()
	if _, err := tx.Exec(ctx, `
		INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version)
		VALUES ($1, $2, $3, $4)
	`, runID, commissionID, workspaceID, originalBriefVersion); err != nil {
		return fmt.Errorf("queuing analysis run: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO public.agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id, payload)
		VALUES ($1, 'AnalyzeCommission', 1, $2, $3, $4, jsonb_build_object(
			'type', 'AnalyzeCommission', 'schemaVersion', 1, 'commandId', $1::uuid,
			'runId', $2::uuid, 'commissionId', $3::uuid, 'workspaceId', $4::uuid, 'briefVersion', $5::integer))
	`, commandID, runID, commissionID, workspaceID, originalBriefVersion); err != nil {
		return fmt.Errorf("queuing AnalyzeCommission: %w", err)
	}
	return nil
}
