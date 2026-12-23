import type { Kysely } from 'kysely'
import type pg from 'pg'

import type { AgentDatabase } from '../db/schema.ts'

import { Mastra } from '@mastra/core'
import { PostgresStore } from '@mastra/pg'

import { createAgentDb } from '../db/client.ts'
import { ScopedCommissionRepository } from '../db/scoped-repository.ts'
import { createCommissionAgent } from './agents/commission-agent.ts'
import { createCommissionTools } from './tools/commission-tools.ts'

export interface MastraRuntimeOptions {
  apiKey?: string
  db?: Kysely<AgentDatabase>
  model: string
  pool: pg.Pool
}

/**
 * Wires the singleton Mastra runtime backed by the verified beresin_agent pg.Pool (agent_workflow
 * schema). Disables internal Mastra workers, schedulers, notifications, and recovery loops so
 * CommissionWorker owns command polling and leases exclusively.
 */
export function createMastraRuntime(options: MastraRuntimeOptions) {
  const agentDb = options.db ?? createAgentDb(options.pool)
  const tools = createCommissionTools({
    createRepository: scope => new ScopedCommissionRepository(agentDb, scope),
  })
  const storage = new PostgresStore({
    id: 'beresin-agent-workflow-store',
    pool: options.pool,
    schemaName: 'agent_workflow',
  })
  const commissionAgent = createCommissionAgent({
    apiKey: options.apiKey,
    model: options.model,
    tools,
  })

  const mastra = new Mastra({
    agents: { commissionAgent },
    notifications: { dispatch: { enabled: false } },
    recovery: { durableAgents: 'off', workflows: 'off' },
    scheduler: { enabled: false },
    storage,
    workers: false,
  })

  return { mastra, storage, tools }
}
