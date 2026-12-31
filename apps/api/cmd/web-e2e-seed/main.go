// Command web-e2e-seed adds a verified v2 owner to a freshly migrated CI database.
// It only inserts data. A reused database must fail rather than reset an existing owner.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/brief"
	"github.com/dipshit-labs/beresin/apps/api/internal/serviceauthoring"
)

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := seed(ctx); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func seed(ctx context.Context) error {
	dsn := os.Getenv("E2E_DATABASE_URL")
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil || dsn == "" || dsn != os.Getenv("DATABASE_URL") ||
		cfg.ConnConfig.Host != "127.0.0.1" || len(cfg.ConnConfig.Fallbacks) != 0 ||
		cfg.ConnConfig.Database != "beresin_web_e2e" {
		return errors.New("expected the disposable loopback Web E2E database")
	}
	email, password := os.Getenv("E2E_ACCOUNT_EMAIL"), os.Getenv("E2E_ACCOUNT_PASSWORD")
	if email != "e2e-designer@beresin.test" || password == "" {
		return errors.New("missing fictional Designer credentials")
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		return errors.New("could not hash the fixture password")
	}

	contracts := os.DirFS("../../contracts")
	validator, err := brief.NewValidator(contracts)
	if err != nil {
		return err
	}
	data, err := os.ReadFile("../../contracts/service-authoring/v2/conformance-cases.json")
	if err != nil {
		return err
	}
	var fixtures struct {
		TermsDocuments map[string]json.RawMessage
		Services       map[string]struct{ Request map[string]json.RawMessage }
	}
	if err := json.Unmarshal(data, &fixtures); err != nil {
		return err
	}
	// Exercise inherited revisions and an explicit rights override without the
	// conformance runner's symbolic $terms references in the wire request.
	request := fixtures.Services["serviceA"].Request
	if request == nil {
		return errors.New("missing serviceA authoring fixture")
	}
	request["policyConfiguration"] = json.RawMessage(`{
		"includedRevisionCount":{"mode":"inherit"},
		"offeredUsageRights":{"mode":"override","value":"Personal use only."},
		"termsDocument":{"mode":"inherit"},
		"privatePolicyGuidance":{"mode":"inherit"}
	}`)
	body, err := json.Marshal(request)
	if err != nil {
		return err
	}

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return errors.New("could not open the Web E2E database")
	}
	defer pool.Close()
	designer, account, workspace := uuid.New(), uuid.New(), uuid.New()
	batch := &pgx.Batch{}
	batch.Queue(`INSERT INTO designers (id, email, password_hash) VALUES ($1, $2, 'disabled')`, designer, email)
	batch.Queue(`INSERT INTO workspaces (id, designer_id, designer_slug, working_hours)
		VALUES ($1, $2, 'raka-studio', '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]')`, workspace, designer)
	batch.Queue(`INSERT INTO accounts (id, email, email_verified) VALUES ($1, $2, TRUE)`, account, email)
	batch.Queue(`INSERT INTO account_password_methods (account_id, password_hash) VALUES ($1, $2)`, account, hash)
	batch.Queue(`INSERT INTO account_workspaces (id, account_id) VALUES ($1, $2)`, workspace, account)
	batch.Queue(`INSERT INTO workspace_default_policies (workspace_id, policy_id, public_designer_name,
		included_revision_count, offered_usage_rights, terms_document, private_policy_guidance)
		VALUES ($1, $2, 'Raka Studio', 2, 'Portfolio display.', $3, 'Confirm rush requests.')`,
		workspace, uuid.New(), fixtures.TermsDocuments["workspaceTermsV1"])
	if err := pool.SendBatch(ctx, batch).Close(); err != nil {
		return errors.New("could not insert the fictional owner into a fresh database")
	}
	_, err = serviceauthoring.NewStore(pool, validator).CreateWorkspaceService(ctx, workspace, body)
	return err
}
