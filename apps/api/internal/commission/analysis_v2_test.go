package commission_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/testutil"
)

const (
	v2ProducerDeployment = "competition-wib-01"
	v2ProducerGeneration = int64(3)
	v2BriefPassage       = "Ilustrasi motif kakao ini akan dicetak pada kemasan cokelat batangan edisi pameran di Makassar."
)

type seededV2BusinessGraph struct {
	workspaceID  uuid.UUID
	serviceID    uuid.UUID
	formFieldID  uuid.UUID
	addOnID      uuid.UUID
	commissionID uuid.UUID
	briefID      uuid.UUID
	fileID       uuid.UUID
	briefVersion int64
}

type v2ProducerHarness struct {
	iso        *testutil.IsolatedDB
	apiPool    *pgxpool.Pool
	agentPool  *pgxpool.Pool
	producer   *commission.V2AnalysisProducer
	v2Schemas  string
	v1Schemas  string
	contracts  string
	deployment string
	generation int64
}

type legacyV1CommissionFixture struct {
	workspaceID    uuid.UUID
	serviceID      uuid.UUID
	commissionID   uuid.UUID
	briefID        uuid.UUID
	runID          uuid.UUID
	analyzeCmdID   uuid.UUID
	resumeCmdID    uuid.UUID
	v1EventSchemas string
}

func contractsDir(t *testing.T, migrationsDir string) string {
	t.Helper()
	return filepath.Join(migrationsDir, "..", "..", "contracts")
}

func newV2ProducerHarness(t *testing.T) v2ProducerHarness {
	t.Helper()
	ctx := t.Context()
	iso := testutil.NewMigratedDB(t)
	apiPool := openScopedAPIPool(t, iso)
	agentPool := testutil.OpenAgentPool(t, iso.DatabaseURL)
	contracts := contractsDir(t, iso.MigrationsDir)
	v2Schemas := filepath.Join(contracts, "messaging", "v2", "schemas")
	v1Schemas := filepath.Join(contracts, "messaging", "v1", "schemas")

	_, err := iso.Pool.Exec(ctx, `
		INSERT INTO analysis_queue_generations (deployment, fixture_generation)
		VALUES ($1, $2)
	`, v2ProducerDeployment, v2ProducerGeneration)
	require.NoError(t, err)

	producer, err := commission.NewV2AnalysisProducer(apiPool, os.DirFS(v2Schemas), v2ProducerDeployment)
	require.NoError(t, err)

	return v2ProducerHarness{
		iso:        iso,
		apiPool:    apiPool,
		agentPool:  agentPool,
		producer:   producer,
		v2Schemas:  v2Schemas,
		v1Schemas:  v1Schemas,
		contracts:  contracts,
		deployment: v2ProducerDeployment,
		generation: v2ProducerGeneration,
	}
}

func openScopedAPIPool(t *testing.T, iso *testutil.IsolatedDB) *pgxpool.Pool {
	t.Helper()
	ctx := t.Context()
	// Mirror infra/postgres/reconcile-roles.sql grants for beresin_api so producer
	// tests prove least-privilege compatibility with the runtime API role.
	_, err := iso.Pool.Exec(ctx, `
		DO $$
		BEGIN
			IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'beresin_api') THEN
				CREATE ROLE beresin_api;
			END IF;
		EXCEPTION WHEN duplicate_object OR unique_violation THEN
			NULL;
		END;
		$$;
		GRANT USAGE ON SCHEMA public, agent_workflow TO beresin_api;
		GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO beresin_api;
		REVOKE ALL ON public.goose_db_version FROM beresin_api;
		GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO beresin_api;
		REVOKE INSERT, UPDATE, DELETE ON public.analysis_queue_generations FROM beresin_api;
		GRANT UPDATE (fixture_generation) ON public.analysis_queue_generations TO beresin_api;
		GRANT EXECUTE ON FUNCTION public.lock_analysis_queue_generation(TEXT, BIGINT) TO beresin_api;
		REVOKE INSERT, UPDATE, DELETE ON public.brief_evidence_revisions FROM beresin_api;
		GRANT SELECT, DELETE ON agent_workflow.processed_commands TO beresin_api;
		GRANT SELECT, INSERT, DELETE ON agent_workflow.workflow_checkpoints TO beresin_api;
	`)
	require.NoError(t, err)

	cfg, err := pgxpool.ParseConfig(iso.DatabaseURL)
	require.NoError(t, err)
	cfg.ConnConfig.RuntimeParams["role"] = "beresin_api"
	apiPool, err := pgxpool.NewWithConfig(ctx, cfg)
	require.NoError(t, err)
	t.Cleanup(apiPool.Close)

	var currentUser string
	require.NoError(t, apiPool.QueryRow(ctx, `SELECT current_user`).Scan(&currentUser))
	require.Equal(t, "beresin_api", currentUser)
	return apiPool
}

