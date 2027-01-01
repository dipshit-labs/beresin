package commission

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/santhosh-tekuri/jsonschema/v6"

	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
	"github.com/dipshit-labs/beresin/apps/api/internal/scheduling"
)

const v2EventPeekBatchSize = 16

var errInvalidV2EventBinding = errors.New("v2 event does not match a committed v2 invocation")

// V2EventConsumer claims and applies isolated schema_version = 2 analysis events
// against committed v2 AnalyzeCommission invocations for one configured deployment.
type V2EventConsumer struct {
	pool       *pgxpool.Pool
	schemas    map[string]*jsonschema.Schema
	deployment string
}

// V2ToolCallActivity exposes safe, non-disclosing v2 tool execution activity for a run.
type V2ToolCallActivity struct {
	EventID    uuid.UUID       `json:"eventId"`
	Sequence   int32           `json:"sequence"`
	Tool       string          `json:"tool"`
	Origin     string          `json:"origin"`
	Status     string          `json:"status"`
	DurationMS int64           `json:"durationMs"`
	Summary    json.RawMessage `json:"summary"`
	Warnings   []string        `json:"warnings"`
	RecordedAt time.Time       `json:"recordedAt"`
}

// V2RunFailure exposes the canonical safe terminal failure status for a v2 Analysis Run.
type V2RunFailure struct {
	Code        string `json:"code"`
	SafeMessage string `json:"safeMessage"`
	Retryable   bool   `json:"retryable"`
}

// V2AgentRun exposes safe v2 Analysis Run state, safe tool activity, validated
// private recommendation, and safe terminal failure metadata.
type V2AgentRun struct {
	ID             uuid.UUID            `json:"id"`
	CommissionID   uuid.UUID            `json:"commissionId"`
	Status         string               `json:"status"`
	Invalidated    bool                 `json:"invalidated"`
	ToolCalls      []V2ToolCallActivity `json:"toolCalls"`
	Recommendation json.RawMessage      `json:"recommendation,omitempty"`
	Failure        *V2RunFailure        `json:"failure,omitempty"`
}

type v2FailureSpec struct {
	safeMessage string
	retryable   bool
}

var v2FailureSpecs = map[string]v2FailureSpec{
	"Timeout":                       {safeMessage: "Analysis did not finish in time.", retryable: true},
	"ProviderUnavailable":           {safeMessage: "Analysis is temporarily unavailable.", retryable: true},
	"RateLimited":                   {safeMessage: "Analysis is temporarily busy.", retryable: true},
	"InvalidStructuredOutput":       {safeMessage: "Analysis did not return a usable result.", retryable: true},
	"CorrectableGuardrailRejection": {safeMessage: "Analysis did not pass the required safety check.", retryable: true},
	"AuthorizationDenied":           {safeMessage: "Analysis could not access its inputs.", retryable: false},
	"StaleInput":                    {safeMessage: "The Commission changed before analysis finished.", retryable: false},
	"HardSafetyBlock":               {safeMessage: "Analysis did not pass the required safety check.", retryable: false},
	"RetryExhausted":                {safeMessage: "Analysis could not finish. You can continue manually.", retryable: false},
	"InputUnavailable":              {safeMessage: "Analysis could not access its inputs.", retryable: false},
	"ToolFailed":                    {safeMessage: "Analysis could not finish a required step.", retryable: false},
	"WorkflowFailed":                {safeMessage: "Analysis could not finish. You can continue manually.", retryable: false},
}

// NewV2EventConsumer compiles the canonical messaging v2 event schemas without
// fetching remote references and binds the consumer to a configured deployment.
// schemas must be rooted at contracts/messaging/v2/schemas.
func NewV2EventConsumer(pool *pgxpool.Pool, schemas fs.FS, deployment string) (*V2EventConsumer, error) {
	if pool == nil {
		return nil, errors.New("v2 event consumer requires a database pool")
	}
	if schemas == nil {
		return nil, errors.New("v2 event consumer requires messaging schemas")
	}
	if deployment == "" || strings.TrimSpace(deployment) != deployment {
		return nil, errors.New("v2 event consumer requires a non-empty trimmed deployment")
	}

	const base = "https://schemas.beresin.example/messaging/v2/"
	compiler := jsonschema.NewCompiler()
	compiler.AssertFormat()
	compiler.UseLoader(localSchemasOnly{})

	schemaFiles := append([]string{"common.schema.json", "analysis-result.schema.json"},
		startedEvent+".schema.json",
		toolCallEvent+".schema.json",
		clarificationEvent+".schema.json",
		completedEvent+".schema.json",
		failedEvent+".schema.json",
	)
	for _, name := range schemaFiles {
		data, err := fs.ReadFile(schemas, name)
		if err != nil {
			return nil, fmt.Errorf("reading v2 messaging schema %s: %w", name, err)
		}
		document, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
		if err != nil {
			return nil, fmt.Errorf("decoding v2 messaging schema %s: %w", name, err)
		}
		if err := compiler.AddResource(base+name, document); err != nil {
			return nil, fmt.Errorf("registering v2 messaging schema %s: %w", name, err)
		}
	}

	compiled := make(map[string]*jsonschema.Schema, len(eventTypes))
	for _, eventType := range eventTypes {
		schema, err := compiler.Compile(base + eventType + ".schema.json")
		if err != nil {
			return nil, fmt.Errorf("compiling v2 schema for %s: %w", eventType, err)
		}
		compiled[eventType] = schema
	}
	return &V2EventConsumer{
		pool:       pool,
		schemas:    compiled,
		deployment: deployment,
	}, nil
}

type queuedV2Candidate struct {
	ID                uuid.UUID
	FixtureGeneration *int64
}

type queuedV2Event struct {
	ID                uuid.UUID
	Type              string
	SchemaVersion     int
	CommandID         uuid.UUID
	RunID             uuid.UUID
	CommissionID      uuid.UUID
	WorkspaceID       uuid.UUID
	Deployment        *string
	FixtureGeneration *int64
	Payload           json.RawMessage
	OccurredAt        time.Time
}

type v2EventSourceRef struct {
	Kind     string    `json:"kind"`
	ID       uuid.UUID `json:"id"`
	Revision *jsonInt  `json:"revision,omitempty"`
}

type v2EventReplyRef struct {
	ClarificationID uuid.UUID `json:"clarificationId"`
	ReplyRevision   jsonInt   `json:"replyRevision"`
}

type v2EventRunInput struct {
	WorkspaceID              uuid.UUID          `json:"workspaceId"`
	CommissionID             uuid.UUID          `json:"commissionId"`
	RunID                    uuid.UUID          `json:"runId"`
	BriefVersion             jsonInt            `json:"briefVersion"`
	ServiceID                uuid.UUID          `json:"serviceId"`
	ServiceRevision          jsonInt            `json:"serviceRevision"`
	DraftRevision            *jsonInt           `json:"draftRevision,omitempty"`
	Replies                  []v2EventReplyRef  `json:"replies"`
	InstructionRefs          []v2EventSourceRef `json:"instructionRefs"`
	SelectedSources          []v2EventSourceRef `json:"selectedSources"`
	AutonomousRoundAvailable bool               `json:"autonomousRoundAvailable"`
}

type v2RawEventEnvelope struct {
	SchemaVersion jsonInt         `json:"schemaVersion"`
	EventID       uuid.UUID       `json:"eventId"`
	CommandID     uuid.UUID       `json:"commandId"`
	OccurredAt    jsonTime        `json:"occurredAt"`
	Input         json.RawMessage `json:"input"`
	Type          string          `json:"type"`
	Payload       json.RawMessage `json:"payload"`
}

type v2ToolCallSummary struct {
	Kind        string   `json:"kind"`
	RecordCount *jsonInt `json:"recordCount,omitempty"`
}

type v2ToolCallPayload struct {
	Tool       string            `json:"tool"`
	Origin     string            `json:"origin"`
	Status     string            `json:"status"`
	DurationMS jsonInt           `json:"durationMs"`
	Summary    v2ToolCallSummary `json:"summary"`
	Warnings   []string          `json:"warnings"`
}

