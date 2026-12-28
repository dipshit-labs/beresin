package commission

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/santhosh-tekuri/jsonschema/v6"
)

const (
	startedEvent       = "CommissionAnalysisStarted"
	toolCallEvent      = "CommissionToolCallRecorded"
	clarificationEvent = "CommissionClarificationNeeded"
	completedEvent     = "CommissionAnalysisCompleted"
	failedEvent        = "CommissionAnalysisFailed"
)

var eventTypes = []string{startedEvent, toolCallEvent, clarificationEvent, completedEvent, failedEvent}

type EventConsumer struct {
	pool    *pgxpool.Pool
	schemas map[string]*jsonschema.Schema
}

type localSchemasOnly struct{}

func (localSchemasOnly) Load(url string) (any, error) {
	return nil, fmt.Errorf("missing local message schema %s", url)
}

// NewEventConsumer compiles the canonical message schemas without fetching remote references.
func NewEventConsumer(pool *pgxpool.Pool, schemas fs.FS) (*EventConsumer, error) {
	const base = "https://schemas.beresin.example/messaging/v1/"
	compiler := jsonschema.NewCompiler()
	compiler.AssertFormat()
	compiler.UseLoader(localSchemasOnly{})
	files, err := fs.Glob(schemas, "*.schema.json")
	if err != nil {
		return nil, err
	}
	for _, name := range files {
		data, err := fs.ReadFile(schemas, name)
		if err != nil {
			return nil, err
		}
		document, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
		if err != nil {
			return nil, fmt.Errorf("reading schema %s: %w", name, err)
		}
		if err := compiler.AddResource(base+name, document); err != nil {
			return nil, err
		}
	}
	consumer := &EventConsumer{pool: pool, schemas: make(map[string]*jsonschema.Schema, len(eventTypes))}
	for _, eventType := range eventTypes {
		schema, err := compiler.Compile(base + eventType + ".schema.json")
		if err != nil {
			return nil, fmt.Errorf("compiling schema for %s: %w", eventType, err)
		}
		consumer.schemas[eventType] = schema
	}
	return consumer, nil
}

type queuedEvent struct {
	ID        uuid.UUID
	Type      string
	Version   int
	CommandID uuid.UUID
	analysisScope
	Payload    json.RawMessage
	OccurredAt time.Time
}

// jsonInt decodes any JSON number representing an exact 64-bit integer, matching JSON Schema's integer type.
type jsonInt int64

func (n *jsonInt) UnmarshalJSON(data []byte) error {
	value, err := parseJSONInt(data)
	if err != nil {
		return err
	}
	*n = jsonInt(value)
	return nil
}

func parseJSONInt(data []byte) (int64, error) {
	s := strings.TrimSpace(string(data))
	if s == "" || (s[0] != '-' && (s[0] < '0' || s[0] > '9')) {
		return 0, errors.New("expected JSON integer")
	}
	if value, err := strconv.ParseInt(s, 10, 64); err == nil {
		return value, nil
	}
	neg := false
	if s[0] == '-' {
		neg = true
		s = s[1:]
	}
	mantissa, expPart, hasExp := strings.Cut(s, "e")
	if !hasExp {
		mantissa, expPart, hasExp = strings.Cut(s, "E")
	}
	intPart, fracPart, _ := strings.Cut(mantissa, ".")
	digits := strings.TrimLeft(intPart+fracPart, "0")
	if digits == "" {
		return 0, nil
	}
	var exp int64
	if hasExp {
		parsedExp, err := strconv.ParseInt(expPart, 10, 32)
		if err != nil {
			return 0, errors.New("JSON integer exponent out of range")
		}
		exp = parsedExp
	}
	trimmed := strings.TrimRight(digits, "0")
	shift := exp - int64(len(fracPart)) + int64(len(digits)-len(trimmed))
	if shift < 0 || shift > 19 || int64(len(trimmed))+shift > 19 {
		return 0, errors.New("expected 64-bit JSON integer")
	}
	var b strings.Builder
	if neg {
		b.WriteByte('-')
	}
	b.WriteString(trimmed)
	for range shift {
		b.WriteByte('0')
	}
	return strconv.ParseInt(b.String(), 10, 64)
}

