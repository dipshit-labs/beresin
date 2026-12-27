import type { AnalysisResult } from '../../src/contracts/messages.ts'
import type { CommissionWorkerOptions, ProcessResult } from '../../src/worker/types.ts'
import type { IsolatedAgentTestEnv } from '../pg-harness.ts'

import { ErrorCategory, ErrorDomain, MastraError } from '@mastra/core/error'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { validateEvent } from '../../src/contracts/messages.ts'
import { ScopedCommissionRepository } from '../../src/db/scoped-repository.ts'
import { DataUnavailableError } from '../../src/errors/stage-errors.ts'
import { createStubCommissionModelAdapter } from '../../src/mastra/agents/model-adapter/stub-adapter.ts'
import { claimNextCommand, LeaseLostError } from '../../src/queue/command-queue.ts'
import { CommissionWorker } from '../../src/worker/commission-worker.ts'
import {
  enqueueAnalyzeCommand,
  enqueueResumeCommand,
  FIXTURE_REFERENCE_TIME,
  seedSyntheticWorkspaces,
  WORKSPACE_A,
} from '../fixtures.ts'
import { createIsolatedAgentTestEnv, resolveTestAdminDatabaseUrl } from '../pg-harness.ts'

const clear = {
  commandId: WORKSPACE_A.clearCommandId,
  commissionId: WORKSPACE_A.clearCommissionId,
  runId: WORKSPACE_A.clearRunId,
  workspaceId: WORKSPACE_A.workspaceId,
}
const clearId = [clear.commandId]

function transportFailure() {
  const cause = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
  const call = Object.assign(
    new Error('Cannot connect to API: private provider detail', { cause }),
    {
      name: 'AI_APICallError',
      isRetryable: true,
    },
  )
  return new MastraError(
    { id: 'LLM_REQUEST_FAILED', category: ErrorCategory.THIRD_PARTY, domain: ErrorDomain.LLM },
    call,
  )
}

