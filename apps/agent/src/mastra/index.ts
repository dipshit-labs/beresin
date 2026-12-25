import type { Kysely } from 'kysely'
import type pg from 'pg'

import type { AgentDatabase } from '../db/schema.ts'

import { Mastra } from '@mastra/core'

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

// CommissionWorker owns polling, leases and PostgreSQL checkpoints.
export function createMastraRuntime(options: MastraRuntimeOptions) {
  const agentDb = options.db ?? createAgentDb(options.pool)
  const tools = createCommissionTools({
    createRepository: scope => new ScopedCommissionRepository(agentDb, scope),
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
    workers: false,
  })

  return { mastra, tools }
}
