import type { ToolsInput } from '@mastra/core/agent'

import type { Content, Model } from '../../src/mastra/agents/model-adapter/test-fixtures.ts'
import type { BriefEvidenceClient } from '../../src/v2/brief-evidence-client.ts'
import type { BriefSourceRef, TrustedV2Invocation } from '../../src/v2/types.ts'
import type { CommissionWorkerOptions } from '../../src/worker/types.ts'
import type { V2CommissionWorkerOptions } from '../../src/worker/v2-commission-worker.ts'

import { Agent } from '@mastra/core/agent'
import { describe, expect, it, vi } from 'vitest'

import { createAgentDb } from '../../src/db/client.ts'
import { ScopedCommissionRepository } from '../../src/db/scoped-repository.ts'
import { HardSafetyBlockError } from '../../src/errors/stage-errors.ts'
import { liveAdapter } from '../../src/mastra/agents/model-adapter/test-fixtures.ts'
import { createCommissionTools } from '../../src/mastra/tools/commission-tools.ts'
import { createReadBriefEvidenceTool } from '../../src/v2/brief-evidence-tool.ts'
import { hasPrivateQueueMetadata } from '../../src/v2/events.ts'
import { createV2MastraModelAdapter } from '../../src/v2/model-adapter.ts'
import {
  createV2CommissionRequestContext,
  v2CommissionRequestContextSchema,
} from '../../src/v2/request-context.ts'
import { enqueueAnalyzeCommand, enqueueResumeCommand } from '../fixtures.ts'
import { resolveTestAdminDatabaseUrl } from '../pg-harness.ts'
import {
  buildV2AnalysisResult,
  buildV2RunInput,
  setupWorkerHarness,
  V2_TEST_DEPLOYMENT,
} from './worker-test-harness.ts'

