package commission_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/auth"
	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
)

type v2ConsumerHarness struct {
	v2ProducerHarness
	consumer *commission.V2EventConsumer
	store    *commission.Store
}

func newV2ConsumerHarness(t *testing.T) v2ConsumerHarness {
	t.Helper()
	base := newV2ProducerHarness(t)
	// Mirror reconcile-roles.sql append-only grant on agent_v2_tool_calls.
	_, err := base.iso.Pool.Exec(t.Context(), `REVOKE UPDATE, DELETE ON public.agent_v2_tool_calls FROM beresin_api`)
	require.NoError(t, err)
	consumer, err := commission.NewV2EventConsumer(base.apiPool, os.DirFS(base.v2Schemas), base.deployment)
	require.NoError(t, err)
	return v2ConsumerHarness{
		v2ProducerHarness: base,
		consumer:          consumer,
		store:             commission.NewStore(base.apiPool, nil),
	}
}

func (h v2ConsumerHarness) commitInitial(t *testing.T, g seededV2BusinessGraph, autonomousRound bool, includePolicy bool) commission.CommittedV2AnalysisRun {
	t.Helper()
	sources := []commission.SourceRef{
		{Kind: "Brief", ID: g.briefID, Revision: revPtr(g.briefVersion)},
	}
	if includePolicy {
		sources = append(sources, commission.SourceRef{Kind: "ServicePolicy", ID: g.serviceID, Revision: revPtr(1)})
	}
	committed, err := h.producer.CommitInitialRun(t.Context(), commission.InitialV2AnalysisInput{
		Deployment:               h.deployment,
		FixtureGeneration:        h.generation,
		WorkspaceID:              g.workspaceID,
		CommissionID:             g.commissionID,
		BriefID:                  g.briefID,
		BriefVersion:             g.briefVersion,
		ServiceID:                g.serviceID,
		ServiceRevision:          1,
		SelectedSources:          sources,
		AutonomousRoundAvailable: autonomousRound,
	})
	require.NoError(t, err)
	return committed
}

func (h v2ConsumerHarness) briefBlockID(t *testing.T, briefID uuid.UUID, revision int64) uuid.UUID {
	t.Helper()
	var blockID uuid.UUID
	require.NoError(t, h.iso.Pool.QueryRow(t.Context(), `
		SELECT description_block_id FROM brief_evidence_revisions WHERE brief_id = $1 AND revision = $2
	`, briefID, revision).Scan(&blockID))
	return blockID
}

func extractRunInput(t *testing.T, commandPayload json.RawMessage) json.RawMessage {
	t.Helper()
	var parsed struct {
		Input json.RawMessage `json:"input"`
	}
	require.NoError(t, json.Unmarshal(commandPayload, &parsed))
	require.NotEmpty(t, parsed.Input)
	return parsed.Input
}

func buildV2EventPayload(
	t *testing.T,
	eventID uuid.UUID,
	commandID uuid.UUID,
	occurredAt string,
	rawInput json.RawMessage,
	eventType string,
	payload any,
) json.RawMessage {
	t.Helper()
	data, err := json.Marshal(map[string]any{
		"schemaVersion": 2,
		"eventId":       eventID,
		"commandId":     commandID,
		"occurredAt":    occurredAt,
		"input":         rawInput,
		"type":          eventType,
		"payload":       payload,
	})
	require.NoError(t, err)
	return data
}

func (h v2ConsumerHarness) publishV2Event(
	t *testing.T,
	committed commission.CommittedV2AnalysisRun,
	eventType string,
	occurredAt string,
	payload any,
) uuid.UUID {
	t.Helper()
	eventID := uuid.New()
	rawInput := extractRunInput(t, committed.Payload)
	eventBytes := buildV2EventPayload(t, eventID, committed.CommandID, occurredAt, rawInput, eventType, payload)
	_, err := h.agentPool.Exec(t.Context(), `
		INSERT INTO public.agent_events (
			id, event_type, schema_version, command_id, run_id, commission_id, workspace_id,
			deployment, fixture_generation, payload, occurred_at
		)
		VALUES ($1, $2, 2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::timestamptz)
	`, eventID, eventType, committed.CommandID, committed.RunID, committed.CommissionID, committed.WorkspaceID,
		committed.Deployment, committed.FixtureGeneration, eventBytes, occurredAt)
	require.NoError(t, err)
	return eventID
}

func (h v2ConsumerHarness) consumeExpectClaimed(t *testing.T) {
	t.Helper()
	claimed, err := h.consumer.ConsumeNext(t.Context())
	require.NoError(t, err)
	require.True(t, claimed)
}

func (h v2ConsumerHarness) consumeAll(t *testing.T) int {
	t.Helper()
	count := 0
	for {
		claimed, err := h.consumer.ConsumeNext(t.Context())
		require.NoError(t, err)
		if !claimed {
			return count
		}
		count++
	}
}

func validV2CompletedPayload(briefID, blockID, serviceID uuid.UUID) map[string]any {
	scopeGroupID := uuid.New()
	rightsGroupID := uuid.New()
	return map[string]any{
		"findings": []any{
			map[string]any{
				"kind": "Fact",
				"text": "The Client requested cocoa motif packaging artwork for Makassar exhibition bars.",
				"citations": []any{
					map[string]any{
						"source": map[string]any{"kind": "Brief", "id": briefID, "revision": 1},
						"locator": map[string]any{
							"kind":    "Block",
							"blockId": blockID,
							"quote":   v2BriefPassage,
						},
					},
					map[string]any{
						"source":  map[string]any{"kind": "Brief", "id": briefID, "revision": 1},
						"locator": map[string]any{"kind": "Field", "pointer": "/preferredDeadline"},
					},
				},
			},
			map[string]any{
				"kind": "Fact",
				"text": "Service policy covers the workspace default revision allowance.",
				"citations": []any{
					map[string]any{
						"source":  map[string]any{"kind": "ServicePolicy", "id": serviceID, "revision": 1},
						"locator": map[string]any{"kind": "Field", "pointer": "/includedRevisions"},
					},
				},
			},
		},
		"unknowns": []any{
			map[string]any{
				"topic":       "Scope",
				"description": "The exact chocolate bar box dimensions are not specified yet.",
			},
		},
		"suggestedQuestions": []any{
			map[string]any{
				"questionId": uuid.New(),
				"text":       "What are the exact dieline dimensions for the chocolate bar packaging?",
			},
		},
		"changeGroups": []any{
			map[string]any{
				"changeGroupId": scopeGroupID,
				"dependsOn":     []any{},
				"terms": map[string]any{
					"summary": "Exhibition packaging illustration scope",
					"scope": map[string]any{
						"description":  "Cocoa motif illustration for Makassar chocolate bar exhibition packaging.",
						"deliverables": []string{"Print-ready CMYK PDF", "High-res PNG preview"},
						"exclusions":   []string{"Physical printing and die-cut fabrication"},
					},
				},
			},
			map[string]any{
				"changeGroupId": rightsGroupID,
				"dependsOn":     []any{scopeGroupID},
				"terms": map[string]any{
					"usageRights": map[string]any{
						"kind":  "Commercial",
						"terms": "Commercial exhibition packaging print rights for one edition.",
					},
				},
			},
		},
	}
}

func TestV2EventConsumerConstructorValidation(t *testing.T) {
	t.Parallel()
	h := newV2ConsumerHarness(t)

	_, err := commission.NewV2EventConsumer(nil, os.DirFS(h.v2Schemas), h.deployment)
	require.Error(t, err)

	_, err = commission.NewV2EventConsumer(h.apiPool, nil, h.deployment)
	require.Error(t, err)

	_, err = commission.NewV2EventConsumer(h.apiPool, os.DirFS(h.v2Schemas), "")
	require.Error(t, err)

	_, err = commission.NewV2EventConsumer(h.apiPool, os.DirFS(h.v2Schemas), " "+h.deployment)
	require.Error(t, err)

	_, err = commission.NewV2EventConsumer(h.apiPool, os.DirFS(t.TempDir()), h.deployment)
	require.Error(t, err)
}