func seedV2BusinessGraph(t *testing.T, ctx context.Context, pool *pgxpool.Pool, slug string, briefVersion int64) seededV2BusinessGraph {
	t.Helper()
	g := seededV2BusinessGraph{
		workspaceID:  uuid.New(),
		serviceID:    uuid.New(),
		formFieldID:  uuid.New(),
		addOnID:      uuid.New(),
		commissionID: uuid.New(),
		briefID:      uuid.New(),
		fileID:       uuid.New(),
		briefVersion: briefVersion,
	}
	designerID := uuid.New()

	_, err := pool.Exec(ctx, `
		INSERT INTO designers (id, email, password_hash)
		VALUES ($1, $2, 'fixture')
	`, designerID, slug+"@example.test")
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO workspaces (id, designer_id, designer_slug, working_hours)
		VALUES ($1, $2, $3, '[{"dayOfWeek":"monday","startTime":"09:00","endTime":"17:00"}]')
	`, g.workspaceID, designerID, slug)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO services (
			id, workspace_id, slug, title, description, base_price, estimated_turnaround_days,
			commercial_usage_fee_type, commercial_usage_fee_amount, policy_source
		)
		VALUES ($1, $2, 'packaging-illustration', 'Packaging Illustration', 'Fixture service', 350000, 5, 'fixed', 0, 'workspaceDefault')
	`, g.serviceID, g.workspaceID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO service_brief_questions (id, service_id, key, prompt, question_type, required, position)
		VALUES ($1, $2, 'print-format', 'Print format and substrate', 'short_text', FALSE, 0)
	`, g.formFieldID, g.serviceID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO service_add_ons (id, service_id, key, label, price, position)
		VALUES ($1, $2, 'source-file', 'Editable vector source file', 150000, 0)
	`, g.addOnID, g.serviceID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO commissions (id, workspace_id, service_id, service_title_snapshot)
		VALUES ($1, $2, $3, 'Packaging Illustration')
	`, g.commissionID, g.workspaceID, g.serviceID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO briefs (
			id, commission_id, version, client_name, client_email, description,
			preferred_deadline, budget_amount, budget_currency
		)
		VALUES ($1, $2, $3, 'Rani Pratama', 'rani@example.test', $4, DATE '2027-02-10', 350000, 'IDR')
	`, g.briefID, g.commissionID, briefVersion, v2BriefPassage)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO file_uploads (
			id, workspace_id, scope, file_name, content_type, size_bytes, storage_key, status, claimed_at
		)
		VALUES ($1, $2, 'brief_attachment', 'cocoa-ref.png', 'image/png', 1024, $3, 'Claimed', now())
	`, g.fileID, g.workspaceID, "private/commissions/"+g.commissionID.String()+"/"+g.fileID.String()+".png")
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		INSERT INTO brief_attachments (brief_id, file_id, position)
		VALUES ($1, $2, 0)
	`, g.briefID, g.fileID)
	require.NoError(t, err)

	return g
}

func seedLegacyV1CommissionWithResume(
	t *testing.T,
	ctx context.Context,
	h v2ProducerHarness,
	slug string,
	clientName string,
) legacyV1CommissionFixture {
	t.Helper()
	v1Seed := seedV2BusinessGraph(t, ctx, h.iso.Pool, slug, 1)
	v1Store := commission.NewStore(h.apiPool, nil)
	submission, err := v1Store.SubmitBrief(ctx, commission.ServiceSlugs{
		Designer: slug,
		Service:  "packaging-illustration",
	}, commission.BriefSubmission{
		ClientName:  clientName,
		ClientEmail: slug + "-client@example.test",
		Description: "Legacy v1 packaging illustration brief.",
	}, uuid.Nil, func(bool) error { return nil })
	require.NoError(t, err)

	var v1AnalyzeCmdID, v1RunID uuid.UUID
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `
		SELECT id, run_id FROM agent_commands
		WHERE commission_id = $1 AND command_type = 'AnalyzeCommission' AND schema_version = 1
	`, submission.CommissionID).Scan(&v1AnalyzeCmdID, &v1RunID))

	clarificationID := uuid.New()
	questionID := uuid.New()
	clarifEventID := uuid.New()
	clarifPayload, err := json.Marshal(map[string]any{
		"type":            "CommissionClarificationNeeded",
		"schemaVersion":   1,
		"eventId":         clarifEventID,
		"commandId":       v1AnalyzeCmdID,
		"commandType":     "AnalyzeCommission",
		"runId":           v1RunID,
		"commissionId":    submission.CommissionID,
		"workspaceId":     v1Seed.workspaceID,
		"briefVersion":    1,
		"clarificationId": clarificationID,
		"questions":       []map[string]any{{"questionId": questionID, "topic": "UsageRights", "question": "Commercial print run?"}},
		"occurredAt":      "2026-12-29T10:00:00Z",
	})
	require.NoError(t, err)
	_, err = h.agentPool.Exec(ctx, `
		INSERT INTO agent_events (id, event_type, schema_version, command_id, run_id, commission_id, workspace_id, payload, occurred_at)
		VALUES ($1, 'CommissionClarificationNeeded', 1, $2, $3, $4, $5, $6::jsonb, '2026-12-29T10:00:00Z')
	`, clarifEventID, v1AnalyzeCmdID, v1RunID, submission.CommissionID, v1Seed.workspaceID, clarifPayload)
	require.NoError(t, err)

	v1Consumer, err := commission.NewEventConsumer(h.apiPool, os.DirFS(h.v1Schemas))
	require.NoError(t, err)
	consumed, err := v1Consumer.ConsumeNext(ctx)
	require.NoError(t, err)
	require.True(t, consumed)

	guestToken, err := auth.NewService(h.apiPool).RedeemGuestVerification(ctx, submission.CommissionID, submission.Verification.Token)
	require.NoError(t, err)
	_, err = v1Store.ReplyToClarification(ctx, commission.GuestAccess{
		CommissionID: submission.CommissionID,
		SessionHash:  auth.HashToken(guestToken),
	}, clarificationID, []commission.ClarificationAnswer{
		{QuestionID: questionID, Answer: "500 boxes for the Makassar expo."},
	})
	require.NoError(t, err)

	var v1ResumeCmdID, v1BriefID uuid.UUID
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `
		SELECT id FROM agent_commands
		WHERE commission_id = $1 AND command_type = 'ResumeCommissionAnalysis' AND schema_version = 1
	`, submission.CommissionID).Scan(&v1ResumeCmdID))
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `
		SELECT id FROM briefs WHERE commission_id = $1
	`, submission.CommissionID).Scan(&v1BriefID))

	return legacyV1CommissionFixture{
		workspaceID:    v1Seed.workspaceID,
		serviceID:      v1Seed.serviceID,
		commissionID:   submission.CommissionID,
		briefID:        v1BriefID,
		runID:          v1RunID,
		analyzeCmdID:   v1AnalyzeCmdID,
		resumeCmdID:    v1ResumeCmdID,
		v1EventSchemas: h.v1Schemas,
	}
}

func compileAnalyzeCommissionV2Schema(t *testing.T, schemasDir string) *jsonschema.Schema {
	t.Helper()
	const base = "https://schemas.beresin.example/messaging/v2/"
	compiler := jsonschema.NewCompiler()
	compiler.AssertFormat()
	for _, file := range []string{"common.schema.json", "analysis-result.schema.json", "AnalyzeCommission.schema.json"} {
		raw, err := os.ReadFile(filepath.Join(schemasDir, file))
		require.NoError(t, err)
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
		require.NoError(t, err)
		require.NoError(t, compiler.AddResource(base+file, doc))
	}
	schema, err := compiler.Compile(base + "AnalyzeCommission.schema.json")
	require.NoError(t, err)
	return schema
}

