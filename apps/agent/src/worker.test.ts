import type { IsolatedAgentTestEnv } from '../test/pg-harness.ts'
import type { AnalysisResult } from './contracts/messages.ts'
import type { CommissionWorkerOptions } from './worker.ts'

import { ErrorCategory, ErrorDomain, MastraError } from '@mastra/core/error'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  enqueueAnalyzeCommand,
  FIXTURE_REFERENCE_TIME,
  seedSyntheticWorkspaces,
  WORKSPACE_A,
} from '../test/fixtures.ts'
import { createIsolatedAgentTestEnv, resolveTestAdminDatabaseUrl } from '../test/pg-harness.ts'
import { validateEvent } from './contracts/messages.ts'
import { ScopedCommissionRepository } from './db/scoped-repository.ts'
import { DataUnavailableError } from './errors.ts'
import { createStubCommissionModelAdapter } from './mastra/agents/model-adapter.ts'
import { claimNextCommand, LeaseLostError } from './queue/command-queue.ts'
import { CommissionWorker } from './worker.ts'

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
      DELETE FROM agent_workflow.processed_commands;
      DELETE FROM agent_workflow.workflow_checkpoints;
    `)
  })

  afterAll(async () => {
    await env?.cleanup()
  })

  function createWorker(options: Partial<Omit<CommissionWorkerOptions, 'pool'>> = {}) {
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

  async function readCheckpoint() {
    const { rows } = await env.adminPool.query<{ state: Record<string, unknown>; status: string }>(
      'SELECT status, state FROM agent_workflow.workflow_checkpoints WHERE run_id = $1',
      [clear.runId],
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
      status: string
    }>(
      `SELECT status, attempts, last_error, claimed_by, available_at > now() AS is_future,
              (EXTRACT(EPOCH FROM available_at - updated_at) * 1000)::float8 AS delay_ms
       FROM agent_commands WHERE id = $1`,
      clearId,
    )
    return rows[0]
  }

  const makeAvailable = () =>
    env.adminPool.query('UPDATE agent_commands SET available_at = now() WHERE id = $1', clearId)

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
      analyze: async () => ({}) as AnalysisResult,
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

  it('fences a stale worker when another worker reclaims its lease', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clear)
    const onError = vi.fn()
    const stub = createStubCommissionModelAdapter()
    const lease = { leaseDurationMs: 60_000, workerId: 'worker-b' }
    const worker = createWorker({
      modelAdapter: {
        analyze: async ctx => {
          const result = await stub.analyze(ctx)
          await env.adminPool.query(
            'UPDATE agent_commands SET lease_expires_at = now() WHERE id = $1',
            clearId,
          )
          expect(await claimNextCommand(env.agentPool, lease)).toMatchObject({
            id: clear.commandId,
            attempts: 2,
          })
          return result
        },
      },
      onError,
    })
    expect((await worker.processNextCommand()).status).toBe('LeaseLost')
    expect(onError).toHaveBeenCalledWith(expect.any(LeaseLostError))
    expect(await readCommand()).toMatchObject({ claimed_by: lease.workerId, status: 'Claimed' })
    expect(await readCheckpoint()).toMatchObject({ state: { attempt: 1 }, status: 'Running' })
    expect((await readEvents()).map(event => event.type)).toEqual(['CommissionAnalysisStarted'])
    const processed = await env.adminPool.query(
      'SELECT command_id FROM agent_workflow.processed_commands',
    )
    expect(processed.rows).toHaveLength(0)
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
      await updateBrief(original.rows[0]!.description)
    }
  })
})