type v2Question struct {
	QuestionID uuid.UUID `json:"questionId"`
	Text       string    `json:"text"`
}

type v2ClarificationPayload struct {
	Questions []v2Question `json:"questions"`
}

type v2FailurePayload struct {
	Code        string `json:"code"`
	SafeMessage string `json:"safeMessage"`
	Retryable   bool   `json:"retryable"`
}

type v2CitationLocator struct {
	Kind    string     `json:"kind"`
	Pointer string     `json:"pointer,omitempty"`
	BlockID *uuid.UUID `json:"blockId,omitempty"`
	Quote   string     `json:"quote,omitempty"`
}

type v2Citation struct {
	Source  v2EventSourceRef  `json:"source"`
	Locator v2CitationLocator `json:"locator"`
}

type v2Finding struct {
	Kind      string       `json:"kind"`
	Text      string       `json:"text"`
	Citations []v2Citation `json:"citations"`
}

type v2Unknown struct {
	Topic       string `json:"topic"`
	Description string `json:"description"`
}

type v2ChangeGroupScope struct {
	Description  string   `json:"description"`
	Deliverables []string `json:"deliverables"`
	Exclusions   []string `json:"exclusions"`
}

type v2ChangeGroupUsageRights struct {
	Kind  string  `json:"kind"`
	Terms *string `json:"terms,omitempty"`
}

type v2ChangeGroupTerms struct {
	Summary     *string                   `json:"summary,omitempty"`
	Scope       *v2ChangeGroupScope       `json:"scope,omitempty"`
	UsageRights *v2ChangeGroupUsageRights `json:"usageRights,omitempty"`
}

type v2ChangeGroup struct {
	ChangeGroupID uuid.UUID          `json:"changeGroupId"`
	DependsOn     []uuid.UUID        `json:"dependsOn"`
	Terms         v2ChangeGroupTerms `json:"terms"`
}

type v2AnalysisResult struct {
	Findings           []v2Finding       `json:"findings"`
	Unknowns           []v2Unknown       `json:"unknowns"`
	SuggestedQuestions []v2Question      `json:"suggestedQuestions"`
	ChangeGroups       []v2ChangeGroup   `json:"changeGroups"`
	QuoteRef           *v2EventSourceRef `json:"quoteRef,omitempty"`
	ScheduleRef        *v2EventSourceRef `json:"scheduleRef,omitempty"`
}

type decodedV2Event struct {
	ID         uuid.UUID
	Type       string
	CommandID  uuid.UUID
	OccurredAt time.Time
	RawInput   json.RawMessage
	RawPayload json.RawMessage
	Input      v2EventRunInput

	ToolCall      v2ToolCallPayload
	Clarification v2ClarificationPayload
	Completed     v2AnalysisResult
	Failure       v2FailurePayload
}

type workspacePolicyDefaults struct {
	currency          string
	includedRevisions int64
	extraRevision     *int64
	policyTerms       string
}

type boundV2Run struct {
	deployment               string
	fixtureGeneration        int64
	runStatus                string
	briefID                  uuid.UUID
	staleInput               bool
	workspaceCurrency        string
	hasLegacyServicePolicy   bool
	policyIncludedRevisions  int64
	policyExtraRevisionPrice *int64
	policyTerms              string
	defaultMilestoneLabels   []string
}

func hasPrivateQueueMetadata(value any) bool {
	switch v := value.(type) {
	case map[string]any:
		for key, nested := range v {
			switch key {
			case "deployment", "fixtureGeneration", "fixture_generation", "mode", "persistedMode", "persisted_mode":
				return true
			}
			if hasPrivateQueueMetadata(nested) {
				return true
			}
		}
	case []any:
		for _, item := range v {
			if hasPrivateQueueMetadata(item) {
				return true
			}
		}
	}
	return false
}

func (c *V2EventConsumer) decode(row queuedV2Event) (event decodedV2Event, matchingEnvelope, valid bool) {
	if row.SchemaVersion != v2AnalysisSchemaVersion ||
		row.Deployment == nil || *row.Deployment != c.deployment ||
		row.FixtureGeneration == nil || *row.FixtureGeneration < 1 || *row.FixtureGeneration > v2MaxSafeJSONInteger {
		return event, false, false
	}
	if !jsontext.Value(row.Payload).IsValid() {
		return event, false, false
	}
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(row.Payload))
	if err != nil || hasPrivateQueueMetadata(doc) {
		return event, false, false
	}

	var rawEnv v2RawEventEnvelope
	if json.Unmarshal(row.Payload, &rawEnv) != nil {
		return event, false, false
	}
	var input v2EventRunInput
	if len(rawEnv.Input) == 0 || json.Unmarshal(rawEnv.Input, &input) != nil {
		return event, false, false
	}
	matchingEnvelope = int64(rawEnv.SchemaVersion) == v2AnalysisSchemaVersion &&
		rawEnv.EventID == row.ID &&
		rawEnv.CommandID == row.CommandID &&
		rawEnv.Type == row.Type &&
		rawEnv.OccurredAt.Present &&
		sameMicrosecond(rawEnv.OccurredAt.Time, row.OccurredAt) &&
		input.WorkspaceID == row.WorkspaceID &&
		input.CommissionID == row.CommissionID &&
		input.RunID == row.RunID
	if !matchingEnvelope {
		return event, false, false
	}

	event.RawInput = rawEnv.Input
	schema := c.schemas[row.Type]
	if schema == nil || schema.Validate(doc) != nil || !validV2RunInputBounds(input) {
		return event, true, false
	}

	event = decodedV2Event{
		ID:         rawEnv.EventID,
		Type:       rawEnv.Type,
		CommandID:  rawEnv.CommandID,
		OccurredAt: rawEnv.OccurredAt.Time,
		RawInput:   rawEnv.Input,
		RawPayload: rawEnv.Payload,
		Input:      input,
	}

	switch row.Type {
	case startedEvent:
	case toolCallEvent:
		if json.Unmarshal(rawEnv.Payload, &event.ToolCall) != nil {
			return event, true, false
		}
		if event.ToolCall.DurationMS < 0 || int64(event.ToolCall.DurationMS) > v2MaxSafeJSONInteger {
			return event, true, false
		}
		if event.ToolCall.Summary.RecordCount != nil &&
			(*event.ToolCall.Summary.RecordCount < 0 || int64(*event.ToolCall.Summary.RecordCount) > v2MaxSafeJSONInteger) {
			return event, true, false
		}
	case clarificationEvent:
		if json.Unmarshal(rawEnv.Payload, &event.Clarification) != nil {
			return event, true, false
		}
	case completedEvent:
		if json.Unmarshal(rawEnv.Payload, &event.Completed) != nil {
			return event, true, false
		}
	case failedEvent:
		if json.Unmarshal(rawEnv.Payload, &event.Failure) != nil {
			return event, true, false
		}
	default:
		return event, true, false
	}

	return event, true, true
}

func validV2RunInputBounds(input v2EventRunInput) bool {
	if input.BriefVersion < 1 || int64(input.BriefVersion) > math.MaxInt32 {
		return false
	}
	if input.ServiceRevision < 1 || int64(input.ServiceRevision) > v2MaxSafeJSONInteger {
		return false
	}
	if input.DraftRevision != nil && (*input.DraftRevision < 1 || int64(*input.DraftRevision) > math.MaxInt32) {
		return false
	}
	for _, reply := range input.Replies {
		if reply.ReplyRevision < 1 || int64(reply.ReplyRevision) > math.MaxInt32 {
			return false
		}
	}
	for _, ref := range input.InstructionRefs {
		if ref.Revision != nil && (*ref.Revision < 1 || int64(*ref.Revision) > v2MaxSafeJSONInteger) {
			return false
		}
	}
	for _, ref := range input.SelectedSources {
		if ref.Revision != nil && (*ref.Revision < 1 || int64(*ref.Revision) > v2MaxSafeJSONInteger) {
			return false
		}
	}
	return true
}