describe.skipIf(!resolveTestAdminDatabaseUrl())('CommissionWorker with PostgreSQL', () => {
  let env: IsolatedAgentTestEnv

  beforeAll(async () => {
    env = await createIsolatedAgentTestEnv()
    await seedSyntheticWorkspaces(env.adminPool)
  })

  beforeEach(async () => {
    await env.adminPool.query(`
      DELETE FROM agent_events;
      DELETE FROM agent_commands;
      DELETE FROM clarifications;
      DELETE FROM agent_workflow.processed_commands;
      DELETE FROM agent_workflow.workflow_checkpoints;
      UPDATE agent_runs
      SET brief_version = 1,
          clarification_id = NULL,
          reply_revision = NULL,
          status = 'Queued',
          invalidated = FALSE;
    `)
  })

  afterAll(async () => {
    await env?.cleanup()
  })

  function createWorker(options: Partial<CommissionWorkerOptions> = {}) {
    return new CommissionWorker({
      modelAdapter: createStubCommissionModelAdapter(),
      pool: env.agentPool,
      workerId: 'worker-a',
      now: () => FIXTURE_REFERENCE_TIME,
      ...options,
    })
  }

  async function readEvents() {
    const { rows } = await env.adminPool.query<{ payload: unknown }>(
      'SELECT payload FROM agent_events',
    )
    return rows.map(({ payload }) => validateEvent(payload))
  }

  async function readCheckpoint(runId: string = clear.runId) {
    const { rows } = await env.adminPool.query<{ state: Record<string, unknown>; status: string }>(
      'SELECT status, state FROM agent_workflow.workflow_checkpoints WHERE run_id = $1',
      [runId],
    )
    return rows[0]
  }

  async function readCommand() {
    const { rows } = await env.adminPool.query<{
      attempts: number
      claimed_by: string | null
      delay_ms: number
      is_future: boolean
      last_error: string | null
      lease_expires_at: Date | null
      status: string
    }>(
      `SELECT status, attempts, last_error, claimed_by, lease_expires_at,
              available_at > now() AS is_future,
              (EXTRACT(EPOCH FROM available_at - updated_at) * 1000)::float8 AS delay_ms
       FROM agent_commands WHERE id = $1`,
      clearId,
    )
    return rows[0]
  }

  const makeAvailable = () =>
    env.adminPool.query('UPDATE agent_commands SET available_at = now() WHERE id = $1', clearId)

  const expireClaim = () =>
    env.adminPool.query(
      'UPDATE agent_commands SET lease_expires_at = clock_timestamp() WHERE id = $1',
      clearId,
    )

  async function whileLocked<T>(
    query: string,
    run: () => Promise<T>,
    values?: string[],
  ): Promise<T> {
    const client = await env.adminPool.connect()
    try {
      await client.query('BEGIN')
      await client.query(query, values)
      return await run()
    } finally {
      try {
        await client.query('ROLLBACK')
      } finally {
        client.release()
      }
    }
  }

  const replayWithoutPayload = () =>
    env.adminPool.query(
      `UPDATE agent_commands SET status = 'Pending', attempts = 0, payload = 'null'::jsonb WHERE id = $1`,
      clearId,
    )

  it('completes a clear Brief with validated Draft and safe tool events', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    expect(await createWorker().processNextCommand()).toEqual({
      alreadyProcessed: false,
      claimed: true,
      commandId: clear.commandId,
      status: 'Completed',
    })
    expect(await readCommand()).toMatchObject({ status: 'Completed' })
    expect(await readCheckpoint()).toMatchObject({ status: 'Completed' })

    const events = await readEvents()
    const tools = events.filter(event => event.type === 'CommissionToolCallRecorded')
    expect(events).toHaveLength(9)
    expect(events.filter(event => event.type === 'CommissionAnalysisStarted')).toHaveLength(1)
    expect(tools.map(event => event.toolName).sort()).toEqual([
      'CalculateQuote',
      'CheckCapacity',
      'ReadBrief',
      'ReadServicePolicy',
      'ReadStructuredPricing',
      'ReadWorkingHours',
      'ReadWorkload',
    ])
    const completed = events.find(event => event.type === 'CommissionAnalysisCompleted')!
    expect(completed.quote).toMatchObject({
      baseAmount: 350000,
      rushFeeAmount: 0,
      totalAmount: 350000,
      usageRightsAmount: 0,
    })
    expect(completed.schedule.projectedDeliveryDate).toBe('2027-01-12')
    expect(completed.recommendation.summary).toContain('Rekomendasi draf')
  })

  it('computes commercial usage, add-on, rush fee, and Capacity overlaps for an ambiguous Brief', async () => {
    await enqueueAnalyzeCommand(env.adminPool, {
      commandId: WORKSPACE_A.ambiguousCommandId,
      commissionId: WORKSPACE_A.ambiguousCommissionId,
      runId: WORKSPACE_A.ambiguousRunId,
      workspaceId: WORKSPACE_A.workspaceId,
    })
    const worker = createWorker({
      modelAdapter: createStubCommissionModelAdapter({
        overridesByCommissionId: {
          [WORKSPACE_A.ambiguousCommissionId]: {
            selectedAddOnIds: [WORKSPACE_A.mascotAddOnId],
            usageRights: 'Commercial',
            unknowns: [
              {
                description: 'Belum jelas apakah promosi mencakup iklan berbayar.',
                topic: 'UsageRights',
              },
            ],
          },
        },
      }),
    })
    expect((await worker.processNextCommand()).status).toBe('Completed')

    const completed = (await readEvents()).find(
      event => event.type === 'CommissionAnalysisCompleted',
    )!
    expect(completed.quote).toEqual({
      addOns: [{ id: WORKSPACE_A.mascotAddOnId, amount: 150000, label: 'Format media sosial' }],
      baseAmount: 800000,
      currency: 'IDR',
      rushFeeAmount: 160000,
      totalAmount: 1350000,
      usageRightsAmount: 240000,
    })
    expect(completed.schedule).toMatchObject({
      capacity: { exceedsSoftLimit: true },
      earliestFeasibleDeliveryDate: '2027-02-05',
      projectedDeliveryDate: '2027-01-19',
    })
    expect(completed.schedule.capacity.overlappingCommitments).toHaveLength(3)
    expect(completed.warnings.map(w => w.code)).toEqual(
      expect.arrayContaining(['CapacityExceeded', 'RushDeadline']),
    )
  })

  it('allows only one concurrent claim of a pending command', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const claims = await Promise.all(
      ['worker-a', 'worker-b'].map(workerId =>
        claimNextCommand(env.agentPool, { leaseDurationMs: 60_000, workerId }),
      ),
    )
    expect(claims.filter(claim => claim !== null)).toMatchObject([{ id: clear.commandId }])
  })

  it('deduplicates a completed replay even with a missing command payload', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const worker = createWorker()
    expect((await worker.processNextCommand()).alreadyProcessed).toBe(false)
    const before = await readEvents()
    await replayWithoutPayload()

    expect(await worker.processNextCommand()).toMatchObject({
      alreadyProcessed: true,
      status: 'Completed',
    })
    expect(await readCommand()).toMatchObject({ status: 'Completed' })
    expect((await readEvents()).map(event => event.eventId).sort()).toEqual(
      before.map(event => event.eventId).sort(),
    )
  })

  it.each(['malformed payload', 'stale revision'])(
    'dead-letters a %s and keeps Failed on replay',
    async kind => {
      await enqueueAnalyzeCommand(env.adminPool, { ...clear, briefVersion: 3 })
      if (kind === 'malformed payload') {
        await env.adminPool.query(
          `UPDATE agent_commands SET payload = payload - 'commissionId' WHERE id = $1`,
          clearId,
        )
      }
      const worker = createWorker()
      expect((await worker.processNextCommand()).status).toBe('Failed')
      const before = await readCommand()
      expect(before).toMatchObject({
        attempts: 1,
        last_error: 'Input: InputUnavailable',
        status: 'DeadLettered',
      })
      const events = await readEvents()
      expect(events).toMatchObject([
        {
          type: 'CommissionAnalysisFailed',
          briefVersion: 3,
          failure: { attempts: 1, code: 'InputUnavailable', stage: 'Input' },
        },
      ])

      await replayWithoutPayload()
      expect(await worker.processNextCommand()).toMatchObject({
        alreadyProcessed: true,
        status: 'Failed',
      })
      expect(await readCommand()).toMatchObject({
        last_error: before.last_error,
        status: 'DeadLettered',
      })
      expect(await readEvents()).toEqual(events)
    },
  )

  it('backs off a wrapped transport failure without persisting its tool log or adding another Started', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const stub = createStubCommissionModelAdapter()
    const analyze = vi
      .fn(stub.analyze)
      .mockImplementationOnce(async ({ requestContext, tools }) => {
        await tools.ReadBrief.execute!({}, { requestContext })
        throw transportFailure()
      })
    const worker = createWorker({ modelAdapter: { analyze }, retryBaseDelayMs: 5000 })

    expect(await worker.processNextCommand()).toMatchObject({
      retryDelayMs: 5000,
      status: 'Retried',
    })
    expect(await readCommand()).toMatchObject({
      attempts: 1,
      claimed_by: null,
      delay_ms: 5000,
      is_future: true,
      last_error: 'Model: ModelUnavailable',
      status: 'Pending',
    })
    expect(await readCheckpoint()).toMatchObject({ state: { attempt: 1 }, status: 'Running' })
    expect((await readEvents()).map(event => event.type)).toEqual(['CommissionAnalysisStarted'])

    await makeAvailable()
    expect((await worker.processNextCommand()).status).toBe('Completed')
    const events = await readEvents()
    expect(events.filter(event => event.type === 'CommissionAnalysisStarted')).toHaveLength(1)
    expect(events.filter(event => event.type === 'CommissionToolCallRecorded')).toHaveLength(7)
    expect(await readCommand()).toMatchObject({ attempts: 2, last_error: null })
  })

  it('dead-letters a provider outage after the configured attempt limit', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    await env.adminPool.query('UPDATE agent_commands SET max_attempts = 3 WHERE id = $1', clearId)
    const worker = createWorker({
      modelAdapter: {
        analyze: async () => {
          throw Object.assign(new Error('provider detail'), { statusCode: 503 })
        },
      },
    })
    for (const retryDelayMs of [2000, 4000]) {
      expect(await worker.processNextCommand()).toMatchObject({ retryDelayMs, status: 'Retried' })
      await makeAvailable()
    }
    expect((await worker.processNextCommand()).status).toBe('Failed')
    expect(await readCommand()).toMatchObject({
      attempts: 3,
      last_error: 'Model: ModelUnavailable',
      status: 'DeadLettered',
    })
    const events = await readEvents()
    expect(events).toHaveLength(2)
    expect(events.find(event => event.type === 'CommissionAnalysisFailed')).toMatchObject({
      failure: { attempts: 3, code: 'ModelUnavailable', stage: 'Model' },
    })
    expect(await readCheckpoint()).toMatchObject({
      state: { attempts: 3, error: 'Model: ModelUnavailable' },
      status: 'Failed',
    })
  })

  it('persists a failed scoped read with the terminal failure event', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const read = vi
      .spyOn(ScopedCommissionRepository.prototype, 'readStructuredPricing')
      .mockRejectedValueOnce(new DataUnavailableError('missing pricing'))
    try {
      const worker = createWorker({
        modelAdapter: {
          analyze: async ({ tools, requestContext }) => {
            await tools.ReadStructuredPricing.execute!({}, { requestContext })
            throw new Error('expected scoped read to reject')
          },
        },
      })
      expect((await worker.processNextCommand()).status).toBe('Failed')
      const events = await readEvents()
      expect(events).toHaveLength(3)
      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'CommissionToolCallRecorded',
            outputSummary: { kind: 'NoResult' },
            status: 'Failed',
            toolName: 'ReadStructuredPricing',
          }),
          expect.objectContaining({
            type: 'CommissionAnalysisFailed',
            failure: { attempts: 1, code: 'DataUnavailable', stage: 'ReadData' },
          }),
        ]),
      )
    } finally {
      read.mockRestore()
    }
  })

  it.each([
    {
      code: 'InvalidRecommendation',
      scenario: 'an invalid Draft',
      stage: 'Recommendation',
      analyze: async () => ({ kind: 'Completed' as const, result: {} as AnalysisResult }),
    },
    {
      code: 'ModelUnavailable',
      scenario: 'rejected provider credentials',
      stage: 'Model',
      analyze: async () => {
        throw Object.assign(new Error('provider credentials rejected'), { statusCode: 401 })
      },
    },
  ])('dead-letters $scenario without retrying', async ({ analyze, code, stage }) => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const worker = createWorker({ modelAdapter: { analyze } })
    expect((await worker.processNextCommand()).status).toBe('Failed')
    expect(
      (await readEvents()).find(event => event.type === 'CommissionAnalysisFailed'),
    ).toMatchObject({
      failure: { attempts: 1, code, stage },
    })
  })

  it('holds the claim beyond its original lease while the provider is still working', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const entered = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const stub = createStubCommissionModelAdapter()
    const onError = vi.fn()
    const worker = createWorker({
      leaseDurationMs: 1_000,
      modelAdapter: {
        analyze: async ctx => {
          entered.resolve()
          await finish.promise
          return stub.analyze(ctx)
        },
      },
      onError,
    })
    const attempt = worker.processNextCommand()
    try {
      await Promise.race([entered.promise, attempt])
      const { lease_expires_at: originalExpiry } = await readCommand()
      expect(originalExpiry).not.toBeNull()
      await env.adminPool.query(
        `SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM ($1::timestamptz - clock_timestamp())) + 0.025))`,
        [originalExpiry],
      )
      expect(await createWorker({ workerId: 'worker-b' }).processNextCommand()).toEqual({
        claimed: false,
      })
    } finally {
      finish.resolve()
      await attempt
    }
    expect(await attempt).toMatchObject({ status: 'Completed' })
    expect(await readCommand()).toMatchObject({ attempts: 1, lease_expires_at: null })
    expect(onError).not.toHaveBeenCalled()
  })

  it.each([null, 'worker-a', 'worker-b'])(
    'fences completion after lease expiry with replacement worker %s',
    async replacementId => {
      await enqueueAnalyzeCommand(env.adminPool, clear)
      const onError = vi.fn()
      const stub = createStubCommissionModelAdapter()
      const worker = createWorker({
        modelAdapter: {
          analyze: async ctx => {
            const result = await stub.analyze(ctx)
            await expireClaim()
            if (replacementId !== null) {
              await claimNextCommand(env.agentPool, {
                leaseDurationMs: 60_000,
                workerId: replacementId,
              })
            }
            return result
          },
        },
        onError,
      })
      expect((await worker.processNextCommand()).status).toBe('LeaseLost')
      expect(onError).toHaveBeenCalledWith(expect.any(LeaseLostError))
      expect(await readCommand()).toMatchObject({
        attempts: replacementId === null ? 1 : 2,
        claimed_by: replacementId ?? 'worker-a',
        status: 'Claimed',
      })
      expect(await readCheckpoint()).toMatchObject({ state: { attempt: 1 }, status: 'Running' })
      expect((await readEvents()).map(event => event.type)).toEqual(['CommissionAnalysisStarted'])
      const processed = await env.adminPool.query(
        'SELECT command_id FROM agent_workflow.processed_commands',
      )
      expect(processed.rows).toHaveLength(0)
    },
  )

  it('does not publish Started when the same worker ID reclaims during a scoped read', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const onError = vi.fn()
    const analyze = vi.fn(createStubCommissionModelAdapter().analyze)
    const worker = createWorker({ modelAdapter: { analyze }, onError })
    let attempt: Promise<ProcessResult> | undefined
    try {
      await whileLocked('LOCK TABLE agent_runs IN ACCESS EXCLUSIVE MODE', async () => {
        attempt = worker.processNextCommand()
        await vi.waitFor(async () => {
          expect(await readCommand()).toMatchObject({ attempts: 1, status: 'Claimed' })
        })
        await expireClaim()
        expect(
          await claimNextCommand(env.agentPool, {
            leaseDurationMs: 60_000,
            workerId: 'worker-a',
          }),
        ).toMatchObject({ attempts: 2 })
      })
    } finally {
      await attempt
    }
    expect(await attempt).toMatchObject({ status: 'LeaseLost' })
    expect(await readEvents()).toEqual([])
    expect(await readCheckpoint()).toBeUndefined()
    expect(analyze).not.toHaveBeenCalled()

    await expireClaim()
    expect(await worker.processNextCommand()).toMatchObject({ status: 'Completed' })
    expect(await readCommand()).toMatchObject({ attempts: 3, status: 'Completed' })
    expect(analyze).toHaveBeenCalledTimes(1)
  })

  it('retries a scoped read that reaches the PostgreSQL statement deadline', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const pool = new pg.Pool({ connectionString: env.agentDatabaseUrl, statement_timeout: 200 })
    try {
      const worker = createWorker({ pool })
      await whileLocked('LOCK TABLE agent_runs IN ACCESS EXCLUSIVE MODE', async () => {
        expect(await worker.processNextCommand()).toMatchObject({
          retryDelayMs: 2000,
          status: 'Retried',
        })
      })
      expect(await readCommand()).toMatchObject({
        attempts: 1,
        last_error: 'ReadData: DataUnavailable',
        status: 'Pending',
      })
      expect(await readEvents()).toEqual([])
    } finally {
      await pool.end()
    }
  })

  it('aborts an active provider on a failed renewal without publishing its result', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const pool = new pg.Pool({ connectionString: env.agentDatabaseUrl, statement_timeout: 200 })
    const entered = Promise.withResolvers<AbortSignal | undefined>()
    const finish = Promise.withResolvers<void>()
    const stub = createStubCommissionModelAdapter()
    const onError = vi.fn()
    const worker = createWorker({
      leaseDurationMs: 2_000,
      pool,
      modelAdapter: {
        analyze: async ctx => {
          entered.resolve(ctx.abortSignal)
          await finish.promise
          return stub.analyze(ctx)
        },
      },
      onError,
    })
    const attempt = worker.processNextCommand()
    try {
      const signal = await Promise.race([entered.promise, attempt.then(() => undefined)])
      expect(signal).toBeDefined()
      await whileLocked(
        'SELECT id FROM agent_commands WHERE id = $1 FOR UPDATE',
        async () => {
          await vi.waitFor(() => expect(signal?.aborted).toBe(true), { timeout: 2_500 })
        },
        clearId,
      )
    } finally {
      finish.resolve()
      try {
        await attempt
      } finally {
        await pool.end()
      }
    }
    expect(await attempt).toMatchObject({ status: 'LeaseLost' })
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'LeaseLostError',
        cause: expect.objectContaining({ code: '57014' }),
      }),
    )
    expect(await readCommand()).toMatchObject({ attempts: 1, status: 'Claimed' })
    expect((await readEvents()).map(event => event.type)).toEqual(['CommissionAnalysisStarted'])
  })

  it('recovers one exhausted claim exactly once across concurrent workers', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    await env.adminPool.query('UPDATE agent_commands SET max_attempts = 1 WHERE id = $1', clearId)
    const analyze = vi.fn(createStubCommissionModelAdapter().analyze)
    expect(
      await claimNextCommand(env.agentPool, {
        leaseDurationMs: 60_000,
        workerId: 'expired',
      }),
    ).toMatchObject({ attempts: 1 })
    await expireClaim()

    const results = await Promise.all(
      ['worker-a', 'worker-b'].map(workerId =>
        createWorker({ modelAdapter: { analyze }, workerId }).processNextCommand(),
      ),
    )
    expect(results.filter(result => result.claimed)).toEqual([
      {
        alreadyProcessed: false,
        claimed: true,
        commandId: clear.commandId,
        status: 'Failed',
      },
    ])
    expect(analyze).not.toHaveBeenCalled()
    expect(await readCommand()).toMatchObject({
      attempts: 1,
      last_error: 'Workflow: WorkflowFailed',
      lease_expires_at: null,
      status: 'DeadLettered',
    })
    expect(await readEvents()).toMatchObject([
      {
        type: 'CommissionAnalysisFailed',
        failure: { attempts: 1, code: 'WorkflowFailed', stage: 'Workflow' },
      },
    ])
    expect(await readCheckpoint()).toMatchObject({
      state: { attempts: 1, error: 'Workflow: WorkflowFailed' },
      status: 'Failed',
    })
    const processed = await env.adminPool.query(
      'SELECT command_id FROM agent_workflow.processed_commands',
    )
    expect(processed.rows).toEqual([{ command_id: clear.commandId }])
  })

  it('restores the disposition of an exhausted replay without validating its payload', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const analyze = vi.fn(createStubCommissionModelAdapter().analyze)
    const worker = createWorker({ modelAdapter: { analyze } })
    expect(await worker.processNextCommand()).toMatchObject({ status: 'Completed' })
    const before = await readEvents()
    const checkpoint = await readCheckpoint()
    await env.adminPool.query(
      `UPDATE agent_commands
       SET status = 'Claimed', max_attempts = 1, payload = 'null'::jsonb,
           lease_expires_at = clock_timestamp()
       WHERE id = $1`,
      clearId,
    )

    expect(await worker.processNextCommand()).toMatchObject({
      alreadyProcessed: true,
      status: 'Completed',
    })
    expect(analyze).toHaveBeenCalledTimes(1)
    expect(await readCommand()).toMatchObject({ attempts: 1, status: 'Completed' })
    expect(await readCheckpoint()).toEqual(checkpoint)
    expect((await readEvents()).map(event => event.eventId).sort()).toEqual(
      before.map(event => event.eventId).sort(),
    )
  })

  it('produces English Draft text for an English Brief', async () => {
    const original = await env.adminPool.query<{ description: string }>(
      'SELECT description FROM briefs WHERE id = $1',
      [WORKSPACE_A.clearBriefId],
    )
    const updateBrief = (description: string) =>
      env.adminPool.query('UPDATE briefs SET description = $2 WHERE id = $1', [
        WORKSPACE_A.clearBriefId,
        description,
      ])
    try {
      await updateBrief(
        'I need a half-body character illustration for my personal streaming avatar.',
      )
      await enqueueAnalyzeCommand(env.adminPool, clear)
      expect((await createWorker().processNextCommand()).status).toBe('Completed')
      const completed = (await readEvents()).find(
        event => event.type === 'CommissionAnalysisCompleted',
      )!
      expect(completed.recommendation.summary).toContain('Draft recommendation')
      expect(completed.recommendation.usageRights.terms).toContain('personal use')
    } finally {
      updateBrief(original.rows[0]!.description)
    }
  })

  const ambiguous = {
    commandId: WORKSPACE_A.ambiguousCommandId,
    commissionId: WORKSPACE_A.ambiguousCommissionId,
    runId: WORKSPACE_A.ambiguousRunId,
    workspaceId: WORKSPACE_A.workspaceId,
  }
  const resumeCmd1 = '40000000-0000-4000-8000-000000000011'
  const resumeCmd2 = '40000000-0000-4000-8000-000000000012'

  async function readCommandById(commandId: string) {
    const { rows } = await env.adminPool.query<{ last_error: string | null; status: string }>(
      'SELECT status, last_error FROM agent_commands WHERE id = $1',
      [commandId],
    )
    return rows[0]
  }

  async function suspendAmbiguousWithDeadlineGap() {
    const deadlineQuestionId = '70000000-0000-4000-8000-000000000002'
    const usageQuestionId = '70000000-0000-4000-8000-000000000001'
    await env.adminPool.query(
      `UPDATE briefs
       SET preferred_deadline = NULL,
           description = 'Maskot kedai kopi, belum pasti untuk penggunaan pribadi atau komersial.'
       WHERE commission_id = $1`,
      [ambiguous.commissionId],
    )
    await enqueueAnalyzeCommand(env.adminPool, ambiguous)
    const worker = createWorker({
      modelAdapter: createStubCommissionModelAdapter({
        overridesByCommissionId: {
          [WORKSPACE_A.ambiguousCommissionId]: {
            clarificationQuestions: [
              {
                question: 'Apakah maskot ini untuk penggunaan pribadi atau promosi komersial?',
                questionId: usageQuestionId,
                topic: 'UsageRights',
              },
              {
                question: 'Bulan dan tahun berapa tenggat waktu yang diharapkan?',
                questionId: deadlineQuestionId,
                topic: 'Deadline',
              },
            ],
          },
        },
      }),
    })
    expect(await worker.processNextCommand()).toEqual({
      alreadyProcessed: false,
      claimed: true,
      commandId: ambiguous.commandId,
      status: 'ClarificationNeeded',
    })
    const clarificationEvent = (await readEvents()).find(
      event => event.type === 'CommissionClarificationNeeded',
    )!
    expect(clarificationEvent.commandType).toBe('AnalyzeCommission')
    expect(clarificationEvent.questions).toHaveLength(2)
    return {
      clarificationId: clarificationEvent.clarificationId,
      deadlineQuestionId,
      questions: clarificationEvent.questions,
      usageQuestionId,
      worker,
    }
  }

  async function saveAnsweredClarification(params: {
    answers: Array<{ answer: string; questionId: string }>
    clarificationId: string
    questions: Array<{ question: string; questionId: string; topic: string }>
    replyRevision: number
  }) {
    await env.adminPool.query(
      `INSERT INTO clarifications (id, commission_id, run_id, status, questions, answers, reply_revision, answered_at)
       VALUES ($1, $2, $3, 'Answered', $4::jsonb, $5::jsonb, $6, clock_timestamp())
       ON CONFLICT (commission_id) DO UPDATE
       SET status = 'Answered',
           answers = EXCLUDED.answers,
           reply_revision = EXCLUDED.reply_revision,
           answered_at = clock_timestamp()`,
      [
        params.clarificationId,
        ambiguous.commissionId,
        ambiguous.runId,
        JSON.stringify(params.questions),
        JSON.stringify(params.answers),
        params.replyRevision,
      ],
    )
    await env.adminPool.query(
      `UPDATE agent_runs
       SET status = 'Queued', clarification_id = $2, reply_revision = $3
       WHERE id = $1`,
      [ambiguous.runId, params.clarificationId, params.replyRevision],
    )
  }

  it('suspends once with CommissionClarificationNeeded, resumes to Draft with unanswered unknowns, and preserves replay disposition', async () => {
    const { clarificationId, questions, usageQuestionId, worker } =
      await suspendAmbiguousWithDeadlineGap()

    expect(await readCommandById(ambiguous.commandId)).toMatchObject({ status: 'Completed' })
    expect(await readCheckpoint(ambiguous.runId)).toMatchObject({
      state: { clarificationId },
      status: 'WaitingClarification',
    })
    const processed = await env.adminPool.query<{ disposition: string | null }>(
      'SELECT disposition FROM agent_workflow.processed_commands WHERE command_id = $1',
      [ambiguous.commandId],
    )
    expect(processed.rows).toEqual([{ disposition: 'ClarificationNeeded' }])

    // Save a partial answer (usage rights answered, deadline unanswered) and resume.
    await saveAnsweredClarification({
      answers: [{ answer: 'Komersial untuk media sosial.', questionId: usageQuestionId }],
      clarificationId,
      questions,
      replyRevision: 1,
    })
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd1,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })

    expect(await worker.processNextCommand()).toEqual({
      alreadyProcessed: false,
      claimed: true,
      commandId: resumeCmd1,
      status: 'Completed',
    })
    expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })

    const events = await readEvents()
    expect(events.filter(e => e.type === 'CommissionClarificationNeeded')).toHaveLength(1)
    const completed = events.filter(e => e.type === 'CommissionAnalysisCompleted')
    expect(completed).toHaveLength(1)
    expect(completed[0]!.commandType).toBe('ResumeCommissionAnalysis')
    expect(completed[0]!.clarificationId).toBe(clarificationId)
    expect(completed[0]!.replyRevision).toBe(1)
    expect(completed[0]!.quote.usageRightsAmount).toBe(240000)
    expect(completed[0]!.unknowns).toEqual([
      expect.objectContaining({
        description: expect.stringContaining('Bulan dan tahun berapa tenggat waktu'),
        topic: 'Deadline',
      }),
    ])

    // Replaying AnalyzeCommission after Resume completes still reports ClarificationNeeded.
    const beforeReplay = events.map(e => e.eventId).sort()
    await env.adminPool.query(
      `UPDATE agent_commands SET status = 'Pending', attempts = 0, payload = 'null'::jsonb WHERE id = $1`,
      [ambiguous.commandId],
    )
    expect(await worker.processNextCommand()).toEqual({
      alreadyProcessed: true,
      claimed: true,
      commandId: ambiguous.commandId,
      status: 'ClarificationNeeded',
    })

    // Even after the checkpoint later flips to Failed, AnalyzeCommission replay keeps its disposition.
    await env.adminPool.query(
      `UPDATE agent_workflow.workflow_checkpoints SET status = 'Failed' WHERE run_id = $1`,
      [ambiguous.runId],
    )
    await env.adminPool.query(
      `UPDATE agent_commands SET status = 'Claimed', max_attempts = 1, lease_expires_at = clock_timestamp() WHERE id = $1`,
      [ambiguous.commandId],
    )
    expect(await worker.processNextCommand()).toEqual({
      alreadyProcessed: true,
      claimed: true,
      commandId: ambiguous.commandId,
      status: 'ClarificationNeeded',
    })
    expect((await readEvents()).map(e => e.eventId).sort()).toEqual(beforeReplay)

    // Duplicate new-command ResumeCommissionAnalysis after completion must not emit a second Draft.
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd2,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })
    await env.adminPool.query(
      `UPDATE agent_workflow.workflow_checkpoints SET status = 'Completed' WHERE run_id = $1`,
      [ambiguous.runId],
    )
    expect(await worker.processNextCommand()).toMatchObject({
      alreadyProcessed: true,
      commandId: resumeCmd2,
      status: 'Completed',
    })
    expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })
    const postDuplicateEvents = await readEvents()
    expect(postDuplicateEvents.filter(e => e.type === 'CommissionAnalysisCompleted')).toHaveLength(
      1,
    )
    expect(
      postDuplicateEvents.filter(
        e => e.type === 'CommissionAnalysisFailed' && e.commandId === resumeCmd2,
      ),
    ).toHaveLength(0)
  })

  it('falls back to workflow_checkpoints.status for legacy processed_commands rows with NULL disposition', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const worker = createWorker()
    expect((await worker.processNextCommand()).status).toBe('Completed')
    await env.adminPool.query(
      'UPDATE agent_workflow.processed_commands SET disposition = NULL WHERE command_id = $1',
      clearId,
    )
    await replayWithoutPayload()
    expect(await worker.processNextCommand()).toMatchObject({
      alreadyProcessed: true,
      status: 'Completed',
    })
  })

  it('rejects stale ResumeCommissionAnalysis after Designer bypass without clobbering the checkpoint', async () => {
    const { clarificationId, questions } = await suspendAmbiguousWithDeadlineGap()
    const checkpointBefore = await readCheckpoint(ambiguous.runId)
    await env.adminPool.query(
      `INSERT INTO clarifications (id, commission_id, run_id, status, questions, answers, reply_revision, bypassed_at)
       VALUES ($1, $2, $3, 'Bypassed', $4::jsonb, NULL, 1, clock_timestamp())`,
      [clarificationId, ambiguous.commissionId, ambiguous.runId, JSON.stringify(questions)],
    )
    await env.adminPool.query('UPDATE agent_runs SET invalidated = TRUE WHERE id = $1', [
      ambiguous.runId,
    ])
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd1,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })
    const analyze = vi.fn(createStubCommissionModelAdapter().analyze)
    const worker = createWorker({ modelAdapter: { analyze } })

    expect(await worker.processNextCommand()).toMatchObject({
      commandId: resumeCmd1,
      status: 'Failed',
    })
    expect(analyze).not.toHaveBeenCalled()
    expect(await readCommandById(resumeCmd1)).toMatchObject({
      last_error: 'Input: InputUnavailable',
      status: 'DeadLettered',
    })
    expect(await readCheckpoint(ambiguous.runId)).toEqual(checkpointBefore)
    expect((await readEvents()).filter(e => e.type === 'CommissionAnalysisCompleted')).toHaveLength(
      0,
    )

    // Replaying AnalyzeCommission still returns ClarificationNeeded.
    await env.adminPool.query(
      `UPDATE agent_commands SET status = 'Pending', attempts = 0, payload = 'null'::jsonb WHERE id = $1`,
      [ambiguous.commandId],
    )
    expect(await worker.processNextCommand()).toMatchObject({
      alreadyProcessed: true,
      status: 'ClarificationNeeded',
    })
  })

  it('preserves WaitingClarification when a superseded replyRevision fails so the latest revision resumes cleanly', async () => {
    const { clarificationId, questions, usageQuestionId, worker } =
      await suspendAmbiguousWithDeadlineGap()
    await saveAnsweredClarification({
      answers: [{ answer: 'Komersial', questionId: usageQuestionId }],
      clarificationId,
      questions,
      replyRevision: 2,
    })
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd1,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })
    expect(await worker.processNextCommand()).toMatchObject({
      commandId: resumeCmd1,
      status: 'Failed',
    })
    expect(await readCheckpoint(ambiguous.runId)).toMatchObject({
      status: 'WaitingClarification',
    })

    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd2,
      commissionId: ambiguous.commissionId,
      replyRevision: 2,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })
    expect(await worker.processNextCommand()).toMatchObject({
      commandId: resumeCmd2,
      status: 'Completed',
    })
    expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })
  })

  it('dead-letters guardrail-violating Clarification questions without emitting CommissionClarificationNeeded', async () => {
    await enqueueAnalyzeCommand(env.adminPool, ambiguous)
    const worker = createWorker({
      modelAdapter: createStubCommissionModelAdapter({
        overridesByCommissionId: {
          [WORKSPACE_A.ambiguousCommissionId]: {
            clarificationQuestions: [
              {
                topic: 'Budget',
                question:
                  'Kami tawarkan diskon 15% dengan harga final Rp 600.000 jika setuju hari ini?',
              },
            ],
          },
        },
      }),
    })
    expect(await worker.processNextCommand()).toMatchObject({ status: 'Failed' })
    const events = await readEvents()
    expect(events.some(e => e.type === 'CommissionClarificationNeeded')).toBe(false)
    expect(events.find(e => e.type === 'CommissionAnalysisFailed')).toMatchObject({
      failure: { attempts: 1, code: 'InvalidRecommendation', stage: 'Recommendation' },
    })
  })

  it('recovers an expired ResumeCommissionAnalysis claim with valid clarificationId and replyRevision', async () => {
    const { clarificationId, questions, usageQuestionId, worker } =
      await suspendAmbiguousWithDeadlineGap()
    await saveAnsweredClarification({
      answers: [{ answer: 'Komersial', questionId: usageQuestionId }],
      clarificationId,
      questions,
      replyRevision: 1,
    })
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd1,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })
    await env.adminPool.query('UPDATE agent_commands SET max_attempts = 1 WHERE id = $1', [
      resumeCmd1,
    ])
    expect(
      await claimNextCommand(env.agentPool, { leaseDurationMs: 60_000, workerId: 'expired' }),
    ).toMatchObject({ id: resumeCmd1 })
    await env.adminPool.query(
      'UPDATE agent_commands SET lease_expires_at = clock_timestamp() WHERE id = $1',
      [resumeCmd1],
    )

    expect(await worker.processNextCommand()).toMatchObject({
      commandId: resumeCmd1,
      status: 'Failed',
    })
    const failed = (await readEvents()).find(
      event => event.type === 'CommissionAnalysisFailed' && event.commandId === resumeCmd1,
    )
    expect(failed).toMatchObject({
      clarificationId,
      commandType: 'ResumeCommissionAnalysis',
      failure: { attempts: 1, code: 'WorkflowFailed', stage: 'Workflow' },
      replyRevision: 1,
    })
  })

  it('retires duplicate in-flight ResumeCommissionAnalysis without failing the running analysis', async () => {
    const { clarificationId, questions, usageQuestionId, worker } =
      await suspendAmbiguousWithDeadlineGap()
    await saveAnsweredClarification({
      answers: [{ answer: 'Komersial', questionId: usageQuestionId }],
      clarificationId,
      questions,
      replyRevision: 1,
    })
    await env.adminPool.query(
      `UPDATE agent_workflow.workflow_checkpoints
       SET status = 'Running', state = state || jsonb_build_object('startedCommandId', $2::text)
       WHERE run_id = $1`,
      [ambiguous.runId, resumeCmd1],
    )
    const checkpointBefore = await readCheckpoint(ambiguous.runId)
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd2,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })

    expect(await worker.processNextCommand()).toEqual({
      alreadyProcessed: true,
      claimed: true,
      commandId: resumeCmd2,
      status: 'Completed',
    })
    expect(await readCheckpoint(ambiguous.runId)).toEqual(checkpointBefore)
    expect(
      (await readEvents()).filter(
        e => e.type === 'CommissionAnalysisFailed' && e.commandId === resumeCmd2,
      ),
    ).toHaveLength(0)
  })

  it('preserves WaitingClarification and uses agent_runs brief_version when recovering an expired stale Resume', async () => {
    const { clarificationId, questions, usageQuestionId, worker } =
      await suspendAmbiguousWithDeadlineGap()
    const checkpointBefore = await readCheckpoint(ambiguous.runId)
    await saveAnsweredClarification({
      answers: [{ answer: 'Komersial', questionId: usageQuestionId }],
      clarificationId,
      questions,
      replyRevision: 1,
    })
    await env.adminPool.query('UPDATE agent_runs SET brief_version = 2 WHERE id = $1', [
      ambiguous.runId,
    ])
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd1,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })
    await env.adminPool.query('UPDATE agent_commands SET max_attempts = 1 WHERE id = $1', [
      resumeCmd1,
    ])
    await claimNextCommand(env.agentPool, { leaseDurationMs: 60_000, workerId: 'expired-stale' })
    await env.adminPool.query(
      'UPDATE agent_commands SET lease_expires_at = clock_timestamp() WHERE id = $1',
      [resumeCmd1],
    )

    expect(await worker.processNextCommand()).toMatchObject({
      commandId: resumeCmd1,
      status: 'Failed',
    })
    expect(await readCheckpoint(ambiguous.runId)).toEqual(checkpointBefore)
    const failed = (await readEvents()).find(
      event => event.type === 'CommissionAnalysisFailed' && event.commandId === resumeCmd1,
    )
    expect(failed).toMatchObject({ briefVersion: 2 })
  })

  it('dead-letters an expired malformed Resume without blocking subsequent queue claims', async () => {
    const { worker } = await suspendAmbiguousWithDeadlineGap()
    await env.adminPool.query(
      `INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id, payload, status, attempts, max_attempts, lease_expires_at)
       VALUES ($1, 'ResumeCommissionAnalysis', 1, $2, $3, $4, '{"type":"ResumeCommissionAnalysis","clarificationId":"bad-id"}'::jsonb, 'Claimed', 1, 1, clock_timestamp())`,
      [resumeCmd1, ambiguous.runId, ambiguous.commissionId, ambiguous.workspaceId],
    )
    await enqueueAnalyzeCommand(env.adminPool, clear)

    expect(await worker.processNextCommand()).toMatchObject({
      commandId: resumeCmd1,
      status: 'Failed',
    })
    expect(await readCommandById(resumeCmd1)).toMatchObject({
      last_error: 'Input: InputUnavailable',
      status: 'DeadLettered',
    })
    expect(await worker.processNextCommand()).toMatchObject({
      commandId: clear.commandId,
      status: 'Completed',
    })
  })

  it('resumes a waiting run from clarifications.questions when no workflow_checkpoints row exists', async () => {
    const { clarificationId, questions, usageQuestionId, worker } =
      await suspendAmbiguousWithDeadlineGap()
    await env.adminPool.query('DELETE FROM agent_workflow.workflow_checkpoints WHERE run_id = $1', [
      ambiguous.runId,
    ])
    await saveAnsweredClarification({
      answers: [{ answer: 'Komersial untuk media sosial.', questionId: usageQuestionId }],
      clarificationId,
      questions,
      replyRevision: 1,
    })
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd1,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })

    expect(await worker.processNextCommand()).toEqual({
      alreadyProcessed: false,
      claimed: true,
      commandId: resumeCmd1,
      status: 'Completed',
    })
    expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })
  })

  it('persists fallback clarifications.questions in the Running checkpoint across retries', async () => {
    const { clarificationId, questions, usageQuestionId } = await suspendAmbiguousWithDeadlineGap()
    await env.adminPool.query('DELETE FROM agent_workflow.workflow_checkpoints WHERE run_id = $1', [
      ambiguous.runId,
    ])
    await saveAnsweredClarification({
      answers: [{ answer: 'Komersial untuk media sosial.', questionId: usageQuestionId }],
      clarificationId,
      questions,
      replyRevision: 1,
    })
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd1,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })

    const stub = createStubCommissionModelAdapter()
    let calls = 0
    const retryingWorker = createWorker({
      retryBaseDelayMs: 10,
      modelAdapter: {
        async analyze(ctx) {
          calls += 1
          if (calls === 1) {
            throw new DataUnavailableError('transient provider error', { retryable: true })
          }
          return stub.analyze(ctx)
        },
      },
    })

    expect(await retryingWorker.processNextCommand()).toMatchObject({
      claimed: true,
      commandId: resumeCmd1,
      status: 'Retried',
    })
    expect(await readCheckpoint(ambiguous.runId)).toMatchObject({
      state: expect.objectContaining({ questions }),
      status: 'Running',
    })

    await env.adminPool.query(
      'UPDATE agent_commands SET available_at = clock_timestamp() WHERE id = $1',
      [resumeCmd1],
    )
    expect(await retryingWorker.processNextCommand()).toEqual({
      alreadyProcessed: false,
      claimed: true,
      commandId: resumeCmd1,
      status: 'Completed',
    })
    expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })
  })

  it('classifies matching terminal Resume duplicates on Completed runs without emitting failure events', async () => {
    const { clarificationId, questions, usageQuestionId, worker } =
      await suspendAmbiguousWithDeadlineGap()
    await saveAnsweredClarification({
      answers: [{ answer: 'Komersial untuk media sosial.', questionId: usageQuestionId }],
      clarificationId,
      questions,
      replyRevision: 1,
    })
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd1,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })
    expect(await worker.processNextCommand()).toMatchObject({
      commandId: resumeCmd1,
      status: 'Completed',
    })

    await env.adminPool.query("UPDATE agent_runs SET status = 'Completed' WHERE id = $1", [
      ambiguous.runId,
    ])
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd2,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })

    expect(await worker.processNextCommand()).toEqual({
      alreadyProcessed: true,
      claimed: true,
      commandId: resumeCmd2,
      status: 'Completed',
    })
    expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })
    expect(
      (await readEvents()).filter(
        event => event.type === 'CommissionAnalysisFailed' && event.commandId === resumeCmd2,
      ),
    ).toHaveLength(0)
  })

  it('emits CommissionAnalysisFailed when a valid Resume fails output contract validation', async () => {
    const { clarificationId, questions, usageQuestionId } = await suspendAmbiguousWithDeadlineGap()
    await saveAnsweredClarification({
      answers: [{ answer: 'Komersial untuk media sosial.', questionId: usageQuestionId }],
      clarificationId,
      questions,
      replyRevision: 1,
    })
    await enqueueResumeCommand(env.adminPool, {
      clarificationId,
      commandId: resumeCmd1,
      commissionId: ambiguous.commissionId,
      replyRevision: 1,
      runId: ambiguous.runId,
      workspaceId: ambiguous.workspaceId,
    })

    const badOutputWorker = createWorker({
      modelAdapter: {
        async analyze() {
          return { kind: 'Completed', result: {} as AnalysisResult }
        },
      },
    })
    expect(await badOutputWorker.processNextCommand()).toEqual({
      claimed: true,
      commandId: resumeCmd1,
      status: 'Failed',
    })
    expect(
      (await readEvents()).find(
        event => event.type === 'CommissionAnalysisFailed' && event.commandId === resumeCmd1,
      ),
    ).toMatchObject({
      commandId: resumeCmd1,
      failure: { attempts: 1, code: 'InvalidRecommendation', stage: 'Recommendation' },
    })
  })
})
