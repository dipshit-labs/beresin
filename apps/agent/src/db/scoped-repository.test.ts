import type { IsolatedAgentTestEnv } from '../test/pg-harness.ts'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { assertAgentRole, createAgentDb } from '../db/client.ts'
import { ScopedCommissionRepository } from '../db/scoped-repository.ts'
import {
  FIXTURE_REFERENCE_TIME,
  seedSyntheticWorkspaces,
  WORKSPACE_A,
  WORKSPACE_B,
} from '../test/fixtures.ts'
import { createIsolatedAgentTestEnv, resolveTestAdminDatabaseUrl } from '../test/pg-harness.ts'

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
    expect(workload.map(w => w.commissionId).sort()).toEqual(
      [
        WORKSPACE_A.project1CommissionId,
        WORKSPACE_A.project2CommissionId,
        WORKSPACE_A.activeHoldCommissionId,
      ].sort(),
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
      env.agentPool.query('UPDATE public.agent_events SET status = $1', ['Completed']),
    ).rejects.toMatchObject({ code: '42501' })
    await expect(env.agentPool.query('DELETE FROM public.agent_events')).rejects.toMatchObject({
      code: '42501',
    })
  })
})