// ConsumeNext claims one available v2 event for the configured deployment.
// Lock ordering strictly follows docs/runbooks/competition-demo-reset.md:
// 1. analysis_queue_generations (FOR KEY SHARE via lock_analysis_queue_generation)
// 2. agent_events (FOR UPDATE SKIP LOCKED)
// 3. workspaces (FOR SHARE)
// 4. commissions (FOR UPDATE)
// 5. agent_runs, services, briefs (FOR SHARE)
func (c *V2EventConsumer) ConsumeNext(ctx context.Context) (bool, error) {
	if c == nil || c.pool == nil || len(c.schemas) == 0 {
		return false, errors.New("v2 event consumer is not initialized")
	}

	candidates, err := c.peekClaimableCandidates(ctx)
	if err != nil || len(candidates) == 0 {
		return false, err
	}

	for _, candidate := range candidates {
		claimed, err := c.consumeCandidate(ctx, candidate)
		if err != nil {
			return false, err
		}
		if claimed {
			return true, nil
		}
	}
	return false, nil
}

// peekClaimableCandidates selects claimable v2 event IDs without acquiring any row lock,
// so consumeCandidate can take the generation lock BEFORE locking the queue row.
// Terminal events wait until any earlier Started or ToolCallRecorded events for the same
// (command_id, run_id) have settled, preventing concurrent consumers from dropping safe
// tool activity during same-millisecond or multi-worker races.
func (c *V2EventConsumer) peekClaimableCandidates(ctx context.Context) ([]queuedV2Candidate, error) {
	rows, err := c.pool.Query(ctx, `
		SELECT e.id, e.fixture_generation
		FROM public.agent_events e
		WHERE e.schema_version = 2
		  AND e.deployment = $1
		  AND (e.status = 'Pending' OR (e.status = 'Claimed' AND e.lease_expires_at <= statement_timestamp()))
		  AND e.available_at <= statement_timestamp()
		  AND (
			  e.event_type IN ('CommissionAnalysisStarted', 'CommissionToolCallRecorded')
			  OR NOT EXISTS (
				  SELECT 1
				  FROM public.agent_events earlier
				  WHERE earlier.schema_version = 2
				    AND earlier.deployment = e.deployment
				    AND earlier.command_id = e.command_id
				    AND earlier.run_id = e.run_id
				    AND earlier.event_type IN ('CommissionAnalysisStarted', 'CommissionToolCallRecorded')
				    AND earlier.status IN ('Pending', 'Claimed')
			  )
		  )
		ORDER BY e.occurred_at,
		         CASE e.event_type
		             WHEN 'CommissionAnalysisStarted' THEN 0
		             WHEN 'CommissionToolCallRecorded' THEN 1
		             ELSE 2
		         END,
		         e.created_at,
		         e.id
		LIMIT $2
	`, c.deployment, v2EventPeekBatchSize)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (queuedV2Candidate, error) {
		var cand queuedV2Candidate
		err := row.Scan(&cand.ID, &cand.FixtureGeneration)
		return cand, err
	})
}

func (c *V2EventConsumer) consumeCandidate(ctx context.Context, candidate queuedV2Candidate) (bool, error) {
	var claimed bool
	err := pgx.BeginTxFunc(ctx, c.pool, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		// Step 1: Acquire the active generation guard (FOR KEY SHARE) FIRST, before
		// taking any queue or business row lock, so fixture resets (FOR UPDATE on
		// analysis_queue_generations) serialize without deadlocking.
		var activeGeneration bool
		if candidate.FixtureGeneration != nil && *candidate.FixtureGeneration >= 1 && *candidate.FixtureGeneration <= v2MaxSafeJSONInteger {
			if err := tx.QueryRow(ctx, `SELECT public.lock_analysis_queue_generation($1, $2)`,
				c.deployment, *candidate.FixtureGeneration).Scan(&activeGeneration); err != nil {
				return err
			}
		}

		// Step 2: Lock the peeked event row without blocking other consumers.
		var row queuedV2Event
		err := tx.QueryRow(ctx, `
			SELECT e.id, e.event_type, e.schema_version, e.command_id, e.run_id, e.commission_id,
			       e.workspace_id, e.deployment, e.fixture_generation, e.payload, e.occurred_at
			FROM public.agent_events e
			WHERE e.id = $1
			  AND e.schema_version = 2
			  AND e.deployment = $2
			  AND e.fixture_generation IS NOT DISTINCT FROM $3
			  AND (e.status = 'Pending' OR (e.status = 'Claimed' AND e.lease_expires_at <= statement_timestamp()))
			  AND e.available_at <= statement_timestamp()
			  AND (
				  e.event_type IN ('CommissionAnalysisStarted', 'CommissionToolCallRecorded')
				  OR NOT EXISTS (
					  SELECT 1
					  FROM public.agent_events earlier
					  WHERE earlier.schema_version = 2
					    AND earlier.deployment = e.deployment
					    AND earlier.command_id = e.command_id
					    AND earlier.run_id = e.run_id
					    AND earlier.event_type IN ('CommissionAnalysisStarted', 'CommissionToolCallRecorded')
					    AND earlier.status IN ('Pending', 'Claimed')
				  )
			  )
			FOR UPDATE OF e SKIP LOCKED
		`, candidate.ID, c.deployment, candidate.FixtureGeneration).Scan(
			&row.ID, &row.Type, &row.SchemaVersion, &row.CommandID, &row.RunID,
			&row.CommissionID, &row.WorkspaceID, &row.Deployment, &row.FixtureGeneration,
			&row.Payload, &row.OccurredAt,
		)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		claimed = true

		// Bound contention waits on business row locks so one locked Commission
		// backs off instead of blocking unrelated queue rows.
		if _, err := tx.Exec(ctx, `SET LOCAL lock_timeout = '750ms'`); err != nil {
			return err
		}

		// Retired or inactive fixture generations grant zero authority: drain the queue
		// row without reading or writing any business table or processed_events marker.
		if !activeGeneration {
			return markV2EventCompleted(ctx, tx, row.ID)
		}

		event, matchingEnvelope, valid := c.decode(row)
		if !valid {
			if matchingEnvelope {
				failErr := pgx.BeginFunc(ctx, tx, func(effectTx pgx.Tx) error {
					return c.failUndeliverableEvent(ctx, effectTx, row, event.RawInput, "InvalidStructuredOutput")
				})
				if failErr != nil && !errors.Is(failErr, errInvalidV2EventBinding) {
					return c.retryEvent(ctx, tx, row, event.RawInput, failErr)
				}
			}
			return markV2EventDeadLettered(ctx, tx, row.ID, "Invalid v2 event payload")
		}

		applyErr := pgx.BeginFunc(ctx, tx, func(effectTx pgx.Tx) error {
			return c.applyEventOnce(ctx, effectTx, row, event)
		})
		if errors.Is(applyErr, errInvalidV2EventBinding) {
			return markV2EventDeadLettered(ctx, tx, row.ID, "Invalid v2 invocation binding")
		}
		if applyErr != nil {
			return c.retryEvent(ctx, tx, row, event.RawInput, applyErr)
		}

		return markV2EventCompleted(ctx, tx, row.ID)
	})
	return claimed, err
}

func markV2EventCompleted(ctx context.Context, tx pgx.Tx, eventID uuid.UUID) error {
	_, err := tx.Exec(ctx, `
		UPDATE public.agent_events
		SET status = 'Completed', completed_at = clock_timestamp(),
		    updated_at = clock_timestamp(), attempts = attempts + 1, last_error = NULL,
		    claimed_by = NULL, lease_expires_at = NULL
		WHERE id = $1
	`, eventID)
	return err
}

func markV2EventDeadLettered(ctx context.Context, tx pgx.Tx, eventID uuid.UUID, reason string) error {
	_, err := tx.Exec(ctx, `
		UPDATE public.agent_events
		SET status = 'DeadLettered', last_error = $2,
		    attempts = attempts + 1, claimed_by = NULL, lease_expires_at = NULL,
		    updated_at = clock_timestamp()
		WHERE id = $1
	`, eventID, reason)
	return err
}

