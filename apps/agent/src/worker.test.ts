import type { IsolatedAgentTestEnv } from '../test/pg-harness.ts'
import type {
  CommissionAnalysisCompletedEvent,
  CommissionAnalysisFailedEvent,
  CommissionAnalysisStartedEvent,
} from './contracts/messages.ts'

import { randomUUID } from 'node:crypto'
import { getEventListeners } from 'node:events'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  enqueueAnalyzeCommand,
  FIXTURE_REFERENCE_TIME,
  seedSyntheticWorkspaces,
  WORKSPACE_A,
} from '../test/fixtures.ts'
import { createIsolatedAgentTestEnv, resolveTestAdminDatabaseUrl } from '../test/pg-harness.ts'
import { validateEvent } from './contracts/messages.ts'
import { createStubCommissionModelAdapter } from './mastra/agents/model-adapter.ts'
import {
  claimNextCommand,
  completeCommandTransaction,
  failCommandTransaction,
  LeaseLostError,
  startCommandTransaction,
} from './queue/command-queue.ts'
import { CommissionWorker } from './worker.ts'

it('removes abort listeners after each idle poll', async () => {
  const pool = new pg.Pool()
  const controller = new AbortController()
  const worker = new CommissionWorker({
    modelAdapter: createStubCommissionModelAdapter(),
    pollIntervalMs: 1,
    pool,
    workerId: 'idle-worker',
  })
  const listenerCounts: number[] = []
  vi.spyOn(worker, 'processNextCommand').mockImplementation(async () => {
    listenerCounts.push(getEventListeners(controller.signal, 'abort').length)
    if (listenerCounts.length === 3) controller.abort()
    return { claimed: false }
  })

  try {
    await worker.start(controller.signal)
    expect(listenerCounts).toEqual([0, 0, 0])
  } finally {
    await pool.end()
  }
})

const hasPostgres = Boolean(resolveTestAdminDatabaseUrl())