func revPtr(v int64) *int64 { return &v }

func countRunsAndCommands(t *testing.T, ctx context.Context, pool *pgxpool.Pool, commissionID uuid.UUID) (runs, commands int) {
	t.Helper()
	require.NoError(t, pool.QueryRow(ctx, `SELECT count(*) FROM agent_runs WHERE commission_id = $1`, commissionID).Scan(&runs))
	require.NoError(t, pool.QueryRow(ctx, `SELECT count(*) FROM agent_commands WHERE commission_id = $1`, commissionID).Scan(&commands))
	return runs, commands
}

func TestV2AnalysisProducerCommitsInitialRunAndCommand(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ProducerHarness(t)
	schema := compileAnalyzeCommissionV2Schema(t, h.v2Schemas)

	g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-producer-initial", 1)
	instructionA := uuid.New()
	instructionB := uuid.New()

	committed, err := h.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
		Deployment:        h.deployment,
		FixtureGeneration: h.generation,
		WorkspaceID:       g.workspaceID,
		CommissionID:      g.commissionID,
		BriefID:           g.briefID,
		BriefVersion:      1,
		ServiceID:         g.serviceID,
		ServiceRevision:   2,
		InstructionRefs: []commission.SourceRef{
			{Kind: "DesignerInstruction", ID: instructionA, Revision: revPtr(1)},
			{Kind: "DesignerInstruction", ID: instructionB, Revision: revPtr(3)},
		},
		SelectedSources: []commission.SourceRef{
			{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
			{Kind: "ServicePolicy", ID: g.serviceID, Revision: revPtr(2)},
			{Kind: "RequestFormField", ID: g.formFieldID, Revision: revPtr(1)},
			{Kind: "AddOn", ID: g.addOnID, Revision: revPtr(1)},
			{Kind: "File", ID: g.fileID, Revision: revPtr(1)},
		},
		AutonomousRoundAvailable: true,
	})
	require.NoError(t, err)
	require.NotEqual(t, uuid.Nil, committed.CommandID)
	require.NotEqual(t, uuid.Nil, committed.RunID)
	require.Equal(t, g.workspaceID, committed.WorkspaceID)
	require.Equal(t, g.commissionID, committed.CommissionID)
	require.Equal(t, h.deployment, committed.Deployment)
	require.Equal(t, h.generation, committed.FixtureGeneration)
	require.Equal(t, "CommissionAgent", committed.PersistedMode)

	// Verify agent_runs row committed in PostgreSQL.
	var (
		runCommissionID uuid.UUID
		runWorkspaceID  uuid.UUID
		runBriefVersion int
		runStatus       string
		runInvalidated  bool
		runClarifID     *uuid.UUID
		runReplyRev     *int
	)
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `
		SELECT commission_id, workspace_id, brief_version, status, invalidated, clarification_id, reply_revision
		FROM agent_runs WHERE id = $1
	`, committed.RunID).Scan(&runCommissionID, &runWorkspaceID, &runBriefVersion, &runStatus, &runInvalidated, &runClarifID, &runReplyRev))
	require.Equal(t, g.commissionID, runCommissionID)
	require.Equal(t, g.workspaceID, runWorkspaceID)
	require.Equal(t, 1, runBriefVersion)
	require.Equal(t, "Queued", runStatus)
	require.False(t, runInvalidated)
	require.Nil(t, runClarifID)
	require.Nil(t, runReplyRev)

	// Verify agent_commands row read under the scoped beresin_agent worker role.
	var (
		cmdType       string
		schemaVersion int
		cmdRunID      uuid.UUID
		cmdCommID     uuid.UUID
		cmdWsID       uuid.UUID
		persistedMode string
		deployment    string
		generation    int64
		cmdStatus     string
		cmdAttempts   int
		payloadRaw    []byte
	)
	require.NoError(t, h.agentPool.QueryRow(ctx, `
		SELECT command_type, schema_version, run_id, commission_id, workspace_id,
		       persisted_mode, deployment, fixture_generation, status, attempts, payload
		FROM agent_commands WHERE id = $1
	`, committed.CommandID).Scan(
		&cmdType, &schemaVersion, &cmdRunID, &cmdCommID, &cmdWsID,
		&persistedMode, &deployment, &generation, &cmdStatus, &cmdAttempts, &payloadRaw,
	))
	require.Equal(t, "AnalyzeCommission", cmdType)
	require.Equal(t, 2, schemaVersion)
	require.Equal(t, committed.RunID, cmdRunID)
	require.Equal(t, g.commissionID, cmdCommID)
	require.Equal(t, g.workspaceID, cmdWsID)
	require.Equal(t, "CommissionAgent", persistedMode)
	require.Equal(t, h.deployment, deployment)
	require.Equal(t, h.generation, generation)
	require.Equal(t, "Pending", cmdStatus)
	require.Equal(t, 0, cmdAttempts)

	// Validate stored JSON strictly against the canonical v2 AnalyzeCommission schema.
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(payloadRaw))
	require.NoError(t, err)
	require.NoError(t, schema.Validate(doc))

	expectedPayload, err := json.Marshal(map[string]any{
		"schemaVersion": 2,
		"commandId":     committed.CommandID,
		"input": map[string]any{
			"workspaceId":     g.workspaceID,
			"commissionId":    g.commissionID,
			"runId":           committed.RunID,
			"briefVersion":    1,
			"serviceId":       g.serviceID,
			"serviceRevision": 2,
			"replies":         []any{},
			"instructionRefs": []map[string]any{
				{"kind": "DesignerInstruction", "id": instructionA, "revision": 1},
				{"kind": "DesignerInstruction", "id": instructionB, "revision": 3},
			},
			"selectedSources": []map[string]any{
				{"kind": "Brief", "id": g.briefID, "revision": 1},
				{"kind": "ServicePolicy", "id": g.serviceID, "revision": 2},
				{"kind": "RequestFormField", "id": g.formFieldID, "revision": 1},
				{"kind": "AddOn", "id": g.addOnID, "revision": 1},
				{"kind": "File", "id": g.fileID, "revision": 1},
			},
			"autonomousRoundAvailable": true,
		},
	})
	require.NoError(t, err)
	require.JSONEq(t, string(expectedPayload), string(payloadRaw))
	require.JSONEq(t, string(expectedPayload), string(committed.Payload))

	var parsed struct {
		Input struct {
			InstructionRefs []commission.SourceRef `json:"instructionRefs"`
			SelectedSources []commission.SourceRef `json:"selectedSources"`
		} `json:"input"`
	}
	require.NoError(t, json.Unmarshal(payloadRaw, &parsed))
	require.Equal(t, []uuid.UUID{instructionA, instructionB}, []uuid.UUID{
		parsed.Input.InstructionRefs[0].ID, parsed.Input.InstructionRefs[1].ID,
	})
	require.Equal(t, []string{"Brief", "ServicePolicy", "RequestFormField", "AddOn", "File"}, []string{
		parsed.Input.SelectedSources[0].Kind,
		parsed.Input.SelectedSources[1].Kind,
		parsed.Input.SelectedSources[2].Kind,
		parsed.Input.SelectedSources[3].Kind,
		parsed.Input.SelectedSources[4].Kind,
	})

	t.Logf("sanitized row/payload comparison: command_id=%s run_id=%s workspace_id=%s commission_id=%s schema_version=%d persisted_mode=%s deployment=%s fixture_generation=%d payload=%s",
		committed.CommandID, committed.RunID, cmdWsID, cmdCommID, schemaVersion, persistedMode, deployment, generation, string(payloadRaw))

	// Verify the private Brief evidence reader accepts the Go-committed initial invocation.
	var payloadObj struct {
		Input json.RawMessage `json:"input"`
	}
	require.NoError(t, json.Unmarshal(payloadRaw, &payloadObj))
	briefSourceJSON, err := json.Marshal(map[string]any{
		"kind": "Brief", "id": g.briefID, "revision": 1,
	})
	require.NoError(t, err)
	store := commission.NewStore(h.apiPool, nil)
	evidence, err := store.ReadBriefEvidence(ctx, h.deployment, commission.BriefEvidenceRead{
		CommandID: committed.CommandID,
		Mode:      "CommissionAgent",
		Input:     payloadObj.Input,
		Source:    briefSourceJSON,
		Locator:   commission.BriefEvidenceLocator{Kind: "Field", Pointer: "/preferredDeadline"},
	})
	require.NoError(t, err)
	require.JSONEq(t, `"2027-02-10"`, string(evidence.Value))

	// Omitting the Brief entry in SelectedSources automatically prepends the single
	// bound Brief while preserving caller order for remaining references.
	g2 := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-producer-prepend-brief", 1)
	committed2, err := h.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
		Deployment:               h.deployment,
		FixtureGeneration:        h.generation,
		WorkspaceID:              g2.workspaceID,
		CommissionID:             g2.commissionID,
		BriefID:                  g2.briefID,
		BriefVersion:             1,
		ServiceID:                g2.serviceID,
		ServiceRevision:          1,
		SelectedSources:          []commission.SourceRef{{Kind: "ServicePolicy", ID: g2.serviceID, Revision: revPtr(1)}},
		AutonomousRoundAvailable: false,
	})
	require.NoError(t, err)
	var parsed2 struct {
		Input struct {
			SelectedSources []commission.SourceRef `json:"selectedSources"`
		} `json:"input"`
	}
	require.NoError(t, json.Unmarshal(committed2.Payload, &parsed2))
	require.Len(t, parsed2.Input.SelectedSources, 2)
	require.Equal(t, "Brief", parsed2.Input.SelectedSources[0].Kind)
	require.Equal(t, g2.briefID, parsed2.Input.SelectedSources[0].ID)
	require.Equal(t, int64(1), *parsed2.Input.SelectedSources[0].Revision)
	require.Equal(t, "ServicePolicy", parsed2.Input.SelectedSources[1].Kind)
}

