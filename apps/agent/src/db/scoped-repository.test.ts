import type { IsolatedAgentTestEnv } from '../../test/pg-harness.ts'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  FIXTURE_REFERENCE_TIME,
  seedSyntheticWorkspaces,
  WORKSPACE_A,
  WORKSPACE_B,
} from '../../test/fixtures.ts'
import { createIsolatedAgentTestEnv, resolveTestAdminDatabaseUrl } from '../../test/pg-harness.ts'
import { assertAgentRole, createAgentDb } from '../db/client.ts'
import { ScopedCommissionRepository } from '../db/scoped-repository.ts'

const hasPostgres = Boolean(resolveTestAdminDatabaseUrl())

describe.skipIf(!hasPostgres)('beresin_agent database isolation and scoped repository', () => {
  let env: IsolatedAgentTestEnv

  beforeAll(async () => {
    env = await createIsolatedAgentTestEnv()
    await seedSyntheticWorkspaces(env.adminPool)
  })

  afterAll(async () => {
    await env.cleanup()
  })

  it('applies a server-side statement timeout to the restricted pool', async () => {
    const result = await env.agentPool.query<{ statement_timeout: string }>(
      'SHOW statement_timeout',
    )

    expect(result.rows).toEqual([{ statement_timeout: '10s' }])
  })

  it('assertAgentRole accepts beresin_agent and rejects the privileged owner role', async () => {
    await expect(assertAgentRole(env.agentPool)).resolves.toBeUndefined()
    await expect(assertAgentRole(env.adminPool)).rejects.toThrow(/beresin_agent/)
  })

  it('prevents reading another Workspace Commission, Brief, Policy, Pricing, or Workload', async () => {
    const db = createAgentDb(env.agentPool)
    const crossScopeRepo = new ScopedCommissionRepository(db, {
      briefVersion: 1,
      commissionId: WORKSPACE_B.commissionId,
      runId: WORKSPACE_A.clearRunId,
      workspaceId: WORKSPACE_A.workspaceId,
    })

    expect(await crossScopeRepo.readBrief()).toBeNull()
    expect(await crossScopeRepo.readClarificationReply()).toBeNull()
    expect(await crossScopeRepo.readServicePolicy()).toBeNull()
    expect(await crossScopeRepo.readStructuredPricing()).toBeNull()
    expect(await crossScopeRepo.readWorkingHours()).toBeNull()
    expect(await crossScopeRepo.readWorkload(FIXTURE_REFERENCE_TIME)).toEqual([])
  })

  it('reads approved business data without client_email PII and resolves both policy modes', async () => {
    const db = createAgentDb(env.agentPool)
    const avatarRepo = new ScopedCommissionRepository(db, {
      briefVersion: 1,
      commissionId: WORKSPACE_A.clearCommissionId,
      runId: WORKSPACE_A.clearRunId,
      workspaceId: WORKSPACE_A.workspaceId,
    })

    const brief = await avatarRepo.readBrief()
    expect(brief).not.toBeNull()
    expect(brief?.clientName).toBe('Dina Maharani')
    expect('clientEmail' in (brief ?? {})).toBe(false)
    expect('client_email' in (brief ?? {})).toBe(false)

    const defaultPolicy = await avatarRepo.readServicePolicy()
    expect(defaultPolicy?.policySource).toBe('workspaceDefault')
    expect(defaultPolicy?.includedRevisions).toBe(2)
    expect(defaultPolicy?.extraRevisionPrice).toBe(75000)

    const mascotRepo = new ScopedCommissionRepository(db, {
      briefVersion: 1,
      commissionId: WORKSPACE_A.ambiguousCommissionId,
      runId: WORKSPACE_A.ambiguousRunId,
      workspaceId: WORKSPACE_A.workspaceId,
    })
    const specificPolicy = await mascotRepo.readServicePolicy()
    expect(specificPolicy?.policySource).toBe('serviceSpecific')
    expect(specificPolicy?.extraRevisionPrice).toBe(150000)

    const workload = await mascotRepo.readWorkload(FIXTURE_REFERENCE_TIME)
    expect(workload).toHaveLength(3)
    expect(workload).toEqual(
      expect.arrayContaining([
        {
          commissionId: WORKSPACE_A.project1CommissionId,
          endDate: '2027-01-21',
          kind: 'Project',
          startDate: '2027-01-12',
        },
        {
          commissionId: WORKSPACE_A.project2CommissionId,
          endDate: '2027-01-26',
          kind: 'Project',
          startDate: '2027-01-12',
        },
        {
          commissionId: WORKSPACE_A.activeHoldCommissionId,
          endDate: '2027-01-27',
          kind: 'Hold',
          startDate: '2027-01-14',
        },
      ]),
    )
  })

  it('denies beresin_agent reads on sensitive tables and all writes to business tables with SQLSTATE 42501', async () => {
    const deniedReads = [
      'SELECT count(*) FROM designers',
      'SELECT count(*) FROM briefs',
      'SELECT count(*) FROM drafts',
      'SELECT count(*) FROM guest_sessions',
      'SELECT count(*) FROM proposal_versions',
    ]
    for (const sql of deniedReads) {
      await expect(env.agentPool.query(sql)).rejects.toMatchObject({ code: '42501' })
    }

    const deniedWrites = [
      {
        params: [WORKSPACE_A.workspaceId],
        sql: 'UPDATE workspaces SET intake_open = FALSE WHERE id = $1',
      },
      {
        params: [WORKSPACE_A.clearCommissionId, 'Closed'],
        sql: 'UPDATE commissions SET status = $2 WHERE id = $1',
      },
      { params: [WORKSPACE_A.avatarServiceId], sql: 'DELETE FROM services WHERE id = $1' },
      {
        params: [WORKSPACE_A.clearCommissionId, '{}'],
        sql: 'INSERT INTO drafts (commission_id, terms) VALUES ($1, $2::jsonb)',
      },
      {
        params: [WORKSPACE_A.clearRunId, 'Completed'],
        sql: 'UPDATE agent_runs SET status = $2 WHERE id = $1',
      },
    ]
    for (const { sql, params } of deniedWrites) {
      await expect(env.agentPool.query(sql, params)).rejects.toMatchObject({ code: '42501' })
    }
  })

  it('enforces column-scoped queue grants on agent_commands and agent_events', async () => {
    await expect(
      env.agentPool.query('UPDATE public.agent_commands SET payload = $1::jsonb WHERE id = $2', [
        '{}',
        WORKSPACE_A.clearCommandId,
      ]),
    ).rejects.toMatchObject({ code: '42501' })
    await expect(
      env.agentPool.query(
        `INSERT INTO public.agent_commands (id, command_type, run_id, commission_id, workspace_id, payload)
         VALUES ($1, 'AnalyzeCommission', $2, $3, $4, '{}'::jsonb)`,
        [
          '49999999-0000-4000-8000-000000000001',
          WORKSPACE_A.clearRunId,
          WORKSPACE_A.clearCommissionId,
          WORKSPACE_A.workspaceId,
        ],
      ),
    ).rejects.toMatchObject({ code: '42501' })
    await expect(
      env.agentPool.query('DELETE FROM public.agent_commands WHERE id = $1', [
        WORKSPACE_A.clearCommandId,
      ]),
    ).rejects.toMatchObject({ code: '42501' })
    await expect(
      env.agentPool.query(
        `INSERT INTO public.agent_events (id, event_type, schema_version, command_id, run_id, commission_id, workspace_id, payload, occurred_at, status)
         VALUES ($1, 'CommissionAnalysisStarted', 1, $2, $3, $4, $5, '{}'::jsonb, now(), 'Completed')`,
        [
          '59999999-0000-4000-8000-000000000001',
          WORKSPACE_A.clearCommandId,
          WORKSPACE_A.clearRunId,
          WORKSPACE_A.clearCommissionId,
          WORKSPACE_A.workspaceId,
        ],
      ),
    ).rejects.toMatchObject({ code: '42501' })
    await expect(
      env.agentPool.query('UPDATE public.agent_events SET status = $1', ['Completed']),
    ).rejects.toMatchObject({ code: '42501' })
    await expect(env.agentPool.query('DELETE FROM public.agent_events')).rejects.toMatchObject({
      code: '42501',
    })
  })
})