func TestV2EventConsumerAppliesLifecycleAndSafeActivity(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ConsumerHarness(t)
	g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-consumer-lifecycle", 1)
	other := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-consumer-other-ws", 1)

	// Set authoritative Service policy and milestone defaults to verify Go uses persisted values.
	_, err := h.iso.Pool.Exec(ctx, `
		UPDATE workspaces
		SET default_policy_included_revisions = 3,
		    default_policy_extra_revision_price = 85000,
		    default_policy_terms = 'Pembayaran 50 persen di muka sebelum sketsa final.'
		WHERE id = $1
	`, g.workspaceID)
	require.NoError(t, err)
	_, err = h.iso.Pool.Exec(ctx, `
		UPDATE services
		SET default_milestone_labels = '["Sketsa awal", "Pewarnaan final"]'::jsonb
		WHERE id = $1
	`, g.serviceID)
	require.NoError(t, err)
	var serviceRev int64
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT revision FROM services WHERE id = $1`, g.serviceID).Scan(&serviceRev))

	committed, err := h.producer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
		Deployment:        h.deployment,
		FixtureGeneration: h.generation,
		WorkspaceID:       g.workspaceID,
		CommissionID:      g.commissionID,
		BriefID:           g.briefID,
		BriefVersion:      1,
		ServiceID:         g.serviceID,
		ServiceRevision:   serviceRev,
		SelectedSources: []commission.SourceRef{
			{Kind: "Brief", ID: g.briefID, Revision: revPtr(1)},
			{Kind: "ServicePolicy", ID: g.serviceID, Revision: revPtr(serviceRev)},
		},
		AutonomousRoundAvailable: true,
	})
	require.NoError(t, err)
	blockID := h.briefBlockID(t, g.briefID, 1)

	// 1. Started -> Running.
	startedID := h.publishV2Event(t, committed, "CommissionAnalysisStarted", "2026-12-30T03:00:00Z", map[string]any{})
	h.consumeExpectClaimed(t)
	run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, committed.RunID, run.ID)
	require.Equal(t, "Running", run.Status)
	require.Empty(t, run.ToolCalls)
	require.Nil(t, run.Failure)

	// Foreign Workspace cannot read this Commission's v2 run.
	_, err = h.store.ReadV2Analysis(ctx, other.workspaceID, g.commissionID)
	require.ErrorIs(t, err, commission.ErrNotFound)

	// 2. ToolCallRecorded (Model Succeeded + Application Failed with warning).
	tool1ID := h.publishV2Event(t, committed, "CommissionToolCallRecorded", "2026-12-30T03:00:01Z", map[string]any{
		"tool":       "readBriefEvidence",
		"origin":     "Model",
		"status":     "Succeeded",
		"durationMs": 22,
		"summary":    map[string]any{"kind": "SourceRead", "recordCount": 1},
		"warnings":   []string{},
	})
	tool2ID := h.publishV2Event(t, committed, "CommissionToolCallRecorded", "2026-12-30T03:00:02Z", map[string]any{
		"tool":       "readBriefEvidence",
		"origin":     "Preload",
		"status":     "Failed",
		"durationMs": 9,
		"summary":    map[string]any{"kind": "NoResult"},
		"warnings":   []string{"BriefGap"},
	})
	require.Equal(t, 2, h.consumeAll(t))

	run, err = h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "Running", run.Status)
	require.Len(t, run.ToolCalls, 2)
	require.Equal(t, tool1ID, run.ToolCalls[0].EventID)
	require.Equal(t, "readBriefEvidence", run.ToolCalls[0].Tool)
	require.Equal(t, "Model", run.ToolCalls[0].Origin)
	require.Equal(t, "Succeeded", run.ToolCalls[0].Status)
	require.JSONEq(t, `{"kind":"SourceRead","recordCount":1}`, string(run.ToolCalls[0].Summary))
	require.Equal(t, tool2ID, run.ToolCalls[1].EventID)
	require.Equal(t, "Preload", run.ToolCalls[1].Origin)
	require.Equal(t, "Failed", run.ToolCalls[1].Status)
	require.Equal(t, []string{"BriefGap"}, run.ToolCalls[1].Warnings)

	// Confirm safe exposure contains no private queue metadata and v1 agent_tool_calls stayed empty.
	runJSON, err := json.Marshal(run)
	require.NoError(t, err)
	for _, forbidden := range []string{h.deployment, "fixtureGeneration", "persistedMode", "CommissionAgent"} {
		require.NotContains(t, string(runJSON), forbidden)
	}
	var v1ToolCount int
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT count(*) FROM agent_tool_calls`).Scan(&v1ToolCount))
	require.Zero(t, v1ToolCount)

	// 3. Completed -> creates first private Draft with authoritative Service/Workspace terms
	//    and validated changeGroups, without creating Proposals, Holds, Agreements, or Projects.
	completedPayload := validV2CompletedPayload(g.briefID, blockID, g.serviceID)
	// Update ServicePolicy citation revision to match serviceRev.
	findings := completedPayload["findings"].([]any)
	findings[1].(map[string]any)["citations"].([]any)[0].(map[string]any)["source"].(map[string]any)["revision"] = serviceRev
	completedID := h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2026-12-30T03:00:05Z", completedPayload)
	h.consumeExpectClaimed(t)

	run, err = h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "Completed", run.Status)
	require.NotEmpty(t, run.Recommendation)
	require.Nil(t, run.Failure)

	var (
		draftRev      int32
		draftTerms    commission.DraftTerms
		validityHours int32
		aiSnapshot    json.RawMessage
		snapshotRunID uuid.UUID
	)
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `
		SELECT revision, terms, validity_hours, ai_snapshot, ai_snapshot_run_id
		FROM drafts WHERE commission_id = $1
	`, g.commissionID).Scan(&draftRev, &draftTerms, &validityHours, &aiSnapshot, &snapshotRunID))
	require.Equal(t, int32(1), draftRev)
	require.Equal(t, int32(72), validityHours)
	require.Equal(t, committed.RunID, snapshotRunID)
	require.Equal(t, "IDR", draftTerms.Currency)
	require.Nil(t, draftTerms.Amount, "unverified price must not be invented")
	require.Nil(t, draftTerms.StartDate, "unverified dates must not be invented")
	require.Nil(t, draftTerms.DeliveryDate, "unverified dates must not be invented")
	require.NotNil(t, draftTerms.IncludedRevisions)
	require.Equal(t, int64(3), *draftTerms.IncludedRevisions)
	require.NotNil(t, draftTerms.ExtraRevisionPrice)
	require.Equal(t, int64(85000), *draftTerms.ExtraRevisionPrice)
	require.NotNil(t, draftTerms.Terms)
	require.Equal(t, "Pembayaran 50 persen di muka sebelum sketsa final.", *draftTerms.Terms)
	require.NotNil(t, draftTerms.MilestoneLabels)
	require.Equal(t, []string{"Sketsa awal", "Pewarnaan final"}, *draftTerms.MilestoneLabels)
	require.NotNil(t, draftTerms.Scope)
	require.Contains(t, *draftTerms.Scope, "Cocoa motif illustration")
	require.Contains(t, *draftTerms.Scope, "Physical printing and die-cut fabrication")
	require.NotNil(t, draftTerms.UsageRights)
	require.Equal(t, "Commercial", *draftTerms.UsageRights)
	require.NotEmpty(t, aiSnapshot)

	// Confirm zero autonomous Proposals, Holds, Agreements, Projects, or Clarifications.
	var counts [5]int
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `
		SELECT
			(SELECT count(*) FROM proposal_versions WHERE commission_id = $1),
			(SELECT count(*) FROM holds WHERE commission_id = $1),
			(SELECT count(*) FROM agreements WHERE commission_id = $1),
			(SELECT count(*) FROM projects WHERE commission_id = $1),
			(SELECT count(*) FROM clarifications WHERE commission_id = $1)
	`, g.commissionID).Scan(&counts[0], &counts[1], &counts[2], &counts[3], &counts[4]))
	require.Equal(t, [5]int{0, 0, 0, 0, 0}, counts)

	// All 4 events recorded in processed_events and marked Completed in agent_events.
	for _, eid := range []uuid.UUID{startedID, tool1ID, tool2ID, completedID} {
		var evStatus string
		var processed bool
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `
			SELECT status, EXISTS (SELECT 1 FROM processed_events WHERE event_id = $1)
			FROM agent_events WHERE id = $1
		`, eid).Scan(&evStatus, &processed))
		require.Equal(t, "Completed", evStatus)
		require.True(t, processed)
	}

	legacyRun, err := h.store.ReadAnalysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "Completed", legacyRun.Status)
	assert.Empty(t, legacyRun.Candidate)

	designerView, err := h.store.ReadDesignerCommission(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	var legacyDraft commission.Draft
	require.NoError(t, json.Unmarshal(designerView.Draft, &legacyDraft))
	require.Equal(t, draftRev, legacyDraft.Revision)
	require.Equal(t, draftTerms, legacyDraft.Terms)
	assert.Empty(t, legacyDraft.AISnapshot)

	_, err = h.store.ApplyRecommendation(ctx, g.workspaceID, g.commissionID, committed.RunID, draftRev)
	var conflict *commission.Conflict
	if assert.ErrorAs(t, err, &conflict) {
		assert.Equal(t, "recommendation_unavailable", conflict.Code)
	}

	manualScope := "Designer-edited illustration scope."
	legacyDraft.Terms.Scope = &manualScope
	saved, err := h.store.SaveDraft(ctx, g.workspaceID, g.commissionID, draftRev, legacyDraft.Terms, nil)
	require.NoError(t, err)
	require.Equal(t, draftRev+1, saved.Revision)
	require.Equal(t, &manualScope, saved.Terms.Scope)
	assert.Empty(t, saved.AISnapshot)
}

