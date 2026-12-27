import type { Content } from '../../src/mastra/agents/model-adapter/test-fixtures.ts'
import type { CommissionWorkerOptions } from '../../src/worker/types.ts'

import { describe, expect, it } from 'vitest'

import { createAgentDb } from '../../src/db/client.ts'
import { ScopedCommissionRepository } from '../../src/db/scoped-repository.ts'
import { HardSafetyBlockError } from '../../src/errors/stage-errors.ts'
import { liveAdapter } from '../../src/mastra/agents/model-adapter/test-fixtures.ts'
import { createCommissionTools } from '../../src/mastra/tools/commission-tools.ts'
import { enqueueAnalyzeCommand, enqueueResumeCommand } from '../fixtures.ts'
import { resolveTestAdminDatabaseUrl } from '../pg-harness.ts'
import { setupWorkerHarness } from './worker-test-harness.ts'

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
})
