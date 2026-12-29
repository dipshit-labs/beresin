import type {
  AnalyzeV2CommissionContext,
  V2CommissionModelAdapter,
} from '../../src/v2/model-adapter.ts'
import type { AnalyzeCommissionV2Command } from '../../src/v2/types.ts'

import { expect, it } from 'vitest'

import { createAgentPool } from '../../src/db/client.ts'
import { createPgCommandQueue } from '../../src/queue/command-queue.ts'
import { V2CommissionWorker } from '../../src/worker/v2-commission-worker.ts'
import { buildV2AnalysisResult } from './worker-test-harness.ts'

interface ProducerAdmissionScenario {
  boundBriefId: string
  command: AnalyzeCommissionV2Command
  deployment: string
  fixtureGeneration: number
  rolledBackCommandId: string
  v1ClaimableIds: string[]
  v1PreservedIds: string[]
}

const scenario: ProducerAdmissionScenario | undefined = process.env.V2_PRODUCER_ADMISSION_SCENARIO
  ? (JSON.parse(process.env.V2_PRODUCER_ADMISSION_SCENARIO) as ProducerAdmissionScenario)
  : undefined

// Launched by Go's TestV2AnalysisProducerWorkerAdmission against an isolated, migrated
// PostgreSQL database where business table SELECT grants are revoked from beresin_agent.
it.skipIf(!scenario)(
  'admits a Go-committed initial v2 AnalyzeCommission command without reading business tables',
  async () => {
    if (!scenario) throw new Error('Go producer admission scenario is required')
    const pool = createAgentPool(process.env.V2_PRODUCER_ADMISSION_DB!)
    try {
      const role = await pool.query<{ current_user: string }>('SELECT current_user')
      expect(role.rows[0]?.current_user).toBe('beresin_agent')

      // Confirm PostgreSQL rejects business table and legacy view reads under this worker pool.
      for (const query of [
        'SELECT count(*) FROM public.commissions',
        'SELECT count(*) FROM public.briefs',
        'SELECT count(*) FROM public.agent_briefs',
        'SELECT count(*) FROM public.agent_runs',
      ]) {
        await expect(pool.query(query)).rejects.toMatchObject({ code: '42501' })
      }

      // Bidirectional v1 <-> v2 isolation check (direction 1: v1 queue -> v2 command):
      // Claim all pending v1 commands via the real v1 queue claim path while the Go-committed
      // v2 AnalyzeCommission command is Pending. v1 must claim only v1 rows, then return null
      // without touching the Pending v2 row.
      const v1Queue = createPgCommandQueue(pool)
      const expectedV1Ids = [...scenario.v1ClaimableIds, ...scenario.v1PreservedIds].toSorted()
      const claimedV1Ids: string[] = []
      for (let i = 0; i < expectedV1Ids.length; i += 1) {
        const claimed = await v1Queue.claimNextCommand({
          leaseDurationMs: 60_000,
          workerId: 'v1-isolation-check',
        })
        expect(claimed).not.toBeNull()
        expect(claimed?.schema_version).toBe(1)
        claimedV1Ids.push(claimed!.id)
      }
      expect(claimedV1Ids.toSorted()).toEqual(expectedV1Ids)

      const v1AfterDrain = await v1Queue.claimNextCommand({
        leaseDurationMs: 60_000,
        workerId: 'v1-isolation-check',
      })
      expect(v1AfterDrain).toBeNull()

      // Release v1PreservedIds back to Pending so they are immediately claimable when
      // V2CommissionWorker runs, proving direction 2 (v2 worker -> v1 & resume commands).
      await pool.query(
        `UPDATE public.agent_commands
         SET status = 'Pending', attempts = 0, claimed_by = NULL, lease_expires_at = NULL, available_at = now()
         WHERE id = ANY($1::uuid[]) AND schema_version = 1`,
        [scenario.v1PreservedIds],
      )

      const observed: AnalyzeV2CommissionContext[] = []
      const modelAdapter: V2CommissionModelAdapter = {
        async analyze(context) {
          observed.push(context)
          return { kind: 'Completed', result: buildV2AnalysisResult() }
        },
      }

      const worker = new V2CommissionWorker({
        deployment: scenario.deployment,
        expectedFixtureGeneration: scenario.fixtureGeneration,
        modelAdapter,
        pool,
        retryBaseDelayMs: 0,
        workerId: 'v2-producer-admission-test',
      })

      const first = await worker.processNextCommand()
      expect(first).toEqual({
        alreadyProcessed: false,
        claimed: true,
        commandId: scenario.command.commandId,
        status: 'Completed',
      })
      expect(observed).toHaveLength(1)

      const admitted = observed[0]!
      expect(admitted.invocation.schemaVersion).toBe(2)
      expect(admitted.invocation.commandId).toBe(scenario.command.commandId)
      expect(admitted.invocation.mode).toBe('CommissionAgent')
      expect(admitted.invocation.boundBriefId).toBe(scenario.boundBriefId)
      expect(admitted.invocation.boundBrief).toEqual({
        id: scenario.boundBriefId,
        kind: 'Brief',
        revision: scenario.command.input.briefVersion,
      })
      expect(admitted.invocation.input).toEqual(scenario.command.input)
      expect(admitted.invocation.queueMetadata.deployment).toBe(scenario.deployment)
      expect(admitted.invocation.queueMetadata.fixtureGeneration).toBe(scenario.fixtureGeneration)
      expect(admitted.invocation.queueMetadata.persistedMode).toBe('CommissionAgent')

      expect(admitted.requestContext.get('schemaVersion')).toBe(2)
      expect(admitted.requestContext.get('commandId')).toBe(scenario.command.commandId)
      expect(admitted.requestContext.get('mode')).toBe('CommissionAgent')
      expect(admitted.requestContext.get('boundBriefId')).toBe(scenario.boundBriefId)
      expect(admitted.requestContext.get('input')).toEqual(scenario.command.input)

      // Direction 2: v2 worker finds no second claimable command even though v1 AnalyzeCommission
      // and v1 ResumeCommissionAnalysis rows are Pending, and rolled-back v2 command is absent.
      const second = await worker.processNextCommand()
      expect(second).toEqual({ claimed: false })

      const rolledBackRows = await pool.query<{ id: string }>(
        `SELECT id FROM public.agent_commands WHERE id = $1`,
        [scenario.rolledBackCommandId],
      )
      expect(rolledBackRows.rows).toHaveLength(0)

      const v1Rows = await pool.query<{
        id: string
        attempts: number
        deployment: string | null
        fixture_generation: string | null
        persisted_mode: string | null
        schema_version: number
        status: string
      }>(
        `SELECT id, schema_version, persisted_mode, deployment, fixture_generation::text, status, attempts
         FROM public.agent_commands
         WHERE id = ANY($1::uuid[])
         ORDER BY id`,
        [scenario.v1PreservedIds],
      )
      expect(v1Rows.rows).toHaveLength(scenario.v1PreservedIds.length)
      for (const row of v1Rows.rows) {
        expect(row.schema_version).toBe(1)
        expect(row.persisted_mode).toBeNull()
        expect(row.deployment).toBeNull()
        expect(row.fixture_generation).toBeNull()
        expect(row.status).toBe('Pending')
        expect(row.attempts).toBe(0)
      }

      const events = await pool.query<{
        command_id: string
        deployment: string
        event_type: string
        fixture_generation: string
        run_id: string
        schema_version: number
        payload: {
          commandId: string
          input: unknown
          schemaVersion: number
        }
      }>(
        `SELECT event_type, schema_version, command_id, run_id, deployment, fixture_generation::text, payload
         FROM public.agent_events
         WHERE command_id = $1
         ORDER BY occurred_at,
                  CASE event_type WHEN 'CommissionAnalysisStarted' THEN 0 ELSE 1 END,
                  id`,
        [scenario.command.commandId],
      )
      expect(events.rows.map(event => event.event_type)).toEqual([
        'CommissionAnalysisStarted',
        'CommissionAnalysisCompleted',
      ])
      for (const event of events.rows) {
        expect(event.schema_version).toBe(2)
        expect(event.command_id).toBe(scenario.command.commandId)
        expect(event.run_id).toBe(scenario.command.input.runId)
        expect(event.deployment).toBe(scenario.deployment)
        expect(event.fixture_generation).toBe(String(scenario.fixtureGeneration))
        expect(event.payload.schemaVersion).toBe(2)
        expect(event.payload.commandId).toBe(scenario.command.commandId)
        expect(event.payload.input).toEqual(scenario.command.input)
        const rawPayload = JSON.stringify(event.payload)
        expect(rawPayload).not.toContain('fixtureGeneration')
        expect(rawPayload).not.toContain('persistedMode')
        expect(rawPayload).not.toContain(scenario.deployment)
      }

      process.stdout.write(
        `${JSON.stringify({
          boundBriefId: admitted.invocation.boundBriefId,
          commandId: admitted.invocation.commandId,
          deployment: scenario.deployment,
          events: events.rows.map(e => e.event_type),
          fixtureGeneration: scenario.fixtureGeneration,
          mode: admitted.invocation.mode,
          runId: admitted.invocation.input.runId,
          secondClaim: second.claimed,
          v1ClaimedOnlyV1Count: claimedV1Ids.length,
          v1IgnoredV2: v1AfterDrain === null,
          v1UntouchedByV2Count: v1Rows.rows.length,
        })}\n`,
      )
      process.stdout.write('v2-producer-admission:verified\n')
    } finally {
      await pool.end()
    }
  },
)