func TestV2EventConsumerClarificationAndTerminalProtection(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ConsumerHarness(t)
	g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-consumer-clarification", 1)
	committed := h.commitInitial(t, g, true, true)
	blockID := h.briefBlockID(t, g.briefID, 1)

	qID := uuid.New()
	h.publishV2Event(t, committed, "CommissionAnalysisStarted", "2026-12-30T03:10:00Z", map[string]any{})
	h.publishV2Event(t, committed, "CommissionClarificationNeeded", "2026-12-30T03:10:01Z", map[string]any{
		"questions": []any{
			map[string]any{"questionId": qID, "text": "Will the cocoa motif appear on paid exhibition ads?"},
		},
	})
	require.Equal(t, 2, h.consumeAll(t))

	run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "WaitingClarification", run.Status)

	var (
		clarificationID uuid.UUID
		clarStatus      string
		questionsJSON   json.RawMessage
	)
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `
		SELECT id, status, questions FROM clarifications WHERE commission_id = $1
	`, g.commissionID).Scan(&clarificationID, &clarStatus, &questionsJSON))
	require.Equal(t, "Pending", clarStatus)
	require.Contains(t, string(questionsJSON), qID.String())

	// Legacy v1 readers and ReplyToClarification must isolate v2-owned Clarifications:
	// - ReadDesignerCommission & ReadGuestCommission must omit v2 Clarifications.
	// - ReplyToClarification must reject the v2 Clarification without reopening the run
	//   or enqueueing a v1 ResumeCommissionAnalysis command.
	guestSessionHash := auth.HashToken("v2-clarification-guest-session")
	_, err = h.iso.Pool.Exec(ctx, `
		INSERT INTO guest_sessions (id, commission_id, token_hash, expires_at)
		VALUES ($1, $2, $3, now() + interval '1 hour')
	`, uuid.New(), g.commissionID, guestSessionHash)
	require.NoError(t, err)
	guestAccess := commission.GuestAccess{CommissionID: g.commissionID, SessionHash: guestSessionHash}

	guestView, err := h.store.ReadGuestCommission(ctx, guestAccess)
	require.NoError(t, err)
	require.Empty(t, guestView.Clarification, "legacy guest reader must isolate v2 Clarifications")

	designerView, err := h.store.ReadDesignerCommission(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Empty(t, designerView.Clarification, "legacy designer reader must isolate v2 Clarifications")

	_, err = h.store.ReplyToClarification(ctx, guestAccess, clarificationID, []commission.ClarificationAnswer{
		{QuestionID: qID, Answer: "Should be rejected by legacy v1 reply handler."},
	})
	var conflict *commission.Conflict
	require.ErrorAs(t, err, &conflict)
	require.Equal(t, "clarification_not_pending", conflict.Code)

	_, err = h.store.BypassClarification(ctx, g.workspaceID, g.commissionID)
	require.ErrorAs(t, err, &conflict)
	require.Equal(t, "clarification_not_pending", conflict.Code)

	var v1ResumeCount int
	var postRejectClarStatus string
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `
		SELECT (SELECT count(*) FROM agent_commands WHERE commission_id = $1 AND command_type = 'ResumeCommissionAnalysis'),
		       (SELECT status FROM clarifications WHERE id = $2)
	`, g.commissionID, clarificationID).Scan(&v1ResumeCount, &postRejectClarStatus))
	require.Zero(t, v1ResumeCount, "legacy reply on v2 Clarification must not enqueue v1 ResumeCommissionAnalysis")
	require.Equal(t, "Pending", postRejectClarStatus)
	run, err = h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "WaitingClarification", run.Status)
	require.False(t, run.Invalidated)

	// Late events arriving after terminal WaitingClarification (even with fresh eventIds)
	// must NOT reopen the run, add tool calls, create a second Clarification, or create a Draft.
	h.publishV2Event(t, committed, "CommissionAnalysisStarted", "2026-12-30T03:10:02Z", map[string]any{})
	h.publishV2Event(t, committed, "CommissionToolCallRecorded", "2026-12-30T03:10:03Z", map[string]any{
		"tool": "readBriefEvidence", "origin": "Model", "status": "Succeeded",
		"durationMs": 5, "summary": map[string]any{"kind": "SourceRead", "recordCount": 1}, "warnings": []string{},
	})
	h.publishV2Event(t, committed, "CommissionClarificationNeeded", "2026-12-30T03:10:04Z", map[string]any{
		"questions": []any{map[string]any{"questionId": uuid.New(), "text": "Duplicate round question?"}},
	})
	h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2026-12-30T03:10:05Z",
		validV2CompletedPayload(g.briefID, blockID, g.serviceID))
	h.publishV2Event(t, committed, "CommissionAnalysisFailed", "2026-12-30T03:10:06Z", map[string]any{
		"code": "WorkflowFailed", "safeMessage": "Analysis could not finish. You can continue manually.", "retryable": false,
	})
	require.Equal(t, 5, h.consumeAll(t))

	run, err = h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "WaitingClarification", run.Status)
	require.Empty(t, run.ToolCalls)
	require.Nil(t, run.Failure)
	var draftCount, clarCount int
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `
		SELECT (SELECT count(*) FROM drafts WHERE commission_id = $1),
		       (SELECT count(*) FROM clarifications WHERE commission_id = $1)
	`, g.commissionID).Scan(&draftCount, &clarCount))
	require.Zero(t, draftCount)
	require.Equal(t, 1, clarCount)

	// Client answers the clarification; a fresh reply-linked v2 run succeeds and cites ClarificationReply.
	_, err = h.iso.Pool.Exec(ctx, `
		UPDATE clarifications
		SET status = 'Answered',
		    answered_at = clock_timestamp(),
		    reply_revision = 1,
		    answers = $2::jsonb
		WHERE id = $1
	`, clarificationID, fmt.Sprintf(`[{"questionId":%q,"answer":"Ya, untuk kemasan komersial di pameran."}]`, qID.String()))
	require.NoError(t, err)

	replyRunID := uuid.New()
	replyCmdID := uuid.New()
	replyInput, err := json.Marshal(map[string]any{
		"workspaceId":              g.workspaceID,
		"commissionId":             g.commissionID,
		"runId":                    replyRunID,
		"briefVersion":             1,
		"serviceId":                g.serviceID,
		"serviceRevision":          1,
		"replies":                  []any{map[string]any{"clarificationId": clarificationID, "replyRevision": 1}},
		"instructionRefs":          []any{},
		"selectedSources":          []any{map[string]any{"kind": "Brief", "id": g.briefID, "revision": 1}},
		"autonomousRoundAvailable": false,
	})
	require.NoError(t, err)
	replyCmdPayload, err := json.Marshal(map[string]any{
		"schemaVersion": 2,
		"commandId":     replyCmdID,
		"input":         json.RawMessage(replyInput),
	})
	require.NoError(t, err)
	_, err = h.iso.Pool.Exec(ctx, `
		INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, clarification_id, reply_revision, status, created_at)
		VALUES ($1, $2, $3, 1, $4, 1, 'Queued', clock_timestamp() + interval '1 second')
	`, replyRunID, g.commissionID, g.workspaceID, clarificationID)
	require.NoError(t, err)
	_, err = h.iso.Pool.Exec(ctx, `
		INSERT INTO agent_commands (
			id, command_type, schema_version, run_id, commission_id, workspace_id,
			payload, persisted_mode, deployment, fixture_generation
		)
		VALUES ($1, 'AnalyzeCommission', 2, $2, $3, $4, $5::jsonb, 'CommissionAgent', $6, $7)
	`, replyCmdID, replyRunID, g.commissionID, g.workspaceID, replyCmdPayload, h.deployment, h.generation)
	require.NoError(t, err)

	replyCommitted := commission.CommittedV2AnalysisRun{
		CommandID:         replyCmdID,
		RunID:             replyRunID,
		WorkspaceID:       g.workspaceID,
		CommissionID:      g.commissionID,
		Deployment:        h.deployment,
		FixtureGeneration: h.generation,
		PersistedMode:     "CommissionAgent",
		Payload:           replyCmdPayload,
	}
	h.publishV2Event(t, replyCommitted, "CommissionAnalysisCompleted", "2026-12-30T03:11:00Z", map[string]any{
		"findings": []any{
			map[string]any{
				"kind": "Fact",
				"text": "The Client confirmed commercial exhibition packaging usage in the clarification reply.",
				"citations": []any{
					map[string]any{
						"source":  map[string]any{"kind": "ClarificationReply", "id": clarificationID, "revision": 1},
						"locator": map[string]any{"kind": "Field", "pointer": "/answers/0/answer"},
					},
				},
			},
		},
		"unknowns":           []any{},
		"suggestedQuestions": []any{},
		"changeGroups": []any{
			map[string]any{
				"changeGroupId": uuid.New(),
				"dependsOn":     []any{},
				"terms": map[string]any{
					"usageRights": map[string]any{"kind": "Commercial"},
				},
			},
		},
	})
	h.consumeExpectClaimed(t)

	run, err = h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, replyRunID, run.ID)
	require.Equal(t, "Completed", run.Status)
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT count(*) FROM drafts WHERE commission_id = $1`, g.commissionID).Scan(&draftCount))
	require.Equal(t, 1, draftCount)

	// Dependent changeGroups: a later scope with explicit empty deliverables [] and
	// updated exclusions must replace prior deliverables and exclusions cleanly.
	gDep := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-dep-scope-empty", 1)
	cDep := h.commitInitial(t, gDep, true, true)
	group1ID, group2ID := uuid.New(), uuid.New()
	h.publishV2Event(t, cDep, "CommissionAnalysisCompleted", "2026-12-30T03:12:00Z", map[string]any{
		"findings":           []any{},
		"unknowns":           []any{},
		"suggestedQuestions": []any{},
		"changeGroups": []any{
			map[string]any{
				"changeGroupId": group2ID,
				"dependsOn":     []any{group1ID},
				"terms": map[string]any{
					"scope": map[string]any{
						"description":  "Refined packaging illustration scope.",
						"deliverables": []string{},
						"exclusions":   []string{"No physical printing"},
					},
					"usageRights": map[string]any{"kind": "Personal"},
				},
			},
			map[string]any{
				"changeGroupId": group1ID,
				"dependsOn":     []any{},
				"terms": map[string]any{
					"scope": map[string]any{
						"description":  "Initial scope.",
						"deliverables": []string{"Old deliverable"},
						"exclusions":   []string{"Old exclusion"},
					},
					"usageRights": map[string]any{"kind": "Commercial", "terms": "Old commercial terms"},
				},
			},
		},
	})
	h.consumeExpectClaimed(t)

	var depTerms commission.DraftTerms
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT terms FROM drafts WHERE commission_id = $1`, gDep.commissionID).Scan(&depTerms))
	require.NotNil(t, depTerms.Scope)
	require.Equal(t, "Refined packaging illustration scope.\nExclusions: No physical printing", *depTerms.Scope)
	require.NotNil(t, depTerms.Deliverables)
	require.Empty(t, *depTerms.Deliverables, "explicit empty deliverables array must replace prior group deliverables")
	require.NotNil(t, depTerms.UsageRights)
	require.Equal(t, "Personal", *depTerms.UsageRights)
	require.Nil(t, depTerms.UsageRightsTerms, "later usageRights without terms must clear prior group terms")
}

