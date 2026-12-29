import type { AnalysisResult } from '../../src/contracts/messages.ts'
import type { V2QueueCommand } from '../../src/queue/v2-command-queue.ts'
import type { V2CommissionAnalysisStartedEvent } from '../../src/v2/events.ts'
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
import { createPgRetryBudgetStore } from '../../src/queue/retry-budget/store.ts'
import { createPgV2CommandQueue, StaleGenerationError } from '../../src/queue/v2-command-queue.ts'
import { buildV2RecoveredFailureOutcome } from '../../src/worker/v2-outcomes.ts'
import { enqueueAnalyzeCommand, enqueueResumeCommand, WORKSPACE_A } from '../fixtures.ts'
import { resolveTestAdminDatabaseUrl } from '../pg-harness.ts'
import {
  buildV2AnalysisResult,
  buildV2RunInput,
  setupWorkerHarness,
  V2_TEST_DEPLOYMENT,
} from './worker-test-harness.ts'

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

    describe('v2 worker admission, generation checks, cutover fencing, and replay (#113)', () => {
      const {
        createV2Worker,
        enqueueV2Command,
        readProcessedCommands,
        readRetryBudget,
        readV2CommandRow,
        readV2EventRows,
        replayV2Command,
        resumeCmd1,
        setV2Generation,
        withV2ResetLock,
      } = harness

      async function waitForBlockedLockInCurrentDb(): Promise<void> {
        await vi.waitFor(
          async () => {
            const { rows } = await harness.env.adminPool.query<{ blocked: number }>(
              `SELECT COUNT(*)::int AS blocked
               FROM pg_locks AS l
               JOIN pg_stat_activity AS a ON a.pid = l.pid
               WHERE a.datname = current_database()
                 AND NOT l.granted`,
            )
            expect(rows[0]?.blocked ?? 0).toBeGreaterThan(0)
          },
          { interval: 25, timeout: 3_000 },
        )
      }

      async function assertZeroSideEffects(commandId: string, runId: string) {
        expect(await readV2EventRows(commandId)).toHaveLength(0)
        expect(await readRetryBudget(runId)).toBeUndefined()
        expect(await readCheckpoint(runId)).toBeUndefined()
        expect(await readProcessedCommands(commandId)).toHaveLength(0)
      }

      function buildQueueCommand(params: {
        attempt: number
        claimedBy: string
        commandId: string
        input: V2QueueCommand['input']
      }): V2QueueCommand {
        return {
          attempt: params.attempt,
          claimedBy: params.claimedBy,
          commandId: params.commandId,
          commandType: 'AnalyzeCommission',
          commissionId: params.input.commissionId,
          deployment: V2_TEST_DEPLOYMENT,
          fixtureGeneration: 1,
          input: params.input,
          runId: params.input.runId,
          schemaVersion: 2,
          workspaceId: params.input.workspaceId,
        }
      }

      it('claims and completes v2 commands without consuming queued v1 Analyze or Resume commands and writes private event metadata', async () => {
        await setV2Generation(1)
        await enqueueAnalyzeCommand(harness.env.adminPool, clear)
        await enqueueResumeCommand(harness.env.adminPool, {
          clarificationId: '70000000-0000-4000-8000-000000000099',
          commandId: resumeCmd1,
          commissionId: WORKSPACE_A.ambiguousCommissionId,
          replyRevision: 1,
          runId: WORKSPACE_A.ambiguousRunId,
          workspaceId: WORKSPACE_A.workspaceId,
        })
        const { commandId, input } = await enqueueV2Command({
          fixtureGeneration: 1,
        })

        const analyze = vi.fn(async () => ({
          kind: 'Completed' as const,
          result: buildV2AnalysisResult(),
        }))
        const worker = createV2Worker({ modelAdapter: { analyze } })

        expect(await worker.processNextCommand()).toEqual({
          alreadyProcessed: false,
          claimed: true,
          commandId,
          status: 'Completed',
        })
        expect(analyze).toHaveBeenCalledTimes(1)

        // v1 AnalyzeCommission and ResumeCommissionAnalysis rows remain untouched.
        expect(await harness.readCommandById(clear.commandId)).toMatchObject({ status: 'Pending' })
        expect(await harness.readCommandById(resumeCmd1)).toMatchObject({ status: 'Pending' })
        expect(await worker.processNextCommand()).toEqual({ claimed: false })

        // Even an expired v1 command at max_attempts is never recovered by the v2 worker.
        await harness.env.adminPool.query(
          `UPDATE agent_commands
           SET status = 'Claimed', attempts = max_attempts, lease_expires_at = now() - interval '1 minute'
           WHERE id = $1`,
          clearId,
        )
        expect(await worker.processNextCommand()).toEqual({ claimed: false })
        expect(await harness.readCommandById(clear.commandId)).toMatchObject({ status: 'Claimed' })

        // Private columns are copied on agent_events while JSON payloads carry zero private metadata.
        const eventRows = await readV2EventRows(commandId)
        expect(eventRows.map(row => row.event_type)).toEqual([
          'CommissionAnalysisStarted',
          'CommissionAnalysisCompleted',
        ])
        for (const row of eventRows) {
          expect(row.deployment).toBe(V2_TEST_DEPLOYMENT)
          expect(row.fixture_generation).toBe('1')
          expect(row.event.input).toEqual(input)
        }
      })

      it.each([
        {
          name: 'absent generation (no analysis_queue_generations row)',
          expectedReason: 'BlockedRetiredGeneration',
          setup: async () => enqueueV2Command({ fixtureGeneration: 1 }),
        },
        {
          name: 'retired generation (fixture_generation < active)',
          expectedReason: 'BlockedRetiredGeneration',
          setup: async () => {
            await setV2Generation(2)
            return enqueueV2Command({ fixtureGeneration: 1 })
          },
        },
        {
          name: 'unsafe BIGINT generation (9007199254740992)',
          expectedReason: 'RejectedMissingQueueMetadata',
          setup: async () => {
            await setV2Generation(1)
            return enqueueV2Command({ fixtureGeneration: '9007199254740992' })
          },
        },
        {
          name: 'unsafe BIGINT generation (9223372036854775807)',
          expectedReason: 'RejectedMissingQueueMetadata',
          setup: async () => {
            await setV2Generation(1)
            return enqueueV2Command({ fixtureGeneration: '9223372036854775807' })
          },
        },
        {
          name: 'wrong deployment',
          expectedReason: 'BlockedDeploymentMismatch',
          setup: async () => {
            await setV2Generation(1)
            await setV2Generation(1, 'other-deployment')
            return enqueueV2Command({ deployment: 'other-deployment', fixtureGeneration: 1 })
          },
        },
        {
          name: 'invalid RunInput with extra property',
          expectedReason: 'RejectedInvalidV2Payload',
          setup: async () => {
            await setV2Generation(1)
            const input = buildV2RunInput()
            const commandId = randomUUID()
            return enqueueV2Command({
              commandId,
              fixtureGeneration: 1,
              input,
              payload: {
                commandId,
                input: { ...input, unexpectedKey: 'nope' },
                schemaVersion: 2,
              },
            })
          },
        },
        {
          name: 'missing Brief in selectedSources',
          expectedReason: 'RejectedInvalidBriefBinding',
          setup: async () => {
            await setV2Generation(1)
            const base = buildV2RunInput()
            return enqueueV2Command({
              commandId: randomUUID(),
              fixtureGeneration: 1,
              input: {
                ...base,
                selectedSources: base.selectedSources.filter(source => source.kind !== 'Brief'),
              },
            })
          },
        },
        {
          name: 'duplicate Brief in selectedSources',
          expectedReason: 'RejectedInvalidBriefBinding',
          setup: async () => {
            await setV2Generation(1)
            const base = buildV2RunInput()
            const brief = base.selectedSources.find(source => source.kind === 'Brief')!
            return enqueueV2Command({
              commandId: randomUUID(),
              fixtureGeneration: 1,
              input: {
                ...base,
                selectedSources: [
                  ...base.selectedSources,
                  { ...brief, id: '21000000-0000-4000-8000-000000000299' },
                ],
              },
            })
          },
        },
        {
          name: 'mismatched Brief revision vs briefVersion',
          expectedReason: 'RejectedInvalidBriefBinding',
          setup: async () => {
            await setV2Generation(1)
            const base = buildV2RunInput({ briefVersion: 1 })
            return enqueueV2Command({
              commandId: randomUUID(),
              fixtureGeneration: 1,
              input: {
                ...base,
                briefVersion: 2,
              },
            })
          },
        },
      ])(
        'rejects $name before inference with 0 dispatches and 0 workflow side effects',
        async ({ expectedReason, setup }) => {
          const { commandId, input } = await setup()
          const analyze = vi.fn(async () => ({
            kind: 'Completed' as const,
            result: buildV2AnalysisResult(),
          }))
          const worker = createV2Worker({ modelAdapter: { analyze } })

          expect(await worker.processNextCommand()).toEqual({
            claimed: true,
            commandId,
            rejectionReason: expectedReason,
            status: 'DeadLettered',
          })
          expect(analyze).not.toHaveBeenCalled()
          expect(await readV2CommandRow(commandId)).toMatchObject({
            last_error: `Input: ${expectedReason}`,
            lease_expires_at: null,
            status: 'DeadLettered',
          })
          await assertZeroSideEffects(commandId, input.runId)
        },
      )

      it('rejects a pre-inference expired lease on real PostgreSQL with 0 dispatches and 0 side effects', async () => {
        await setV2Generation(1)
        const { commandId, input } = await enqueueV2Command({ fixtureGeneration: 1 })
        const analyze = vi.fn(async () => ({
          kind: 'Completed' as const,
          result: buildV2AnalysisResult(),
        }))
        const onError = vi.fn()
        const worker = createV2Worker({
          leaseDurationMs: 1_000,
          modelAdapter: { analyze },
          onError,
        })

        let resultPromise: ReturnType<typeof worker.processNextCommand> | undefined
        try {
          await withV2ResetLock(async () => {
            resultPromise = worker.processNextCommand()
            await vi.waitFor(async () => {
              expect(await readV2CommandRow(commandId)).toMatchObject({
                attempts: 1,
                status: 'Claimed',
              })
            })
            await waitForBlockedLockInCurrentDb()
            const claimed = await readV2CommandRow(commandId)
            expect(claimed?.lease_expires_at).not.toBeNull()
            await harness.env.adminPool.query(
              `SELECT pg_sleep(GREATEST(0, EXTRACT(EPOCH FROM ($1::timestamptz - clock_timestamp())) + 0.05))`,
              [claimed!.lease_expires_at],
            )
          })
        } finally {
          await resultPromise
        }

        expect(await resultPromise).toEqual({
          claimed: true,
          commandId,
          status: 'LeaseLost',
        })
        expect(onError).toHaveBeenCalledWith(expect.any(LeaseLostError))
        expect(analyze).not.toHaveBeenCalled()
        await assertZeroSideEffects(commandId, input.runId)
      })

      it('serializes v2 admission, provider dispatch authorization, progress writes, and event publication behind the reset FOR UPDATE generation lock', async () => {
        await setV2Generation(1)
        const { commandId, input } = await enqueueV2Command({
          fixtureGeneration: 1,
          maxAttempts: 5,
        })
        const queue = createPgV2CommandQueue(harness.env.agentPool)
        const retryBudgetStore = createPgRetryBudgetStore(harness.env.agentPool)

        async function expectBlockedByResetLock<T>(operation: () => Promise<T>): Promise<T> {
          let settled = false
          let opPromise!: Promise<T>
          await withV2ResetLock(async () => {
            opPromise = operation().finally(() => {
              settled = true
            })
            await waitForBlockedLockInCurrentDb()
            expect(settled).toBe(false)
          })
          return await opPromise
        }

        const claimed = await queue.claimNextCommand('v2-lock-worker', 60_000)
        expect(claimed?.id).toBe(commandId)
        const command = buildQueueCommand({
          attempt: claimed!.attempts,
          claimedBy: 'v2-lock-worker',
          commandId,
          input,
        })
        const startedEvent: V2CommissionAnalysisStartedEvent = {
          type: 'CommissionAnalysisStarted',
          commandId,
          eventId: randomUUID(),
          input,
          occurredAt: '2027-01-05T03:00:00.000Z',
          payload: {},
          schemaVersion: 2,
        }

        // 1. Admission (startCommand) blocks until reset tx commits.
        const started = await expectBlockedByResetLock(() =>
          queue.startCommand(command, startedEvent),
        )
        expect(started).toEqual({ kind: 'Started' })

        // 2. Provider dispatch admission (authorizeDispatch) blocks until reset tx commits.
        const budget = retryBudgetStore.createV2RunBudget(command)
        const auth = await expectBlockedByResetLock(() =>
          budget.authorizeDispatch({ kind: 'Step', stepKey: 'step:0' }),
        )
        expect(auth.kind).toBe('Authorized')
        if (auth.kind !== 'Authorized') throw new Error('expected authorized dispatch')

        // 3. Progress writes (recordOutcome + retryCommand) block until reset tx commits.
        const recorded = await expectBlockedByResetLock(() =>
          budget.recordOutcome(auth, { kind: 'RetryableFailure', reason: 'Timeout' }),
        )
        expect(recorded.recorded).toBe(true)

        await expectBlockedByResetLock(() =>
          queue.retryCommand(command, 0, 'Model: Timeout', {
            attempt: command.attempt,
            commandId,
            error: 'Model: Timeout',
            input,
            schemaVersion: 2,
          }),
        )

        // Reclaim for finalization and prove event publication (finishCommand) blocks on reset lock.
        const reclaimed = await queue.claimNextCommand('v2-lock-worker', 60_000)
        expect(reclaimed?.attempts).toBe(2)
        const finalCommand: V2QueueCommand = { ...command, attempt: reclaimed!.attempts }
        await expectBlockedByResetLock(() =>
          queue.finishCommand(
            finalCommand,
            'Completed',
            {
              checkpointState: {
                attempt: finalCommand.attempt,
                commandId,
                input,
                schemaVersion: 2,
              },
              events: [
                {
                  type: 'CommissionAnalysisCompleted',
                  commandId,
                  eventId: randomUUID(),
                  input,
                  occurredAt: '2027-01-05T03:00:05.000Z',
                  payload: buildV2AnalysisResult(),
                  schemaVersion: 2,
                },
              ],
            },
            'Completed',
          ),
        )
        expect(await readV2CommandRow(commandId)).toMatchObject({ status: 'Completed' })
        expect((await readV2EventRows(commandId)).map(r => r.event_type)).toEqual([
          'CommissionAnalysisStarted',
          'CommissionAnalysisCompleted',
        ])
      })

      it('fences a stale worker across generation cutover with reused UUIDs and lets a gen-2 worker complete cleanly', async () => {
        await setV2Generation(1)
        const reusedInput = buildV2RunInput()
        const reusedCommandId = '40000000-0000-4000-8000-000000000250'
        await enqueueV2Command({
          commandId: reusedCommandId,
          fixtureGeneration: 1,
          input: reusedInput,
        })

        const entered = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        const onErrorA = vi.fn()
        const workerA = createV2Worker({
          leaseDurationMs: 60_000,
          workerId: 'v2-stale-worker-a',
          modelAdapter: {
            analyze: async () => {
              entered.resolve()
              await release.promise
              return { kind: 'Completed', result: buildV2AnalysisResult() }
            },
          },
          onError: onErrorA,
        })

        const staleRun = workerA.processNextCommand()
        await Promise.race([entered.promise, staleRun])

        // Execute atomic reset cutover: advance generation 1 -> 2, clear gen-1 rows,
        // and re-enqueue with the exact same commandId, runId, commissionId, and workspaceId.
        await withV2ResetLock(
          async resetClient => {
            await resetClient.query(
              'UPDATE public.analysis_queue_generations SET fixture_generation = 2 WHERE deployment = $1',
              [V2_TEST_DEPLOYMENT],
            )
            await resetClient.query('DELETE FROM public.agent_events')
            await resetClient.query('DELETE FROM public.agent_commands')
            await resetClient.query('DELETE FROM agent_workflow.workflow_checkpoints')
            await resetClient.query('DELETE FROM agent_workflow.inference_retry_budgets')
            await resetClient.query('DELETE FROM agent_workflow.processed_commands')
            await resetClient.query(
              `INSERT INTO public.agent_commands (
                 id, command_type, schema_version, persisted_mode, run_id, commission_id, workspace_id,
                 deployment, fixture_generation, payload
               )
               VALUES ($1, 'AnalyzeCommission', 2, 'CommissionAgent', $2, $3, $4, $5, 2, $6::jsonb)`,
              [
                reusedCommandId,
                reusedInput.runId,
                reusedInput.commissionId,
                reusedInput.workspaceId,
                V2_TEST_DEPLOYMENT,
                JSON.stringify({
                  commandId: reusedCommandId,
                  input: reusedInput,
                  schemaVersion: 2,
                }),
              ],
            )
          },
          { commit: true },
        )

        // Direct stale gen-1 queue and retry-budget operations are fenced with StaleGenerationError.
        const staleCommand = buildQueueCommand({
          attempt: 1,
          claimedBy: 'v2-stale-worker-a',
          commandId: reusedCommandId,
          input: reusedInput,
        })
        const queue = createPgV2CommandQueue(harness.env.agentPool)
        const staleBudget = createPgRetryBudgetStore(harness.env.agentPool).createV2RunBudget(
          staleCommand,
        )
        await expect(
          staleBudget.authorizeDispatch({ kind: 'Step', stepKey: 'step:1' }),
        ).rejects.toBeInstanceOf(StaleGenerationError)
        await expect(
          queue.retryCommand(staleCommand, 0, 'Model: Timeout', {
            attempt: 1,
            commandId: reusedCommandId,
            input: reusedInput,
            schemaVersion: 2,
          }),
        ).rejects.toBeInstanceOf(StaleGenerationError)
        await expect(
          queue.finishCommand(
            staleCommand,
            'Completed',
            {
              checkpointState: { commandId: reusedCommandId, input: reusedInput, schemaVersion: 2 },
              events: [
                {
                  type: 'CommissionAnalysisCompleted',
                  commandId: reusedCommandId,
                  eventId: randomUUID(),
                  input: reusedInput,
                  occurredAt: '2027-01-05T03:00:05.000Z',
                  payload: buildV2AnalysisResult(),
                  schemaVersion: 2,
                },
              ],
            },
            'Completed',
          ),
        ).rejects.toBeInstanceOf(StaleGenerationError)

        // Release stale worker A: it must abort with StaleGeneration and leave gen-2 untouched.
        release.resolve()
        expect(await staleRun).toEqual({
          claimed: true,
          commandId: reusedCommandId,
          rejectionReason: 'BlockedRetiredGeneration',
          status: 'StaleGeneration',
        })
        expect(onErrorA).toHaveBeenCalledWith(expect.any(StaleGenerationError))

        expect(await readV2CommandRow(reusedCommandId)).toMatchObject({
          attempts: 0,
          claimed_by: null,
          fixture_generation: '2',
          status: 'Pending',
        })
        await assertZeroSideEffects(reusedCommandId, reusedInput.runId)

        // Gen-2 worker processes the reused-ID command cleanly.
        const workerB = createV2Worker({ workerId: 'v2-worker-b' })
        expect(await workerB.processNextCommand()).toEqual({
          alreadyProcessed: false,
          claimed: true,
          commandId: reusedCommandId,
          status: 'Completed',
        })
        expect(await readV2CommandRow(reusedCommandId)).toMatchObject({
          attempts: 1,
          fixture_generation: '2',
          status: 'Completed',
        })
        const gen2Events = await readV2EventRows(reusedCommandId)
        expect(gen2Events.map(row => row.event_type)).toEqual([
          'CommissionAnalysisStarted',
          'CommissionAnalysisCompleted',
        ])
        for (const row of gen2Events) {
          expect(row.deployment).toBe(V2_TEST_DEPLOYMENT)
          expect(row.fixture_generation).toBe('2')
        }
      })

      it('aborts an in-flight provider call during mid-flight lease renewal when generation advances', async () => {
        await setV2Generation(1)
        const { commandId, input } = await enqueueV2Command({ fixtureGeneration: 1 })
        const entered = Promise.withResolvers<AbortSignal | undefined>()
        const release = Promise.withResolvers<void>()
        const onError = vi.fn()
        const worker = createV2Worker({
          leaseDurationMs: 1_000,
          workerId: 'v2-renewal-worker',
          modelAdapter: {
            analyze: async ctx => {
              entered.resolve(ctx.abortSignal)
              await release.promise
              return { kind: 'Completed', result: buildV2AnalysisResult() }
            },
          },
          onError,
        })

        const attempt = worker.processNextCommand()
        try {
          const signal = await Promise.race([entered.promise, attempt.then(() => undefined)])
          expect(signal).toBeDefined()

          // Advance generation 1 -> 2 while provider is mid-flight; renewal must fail and abort.
          await withV2ResetLock(
            async adminClient => {
              await adminClient.query(
                'UPDATE public.analysis_queue_generations SET fixture_generation = 2 WHERE deployment = $1',
                [V2_TEST_DEPLOYMENT],
              )
            },
            { commit: true },
          )

          await vi.waitFor(() => expect(signal?.aborted).toBe(true), { timeout: 2_500 })
        } finally {
          release.resolve()
        }

        expect(await attempt).toEqual({
          claimed: true,
          commandId,
          rejectionReason: 'BlockedRetiredGeneration',
          status: 'StaleGeneration',
        })
        expect(onError).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'LeaseLostError',
            cause: expect.any(StaleGenerationError),
          }),
        )
        expect((await readV2EventRows(commandId)).map(row => row.event_type)).toEqual([
          'CommissionAnalysisStarted',
        ])
        expect(await readProcessedCommands(commandId)).toHaveLength(0)
        expect(await readCheckpoint(input.runId)).toMatchObject({ status: 'Running' })
      })

      it('replays a completed v2 job with 0 new inference calls, 0 duplicate events, and unchanged retry budget', async () => {
        await setV2Generation(1)
        const { commandId, input } = await enqueueV2Command({ fixtureGeneration: 1 })
        const analyze = vi.fn(async () => ({
          kind: 'Completed' as const,
          result: buildV2AnalysisResult(),
        }))
        const worker = createV2Worker({ modelAdapter: { analyze } })

        expect(await worker.processNextCommand()).toEqual({
          alreadyProcessed: false,
          claimed: true,
          commandId,
          status: 'Completed',
        })
        expect(analyze).toHaveBeenCalledTimes(1)

        const eventsBefore = await readV2EventRows(commandId)
        const budgetBefore = await readRetryBudget(input.runId)
        const checkpointBefore = await readCheckpoint(input.runId)
        expect(eventsBefore.map(row => row.event_type)).toEqual([
          'CommissionAnalysisStarted',
          'CommissionAnalysisCompleted',
        ])

        // Verify 00012 immutability trigger blocks rebinding payload, while mutable queue columns replay cleanly.
        await expect(
          harness.env.adminPool.query(
            `UPDATE public.agent_commands SET payload = 'null'::jsonb WHERE id = $1`,
            [commandId],
          ),
        ).rejects.toMatchObject({ code: '23514' })

        await replayV2Command(commandId)
        expect(await worker.processNextCommand()).toEqual({
          alreadyProcessed: true,
          claimed: true,
          commandId,
          status: 'Completed',
        })

        expect(analyze).toHaveBeenCalledTimes(1)
        expect(await readV2CommandRow(commandId)).toMatchObject({
          attempts: 1,
          status: 'Completed',
        })
        const eventsAfter = await readV2EventRows(commandId)
        expect(eventsAfter.map(row => row.id)).toEqual(eventsBefore.map(row => row.id))
        expect(await readRetryBudget(input.runId)).toEqual(budgetBefore)
        expect(await readCheckpoint(input.runId)).toEqual(checkpointBefore)
      })

      it('dead-letters retired expired exhausted v2 rows with 0 side effects and recovers active-generation expired rows without hot-looping or head-of-line blocking', async () => {
        await setV2Generation(2)

        const retiredRunId = '30000000-0000-4000-8000-000000000401'
        const activeRunId = '30000000-0000-4000-8000-000000000402'
        const retiredInput = buildV2RunInput({ runId: retiredRunId })
        const activeInput = buildV2RunInput({ runId: activeRunId })
        for (const runId of [retiredRunId, activeRunId]) {
          await harness.env.adminPool.query(
            `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
             VALUES ($1, $2, $3, 1, 'Queued')`,
            [runId, retiredInput.commissionId, retiredInput.workspaceId],
          )
        }

        // Retired gen-1 row is older so peekExpiredV2Candidate encounters it ahead of active gen-2 row.
        const retired = await enqueueV2Command({
          availableAtSql: "now() - interval '2 minutes'",
          commandId: '40000000-0000-4000-8000-000000000401',
          fixtureGeneration: 1,
          input: retiredInput,
          maxAttempts: 1,
        })
        const active = await enqueueV2Command({
          availableAtSql: "now() - interval '1 minute'",
          commandId: '40000000-0000-4000-8000-000000000402',
          fixtureGeneration: 2,
          input: activeInput,
          maxAttempts: 1,
        })
        await harness.env.adminPool.query(
          `UPDATE public.agent_commands
           SET status = 'Claimed',
               attempts = max_attempts,
               claimed_by = 'crashed-worker',
               lease_expires_at = clock_timestamp() - interval '10 seconds'
           WHERE id = ANY($1::uuid[])`,
          [[retired.commandId, active.commandId]],
        )

        const analyze = vi.fn(async () => ({
          kind: 'Completed' as const,
          result: buildV2AnalysisResult(),
        }))
        const worker = createV2Worker({ modelAdapter: { analyze } })

        // 1. Retired expired exhausted row is dead-lettered with 0 events/checkpoints/budgets/processed_commands.
        expect(await worker.processNextCommand()).toEqual({
          alreadyProcessed: false,
          claimed: true,
          commandId: retired.commandId,
          status: 'DeadLettered',
        })
        expect(await readV2CommandRow(retired.commandId)).toMatchObject({
          fixture_generation: '1',
          last_error: 'Input: BlockedRetiredGeneration',
          lease_expires_at: null,
          status: 'DeadLettered',
        })
        await assertZeroSideEffects(retired.commandId, retiredRunId)

        // 2. Active gen-2 expired exhausted row is NOT head-of-line blocked and recovers cleanly.
        expect(await worker.processNextCommand()).toEqual({
          alreadyProcessed: false,
          claimed: true,
          commandId: active.commandId,
          status: 'Failed',
        })
        expect(await readV2CommandRow(active.commandId)).toMatchObject({
          fixture_generation: '2',
          last_error: 'Workflow: WorkflowFailed',
          lease_expires_at: null,
          status: 'DeadLettered',
        })
        const activeEvents = await readV2EventRows(active.commandId)
        expect(activeEvents.map(row => row.event_type)).toEqual(['CommissionAnalysisFailed'])
        expect(activeEvents[0]!.deployment).toBe(V2_TEST_DEPLOYMENT)
        expect(activeEvents[0]!.fixture_generation).toBe('2')
        expect(activeEvents[0]!.event.payload).toMatchObject({
          code: 'WorkflowFailed',
          retryable: false,
        })
        expect(await readCheckpoint(activeRunId)).toMatchObject({ status: 'Failed' })
        expect(await readProcessedCommands(active.commandId)).toMatchObject([
          { command_id: active.commandId, disposition: 'Failed' },
        ])

        // 3. No hot loop: subsequent poll returns claimed: false and analyze was never invoked.
        expect(await worker.processNextCommand()).toEqual({ claimed: false })
        expect(analyze).not.toHaveBeenCalled()
      })

      it('restores already-processed Completed status on expired exhausted v2 recovery without returning DeadLettered', async () => {
        await setV2Generation(1)
        const { commandId, input } = await enqueueV2Command({
          commandId: '40000000-0000-4000-8000-000000000403',
          fixtureGeneration: 1,
          maxAttempts: 1,
        })
        const analyze = vi.fn(async () => ({
          kind: 'Completed' as const,
          result: buildV2AnalysisResult(),
        }))
        const worker = createV2Worker({ modelAdapter: { analyze } })

        expect(await worker.processNextCommand()).toEqual({
          alreadyProcessed: false,
          claimed: true,
          commandId,
          status: 'Completed',
        })
        const eventsBefore = await readV2EventRows(commandId)
        const budgetBefore = await readRetryBudget(input.runId)
        const checkpointBefore = await readCheckpoint(input.runId)

        await harness.env.adminPool.query(
          `UPDATE public.agent_commands
           SET status = 'Claimed',
               attempts = max_attempts,
               claimed_by = 'crashed-replay-worker',
               lease_expires_at = clock_timestamp() - interval '10 seconds'
           WHERE id = $1`,
          [commandId],
        )

        expect(await worker.processNextCommand()).toEqual({
          alreadyProcessed: true,
          claimed: true,
          commandId,
          status: 'Completed',
        })
        expect(analyze).toHaveBeenCalledTimes(1)
        expect(await readV2CommandRow(commandId)).toMatchObject({
          lease_expires_at: null,
          status: 'Completed',
        })
        expect((await readV2EventRows(commandId)).map(row => row.id)).toEqual(
          eventsBefore.map(row => row.id),
        )
        expect(await readRetryBudget(input.runId)).toEqual(budgetBefore)
        expect(await readCheckpoint(input.runId)).toEqual(checkpointBefore)
      })

      it('prevents a mismatched second command sharing run_id from sealing or mutating the owning command retry budget', async () => {
        await setV2Generation(1)
        const sharedInput = buildV2RunInput()
        const ownerCommandId = '40000000-0000-4000-8000-000000000404'
        const intruderCommandId = '40000000-0000-4000-8000-000000000405'
        const expiredIntruderCommandId = '40000000-0000-4000-8000-000000000406'

        await enqueueV2Command({
          commandId: ownerCommandId,
          fixtureGeneration: 1,
          input: sharedInput,
          maxAttempts: 3,
        })

        // Claim and start owner command A, and authorize an active dispatch on its retry budget.
        const queue = createPgV2CommandQueue(harness.env.agentPool)
        const retryBudgetStore = createPgRetryBudgetStore(harness.env.agentPool)
        const ownerRow = await queue.claimNextCommand('v2-owner-worker', 60_000)
        expect(ownerRow?.id).toBe(ownerCommandId)
        const ownerCommand = buildQueueCommand({
          attempt: ownerRow!.attempts,
          claimedBy: 'v2-owner-worker',
          commandId: ownerCommandId,
          input: sharedInput,
        })
        expect(
          await queue.startCommand(ownerCommand, {
            type: 'CommissionAnalysisStarted',
            commandId: ownerCommandId,
            eventId: randomUUID(),
            input: sharedInput,
            occurredAt: '2027-01-05T03:00:00.000Z',
            payload: {},
            schemaVersion: 2,
          }),
        ).toEqual({ kind: 'Started' })

        const ownerBudget = retryBudgetStore.createV2RunBudget(ownerCommand)
        const auth = await ownerBudget.authorizeDispatch({ kind: 'Step', stepKey: 'step:0' })
        expect(auth.kind).toBe('Authorized')
        const budgetBefore = await readRetryBudget(sharedInput.runId)
        expect(budgetBefore?.status).toBe('Active')
        expect(budgetBefore?.ledger.commandId).toBe(ownerCommandId)
        expect(budgetBefore?.active_operation_id).not.toBeNull()

        // 1. Enqueue mismatched command B reusing the same run_id -> startCommand rejects checkpoint binding -> finishCommand must NOT seal command A's active budget.
        await enqueueV2Command({
          commandId: intruderCommandId,
          fixtureGeneration: 1,
          input: sharedInput,
          maxAttempts: 3,
        })
        const analyze = vi.fn(async () => ({
          kind: 'Completed' as const,
          result: buildV2AnalysisResult(),
        }))
        const worker = createV2Worker({
          modelAdapter: { analyze },
          workerId: 'v2-intruder-worker',
        })
        expect(await worker.processNextCommand()).toEqual({
          claimed: true,
          commandId: intruderCommandId,
          status: 'Failed',
        })
        expect(analyze).not.toHaveBeenCalled()
        expect(await readV2CommandRow(intruderCommandId)).toMatchObject({
          last_error: 'Input: AuthorizationDenied',
          status: 'DeadLettered',
        })
        expect(await readRetryBudget(sharedInput.runId)).toEqual(budgetBefore)
        const checkpointBefore = await readCheckpoint(sharedInput.runId)
        expect(checkpointBefore).toMatchObject({
          state: { commandId: ownerCommandId },
          status: 'Running',
        })

        // 2. Expired exhausted mismatched command C sharing run_id -> recoverExpiredCommand must ALSO leave command A's active budget untouched.
        await enqueueV2Command({
          commandId: expiredIntruderCommandId,
          fixtureGeneration: 1,
          input: sharedInput,
          maxAttempts: 1,
        })
        await harness.env.adminPool.query(
          `UPDATE public.agent_commands
           SET status = 'Claimed',
               attempts = max_attempts,
               claimed_by = 'crashed-intruder',
               lease_expires_at = clock_timestamp() - interval '10 seconds'
           WHERE id = $1`,
          [expiredIntruderCommandId],
        )
        expect(await worker.processNextCommand()).toEqual({
          alreadyProcessed: false,
          claimed: true,
          commandId: expiredIntruderCommandId,
          status: 'Failed',
        })
        expect(analyze).not.toHaveBeenCalled()
        expect(await readV2CommandRow(expiredIntruderCommandId)).toMatchObject({
          last_error: 'Workflow: WorkflowFailed',
          lease_expires_at: null,
          status: 'DeadLettered',
        })
        expect(
          (await readV2EventRows(expiredIntruderCommandId)).map(row => row.event_type),
        ).toEqual(['CommissionAnalysisFailed'])
        expect(await readProcessedCommands(expiredIntruderCommandId)).toMatchObject([
          { command_id: expiredIntruderCommandId, disposition: 'Failed' },
        ])
        expect(await readRetryBudget(sharedInput.runId)).toEqual(budgetBefore)
        expect(await readCheckpoint(sharedInput.runId)).toEqual(checkpointBefore)
      })

      it('leaves pending and expired-exhausted generation-2 work untouched when a stale worker is pinned to generation 1', async () => {
        await setV2Generation(2)

        const pendingRunId = '30000000-0000-4000-8000-000000000501'
        const expiredRunId = '30000000-0000-4000-8000-000000000502'
        const pendingInput = buildV2RunInput({ runId: pendingRunId })
        const expiredInput = buildV2RunInput({ runId: expiredRunId })
        for (const runId of [pendingRunId, expiredRunId]) {
          await harness.env.adminPool.query(
            `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
             VALUES ($1, $2, $3, 1, 'Queued')`,
            [runId, pendingInput.commissionId, pendingInput.workspaceId],
          )
        }

        const pending = await enqueueV2Command({
          availableAtSql: "now() - interval '2 minutes'",
          commandId: '40000000-0000-4000-8000-000000000501',
          fixtureGeneration: 2,
          input: pendingInput,
        })
        const expired = await enqueueV2Command({
          availableAtSql: "now() - interval '1 minute'",
          commandId: '40000000-0000-4000-8000-000000000502',
          fixtureGeneration: 2,
          input: expiredInput,
          maxAttempts: 1,
        })
        await harness.env.adminPool.query(
          `UPDATE public.agent_commands
           SET status = 'Claimed',
               attempts = max_attempts,
               claimed_by = 'crashed-gen2-worker',
               lease_expires_at = clock_timestamp() - interval '10 seconds'
           WHERE id = $1`,
          [expired.commandId],
        )

        const staleAnalyze = vi.fn(async () => ({
          kind: 'Completed' as const,
          result: buildV2AnalysisResult(),
        }))
        const staleWorker = createV2Worker({
          expectedFixtureGeneration: 1,
          modelAdapter: { analyze: staleAnalyze },
          workerId: 'v2-stale-pinned-worker',
        })

        expect(await staleWorker.processNextCommand()).toEqual({ claimed: false })
        expect(staleAnalyze).not.toHaveBeenCalled()
        expect(await readV2CommandRow(pending.commandId)).toMatchObject({
          attempts: 0,
          claimed_by: null,
          fixture_generation: '2',
          status: 'Pending',
        })
        await assertZeroSideEffects(pending.commandId, pendingRunId)
        expect(await readV2CommandRow(expired.commandId)).toMatchObject({
          attempts: 1,
          claimed_by: 'crashed-gen2-worker',
          fixture_generation: '2',
          status: 'Claimed',
        })
        await assertZeroSideEffects(expired.commandId, expiredRunId)

        const currentAnalyze = vi.fn(async () => ({
          kind: 'Completed' as const,
          result: buildV2AnalysisResult(),
        }))
        const currentWorker = createV2Worker({
          expectedFixtureGeneration: 2,
          modelAdapter: { analyze: currentAnalyze },
          workerId: 'v2-current-pinned-worker',
        })

        expect(await currentWorker.processNextCommand()).toEqual({
          alreadyProcessed: false,
          claimed: true,
          commandId: pending.commandId,
          status: 'Completed',
        })
        expect(currentAnalyze).toHaveBeenCalledTimes(1)
        expect(await currentWorker.processNextCommand()).toEqual({
          alreadyProcessed: false,
          claimed: true,
          commandId: expired.commandId,
          status: 'Failed',
        })
        expect(await readV2CommandRow(expired.commandId)).toMatchObject({
          last_error: 'Workflow: WorkflowFailed',
          lease_expires_at: null,
          status: 'DeadLettered',
        })
        expect((await readV2EventRows(expired.commandId)).map(row => row.event_type)).toEqual([
          'CommissionAnalysisFailed',
        ])
        expect(await readCheckpoint(expiredRunId)).toMatchObject({ status: 'Failed' })
        expect(await readProcessedCommands(expired.commandId)).toMatchObject([
          { command_id: expired.commandId, disposition: 'Failed' },
        ])
        expect(await currentWorker.processNextCommand()).toEqual({ claimed: false })
      })

      it('preserves an existing checkpoint with the same commandId and different input during expired recovery', async () => {
        await setV2Generation(1)
        const sharedRunId = '30000000-0000-4000-8000-000000000503'
        const commandId = '40000000-0000-4000-8000-000000000503'
        await harness.env.adminPool.query(
          `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
           VALUES ($1, $2, $3, 1, 'Queued')`,
          [sharedRunId, WORKSPACE_A.clearCommissionId, WORKSPACE_A.workspaceId],
        )
        const expiredInput = buildV2RunInput({ briefVersion: 1, runId: sharedRunId })
        const ownerInput = buildV2RunInput({ briefVersion: 2, runId: sharedRunId })
        await enqueueV2Command({
          commandId,
          fixtureGeneration: 1,
          input: expiredInput,
          maxAttempts: 1,
        })
        await harness.env.adminPool.query(
          `UPDATE public.agent_commands
           SET status = 'Claimed',
               attempts = max_attempts,
               claimed_by = 'crashed-worker',
               lease_expires_at = clock_timestamp() - interval '10 seconds'
           WHERE id = $1`,
          [commandId],
        )
        await harness.env.adminPool.query(
          `INSERT INTO agent_workflow.workflow_checkpoints (
             run_id, commission_id, workspace_id, status, state
           )
           VALUES ($1, $2, $3, 'Running', $4::jsonb)`,
          [
            sharedRunId,
            ownerInput.commissionId,
            ownerInput.workspaceId,
            JSON.stringify({
              attempt: 1,
              commandId,
              input: ownerInput,
              schemaVersion: 2,
              startedCommandId: commandId,
            }),
          ],
        )
        const checkpointBefore = await readCheckpoint(sharedRunId)
        const worker = createV2Worker({ workerId: 'v2-input-conflict-worker' })

        expect(await worker.processNextCommand()).toEqual({
          alreadyProcessed: false,
          claimed: true,
          commandId,
          status: 'Failed',
        })
        expect(await readV2CommandRow(commandId)).toMatchObject({
          last_error: 'Workflow: WorkflowFailed',
          lease_expires_at: null,
          status: 'DeadLettered',
        })
        expect((await readV2EventRows(commandId)).map(row => row.event_type)).toEqual([
          'CommissionAnalysisFailed',
        ])
        expect(await readProcessedCommands(commandId)).toMatchObject([
          { command_id: commandId, disposition: 'Failed' },
        ])
        expect(await readCheckpoint(sharedRunId)).toEqual(checkpointBefore)
      })

      it('preserves a conflicting checkpoint inserted concurrently after recovery locks an absent row', async () => {
        await setV2Generation(1)
        const sharedRunId = '30000000-0000-4000-8000-000000000504'
        const ownerCommandId = '40000000-0000-4000-8000-000000000504'
        const expiredCommandId = '40000000-0000-4000-8000-000000000505'
        await harness.env.adminPool.query(
          `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
           VALUES ($1, $2, $3, 1, 'Queued')`,
          [sharedRunId, WORKSPACE_A.clearCommissionId, WORKSPACE_A.workspaceId],
        )
        const sharedInput = buildV2RunInput({ runId: sharedRunId })
        await enqueueV2Command({
          commandId: expiredCommandId,
          fixtureGeneration: 1,
          input: sharedInput,
          maxAttempts: 1,
        })
        await harness.env.adminPool.query(
          `UPDATE public.agent_commands
           SET status = 'Claimed',
               attempts = max_attempts,
               claimed_by = 'crashed-worker',
               lease_expires_at = clock_timestamp() - interval '10 seconds'
           WHERE id = $1`,
          [expiredCommandId],
        )

        const concurrentState = {
          attempt: 1,
          commandId: ownerCommandId,
          input: sharedInput,
          schemaVersion: 2,
          startedCommandId: ownerCommandId,
        }
        const queue = createPgV2CommandQueue(harness.env.agentPool)
        const recovered = await queue.recoverExpiredCommand(
          'v2-race-recovery-worker',
          V2_TEST_DEPLOYMENT,
          async (command, budget) => {
            await harness.env.adminPool.query(
              `INSERT INTO agent_workflow.workflow_checkpoints (
                 run_id, commission_id, workspace_id, status, state
               )
               VALUES ($1, $2, $3, 'Running', $4::jsonb)`,
              [
                command.runId,
                command.commissionId,
                command.workspaceId,
                JSON.stringify(concurrentState),
              ],
            )
            return buildV2RecoveredFailureOutcome({
              budget,
              command,
              now: () => new Date('2027-01-05T03:00:05.000Z'),
            })
          },
        )

        expect(recovered).toEqual({
          alreadyProcessed: false,
          commandId: expiredCommandId,
          status: 'Failed',
        })
        expect(await readV2CommandRow(expiredCommandId)).toMatchObject({
          last_error: 'Workflow: WorkflowFailed',
          lease_expires_at: null,
          status: 'DeadLettered',
        })
        expect((await readV2EventRows(expiredCommandId)).map(row => row.event_type)).toEqual([
          'CommissionAnalysisFailed',
        ])
        expect(await readProcessedCommands(expiredCommandId)).toMatchObject([
          { command_id: expiredCommandId, disposition: 'Failed' },
        ])
        expect(await readCheckpoint(sharedRunId)).toEqual({
          state: concurrentState,
          status: 'Running',
        })
      })

      it('skips locked retired and active expired candidates in the same poll and returns unclaimed when all remaining candidates are locked', async () => {
        await setV2Generation(2)

        const retiredRunId = '30000000-0000-4000-8000-000000000506'
        const lockedActiveRunId = '30000000-0000-4000-8000-000000000507'
        const unlockedActiveRunId = '30000000-0000-4000-8000-000000000508'
        const retiredInput = buildV2RunInput({ runId: retiredRunId })
        const lockedActiveInput = buildV2RunInput({ runId: lockedActiveRunId })
        const unlockedActiveInput = buildV2RunInput({ runId: unlockedActiveRunId })
        for (const runId of [retiredRunId, lockedActiveRunId, unlockedActiveRunId]) {
          await harness.env.adminPool.query(
            `INSERT INTO agent_runs (id, commission_id, workspace_id, brief_version, status)
             VALUES ($1, $2, $3, 1, 'Queued')`,
            [runId, retiredInput.commissionId, retiredInput.workspaceId],
          )
        }

        const lockedRetired = await enqueueV2Command({
          availableAtSql: "now() - interval '3 minutes'",
          commandId: '40000000-0000-4000-8000-000000000506',
          fixtureGeneration: 1,
          input: retiredInput,
          maxAttempts: 1,
        })
        const lockedActive = await enqueueV2Command({
          availableAtSql: "now() - interval '2 minutes'",
          commandId: '40000000-0000-4000-8000-000000000507',
          fixtureGeneration: 2,
          input: lockedActiveInput,
          maxAttempts: 1,
        })
        const unlockedActive = await enqueueV2Command({
          availableAtSql: "now() - interval '1 minute'",
          commandId: '40000000-0000-4000-8000-000000000508',
          fixtureGeneration: 2,
          input: unlockedActiveInput,
          maxAttempts: 1,
        })
        await harness.env.adminPool.query(
          `UPDATE public.agent_commands
           SET status = 'Claimed',
               attempts = max_attempts,
               claimed_by = 'crashed-worker',
               lease_expires_at = clock_timestamp() - interval '10 seconds'
           WHERE id = ANY($1::uuid[])`,
          [[lockedRetired.commandId, lockedActive.commandId, unlockedActive.commandId]],
        )

        const analyze = vi.fn(async () => ({
          kind: 'Completed' as const,
          result: buildV2AnalysisResult(),
        }))
        const worker = createV2Worker({ modelAdapter: { analyze } })

        await harness.whileLocked(
          'SELECT id FROM public.agent_commands WHERE id = $1 OR id = $2 FOR UPDATE',
          async () => {
            expect(await worker.processNextCommand()).toEqual({
              alreadyProcessed: false,
              claimed: true,
              commandId: unlockedActive.commandId,
              status: 'Failed',
            })
            expect(await worker.processNextCommand()).toEqual({ claimed: false })
          },
          [lockedRetired.commandId, lockedActive.commandId],
        )

        expect(analyze).not.toHaveBeenCalled()
        expect(await readV2CommandRow(lockedRetired.commandId)).toMatchObject({
          status: 'Claimed',
        })
        await assertZeroSideEffects(lockedRetired.commandId, retiredRunId)
        expect(await readV2CommandRow(lockedActive.commandId)).toMatchObject({
          status: 'Claimed',
        })
        await assertZeroSideEffects(lockedActive.commandId, lockedActiveRunId)
        expect(await readV2CommandRow(unlockedActive.commandId)).toMatchObject({
          last_error: 'Workflow: WorkflowFailed',
          lease_expires_at: null,
          status: 'DeadLettered',
        })
        expect(
          (await readV2EventRows(unlockedActive.commandId)).map(row => row.event_type),
        ).toEqual(['CommissionAnalysisFailed'])
        expect(await readCheckpoint(unlockedActiveRunId)).toMatchObject({ status: 'Failed' })
        expect(await readProcessedCommands(unlockedActive.commandId)).toMatchObject([
          { command_id: unlockedActive.commandId, disposition: 'Failed' },
        ])
      })
    })
  },
)