func TestV2AnalysisProducerRejectsStaleAndMismatchedBindings(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ProducerHarness(t)

	// Register a second active deployment to verify the producer enforces its own
	// configured deployment even when another deployment is active in PostgreSQL.
	_, err := h.iso.Pool.Exec(ctx, `
		INSERT INTO analysis_queue_generations (deployment, fixture_generation)
		VALUES ('other-active-deployment', $1)
	`, h.generation)
	require.NoError(t, err)

	g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-producer-primary", 1)
	other := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-producer-foreign", 1)

	secondServiceID := uuid.New()
	_, err = h.iso.Pool.Exec(ctx, `
		INSERT INTO services (
			id, workspace_id, slug, title, description, base_price, estimated_turnaround_days,
			commercial_usage_fee_type, commercial_usage_fee_amount, policy_source
		)
		VALUES ($1, $2, 'logo-pack', 'Logo Pack', 'Other service', 500000, 4, 'fixed', 0, 'workspaceDefault')
	`, secondServiceID, g.workspaceID)
	require.NoError(t, err)

	unclaimedFileID := uuid.New()
	_, err = h.iso.Pool.Exec(ctx, `
		INSERT INTO file_uploads (
			id, workspace_id, scope, file_name, content_type, size_bytes, storage_key, status
		)
		VALUES ($1, $2, 'brief_attachment', 'pending.png', 'image/png', 512, $3, 'Pending')
	`, unclaimedFileID, g.workspaceID, "staging/"+unclaimedFileID.String()+".png")
	require.NoError(t, err)

	baseInput := func() commission.InitialV2AnalysisInput {
		return commission.InitialV2AnalysisInput{
			Deployment:        h.deployment,
			FixtureGeneration: h.generation,
			WorkspaceID:       g.workspaceID,
			CommissionID:      g.commissionID,
			BriefID:           g.briefID,
			BriefVersion:      1,
			ServiceID:         g.serviceID,
			ServiceRevision:   2,
			SelectedSources: []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
			},
			AutonomousRoundAvailable: true,
		}
	}

	dupID := uuid.New()
	invalidCases := []struct {
		name   string
		mutate func(*commission.InitialV2AnalysisInput)
	}{
		{"empty deployment", func(in *commission.InitialV2AnalysisInput) { in.Deployment = "" }},
		{"untrimmed deployment", func(in *commission.InitialV2AnalysisInput) { in.Deployment = " " + h.deployment + " " }},
		{"zero fixture generation", func(in *commission.InitialV2AnalysisInput) { in.FixtureGeneration = 0 }},
		{"negative fixture generation", func(in *commission.InitialV2AnalysisInput) { in.FixtureGeneration = -1 }},
		{"unsafe fixture generation above 2^53-1", func(in *commission.InitialV2AnalysisInput) { in.FixtureGeneration = 9007199254740992 }},
		{"nil workspace ID", func(in *commission.InitialV2AnalysisInput) { in.WorkspaceID = uuid.Nil }},
		{"nil commission ID", func(in *commission.InitialV2AnalysisInput) { in.CommissionID = uuid.Nil }},
		{"nil brief ID", func(in *commission.InitialV2AnalysisInput) { in.BriefID = uuid.Nil }},
		{"nil service ID", func(in *commission.InitialV2AnalysisInput) { in.ServiceID = uuid.Nil }},
		{"zero brief version", func(in *commission.InitialV2AnalysisInput) { in.BriefVersion = 0 }},
		{"brief version exceeding int32", func(in *commission.InitialV2AnalysisInput) { in.BriefVersion = math.MaxInt32 + 1 }},
		{"zero service revision", func(in *commission.InitialV2AnalysisInput) { in.ServiceRevision = 0 }},
		{"Brief reference disallowed in instructionRefs", func(in *commission.InitialV2AnalysisInput) {
			in.InstructionRefs = []commission.SourceRef{
				{Kind: "Brief", ID: other.briefID, Revision: revPtr(99)},
			}
		}},
		{"two Brief entries in selectedSources", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "Brief", ID: other.briefID, Revision: revPtr(1)},
			}
		}},
		{"mismatched Brief ID in selectedSources", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: other.briefID, Revision: revPtr(1)},
			}
		}},
		{"mismatched Brief revision in selectedSources", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(2)},
			}
		}},
		{"mismatched ServicePolicy ID in selectedSources", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "ServicePolicy", ID: other.serviceID, Revision: revPtr(2)},
			}
		}},
		{"mismatched ServicePolicy revision in selectedSources", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "ServicePolicy", ID: g.serviceID, Revision: revPtr(9)},
			}
		}},
		{"ClarificationReply disallowed on initial run", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "ClarificationReply", ID: uuid.New(), Revision: revPtr(1)},
			}
		}},
		{"duplicate instructionRefs", func(in *commission.InitialV2AnalysisInput) {
			in.InstructionRefs = []commission.SourceRef{
				{Kind: "DesignerInstruction", ID: dupID, Revision: revPtr(1)},
				{Kind: "DesignerInstruction", ID: dupID, Revision: revPtr(1)},
			}
		}},
		{"conflicting revisions for same instructionRef", func(in *commission.InitialV2AnalysisInput) {
			in.InstructionRefs = []commission.SourceRef{
				{Kind: "DesignerInstruction", ID: dupID, Revision: revPtr(1)},
				{Kind: "DesignerInstruction", ID: dupID, Revision: revPtr(2)},
			}
		}},
		{"conflicting revisions across instructionRefs and selectedSources", func(in *commission.InitialV2AnalysisInput) {
			in.InstructionRefs = []commission.SourceRef{
				{Kind: "DesignerInstruction", ID: dupID, Revision: revPtr(1)},
			}
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "DesignerInstruction", ID: dupID, Revision: revPtr(3)},
			}
		}},
		{"duplicate selectedSources", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "ServicePolicy", ID: g.serviceID, Revision: revPtr(2)},
				{Kind: "ServicePolicy", ID: g.serviceID, Revision: revPtr(2)},
			}
		}},
		{"versioned source missing revision", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "ServicePolicy", ID: g.serviceID},
			}
		}},
		{"calculation source carrying revision", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "QuoteCalculation", ID: uuid.New(), Revision: revPtr(1)},
			}
		}},
	}
	for _, tc := range invalidCases {
		t.Run("invalid/"+tc.name, func(t *testing.T) {
			in := baseInput()
			tc.mutate(&in)
			_, err := h.producer.CommitInitialRun(ctx, in)
			require.ErrorIs(t, err, commission.ErrInvalidV2AnalysisInput)
		})
	}

	generationCases := []struct {
		name       string
		deployment string
		generation int64
	}{
		{"unregistered deployment", "staging-wib-01", h.generation},
		{"other active deployment rejected by producer config", "other-active-deployment", h.generation},
		{"retired generation", h.deployment, h.generation - 1},
		{"future generation", h.deployment, h.generation + 1},
	}
	for _, tc := range generationCases {
		t.Run("generation/"+tc.name, func(t *testing.T) {
			in := baseInput()
			in.Deployment = tc.deployment
			in.FixtureGeneration = tc.generation
			_, err := h.producer.CommitInitialRun(ctx, in)
			require.ErrorIs(t, err, commission.ErrStaleAnalysisGeneration)
		})
	}

	bindingCases := []struct {
		name   string
		mutate func(*commission.InitialV2AnalysisInput)
	}{
		{"foreign workspace", func(in *commission.InitialV2AnalysisInput) { in.WorkspaceID = other.workspaceID }},
		{"foreign commission", func(in *commission.InitialV2AnalysisInput) { in.CommissionID = other.commissionID }},
		{"foreign service from other workspace", func(in *commission.InitialV2AnalysisInput) { in.ServiceID = other.serviceID }},
		{"other service in same workspace", func(in *commission.InitialV2AnalysisInput) { in.ServiceID = secondServiceID }},
		{"foreign brief from other commission", func(in *commission.InitialV2AnalysisInput) {
			in.BriefID = other.briefID
			in.SelectedSources = []commission.SourceRef{{Kind: "Brief", ID: other.briefID, Revision: revPtr(1)}}
		}},
		{"future brief version not stored", func(in *commission.InitialV2AnalysisInput) {
			in.BriefVersion = 2
			in.SelectedSources = []commission.SourceRef{{Kind: "Brief", ID: g.briefID, Revision: revPtr(2)}}
		}},
		{"foreign RequestFormField from another service", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "RequestFormField", ID: other.formFieldID, Revision: revPtr(1)},
			}
		}},
		{"foreign AddOn from another service", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "AddOn", ID: other.addOnID, Revision: revPtr(1)},
			}
		}},
		{"foreign File attached to another brief", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "File", ID: other.fileID, Revision: revPtr(1)},
			}
		}},
		{"unclaimed File not attached to brief", func(in *commission.InitialV2AnalysisInput) {
			in.SelectedSources = []commission.SourceRef{
				{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
				{Kind: "File", ID: unclaimedFileID, Revision: revPtr(1)},
			}
		}},
	}
	for _, tc := range bindingCases {
		t.Run("binding/"+tc.name, func(t *testing.T) {
			in := baseInput()
			tc.mutate(&in)
			_, err := h.producer.CommitInitialRun(ctx, in)
			require.ErrorIs(t, err, commission.ErrAnalysisBindingMismatch)
		})
	}

	// Verify no fallback to latest Brief revision: advance Brief to version 2 and
	// attempt to bind stale revision 1.
	_, err = h.iso.Pool.Exec(ctx, `
		UPDATE briefs SET version = 2, description = 'Updated revision 2 passage.' WHERE id = $1
	`, g.briefID)
	require.NoError(t, err)

	_, err = h.producer.CommitInitialRun(ctx, baseInput())
	require.ErrorIs(t, err, commission.ErrAnalysisBindingMismatch)

	runs, commands := countRunsAndCommands(t, ctx, h.iso.Pool, g.commissionID)
	require.Zero(t, runs, "rejected bindings must not create agent_runs")
	require.Zero(t, commands, "rejected bindings must not create agent_commands")

	// Binding exact current Brief revision 2 succeeds and preserves revision 2.
	rev2Input := baseInput()
	rev2Input.BriefVersion = 2
	rev2Input.SelectedSources = []commission.SourceRef{{Kind: "Brief", ID: g.briefID, Revision: revPtr(2)}}
	committed, err := h.producer.CommitInitialRun(ctx, rev2Input)
	require.NoError(t, err)
	require.NotEqual(t, uuid.Nil, committed.CommandID)

	// A second initial run on the same Commission is rejected.
	_, err = h.producer.CommitInitialRun(ctx, rev2Input)
	require.ErrorIs(t, err, commission.ErrInitialRunConflict)
	runs, commands = countRunsAndCommands(t, ctx, h.iso.Pool, g.commissionID)
	require.Equal(t, 1, runs)
	require.Equal(t, 1, commands)

	// Non-Open Commission cannot commit an initial v2 Analysis Run.
	closedGraph := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-producer-closed", 1)
	_, err = h.iso.Pool.Exec(ctx, `UPDATE commissions SET status = 'Closed', closed_at = now() WHERE id = $1`, closedGraph.commissionID)
	require.NoError(t, err)
	_, err = h.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
		Deployment:               h.deployment,
		FixtureGeneration:        h.generation,
		WorkspaceID:              closedGraph.workspaceID,
		CommissionID:             closedGraph.commissionID,
		BriefID:                  closedGraph.briefID,
		BriefVersion:             1,
		ServiceID:                closedGraph.serviceID,
		ServiceRevision:          1,
		AutonomousRoundAvailable: true,
	})
	require.ErrorIs(t, err, commission.ErrAnalysisBindingMismatch)
	runs, commands = countRunsAndCommands(t, ctx, h.iso.Pool, closedGraph.commissionID)
	require.Zero(t, runs)
	require.Zero(t, commands)

	// Commission with an existing Draft cannot commit an initial v2 Analysis Run.
	draftGraph := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-producer-existing-draft", 1)
	_, err = h.iso.Pool.Exec(ctx, `INSERT INTO drafts (commission_id, terms) VALUES ($1, '{"summary":"Existing"}')`, draftGraph.commissionID)
	require.NoError(t, err)
	_, err = h.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
		Deployment:               h.deployment,
		FixtureGeneration:        h.generation,
		WorkspaceID:              draftGraph.workspaceID,
		CommissionID:             draftGraph.commissionID,
		BriefID:                  draftGraph.briefID,
		BriefVersion:             1,
		ServiceID:                draftGraph.serviceID,
		ServiceRevision:          1,
		AutonomousRoundAvailable: true,
	})
	require.ErrorIs(t, err, commission.ErrInitialRunConflict)
	runs, commands = countRunsAndCommands(t, ctx, h.iso.Pool, draftGraph.commissionID)
	require.Zero(t, runs)
	require.Zero(t, commands)
}

