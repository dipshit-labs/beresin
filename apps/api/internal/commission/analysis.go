package commission

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

var (
	errAnalysisActive         = &Conflict{"analysis_active", "Wait for the analysis or reply to or bypass pending Clarification."}
	errNoPendingClarification = &Conflict{"clarification_not_pending", "This Commission has no matching pending Clarification."}
	errCandidateUnavailable   = &Conflict{"recommendation_unavailable", "Reload the latest analysis before applying a recommendation."}
	errCandidateCurrency      = &Conflict{"recommendation_currency_mismatch", "Rerun analysis in the current Workspace currency or edit the Draft."}
)

type replyReference struct {
	ClarificationID *uuid.UUID `json:"clarificationId,omitempty"`
	ReplyRevision   *int32     `json:"replyRevision,omitempty"`
}

func (r replyReference) matches(other replyReference) bool {
	if r.ClarificationID == nil || other.ClarificationID == nil {
		return r.ClarificationID == nil && other.ClarificationID == nil && r.ReplyRevision == nil && other.ReplyRevision == nil
	}
	return *r.ClarificationID == *other.ClarificationID && r.ReplyRevision != nil &&
		other.ReplyRevision != nil && *r.ReplyRevision == *other.ReplyRevision
}

type analysisScope struct {
	RunID        uuid.UUID `json:"runId"`
	CommissionID uuid.UUID `json:"commissionId"`
	WorkspaceID  uuid.UUID `json:"workspaceId"`
}

type commandPayload struct {
	Type          string    `json:"type"`
	SchemaVersion int       `json:"schemaVersion"`
	ID            uuid.UUID `json:"commandId"`
	analysisScope
	BriefVersion int `json:"briefVersion,omitempty"`
	replyReference
}

func enqueueCommand(ctx context.Context, tx pgx.Tx, scope analysisScope, kind string, briefVersion int, reply replyReference) error {
	command := commandPayload{kind, 1, uuid.New(), scope, briefVersion, reply}
	_, err := tx.Exec(ctx, `
		INSERT INTO public.agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
		VALUES ($1, $2, $3, $4, $5, $6)
	`, command.ID, kind, scope.RunID, scope.CommissionID, scope.WorkspaceID, command)
	return err
}

func enqueueAnalysis(ctx context.Context, tx pgx.Tx, commissionID, workspaceID uuid.UUID, briefVersion int,
	reply replyReference) (uuid.UUID, error) {
	runID := uuid.New()
	if _, err := tx.Exec(ctx, `
		INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, clarification_id, reply_revision, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())
	`, runID, commissionID, workspaceID, briefVersion, reply.ClarificationID, reply.ReplyRevision); err != nil {
		return uuid.Nil, err
	}
	return runID, enqueueCommand(ctx, tx, analysisScope{runID, commissionID, workspaceID}, "AnalyzeCommission", briefVersion, reply)
}

type AgentRun struct {
	RunSummary
	ToolCalls json.RawMessage `json:"toolCalls"`
	Candidate json.RawMessage `json:"candidate,omitempty"`
	Failure   json.RawMessage `json:"failure,omitempty"`
}

const legacyCandidateRun = `NOT EXISTS (
	SELECT 1 FROM public.agent_commands cmd
	WHERE cmd.run_id = run.id AND cmd.schema_version = 2
)`

func (s *Store) ReadAnalysis(ctx context.Context, workspaceID, id uuid.UUID) (AgentRun, error) {
	var run AgentRun
	err := s.pool.QueryRow(ctx, `
		SELECT run.id, run.status, run.invalidated,
			COALESCE((SELECT jsonb_agg(jsonb_build_object(
			    'toolCallId', t.id, 'toolName', t.tool_name, 'status', t.status, 'durationMs', t.duration_ms,
			    'inputSummary', t.input_summary, 'outputSummary', t.output_summary, 'warningCodes', t.warning_codes
			) ORDER BY t.recorded_at, t.sequence) FROM agent_tool_calls t WHERE t.run_id = run.id), '[]'::jsonb),
			CASE WHEN NOT run.invalidated AND `+legacyCandidateRun+`
			     THEN run.candidate_recommendation || jsonb_build_object('runId', run.id) END,
			CASE WHEN run.failure_code IS NOT NULL THEN jsonb_build_object('code', run.failure_code, 'message', run.failure_message) END
		FROM commissions c
	`+latestRunJoin+`
		WHERE c.id = $1 AND c.workspace_id = $2
	`, id, workspaceID).Scan(&run.ID, &run.Status, &run.Invalidated, &run.ToolCalls, &run.Candidate, &run.Failure)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrNotFound
	}
	return run, err
}