func TestV2EventConsumerRejectsUnverifiedCitationsUnsafeContentAndBadPayloads(t *testing.T) {
	t.Parallel()
	ctx := t.Context()

	type badCase struct {
		name      string
		eventType string
		build     func(g seededV2BusinessGraph, blockID uuid.UUID) any
	}

	cases := []badCase{
		{
			name:      "fabricated Brief Block quote",
			eventType: "CommissionAnalysisCompleted",
			build: func(g seededV2BusinessGraph, blockID uuid.UUID) any {
				return map[string]any{
					"findings": []any{
						map[string]any{
							"kind": "Fact",
							"text": "Fabricated quote finding.",
							"citations": []any{
								map[string]any{
									"source": map[string]any{"kind": "Brief", "id": g.briefID, "revision": 1},
									"locator": map[string]any{
										"kind": "Block", "blockId": blockID, "quote": "This sentence is not in the Brief.",
									},
								},
							},
						},
					},
					"unknowns": []any{}, "suggestedQuestions": []any{}, "changeGroups": []any{},
				}
			},
		},
		{
			name:      "wrong Brief Block ID",
			eventType: "CommissionAnalysisCompleted",
			build: func(g seededV2BusinessGraph, _ uuid.UUID) any {
				return map[string]any{
					"findings": []any{
						map[string]any{
							"kind": "Fact",
							"text": "Wrong block ID finding.",
							"citations": []any{
								map[string]any{
									"source": map[string]any{"kind": "Brief", "id": g.briefID, "revision": 1},
									"locator": map[string]any{
										"kind": "Block", "blockId": uuid.New(), "quote": v2BriefPassage,
									},
								},
							},
						},
					},
					"unknowns": []any{}, "suggestedQuestions": []any{}, "changeGroups": []any{},
				}
			},
		},
		{
			name:      "disallowed Brief Field pointer targeting upload claim token",
			eventType: "CommissionAnalysisCompleted",
			build: func(g seededV2BusinessGraph, _ uuid.UUID) any {
				return map[string]any{
					"findings": []any{
						map[string]any{
							"kind": "Fact",
							"text": "Disallowed pointer finding.",
							"citations": []any{
								map[string]any{
									"source":  map[string]any{"kind": "Brief", "id": g.briefID, "revision": 1},
									"locator": map[string]any{"kind": "Field", "pointer": "/attachments/0/claimToken"},
								},
							},
						},
					},
					"unknowns": []any{}, "suggestedQuestions": []any{}, "changeGroups": []any{},
				}
			},
		},
		{
			name:      "unverified QuoteCalculation quoteRef",
			eventType: "CommissionAnalysisCompleted",
			build: func(g seededV2BusinessGraph, _ uuid.UUID) any {
				return map[string]any{
					"findings":           []any{},
					"unknowns":           []any{},
					"suggestedQuestions": []any{},
					"changeGroups":       []any{},
					"quoteRef":           map[string]any{"kind": "QuoteCalculation", "id": uuid.New()},
				}
			},
		},
		{
			name:      "cyclic changeGroups dependencies",
			eventType: "CommissionAnalysisCompleted",
			build: func(_ seededV2BusinessGraph, _ uuid.UUID) any {
				a, b := uuid.New(), uuid.New()
				return map[string]any{
					"findings": []any{}, "unknowns": []any{}, "suggestedQuestions": []any{},
					"changeGroups": []any{
						map[string]any{"changeGroupId": a, "dependsOn": []any{b}, "terms": map[string]any{"summary": "Group A"}},
						map[string]any{"changeGroupId": b, "dependsOn": []any{a}, "terms": map[string]any{"summary": "Group B"}},
					},
				}
			},
		},
		{
			name:      "unsafe signed URL in finding text",
			eventType: "CommissionAnalysisCompleted",
			build: func(g seededV2BusinessGraph, _ uuid.UUID) any {
				return map[string]any{
					"findings": []any{
						map[string]any{
							"kind":      "Suggestion",
							"text":      "Download reference at https://private.r2.example/secret?X-Amz-Signature=abc",
							"citations": []any{},
						},
					},
					"unknowns": []any{}, "suggestedQuestions": []any{}, "changeGroups": []any{},
				}
			},
		},
		{
			name:      "unsafe URL in Clarification question",
			eventType: "CommissionClarificationNeeded",
			build: func(_ seededV2BusinessGraph, _ uuid.UUID) any {
				return map[string]any{
					"questions": []any{
						map[string]any{"questionId": uuid.New(), "text": "Please confirm https://evil.example/phish"},
					},
				}
			},
		},
		{
			name:      "duplicate questionId in ClarificationNeeded",
			eventType: "CommissionClarificationNeeded",
			build: func(_ seededV2BusinessGraph, _ uuid.UUID) any {
				dup := uuid.New()
				return map[string]any{
					"questions": []any{
						map[string]any{"questionId": dup, "text": "Question one?"},
						map[string]any{"questionId": dup, "text": "Question two?"},
					},
				}
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			h := newV2ConsumerHarness(t)
			g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-bad-"+uuid.NewString()[:8], 1)
			committed := h.commitInitial(t, g, true, true)
			blockID := h.briefBlockID(t, g.briefID, 1)

			h.publishV2Event(t, committed, tc.eventType, "2026-12-30T03:20:00Z", tc.build(g, blockID))
			h.consumeExpectClaimed(t)

			run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
			require.NoError(t, err)
			require.Equal(t, "Failed", run.Status)
			require.NotNil(t, run.Failure)
			require.Equal(t, "InvalidStructuredOutput", run.Failure.Code)

			var drafts, clars int
			require.NoError(t, h.iso.Pool.QueryRow(ctx, `
				SELECT (SELECT count(*) FROM drafts WHERE commission_id = $1),
				       (SELECT count(*) FROM clarifications WHERE commission_id = $1)
			`, g.commissionID).Scan(&drafts, &clars))
			require.Zero(t, drafts)
			require.Zero(t, clars)
		})
	}

	t.Run("schema-invalid terminal event dead-letters and safely fails active run while invalid tool event does not fail run", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-schema-invalid", 1)
		committed := h.commitInitial(t, g, true, true)
		rawInput := extractRunInput(t, committed.Payload)

		// Invalid non-terminal ToolCallRecorded (unexpected extra property in payload) -> DeadLettered, run stays Queued.
		badToolID := uuid.New()
		badToolBytes := buildV2EventPayload(t, badToolID, committed.CommandID, "2026-12-30T03:21:00Z", rawInput, "CommissionToolCallRecorded", map[string]any{
			"tool": "readBriefEvidence", "origin": "Model", "status": "Succeeded",
			"durationMs": 5, "summary": map[string]any{"kind": "SourceRead"}, "warnings": []string{},
			"rawArguments": "must-be-rejected",
		})
		_, err := h.agentPool.Exec(ctx, `
			INSERT INTO public.agent_events (
				id, event_type, schema_version, command_id, run_id, commission_id, workspace_id,
				deployment, fixture_generation, payload, occurred_at
			)
			VALUES ($1, 'CommissionToolCallRecorded', 2, $2, $3, $4, $5, $6, $7, $8::jsonb, '2026-12-30T03:21:00Z')
		`, badToolID, committed.CommandID, committed.RunID, committed.CommissionID, committed.WorkspaceID,
			h.deployment, h.generation, badToolBytes)
		require.NoError(t, err)

		h.consumeExpectClaimed(t)
		var toolEvStatus string
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_events WHERE id = $1`, badToolID).Scan(&toolEvStatus))
		require.Equal(t, "DeadLettered", toolEvStatus)
		run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Queued", run.Status)
		require.Empty(t, run.ToolCalls)

		// Invalid terminal CommissionAnalysisFailed (mismatched safeMessage) -> DeadLettered and run marked Failed safely.
		badFailID := uuid.New()
		badFailBytes := buildV2EventPayload(t, badFailID, committed.CommandID, "2026-12-30T03:21:05Z", rawInput, "CommissionAnalysisFailed", map[string]any{
			"code":        "AuthorizationDenied",
			"safeMessage": "Leaked internal stack trace detail",
			"retryable":   false,
		})
		_, err = h.agentPool.Exec(ctx, `
			INSERT INTO public.agent_events (
				id, event_type, schema_version, command_id, run_id, commission_id, workspace_id,
				deployment, fixture_generation, payload, occurred_at
			)
			VALUES ($1, 'CommissionAnalysisFailed', 2, $2, $3, $4, $5, $6, $7, $8::jsonb, '2026-12-30T03:21:05Z')
		`, badFailID, committed.CommandID, committed.RunID, committed.CommissionID, committed.WorkspaceID,
			h.deployment, h.generation, badFailBytes)
		require.NoError(t, err)

		h.consumeExpectClaimed(t)
		var failEvStatus string
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_events WHERE id = $1`, badFailID).Scan(&failEvStatus))
		require.Equal(t, "DeadLettered", failEvStatus)
		run, err = h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Failed", run.Status)
		require.NotNil(t, run.Failure)
		require.Equal(t, "InvalidStructuredOutput", run.Failure.Code)
		require.NotContains(t, run.Failure.SafeMessage, "stack trace")
	})
}