describe.skipIf(!resolveTestAdminDatabaseUrl())('shared inference retry budget (#95)', () => {
  const harness = setupWorkerHarness()
  const {
    ambiguous,
    clear,
    clearId,
    createWorker,
    expireClaim,
    readCheckpoint,
    readCommand,
    readEvents,
    readRetryBudget,
    replayWithoutPayload,
    resumeCmd1,
    resumeCmd2,
    saveAnsweredClarification,
    suspendAmbiguousWithDeadlineGap,
  } = harness

  function createLiveWorker(
    produce: (callIndex: number, abortSignal?: AbortSignal) => Content | Promise<Content>,
    workerOptions: Partial<CommissionWorkerOptions> = {},
  ) {
    let callIndex = 0
    const db = createAgentDb(harness.env.agentPool)
    const tools = createCommissionTools({
      createRepository: scope => new ScopedCommissionRepository(db, scope),
    })
    const worker = createWorker({
      modelAdapter: liveAdapter(tools, (_prompt, abortSignal) => produce(++callIndex, abortSignal)),
      retryBaseDelayMs: 0,
      tools,
      ...workerOptions,
    })
    return { worker, getCalls: () => callIndex }
  }

  const validDraftJson = JSON.stringify({
    milestoneLabels: ['Sketch', 'Color', 'Final'],
    selectedAddOnIds: [],
    summary: 'Two full-body illustrations for commercial campaign.',
    unknowns: [],
    usageRights: { kind: 'Commercial', terms: 'Commercial campaign license.' },
    scope: {
      deliverables: ['Two full-body illustrations'],
      description: 'Two full-body illustrations for a commercial campaign.',
      exclusions: ['Rush fee not included'],
    },
  })
  const validDraftDecisionJson = JSON.stringify({
    decision: 'Draft',
    draft: JSON.parse(validDraftJson),
  })

  it('enforces 2 extra attempts across timeout, invalid structure, Mastra repair, and unprocessed redelivery with sanitized records', async () => {
    await enqueueAnalyzeCommand(harness.env.adminPool, clear)
    await harness.env.adminPool.query(
      'UPDATE agent_commands SET max_attempts = 5 WHERE id = $1',
      clearId,
    )

    const live = createLiveWorker(async callIndex => {
      if (callIndex === 1) {
        throw Object.assign(new Error('SECRET_PROVIDER_BODY'), { code: 'ETIMEDOUT' })
      }
      if (callIndex === 2) {
        return [{ type: 'text', text: '{"summary":1,"raw":"PRIVATE_PROMPT_MARKER"}' }]
      }
      // Simulate lease/process loss right after the third call returns invalid output,
      // before processed_commands and CommissionAnalysisFailed commit.
      await expireClaim()
      return [{ type: 'text', text: 'INVALID_REPAIR_PRIVATE_PROMPT_MARKER' }]
    })

    expect(await live.worker.processNextCommand()).toEqual({
      claimed: true,
      commandId: clear.commandId,
      status: 'LeaseLost',
    })
    expect(live.getCalls()).toBe(3)

    // Redeliver the unprocessed command: it must settle safe failure without calling inference again.
    expect(await live.worker.processNextCommand()).toEqual({
      claimed: true,
      commandId: clear.commandId,
      status: 'Failed',
    })
    expect(live.getCalls()).toBe(3)

    const budget = await readRetryBudget()
    expect(budget?.status).toBe('Exhausted')
    expect(budget?.terminal_failure_code).toBe('RetryExhausted')
    expect(budget?.ledger.extraAttempts.map(a => ({ origin: a.origin, reason: a.reason }))).toEqual(
      [
        { origin: 'Provider', reason: 'Timeout' },
        { origin: 'Mastra', reason: 'InvalidStructuredOutput' },
      ],
    )

    // Replay the now-processed command and verify alreadyProcessed deduplication.
    await replayWithoutPayload()
    expect(await live.worker.processNextCommand()).toEqual({
      alreadyProcessed: true,
      claimed: true,
      commandId: clear.commandId,
      status: 'Failed',
    })
    expect(live.getCalls()).toBe(3)

    const cmd = await readCommand()
    const checkpoint = await readCheckpoint()
    const events = await readEvents()
    const serialized = JSON.stringify({ budget, checkpoint, cmd, events })
    expect(serialized).not.toContain('SECRET_PROVIDER_BODY')
    expect(serialized).not.toContain('PRIVATE_PROMPT_MARKER')
    expect(events.filter(event => event.type === 'CommissionAnalysisFailed')).toHaveLength(1)
    expect(checkpoint?.state).toMatchObject({
      extraAttemptsUsed: 2,
      terminalFailureCode: 'RetryExhausted',
    })
  })

  it('charges unknown outcomes after lease loss, rejects competing spend and late responses, preserves Completed on 2 credits, and skips inference on replay', async () => {
    await enqueueAnalyzeCommand(harness.env.adminPool, clear)
    await harness.env.adminPool.query(
      'UPDATE agent_commands SET max_attempts = 5 WHERE id = $1',
      clearId,
    )

    const firstStarted = Promise.withResolvers<void>()
    const staleA = Promise.withResolvers<Content>()
    const workerA = createLiveWorker(
      () => {
        firstStarted.resolve()
        return staleA.promise
      },
      { leaseDurationMs: 1000, workerId: 'worker-a' },
    )

    const firstRun = workerA.worker.processNextCommand()
    await firstStarted.promise
    await expireClaim()

    const afterCrash = await readRetryBudget()
    expect(afterCrash?.status).toBe('Active')
    expect(afterCrash?.operations[0]?.status).toBe('Dispatched')
    expect(afterCrash?.ledger.extraAttempts).toHaveLength(0)

    const secondStarted = Promise.withResolvers<void>()
    const staleB = Promise.withResolvers<Content>()
    const workerB = createLiveWorker(
      () => {
        secondStarted.resolve()
        return staleB.promise
      },
      { leaseDurationMs: 1000, workerId: 'worker-b' },
    )
    const secondRun = workerB.worker.processNextCommand()
    await secondStarted.promise
    await expireClaim()

    const afterRetry1 = await readRetryBudget()
    expect(afterRetry1?.ledger.extraAttempts).toMatchObject([
      { origin: 'QueueRedelivery', reason: 'Timeout' },
    ])

    // Race two replacement workers for the final remaining credit.
    const workerC = createLiveWorker(() => [{ type: 'text', text: validDraftDecisionJson }], {
      workerId: 'worker-c',
    })
    const workerD = createLiveWorker(() => [{ type: 'text', text: validDraftDecisionJson }], {
      workerId: 'worker-d',
    })
    const race = await Promise.all([
      workerC.worker.processNextCommand(),
      workerD.worker.processNextCommand(),
    ])
    expect(race.filter(r => r.claimed)).toHaveLength(1)
    expect(race.find(r => r.claimed)).toMatchObject({
      alreadyProcessed: false,
      status: 'Completed',
    })
    expect(workerC.getCalls() + workerD.getCalls()).toBe(1)

    // Release late responses from workers A and B; neither may add events or alter budget.
    staleA.resolve([{ type: 'text', text: validDraftDecisionJson }])
    staleB.resolve([{ type: 'text', text: validDraftDecisionJson }])
    await Promise.allSettled([firstRun, secondRun])

    const completedBudget = await readRetryBudget()
    expect(completedBudget?.status).toBe('Terminal')
    expect(completedBudget?.terminal_failure_code).toBe('Completed')
    expect(completedBudget?.ledger.extraAttempts).toHaveLength(2)
    const attemptIds = completedBudget?.ledger.extraAttempts.map(a => a.attemptId)
    expect(new Set(attemptIds).size).toBe(2)

    const eventCountBeforeReplay = (await readEvents()).length
    await replayWithoutPayload()
    expect(await workerC.worker.processNextCommand()).toMatchObject({
      alreadyProcessed: true,
      status: 'Completed',
    })
    expect((await readEvents()).length).toBe(eventCountBeforeReplay)
    expect(workerC.getCalls() + workerD.getCalls()).toBe(1)
  })

  it('does not retry blocked failures or invalidated runs and grants a fresh Run its own retrying allowance', async () => {
    await enqueueAnalyzeCommand(harness.env.adminPool, clear)
    const blockedAdapter = createWorker({
      modelAdapter: {
        async analyze() {
          throw new HardSafetyBlockError('blocked policy output')
        },
      },
    })
    expect(await blockedAdapter.processNextCommand()).toMatchObject({ status: 'Failed' })
    const blockedBudget = await readRetryBudget()
    expect(blockedBudget?.status).toBe('Blocked')
    expect(blockedBudget?.terminal_failure_code).toBe('HardSafetyBlock')
    expect(blockedBudget?.ledger.extraAttempts).toHaveLength(0)

    // Run invalidated while provider call is in flight must stop with StaleInput and 0 extra attempts.
    const staleRunId = '20000000-0000-4000-8000-000000000098'
    const staleCommandId = '30000000-0000-4000-8000-000000000098'
    await harness.env.adminPool.query(
      `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
       VALUES ($1, $2, $3, 1, 'Queued')`,
      [staleRunId, clear.commissionId, clear.workspaceId],
    )
    await enqueueAnalyzeCommand(harness.env.adminPool, {
      commandId: staleCommandId,
      commissionId: clear.commissionId,
      runId: staleRunId,
      workspaceId: clear.workspaceId,
    })
    const staleLive = createLiveWorker(async () => {
      await harness.env.adminPool.query('UPDATE agent_runs SET invalidated = TRUE WHERE id = $1', [
        staleRunId,
      ])
      throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
    })
    expect(await staleLive.worker.processNextCommand()).toMatchObject({
      commandId: staleCommandId,
      status: 'Failed',
    })
    expect(staleLive.getCalls()).toBe(1)
    const staleBudget = await readRetryBudget(staleRunId)
    expect(staleBudget?.status).toBe('Blocked')
    expect(staleBudget?.terminal_failure_code).toBe('StaleInput')
    expect(staleBudget?.ledger.extraAttempts).toHaveLength(0)

    // Fresh Run gets its own allowance and can spend a retry even after prior runs stopped.
    const freshRunId = '20000000-0000-4000-8000-000000000099'
    const freshCommandId = '30000000-0000-4000-8000-000000000099'
    await harness.env.adminPool.query(
      `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
       VALUES ($1, $2, $3, 1, 'Queued')`,
      [freshRunId, clear.commissionId, clear.workspaceId],
    )
    await enqueueAnalyzeCommand(harness.env.adminPool, {
      commandId: freshCommandId,
      commissionId: clear.commissionId,
      runId: freshRunId,
      workspaceId: clear.workspaceId,
    })
    const freshLive = createLiveWorker(callIndex => {
      if (callIndex === 1) throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
      return [{ type: 'text', text: validDraftDecisionJson }]
    })
    expect(await freshLive.worker.processNextCommand()).toMatchObject({
      commandId: freshCommandId,
      status: 'Completed',
    })
    expect(freshLive.getCalls()).toBe(2)
    const freshBudget = await readRetryBudget(freshRunId)
    expect(freshBudget?.status).toBe('Terminal')
    expect(freshBudget?.terminal_failure_code).toBe('Completed')
    expect(freshBudget?.ledger.extraAttempts).toHaveLength(1)
  })

  it('gives a resumed Clarification its own initial step while sharing the run retry ledger', async () => {
    await harness.env.adminPool.query(
      `UPDATE briefs
       SET preferred_deadline = NULL,
           description = 'Maskot kedai kopi, belum pasti untuk penggunaan pribadi atau komersial.'
       WHERE commission_id = $1`,
      [ambiguous.commissionId],
    )
    await enqueueAnalyzeCommand(harness.env.adminPool, ambiguous)
    const analyzeLive = createLiveWorker(callIndex => {
      if (callIndex === 1) throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
      if (callIndex === 2) throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
      return [
        {
          type: 'text',
          text: JSON.stringify({
            decision: 'ClarificationNeeded',
            questions: [
              {
                question: 'Apakah karya ini untuk penggunaan pribadi atau promosi komersial?',
                topic: 'UsageRights',
              },
            ],
          }),
        },
      ]
    })
    expect(await analyzeLive.worker.processNextCommand()).toMatchObject({
      commandId: ambiguous.commandId,
      status: 'ClarificationNeeded',
    })
    const afterAnalyze = await readRetryBudget(ambiguous.runId)
    expect(afterAnalyze?.status).toBe('Active')
    expect(afterAnalyze?.ledger.extraAttempts).toHaveLength(2)

    const clarificationEvent = (await readEvents()).find(
      event => event.type === 'CommissionClarificationNeeded',
    )
    if (clarificationEvent?.type !== 'CommissionClarificationNeeded') {
      throw new Error('expected CommissionClarificationNeeded event')
    }
    await saveAnsweredClarification({
      clarificationId: clarificationEvent.clarificationId,
      questions: clarificationEvent.questions,
      replyRevision: 1,
      answers: [
        {
          answer: 'Commercial campaign use.',
          questionId: clarificationEvent.questions[0]!.questionId,
        },
      ],
    })
    await enqueueResumeCommand(harness.env.adminPool, {
      clarificationId: clarificationEvent.clarificationId,
      commandId: resumeCmd1,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })

    const resumeLive = createLiveWorker(() => [{ type: 'text', text: validDraftJson }])
    expect(await resumeLive.worker.processNextCommand()).toMatchObject({
      commandId: resumeCmd1,
      status: 'Completed',
    })
    expect(resumeLive.getCalls()).toBe(1)
    const afterResume = await readRetryBudget(ambiguous.runId)
    expect(afterResume?.status).toBe('Terminal')
    expect(afterResume?.terminal_failure_code).toBe('Completed')
    expect(afterResume?.ledger.extraAttempts).toHaveLength(2)
  })

  it('preserves the owning worker active retry budget when recovering an expired duplicate Resume', async () => {
    const { clarificationId, questions, usageQuestionId } = await suspendAmbiguousWithDeadlineGap()
    await saveAnsweredClarification({
      answers: [{ answer: 'Commercial campaign use.', questionId: usageQuestionId }],
      clarificationId,
      questions,
      replyRevision: 1,
    })
    await enqueueResumeCommand(harness.env.adminPool, {
      clarificationId,
      commandId: resumeCmd1,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })
    await enqueueResumeCommand(harness.env.adminPool, {
      clarificationId,
      commandId: resumeCmd2,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })

    const ownerStarted = Promise.withResolvers<void>()
    const ownerResponse = Promise.withResolvers<Content>()
    const ownerWorker = createLiveWorker(
      () => {
        ownerStarted.resolve()
        return ownerResponse.promise
      },
      { workerId: 'owner-worker' },
    )
    const ownerRun = ownerWorker.worker.processNextCommand()
    await ownerStarted.promise

    // Expire the duplicate Resume at max_attempts so recovery runs while ownerWorker is still active.
    try {
      await harness.env.adminPool.query(
        `UPDATE agent_commands
         SET status = 'Claimed', attempts = max_attempts, claimed_by = 'dup-worker',
             lease_expires_at = clock_timestamp()
         WHERE id = $1`,
        [resumeCmd2],
      )
      const recoveryWorker = createWorker({ workerId: 'recovery-worker' })
      expect(await recoveryWorker.processNextCommand()).toEqual({
        alreadyProcessed: false,
        claimed: true,
        commandId: resumeCmd2,
        status: 'Failed',
      })
      expect((await readRetryBudget(ambiguous.runId))?.status).toBe('Active')

      ownerResponse.resolve([{ type: 'text', text: validDraftJson }])
      expect(await ownerRun).toMatchObject({
        commandId: resumeCmd1,
        status: 'Completed',
      })
    } finally {
      ownerResponse.resolve([{ type: 'text', text: validDraftJson }])
      await Promise.allSettled([ownerRun])
    }
    expect((await readRetryBudget(ambiguous.runId))?.status).toBe('Terminal')
    expect((await readRetryBudget(ambiguous.runId))?.terminal_failure_code).toBe('Completed')
  })

  it('never charges initial tool-call decisions and completes within budget', async () => {
    await enqueueAnalyzeCommand(harness.env.adminPool, clear)
    const live = createLiveWorker(callIndex => {
      if (callIndex === 1) {
        return [
          {
            type: 'tool-call',
            input: '{}',
            toolCallId: 'tool-1',
            toolName: 'ReadStructuredPricing',
          },
        ]
      }
      return [{ type: 'text', text: validDraftDecisionJson }]
    })
    const result = await live.worker.processNextCommand()
    const budget = await readRetryBudget()
    expect(result, `budget=${JSON.stringify(budget)}`).toMatchObject({ status: 'Completed' })
    expect(live.getCalls()).toBe(2)
    expect(budget?.status).toBe('Terminal')
    expect(budget?.terminal_failure_code).toBe('Completed')
    expect(budget?.ledger.extraAttempts).toHaveLength(0)
  })

  describe('v2 durable inference retry budget and replay (#113)', () => {
    const {
      createV2Worker,
      enqueueV2Command,
      makeAvailable,
      readV2CommandRow,
      readV2EventRows,
      replayV2Command,
      setV2Generation,
    } = harness

    function createLiveV2Worker(
      produce: (callIndex: number) => Content | Promise<Content>,
      workerOptions: Partial<V2CommissionWorkerOptions> = {},
      agentOptions: { tools?: ToolsInput } = {},
    ) {
      let callIndex = 0
      const model: Model = {
        modelId: 'v2-test',
        provider: 'local',
        specificationVersion: 'v3',
        supportedUrls: {},
        async doGenerate() {
          const content = await produce(++callIndex)
          const hasToolCall = content.some(part => part.type === 'tool-call')
          return {
            content,
            finishReason: { raw: undefined, unified: hasToolCall ? 'tool-calls' : 'stop' },
            warnings: [],
            usage: {
              inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
              outputTokens: { reasoning: 0, text: 1, total: 1 },
            },
          }
        },
        async doStream() {
          throw new Error('Test model only supports generate')
        },
      }
      const agent = new Agent({
        id: 'v2-commission-agent',
        name: 'V2 Commission agent test',
        errorProcessorDefaults: false,
        instructions: 'Analyze the bound Commission Brief.',
        maxProcessorRetries: 0,
        maxRetries: 0,
        model,
        requestContextSchema: v2CommissionRequestContextSchema,
        ...(agentOptions.tools ? { tools: agentOptions.tools } : {}),
      })
      const worker = createV2Worker({
        modelAdapter: createV2MastraModelAdapter(agent),
        retryBaseDelayMs: 0,
        ...workerOptions,
      })
      return { agent, worker, getCalls: () => callIndex }
    }

    function buildOrderedV2RunInput(draftRevision: number) {
      return buildV2RunInput({
        autonomousRoundAvailable: false,
        draftRevision,
        instructionRefs: [
          {
            id: '20000000-0000-4000-8000-000000000206',
            kind: 'DesignerInstruction',
            revision: 3,
          },
          {
            id: '20000000-0000-4000-8000-000000000205',
            kind: 'DesignerInstruction',
            revision: 1,
          },
        ],
        replies: [
          {
            clarificationId: '80000000-0000-4000-8000-000000000002',
            replyRevision: 2,
          },
          {
            clarificationId: '80000000-0000-4000-8000-000000000001',
            replyRevision: 1,
          },
        ],
        selectedSources: [
          {
            id: '20000000-0000-4000-8000-000000000207',
            kind: 'RequestFormField',
            revision: 1,
          },
          {
            id: '21000000-0000-4000-8000-000000000001',
            kind: 'Brief',
            revision: 1,
          },
          {
            id: '11000000-0000-4000-8000-000000000001',
            kind: 'ServicePolicy',
            revision: 2,
          },
        ],
      })
    }

    const validV2CompletedDecisionJson = JSON.stringify({
      decision: 'Completed',
      result: buildV2AnalysisResult(),
    })

    it('enforces 2 extra attempts across timeout, invalid repeat, failed repair, and worker restart redelivery with exact ordered RunInput, sanitized records, and replay deduplication', async () => {
      await setV2Generation(1)
      const orderedInput = buildOrderedV2RunInput(2)
      const { commandId } = await enqueueV2Command({
        commandId: '40000000-0000-4000-8000-000000000301',
        fixtureGeneration: 1,
        input: orderedInput,
        maxAttempts: 5,
      })

      // First worker spends initial attempt (timeout) + 2 extra attempts (invalid repeat + failed repair),
      // then loses its lease right before terminal outcome commits.
      const worker1 = createLiveV2Worker(
        async callIndex => {
          if (callIndex === 1) {
            throw Object.assign(new Error('SECRET_V2_PROVIDER_TIMEOUT_BODY'), {
              code: 'ETIMEDOUT',
            })
          }
          if (callIndex === 2) {
            return [
              {
                type: 'text',
                text: '{"decision":"Completed","result":{"broken":"SECRET_V2_PROMPT_MARKER"}}',
              },
            ]
          }
          await expireClaim(commandId)
          return [{ type: 'text', text: 'INVALID_V2_REPAIR_SECRET_PROMPT_MARKER' }]
        },
        { workerId: 'v2-worker-1' },
      )

      expect(await worker1.worker.processNextCommand()).toEqual({
        claimed: true,
        commandId,
        status: 'LeaseLost',
      })
      expect(worker1.getCalls()).toBe(3)

      // Fresh V2CommissionWorker simulates restart / redelivery: must settle RetryExhausted with 0 new model calls.
      const worker2 = createLiveV2Worker(
        () => [{ type: 'text', text: validV2CompletedDecisionJson }],
        { workerId: 'v2-worker-2' },
      )
      expect(await worker2.worker.processNextCommand()).toEqual({
        claimed: true,
        commandId,
        status: 'Failed',
      })
      expect(worker2.getCalls()).toBe(0)

      const budget = await readRetryBudget(orderedInput.runId)
      expect(budget?.status).toBe('Exhausted')
      expect(budget?.terminal_failure_code).toBe('RetryExhausted')
      expect(budget?.ledger.schemaVersion).toBe(2)
      expect(budget?.ledger.runId).toBe(orderedInput.runId)
      expect(budget?.ledger.commandId).toBe(commandId)
      expect(
        budget?.ledger.extraAttempts.map(a => ({ origin: a.origin, reason: a.reason })),
      ).toEqual([
        { origin: 'Provider', reason: 'Timeout' },
        { origin: 'Mastra', reason: 'InvalidStructuredOutput' },
      ])
      const attemptIds = budget?.ledger.extraAttempts.map(a => a.attemptId) ?? []
      expect(new Set(attemptIds).size).toBe(2)

      const eventRows = await readV2EventRows(commandId)
      expect(eventRows.map(row => row.event_type)).toEqual([
        'CommissionAnalysisStarted',
        'CommissionAnalysisFailed',
      ])
      const failedRow = eventRows.find(row => row.event_type === 'CommissionAnalysisFailed')!
      expect(failedRow.deployment).toBe(V2_TEST_DEPLOYMENT)
      expect(failedRow.fixture_generation).toBe('1')
      expect(failedRow.event.input).toEqual(orderedInput)
      expect(failedRow.event.payload).toEqual({
        code: 'RetryExhausted',
        retryable: false,
        safeMessage: 'Analysis could not finish. You can continue manually.',
      })

      const cmd = await readV2CommandRow(commandId)
      const checkpoint = await readCheckpoint(orderedInput.runId)
      expect(cmd).toMatchObject({
        attempts: 2,
        last_error: 'Recommendation: RetryExhausted',
        status: 'DeadLettered',
      })
      expect(checkpoint?.status).toBe('Failed')
      expect(checkpoint?.state).toMatchObject({
        extraAttemptsUsed: 2,
        input: orderedInput,
        terminalFailureCode: 'RetryExhausted',
      })
      expect(hasPrivateQueueMetadata(checkpoint?.state)).toBe(false)

      const serialized = JSON.stringify({ budget, checkpoint, cmd, events: eventRows })
      expect(serialized).not.toContain('SECRET_V2_PROVIDER_TIMEOUT_BODY')
      expect(serialized).not.toContain('SECRET_V2_PROMPT_MARKER')
      expect(serialized).not.toContain('INVALID_V2_REPAIR_SECRET_PROMPT_MARKER')

      // Replay the failed/processed command: alreadyProcessed with 0 new inference calls and 0 duplicate events.
      await replayV2Command(commandId)
      expect(await worker2.worker.processNextCommand()).toEqual({
        alreadyProcessed: true,
        claimed: true,
        commandId,
        status: 'Failed',
      })
      expect(worker2.getCalls()).toBe(0)
      expect((await readV2EventRows(commandId)).map(row => row.id)).toEqual(
        eventRows.map(row => row.id),
      )
      expect(await readRetryBudget(orderedInput.runId)).toEqual(budget)
    })

    it('does not retry HardSafetyBlock, grants a fresh v2 Run its own 2-extra-call budget, and deduplicates completed replay', async () => {
      await setV2Generation(1)

      // 1. Non-retryable HardSafetyBlock spends 0 extra attempts.
      const blockedInput = buildV2RunInput()
      const blocked = await enqueueV2Command({
        commandId: '40000000-0000-4000-8000-000000000302',
        fixtureGeneration: 1,
        input: blockedInput,
      })
      const blockedWorker = createLiveV2Worker(
        () => {
          throw new HardSafetyBlockError('SECRET_V2_SAFETY_POLICY_DETAIL')
        },
        { workerId: 'v2-blocked-worker' },
      )
      expect(await blockedWorker.worker.processNextCommand()).toEqual({
        claimed: true,
        commandId: blocked.commandId,
        status: 'Failed',
      })
      expect(blockedWorker.getCalls()).toBe(1)

      const blockedBudget = await readRetryBudget(blockedInput.runId)
      expect(blockedBudget?.status).toBe('Blocked')
      expect(blockedBudget?.terminal_failure_code).toBe('HardSafetyBlock')
      expect(blockedBudget?.ledger.extraAttempts).toHaveLength(0)

      const blockedEvents = await readV2EventRows(blocked.commandId)
      expect(blockedEvents.map(row => row.event_type)).toEqual([
        'CommissionAnalysisStarted',
        'CommissionAnalysisFailed',
      ])
      expect(blockedEvents[1]!.event.payload).toEqual({
        code: 'HardSafetyBlock',
        retryable: false,
        safeMessage: 'Analysis did not pass the required safety check.',
      })
      expect(JSON.stringify(blockedEvents)).not.toContain('SECRET_V2_SAFETY_POLICY_DETAIL')

      // 2. Fresh v2 Run receives its own 2-extra-attempt budget and completes on the 3rd call.
      const freshRunId = '30000000-0000-4000-8000-000000000399'
      const freshInput = buildV2RunInput({ runId: freshRunId })
      await harness.env.adminPool.query(
        `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
         VALUES ($1, $2, $3, 1, 'Queued')`,
        [freshRunId, freshInput.commissionId, freshInput.workspaceId],
      )
      const fresh = await enqueueV2Command({
        commandId: '40000000-0000-4000-8000-000000000399',
        fixtureGeneration: 1,
        input: freshInput,
      })
      const freshWorker = createLiveV2Worker(
        callIndex => {
          if (callIndex === 1) {
            throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
          }
          if (callIndex === 2) {
            return [{ type: 'text', text: '{"decision":"Completed","result":{}}' }]
          }
          return [{ type: 'text', text: validV2CompletedDecisionJson }]
        },
        { workerId: 'v2-fresh-worker' },
      )

      expect(await freshWorker.worker.processNextCommand()).toEqual({
        alreadyProcessed: false,
        claimed: true,
        commandId: fresh.commandId,
        status: 'Completed',
      })
      expect(freshWorker.getCalls()).toBe(3)

      const freshBudget = await readRetryBudget(freshRunId)
      expect(freshBudget?.status).toBe('Terminal')
      expect(freshBudget?.terminal_failure_code).toBe('Completed')
      expect(freshBudget?.ledger.extraAttempts).toHaveLength(2)
      expect(new Set(freshBudget?.ledger.extraAttempts.map(a => a.attemptId)).size).toBe(2)

      const eventsBeforeReplay = await readV2EventRows(fresh.commandId)
      expect(eventsBeforeReplay.map(row => row.event_type)).toEqual([
        'CommissionAnalysisStarted',
        'CommissionAnalysisCompleted',
      ])

      // 3. Replay completed fresh Run: alreadyProcessed with 0 new inference calls and 0 duplicate events.
      await replayV2Command(fresh.commandId)
      expect(await freshWorker.worker.processNextCommand()).toEqual({
        alreadyProcessed: true,
        claimed: true,
        commandId: fresh.commandId,
        status: 'Completed',
      })
      expect(freshWorker.getCalls()).toBe(3)
      expect((await readV2EventRows(fresh.commandId)).map(row => row.id)).toEqual(
        eventsBeforeReplay.map(row => row.id),
      )
      expect(await readRetryBudget(freshRunId)).toEqual(freshBudget)
    })

    it('spends QueueRedelivery slot across fresh v2 workers on mid-flight lease loss and exhausts on worker 3 with 3 total calls', async () => {
      await setV2Generation(1)
      const orderedInput = buildOrderedV2RunInput(3)
      const { commandId } = await enqueueV2Command({
        commandId: '40000000-0000-4000-8000-000000000303',
        fixtureGeneration: 1,
        input: orderedInput,
        maxAttempts: 5,
      })

      // Worker 1 dispatches call 1 and loses its lease while in flight (0 extra attempts, operation 'Dispatched').
      const worker1 = createLiveV2Worker(
        async () => {
          await expireClaim(commandId)
          throw Object.assign(new Error('SECRET_WORKER1_IN_FLIGHT_TIMEOUT'), {
            code: 'ETIMEDOUT',
          })
        },
        { workerId: 'v2-redelivery-worker-1' },
      )
      expect(await worker1.worker.processNextCommand()).toEqual({
        claimed: true,
        commandId,
        status: 'LeaseLost',
      })
      expect(worker1.getCalls()).toBe(1)

      const budgetAfterWorker1 = await readRetryBudget(orderedInput.runId)
      expect(budgetAfterWorker1?.status).toBe('Active')
      expect(budgetAfterWorker1?.ledger.extraAttempts).toHaveLength(0)
      expect(budgetAfterWorker1?.operations).toHaveLength(1)
      expect(budgetAfterWorker1?.operations[0]?.status).toBe('Dispatched')

      // Worker 2 (fresh instance) redelivers -> spends slot 1 (QueueRedelivery / Timeout),
      // gets invalid structured output -> spends slot 2 (Mastra / InvalidStructuredOutput),
      // then loses its lease during the repair attempt.
      const worker2 = createLiveV2Worker(
        async callIndex => {
          if (callIndex === 1) {
            return [{ type: 'text', text: '{"decision":"Completed","result":{"bad":"SECRET"}}' }]
          }
          await expireClaim(commandId)
          return [{ type: 'text', text: 'INVALID_REPAIR_OUTPUT' }]
        },
        { workerId: 'v2-redelivery-worker-2' },
      )
      expect(await worker2.worker.processNextCommand()).toEqual({
        claimed: true,
        commandId,
        status: 'LeaseLost',
      })
      expect(worker2.getCalls()).toBe(2)

      // Worker 3 (fresh instance) redelivers -> dispatches 0 further calls (3 total across all workers)
      // and settles Exhausted / RetryExhausted with exact ordered RunInput and 2 distinct attemptIds.
      const worker3 = createLiveV2Worker(
        () => [{ type: 'text', text: validV2CompletedDecisionJson }],
        { workerId: 'v2-redelivery-worker-3' },
      )
      expect(await worker3.worker.processNextCommand()).toEqual({
        claimed: true,
        commandId,
        status: 'Failed',
      })
      expect(worker3.getCalls()).toBe(0)
      expect(worker1.getCalls() + worker2.getCalls() + worker3.getCalls()).toBe(3)

      const finalBudget = await readRetryBudget(orderedInput.runId)
      expect(finalBudget?.status).toBe('Exhausted')
      expect(finalBudget?.terminal_failure_code).toBe('RetryExhausted')
      expect(
        finalBudget?.ledger.extraAttempts.map(a => ({ origin: a.origin, reason: a.reason })),
      ).toEqual([
        { origin: 'QueueRedelivery', reason: 'Timeout' },
        { origin: 'Mastra', reason: 'InvalidStructuredOutput' },
      ])
      expect(new Set(finalBudget?.ledger.extraAttempts.map(a => a.attemptId)).size).toBe(2)

      const eventRows = await readV2EventRows(commandId)
      expect(eventRows.map(row => row.event_type)).toEqual([
        'CommissionAnalysisStarted',
        'CommissionAnalysisFailed',
      ])
      expect(eventRows[1]!.event.input).toEqual(orderedInput)
      expect(eventRows[1]!.event.payload).toMatchObject({
        code: 'RetryExhausted',
        retryable: false,
      })
    })

    it('retries a v2 command with remaining budget via Retried status and completes cleanly on the next claim', async () => {
      await setV2Generation(1)
      const input = buildV2RunInput()
      const { commandId } = await enqueueV2Command({
        commandId: '40000000-0000-4000-8000-000000000304',
        fixtureGeneration: 1,
        input,
        maxAttempts: 3,
      })

      let calls = 0
      const analyze = vi.fn(async () => {
        calls += 1
        if (calls === 1) {
          throw Object.assign(new Error('transient timeout'), { code: 'ETIMEDOUT' })
        }
        return { kind: 'Completed' as const, result: buildV2AnalysisResult() }
      })
      const worker = createV2Worker({
        modelAdapter: { analyze, managesRetryBudget: false },
        retryBaseDelayMs: 0,
        workerId: 'v2-retry-worker',
      })

      // Attempt 1 fails with retryable error -> schedules queue retry (Retried).
      expect(await worker.processNextCommand()).toEqual({
        claimed: true,
        commandId,
        retryDelayMs: 0,
        status: 'Retried',
      })
      expect(analyze).toHaveBeenCalledTimes(1)
      expect(await readV2CommandRow(commandId)).toMatchObject({
        attempts: 1,
        claimed_by: null,
        last_error: 'Model: Timeout',
        lease_expires_at: null,
        status: 'Pending',
      })
      expect(await readCheckpoint(input.runId)).toMatchObject({
        status: 'Running',
        state: {
          attempt: 1,
          failureCode: 'Timeout',
          retryable: true,
        },
      })

      // Attempt 2 claims and succeeds cleanly without duplicating CommissionAnalysisStarted.
      await makeAvailable(commandId)
      expect(await worker.processNextCommand()).toEqual({
        alreadyProcessed: false,
        claimed: true,
        commandId,
        status: 'Completed',
      })
      expect(analyze).toHaveBeenCalledTimes(2)
      expect(await readV2CommandRow(commandId)).toMatchObject({
        attempts: 2,
        status: 'Completed',
      })
      expect((await readV2EventRows(commandId)).map(row => row.event_type)).toEqual([
        'CommissionAnalysisStarted',
        'CommissionAnalysisCompleted',
      ])
      const budget = await readRetryBudget(input.runId)
      expect(budget?.status).toBe('Terminal')
      expect(budget?.terminal_failure_code).toBe('Completed')
      expect(budget?.ledger.extraAttempts).toHaveLength(1)
    })

    function createFakeBriefEvidenceTool(source: BriefSourceRef, value: string) {
      const calls: Array<{
        boundBriefId: string
        commandId: string
        hasSignal: boolean
        input: TrustedV2Invocation['input']
        locator: unknown
      }> = []
      const client: BriefEvidenceClient = {
        endpointUrl: 'http://127.0.0.1:0/internal/v2/brief-evidence',
        async readBriefEvidence(context, locator, callOptions) {
          calls.push({
            boundBriefId: context.boundBriefId,
            commandId: context.commandId,
            hasSignal: callOptions?.signal instanceof AbortSignal,
            input: context.input,
            locator,
          })
          if (locator.kind !== 'Field') {
            throw new Error(`Unexpected locator kind: ${locator.kind}`)
          }
          return { locator, source, value }
        },
      }
      return { calls, tool: createReadBriefEvidenceTool({ client }) }
    }

    const readDescriptionToolCall: Content = [
      {
        type: 'tool-call',
        input: JSON.stringify({ locator: { kind: 'Field', pointer: '/description' } }),
        toolCallId: 'call-read-brief-1',
        toolName: 'readBriefEvidence',
      },
    ]

    it('calls a caller-supplied readBriefEvidence tool through a real Agent without pre-registration and records completion events', async () => {
      await setV2Generation(1)
      const input = buildV2RunInput()
      const boundBrief = input.selectedSources.find(
        (source): source is BriefSourceRef => source.kind === 'Brief',
      )!
      const { commandId } = await enqueueV2Command({
        commandId: '40000000-0000-4000-8000-000000000305',
        fixtureGeneration: 1,
        input,
      })
      const scoped = createFakeBriefEvidenceTool(boundBrief, 'Brand mascot brief.')
      const live = createLiveV2Worker(
        callIndex =>
          callIndex === 1
            ? readDescriptionToolCall
            : [{ type: 'text', text: validV2CompletedDecisionJson }],
        {
          briefEvidenceTool: scoped.tool,
          workerId: 'v2-evidence-tool-worker',
        },
      )

      expect(await live.worker.processNextCommand()).toEqual({
        alreadyProcessed: false,
        claimed: true,
        commandId,
        status: 'Completed',
      })
      expect(live.getCalls()).toBe(2)
      expect(scoped.calls).toEqual([
        {
          boundBriefId: boundBrief.id,
          commandId,
          hasSignal: true,
          input,
          locator: { kind: 'Field', pointer: '/description' },
        },
      ])

      const eventRows = await readV2EventRows(commandId)
      expect(eventRows.map(row => row.event_type).toSorted()).toEqual([
        'CommissionAnalysisCompleted',
        'CommissionAnalysisStarted',
        'CommissionToolCallRecorded',
      ])
      const toolEvent = eventRows.find(row => row.event_type === 'CommissionToolCallRecorded')!
      expect(toolEvent.event.input).toEqual(input)
      expect(toolEvent.event.payload).toEqual({
        durationMs: expect.any(Number),
        origin: 'Model',
        status: 'Succeeded',
        summary: { kind: 'SourceRead', recordCount: 1 },
        tool: 'readBriefEvidence',
        warnings: [],
      })
      const budget = await readRetryBudget(input.runId)
      expect(budget?.status).toBe('Terminal')
      expect(budget?.terminal_failure_code).toBe('Completed')
      expect(budget?.ledger.extraAttempts).toHaveLength(0)
    })

    it('overrides a preconfigured readBriefEvidence tool per call without mutating the shared Agent across budgeted and unbudgeted runs', async () => {
      await setV2Generation(1)
      const input = buildV2RunInput()
      const boundBrief = input.selectedSources.find(
        (source): source is BriefSourceRef => source.kind === 'Brief',
      )!
      const { commandId } = await enqueueV2Command({
        commandId: '40000000-0000-4000-8000-000000000306',
        fixtureGeneration: 1,
        input,
      })
      const preconfigured = createFakeBriefEvidenceTool(boundBrief, 'Preconfigured evidence.')
      const budgetedScoped = createFakeBriefEvidenceTool(boundBrief, 'Budgeted scoped evidence.')
      const unbudgetedScoped = createFakeBriefEvidenceTool(
        boundBrief,
        'Unbudgeted scoped evidence.',
      )
      let callIndex = 0
      const live = createLiveV2Worker(
        () => {
          callIndex += 1
          return callIndex % 2 === 1
            ? readDescriptionToolCall
            : [{ type: 'text', text: validV2CompletedDecisionJson }]
        },
        {
          briefEvidenceTool: budgetedScoped.tool,
          workerId: 'v2-evidence-override-worker',
        },
        { tools: { readBriefEvidence: preconfigured.tool } },
      )

      // Budgeted run via worker must execute the caller-supplied scoped tool instead of the Agent's preconfigured tool.
      expect(await live.worker.processNextCommand()).toEqual({
        alreadyProcessed: false,
        claimed: true,
        commandId,
        status: 'Completed',
      })
      expect(budgetedScoped.calls).toHaveLength(1)
      expect(preconfigured.calls).toHaveLength(0)
      const eventRows = await readV2EventRows(commandId)
      expect(eventRows.map(row => row.event_type).toSorted()).toEqual([
        'CommissionAnalysisCompleted',
        'CommissionAnalysisStarted',
        'CommissionToolCallRecorded',
      ])

      const adapter = createV2MastraModelAdapter(live.agent)
      const invocation: TrustedV2Invocation = {
        boundBrief,
        boundBriefId: boundBrief.id,
        commandId,
        input,
        mode: 'CommissionAgent',
        schemaVersion: 2,
        queueMetadata: {
          id: commandId,
          commandType: 'AnalyzeCommission',
          commissionId: input.commissionId,
          deployment: V2_TEST_DEPLOYMENT,
          fixtureGeneration: 1,
          persistedMode: 'CommissionAgent',
          runId: input.runId,
          schemaVersion: 2,
          workspaceId: input.workspaceId,
          lease: {
            attempt: 1,
            claimedBy: 'v2-evidence-override-worker',
            leaseExpiresAt: new Date('2026-12-28T03:05:00Z'),
          },
        },
      }
      const requestContext = createV2CommissionRequestContext(invocation)
      const referenceTime = new Date('2026-12-28T03:00:00Z')

      // Unbudgeted run with a second scoped tool must execute only that run's tool.
      const unbudgetedWithTool = await adapter.analyze({
        invocation,
        referenceTime,
        requestContext,
        tools: { readBriefEvidence: unbudgetedScoped.tool },
      })
      expect(unbudgetedWithTool.kind).toBe('Completed')
      expect(unbudgetedScoped.calls).toHaveLength(1)
      expect(budgetedScoped.calls).toHaveLength(1)
      expect(preconfigured.calls).toHaveLength(0)

      // Unbudgeted run with no caller-supplied tool must fall back to the untouched preconfigured tool.
      const unbudgetedDefault = await adapter.analyze({
        invocation,
        referenceTime,
        requestContext,
      })
      expect(unbudgetedDefault.kind).toBe('Completed')
      expect(preconfigured.calls).toHaveLength(1)
      expect(budgetedScoped.calls).toHaveLength(1)
      expect(unbudgetedScoped.calls).toHaveLength(1)
    })
  })
})
