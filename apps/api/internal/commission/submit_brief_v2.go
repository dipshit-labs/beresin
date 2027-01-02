package commission

import (
	"context"
	"errors"
	"io/fs"
	"time"

	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type VerifiedIntake struct {
	store     *Store
	validator *brief.Validator
	producer  *V2AnalysisProducer
}

func NewVerifiedIntake(store *Store, validator *brief.Validator, schemas fs.FS, deployment string) (*VerifiedIntake, error) {
	producer, err := NewV2AnalysisProducer(store.pool, schemas, deployment)
	if err != nil {
		return nil, err
	}
	return &VerifiedIntake{store, validator, producer}, nil
}

type VerifiedSubmission struct {
	brief.Draft
	AccountID, Key    uuid.UUID
	Digest            [32]byte
	Description       string
	PreferredDeadline *time.Time
	Budget            *pricing.Money
}

type intakeTarget struct {
	workspace, service     uuid.UUID
	revision               int64
	title, currency, email string
	form                   []byte
	basis                  pricing.ServiceBasis
}

func resolveIntake(ctx context.Context, tx pgx.Tx, slugs ServiceSlugs, account uuid.UUID) (intakeTarget, error) {
	var target intakeTarget
	var verified, self bool
	err := tx.QueryRow(ctx, `
 SELECT w.id,s.id,a.email_verified,coalesce(a.email,''),EXISTS(
 SELECT 1 FROM account_workspaces aw WHERE aw.id=w.id AND aw.account_id=a.id)
 FROM workspace_slug_aliases alias
 JOIN workspaces w ON w.id=alias.workspace_id
 JOIN services s ON s.workspace_id=w.id
 JOIN accounts a ON a.id=$3
 WHERE alias.slug=$1 AND s.slug=$2 AND s.authoring_schema_version=2
 FOR SHARE OF a`, slugs.Designer, slugs.Service, account).Scan(&target.workspace, &target.service, &verified, &target.email, &self)
	if errors.Is(err, pgx.ErrNoRows) {
		return target, ErrNotFound
	}
	if err != nil {
		return target, err
	}
	if !verified {
		return target, brief.NewProblemError(403, "email_verification_required")
	}
	if self {
		return target, brief.NewProblemError(403, "self_commission_not_allowed")
	}
	return target, nil
}

// Serialize only retries in this Account and Service. The next statement gets
// a fresh READ COMMITTED snapshot, including the competing transaction's receipt.
func (t intakeTarget) replay(ctx context.Context, tx pgx.Tx, in VerifiedSubmission) (uuid.UUID, error) {
	scope := in.AccountID.String() + t.service.String() + in.Key.String()
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", scope); err != nil {
		return uuid.Nil, err
	}
	var id uuid.UUID
	var matches bool
	err := tx.QueryRow(ctx, `SELECT commission_id,body_digest=$4 FROM brief_receipts
 WHERE account_id=$1 AND service_id=$2 AND idempotency_key=$3`, in.AccountID, t.service, in.Key, in.Digest[:]).Scan(&id, &matches)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, nil
	}
	if err != nil {
		return uuid.Nil, err
	}
	if !matches {
		return uuid.Nil, brief.NewProblemError(409, "idempotency_key_conflict")
	}
	return id, nil
}

func (t *intakeTarget) lockCurrent(ctx context.Context, tx pgx.Tx, in VerifiedSubmission) error {
	var open bool
	err := tx.QueryRow(ctx, `SELECT w.intake_open AND s.intake_open,s.revision,s.title,w.currency
 FROM workspaces w JOIN services s ON s.workspace_id=w.id
 WHERE w.id=$1 AND s.id=$2 AND s.published AND s.archived_at IS NULL
 FOR SHARE OF w,s`, t.workspace, t.service).Scan(&open, &t.revision, &t.title, &t.currency)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if !open {
		return ErrIntakeClosed
	}
	if t.revision != in.ServiceRevision {
		return brief.NewProblemError(409, brief.CodeServiceChanged)
	}
	if in.Budget != nil && in.Budget.Currency != t.currency {
		return brief.NewProblemError(422, "currency_mismatch", brief.ProblemViolation{Pointer: "/budget/currency", Message: "Use the Workspace currency."})
	}
	return tx.QueryRow(ctx, `SELECT request_form,pricing_basis FROM service_authoring_revisions
 WHERE service_id=$1 AND service_revision=$2`, t.service, t.revision).Scan(&t.form, &t.basis)
}