func (c *V2EventConsumer) retryEvent(ctx context.Context, tx pgx.Tx, row queuedV2Event, rawInput json.RawMessage, cause error) error {
	var pgErr *pgconn.PgError
	contended := errors.As(cause, &pgErr) && (pgErr.Code == "55P03" || pgErr.Code == "40P01")
	var exhausted bool
	err := tx.QueryRow(ctx, `
		UPDATE public.agent_events
		SET attempts = LEAST(attempts + 1, max_attempts), last_error = 'Could not apply v2 event',
		    status = CASE WHEN NOT $2 AND attempts + 1 >= max_attempts THEN 'DeadLettered' ELSE 'Pending' END,
		    available_at = clock_timestamp() + make_interval(secs => LEAST(60, power(2, LEAST(attempts, 6)))),
		    claimed_by = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
		WHERE id = $1
		RETURNING status = 'DeadLettered'
	`, row.ID, contended).Scan(&exhausted)
	if err != nil || !exhausted {
		return err
	}
	failErr := c.failUndeliverableEvent(ctx, tx, row, rawInput, "WorkflowFailed")
	if errors.Is(failErr, errInvalidV2EventBinding) {
		return nil
	}
	return failErr
}

// lockAndBindV2Event locks Workspace -> Commission -> committed v2 command, records
// processed_events atomically, and locks the bound active run/Service/Brief when eligible.
func (c *V2EventConsumer) lockAndBindV2Event(
	ctx context.Context,
	tx pgx.Tx,
	row queuedV2Event,
	rawInput json.RawMessage,
) (boundV2Run, v2EventRunInput, bool, error) {
	if row.Deployment == nil || *row.Deployment != c.deployment || row.FixtureGeneration == nil || len(rawInput) == 0 {
		return boundV2Run{}, v2EventRunInput{}, false, errInvalidV2EventBinding
	}

	var ws workspacePolicyDefaults
	err := tx.QueryRow(ctx, `
		SELECT currency, default_policy_included_revisions, default_policy_extra_revision_price, default_policy_terms
		FROM public.workspaces
		WHERE id = $1
		FOR SHARE
	`, row.WorkspaceID).Scan(&ws.currency, &ws.includedRevisions, &ws.extraRevision, &ws.policyTerms)
	if errors.Is(err, pgx.ErrNoRows) {
		return boundV2Run{}, v2EventRunInput{}, false, errInvalidV2EventBinding
	}
	if err != nil {
		return boundV2Run{}, v2EventRunInput{}, false, err
	}

	comm, err := lockCommission(ctx, tx, row.CommissionID, &row.WorkspaceID)
	if errors.Is(err, ErrNotFound) {
		return boundV2Run{}, v2EventRunInput{}, false, errInvalidV2EventBinding
	}
	if err != nil {
		return boundV2Run{}, v2EventRunInput{}, false, err
	}

	// Verify exact committed v2 CommissionAgent invocation and exact ordered RunInput equality.
	var committedInputRaw json.RawMessage
	err = tx.QueryRow(ctx, `
		SELECT cmd.payload -> 'input'
		FROM public.agent_commands cmd
		WHERE cmd.id = $1
		  AND cmd.command_type = 'AnalyzeCommission'
		  AND cmd.schema_version = 2
		  AND cmd.persisted_mode = 'CommissionAgent'
		  AND cmd.run_id = $2
		  AND cmd.commission_id = $3
		  AND cmd.workspace_id = $4
		  AND cmd.deployment = $5
		  AND cmd.fixture_generation = $6
		  AND cmd.payload = jsonb_build_object('schemaVersion', 2, 'commandId', cmd.id, 'input', $7::jsonb)
	`, row.CommandID, row.RunID, row.CommissionID, row.WorkspaceID,
		c.deployment, *row.FixtureGeneration, rawInput).Scan(&committedInputRaw)
	if errors.Is(err, pgx.ErrNoRows) {
		return boundV2Run{}, v2EventRunInput{}, false, errInvalidV2EventBinding
	}
	if err != nil {
		return boundV2Run{}, v2EventRunInput{}, false, err
	}

	// Deduplicate atomically inside the business effects transaction.
	marker, err := tx.Exec(ctx, `
		INSERT INTO public.processed_events (event_id, event_type, commission_id, run_id)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (event_id) DO NOTHING
	`, row.ID, row.Type, row.CommissionID, row.RunID)
	if err != nil || marker.RowsAffected() == 0 || comm.status != "Open" {
		return boundV2Run{}, v2EventRunInput{}, false, err
	}

	var committedInput v2EventRunInput
	if json.Unmarshal(committedInputRaw, &committedInput) != nil || !validV2RunInputBounds(committedInput) {
		return boundV2Run{}, v2EventRunInput{}, false, nil
	}

	bound, current, err := lockCurrentV2Run(ctx, tx, row.RunID, committedInput, ws)
	bound.deployment = c.deployment
	bound.fixtureGeneration = *row.FixtureGeneration
	if err == nil && current && bound.staleInput {
		// A terminal event settles an otherwise current run even if its inputs changed.
		// Started and tool activity still have no effect on stale work.
		switch row.Type {
		case clarificationEvent, completedEvent, failedEvent:
			err = failV2Analysis(ctx, tx, row.RunID, "StaleInput")
		}
		return boundV2Run{}, committedInput, false, err
	}
	return bound, committedInput, current, err
}

func (c *V2EventConsumer) failUndeliverableEvent(
	ctx context.Context,
	tx pgx.Tx,
	row queuedV2Event,
	rawInput json.RawMessage,
	code string,
) error {
	switch row.Type {
	case clarificationEvent, completedEvent, failedEvent:
	default:
		// Start or ToolCall failures do not fail the Analysis Run.
		return nil
	}
	bound, _, current, err := c.lockAndBindV2Event(ctx, tx, row, rawInput)
	if err != nil || !current {
		return err
	}
	if bound.runStatus != "Queued" && bound.runStatus != "Running" {
		return nil
	}
	return failV2Analysis(ctx, tx, row.RunID, code)
}

func (c *V2EventConsumer) applyEventOnce(ctx context.Context, tx pgx.Tx, row queuedV2Event, event decodedV2Event) error {
	bound, _, current, err := c.lockAndBindV2Event(ctx, tx, row, event.RawInput)
	if err != nil || !current {
		return err
	}

	switch event.Type {
	case startedEvent:
		if bound.runStatus == "Queued" {
			return updateRunStatus(ctx, tx, event.Input.RunID, "Running")
		}
		return nil
	case toolCallEvent:
		return recordV2ToolCall(ctx, tx, event)
	case clarificationEvent:
		return applyV2Clarification(ctx, tx, event)
	case completedEvent:
		return applyV2Completed(ctx, tx, bound, event)
	case failedEvent:
		return failV2Analysis(ctx, tx, event.Input.RunID, event.Failure.Code)
	default:
		return nil
	}
}

func matchesV2ServicePolicy(input v2EventRunInput) bool {
	for _, ref := range input.SelectedSources {
		if ref.Kind == "ServicePolicy" && (ref.ID != input.ServiceID || ref.Revision == nil || *ref.Revision != input.ServiceRevision) {
			return false
		}
	}
	return true
}

// currentV2DraftAndReplies checks mutable input under the caller's Commission lock.
func currentV2DraftAndReplies(ctx context.Context, tx pgx.Tx, input v2EventRunInput) (bool, error) {
	current := true
	for _, reply := range input.Replies {
		var matched bool
		err := tx.QueryRow(ctx, `
			SELECT true FROM public.clarifications
			WHERE id = $1 AND commission_id = $2 AND status = 'Answered' AND reply_revision = $3
		`, reply.ClarificationID, input.CommissionID, int32(reply.ReplyRevision)).Scan(&matched)
		if errors.Is(err, pgx.ErrNoRows) {
			current = false
			break
		}
		if err != nil {
			return false, err
		}
	}
	if len(input.Replies) == 0 {
		// A Bypassed round still permits a fresh subsequent run.
		err := tx.QueryRow(ctx, `
			SELECT NOT EXISTS (
				SELECT 1 FROM public.clarifications
				WHERE commission_id = $1 AND status IN ('Pending', 'Answered')
			)
		`, input.CommissionID).Scan(&current)
		if err != nil {
			return false, err
		}
	}

	if input.DraftRevision != nil {
		var revision int32
		err := tx.QueryRow(ctx, `SELECT revision FROM public.drafts WHERE commission_id = $1`, input.CommissionID).Scan(&revision)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && revision != int32(*input.DraftRevision)) {
			current = false
		} else if err != nil {
			return false, err
		}
	}
	return current, nil
}