func waitForBlockedTransaction(t *testing.T, pool *pgxpool.Pool, blockerPID uint32) {
	t.Helper()
	require.EventuallyWithT(t, func(c *assert.CollectT) {
		var blocked bool
		err := pool.QueryRow(t.Context(), `
			SELECT EXISTS (
				SELECT FROM pg_stat_activity
				WHERE datname = current_database() AND $1::int = ANY(pg_blocking_pids(pid))
			)
		`, int32(blockerPID)).Scan(&blocked)
		require.NoError(c, err)
		require.True(c, blocked, "producer transaction must wait on the competing PostgreSQL lock")
	}, 4*time.Second, 10*time.Millisecond)
}

func TestV2AnalysisProducerSerializesGenerationGuardWithReset(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ProducerHarness(t)

	// Part A: producer acquires FOR KEY SHARE generation lock first, then pauses on
	// the Commission lock. A concurrent reset attempting FOR UPDATE NOWAIT on the
	// generation row must be blocked (55P03) until the producer finishes.
	g1 := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-producer-lock-a", 1)
	commissionHolder, err := h.iso.Pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = commissionHolder.Rollback(ctx) }()
	_, err = commissionHolder.Exec(ctx, `SELECT 1 FROM commissions WHERE id = $1 FOR UPDATE`, g1.commissionID)
	require.NoError(t, err)

	type commitResult struct {
		committed commission.CommittedV2AnalysisRun
		err       error
	}
	resCh := make(chan commitResult, 1)
	go func() {
		committed, commitErr := h.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
			Deployment:               h.deployment,
			FixtureGeneration:        h.generation,
			WorkspaceID:              g1.workspaceID,
			CommissionID:             g1.commissionID,
			BriefID:                  g1.briefID,
			BriefVersion:             1,
			ServiceID:                g1.serviceID,
			ServiceRevision:          1,
			AutonomousRoundAvailable: true,
		})
		resCh <- commitResult{committed: committed, err: commitErr}
	}()

	waitForBlockedTransaction(t, h.iso.Pool, commissionHolder.Conn().PgConn().PID())
	_, err = h.iso.Pool.Exec(ctx, `
		SELECT 1 FROM analysis_queue_generations WHERE deployment = $1 FOR UPDATE NOWAIT
	`, h.deployment)
	var lockErr *pgconn.PgError
	require.ErrorAs(t, err, &lockErr)
	require.Equal(t, "55P03", lockErr.Code)

	require.NoError(t, commissionHolder.Commit(ctx))
	first := <-resCh
	require.NoError(t, first.err)
	require.NotEqual(t, uuid.Nil, first.committed.CommandID)

	// Part B: reset acquires FOR UPDATE on analysis_queue_generations and advances
	// the generation before committing. A producer targeting the old generation
	// blocks on the generation row and fails with ErrStaleAnalysisGeneration once
	// reset commits, publishing zero rows.
	g2 := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-producer-lock-b", 1)
	resetTx, err := h.iso.Pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = resetTx.Rollback(ctx) }()
	_, err = resetTx.Exec(ctx, `
		SELECT 1 FROM analysis_queue_generations WHERE deployment = $1 FOR UPDATE
	`, h.deployment)
	require.NoError(t, err)
	_, err = resetTx.Exec(ctx, `
		UPDATE analysis_queue_generations SET fixture_generation = $2 WHERE deployment = $1
	`, h.deployment, h.generation+1)
	require.NoError(t, err)

	resCh2 := make(chan commitResult, 1)
	go func() {
		committed, commitErr := h.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
			Deployment:               h.deployment,
			FixtureGeneration:        h.generation,
			WorkspaceID:              g2.workspaceID,
			CommissionID:             g2.commissionID,
			BriefID:                  g2.briefID,
			BriefVersion:             1,
			ServiceID:                g2.serviceID,
			ServiceRevision:          1,
			AutonomousRoundAvailable: true,
		})
		resCh2 <- commitResult{committed: committed, err: commitErr}
	}()

	waitForBlockedTransaction(t, h.iso.Pool, resetTx.Conn().PgConn().PID())
	require.NoError(t, resetTx.Commit(ctx))

	second := <-resCh2
	require.ErrorIs(t, second.err, commission.ErrStaleAnalysisGeneration)
	runs, commands := countRunsAndCommands(t, ctx, h.iso.Pool, g2.commissionID)
	require.Zero(t, runs)
	require.Zero(t, commands)
}