describe.skipIf(!hasPostgres)('CommissionWorker command/event integration harness', () => {
  let env: IsolatedAgentTestEnv

  const clearCommand = {
    commandId: WORKSPACE_A.clearCommandId,
    commissionId: WORKSPACE_A.clearCommissionId,
    runId: WORKSPACE_A.clearRunId,
    workspaceId: WORKSPACE_A.workspaceId,
  }

  async function expireClearCommandLease(): Promise<void> {
    await env.adminPool.query(
      `UPDATE agent_commands SET lease_expires_at = clock_timestamp() - interval '1 second' WHERE id = $1`,
      [clearCommand.commandId],
    )
  }

  async function readClearCommandState() {
    const { rows } = await env.adminPool.query(
      `
      SELECT ac.status, ac.attempts, ac.lease_expires_at, pc.command_id AS processed_id,
             ac.available_at > ac.updated_at AS retry_scheduled,
             wc.status AS checkpoint_status, wc.commission_id, wc.workspace_id
      FROM agent_commands ac
      LEFT JOIN agent_workflow.processed_commands pc ON pc.command_id = ac.id
      LEFT JOIN agent_workflow.workflow_checkpoints wc ON wc.run_id = ac.run_id
      WHERE ac.id = $1
      `,
      [clearCommand.commandId],
    )
    return rows[0]
  }

  beforeAll(async () => {
    env = await createIsolatedAgentTestEnv()
    await seedSyntheticWorkspaces(env.adminPool)
  })

  beforeEach(async () => {
    await env.adminPool.query('DELETE FROM agent_events')
    await env.adminPool.query('DELETE FROM agent_commands')
    await env.adminPool.query('DELETE FROM agent_workflow.processed_commands')
    await env.adminPool.query('DELETE FROM agent_workflow.workflow_checkpoints')
  })

  afterAll(async () => {
    await env.cleanup()
  })

  it('claims and completes a clear Brief AnalyzeCommission command with schema-valid events', async () => {
    await enqueueAnalyzeCommand(env.adminPool, {
      commandId: WORKSPACE_A.clearCommandId,
      commissionId: WORKSPACE_A.clearCommissionId,
      runId: WORKSPACE_A.clearRunId,
      workspaceId: WORKSPACE_A.workspaceId,
    })

    const worker = new CommissionWorker({
      modelAdapter: createStubCommissionModelAdapter(),
      pool: env.agentPool,
      workerId: 'test-worker-1',
      now: () => FIXTURE_REFERENCE_TIME,
    })

    const outcome = await worker.processNextCommand()
    expect(outcome).toEqual({
      alreadyProcessed: false,
      claimed: true,
      commandId: WORKSPACE_A.clearCommandId,
      status: 'Completed',
    })

    const cmdRow = await env.adminPool.query<{ status: string }>(
      'SELECT status FROM agent_commands WHERE id = $1',
      [WORKSPACE_A.clearCommandId],
    )
    expect(cmdRow.rows[0]?.status).toBe('Completed')

    const eventRows = await env.adminPool.query<{
      event_type: string
      payload: Record<string, unknown>
    }>('SELECT event_type, payload FROM agent_events ORDER BY created_at ASC, id ASC')

    expect(eventRows.rows.map(r => r.event_type)).toEqual([
      'CommissionAnalysisStarted',
      'CommissionAnalysisCompleted',
    ])

    const completed = validateEvent(eventRows.rows[1]!.payload) as CommissionAnalysisCompletedEvent
    expect(completed.type).toBe('CommissionAnalysisCompleted')
    expect(completed.quote.baseAmount).toBe(350000)
    expect(completed.quote.usageRightsAmount).toBe(0)
    expect(completed.quote.rushFeeAmount).toBe(0)
    expect(completed.quote.totalAmount).toBe(350000)
    expect(completed.schedule.projectedDeliveryDate).toBe('2027-01-12')

    const checkpoints = await env.adminPool.query<{ status: string }>(
      'SELECT status FROM agent_workflow.workflow_checkpoints WHERE run_id = $1',
      [WORKSPACE_A.clearRunId],
    )
    expect(checkpoints.rows[0]?.status).toBe('Completed')
  })

  it('computes commercial %, add-on, rush %, and capacity overlaps for ambiguous Brief', async () => {
    await enqueueAnalyzeCommand(env.adminPool, {
      commandId: WORKSPACE_A.ambiguousCommandId,
      commissionId: WORKSPACE_A.ambiguousCommissionId,
      runId: WORKSPACE_A.ambiguousRunId,
      workspaceId: WORKSPACE_A.workspaceId,
    })

    const worker = new CommissionWorker({
      pool: env.agentPool,
      workerId: 'test-worker-1',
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
      now: () => FIXTURE_REFERENCE_TIME,
    })

    const outcome = await worker.processNextCommand()
    expect(outcome.status).toBe('Completed')

    const eventRows = await env.adminPool.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM agent_events WHERE event_type = 'CommissionAnalysisCompleted'`,
    )
    const completed = validateEvent(eventRows.rows[0]!.payload) as CommissionAnalysisCompletedEvent
    expect(completed.type).toBe('CommissionAnalysisCompleted')
    expect(completed.quote).toEqual({
      baseAmount: 800000,
      currency: 'IDR',
      rushFeeAmount: 160000,
      totalAmount: 1350000,
      usageRightsAmount: 240000,
      addOns: [
        {
          id: WORKSPACE_A.mascotAddOnId,
          amount: 150000,
          label: 'Format media sosial',
        },
      ],
    })
    expect(completed.schedule.projectedDeliveryDate).toBe('2027-01-19')
    expect(completed.schedule.earliestFeasibleDeliveryDate).toBe('2027-02-05')
    expect(completed.schedule.capacity.overlappingCommitments).toHaveLength(3)
    expect(completed.schedule.capacity.exceedsSoftLimit).toBe(true)
    expect(completed.warnings.map(w => w.code)).toContain('CapacityExceeded')
    expect(completed.warnings.map(w => w.code)).toContain('RushDeadline')
  })

  it('ensures FOR UPDATE SKIP LOCKED allows only one worker to claim a pending command', async () => {
    await enqueueAnalyzeCommand(env.adminPool, {
      commandId: WORKSPACE_A.clearCommandId,
      commissionId: WORKSPACE_A.clearCommissionId,
      runId: WORKSPACE_A.clearRunId,
      workspaceId: WORKSPACE_A.workspaceId,
    })

    const [claimA, claimB] = await Promise.all([
      claimNextCommand(env.agentPool, { leaseDurationMs: 60_000, workerId: 'worker-a' }),
      claimNextCommand(env.agentPool, { leaseDurationMs: 60_000, workerId: 'worker-b' }),
    ])

    const claimed = [claimA, claimB].filter(c => c !== null)
    expect(claimed).toHaveLength(1)
    expect(claimed[0]?.id).toBe(WORKSPACE_A.clearCommandId)
  })

  it('rejects stale mutations when the same worker ID reclaims an expired command', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clearCommand)
    const options = { leaseDurationMs: 60_000, workerId: 'same-worker-id' }
    const first = await claimNextCommand(env.agentPool, options)
    expect(first?.attempts).toBe(1)
    const stale = { attempt: first!.attempts, claimedBy: options.workerId, ...clearCommand }
    const startedEvent: CommissionAnalysisStartedEvent = {
      ...clearCommand,
      type: 'CommissionAnalysisStarted',
      briefVersion: 1,
      commandType: 'AnalyzeCommission',
      eventId: randomUUID(),
      occurredAt: FIXTURE_REFERENCE_TIME.toISOString(),
      schemaVersion: 1,
    }
    await startCommandTransaction(env.agentPool, stale, startedEvent)
    await expireClearCommandLease()
    await expect(
      startCommandTransaction(env.agentPool, stale, startedEvent),
    ).rejects.toBeInstanceOf(LeaseLostError)

    const second = await claimNextCommand(env.agentPool, options)
    expect(second?.attempts).toBe(2)
    const current = { ...stale, attempt: second!.attempts }
    const retriedStarted = { ...startedEvent, eventId: randomUUID() }
    const failureEvent: CommissionAnalysisFailedEvent = {
      ...retriedStarted,
      type: 'CommissionAnalysisFailed',
      failure: { attempts: stale.attempt, code: 'WorkflowFailed', stage: 'Workflow' },
    }
    await expect(
      startCommandTransaction(env.agentPool, stale, retriedStarted),
    ).rejects.toBeInstanceOf(LeaseLostError)
    await expect(
      completeCommandTransaction(env.agentPool, {
        ...stale,
        checkpointState: {},
        commandType: 'AnalyzeCommission',
        events: [],
      }),
    ).rejects.toBeInstanceOf(LeaseLostError)
    await expect(
      failCommandTransaction(env.agentPool, {
        ...stale,
        commandType: 'AnalyzeCommission',
        errorSummary: 'Workflow: WorkflowFailed',
        failureEvent,
        retryable: false,
      }),
    ).rejects.toBeInstanceOf(LeaseLostError)
    await expect(
      failCommandTransaction(env.agentPool, {
        ...stale,
        commandType: 'AnalyzeCommission',
        errorSummary: 'ReadData: DataUnavailable',
        retryable: true,
        retryDelayMs: 2_000,
      }),
    ).rejects.toBeInstanceOf(LeaseLostError)
    await startCommandTransaction(env.agentPool, current, retriedStarted)

    expect(await readClearCommandState()).toMatchObject({
      attempts: 2,
      checkpoint_status: null,
      processed_id: null,
      status: 'Claimed',
    })
    const { rows: events } = await env.adminPool.query('SELECT id, event_type FROM agent_events')
    expect(events).toEqual([{ id: startedEvent.eventId, event_type: 'CommissionAnalysisStarted' }])
  })

  it('recovers an exhausted lease atomically without another model invocation', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clearCommand)
    await env.adminPool.query('UPDATE agent_commands SET max_attempts = 2 WHERE id = $1', [
      clearCommand.commandId,
    ])
    await claimNextCommand(env.agentPool, { leaseDurationMs: 60_000, workerId: 'first-lease' })
    await expireClearCommandLease()

    const stub = createStubCommissionModelAdapter()
    const analyze = vi.fn<typeof stub.analyze>(async context => {
      const result = await stub.analyze(context)
      await expireClearCommandLease()
      return result
    })
    const options = {
      modelAdapter: { analyze },
      pool: env.agentPool,
      workerId: 'final-lease',
      now: () => FIXTURE_REFERENCE_TIME,
    }
    const worker = new CommissionWorker(options)
    expect(await worker.processNextCommand()).toEqual({
      claimed: true,
      commandId: clearCommand.commandId,
      status: 'LeaseLost',
    })

    const invalidEventWorker = new CommissionWorker({
      ...options,
      eventIdGenerator: () => 'invalid-uuid',
    })
    await expect(invalidEventWorker.processNextCommand()).rejects.toThrow(
      'CommissionAnalysisFailed.schema.json',
    )
    expect(await readClearCommandState()).toMatchObject({
      attempts: 2,
      checkpoint_status: null,
      processed_id: null,
      status: 'Claimed',
    })

    const competitor = new CommissionWorker({ ...options, workerId: 'recovery-competitor' })
    const results = await Promise.all([
      worker.processNextCommand(),
      competitor.processNextCommand(),
    ])
    expect(results.filter(result => result.claimed)).toEqual([
      {
        alreadyProcessed: false,
        claimed: true,
        commandId: clearCommand.commandId,
        status: 'Failed',
      },
    ])
    expect(analyze).toHaveBeenCalledTimes(1)
    expect(await readClearCommandState()).toMatchObject({
      attempts: 2,
      checkpoint_status: 'Failed',
      commission_id: clearCommand.commissionId,
      lease_expires_at: null,
      processed_id: clearCommand.commandId,
      status: 'DeadLettered',
      workspace_id: clearCommand.workspaceId,
    })
    const { rows: events } = await env.adminPool.query<{ payload: unknown }>(
      'SELECT payload FROM agent_events WHERE command_id = $1',
      [clearCommand.commandId],
    )
    expect(events.map(event => validateEvent(event.payload))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'CommissionAnalysisStarted' }),
        expect.objectContaining({
          ...clearCommand,
          type: 'CommissionAnalysisFailed',
          failure: { attempts: 2, code: 'WorkflowFailed', stage: 'Workflow' },
        }),
      ]),
    )
    expect(events).toHaveLength(2)
  })

  it('retries a transient PostgreSQL failure within the command attempt budget', async () => {
    await enqueueAnalyzeCommand(env.adminPool, clearCommand)
    const stub = createStubCommissionModelAdapter()
    const analyze = vi.fn(stub.analyze).mockImplementationOnce(async () => {
      await env.agentPool.query(`DO $$ BEGIN RAISE SQLSTATE '40001'; END $$`)
      throw new Error('Expected PostgreSQL to report the serialization failure')
    })
    const worker = new CommissionWorker({
      modelAdapter: { analyze },
      pool: env.agentPool,
      workerId: 'retry-worker',
      now: () => FIXTURE_REFERENCE_TIME,
    })

    expect(await worker.processNextCommand()).toEqual({
      claimed: true,
      commandId: clearCommand.commandId,
      status: 'Retried',
    })
    expect(await readClearCommandState()).toMatchObject({
      attempts: 1,
      checkpoint_status: null,
      processed_id: null,
      retry_scheduled: true,
      status: 'Pending',
    })
    await env.adminPool.query('UPDATE agent_commands SET available_at = now() WHERE id = $1', [
      clearCommand.commandId,
    ])
    expect(await worker.processNextCommand()).toMatchObject({ status: 'Completed' })
    const { rows } = await env.adminPool.query<{ event_type: string }>(
      'SELECT event_type FROM agent_events ORDER BY event_type',
    )
    expect(rows.map(row => row.event_type)).toEqual([
      'CommissionAnalysisCompleted',
      'CommissionAnalysisStarted',
    ])
  })

  it('deduplicates replayed commands via agent_workflow.processed_commands', async () => {
    await enqueueAnalyzeCommand(env.adminPool, {
      commandId: WORKSPACE_A.clearCommandId,
      commissionId: WORKSPACE_A.clearCommissionId,
      runId: WORKSPACE_A.clearRunId,
      workspaceId: WORKSPACE_A.workspaceId,
    })

    const worker = new CommissionWorker({
      modelAdapter: createStubCommissionModelAdapter(),
      pool: env.agentPool,
      workerId: 'test-worker-1',
      now: () => FIXTURE_REFERENCE_TIME,
    })

    expect((await worker.processNextCommand()).alreadyProcessed).toBe(false)

    // Simulate a replayed command already recorded in processed_commands
    await env.adminPool.query(
      `UPDATE agent_commands SET status = 'Pending', attempts = 0 WHERE id = $1`,
      [WORKSPACE_A.clearCommandId],
    )

    const replay = await worker.processNextCommand()
    expect(replay.alreadyProcessed).toBe(true)

    await env.adminPool.query(
      `UPDATE agent_commands
       SET status = 'Claimed', attempts = max_attempts, lease_expires_at = now() - interval '1 second'
       WHERE id = $1`,
      [WORKSPACE_A.clearCommandId],
    )
    expect(await worker.processNextCommand()).toEqual({
      alreadyProcessed: true,
      claimed: true,
      commandId: WORKSPACE_A.clearCommandId,
      status: 'Completed',
    })

    const totalEvents = await env.adminPool.query<{ count: string }>(
      'SELECT count(*) FROM agent_events',
    )
    expect(Number(totalEvents.rows[0]?.count)).toBe(2)

    const completedCount = await env.adminPool.query<{ count: string }>(
      `SELECT count(*) FROM agent_events WHERE event_type = 'CommissionAnalysisCompleted'`,
    )
    expect(Number(completedCount.rows[0]?.count)).toBe(1)
  })

  it('dead-letters invalid commands with CommissionAnalysisFailed and keeps Failed status on replay', async () => {
    await env.adminPool.query(
      `INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id, payload)
       VALUES ($1, 'AnalyzeCommission', 1, $2, $3, $4, '{"type":"AnalyzeCommission","schemaVersion":1}'::jsonb)`,
      [
        WORKSPACE_A.clearCommandId,
        WORKSPACE_A.clearRunId,
        WORKSPACE_A.clearCommissionId,
        WORKSPACE_A.workspaceId,
      ],
    )

    const worker = new CommissionWorker({
      modelAdapter: createStubCommissionModelAdapter(),
      pool: env.agentPool,
      workerId: 'test-worker-1',
      now: () => FIXTURE_REFERENCE_TIME,
    })

    const first = await worker.processNextCommand()
    expect(first.status).toBe('Failed')

    const cmdRow = await env.adminPool.query<{ status: string }>(
      'SELECT status FROM agent_commands WHERE id = $1',
      [WORKSPACE_A.clearCommandId],
    )
    expect(cmdRow.rows[0]?.status).toBe('DeadLettered')

    const failedRows = await env.adminPool.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM agent_events WHERE event_type = 'CommissionAnalysisFailed'`,
    )
    expect(failedRows.rows).toHaveLength(1)
    expect(validateEvent(failedRows.rows[0]!.payload).type).toBe('CommissionAnalysisFailed')

    await env.adminPool.query(
      `UPDATE agent_commands SET status = 'Pending', attempts = 0 WHERE id = $1`,
      [WORKSPACE_A.clearCommandId],
    )
    const replay = await worker.processNextCommand()
    expect(replay).toEqual({
      alreadyProcessed: true,
      claimed: true,
      commandId: WORKSPACE_A.clearCommandId,
      status: 'Failed',
    })

    const replayedCmdRow = await env.adminPool.query<{ status: string }>(
      'SELECT status FROM agent_commands WHERE id = $1',
      [WORKSPACE_A.clearCommandId],
    )
    expect(replayedCmdRow.rows[0]?.status).toBe('DeadLettered')
  })
})
