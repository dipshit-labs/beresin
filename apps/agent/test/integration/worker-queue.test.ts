import type { AnalysisResult } from '../../src/contracts/messages.ts'
import type { ProcessResult } from '../../src/worker/types.ts'

import { ErrorCategory, ErrorDomain, MastraError } from '@mastra/core/error'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { describe, expect, it, vi } from 'vitest'

import { ScopedCommissionRepository } from '../../src/db/scoped-repository.ts'
import { DataUnavailableError } from '../../src/errors/stage-errors.ts'
import { createStubCommissionModelAdapter } from '../../src/mastra/agents/model-adapter/stub-adapter.ts'
import { claimNextCommand, LeaseLostError } from '../../src/queue/command-queue.ts'
import { enqueueAnalyzeCommand, WORKSPACE_A } from '../fixtures.ts'
import { resolveTestAdminDatabaseUrl } from '../pg-harness.ts'
import { setupWorkerHarness } from './worker-test-harness.ts'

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

describe.skipIf(!resolveTestAdminDatabaseUrl())(
  'CommissionWorker queue processing with PostgreSQL',
  () => {
    const harness = setupWorkerHarness()
    const {
      clear,
      clearId,
      createWorker,
      expireClaim,
      makeAvailable,
      readCheckpoint,
      readCommand,
      readEvents,
      replayWithoutPayload,
      whileLocked,
    } = harness

    it('completes a clear Brief with validated Draft and safe tool events', async () => {
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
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

    it('drains v1 without claiming or recovering v2 commands', async () => {
      const example = JSON.parse(
        readFileSync(
          new URL('../../../../contracts/handoff/v2/example-handoff.json', import.meta.url),
          'utf8',
        ),
      )
      const commandId = randomUUID()
      const payload = {
        ...example.command,
        commandId,
        input: {
          ...example.command.input,
          commissionId: clear.commissionId,
          runId: clear.runId,
          workspaceId: clear.workspaceId,
        },
      }
      await harness.env.adminPool.query(
        `INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id,
          payload, persisted_mode, deployment, fixture_generation, available_at)
         VALUES ($1, 'AnalyzeCommission', 2, $2, $3, $4, $5, 'CommissionAgent', 'competition-test', 3,
           now() - interval '1 minute')`,
        [commandId, clear.runId, clear.commissionId, clear.workspaceId, payload],
      )
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
      expect(await createWorker().processNextCommand()).toMatchObject({
        commandId: clear.commandId,
        status: 'Completed',
      })
      expect(await harness.readCommandById(commandId)).toMatchObject({ status: 'Pending' })

      await harness.env.adminPool.query(
        `UPDATE agent_commands SET status = 'Claimed', attempts = max_attempts,
          lease_expires_at = now() - interval '1 minute' WHERE id = $1`,
        [commandId],
      )
      expect(await createWorker().processNextCommand()).toEqual({ claimed: false })
      expect(await harness.readCommandById(commandId)).toMatchObject({ status: 'Claimed' })
    })

    it('computes commercial usage, add-on, rush fee, and Capacity overlaps for an ambiguous Brief', async () => {
      await enqueueAnalyzeCommand(harness.env.adminPool, {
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
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
      const claims = await Promise.all(
        ['worker-a', 'worker-b'].map(workerId =>
          claimNextCommand(harness.env.agentPool, { leaseDurationMs: 60_000, workerId }),
        ),
      )
      expect(claims.filter(claim => claim !== null)).toMatchObject([{ id: clear.commandId }])
    })

    it('deduplicates a completed replay even with a missing command payload', async () => {
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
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
        await enqueueAnalyzeCommand(harness.env.adminPool, { ...clear, briefVersion: 3 })
        if (kind === 'malformed payload') {
          await harness.env.adminPool.query(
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
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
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
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
      await harness.env.adminPool.query(
        'UPDATE agent_commands SET max_attempts = 3 WHERE id = $1',
        clearId,
      )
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
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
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
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
      const worker = createWorker({ modelAdapter: { analyze } })
      expect((await worker.processNextCommand()).status).toBe('Failed')
      expect(
        (await readEvents()).find(event => event.type === 'CommissionAnalysisFailed'),
      ).toMatchObject({
        failure: { attempts: 1, code, stage },
      })
    })

    it('holds the claim beyond its original lease while the provider is still working', async () => {
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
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
        await harness.env.adminPool.query(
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
        await enqueueAnalyzeCommand(harness.env.adminPool, clear)
        const onError = vi.fn()
        const stub = createStubCommissionModelAdapter()
        const worker = createWorker({
          modelAdapter: {
            analyze: async ctx => {
              const result = await stub.analyze(ctx)
              await expireClaim()
              if (replacementId !== null) {
                await claimNextCommand(harness.env.agentPool, {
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
        const processed = await harness.env.adminPool.query(
          'SELECT command_id FROM agent_workflow.processed_commands',
        )
        expect(processed.rows).toHaveLength(0)
      },
    )

    it('does not publish Started when the same worker ID reclaims during a scoped read', async () => {
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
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
            await claimNextCommand(harness.env.agentPool, {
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
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
      const pool = new pg.Pool({
        connectionString: harness.env.agentDatabaseUrl,
        statement_timeout: 200,
      })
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
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
      const pool = new pg.Pool({
        connectionString: harness.env.agentDatabaseUrl,
        statement_timeout: 200,
      })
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
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
      await harness.env.adminPool.query(
        'UPDATE agent_commands SET max_attempts = 1 WHERE id = $1',
        clearId,
      )
      const analyze = vi.fn(createStubCommissionModelAdapter().analyze)
      expect(
        await claimNextCommand(harness.env.agentPool, {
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
      const processed = await harness.env.adminPool.query(
        'SELECT command_id FROM agent_workflow.processed_commands',
      )
      expect(processed.rows).toEqual([{ command_id: clear.commandId }])
    })

    it('restores the disposition of an exhausted replay without validating its payload', async () => {
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
      const analyze = vi.fn(createStubCommissionModelAdapter().analyze)
      const worker = createWorker({ modelAdapter: { analyze } })
      expect(await worker.processNextCommand()).toMatchObject({ status: 'Completed' })
      const before = await readEvents()
      const checkpoint = await readCheckpoint()
      await harness.env.adminPool.query(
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
      const original = await harness.env.adminPool.query<{ description: string }>(
        'SELECT description FROM briefs WHERE id = $1',
        [WORKSPACE_A.clearBriefId],
      )
      const updateBrief = (description: string) =>
        harness.env.adminPool.query('UPDATE briefs SET description = $2 WHERE id = $1', [
          WORKSPACE_A.clearBriefId,
          description,
        ])
      try {
        await updateBrief(
          'I need a half-body character illustration for my personal streaming avatar.',
        )
        await enqueueAnalyzeCommand(harness.env.adminPool, clear)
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
  },
)