func lockCurrentV2Run(
	ctx context.Context,
	tx pgx.Tx,
	runID uuid.UUID,
	input v2EventRunInput,
	ws workspacePolicyDefaults,
) (boundV2Run, bool, error) {
	var (
		runStatus       string
		briefID         uuid.UUID
		staleInput      bool
		policySource    *string
		svcIncludedRev  *int64
		svcExtraRev     *int64
		svcPolicyTerms  *string
		milestoneLabels []string
	)
	err := tx.QueryRow(ctx, `
		SELECT run.status, b.id, b.version <> $4 OR (
			CASE WHEN s.authoring_schema_version = 2 THEN (
				SELECT csb.active_service_revision
				FROM public.commission_service_bases csb
				WHERE csb.commission_id = c.id AND csb.workspace_id = c.workspace_id AND csb.service_id = s.id
				FOR SHARE
			) ELSE s.revision END
		) IS DISTINCT FROM $6,
		       s.policy_source, s.policy_included_revisions, s.policy_extra_revision_price,
		       s.policy_terms, s.default_milestone_labels
		FROM public.agent_runs run
		JOIN public.commissions c ON c.id = run.commission_id AND c.workspace_id = run.workspace_id
		JOIN public.services s ON s.id = c.service_id AND s.workspace_id = c.workspace_id
		JOIN public.briefs b ON b.commission_id = c.id
		WHERE run.id = $1
		  AND run.commission_id = $2
		  AND run.workspace_id = $3
		  AND NOT run.invalidated
		  AND run.status IN ('Queued', 'Running')
		  AND run.brief_version = $4
		  AND s.id = $5
		  AND run.id = (SELECT id FROM public.agent_runs WHERE commission_id = $2 `+latestRunOrder+`)
		FOR SHARE OF run, s, b
	`, runID, input.CommissionID, input.WorkspaceID, int32(input.BriefVersion), input.ServiceID, int64(input.ServiceRevision)).Scan(
		&runStatus, &briefID, &staleInput, &policySource, &svcIncludedRev, &svcExtraRev, &svcPolicyTerms, &milestoneLabels,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return boundV2Run{}, false, nil
	}
	if err != nil {
		return boundV2Run{}, false, err
	}

	// Verify exact Brief and ServicePolicy references in selectedSources.
	var briefSourceCount int
	for _, ref := range input.SelectedSources {
		if ref.Kind == "Brief" {
			briefSourceCount++
			if ref.ID != briefID || ref.Revision == nil || int64(*ref.Revision) != int64(input.BriefVersion) {
				return boundV2Run{}, false, nil
			}
		}
	}
	if briefSourceCount != 1 || !matchesV2ServicePolicy(input) || (len(input.Replies) > 0 && input.AutonomousRoundAvailable) {
		return boundV2Run{}, false, nil
	}

	current, err := currentV2DraftAndReplies(ctx, tx, input)
	if err != nil {
		return boundV2Run{}, false, err
	}
	staleInput = staleInput || !current

	bound := boundV2Run{
		runStatus:                runStatus,
		briefID:                  briefID,
		staleInput:               staleInput,
		workspaceCurrency:        ws.currency,
		policyIncludedRevisions:  ws.includedRevisions,
		policyExtraRevisionPrice: ws.extraRevision,
		policyTerms:              ws.policyTerms,
		defaultMilestoneLabels:   milestoneLabels,
	}
	bound.hasLegacyServicePolicy = policySource != nil
	if policySource != nil && *policySource == "serviceSpecific" {
		if svcIncludedRev != nil {
			bound.policyIncludedRevisions = *svcIncludedRev
		}
		bound.policyExtraRevisionPrice = svcExtraRev
		if svcPolicyTerms != nil {
			bound.policyTerms = *svcPolicyTerms
		}
	}
	return bound, true, nil
}

func recordV2ToolCall(ctx context.Context, tx pgx.Tx, event decodedV2Event) error {
	summaryObj := map[string]any{"kind": event.ToolCall.Summary.Kind}
	if event.ToolCall.Summary.RecordCount != nil {
		summaryObj["recordCount"] = int64(*event.ToolCall.Summary.RecordCount)
	}
	summaryJSON, err := json.Marshal(summaryObj)
	if err != nil {
		return err
	}
	warnings := event.ToolCall.Warnings
	if warnings == nil {
		warnings = []string{}
	}
	warningsJSON, err := json.Marshal(warnings)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO public.agent_v2_tool_calls (
			id, run_id, command_id, schema_version, sequence, tool, origin,
			status, duration_ms, summary, warnings, recorded_at
		)
		SELECT $1, $2, $3, 2, COALESCE(max(sequence), 0) + 1, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10
		FROM public.agent_v2_tool_calls
		WHERE run_id = $2
		ON CONFLICT (id) DO NOTHING
	`, event.ID, event.Input.RunID, event.CommandID, event.ToolCall.Tool, event.ToolCall.Origin,
		event.ToolCall.Status, int64(event.ToolCall.DurationMS), summaryJSON, warningsJSON, event.OccurredAt)
	return err
}

func applyV2Clarification(ctx context.Context, tx pgx.Tx, event decodedV2Event) error {
	if !event.Input.AutonomousRoundAvailable || len(event.Input.Replies) > 0 || len(event.Clarification.Questions) == 0 {
		return failV2Analysis(ctx, tx, event.Input.RunID, "InvalidStructuredOutput")
	}

	seenIDs := make(map[uuid.UUID]bool, len(event.Clarification.Questions))
	sanitized := make([]v2Question, 0, len(event.Clarification.Questions))
	for _, q := range event.Clarification.Questions {
		trimmed := strings.TrimSpace(q.Text)
		if seenIDs[q.QuestionID] || !permittedEvidenceText(trimmed) {
			return failV2Analysis(ctx, tx, event.Input.RunID, "InvalidStructuredOutput")
		}
		seenIDs[q.QuestionID] = true
		sanitized = append(sanitized, v2Question{QuestionID: q.QuestionID, Text: trimmed})
	}

	// Recheck live business eligibility: at most one autonomous round per Commission,
	// and never interrupt a Commission where the Designer already created a Draft or Proposal.
	var blocked bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM public.clarifications WHERE commission_id = $1)
		    OR EXISTS (SELECT 1 FROM public.drafts WHERE commission_id = $1)
		    OR EXISTS (SELECT 1 FROM public.proposal_versions WHERE commission_id = $1)
	`, event.Input.CommissionID).Scan(&blocked); err != nil {
		return err
	}
	if blocked {
		return failV2Analysis(ctx, tx, event.Input.RunID, "StaleInput")
	}

	questionsJSON, err := json.Marshal(sanitized)
	if err != nil {
		return err
	}
	written, err := tx.Exec(ctx, `
		INSERT INTO public.clarifications (id, commission_id, run_id, status, questions)
		VALUES ($1, $2, $3, 'Pending', $4::jsonb)
		ON CONFLICT DO NOTHING
	`, uuid.New(), event.Input.CommissionID, event.Input.RunID, questionsJSON)
	if err != nil {
		return err
	}
	if written.RowsAffected() == 0 {
		return failV2Analysis(ctx, tx, event.Input.RunID, "StaleInput")
	}
	return updateRunStatus(ctx, tx, event.Input.RunID, "WaitingClarification")
}

type briefEvidenceSnapshot struct {
	found              bool
	preferredDeadline  *string
	budgetAmount       *int64
	budgetCurrency     *string
	descriptionBlockID uuid.UUID
	descriptionPassage string
}