type jsonTime struct {
	time.Time
	Present bool
}

func (t *jsonTime) UnmarshalJSON(data []byte) error {
	var s string
	if err := json.Unmarshal(data, &s); err != nil {
		return err
	}
	parsed, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		parsed, err = time.Parse(time.RFC3339Nano, strings.ToUpper(s))
	}
	if err != nil {
		return err
	}
	t.Time = parsed
	t.Present = true
	return nil
}

func sameMicrosecond(a, b time.Time) bool {
	return a.Truncate(time.Microsecond).Equal(b) || a.Round(time.Microsecond).Equal(b)
}

type eventEnvelope struct {
	ID            uuid.UUID `json:"eventId"`
	Type          string    `json:"type"`
	SchemaVersion jsonInt   `json:"schemaVersion"`
	CommandID     uuid.UUID `json:"commandId"`
	analysisScope
	OccurredAt jsonTime `json:"occurredAt"`
}

type analysisEvent struct {
	eventEnvelope
	CommandType     string     `json:"commandType"`
	BriefVersion    jsonInt    `json:"briefVersion"`
	ClarificationID *uuid.UUID `json:"clarificationId"`
	ReplyRevision   *jsonInt   `json:"replyRevision"`

	ToolCallID    uuid.UUID       `json:"toolCallId"`
	ToolName      string          `json:"toolName"`
	ToolStatus    string          `json:"status"`
	DurationMS    jsonInt         `json:"durationMs"`
	InputSummary  json.RawMessage `json:"inputSummary"`
	OutputSummary json.RawMessage `json:"outputSummary"`
	WarningCodes  json.RawMessage `json:"warningCodes"`

	Questions json.RawMessage `json:"questions"`
	analysisResult
	Failure struct{ Code string } `json:"failure"`
}

func (e analysisEvent) reply() (replyReference, bool) {
	if e.ReplyRevision == nil {
		return replyReference{ClarificationID: e.ClarificationID}, true
	}
	if *e.ReplyRevision < 0 || *e.ReplyRevision > math.MaxInt32 {
		return replyReference{}, false
	}
	rev := int32(*e.ReplyRevision)
	return replyReference{ClarificationID: e.ClarificationID, ReplyRevision: &rev}, true
}

func (c *EventConsumer) decode(row queuedEvent) (event analysisEvent, matchingEnvelope, valid bool) {
	var env eventEnvelope
	if json.Unmarshal(row.Payload, &env) != nil {
		return event, false, false
	}
	matchingEnvelope = env.ID == row.ID && env.Type == row.Type && int64(env.SchemaVersion) == int64(row.Version) &&
		env.CommandID == row.CommandID && env.analysisScope == row.analysisScope &&
		env.OccurredAt.Present && sameMicrosecond(env.OccurredAt.Time, row.OccurredAt)
	if !matchingEnvelope {
		return event, false, false
	}
	schema := c.schemas[row.Type]
	value, err := jsonschema.UnmarshalJSON(bytes.NewReader(row.Payload))
	if err != nil || schema == nil || schema.Validate(value) != nil {
		return event, true, false
	}
	if json.Unmarshal(row.Payload, &event) != nil {
		return event, true, false
	}
	if event.BriefVersion < 1 || event.BriefVersion > math.MaxInt32 {
		return event, true, false
	}
	if _, ok := event.reply(); !ok {
		return event, true, false
	}
	return event, true, true
}