func TestV2EventConsumerPreservesDesignerDraftAcrossFailureAndCompletion(t *testing.T) {
	t.Parallel()
	ctx := t.Context()

	t.Run("safe failure preserves manually edited Draft", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-preserve-fail", 1)
		committed := h.commitInitial(t, g, true, true)

		amount := int64(525000)
		scope := "Manual Designer scope before failure"
		saved, err := h.store.SaveDraft(ctx, g.workspaceID, g.commissionID, 0, commission.DraftTerms{
			Currency: "IDR",
			Amount:   &amount,
			Scope:    &scope,
		}, nil)
		require.NoError(t, err)
		require.Equal(t, int32(1), saved.Revision)

		h.publishV2Event(t, committed, "CommissionAnalysisFailed", "2026-12-30T03:30:00Z", map[string]any{
			"code":        "RetryExhausted",
			"safeMessage": "Analysis could not finish. You can continue manually.",
			"retryable":   false,
		})
		h.consumeExpectClaimed(t)

		run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Failed", run.Status)
		require.NotNil(t, run.Failure)
		require.Equal(t, "RetryExhausted", run.Failure.Code)
		require.False(t, run.Failure.Retryable)

		var rev int32
		var terms commission.DraftTerms
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT revision, terms FROM drafts WHERE commission_id = $1`, g.commissionID).Scan(&rev, &terms))
		require.Equal(t, int32(1), rev)
		require.Equal(t, amount, *terms.Amount)
		require.Equal(t, scope, *terms.Scope)
	})

	t.Run("completed event does not overwrite existing manually created Draft", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-preserve-complete", 1)
		committed := h.commitInitial(t, g, true, true)
		blockID := h.briefBlockID(t, g.briefID, 1)

		amount := int64(610000)
		scope := "Designer authored scope must stay intact"
		_, err := h.store.SaveDraft(ctx, g.workspaceID, g.commissionID, 0, commission.DraftTerms{
			Currency: "IDR",
			Amount:   &amount,
			Scope:    &scope,
		}, nil)
		require.NoError(t, err)

		h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2026-12-30T03:31:00Z",
			validV2CompletedPayload(g.briefID, blockID, g.serviceID))
		h.consumeExpectClaimed(t)

		run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Completed", run.Status)
		require.NotEmpty(t, run.Recommendation)

		var rev int32
		var terms commission.DraftTerms
		var aiSnapshot *json.RawMessage
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `
			SELECT revision, terms, ai_snapshot FROM drafts WHERE commission_id = $1
		`, g.commissionID).Scan(&rev, &terms, &aiSnapshot))
		require.Equal(t, int32(1), rev)
		require.Equal(t, amount, *terms.Amount)
		require.Equal(t, scope, *terms.Scope)
		require.Nil(t, aiSnapshot)
	})

	t.Run("clarification event does not interrupt Commission with existing Designer Draft", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-preserve-clar", 1)
		committed := h.commitInitial(t, g, true, true)

		scope := "Designer took over manually"
		_, err := h.store.SaveDraft(ctx, g.workspaceID, g.commissionID, 0, commission.DraftTerms{
			Currency: "IDR",
			Scope:    &scope,
		}, nil)
		require.NoError(t, err)

		h.publishV2Event(t, committed, "CommissionClarificationNeeded", "2026-12-30T03:32:00Z", map[string]any{
			"questions": []any{map[string]any{"questionId": uuid.New(), "text": "Need more details?"}},
		})
		h.consumeExpectClaimed(t)

		run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Failed", run.Status)
		require.NotNil(t, run.Failure)
		require.Equal(t, "StaleInput", run.Failure.Code)

		var clarCount int
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT count(*) FROM clarifications WHERE commission_id = $1`, g.commissionID).Scan(&clarCount))
		require.Zero(t, clarCount)
	})

	t.Run("late completion for stale draftRevision settles run with StaleInput without modifying Draft", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-stale-draft-rev", 1)
		blockID := h.briefBlockID(t, g.briefID, 1)

		scope1 := "Draft v1"
		_, err := h.store.SaveDraft(ctx, g.workspaceID, g.commissionID, 0, commission.DraftTerms{Currency: "IDR", Scope: &scope1}, nil)
		require.NoError(t, err)

		runID, cmdID := uuid.New(), uuid.New()
		rawInput, err := json.Marshal(map[string]any{
			"workspaceId":              g.workspaceID,
			"commissionId":             g.commissionID,
			"runId":                    runID,
			"briefVersion":             1,
			"serviceId":                g.serviceID,
			"serviceRevision":          1,
			"draftRevision":            1,
			"replies":                  []any{},
			"instructionRefs":          []any{},
			"selectedSources":          []any{map[string]any{"kind": "Brief", "id": g.briefID, "revision": 1}, map[string]any{"kind": "ServicePolicy", "id": g.serviceID, "revision": 1}},
			"autonomousRoundAvailable": false,
		})
		require.NoError(t, err)
		cmdPayload, err := json.Marshal(map[string]any{"schemaVersion": 2, "commandId": cmdID, "input": json.RawMessage(rawInput)})
		require.NoError(t, err)
		_, err = h.iso.Pool.Exec(ctx, `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status) VALUES ($1, $2, $3, 1, 'Running')`, runID, g.commissionID, g.workspaceID)
		require.NoError(t, err)
		_, err = h.iso.Pool.Exec(ctx, `
			INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id, payload, persisted_mode, deployment, fixture_generation)
			VALUES ($1, 'AnalyzeCommission', 2, $2, $3, $4, $5::jsonb, 'CommissionAgent', $6, $7)
		`, cmdID, runID, g.commissionID, g.workspaceID, cmdPayload, h.deployment, h.generation)
		require.NoError(t, err)

		// Designer edits Draft from revision 1 -> revision 2 before completion arrives.
		scope2 := "Draft v2 Designer edit"
		_, err = h.store.SaveDraft(ctx, g.workspaceID, g.commissionID, 1, commission.DraftTerms{Currency: "IDR", Scope: &scope2}, nil)
		require.NoError(t, err)

		committed := commission.CommittedV2AnalysisRun{
			CommandID: cmdID, RunID: runID, WorkspaceID: g.workspaceID, CommissionID: g.commissionID,
			Deployment: h.deployment, FixtureGeneration: h.generation, PersistedMode: "CommissionAgent", Payload: cmdPayload,
		}
		h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2026-12-30T03:33:00Z",
			validV2CompletedPayload(g.briefID, blockID, g.serviceID))
		h.consumeExpectClaimed(t)

		run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Failed", run.Status, "stale draftRevision terminal event must settle current run")
		require.Equal(t, &commission.V2RunFailure{
			Code: "StaleInput", SafeMessage: "The Commission changed before analysis finished.",
		}, run.Failure)
		require.Empty(t, run.Recommendation)

		var rev int32
		var terms commission.DraftTerms
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT revision, terms FROM drafts WHERE commission_id = $1`, g.commissionID).Scan(&rev, &terms))
		require.Equal(t, int32(2), rev)
		require.Equal(t, scope2, *terms.Scope)

		rerun, err := h.store.RerunAnalysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Queued", rerun.Status)
		require.NotEqual(t, runID, rerun.ID)
	})

	t.Run("Service edit followed by Draft edit settles current run and unblocks RerunAnalysis", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-stale-svc-then-draft", 1)
		blockID := h.briefBlockID(t, g.briefID, 1)

		scope1 := "Draft v1 before service and draft edits"
		_, err := h.store.SaveDraft(ctx, g.workspaceID, g.commissionID, 0, commission.DraftTerms{Currency: "IDR", Scope: &scope1}, nil)
		require.NoError(t, err)

		runID, cmdID := uuid.New(), uuid.New()
		rawInput, err := json.Marshal(map[string]any{
			"workspaceId":              g.workspaceID,
			"commissionId":             g.commissionID,
			"runId":                    runID,
			"briefVersion":             1,
			"serviceId":                g.serviceID,
			"serviceRevision":          1,
			"draftRevision":            1,
			"replies":                  []any{},
			"instructionRefs":          []any{},
			"selectedSources":          []any{map[string]any{"kind": "Brief", "id": g.briefID, "revision": 1}, map[string]any{"kind": "ServicePolicy", "id": g.serviceID, "revision": 1}},
			"autonomousRoundAvailable": false,
		})
		require.NoError(t, err)
		cmdPayload, err := json.Marshal(map[string]any{"schemaVersion": 2, "commandId": cmdID, "input": json.RawMessage(rawInput)})
		require.NoError(t, err)
		_, err = h.iso.Pool.Exec(ctx, `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status) VALUES ($1, $2, $3, 1, 'Running')`, runID, g.commissionID, g.workspaceID)
		require.NoError(t, err)
		_, err = h.iso.Pool.Exec(ctx, `
			INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id, payload, persisted_mode, deployment, fixture_generation)
			VALUES ($1, 'AnalyzeCommission', 2, $2, $3, $4, $5::jsonb, 'CommissionAgent', $6, $7)
		`, cmdID, runID, g.commissionID, g.workspaceID, cmdPayload, h.deployment, h.generation)
		require.NoError(t, err)

		// Service is edited first (revision 1 -> 2), then Designer also edits Draft (revision 1 -> 2).
		_, err = h.iso.Pool.Exec(ctx, `UPDATE services SET title = 'Updated Service before Draft edit' WHERE id = $1`, g.serviceID)
		require.NoError(t, err)
		scope2 := "Draft v2 after service edit"
		_, err = h.store.SaveDraft(ctx, g.workspaceID, g.commissionID, 1, commission.DraftTerms{Currency: "IDR", Scope: &scope2}, nil)
		require.NoError(t, err)

		committed := commission.CommittedV2AnalysisRun{
			CommandID: cmdID, RunID: runID, WorkspaceID: g.workspaceID, CommissionID: g.commissionID,
			Deployment: h.deployment, FixtureGeneration: h.generation, PersistedMode: "CommissionAgent", Payload: cmdPayload,
		}
		h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2026-12-30T03:33:10Z",
			validV2CompletedPayload(g.briefID, blockID, g.serviceID))
		h.consumeExpectClaimed(t)

		run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Failed", run.Status)
		require.Equal(t, &commission.V2RunFailure{
			Code: "StaleInput", SafeMessage: "The Commission changed before analysis finished.",
		}, run.Failure)
		require.Empty(t, run.Recommendation)

		var rev int32
		var terms commission.DraftTerms
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT revision, terms FROM drafts WHERE commission_id = $1`, g.commissionID).Scan(&rev, &terms))
		require.Equal(t, int32(2), rev)
		require.Equal(t, scope2, *terms.Scope)

		rerun, err := h.store.RerunAnalysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Queued", rerun.Status)
		require.NotEqual(t, runID, rerun.ID)
	})
}