func loadBriefEvidenceSnapshot(ctx context.Context, tx pgx.Tx, briefID uuid.UUID, revision int32) (briefEvidenceSnapshot, error) {
	var snap briefEvidenceSnapshot
	err := tx.QueryRow(ctx, `
		SELECT to_char(preferred_deadline, 'YYYY-MM-DD'), budget_amount, budget_currency,
		       description_block_id, description_passage
		FROM public.brief_evidence_revisions
		WHERE brief_id = $1 AND revision = $2
	`, briefID, revision).Scan(
		&snap.preferredDeadline, &snap.budgetAmount, &snap.budgetCurrency,
		&snap.descriptionBlockID, &snap.descriptionPassage,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return briefEvidenceSnapshot{}, nil
	}
	if err != nil {
		return briefEvidenceSnapshot{}, err
	}
	snap.found = true
	return snap, nil
}

func applyV2Completed(
	ctx context.Context,
	tx pgx.Tx,
	bound boundV2Run,
	event decodedV2Event,
) error {
	terms, ok, err := validateAndBuildV2DraftTerms(ctx, tx, bound, event)
	if err != nil {
		return err
	}
	if !ok {
		return failV2Analysis(ctx, tx, event.Input.RunID, "InvalidStructuredOutput")
	}

	var hasDraftOrProposal bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM public.drafts WHERE commission_id = $1)
		    OR EXISTS (SELECT 1 FROM public.proposal_versions WHERE commission_id = $1)
	`, event.Input.CommissionID).Scan(&hasDraftOrProposal); err != nil {
		return err
	}
	if !hasDraftOrProposal && event.Input.DraftRevision == nil {
		if _, err := tx.Exec(ctx, `
			INSERT INTO public.drafts (commission_id, revision, terms, validity_hours, ai_snapshot, ai_snapshot_run_id)
			VALUES ($1, 1, $2, $3, $4::jsonb, $5)
		`, event.Input.CommissionID, terms, defaultValidityHours, event.RawPayload, event.Input.RunID); err != nil {
			return err
		}
	}

	_, err = tx.Exec(ctx, `
		UPDATE public.agent_runs
		SET status = 'Completed', candidate_recommendation = $2::jsonb, updated_at = clock_timestamp()
		WHERE id = $1
	`, event.Input.RunID, event.RawPayload)
	return err
}

type v2CitationVerifier struct {
	tx               pgx.Tx
	bound            boundV2Run
	input            v2EventRunInput
	commandID        uuid.UUID
	briefSnap        briefEvidenceSnapshot
	quoteRef         *v2EventSourceRef
	quoteSnapshots   map[uuid.UUID]*pricing.AuthorizedQuoteResult
	scheduleSnap     *scheduling.AuthorizedScheduleResult
	hasServicePolicy bool
	replyRevisions   map[uuid.UUID]int32
	replyAnswers     map[uuid.UUID][]map[string]json.RawMessage
}

func (v *v2CitationVerifier) loadReplyAnswers(ctx context.Context, clarificationID uuid.UUID) ([]map[string]json.RawMessage, error) {
	if v.replyAnswers == nil {
		v.replyAnswers = make(map[uuid.UUID][]map[string]json.RawMessage, len(v.replyRevisions))
	}
	if cached, ok := v.replyAnswers[clarificationID]; ok {
		return cached, nil
	}
	var rawAnswers json.RawMessage
	err := v.tx.QueryRow(ctx, `
		SELECT answers FROM public.clarifications
		WHERE id = $1 AND commission_id = $2 AND status = 'Answered' AND reply_revision = $3
	`, clarificationID, v.input.CommissionID, v.replyRevisions[clarificationID]).Scan(&rawAnswers)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var answers []map[string]json.RawMessage
	if err := json.Unmarshal(rawAnswers, &answers); err != nil {
		return nil, nil
	}
	v.replyAnswers[clarificationID] = answers
	return answers, nil
}

func (v *v2CitationVerifier) verify(ctx context.Context, citation v2Citation) (bool, error) {
	switch citation.Source.Kind {
	case "Brief":
		if citation.Source.ID != v.bound.briefID || citation.Source.Revision == nil ||
			int64(*citation.Source.Revision) != int64(v.input.BriefVersion) || !v.briefSnap.found {
			return false, nil
		}
		switch citation.Locator.Kind {
		case "Field":
			switch citation.Locator.Pointer {
			case "/preferredDeadline":
				return v.briefSnap.preferredDeadline != nil, nil
			case "/budget":
				return v.briefSnap.budgetAmount != nil &&
					*v.briefSnap.budgetAmount >= 0 &&
					*v.briefSnap.budgetAmount <= v2MaxSafeJSONInteger &&
					v.briefSnap.budgetCurrency != nil, nil
			case "/description":
				return permittedEvidenceText(v.briefSnap.descriptionPassage), nil
			default:
				return false, nil
			}
		case "Block":
			if citation.Locator.BlockID == nil || *citation.Locator.BlockID != v.briefSnap.descriptionBlockID {
				return false, nil
			}
			if !permittedEvidenceText(v.briefSnap.descriptionPassage) || !permittedEvidenceText(citation.Locator.Quote) {
				return false, nil
			}
			return strings.Contains(v.briefSnap.descriptionPassage, citation.Locator.Quote), nil
		default:
			return false, nil
		}

	case "ServicePolicy":
		if !v.hasServicePolicy || citation.Source.ID != v.input.ServiceID || citation.Source.Revision == nil ||
			int64(*citation.Source.Revision) != int64(v.input.ServiceRevision) {
			return false, nil
		}
		if citation.Locator.Kind != "Field" {
			return false, nil
		}
		switch citation.Locator.Pointer {
		case "/includedRevisions":
			return v.bound.policyIncludedRevisions >= 0, nil
		case "/extraRevisionPrice":
			return v.bound.policyExtraRevisionPrice != nil && *v.bound.policyExtraRevisionPrice >= 0, nil
		case "/terms":
			return permittedEvidenceText(v.bound.policyTerms), nil
		default:
			return false, nil
		}

	case "ClarificationReply":
		rev, ok := v.replyRevisions[citation.Source.ID]
		if !ok || citation.Source.Revision == nil || int64(*citation.Source.Revision) != int64(rev) {
			return false, nil
		}
		if citation.Locator.Kind != "Field" {
			return false, nil
		}
		idx, fieldKey, ok := parseClarificationAnswerPointer(citation.Locator.Pointer)
		if !ok {
			return false, nil
		}
		answers, err := v.loadReplyAnswers(ctx, citation.Source.ID)
		if err != nil {
			return false, err
		}
		if idx < 0 || idx >= len(answers) {
			return false, nil
		}
		rawVal, exists := answers[idx][fieldKey]
		if !exists {
			return false, nil
		}
		var text string
		if err := json.Unmarshal(rawVal, &text); err != nil {
			return false, nil
		}
		return permittedEvidenceText(text), nil

	case pricing.RefKindQuoteCalculation:
		if citation.Source.Revision != nil || citation.Locator.Kind != "CalculationLine" ||
			(v.quoteRef != nil && citation.Source.ID != v.quoteRef.ID) {
			return false, nil
		}
		quote, err := v.loadQuoteSnapshot(ctx, citation.Source.ID)
		return quote != nil && quote.HasWorkerCalculationLine(citation.Locator.Pointer), err

	case scheduling.RefKindScheduleCalculation:
		if v.scheduleSnap == nil ||
			citation.Source.Revision != nil ||
			citation.Source.ID != v.scheduleSnap.CalculationID ||
			citation.Locator.Kind != "CalculationLine" {
			return false, nil
		}
		return v.scheduleSnap.HasCalculationLine(citation.Locator.Pointer), nil

	default:
		// File, RequestFormField, AddOn,
		// DesignerInstruction, and InternalNote remain rejected until verified.
		return false, nil
	}
}

func loadAuthorizedScheduleSnapshot(
	ctx context.Context,
	tx pgx.Tx,
	bound boundV2Run,
	event decodedV2Event,
	scheduleID uuid.UUID,
	briefSnap briefEvidenceSnapshot,
) (*scheduling.AuthorizedScheduleResult, bool, error) {
	if scheduleID == uuid.Nil || !briefSnap.found {
		return nil, false, nil
	}

	var rawSnapshot []byte
	err := tx.QueryRow(ctx, `
		SELECT rsc.snapshot
		FROM public.run_schedule_calculations rsc
		JOIN public.agent_commands cmd
		  ON cmd.id = rsc.command_id
		 AND cmd.schema_version = rsc.schema_version
		WHERE rsc.id = $1
		  AND rsc.command_id = $2
		  AND rsc.schema_version = 2
		  AND cmd.command_type = 'AnalyzeCommission'
		  AND cmd.persisted_mode = 'CommissionAgent'
		  AND cmd.run_id = $3
		  AND cmd.commission_id = $4
		  AND cmd.workspace_id = $5
		  AND cmd.deployment = $6
		  AND cmd.fixture_generation = $7
		  AND cmd.payload = jsonb_build_object('schemaVersion', 2, 'commandId', cmd.id, 'input', $8::jsonb)
	`, scheduleID, event.CommandID, event.Input.RunID, event.Input.CommissionID, event.Input.WorkspaceID,
		bound.deployment, bound.fixtureGeneration, event.RawInput).Scan(&rawSnapshot)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}

	var snap scheduling.AuthorizedScheduleResult
	if err := decodeStrictJSONValue(rawSnapshot, &snap); err != nil {
		return nil, false, nil
	}
	if !validAuthorizedScheduleSnapshot(&snap, scheduleID, event.Input, briefSnap) {
		return nil, false, nil
	}
	return &snap, true, nil
}

func validAuthorizedScheduleSnapshot(
	snap *scheduling.AuthorizedScheduleResult,
	scheduleID uuid.UUID,
	input v2EventRunInput,
	briefSnap briefEvidenceSnapshot,
) bool {
	if snap.Path != scheduling.PathAuthorizedSchedule ||
		snap.CalculationID != scheduleID ||
		snap.ScheduleRef.Kind != scheduling.RefKindScheduleCalculation ||
		snap.ScheduleRef.ID != scheduleID ||
		snap.CommissionID != input.CommissionID ||
		snap.Commitment != scheduling.CommitmentScheduleEvaluationOnly ||
		snap.ProposalMutated || snap.HoldMutated || snap.ProjectMutated ||
		!snap.SnapshotImmutable || !snap.RedactedForCommissionOnly {
		return false
	}
	if snap.Turnaround.ProjectionOrigin != scheduling.ProjectionOriginProposedStart ||
		snap.Dates.AgreementDates != nil ||
		snap.Dates.ProposedStartDate == nil || *snap.Dates.ProposedStartDate == "" ||
		*snap.Dates.ProposedStartDate != snap.Turnaround.ProjectionStartDate ||
		snap.Dates.ProjectedDeliveryDate == "" ||
		snap.Dates.ProjectedDeliveryDate != snap.Turnaround.ProjectedDeliveryDate ||
		snap.Turnaround.EstimatedTurnaroundWorkingDays < 1 ||
		snap.Turnaround.CountedWorkingDays != snap.Turnaround.EstimatedTurnaroundWorkingDays ||
		snap.Turnaround.PartialWorkingDaysCount != int64(len(snap.Turnaround.PartialWorkingDates)) ||
		snap.Capacity.PeakCount < 1 || len(snap.Capacity.BusiestDates) == 0 || len(snap.Capacity.DailyBreakdown) == 0 {
		return false
	}
	if !optionalInt64MatchesJSONInt(snap.DraftRevision, input.DraftRevision) {
		return false
	}
	if !optionalStringEqual(snap.Dates.ClientPreferredDeadline, briefSnap.preferredDeadline) {
		return false
	}
	if snap.QuoteRef != nil && (snap.QuoteRef.Kind != scheduling.RefKindQuoteCalculation || snap.QuoteRef.ID == uuid.Nil) {
		return false
	}
	return true
}

func optionalInt64MatchesJSONInt(a *int64, b *jsonInt) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == int64(*b)
}

func optionalStringEqual(a, b *string) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

func validateAndBuildV2DraftTerms(
	ctx context.Context,
	tx pgx.Tx,
	bound boundV2Run,
	event decodedV2Event,
) (DraftTerms, bool, error) {
	input := event.Input
	result := event.Completed

	hasServicePolicy := false
	for _, ref := range input.SelectedSources {
		if ref.Kind == "ServicePolicy" && ref.ID == input.ServiceID && ref.Revision != nil && int64(*ref.Revision) == int64(input.ServiceRevision) {
			hasServicePolicy = true
			break
		}
	}
	replyRevisions := make(map[uuid.UUID]int32, len(input.Replies))
	for _, reply := range input.Replies {
		replyRevisions[reply.ClarificationID] = int32(reply.ReplyRevision)
	}

	briefSnap, err := loadBriefEvidenceSnapshot(ctx, tx, bound.briefID, int32(input.BriefVersion))
	if err != nil {
		return DraftTerms{}, false, err
	}

	var scheduleSnap *scheduling.AuthorizedScheduleResult
	if result.ScheduleRef != nil {
		if result.ScheduleRef.Kind != scheduling.RefKindScheduleCalculation ||
			result.ScheduleRef.Revision != nil ||
			result.ScheduleRef.ID == uuid.Nil {
			return DraftTerms{}, false, nil
		}
		var ok bool
		scheduleSnap, ok, err = loadAuthorizedScheduleSnapshot(
			ctx, tx, bound, event, result.ScheduleRef.ID, briefSnap,
		)
		if err != nil {
			return DraftTerms{}, false, err
		}
		if !ok {
			return DraftTerms{}, false, nil
		}
	}

	verifier := &v2CitationVerifier{
		tx:               tx,
		bound:            bound,
		input:            input,
		commandID:        event.CommandID,
		briefSnap:        briefSnap,
		quoteRef:         result.QuoteRef,
		scheduleSnap:     scheduleSnap,
		hasServicePolicy: bound.hasLegacyServicePolicy && hasServicePolicy,
		replyRevisions:   replyRevisions,
	}
	if ref := result.QuoteRef; ref != nil {
		if ref.Kind != pricing.RefKindQuoteCalculation || ref.Revision != nil {
			return DraftTerms{}, false, nil
		}
		quote, err := verifier.loadQuoteSnapshot(ctx, ref.ID)
		if err != nil || quote == nil {
			return DraftTerms{}, false, err
		}
	}

	for _, finding := range result.Findings {
		if !permittedEvidenceText(finding.Text) {
			return DraftTerms{}, false, nil
		}
		if (finding.Kind == "Fact" || finding.Kind == "Calculation") && len(finding.Citations) == 0 {
			return DraftTerms{}, false, nil
		}
		for _, citation := range finding.Citations {
			validCitation, err := verifier.verify(ctx, citation)
			if err != nil {
				return DraftTerms{}, false, err
			}
			if !validCitation {
				return DraftTerms{}, false, nil
			}
		}
	}

	for _, u := range result.Unknowns {
		if !permittedEvidenceText(u.Description) {
			return DraftTerms{}, false, nil
		}
	}
	seenQuestions := make(map[uuid.UUID]bool, len(result.SuggestedQuestions))
	for _, q := range result.SuggestedQuestions {
		if seenQuestions[q.QuestionID] || !permittedEvidenceText(q.Text) {
			return DraftTerms{}, false, nil
		}
		seenQuestions[q.QuestionID] = true
	}

	orderedGroups, ok := topoSortChangeGroups(result.ChangeGroups)
	if !ok {
		return DraftTerms{}, false, nil
	}

	terms := DraftTerms{Currency: bound.workspaceCurrency}
	if bound.hasLegacyServicePolicy {
		terms.IncludedRevisions = &bound.policyIncludedRevisions
		terms.ExtraRevisionPrice = bound.policyExtraRevisionPrice
		if strings.TrimSpace(bound.policyTerms) != "" {
			terms.Terms = &bound.policyTerms
		}
	}
	if len(bound.defaultMilestoneLabels) > 0 {
		labels := slices.Clone(bound.defaultMilestoneLabels)
		terms.MilestoneLabels = &labels
	}

	// Apply validated changeGroups in topological dependency order.
	for _, group := range orderedGroups {
		if group.Terms.Summary != nil && !permittedEvidenceText(*group.Terms.Summary) {
			return DraftTerms{}, false, nil
		}
		if group.Terms.Scope != nil {
			if !permittedEvidenceText(group.Terms.Scope.Description) {
				return DraftTerms{}, false, nil
			}
			for _, item := range group.Terms.Scope.Deliverables {
				if !permittedEvidenceText(item) {
					return DraftTerms{}, false, nil
				}
			}
			exclusions := make([]string, 0, len(group.Terms.Scope.Exclusions))
			for _, item := range group.Terms.Scope.Exclusions {
				if !permittedEvidenceText(item) {
					return DraftTerms{}, false, nil
				}
				exclusions = append(exclusions, strings.TrimSpace(item))
			}
			desc := strings.TrimSpace(group.Terms.Scope.Description)
			if len(exclusions) > 0 {
				desc += "\nExclusions: " + strings.Join(exclusions, "; ")
			}
			terms.Scope = &desc
			deliverables := make([]string, len(group.Terms.Scope.Deliverables))
			for i, d := range group.Terms.Scope.Deliverables {
				deliverables[i] = strings.TrimSpace(d)
			}
			terms.Deliverables = &deliverables
		}
		if group.Terms.UsageRights != nil {
			if group.Terms.UsageRights.Terms != nil && !permittedEvidenceText(*group.Terms.UsageRights.Terms) {
				return DraftTerms{}, false, nil
			}
			if group.Terms.UsageRights.Kind == "Personal" || group.Terms.UsageRights.Kind == "Commercial" {
				kind := group.Terms.UsageRights.Kind
				terms.UsageRights = &kind
			} else {
				terms.UsageRights = nil
			}
			if group.Terms.UsageRights.Terms != nil {
				urTerms := strings.TrimSpace(*group.Terms.UsageRights.Terms)
				terms.UsageRightsTerms = &urTerms
			} else {
				terms.UsageRightsTerms = nil
			}
		}
	}

	if err := terms.validate(false); err != nil {
		return DraftTerms{}, false, nil
	}
	return terms, true, nil
}

func parseClarificationAnswerPointer(pointer string) (idx int, fieldKey string, ok bool) {
	if !strings.HasPrefix(pointer, "/answers/") {
		return 0, "", false
	}
	rest := strings.TrimPrefix(pointer, "/answers/")
	idxStr, suffix, found := strings.Cut(rest, "/")
	if !found || (suffix != "answer" && suffix != "text") {
		return 0, "", false
	}
	parsedIdx, err := strconv.Atoi(idxStr)
	if err != nil || parsedIdx < 0 || strconv.Itoa(parsedIdx) != idxStr {
		return 0, "", false
	}
	return parsedIdx, suffix, true
}

func topoSortChangeGroups(groups []v2ChangeGroup) ([]v2ChangeGroup, bool) {
	if len(groups) == 0 {
		return nil, true
	}
	byID := make(map[uuid.UUID]int, len(groups))
	for i, g := range groups {
		if _, dup := byID[g.ChangeGroupID]; dup {
			return nil, false
		}
		byID[g.ChangeGroupID] = i
	}

	// 0 = unvisited, 1 = visiting, 2 = visited
	state := make([]uint8, len(groups))
	ordered := make([]v2ChangeGroup, 0, len(groups))
	var visit func(idx int) bool
	visit = func(idx int) bool {
		switch state[idx] {
		case 1:
			return false
		case 2:
			return true
		}
		state[idx] = 1
		for _, depID := range groups[idx].DependsOn {
			depIdx, exists := byID[depID]
			if !exists || depIdx == idx {
				return false
			}
			if !visit(depIdx) {
				return false
			}
		}
		state[idx] = 2
		ordered = append(ordered, groups[idx])
		return true
	}
	for i := range groups {
		if !visit(i) {
			return nil, false
		}
	}
	return ordered, true
}

func failV2Analysis(ctx context.Context, tx pgx.Tx, runID uuid.UUID, code string) error {
	spec, ok := v2FailureSpecs[code]
	if !ok {
		code = "WorkflowFailed"
		spec = v2FailureSpecs[code]
	}
	_, err := tx.Exec(ctx, `
		UPDATE public.agent_runs
		SET status = 'Failed', failure_code = $2, failure_message = $3, updated_at = clock_timestamp()
		WHERE id = $1
	`, runID, code, spec.safeMessage)
	return err
}

// ReadV2Analysis returns safe status, safe tool activity, validated recommendation,
// and safe failure metadata for the latest committed v2 Analysis Run on a Commission.
// Legacy v1 runs are excluded.
func (s *Store) ReadV2Analysis(ctx context.Context, workspaceID, commissionID uuid.UUID) (V2AgentRun, error) {
	var (
		run            V2AgentRun
		toolCallsJSON  json.RawMessage
		recommendation json.RawMessage
		failureCode    *string
		failureMessage *string
	)
	err := s.pool.QueryRow(ctx, `
		SELECT run.id, run.commission_id, run.status, run.invalidated,
		       COALESCE((
			       SELECT jsonb_agg(jsonb_build_object(
				       'eventId', t.id,
				       'sequence', t.sequence,
				       'tool', t.tool,
				       'origin', t.origin,
				       'status', t.status,
				       'durationMs', t.duration_ms,
				       'summary', t.summary,
				       'warnings', t.warnings,
				       'recordedAt', t.recorded_at
			       ) ORDER BY t.recorded_at, t.sequence)
			       FROM public.agent_v2_tool_calls t
			       WHERE t.run_id = run.id
		       ), '[]'::jsonb),
		       CASE WHEN NOT run.invalidated THEN run.candidate_recommendation END,
		       run.failure_code, run.failure_message
		FROM public.commissions c
		JOIN LATERAL (
			SELECT r.id, r.commission_id, r.status, r.invalidated,
			       r.candidate_recommendation, r.failure_code, r.failure_message
			FROM public.agent_runs r
			WHERE r.commission_id = c.id
			  AND r.workspace_id = c.workspace_id
			  AND EXISTS (
				  SELECT 1 FROM public.agent_commands cmd
				  WHERE cmd.run_id = r.id
				    AND cmd.commission_id = r.commission_id
				    AND cmd.workspace_id = r.workspace_id
				    AND cmd.schema_version = 2
				    AND cmd.command_type = 'AnalyzeCommission'
			  )
			ORDER BY r.created_at DESC, r.id DESC
			LIMIT 1
		) run ON TRUE
		WHERE c.id = $1 AND c.workspace_id = $2
	`, commissionID, workspaceID).Scan(
		&run.ID, &run.CommissionID, &run.Status, &run.Invalidated,
		&toolCallsJSON, &recommendation, &failureCode, &failureMessage,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return V2AgentRun{}, ErrNotFound
	}
	if err != nil {
		return V2AgentRun{}, err
	}

	if err := json.Unmarshal(toolCallsJSON, &run.ToolCalls); err != nil {
		return V2AgentRun{}, fmt.Errorf("decoding v2 tool activity: %w", err)
	}
	if run.ToolCalls == nil {
		run.ToolCalls = []V2ToolCallActivity{}
	}
	for i := range run.ToolCalls {
		if run.ToolCalls[i].Warnings == nil {
			run.ToolCalls[i].Warnings = []string{}
		}
	}
	if len(recommendation) > 0 {
		run.Recommendation = recommendation
	}
	if failureCode != nil {
		spec, ok := v2FailureSpecs[*failureCode]
		msg := ""
		if failureMessage != nil {
			msg = *failureMessage
		} else if ok {
			msg = spec.safeMessage
		}
		run.Failure = &V2RunFailure{
			Code:        *failureCode,
			SafeMessage: msg,
			Retryable:   spec.retryable,
		}
	}
	return run, nil
}