// ConsumeNext claims one available event. The row lock lasts until its durable
// effect, processed marker and queue completion commit together.
func (c *EventConsumer) ConsumeNext(ctx context.Context) (bool, error) {
	var claimed bool
	err := pgx.BeginFunc(ctx, c.pool, func(tx pgx.Tx) error {
		var row queuedEvent
		err := tx.QueryRow(ctx, `
			SELECT id, event_type, schema_version, command_id, run_id, commission_id, workspace_id, payload, occurred_at
			FROM public.agent_events
			WHERE schema_version = 1
			  AND (status = 'Pending' OR (status = 'Claimed' AND lease_expires_at <= statement_timestamp()))
			  AND available_at <= statement_timestamp()
			ORDER BY occurred_at, created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
		`).Scan(&row.ID, &row.Type, &row.Version, &row.CommandID, &row.RunID, &row.CommissionID, &row.WorkspaceID,
			&row.Payload, &row.OccurredAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		claimed = true
		// Leave enough time to persist backoff if a Commission writer holds its lock.
		if _, err := tx.Exec(ctx, `SET LOCAL lock_timeout = '750ms'`); err != nil {
			return err
		}
		event, matchingEnvelope, valid := c.decode(row)
		if !valid {
			if matchingEnvelope {
				err := pgx.BeginFunc(ctx, tx, func(effectTx pgx.Tx) error {
					return failUndeliverableEvent(ctx, effectTx, row, "InvalidRecommendation")
				})
				if err != nil {
					return retryEvent(ctx, tx, row, err)
				}
			}
			_, err := tx.Exec(ctx, `
				UPDATE public.agent_events SET status = 'DeadLettered', last_error = 'Invalid event payload',
				    attempts = attempts + 1, claimed_by = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
				WHERE id = $1
			`, row.ID)
			return err
		}
		// Roll back partial effects on failure while retaining the claim to schedule the retry.
		applyErr := pgx.BeginFunc(ctx, tx, func(effectTx pgx.Tx) error {
			return applyEventOnce(ctx, effectTx, event)
		})
		if applyErr != nil {
			return retryEvent(ctx, tx, row, applyErr)
		}
		_, err = tx.Exec(ctx, `
			UPDATE public.agent_events SET status = 'Completed', completed_at = clock_timestamp(),
			    updated_at = clock_timestamp(), attempts = attempts + 1, last_error = NULL,
			    claimed_by = NULL, lease_expires_at = NULL WHERE id = $1
		`, row.ID)
		return err
	})
	return claimed, err
}

func retryEvent(ctx context.Context, tx pgx.Tx, row queuedEvent, cause error) error {
	var pgErr *pgconn.PgError
	contended := errors.As(cause, &pgErr) && (pgErr.Code == "55P03" || pgErr.Code == "40P01")
	// Lock contention must neither strand the run nor block unrelated queue rows.
	var exhausted bool
	err := tx.QueryRow(ctx, `
		UPDATE public.agent_events SET attempts = LEAST(attempts + 1, max_attempts), last_error = 'Could not apply event',
		    status = CASE WHEN NOT $2 AND attempts + 1 >= max_attempts THEN 'DeadLettered' ELSE 'Pending' END,
		    available_at = clock_timestamp() + make_interval(secs => LEAST(60, power(2, LEAST(attempts, 6)))),
		    claimed_by = NULL, lease_expires_at = NULL, updated_at = clock_timestamp()
		WHERE id = $1 RETURNING status = 'DeadLettered'
	`, row.ID, contended).Scan(&exhausted)
	if err != nil || !exhausted {
		return err
	}
	return failUndeliverableEvent(ctx, tx, row, "WorkflowFailed")
}

func failUndeliverableEvent(ctx context.Context, tx pgx.Tx, row queuedEvent, code string) error {
	switch row.Type {
	case clarificationEvent, completedEvent, failedEvent:
		c, err := lockCommission(ctx, tx, row.CommissionID, &row.WorkspaceID)
		if errors.Is(err, ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		marker, err := tx.Exec(ctx, `
			INSERT INTO processed_events (event_id, event_type, commission_id, run_id)
			VALUES ($1, $2, $3, $4) ON CONFLICT (event_id) DO NOTHING
		`, row.ID, row.Type, row.CommissionID, row.RunID)
		if err != nil || marker.RowsAffected() == 0 || c.status != "Open" {
			return err
		}
		status, current, err := currentCommandInput(ctx, tx, row)
		if err != nil || !current || (status != "Queued" && status != "Running") {
			return err
		}
		return failAnalysis(ctx, tx, row.RunID, code)
	default:
		// A Start or Tool Call can fail independently of the run's outcome.
		return nil
	}
}

func applyEventOnce(ctx context.Context, tx pgx.Tx, event analysisEvent) error {
	c, err := lockCommission(ctx, tx, event.CommissionID, &event.WorkspaceID)
	if errors.Is(err, ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	marker, err := tx.Exec(ctx, `
		INSERT INTO processed_events (event_id, event_type, commission_id, run_id)
		VALUES ($1, $2, $3, $4) ON CONFLICT (event_id) DO NOTHING
	`, event.ID, event.Type, event.CommissionID, event.RunID)
	if err != nil || marker.RowsAffected() == 0 || c.status != "Open" {
		return err
	}
	status, current, err := currentEventInput(ctx, tx, event)
	if err != nil || !current {
		return err
	}
	if event.Type == toolCallEvent {
		return recordToolCall(ctx, tx, event)
	}
	if status != "Queued" && status != "Running" {
		return nil
	}
	switch event.Type {
	case startedEvent:
		return updateRunStatus(ctx, tx, event.RunID, "Running")
	case clarificationEvent:
		return recordClarification(ctx, tx, event)
	case completedEvent:
		return completeAnalysis(ctx, tx, event)
	case failedEvent:
		return failAnalysis(ctx, tx, event.RunID, event.Failure.Code)
	}
	return nil
}

func currentCommandInput(ctx context.Context, tx pgx.Tx, row queuedEvent) (string, bool, error) {
	var command commandPayload
	var input replyReference
	var status, commandType string
	var briefVersion int
	err := tx.QueryRow(ctx, `
		SELECT run.status, run.brief_version, run.clarification_id, run.reply_revision, cmd.command_type, cmd.payload
		FROM agent_runs run
		JOIN agent_commands cmd ON cmd.id = $4 AND cmd.run_id = run.id
		 AND cmd.commission_id = run.commission_id AND cmd.workspace_id = run.workspace_id
		 AND cmd.schema_version = 1
		JOIN briefs b ON b.commission_id = run.commission_id AND b.version = run.brief_version
		WHERE run.id = $1 AND run.commission_id = $2 AND run.workspace_id = $3 AND NOT run.invalidated
		  AND run.id = (SELECT id FROM agent_runs WHERE commission_id = $2 `+latestRunOrder+`)
	`, row.RunID, row.CommissionID, row.WorkspaceID, row.CommandID).
		Scan(&status, &briefVersion, &input.ClarificationID, &input.ReplyRevision, &commandType, &command)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	if commandType == "AnalyzeCommission" && command.BriefVersion != briefVersion {
		return "", false, nil
	}
	return status, input.matches(command.replyReference), nil
}

func currentEventInput(ctx context.Context, tx pgx.Tx, event analysisEvent) (string, bool, error) {
	eventInput, ok := event.reply()
	if !ok {
		return "", false, nil
	}
	var command commandPayload
	var input replyReference
	var status string
	err := tx.QueryRow(ctx, `
		SELECT run.status, run.clarification_id, run.reply_revision, cmd.payload
		FROM agent_runs run
		JOIN agent_commands cmd ON cmd.run_id = run.id AND cmd.commission_id = run.commission_id AND cmd.workspace_id = run.workspace_id
		 AND cmd.schema_version = 1
		JOIN briefs b ON b.commission_id = run.commission_id
		WHERE run.id = $1 AND run.commission_id = $2 AND run.workspace_id = $3
		  AND run.brief_version = $4 AND b.version = $4 AND NOT run.invalidated
		  AND cmd.id = $5 AND cmd.command_type = $6
		  AND run.id = (SELECT id FROM agent_runs WHERE commission_id = $2 `+latestRunOrder+`)
	`, event.RunID, event.CommissionID, event.WorkspaceID, int64(event.BriefVersion), event.CommandID, event.CommandType).
		Scan(&status, &input.ClarificationID, &input.ReplyRevision, &command)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	if event.Type == clarificationEvent {
		// In this event clarificationId identifies the proposed round, not a saved reply.
		eventInput.ClarificationID = nil
	}
	// A call from the pre-reply command still belongs to the same run's activity log.
	return status, command.matches(eventInput) && (event.Type == toolCallEvent || input.matches(eventInput)), nil
}

func updateRunStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, status string) error {
	_, err := tx.Exec(ctx, `UPDATE agent_runs SET status = $2, updated_at = clock_timestamp() WHERE id = $1`, id, status)
	return err
}

func recordToolCall(ctx context.Context, tx pgx.Tx, event analysisEvent) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO agent_tool_calls (id, run_id, sequence, tool_name, status, duration_ms, input_summary, output_summary, warning_codes, recorded_at)
		SELECT $1, $2, COALESCE(max(sequence), 0) + 1, $3, $4, $5, $6, $7, $8, $9
		FROM agent_tool_calls WHERE run_id = $2
		ON CONFLICT (id) DO NOTHING
	`, event.ToolCallID, event.RunID, event.ToolName, event.ToolStatus, int64(event.DurationMS), event.InputSummary,
		event.OutputSummary, event.WarningCodes, event.OccurredAt.Time)
	return err
}

func recordClarification(ctx context.Context, tx pgx.Tx, event analysisEvent) error {
	var questions []struct {
		ID       uuid.UUID `json:"questionId"`
		Question string    `json:"question"`
	}
	if err := json.Unmarshal(event.Questions, &questions); err != nil {
		return err
	}
	seen := make(map[uuid.UUID]bool, len(questions))
	for _, question := range questions {
		if seen[question.ID] || strings.TrimSpace(question.Question) == "" {
			return failAnalysis(ctx, tx, event.RunID, "InvalidRecommendation")
		}
		seen[question.ID] = true
	}
	written, err := tx.Exec(ctx, `
		INSERT INTO clarifications (id, commission_id, run_id, questions)
		VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING
	`, event.ClarificationID, event.CommissionID, event.RunID, event.Questions)
	if err != nil {
		return err
	}
	if written.RowsAffected() == 0 {
		return failAnalysis(ctx, tx, event.RunID, "InvalidRecommendation")
	}
	return updateRunStatus(ctx, tx, event.RunID, "WaitingClarification")
}

func completeAnalysis(ctx context.Context, tx pgx.Tx, event analysisEvent) error {
	result := event.analysisResult
	terms, err := result.terms()
	if err != nil {
		return failAnalysis(ctx, tx, event.RunID, "InvalidRecommendation")
	}
	var hasDraft bool
	var currency string
	err = tx.QueryRow(ctx, `
		SELECT EXISTS (SELECT 1 FROM drafts WHERE commission_id = $1), currency FROM workspaces WHERE id = $2
	`, event.CommissionID, event.WorkspaceID).Scan(&hasDraft, &currency)
	if err != nil {
		return err
	}
	if hasDraft {
		_, err = tx.Exec(ctx, `
			UPDATE agent_runs SET status = 'Completed', candidate_recommendation = $2, updated_at = clock_timestamp()
			WHERE id = $1
		`, event.RunID, result)
		return err
	}
	if terms.Currency != currency {
		return failAnalysis(ctx, tx, event.RunID, "InvalidRecommendation")
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO drafts (commission_id, terms, ai_snapshot, ai_snapshot_run_id) VALUES ($1, $2, $3, $4)
	`, event.CommissionID, terms, result, event.RunID); err != nil {
		return err
	}
	return updateRunStatus(ctx, tx, event.RunID, "Completed")
}

func failAnalysis(ctx context.Context, tx pgx.Tx, id uuid.UUID, code string) error {
	messages := map[string]string{
		"InputUnavailable":      "The analysis input is no longer available.",
		"DataUnavailable":       "The Commission data could not be read.",
		"ModelUnavailable":      "The Commission Agent is temporarily unavailable.",
		"ToolFailed":            "An analysis tool could not finish.",
		"InvalidRecommendation": "The analysis returned an invalid recommendation.",
		"WorkflowFailed":        "The analysis could not finish.",
	}
	_, err := tx.Exec(ctx, `
		UPDATE agent_runs SET status = 'Failed', failure_code = $2, failure_message = $3, updated_at = clock_timestamp()
		WHERE id = $1
	`, id, code, messages[code])
	return err
}