func TestV2EventConsumerAtomicityRollbackAndContention(t *testing.T) {
	t.Parallel()
	ctx := t.Context()

	t.Run("failed effect rolls back processed_events and retries cleanly", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-rollback-effect", 1)
		committed := h.commitInitial(t, g, true, true)
		blockID := h.briefBlockID(t, g.briefID, 1)

		eventID := h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2026-12-30T03:40:00Z",
			validV2CompletedPayload(g.briefID, blockID, g.serviceID))

		_, err := h.iso.Pool.Exec(ctx, `ALTER TABLE drafts ADD CONSTRAINT reject_v2_draft CHECK (false)`)
		require.NoError(t, err)

		h.consumeExpectClaimed(t)

		var status string
		var attempts int
		var processed bool
		var draftCount int
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `
			SELECT e.status, e.attempts,
			       EXISTS (SELECT 1 FROM processed_events WHERE event_id = e.id),
			       (SELECT count(*) FROM drafts WHERE commission_id = $2)
			FROM agent_events e WHERE e.id = $1
		`, eventID, g.commissionID).Scan(&status, &attempts, &processed, &draftCount))
		require.Equal(t, "Pending", status)
		require.Equal(t, 1, attempts)
		require.False(t, processed, "processed_events must roll back with failed effect")
		require.Zero(t, draftCount)

		_, err = h.iso.Pool.Exec(ctx, `ALTER TABLE drafts DROP CONSTRAINT reject_v2_draft`)
		require.NoError(t, err)
		_, err = h.iso.Pool.Exec(ctx, `UPDATE agent_events SET available_at = clock_timestamp() WHERE id = $1`, eventID)
		require.NoError(t, err)

		h.consumeExpectClaimed(t)
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `
			SELECT e.status,
			       EXISTS (SELECT 1 FROM processed_events WHERE event_id = e.id),
			       (SELECT count(*) FROM drafts WHERE commission_id = $2)
			FROM agent_events e WHERE e.id = $1
		`, eventID, g.commissionID).Scan(&status, &processed, &draftCount))
		require.Equal(t, "Completed", status)
		require.True(t, processed)
		require.Equal(t, 1, draftCount)
	})

	t.Run("exhausted delivery attempts dead-letter event and fail active run safely", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-exhaust-attempts", 1)
		committed := h.commitInitial(t, g, true, true)
		blockID := h.briefBlockID(t, g.briefID, 1)

		eventID := h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2026-12-30T03:41:00Z",
			validV2CompletedPayload(g.briefID, blockID, g.serviceID))
		_, err := h.iso.Pool.Exec(ctx, `UPDATE agent_events SET max_attempts = 1 WHERE id = $1`, eventID)
		require.NoError(t, err)
		_, err = h.iso.Pool.Exec(ctx, `ALTER TABLE drafts ADD CONSTRAINT reject_v2_exhaust CHECK (false)`)
		require.NoError(t, err)

		h.consumeExpectClaimed(t)
		var evStatus string
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_events WHERE id = $1`, eventID).Scan(&evStatus))
		require.Equal(t, "DeadLettered", evStatus)

		run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Failed", run.Status)
		require.NotNil(t, run.Failure)
		require.Equal(t, "WorkflowFailed", run.Failure.Code)
	})

	t.Run("locked Commission backs off without dead-lettering and leaves other Commission claimable", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		g1 := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-lock-c1", 1)
		g2 := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-lock-c2", 1)
		c1 := h.commitInitial(t, g1, true, true)
		c2 := h.commitInitial(t, g2, true, true)

		ev1 := h.publishV2Event(t, c1, "CommissionAnalysisStarted", "2026-12-30T03:42:00Z", map[string]any{})
		h.publishV2Event(t, c2, "CommissionAnalysisStarted", "2026-12-30T03:42:05Z", map[string]any{})

		lockTx, err := h.iso.Pool.Begin(ctx)
		require.NoError(t, err)
		defer func() { _ = lockTx.Rollback(context.Background()) }()
		_, err = lockTx.Exec(ctx, `SELECT 1 FROM commissions WHERE id = $1 FOR UPDATE`, g1.commissionID)
		require.NoError(t, err)

		// First consume hits lock_timeout on g1 and backs off to Pending.
		h.consumeExpectClaimed(t)
		var ev1Status string
		var ev1Attempts int
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status, attempts FROM agent_events WHERE id = $1`, ev1).Scan(&ev1Status, &ev1Attempts))
		require.Equal(t, "Pending", ev1Status)
		require.Equal(t, 1, ev1Attempts)

		// Second consume claims g2 without being blocked by g1.
		h.consumeExpectClaimed(t)
		run2, err := h.store.ReadV2Analysis(ctx, g2.workspaceID, g2.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Running", run2.Status)

		require.NoError(t, lockTx.Rollback(ctx))
		_, err = h.iso.Pool.Exec(ctx, `UPDATE agent_events SET available_at = clock_timestamp() WHERE id = $1`, ev1)
		require.NoError(t, err)

		h.consumeExpectClaimed(t)
		run1, err := h.store.ReadV2Analysis(ctx, g1.workspaceID, g1.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Running", run1.Status)
	})
}