func TestV2AnalysisProducerRollbackLeavesNoRunOrCommand(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ProducerHarness(t)

	t.Run("caller transaction rollback removes both run and command", func(t *testing.T) {
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-producer-rollback-caller", 1)
		tx, err := h.apiPool.Begin(ctx)
		require.NoError(t, err)

		committed, err := h.producer.CommitInitialRunTx(ctx, tx, commission.InitialV2AnalysisInput{
			Deployment:               h.deployment,
			FixtureGeneration:        h.generation,
			WorkspaceID:              g.workspaceID,
			CommissionID:             g.commissionID,
			BriefID:                  g.briefID,
			BriefVersion:             1,
			ServiceID:                g.serviceID,
			ServiceRevision:          1,
			AutonomousRoundAvailable: true,
		})
		require.NoError(t, err)

		// Both rows exist inside the uncommitted transaction before rollback.
		var inTxRuns, inTxCommands int
		require.NoError(t, tx.QueryRow(ctx, `SELECT count(*) FROM agent_runs WHERE id = $1`, committed.RunID).Scan(&inTxRuns))
		require.NoError(t, tx.QueryRow(ctx, `SELECT count(*) FROM agent_commands WHERE id = $1`, committed.CommandID).Scan(&inTxCommands))
		require.Equal(t, 1, inTxRuns)
		require.Equal(t, 1, inTxCommands)

		require.NoError(t, tx.Rollback(ctx))

		runs, commands := countRunsAndCommands(t, ctx, h.iso.Pool, g.commissionID)
		require.Zero(t, runs)
		require.Zero(t, commands)

		var workerVisible int
		require.NoError(t, h.agentPool.QueryRow(ctx, `SELECT count(*) FROM agent_commands WHERE id = $1`, committed.CommandID).Scan(&workerVisible))
		require.Zero(t, workerVisible)
		t.Logf("caller rollback verified: commission=%s pre_rollback=(runs=%d,commands=%d) post_rollback=(runs=%d,commands=%d,worker_visible=%d)",
			g.commissionID, inTxRuns, inTxCommands, runs, commands, workerVisible)
	})

	t.Run("mid-transaction command insert failure rolls back the inserted agent_runs row", func(t *testing.T) {
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-producer-rollback-midtx", 1)

		// Fail the agent_commands INSERT for this specific Commission after agent_runs
		// has already been inserted inside CommitInitialRun's transaction.
		_, err := h.iso.Pool.Exec(ctx, fmt.Sprintf(`
			CREATE FUNCTION public.test_abort_v2_command_insert() RETURNS trigger
			LANGUAGE plpgsql AS $$
			BEGIN
				IF NEW.commission_id = '%s'::uuid THEN
					RAISE EXCEPTION 'simulated command insert failure for rollback verification' USING ERRCODE = 'P0001';
				END IF;
				RETURN NEW;
			END;
			$$;
			CREATE TRIGGER test_abort_v2_command_insert
			BEFORE INSERT ON public.agent_commands
			FOR EACH ROW EXECUTE FUNCTION public.test_abort_v2_command_insert();
		`, g.commissionID.String()))
		require.NoError(t, err)
		t.Cleanup(func() {
			_, _ = h.iso.Pool.Exec(context.Background(), `
				DROP TRIGGER IF EXISTS test_abort_v2_command_insert ON public.agent_commands;
				DROP FUNCTION IF EXISTS public.test_abort_v2_command_insert();
			`)
		})

		in := commission.InitialV2AnalysisInput{
			Deployment:               h.deployment,
			FixtureGeneration:        h.generation,
			WorkspaceID:              g.workspaceID,
			CommissionID:             g.commissionID,
			BriefID:                  g.briefID,
			BriefVersion:             1,
			ServiceID:                g.serviceID,
			ServiceRevision:          1,
			AutonomousRoundAvailable: true,
		}
		_, err = h.producer.CommitInitialRun(ctx, in)
		var pgErr *pgconn.PgError
		require.ErrorAs(t, err, &pgErr)
		require.Equal(t, "P0001", pgErr.Code)

		runs, commands := countRunsAndCommands(t, ctx, h.iso.Pool, g.commissionID)
		require.Zero(t, runs, "agent_runs insert must roll back when agent_commands insert fails")
		require.Zero(t, commands, "no claimable command may remain after rollback")

		// Drop the fault trigger and confirm the Commission remains clean and committable.
		_, err = h.iso.Pool.Exec(ctx, `
			DROP TRIGGER test_abort_v2_command_insert ON public.agent_commands;
			DROP FUNCTION public.test_abort_v2_command_insert();
		`)
		require.NoError(t, err)

		committed, err := h.producer.CommitInitialRun(ctx, in)
		require.NoError(t, err)
		require.NotEqual(t, uuid.Nil, committed.CommandID)
		runs, commands = countRunsAndCommands(t, ctx, h.iso.Pool, g.commissionID)
		require.Equal(t, 1, runs)
		require.Equal(t, 1, commands)
		t.Logf("mid-transaction rollback verified: commission=%s after_abort=(runs=0,commands=0) after_retry=(runs=%d,commands=%d,command_id=%s)",
			g.commissionID, runs, commands, committed.CommandID)
	})
}

