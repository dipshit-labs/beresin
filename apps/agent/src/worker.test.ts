import type { IsolatedAgentTestEnv } from '../test/pg-harness.ts'
import type { CommissionAnalysisCompletedEvent } from './contracts/messages.ts'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  enqueueAnalyzeCommand,
  FIXTURE_REFERENCE_TIME,
  seedSyntheticWorkspaces,
  WORKSPACE_A,
} from '../test/fixtures.ts'
import { createIsolatedAgentTestEnv, resolveTestAdminDatabaseUrl } from '../test/pg-harness.ts'
import { validateEvent } from './contracts/messages.ts'
import { ModelUnavailableError } from './errors.ts'
import { createStubCommissionModelAdapter } from './mastra/agents/model-adapter.ts'
import { claimNextCommand } from './queue/command-queue.ts'
import { CommissionWorker } from './worker.ts'

const hasPostgres = Boolean(resolveTestAdminDatabaseUrl())

describe.skipIf(!hasPostgres)('CommissionWorker command/event integration harness', () => {
  let env: IsolatedAgentTestEnv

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
    await env?.cleanup()
  })

  it('claims and completes a clear Brief AnalyzeCommission command with schema-valid events and tool logs', async () => {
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

    const types = eventRows.rows.map(r => r.event_type)
    expect(types[0]).toBe('CommissionAnalysisStarted')
    expect(types.at(-1)).toBe('CommissionAnalysisCompleted')
    const toolRows = eventRows.rows.filter(r => r.event_type === 'CommissionToolCallRecorded')
    expect(toolRows).toHaveLength(5)
    for (const row of toolRows) {
      expect(validateEvent(row.payload).type).toBe('CommissionToolCallRecorded')
    }

    const completedRow = eventRows.rows.find(r => r.event_type === 'CommissionAnalysisCompleted')
    const completed = validateEvent(completedRow!.payload) as CommissionAnalysisCompletedEvent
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

    const firstCountRow = await env.adminPool.query<{ count: string }>(
      'SELECT count(*) FROM agent_events',
    )
    const firstEventCount = Number(firstCountRow.rows[0]?.count)
    expect(firstEventCount).toBe(7)

    // Simulate a replayed command already recorded in processed_commands
    await env.adminPool.query(
      `UPDATE agent_commands SET status = 'Pending', attempts = 0 WHERE id = $1`,
      [WORKSPACE_A.clearCommandId],
    )

    const replay = await worker.processNextCommand()
    expect(replay.alreadyProcessed).toBe(true)

    const totalEvents = await env.adminPool.query<{ count: string }>(
      'SELECT count(*) FROM agent_events',
    )
    expect(Number(totalEvents.rows[0]?.count)).toBe(firstEventCount)

    const completedCount = await env.adminPool.query<{ count: string }>(
      `SELECT count(*) FROM agent_events WHERE event_type = 'CommissionAnalysisCompleted'`,
    )
    expect(Number(completedCount.rows[0]?.count)).toBe(1)

    const toolCallCount = await env.adminPool.query<{ count: string }>(
      `SELECT count(*) FROM agent_events WHERE event_type = 'CommissionToolCallRecorded'`,
    )
    expect(Number(toolCallCount.rows[0]?.count)).toBe(5)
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

  it('retries transient ModelUnavailable with future available_at and succeeds without duplicating Started', async () => {
    await enqueueAnalyzeCommand(env.adminPool, {
      commandId: WORKSPACE_A.clearCommandId,
      commissionId: WORKSPACE_A.clearCommissionId,
      runId: WORKSPACE_A.clearRunId,
      workspaceId: WORKSPACE_A.workspaceId,
    })

    const stub = createStubCommissionModelAdapter()
    let calls = 0
    const worker = new CommissionWorker({
      pool: env.agentPool,
      retryBaseDelayMs: 5000,
      workerId: 'test-worker-retry',
      modelAdapter: {
        analyze: async ctx => {
          calls += 1
          if (calls === 1) {
            await ctx.tools.ReadBrief.execute!({}, { requestContext: ctx.requestContext })
            throw new ModelUnavailableError('429 rate limited', { retryable: true })
          }
          return stub.analyze(ctx)
        },
      },
      now: () => FIXTURE_REFERENCE_TIME,
    })

    const first = await worker.processNextCommand()
    expect(first).toEqual({
      claimed: true,
      commandId: WORKSPACE_A.clearCommandId,
      retryDelayMs: 5000,
      status: 'Retried',
    })

    const pendingRow = await env.adminPool.query<{ is_future: boolean; status: string }>(
      `SELECT status, available_at > now() AS is_future FROM agent_commands WHERE id = $1`,
      [WORKSPACE_A.clearCommandId],
    )
    expect(pendingRow.rows[0]).toEqual({ is_future: true, status: 'Pending' })

    // Make command immediately claimable to simulate elapsed backoff
    await env.adminPool.query(`UPDATE agent_commands SET available_at = now() WHERE id = $1`, [
      WORKSPACE_A.clearCommandId,
    ])

    const second = await worker.processNextCommand()
    expect(second.status).toBe('Completed')

    const startedCount = await env.adminPool.query<{ count: string }>(
      `SELECT count(*) FROM agent_events WHERE event_type = 'CommissionAnalysisStarted'`,
    )
    expect(Number(startedCount.rows[0]?.count)).toBe(1)

    const toolCount = await env.adminPool.query<{ count: string }>(
      `SELECT count(*) FROM agent_events WHERE event_type = 'CommissionToolCallRecorded'`,
    )
    expect(Number(toolCount.rows[0]?.count)).toBe(5)
  })

  it('dead-letters transient ModelUnavailable after max_attempts and emits CommissionAnalysisFailed', async () => {
    await enqueueAnalyzeCommand(env.adminPool, {
      commandId: WORKSPACE_A.clearCommandId,
      commissionId: WORKSPACE_A.clearCommissionId,
      runId: WORKSPACE_A.clearRunId,
      workspaceId: WORKSPACE_A.workspaceId,
    })
    await env.adminPool.query(`UPDATE agent_commands SET max_attempts = 3 WHERE id = $1`, [
      WORKSPACE_A.clearCommandId,
    ])

    const worker = new CommissionWorker({
      pool: env.agentPool,
      retryBaseDelayMs: 1000,
      workerId: 'test-worker-exhaust',
      modelAdapter: {
        analyze: async () => {
          throw new ModelUnavailableError('503 provider outage', { retryable: true })
        },
      },
      now: () => FIXTURE_REFERENCE_TIME,
    })

    expect((await worker.processNextCommand()).status).toBe('Retried')
    await env.adminPool.query(`UPDATE agent_commands SET available_at = now() WHERE id = $1`, [
      WORKSPACE_A.clearCommandId,
    ])
    expect((await worker.processNextCommand()).status).toBe('Retried')
    await env.adminPool.query(`UPDATE agent_commands SET available_at = now() WHERE id = $1`, [
      WORKSPACE_A.clearCommandId,
    ])
    expect((await worker.processNextCommand()).status).toBe('Failed')

    const cmdRow = await env.adminPool.query<{ status: string }>(
      'SELECT status FROM agent_commands WHERE id = $1',
      [WORKSPACE_A.clearCommandId],
    )
    expect(cmdRow.rows[0]?.status).toBe('DeadLettered')

    const failedRow = await env.adminPool.query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM agent_events WHERE event_type = 'CommissionAnalysisFailed'`,
    )
    expect(failedRow.rows).toHaveLength(1)
    const failedEvent = validateEvent(failedRow.rows[0]!.payload)
    expect(failedEvent).toMatchObject({
      type: 'CommissionAnalysisFailed',
      failure: {
        attempts: 3,
        code: 'ModelUnavailable',
        stage: 'Model',
      },
    })

    const checkpoint = await env.adminPool.query<{ status: string }>(
      'SELECT status FROM agent_workflow.workflow_checkpoints WHERE run_id = $1',
      [WORKSPACE_A.clearRunId],
    )
    expect(checkpoint.rows[0]?.status).toBe('Failed')
  })

  it('produces English Draft text for an English Brief while defaulting to Bahasa Indonesia', async () => {
    const original = await env.adminPool.query<{ description: string }>(
      'SELECT description FROM briefs WHERE id = $1',
      [WORKSPACE_A.clearBriefId],
    )
    const originalDescription = original.rows[0]!.description

    try {
      await env.adminPool.query('UPDATE briefs SET description = $2 WHERE id = $1', [
        WORKSPACE_A.clearBriefId,
        'I need a half-body character illustration for my personal streaming avatar.',
      ])
      await enqueueAnalyzeCommand(env.adminPool, {
        commandId: WORKSPACE_A.clearCommandId,
        commissionId: WORKSPACE_A.clearCommissionId,
        runId: WORKSPACE_A.clearRunId,
        workspaceId: WORKSPACE_A.workspaceId,
      })

      const worker = new CommissionWorker({
        modelAdapter: createStubCommissionModelAdapter(),
        pool: env.agentPool,
        workerId: 'test-worker-lang',
        now: () => FIXTURE_REFERENCE_TIME,
      })

      expect((await worker.processNextCommand()).status).toBe('Completed')

      const completedRow = await env.adminPool.query<{ payload: Record<string, unknown> }>(
        `SELECT payload FROM agent_events WHERE event_type = 'CommissionAnalysisCompleted'`,
      )
      const completed = validateEvent(
        completedRow.rows[0]!.payload,
      ) as CommissionAnalysisCompletedEvent
      expect(completed.recommendation.summary).toContain('Draft recommendation')
      expect(completed.recommendation.usageRights.terms).toContain('personal use')
    } finally {
      await env.adminPool.query('UPDATE briefs SET description = $2 WHERE id = $1', [
        WORKSPACE_A.clearBriefId,
        originalDescription,
      ])
    }
  })
})