func TestV2EventConsumerReplayConcurrencyStaleSupersededAndRetiredGeneration(t *testing.T) {
	t.Parallel()
	ctx := t.Context()

	t.Run("duplicate and concurrent delivery never double-applies, drops tool calls, or overwrites edits", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-replay-conc", 1)
		committed := h.commitInitial(t, g, true, true)
		blockID := h.briefBlockID(t, g.briefID, 1)

		// Publish Started, two ToolCallRecorded events, and Completed at the EXACT same
		// millisecond timestamp so concurrent consumers exercise both phase ordering and
		// multi-consumer non-overtaking on real PostgreSQL.
		const sameInstant = "2026-12-30T03:50:00.123Z"
		h.publishV2Event(t, committed, "CommissionAnalysisStarted", sameInstant, map[string]any{})
		tool1 := h.publishV2Event(t, committed, "CommissionToolCallRecorded", sameInstant, map[string]any{
			"tool": "readBriefEvidence", "origin": "Model", "status": "Succeeded",
			"durationMs": 11, "summary": map[string]any{"kind": "SourceRead", "recordCount": 1}, "warnings": []string{},
		})
		tool2 := h.publishV2Event(t, committed, "CommissionToolCallRecorded", sameInstant, map[string]any{
			"tool": "readBriefEvidence", "origin": "Model", "status": "Succeeded",
			"durationMs": 13, "summary": map[string]any{"kind": "SourceRead", "recordCount": 1}, "warnings": []string{},
		})
		compID := h.publishV2Event(t, committed, "CommissionAnalysisCompleted", sameInstant,
			validV2CompletedPayload(g.briefID, blockID, g.serviceID))

		// Run 4 concurrent consumers until all 4 events settle.
		var wg sync.WaitGroup
		errCh := make(chan error, 4)
		for range 4 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for {
					claimed, err := h.consumer.ConsumeNext(ctx)
					if err != nil {
						errCh <- err
						return
					}
					if !claimed {
						return
					}
				}
			}()
		}
		wg.Wait()
		close(errCh)
		for err := range errCh {
			require.NoError(t, err)
		}
		// Drain any terminal event that waited while a sibling goroutine finished ToolCallRecorded.
		h.consumeAll(t)

		runAfterConcurrent, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Completed", runAfterConcurrent.Status)
		require.Len(t, runAfterConcurrent.ToolCalls, 2, "concurrent same-ms delivery must preserve every tool call before terminal completion")

		// Designer edits the Draft.
		editedScope := "Designer edited scope after completion"
		editedAmount := int64(480000)
		edited, err := h.store.SaveDraft(ctx, g.workspaceID, g.commissionID, 1, commission.DraftTerms{
			Currency: "IDR", Amount: &editedAmount, Scope: &editedScope,
		}, nil)
		require.NoError(t, err)
		require.Equal(t, int32(2), edited.Revision)

		// Re-queue Completed and both ToolCall events (same eventIds) AND publish fresh-eventId
		// late events after Completed terminal state.
		_, err = h.iso.Pool.Exec(ctx, `
			UPDATE agent_events SET status = 'Pending', available_at = clock_timestamp()
			WHERE id = ANY($1::uuid[])
		`, []uuid.UUID{tool1, tool2, compID})
		require.NoError(t, err)
		h.publishV2Event(t, committed, "CommissionAnalysisStarted", "2026-12-30T03:50:10Z", map[string]any{})
		h.publishV2Event(t, committed, "CommissionToolCallRecorded", "2026-12-30T03:50:11Z", map[string]any{
			"tool": "readBriefEvidence", "origin": "Model", "status": "Succeeded",
			"durationMs": 7, "summary": map[string]any{"kind": "SourceRead", "recordCount": 1}, "warnings": []string{},
		})
		h.publishV2Event(t, committed, "CommissionAnalysisFailed", "2026-12-30T03:50:12Z", map[string]any{
			"code": "WorkflowFailed", "safeMessage": "Analysis could not finish. You can continue manually.", "retryable": false,
		})
		require.Equal(t, 6, h.consumeAll(t))

		run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Completed", run.Status, "late events after Completed must not mutate terminal state")
		require.Nil(t, run.Failure)
		require.Len(t, run.ToolCalls, 2, "replayed and late tool call events must not duplicate or append activity rows")

		var draftRev int32
		var terms commission.DraftTerms
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT revision, terms FROM drafts WHERE commission_id = $1`, g.commissionID).Scan(&draftRev, &terms))
		require.Equal(t, int32(2), draftRev)
		require.Equal(t, editedScope, *terms.Scope)
		require.Equal(t, editedAmount, *terms.Amount)
	})

	t.Run("fresh late events after Failed are ignored, while Pending Clarification and stale reply_revision settle current runs", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)

		// 1. Fresh late events after Failed must not resurrect the run or create a Draft.
		gFail := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-late-after-fail", 1)
		cFail := h.commitInitial(t, gFail, true, true)
		blockFail := h.briefBlockID(t, gFail.briefID, 1)
		h.publishV2Event(t, cFail, "CommissionAnalysisFailed", "2026-12-30T03:54:00Z", map[string]any{
			"code": "HardSafetyBlock", "safeMessage": "Analysis did not pass the required safety check.", "retryable": false,
		})
		h.consumeExpectClaimed(t)
		h.publishV2Event(t, cFail, "CommissionAnalysisStarted", "2026-12-30T03:54:01Z", map[string]any{})
		h.publishV2Event(t, cFail, "CommissionAnalysisCompleted", "2026-12-30T03:54:02Z",
			validV2CompletedPayload(gFail.briefID, blockFail, gFail.serviceID))
		require.Equal(t, 2, h.consumeAll(t))
		runFail, err := h.store.ReadV2Analysis(ctx, gFail.workspaceID, gFail.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Failed", runFail.Status)
		require.Equal(t, "HardSafetyBlock", runFail.Failure.Code)
		var failDrafts int
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT count(*) FROM drafts WHERE commission_id = $1`, gFail.commissionID).Scan(&failDrafts))
		require.Zero(t, failDrafts)

		// 2. A Pending Clarification settles a pre-reply Completed event with StaleInput without creating a Draft.
		gPend := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-pending-clar-guard", 1)
		cPend := h.commitInitial(t, gPend, true, true)
		blockPend := h.briefBlockID(t, gPend.briefID, 1)
		_, err = h.iso.Pool.Exec(ctx, `
			INSERT INTO clarifications (id, commission_id, run_id, status, questions)
			VALUES ($1, $2, $3, 'Pending', $4::jsonb)
		`, uuid.New(), gPend.commissionID, cPend.RunID, fmt.Sprintf(`[{"questionId":%q,"text":"Need print size?"}]`, uuid.NewString()))
		require.NoError(t, err)
		h.publishV2Event(t, cPend, "CommissionAnalysisCompleted", "2026-12-30T03:54:10Z",
			validV2CompletedPayload(gPend.briefID, blockPend, gPend.serviceID))
		h.consumeExpectClaimed(t)
		runPend, err := h.store.ReadV2Analysis(ctx, gPend.workspaceID, gPend.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Failed", runPend.Status, "pre-reply Completed must settle as StaleInput while a Clarification is Pending")
		require.Equal(t, &commission.V2RunFailure{
			Code: "StaleInput", SafeMessage: "The Commission changed before analysis finished.",
		}, runPend.Failure)
		var pendDrafts int
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT count(*) FROM drafts WHERE commission_id = $1`, gPend.commissionID).Scan(&pendDrafts))
		require.Zero(t, pendDrafts)

		// 3. Stale reply_revision in input.Replies settles the current run with StaleInput and unblocks RerunAnalysis.
		gRep := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-stale-reply-rev", 1)
		blockRep := h.briefBlockID(t, gRep.briefID, 1)
		oldRunID := uuid.New()
		clarID := uuid.New()
		qID := uuid.New()
		_, err = h.iso.Pool.Exec(ctx, `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status) VALUES ($1, $2, $3, 1, 'WaitingClarification')`,
			oldRunID, gRep.commissionID, gRep.workspaceID)
		require.NoError(t, err)
		_, err = h.iso.Pool.Exec(ctx, `
			INSERT INTO clarifications (id, commission_id, run_id, status, questions, answers, reply_revision, answered_at)
			VALUES ($1, $2, $3, 'Answered', $4::jsonb, $5::jsonb, 2, clock_timestamp())
		`, clarID, gRep.commissionID, oldRunID,
			fmt.Sprintf(`[{"questionId":%q,"text":"Q?"}]`, qID.String()),
			fmt.Sprintf(`[{"questionId":%q,"answer":"Updated reply rev 2"}]`, qID.String()))
		require.NoError(t, err)

		staleReplyRunID, staleReplyCmdID := uuid.New(), uuid.New()
		staleReplyInput, err := json.Marshal(map[string]any{
			"workspaceId": gRep.workspaceID, "commissionId": gRep.commissionID, "runId": staleReplyRunID,
			"briefVersion": 1, "serviceId": gRep.serviceID, "serviceRevision": 1,
			"replies":                  []any{map[string]any{"clarificationId": clarID, "replyRevision": 1}},
			"instructionRefs":          []any{},
			"selectedSources":          []any{map[string]any{"kind": "Brief", "id": gRep.briefID, "revision": 1}, map[string]any{"kind": "ServicePolicy", "id": gRep.serviceID, "revision": 1}},
			"autonomousRoundAvailable": false,
		})
		require.NoError(t, err)
		staleReplyCmdPayload, err := json.Marshal(map[string]any{"schemaVersion": 2, "commandId": staleReplyCmdID, "input": json.RawMessage(staleReplyInput)})
		require.NoError(t, err)
		_, err = h.iso.Pool.Exec(ctx, `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, clarification_id, reply_revision, status, created_at) VALUES ($1, $2, $3, 1, $4, 1, 'Running', clock_timestamp() + interval '1 second')`,
			staleReplyRunID, gRep.commissionID, gRep.workspaceID, clarID)
		require.NoError(t, err)
		_, err = h.iso.Pool.Exec(ctx, `
			INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id, payload, persisted_mode, deployment, fixture_generation)
			VALUES ($1, 'AnalyzeCommission', 2, $2, $3, $4, $5::jsonb, 'CommissionAgent', $6, $7)
		`, staleReplyCmdID, staleReplyRunID, gRep.commissionID, gRep.workspaceID, staleReplyCmdPayload, h.deployment, h.generation)
		require.NoError(t, err)

		staleReplyCommitted := commission.CommittedV2AnalysisRun{
			CommandID: staleReplyCmdID, RunID: staleReplyRunID, WorkspaceID: gRep.workspaceID, CommissionID: gRep.commissionID,
			Deployment: h.deployment, FixtureGeneration: h.generation, PersistedMode: "CommissionAgent", Payload: staleReplyCmdPayload,
		}
		h.publishV2Event(t, staleReplyCommitted, "CommissionAnalysisCompleted", "2026-12-30T03:54:20Z",
			validV2CompletedPayload(gRep.briefID, blockRep, gRep.serviceID))
		h.consumeExpectClaimed(t)
		runRep, err := h.store.ReadV2Analysis(ctx, gRep.workspaceID, gRep.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Failed", runRep.Status, "stale replyRevision event must settle current run with StaleInput")
		require.Equal(t, &commission.V2RunFailure{
			Code: "StaleInput", SafeMessage: "The Commission changed before analysis finished.",
		}, runRep.Failure)
		rerunRep, err := h.store.RerunAnalysis(ctx, gRep.workspaceID, gRep.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Queued", rerunRep.Status)
		require.NotEqual(t, staleReplyRunID, rerunRep.ID)
	})

	t.Run("stale Brief and Service revisions settle current runs", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		for _, input := range []string{"Brief", "Service", "ArchivedInheritedServiceWorkspaceDefault"} {
			t.Run(input, func(t *testing.T) {
				g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-stale-"+strings.ToLower(input), 1)
				committed := h.commitInitial(t, g, true, true)
				blockID := h.briefBlockID(t, g.briefID, 1)
				switch input {
				case "Brief":
					_, err := h.iso.Pool.Exec(ctx, `UPDATE briefs SET version = 2, description = 'Updated Brief v2.' WHERE id = $1`, g.briefID)
					require.NoError(t, err)
				case "Service":
					h.publishV2Event(t, committed, "CommissionAnalysisStarted", "2026-12-30T03:50:59Z", map[string]any{})
					h.consumeExpectClaimed(t)
					_, err := h.iso.Pool.Exec(ctx, `UPDATE services SET title = 'Updated Service title' WHERE id = $1`, g.serviceID)
					require.NoError(t, err)
				case "ArchivedInheritedServiceWorkspaceDefault":
					_, err := h.iso.Pool.Exec(ctx, `UPDATE services SET archived_at = now(), updated_at = now() WHERE id = $1`, g.serviceID)
					require.NoError(t, err)
					_, err = h.iso.Pool.Exec(ctx, `UPDATE workspaces SET default_policy_included_revisions = 4 WHERE id = $1`, g.workspaceID)
					require.NoError(t, err)
				}
				eventID := h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2026-12-30T03:51:00Z",
					validV2CompletedPayload(g.briefID, blockID, g.serviceID))
				h.consumeExpectClaimed(t)

				run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
				require.NoError(t, err)
				require.Equal(t, "Failed", run.Status)
				require.Equal(t, &commission.V2RunFailure{
					Code: "StaleInput", SafeMessage: "The Commission changed before analysis finished.",
				}, run.Failure)
				require.Empty(t, run.Recommendation)
				designerView, err := h.store.ReadDesignerCommission(ctx, g.workspaceID, g.commissionID)
				require.NoError(t, err)
				require.Empty(t, designerView.Draft)
				var eventStatus string
				var processed bool
				require.NoError(t, h.iso.Pool.QueryRow(ctx, `
					SELECT status, EXISTS (SELECT 1 FROM processed_events WHERE event_id = $1)
					FROM agent_events WHERE id = $1
				`, eventID).Scan(&eventStatus, &processed))
				require.Equal(t, "Completed", eventStatus)
				require.True(t, processed)

				rerun, err := h.store.RerunAnalysis(ctx, g.workspaceID, g.commissionID)
				require.NoError(t, err)
				require.Equal(t, "Queued", rerun.Status)
				require.NotEqual(t, committed.RunID, rerun.ID)
			})
		}
	})

	t.Run("superseded runs and closed Commissions ignore late events", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		gSup := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-superseded", 1)
		cSup := h.commitInitial(t, gSup, true, true)
		blockSup := h.briefBlockID(t, gSup.briefID, 1)
		newerRunID := uuid.New()
		_, err := h.iso.Pool.Exec(ctx, `
			INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status, created_at)
			VALUES ($1, $2, $3, 1, 'Queued', clock_timestamp() + interval '5 seconds')
		`, newerRunID, gSup.commissionID, gSup.workspaceID)
		require.NoError(t, err)
		h.publishV2Event(t, cSup, "CommissionAnalysisCompleted", "2026-12-30T03:51:20Z", validV2CompletedPayload(gSup.briefID, blockSup, gSup.serviceID))
		h.consumeExpectClaimed(t)
		var oldStatus string
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_runs WHERE id = $1`, cSup.RunID).Scan(&oldStatus))
		require.Equal(t, "Queued", oldStatus)

		// A closed Commission ignores late Completed events.
		gClosed := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-closed", 1)
		cClosed := h.commitInitial(t, gClosed, true, true)
		blockClosed := h.briefBlockID(t, gClosed.briefID, 1)
		require.NoError(t, h.store.Close(ctx, gClosed.workspaceID, gClosed.commissionID))
		h.publishV2Event(t, cClosed, "CommissionAnalysisCompleted", "2026-12-30T03:51:30Z", validV2CompletedPayload(gClosed.briefID, blockClosed, gClosed.serviceID))
		h.consumeExpectClaimed(t)
		var closedDrafts int
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT count(*) FROM drafts WHERE commission_id = $1`, gClosed.commissionID).Scan(&closedDrafts))
		require.Zero(t, closedDrafts)
	})

	t.Run("retired generation and reset lock serialization apply zero effects and zero processed markers", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-retired-gen", 1)
		committed := h.commitInitial(t, g, true, true)
		blockID := h.briefBlockID(t, g.briefID, 1)

		eventID := h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2026-12-30T03:52:00Z",
			validV2CompletedPayload(g.briefID, blockID, g.serviceID))

		// Hold reset FOR UPDATE lock on analysis_queue_generations, advance generation, then let waiting consumer proceed.
		resetTx, err := h.iso.Pool.Begin(ctx)
		require.NoError(t, err)
		defer func() { _ = resetTx.Rollback(context.Background()) }()
		_, err = resetTx.Exec(ctx, `SELECT 1 FROM analysis_queue_generations WHERE deployment = $1 FOR UPDATE`, h.deployment)
		require.NoError(t, err)
		_, err = resetTx.Exec(ctx, `UPDATE analysis_queue_generations SET fixture_generation = $2 WHERE deployment = $1`, h.deployment, h.generation+1)
		require.NoError(t, err)

		type consumeResult struct {
			claimed bool
			err     error
		}
		resCh := make(chan consumeResult, 1)
		go func() {
			claimed, cErr := h.consumer.ConsumeNext(ctx)
			resCh <- consumeResult{claimed: claimed, err: cErr}
		}()

		// Consumer waits on analysis_queue_generations FOR KEY SHARE until reset commits.
		require.EventuallyWithT(t, func(c *assert.CollectT) {
			var blocked bool
			qErr := h.iso.Pool.QueryRow(ctx, `
				SELECT EXISTS (
					SELECT 1 FROM pg_stat_activity
					WHERE datname = current_database()
					  AND $1 = ANY(pg_blocking_pids(pid))
				)
			`, resetTx.Conn().PgConn().PID()).Scan(&blocked)
			require.NoError(c, qErr)
			require.True(c, blocked, "v2 consumer must block on analysis_queue_generations reset lock")
		}, 4*time.Second, 10*time.Millisecond)

		require.NoError(t, resetTx.Commit(ctx))
		res := <-resCh
		require.NoError(t, res.err)
		require.True(t, res.claimed)

		// Zero business effects AND zero processed_events inserted for retired generation.
		run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Queued", run.Status)
		var drafts, processed int
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `
			SELECT (SELECT count(*) FROM drafts WHERE commission_id = $1),
			       (SELECT count(*) FROM processed_events WHERE event_id = $2)
		`, g.commissionID, eventID).Scan(&drafts, &processed))
		require.Zero(t, drafts)
		require.Zero(t, processed)
	})

	t.Run("other deployment v2 events are not claimed or applied", func(t *testing.T) {
		t.Parallel()
		h := newV2ConsumerHarness(t)
		_, err := h.iso.Pool.Exec(ctx, `
			INSERT INTO analysis_queue_generations (deployment, fixture_generation)
			VALUES ('staging-wib-02', $1)
		`, h.generation)
		require.NoError(t, err)

		otherProducer, err := commission.NewV2AnalysisProducer(h.apiPool, os.DirFS(h.v2Schemas), "staging-wib-02")
		require.NoError(t, err)
		g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-other-deploy", 1)
		otherCommitted, err := otherProducer.CommitInitialRun(ctx, commission.InitialV2AnalysisInput{
			Deployment: "staging-wib-02", FixtureGeneration: h.generation,
			WorkspaceID: g.workspaceID, CommissionID: g.commissionID,
			BriefID: g.briefID, BriefVersion: 1, ServiceID: g.serviceID, ServiceRevision: 1,
			AutonomousRoundAvailable: true,
		})
		require.NoError(t, err)
		otherEventID := h.publishV2Event(t, otherCommitted, "CommissionAnalysisStarted", "2026-12-30T03:53:00Z", map[string]any{})

		claimed, err := h.consumer.ConsumeNext(ctx)
		require.NoError(t, err)
		require.False(t, claimed)

		var status string
		require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_events WHERE id = $1`, otherEventID).Scan(&status))
		require.Equal(t, "Pending", status)
		run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
		require.NoError(t, err)
		require.Equal(t, "Queued", run.Status)
	})
}