func TestV2AnalysisProducerPreservesV1Isolation(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ProducerHarness(t)

	v1 := seedLegacyV1CommissionWithResume(t, ctx, h, "v1-isolated-studio", "Bintang Lestari")

	// Commit an isolated v2 initial Analysis Run on a separate Commission.
	v2Graph := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-isolated-studio", 1)
	v2Committed, err := h.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
		Deployment:               h.deployment,
		FixtureGeneration:        h.generation,
		WorkspaceID:              v2Graph.workspaceID,
		CommissionID:             v2Graph.commissionID,
		BriefID:                  v2Graph.briefID,
		BriefVersion:             1,
		ServiceID:                v2Graph.serviceID,
		ServiceRevision:          2,
		AutonomousRoundAvailable: true,
	})
	require.NoError(t, err)

	// 1. Producer refuses to attach an initial v2 run onto the v1 Commission (which has v1 run + resume command).
	_, err = h.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
		Deployment:               h.deployment,
		FixtureGeneration:        h.generation,
		WorkspaceID:              v1.workspaceID,
		CommissionID:             v1.commissionID,
		BriefID:                  v1.briefID,
		BriefVersion:             1,
		ServiceID:                v1.serviceID,
		ServiceRevision:          1,
		AutonomousRoundAvailable: true,
	})
	require.ErrorIs(t, err, commission.ErrInitialRunConflict)

	// 2. Both legacy v1 rows remain schema_version=1 with NULL private v2 metadata (never promoted).
	for _, legacyID := range []uuid.UUID{v1.analyzeCmdID, v1.resumeCmdID} {
		var sv int
		var mode, dep *string
		var gen *int64
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `
			SELECT schema_version, persisted_mode, deployment, fixture_generation
			FROM agent_commands WHERE id = $1
		`, legacyID).Scan(&sv, &mode, &dep, &gen))
		require.Equal(t, 1, sv)
		require.Nil(t, mode)
		require.Nil(t, dep)
		require.Nil(t, gen)
	}

	// 3. v1 EventConsumer does not cross-consume v2 events emitted for the Go-committed v2 command.
	var v2PayloadObj struct {
		Input json.RawMessage `json:"input"`
	}
	require.NoError(t, json.Unmarshal(v2Committed.Payload, &v2PayloadObj))
	v2StartedID := uuid.New()
	v2StartedPayload, err := json.Marshal(map[string]any{
		"schemaVersion": 2,
		"eventId":       v2StartedID,
		"commandId":     v2Committed.CommandID,
		"occurredAt":    "2026-12-29T10:05:00Z",
		"input":         v2PayloadObj.Input,
		"type":          "CommissionAnalysisStarted",
		"payload":       map[string]any{},
	})
	require.NoError(t, err)
	_, err = h.agentPool.Exec(ctx, `
		INSERT INTO agent_events (
			id, event_type, schema_version, command_id, run_id, commission_id, workspace_id,
			deployment, fixture_generation, payload, occurred_at
		)
		VALUES ($1, 'CommissionAnalysisStarted', 2, $2, $3, $4, $5, $6, $7, $8::jsonb, '2026-12-29T10:05:00Z')
	`, v2StartedID, v2Committed.CommandID, v2Committed.RunID, v2Committed.CommissionID, v2Committed.WorkspaceID,
		h.deployment, h.generation, v2StartedPayload)
	require.NoError(t, err)

	v1Consumer, err := commission.NewEventConsumer(h.apiPool, os.DirFS(h.v1Schemas))
	require.NoError(t, err)
	consumed, err := v1Consumer.ConsumeNext(ctx)
	require.NoError(t, err)
	require.False(t, consumed, "v1 EventConsumer must not claim v2 events")

	var v2EventStatus string
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_events WHERE id = $1`, v2StartedID).Scan(&v2EventStatus))
	require.Equal(t, "Pending", v2EventStatus)
}