func (s *Store) RerunAnalysis(ctx context.Context, workspaceID, id uuid.UUID) (AgentRun, error) {
	var run AgentRun
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		c, err := lockCommission(ctx, tx, id, &workspaceID)
		if err != nil {
			return err
		}
		if c.status != "Open" {
			return errNotOpen
		}
		var status string
		var invalidated bool
		err = tx.QueryRow(ctx, `
			SELECT status, invalidated FROM agent_runs WHERE commission_id = $1 `+latestRunOrder, id).Scan(&status, &invalidated)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if !invalidated && (status == "Queued" || status == "Running" || status == "WaitingClarification") {
			return errAnalysisActive
		}
		var briefVersion int
		var reply replyReference
		var clarificationStatus *string
		err = tx.QueryRow(ctx, `
			SELECT b.version, cl.status,
			       CASE WHEN cl.status = 'Answered' THEN cl.id END,
			       CASE WHEN cl.status = 'Answered' THEN cl.reply_revision END
			FROM briefs b LEFT JOIN clarifications cl ON cl.commission_id = b.commission_id
			WHERE b.commission_id = $1
		`, id).Scan(&briefVersion, &clarificationStatus, &reply.ClarificationID, &reply.ReplyRevision)
		if err != nil {
			return err
		}
		if clarificationStatus != nil && *clarificationStatus == "Pending" {
			return errAnalysisActive
		}
		if err := invalidateAnalysis(ctx, tx, id); err != nil {
			return err
		}
		runID, err := enqueueAnalysis(ctx, tx, id, workspaceID, briefVersion, reply)
		run = AgentRun{RunSummary: RunSummary{ID: runID, Status: "Queued"}, ToolCalls: json.RawMessage("[]")}
		return err
	})
	return run, err
}

func (s *Store) BypassClarification(ctx context.Context, workspaceID, id uuid.UUID) (json.RawMessage, error) {
	var result json.RawMessage
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		c, err := lockCommission(ctx, tx, id, &workspaceID)
		if err != nil {
			return err
		}
		if c.status != "Open" {
			return errNotOpen
		}
		clarification, err := readClarification(ctx, tx, id)
		if err != nil {
			return err
		}
		if clarification == nil {
			return errNoPendingClarification
		}
		bypassed, err := bypassPendingClarification(ctx, tx, id)
		if err != nil {
			return err
		}
		if !bypassed {
			return errNoPendingClarification
		}
		if err := invalidateAnalysis(ctx, tx, id); err != nil {
			return err
		}
		result, err = readClarification(ctx, tx, id)
		return err
	})
	return result, err
}

type ClarificationAnswer struct {
	QuestionID uuid.UUID `json:"questionId"`
	Answer     string    `json:"answer"`
}

func (s *Store) ReplyToClarification(ctx context.Context, guest GuestAccess, clarificationID uuid.UUID, answers []ClarificationAnswer) (json.RawMessage, error) {
	id := guest.CommissionID
	if len(answers) == 0 {
		return nil, &InvalidField{"/answers", "provide at least one answer"}
	}
	var result json.RawMessage
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		c, err := lockGuestCommission(ctx, tx, guest)
		if err != nil {
			return err
		}
		if c.status != "Open" {
			return errNotOpen
		}
		var runID uuid.UUID
		var questions []struct {
			ID uuid.UUID `json:"questionId"`
		}
		err = tx.QueryRow(ctx, `
			SELECT cl.run_id, cl.questions FROM clarifications cl JOIN agent_runs run ON run.id = cl.run_id
			WHERE cl.id = $1 AND cl.commission_id = $2 AND cl.status = 'Pending' AND NOT run.invalidated
			  AND run.status = 'WaitingClarification'
			  AND NOT EXISTS (
				  SELECT 1 FROM public.agent_commands cmd
				  WHERE cmd.run_id = run.id AND cmd.schema_version = 2
			  )
		`, clarificationID, id).Scan(&runID, &questions)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNoPendingClarification
		}
		if err != nil {
			return err
		}
		remaining := make(map[uuid.UUID]bool, len(questions))
		for _, q := range questions {
			remaining[q.ID] = true
		}
		for _, a := range answers {
			if !remaining[a.QuestionID] || strings.TrimSpace(a.Answer) == "" {
				return &InvalidField{"/answers", "each nonempty answer must reference a distinct question in this Clarification"}
			}
			delete(remaining, a.QuestionID)
		}
		var revision int32
		err = tx.QueryRow(ctx, `
			UPDATE clarifications SET status = 'Answered', answered_at = clock_timestamp(), answers = $2,
			    reply_revision = reply_revision + 1 WHERE id = $1 RETURNING reply_revision
		`, clarificationID, answers).Scan(&revision)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `
			UPDATE agent_runs SET status = 'Queued', clarification_id = $2, reply_revision = $3, updated_at = clock_timestamp()
			WHERE id = $1
		`, runID, clarificationID, revision); err != nil {
			return err
		}
		if err := enqueueCommand(ctx, tx, analysisScope{runID, id, c.workspaceID}, "ResumeCommissionAnalysis", 0,
			replyReference{&clarificationID, &revision}); err != nil {
			return err
		}
		result, err = readClarification(ctx, tx, id)
		return err
	})
	return result, err
}