func (v *VerifiedIntake) Submit(ctx context.Context, slugs ServiceSlugs, in VerifiedSubmission) (uuid.UUID, error) {
	tx, err := v.store.pool.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer func(tx pgx.Tx) { _ = tx.Rollback(context.WithoutCancel(ctx)) }(tx)
	target, err := resolveIntake(ctx, tx, slugs, in.AccountID)
	if err != nil {
		return uuid.Nil, err
	}
	if id, err := target.replay(ctx, tx, in); err != nil || id != uuid.Nil {
		return id, err
	}

	run := InitialV2AnalysisInput{Deployment: v.producer.deployment, WorkspaceID: target.workspace, ServiceID: target.service,
		CommissionID: uuid.New(), BriefID: uuid.New(), BriefVersion: 1, ServiceRevision: in.ServiceRevision, AutonomousRoundAvailable: true}
	if err = target.lockCurrent(ctx, tx, in); err != nil {
		return uuid.Nil, err
	}
	if err = tx.Rollback(ctx); err != nil {
		return uuid.Nil, err
	}
	revision, err := v.validator.Revision(target.form, target.basis)
	if err != nil {
		return uuid.Nil, err
	}
	var prepared *PreparedBriefClaims
	// An ambiguous COMMIT may have made private copies authoritative.
	cleanup := true
	defer func() {
		if cleanup && prepared != nil {
			cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			defer cancel()
			prepared.Cleanup(cleanupCtx)
		}
	}()
	estimate, err := revision.ValidateSubmission(brief.Input{Draft: in.Draft, WorkspaceID: target.workspace, WorkspaceOpen: true, ServiceOpen: true}, func() error {
		fields, err := ExtractBriefFileFields(target.form)
		if err != nil {
			return err
		}
		claims := make([]BriefAttachmentClaimInput, len(in.Attachments))
		for i, c := range in.Attachments {
			claims[i] = BriefAttachmentClaimInput{FileID: c.FileID, ClaimToken: c.ClaimToken}
			if c.FieldID != uuid.Nil {
				claims[i].FieldID = &c.FieldID
			}
		}
		prepared, err = v.store.PrepareBriefClaims(ctx, BriefClaimScope{WorkspaceID: target.workspace, ServiceID: target.service, CommissionID: run.CommissionID, FileFields: fields}, claims)
		if err != nil {
			return err
		}
		return brief.ValidateFileReferences(in.Draft)
	})
	// A concurrent submission can spend a claim during preparation. Recheck
	// the receipt before returning even a failed preparation.
	admissionErr := err
	tx, err = v.store.pool.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer func(tx pgx.Tx) { _ = tx.Rollback(context.WithoutCancel(ctx)) }(tx)
	current, err := resolveIntake(ctx, tx, slugs, in.AccountID)
	if err != nil {
		return uuid.Nil, err
	}
	if current.service != target.service || current.workspace != target.workspace {
		return uuid.Nil, ErrNotFound
	}
	if id, err := current.replay(ctx, tx, in); err != nil || id != uuid.Nil {
		return id, err
	}
	if admissionErr != nil {
		return uuid.Nil, admissionErr
	}
	target = current
	// Acquire the reset guard before locking Workspace, Service or uploads.
	err = tx.QueryRow(ctx, `SELECT fixture_generation FROM analysis_queue_generations WHERE deployment=$1 FOR KEY SHARE`, run.Deployment).Scan(&run.FixtureGeneration)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, brief.NewProblemError(503, "service_unavailable")
	}
	if err != nil {
		return uuid.Nil, err
	}
	if err = target.lockCurrent(ctx, tx, in); err != nil {
		return uuid.Nil, err
	}
	if err = target.save(ctx, tx, in, run, estimate); err != nil {
		return uuid.Nil, err
	}
	files, err := v.store.ConsumeBriefClaims(ctx, tx, prepared)
	if err != nil {
		return uuid.Nil, err
	}
	for _, file := range files {
		if _, err = tx.Exec(ctx, "INSERT INTO brief_attachments(brief_id,file_id,position) VALUES ($1,$2,$3)", run.BriefID, file.FileID, file.Position); err != nil {
			return uuid.Nil, err
		}
	}
	if _, err = v.producer.CommitInitialRunTx(ctx, tx, run); err != nil {
		return uuid.Nil, err
	}
	cleanup = false
	if err = tx.Commit(ctx); err != nil {
		cleanup = errors.Is(err, pgx.ErrTxCommitRollback)
		return uuid.Nil, err
	}
	return run.CommissionID, nil
}

func (t intakeTarget) save(ctx context.Context, tx pgx.Tx, in VerifiedSubmission, run InitialV2AnalysisInput, estimate pricing.PublicEstimateResult) error {
	var amount, currency any
	if in.Budget != nil {
		amount, currency = in.Budget.Amount, in.Budget.Currency
	}
	batch := new(pgx.Batch)
	batch.Queue(`INSERT INTO commissions(id,workspace_id,service_id,service_title_snapshot,client_account_id)
 VALUES($1,$2,$3,$4,$5)`, run.CommissionID, t.workspace, t.service, t.title, in.AccountID)
	batch.Queue(`INSERT INTO briefs(id,commission_id,client_name,client_email,description,preferred_deadline,budget_amount,budget_currency,answers)
 VALUES($1,$2,'Client',$3,$4,$5,$6,$7,$8)`, run.BriefID, run.CommissionID, t.email, in.Description, in.PreferredDeadline, amount, currency, in.Answers)
	batch.Queue("INSERT INTO requests(commission_id,submitted_at) VALUES($1,now())", run.CommissionID)
	batch.Queue(`INSERT INTO commission_service_bases(commission_id,workspace_id,service_id,submitted_service_revision,active_service_revision)
 VALUES($1,$2,$3,$4,$4)`, run.CommissionID, t.workspace, t.service, t.revision)
	batch.Queue(`INSERT INTO brief_receipts(commission_id,account_id,service_id,idempotency_key,body_digest,selections,estimate)
 VALUES($1,$2,$3,$4,$5,$6,$7)`, run.CommissionID, in.AccountID, t.service, in.Key, in.Digest[:], in.Selections, estimate)
	return tx.SendBatch(ctx, batch).Close()
}