func TestV2EventConsumerPreservesV1Isolation(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ConsumerHarness(t)

	v1 := seedLegacyV1CommissionWithResume(t, ctx, h.v2ProducerHarness, "v1-iso-consumer", "Sari Dewi")
	g2 := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-iso-consumer", 1)
	v2Committed := h.commitInitial(t, g2, true, true)

	var v1ClarificationID uuid.UUID
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT id FROM clarifications WHERE commission_id = $1`, v1.commissionID).Scan(&v1ClarificationID))

	// Publish one v1 Started event for the current v1 resume command (earlier timestamp) and one v2 Started event.
	v1EventID := uuid.New()
	v1Payload, err := json.Marshal(map[string]any{
		"type":            "CommissionAnalysisStarted",
		"schemaVersion":   1,
		"eventId":         v1EventID,
		"commandId":       v1.resumeCmdID,
		"commandType":     "ResumeCommissionAnalysis",
		"runId":           v1.runID,
		"commissionId":    v1.commissionID,
		"workspaceId":     v1.workspaceID,
		"briefVersion":    1,
		"clarificationId": v1ClarificationID,
		"replyRevision":   1,
		"occurredAt":      "2026-12-30T03:00:00Z",
	})
	require.NoError(t, err)
	_, err = h.agentPool.Exec(ctx, `
		INSERT INTO agent_events (id, event_type, schema_version, command_id, run_id, commission_id, workspace_id, payload, occurred_at)
		VALUES ($1, 'CommissionAnalysisStarted', 1, $2, $3, $4, $5, $6::jsonb, '2026-12-30T03:00:00Z')
	`, v1EventID, v1.resumeCmdID, v1.runID, v1.commissionID, v1.workspaceID, v1Payload)
	require.NoError(t, err)

	v2EventID := h.publishV2Event(t, v2Committed, "CommissionAnalysisStarted", "2026-12-30T03:00:05Z", map[string]any{})

	// V2EventConsumer claims ONLY the v2 event even though v1 event is older.
	require.Equal(t, 1, h.consumeAll(t))

	var v1EvStatus, v2EvStatus string
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_events WHERE id = $1`, v1EventID).Scan(&v1EvStatus))
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_events WHERE id = $1`, v2EventID).Scan(&v2EvStatus))
	require.Equal(t, "Pending", v1EvStatus, "v2 consumer must leave v1 events Pending")
	require.Equal(t, "Completed", v2EvStatus)

	// ReadV2Analysis ignores v1 Commissions.
	_, err = h.store.ReadV2Analysis(ctx, v1.workspaceID, v1.commissionID)
	require.ErrorIs(t, err, commission.ErrNotFound)

	// Legacy v1 EventConsumer claims ONLY the v1 event and leaves v2 state untouched.
	v1Consumer, err := commission.NewEventConsumer(h.apiPool, os.DirFS(h.v1Schemas))
	require.NoError(t, err)
	claimed, err := v1Consumer.ConsumeNext(ctx)
	require.NoError(t, err)
	require.True(t, claimed)
	claimed, err = v1Consumer.ConsumeNext(ctx)
	require.NoError(t, err)
	require.False(t, claimed)

	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_events WHERE id = $1`, v1EventID).Scan(&v1EvStatus))
	require.Equal(t, "Completed", v1EvStatus)
	var v1RunStatus string
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_runs WHERE id = $1`, v1.runID).Scan(&v1RunStatus))
	require.Equal(t, "Running", v1RunStatus)
}

func TestV2EventConsumerIgnoresMismatchedCommandInputOrder(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ConsumerHarness(t)
	g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-order-check", 1)
	committed := h.commitInitial(t, g, true, true)

	// Build a structurally valid event whose selectedSources order is reversed compared
	// to the committed command. (Bypass agent_events trigger via owner drop? No — verify
	// migration 00012 trigger itself rejects reordered input on INSERT, AND verify consumer
	// rejects mismatched input even if trigger were bypassed via a different command binding.)
	reorderedInput, err := json.Marshal(map[string]any{
		"workspaceId":     g.workspaceID,
		"commissionId":    g.commissionID,
		"runId":           committed.RunID,
		"briefVersion":    1,
		"serviceId":       g.serviceID,
		"serviceRevision": 1,
		"replies":         []any{},
		"instructionRefs": []any{},
		"selectedSources": []any{
			map[string]any{"kind": "ServicePolicy", "id": g.serviceID, "revision": 1},
			map[string]any{"kind": "Brief", "id": g.briefID, "revision": 1},
		},
		"autonomousRoundAvailable": true,
	})
	require.NoError(t, err)
	evID := uuid.New()
	evBytes := buildV2EventPayload(t, evID, committed.CommandID, "2026-12-30T03:55:00Z", reorderedInput, "CommissionAnalysisStarted", map[string]any{})
	_, err = h.agentPool.Exec(ctx, `
		INSERT INTO public.agent_events (
			id, event_type, schema_version, command_id, run_id, commission_id, workspace_id,
			deployment, fixture_generation, payload, occurred_at
		)
		VALUES ($1, 'CommissionAnalysisStarted', 2, $2, $3, $4, $5, $6, $7, $8::jsonb, '2026-12-30T03:55:00Z')
	`, evID, committed.CommandID, committed.RunID, committed.CommissionID, committed.WorkspaceID,
		h.deployment, h.generation, evBytes)
	require.Error(t, err, "database trigger must reject reordered RunInput against committed command")

	// Also prove consumer defense-in-depth if an event row has a mismatched occurred_at envelope vs row column.
	rawInput := extractRunInput(t, committed.Payload)
	mismatchID := uuid.New()
	mismatchBytes := buildV2EventPayload(t, mismatchID, committed.CommandID, "2026-12-30T03:55:01Z", rawInput, "CommissionAnalysisStarted", map[string]any{})
	_, err = h.agentPool.Exec(ctx, `
		INSERT INTO public.agent_events (
			id, event_type, schema_version, command_id, run_id, commission_id, workspace_id,
			deployment, fixture_generation, payload, occurred_at
		)
		VALUES ($1, 'CommissionAnalysisStarted', 2, $2, $3, $4, $5, $6, $7, $8::jsonb, '2026-12-30T03:59:59Z')
	`, mismatchID, committed.CommandID, committed.RunID, committed.CommissionID, committed.WorkspaceID,
		h.deployment, h.generation, mismatchBytes)
	require.NoError(t, err)
	h.consumeExpectClaimed(t)

	var evStatus string
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_events WHERE id = $1`, mismatchID).Scan(&evStatus))
	require.Equal(t, "DeadLettered", evStatus)
	run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "Queued", run.Status)
}
