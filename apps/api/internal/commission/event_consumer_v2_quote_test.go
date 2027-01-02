package commission_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/commission"
	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
)

func TestV2EventConsumerVerifiesImmutableQuoteCitations(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ConsumerHarness(t)
	g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-quote-immutable", 1)
	basis := h.seedRunQuoteBasis(t, g)
	committed := h.commitQuoteRun(t, g, basis)
	quote := h.calculateQuoteSnapshot(t, committed, basis)
	require.Equal(t, pricing.Money{Currency: "IDR", Amount: 60007}, quote.TotalAmount)
	require.Len(t, quote.AddOnLines, 1)
	require.Equal(t, pricing.Money{Currency: "IDR", Amount: 10002}, quote.AddOnLines[0].LineAmount)

	// A new catalog revision does not replace the Commission's active pricing basis.
	basis.ServiceRevision++
	basis.BasePrice.Amount = 900000
	_, err := h.iso.Pool.Exec(ctx, `UPDATE services SET base_price = $2 WHERE id = $1`, g.serviceID, basis.BasePrice.Amount)
	require.NoError(t, err)
	h.insertRunQuoteRevision(t, g, basis)
	var catalogRevision int64
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT revision FROM services WHERE id = $1`, g.serviceID).Scan(&catalogRevision))
	require.Equal(t, basis.ServiceRevision, catalogRevision)

	payload := h.quoteCompletedPayload(t, g, quote.QuoteRef, "/totalAmount", "/addOnLines/0/lineAmount",
		"/addOnsSubtotal", "/customItemsSubtotal", "/estimatedTurnaroundWorkingDays")
	h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2027-01-04T02:20:00Z", payload)
	h.consumeExpectClaimed(t)

	run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "Completed", run.Status)
	recommendation, err := json.Marshal(payload)
	require.NoError(t, err)
	require.JSONEq(t, string(recommendation), string(run.Recommendation))

	var stored, storedInput []byte
	var commandID, runID, workspaceID, commissionID uuid.UUID
	var mode, deployment string
	var generation int64
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `
		SELECT quote.snapshot, cmd.payload -> 'input', cmd.id, cmd.run_id, cmd.workspace_id,
		       cmd.commission_id, cmd.persisted_mode, cmd.deployment, cmd.fixture_generation
		FROM run_quote_calculations quote
		JOIN agent_commands cmd ON cmd.id = quote.command_id
		WHERE quote.id = $1
	`, quote.CalculationID).Scan(&stored, &storedInput, &commandID, &runID, &workspaceID,
		&commissionID, &mode, &deployment, &generation))
	require.Equal(t, committed.CommandID, commandID)
	require.Equal(t, committed.RunID, runID)
	require.Equal(t, g.workspaceID, workspaceID)
	require.Equal(t, g.commissionID, commissionID)
	require.Equal(t, "CommissionAgent", mode)
	require.Equal(t, h.deployment, deployment)
	require.Equal(t, h.generation, generation)
	require.JSONEq(t, string(extractRunInput(t, committed.Payload)), string(storedInput))
	expected, err := json.Marshal(quote)
	require.NoError(t, err)
	require.JSONEq(t, string(expected), string(stored))
}

func TestV2EventConsumerVerifiesMixedQuoteAndScheduleCitations(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name            string
		quotePointer    string
		schedulePointer string
		wantCompleted   bool
	}{
		{"accepts both verified snapshots", "/totalAmount", "/capacity/peakCount", true},
		{"accepts a verified Quote ref without a Quote Citation", "", "/capacity/peakCount", true},
		{"rejects valid Quote with invalid Schedule", "/totalAmount", "/capacity/unknown", false},
		{"rejects valid Schedule with invalid Quote", "/addOnLines/1/lineAmount", "/capacity/peakCount", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			ctx := t.Context()
			h := newV2ConsumerHarness(t)
			g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-quote-mixed", 1)
			h.configureMonToFriScheduleWorkspace(t, ctx, g.workspaceID, nil, "")
			basis := h.seedRunQuoteBasis(t, g)
			committed := h.commitQuoteRun(t, g, basis)
			quote := h.calculateQuoteSnapshot(t, committed, basis)
			schedule := h.calculateScheduleSnapshot(t, ctx, committed, time.Date(2027, 1, 4, 2, 0, 0, 0, time.UTC),
				"2027-01-04", nil, quote.EstimatedTurnaroundWorkingDays)
			payload := h.quoteCompletedPayload(t, g, quote.QuoteRef, tc.quotePointer)
			if tc.quotePointer == "" {
				payload["findings"] = payload["findings"].([]any)[:1]
			}
			payload["scheduleRef"] = schedule.ScheduleRef
			payload["findings"] = append(payload["findings"].([]any), calculationFinding(schedule.ScheduleRef, tc.schedulePointer))

			eventID := h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2027-01-04T02:20:00Z", payload)
			h.consumeExpectClaimed(t)
			if !tc.wantCompleted {
				h.requireRejectedQuoteCompletion(t, g, eventID, "InvalidStructuredOutput")
				return
			}

			run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
			require.NoError(t, err)
			require.Equal(t, "Completed", run.Status)
			expected, err := json.Marshal(payload)
			require.NoError(t, err)
			require.JSONEq(t, string(expected), string(run.Recommendation))
			draft := h.readQuoteDraft(t, g)
			require.NotNil(t, draft)
			require.NotNil(t, draft.Terms.Scope)
			require.Nil(t, draft.Terms.Amount)
			require.Equal(t, 1, h.quoteProcessedMarkers(t, eventID))
		})
	}
}

func TestV2EventConsumerRejectsUnverifiedQuoteCitations(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ConsumerHarness(t)

	foreign := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-quote-foreign", 1)
	foreignBasis := h.seedRunQuoteBasis(t, foreign)
	foreignRun := h.commitQuoteRun(t, foreign, foreignBasis)
	foreignQuote := h.calculateQuoteSnapshot(t, foreignRun, foreignBasis)
	fabricatedRef := pricing.QuoteCalculationRef{Kind: pricing.RefKindQuoteCalculation, ID: uuid.New()}

	for _, name := range []string{
		"fabricated top-level ref", "fabricated Citation only", "foreign Workspace", "other run in the same Commission",
		"ref disagrees with a verified Citation", "unsupported pointer", "malformed pointer", "out-of-range pointer",
		"missing amount in Quote snapshot", "null amount in Quote snapshot", "truncated snapshot with ref alone",
		"negative amount in Quote ref alone", "unsafe amount in Quote ref alone", "superseded Service basis",
	} {
		t.Run(name, func(t *testing.T) {
			ctx := t.Context()
			g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-quote-denied-"+uuid.NewString()[:8], 1)
			basis := h.seedRunQuoteBasis(t, g)
			committed := h.commitQuoteRun(t, g, basis)
			quote := h.calculateQuoteSnapshot(t, committed, basis)
			payload := h.quoteCompletedPayload(t, g, quote.QuoteRef, "/totalAmount")
			wantFailure := "InvalidStructuredOutput"

			switch name {
			case "fabricated top-level ref":
				payload["quoteRef"] = fabricatedRef
				payload["findings"] = payload["findings"].([]any)[:1]
			case "fabricated Citation only":
				delete(payload, "quoteRef")
				payload["findings"].([]any)[1] = calculationFinding(fabricatedRef, "/totalAmount")
			case "foreign Workspace":
				payload = h.quoteCompletedPayload(t, g, foreignQuote.QuoteRef, "/totalAmount")
			case "other run in the same Commission":
				committed = h.commitNextQuoteRun(t, committed)
			case "ref disagrees with a verified Citation":
				secondQuote := h.calculateQuoteSnapshot(t, committed, basis)
				payload["findings"].([]any)[1] = calculationFinding(secondQuote.QuoteRef, "/totalAmount")
			case "unsupported pointer":
				payload["findings"].([]any)[1] = calculationFinding(quote.QuoteRef, "/serviceRevision")
			case "malformed pointer":
				payload["findings"].([]any)[1] = calculationFinding(quote.QuoteRef, "/addOnLines/00/lineAmount")
			case "out-of-range pointer":
				payload["findings"].([]any)[1] = calculationFinding(quote.QuoteRef, "/addOnLines/1/lineAmount")
			case "missing amount in Quote snapshot", "null amount in Quote snapshot":
				ref := h.seedMalformedQuoteSnapshot(t, committed, quote, name)
				payload = h.quoteCompletedPayload(t, g, ref, "/totalAmount")
			case "truncated snapshot with ref alone", "negative amount in Quote ref alone", "unsafe amount in Quote ref alone":
				ref := h.seedMalformedQuoteSnapshot(t, committed, quote, name)
				payload = h.quoteCompletedPayload(t, g, ref, "/totalAmount")
				payload["findings"] = payload["findings"].([]any)[:1]
			case "superseded Service basis":
				basis.ServiceRevision++
				h.insertRunQuoteRevision(t, g, basis)
				_, err := h.iso.Pool.Exec(ctx, `
					UPDATE commission_service_bases SET active_service_revision = $2 WHERE commission_id = $1
				`, g.commissionID, basis.ServiceRevision)
				require.NoError(t, err)
				wantFailure = "StaleInput"
			}

			eventID := h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2027-01-04T02:20:00Z", payload)
			h.consumeExpectClaimed(t)
			h.requireRejectedQuoteCompletion(t, g, eventID, wantFailure)
		})
	}

	run, err := h.store.ReadV2Analysis(ctx, foreign.workspaceID, foreign.commissionID)
	require.NoError(t, err)
	require.Equal(t, "Queued", run.Status)
	require.Empty(t, run.Recommendation)
}

func TestV2EventConsumerQuoteCompletionKeepsEffectsAtomicOnRollbackAndReplay(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ConsumerHarness(t)
	g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-quote-replay", 1)
	basis := h.seedRunQuoteBasis(t, g)
	committed := h.commitQuoteRun(t, g, basis)
	quote := h.calculateQuoteSnapshot(t, committed, basis)
	payload := h.quoteCompletedPayload(t, g, quote.QuoteRef, "/totalAmount")
	delete(payload, "quoteRef") // A Citation can independently prove its source.
	eventID := h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2027-01-04T02:20:00Z", payload)

	_, err := h.iso.Pool.Exec(ctx, `ALTER TABLE drafts ADD CONSTRAINT reject_quote_draft CHECK (false)`)
	require.NoError(t, err)
	h.consumeExpectClaimed(t)
	var eventStatus string
	require.NoError(t, h.iso.Pool.QueryRow(ctx, `SELECT status FROM agent_events WHERE id = $1`, eventID).Scan(&eventStatus))
	require.Nil(t, h.readQuoteDraft(t, g))
	require.Zero(t, h.quoteProcessedMarkers(t, eventID))
	require.Equal(t, "Pending", eventStatus)
	run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "Queued", run.Status)
	require.Empty(t, run.Recommendation)

	_, err = h.iso.Pool.Exec(ctx, `ALTER TABLE drafts DROP CONSTRAINT reject_quote_draft`)
	require.NoError(t, err)
	_, err = h.iso.Pool.Exec(ctx, `UPDATE agent_events SET available_at = clock_timestamp() WHERE id = $1`, eventID)
	require.NoError(t, err)
	h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2027-01-04T02:20:01Z", payload)

	// Two concurrent consumers contend on the same run with different event IDs.
	var wg sync.WaitGroup
	start := make(chan struct{})
	errs := make(chan error, 2)
	for range 2 {
		wg.Go(func() {
			<-start
			_, err := h.consumer.ConsumeNext(ctx)
			errs <- err
		})
	}
	close(start)
	wg.Wait()
	close(errs)
	for err := range errs {
		require.NoError(t, err)
	}
	h.consumeAll(t)

	run, err = h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "Completed", run.Status)
	require.NotEmpty(t, run.Recommendation)
	draft := h.readQuoteDraft(t, g)
	require.NotNil(t, draft)
	require.Equal(t, int32(1), draft.Revision)
	require.Equal(t, 1, h.quoteProcessedMarkers(t, eventID))

	scope := "Designer confirmed the scope manually."
	saved, err := h.store.SaveDraft(ctx, g.workspaceID, g.commissionID, 1, commission.DraftTerms{Currency: "IDR", Scope: &scope}, nil)
	require.NoError(t, err)
	require.Equal(t, int32(2), saved.Revision)

	_, err = h.iso.Pool.Exec(ctx, `UPDATE agent_events SET status = 'Pending', available_at = clock_timestamp() WHERE id = $1`, eventID)
	require.NoError(t, err)
	invalid := h.quoteCompletedPayload(t, g, quote.QuoteRef, "/quoteRef/id")
	h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2027-01-04T02:20:02Z", invalid)
	require.Equal(t, 2, h.consumeAll(t))

	unchanged, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "Completed", unchanged.Status)
	require.JSONEq(t, string(run.Recommendation), string(unchanged.Recommendation))
	draft = h.readQuoteDraft(t, g)
	require.NotNil(t, draft)
	require.Equal(t, int32(2), draft.Revision)
	require.Equal(t, &scope, draft.Terms.Scope)
	require.Equal(t, 1, h.quoteProcessedMarkers(t, eventID))
}

func TestV2EventConsumerIgnoresQuoteCompletionFromRetiredGeneration(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	h := newV2ConsumerHarness(t)
	g := seedV2BusinessGraph(t, ctx, h.iso.Pool, "v2-quote-retired", 1)
	basis := h.seedRunQuoteBasis(t, g)
	committed := h.commitQuoteRun(t, g, basis)
	quote := h.calculateQuoteSnapshot(t, committed, basis)
	payload := h.quoteCompletedPayload(t, g, quote.QuoteRef, "/totalAmount")
	eventID := h.publishV2Event(t, committed, "CommissionAnalysisCompleted", "2027-01-04T02:20:00Z", payload)
	_, err := h.iso.Pool.Exec(ctx, `
		UPDATE analysis_queue_generations SET fixture_generation = $2 WHERE deployment = $1
	`, h.deployment, h.generation+1)
	require.NoError(t, err)
	h.consumeExpectClaimed(t)

	run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "Queued", run.Status)
	require.Empty(t, run.Recommendation)
	require.Nil(t, h.readQuoteDraft(t, g))
	require.Zero(t, h.quoteProcessedMarkers(t, eventID))
}

func (h v2ConsumerHarness) requireRejectedQuoteCompletion(t *testing.T, g seededV2BusinessGraph, eventID uuid.UUID, code string) {
	t.Helper()
	ctx := t.Context()
	run, err := h.store.ReadV2Analysis(ctx, g.workspaceID, g.commissionID)
	require.NoError(t, err)
	require.Equal(t, "Failed", run.Status)
	require.NotNil(t, run.Failure)
	require.Equal(t, code, run.Failure.Code)
	require.Empty(t, run.Recommendation)

	require.Nil(t, h.readQuoteDraft(t, g))
	require.Equal(t, 1, h.quoteProcessedMarkers(t, eventID))
}

func (h v2ConsumerHarness) readQuoteDraft(t *testing.T, g seededV2BusinessGraph) *commission.Draft {
	t.Helper()
	result, err := h.store.ReadDesignerCommission(t.Context(), g.workspaceID, g.commissionID)
	require.NoError(t, err)
	var draft *commission.Draft
	if len(result.Draft) > 0 {
		require.NoError(t, json.Unmarshal(result.Draft, &draft))
	}
	return draft
}

func (h v2ConsumerHarness) quoteProcessedMarkers(t *testing.T, eventID uuid.UUID) int {
	t.Helper()
	var count int
	require.NoError(t, h.iso.Pool.QueryRow(t.Context(), `SELECT count(*) FROM processed_events WHERE event_id = $1`, eventID).Scan(&count))
	return count
}

func (h v2ConsumerHarness) seedMalformedQuoteSnapshot(t *testing.T, run commission.CommittedV2AnalysisRun, quote pricing.AuthorizedQuoteResult, variant string) pricing.QuoteCalculationRef {
	t.Helper()
	quote.CalculationID = uuid.New()
	quote.QuoteRef.ID = quote.CalculationID
	raw, err := json.Marshal(quote)
	require.NoError(t, err)
	var snapshot map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(raw, &snapshot))
	switch variant {
	case "missing amount in Quote snapshot":
		snapshot["totalAmount"] = json.RawMessage(`{"currency":"IDR"}`)
	case "null amount in Quote snapshot":
		snapshot["totalAmount"] = json.RawMessage(`{"currency":"IDR","amount":null}`)
	case "truncated snapshot with ref alone":
		delete(snapshot, "totalAmount")
	case "negative amount in Quote ref alone":
		snapshot["totalAmount"] = json.RawMessage(`{"currency":"IDR","amount":-1}`)
	case "unsafe amount in Quote ref alone":
		snapshot["totalAmount"] = json.RawMessage(`{"currency":"IDR","amount":9007199254740992}`)
	}
	_, err = h.iso.Pool.Exec(t.Context(), `
		INSERT INTO run_quote_calculations (id, command_id, snapshot) VALUES ($1, $2, $3)
	`, quote.CalculationID, run.CommandID, snapshot)
	require.NoError(t, err)
	return quote.QuoteRef
}

func (h v2ConsumerHarness) commitNextQuoteRun(t *testing.T, previous commission.CommittedV2AnalysisRun) commission.CommittedV2AnalysisRun {
	t.Helper()
	ctx := t.Context()
	next := previous
	next.RunID = uuid.New()
	next.CommandID = uuid.New()
	_, err := h.iso.Pool.Exec(ctx, `
		INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status, created_at)
		VALUES ($1, $2, $3, 1, 'Queued', clock_timestamp())
	`, next.RunID, next.CommissionID, next.WorkspaceID)
	require.NoError(t, err)
	err = h.iso.Pool.QueryRow(ctx, `
		INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id,
			payload, persisted_mode, deployment, fixture_generation)
		SELECT $2, command_type, schema_version, $3, commission_id, workspace_id,
		       jsonb_set(jsonb_set(payload, '{commandId}', to_jsonb($2::uuid)), '{input,runId}', to_jsonb($3::uuid)),
		       persisted_mode, deployment, fixture_generation
		FROM agent_commands WHERE id = $1
		RETURNING payload
	`, previous.CommandID, next.CommandID, next.RunID).Scan(&next.Payload)
	require.NoError(t, err)
	return next
}

func (h v2ConsumerHarness) seedRunQuoteBasis(t *testing.T, g seededV2BusinessGraph) pricing.ServiceBasis {
	t.Helper()
	fixture, err := os.ReadFile(filepath.Join(h.contracts, "pricing", "v2", "conformance-cases.json"))
	require.NoError(t, err)
	var cases struct {
		Catalog map[string]pricing.ServiceBasis `json:"catalog"`
	}
	require.NoError(t, json.Unmarshal(fixture, &cases))
	basis := cases.Catalog["roundingServiceRev1"]
	basis.ServiceID = g.serviceID
	err = h.iso.Pool.QueryRow(t.Context(), `
		UPDATE services SET authoring_schema_version = 2, estimated_turnaround_days = NULL,
			commercial_usage_fee_type = NULL, commercial_usage_fee_amount = NULL, policy_source = NULL, base_price = $2
		WHERE id = $1 RETURNING revision
	`, g.serviceID, basis.BasePrice.Amount).Scan(&basis.ServiceRevision)
	require.NoError(t, err)
	h.insertRunQuoteRevision(t, g, basis)
	_, err = h.iso.Pool.Exec(t.Context(), `
		INSERT INTO commission_service_bases
			(commission_id, workspace_id, service_id, submitted_service_revision, active_service_revision)
		VALUES ($1, $2, $3, $4, $4)
	`, g.commissionID, g.workspaceID, g.serviceID, basis.ServiceRevision)
	require.NoError(t, err)
	return basis
}

func (h v2ConsumerHarness) commitQuoteRun(t *testing.T, g seededV2BusinessGraph, basis pricing.ServiceBasis) commission.CommittedV2AnalysisRun {
	t.Helper()
	committed, err := h.producer.CommitInitialRun(t.Context(), commission.InitialV2AnalysisInput{
		Deployment: h.deployment, FixtureGeneration: h.generation,
		WorkspaceID: g.workspaceID, CommissionID: g.commissionID,
		BriefID: g.briefID, BriefVersion: g.briefVersion, ServiceID: g.serviceID, ServiceRevision: basis.ServiceRevision,
		SelectedSources: []commission.SourceRef{
			{Kind: "Brief", ID: g.briefID, Revision: revPtr(g.briefVersion)},
			{Kind: "ServicePolicy", ID: g.serviceID, Revision: revPtr(basis.ServiceRevision)},
		},
		AutonomousRoundAvailable: true,
	})
	require.NoError(t, err)
	return committed
}

func (h v2ConsumerHarness) insertRunQuoteRevision(t *testing.T, g seededV2BusinessGraph, basis pricing.ServiceBasis) {
	t.Helper()
	_, err := h.iso.Pool.Exec(t.Context(), `
		INSERT INTO service_authoring_revisions
			(service_id, workspace_id, service_revision, slug, name, summary, service_intake_open,
			 public_designer_name, base_price_currency, base_price_amount, base_estimated_turnaround_working_days,
			 pricing_basis, policy_configuration, effective_policy, request_form)
		VALUES ($1, $2, $3, 'packaging', 'Packaging Illustration', 'Fixture', true, 'Fixture Studio',
			$4, $5, $6, $7, '{}', '{}', '{}')
	`, g.serviceID, g.workspaceID, basis.ServiceRevision, basis.BasePrice.Currency, basis.BasePrice.Amount,
		basis.BaseEstimatedTurnaroundWorkingDays, basis)
	require.NoError(t, err)
}

func (h v2ConsumerHarness) calculateQuoteSnapshot(t *testing.T, committed commission.CommittedV2AnalysisRun, basis pricing.ServiceBasis) pricing.AuthorizedQuoteResult {
	t.Helper()
	raw, err := json.Marshal(map[string]any{
		"commandId": committed.CommandID, "input": extractRunInput(t, committed.Payload), "mode": "CommissionAgent",
		"answers":    []any{},
		"selections": []map[string]any{{"addOnId": basis.AddOnGroups[0].Options[0].AddOnID, "quantity": 2}},
	})
	require.NoError(t, err)
	var request commission.RunQuoteRequest
	require.NoError(t, json.Unmarshal(raw, &request))
	result, err := h.store.CalculateRunQuote(t.Context(), h.deployment, request)
	require.NoError(t, err)
	return result
}

func (h v2ConsumerHarness) quoteCompletedPayload(t *testing.T, g seededV2BusinessGraph, ref pricing.QuoteCalculationRef, pointers ...string) map[string]any {
	t.Helper()
	payload := validV2CompletedPayload(g.briefID, h.briefBlockID(t, g.briefID, 1), g.serviceID)
	payload["quoteRef"] = ref
	// The first finding is Brief evidence. The second fixture finding cites legacy Service Policy.
	payload["findings"] = append(payload["findings"].([]any)[:1], calculationFinding(ref, pointers...))
	return payload
}

func calculationFinding(ref any, pointers ...string) map[string]any {
	citations := make([]any, 0, len(pointers))
	for _, pointer := range pointers {
		citations = append(citations, map[string]any{
			"source": ref, "locator": map[string]any{"kind": "CalculationLine", "pointer": pointer},
		})
	}
	return map[string]any{
		"kind": "Calculation", "text": "Calculation from the bound Go snapshot.", "citations": citations,
	}
}
