import type { CommissionTools } from '../tools/commission-tools.ts'

import { createAnthropic } from '@ai-sdk/anthropic'
import { Agent } from '@mastra/core/agent'
import { Mastra } from '@mastra/core/mastra'
import { PostgresStore } from '@mastra/pg'

export interface MastraCommissionRuntimeOptions {
  connectionString: string
  apiKey: string
  model: string
  tools: CommissionTools
}

export const COMMISSION_AGENT_INSTRUCTIONS = [
  'Anda adalah Commission Agent Beresin yang membantu Desainer menganalisis Request komisi.',
  'Gunakan tool baca-saja yang tersedia untuk memeriksa Brief, kebijakan layanan, harga terstruktur, jam kerja, dan kapasitas.',
  'Gunakan tool CalculateQuote dan CheckCapacity untuk semua angka harga dan tanggal.',
  'Jangan pernah menyimpulkan biaya tambahan dari teks bebas Service Policy.',
  'Gunakan bahasa Indonesia sebagai bahasa keluaran default.',
].join(' ')

/**
 * Wires the live Mastra runtime backed by PostgreSQL workflow state (agent_workflow schema) and the
 * Anthropic provider for Claude execution.
 */
export function createMastraCommissionRuntime(options: MastraCommissionRuntimeOptions) {
  const storage = new PostgresStore({
    id: 'beresin-agent-workflow-store',
    connectionString: options.connectionString,
    disableInit: true,
    schemaName: 'agent_workflow',
  })

  const anthropic = createAnthropic({ apiKey: options.apiKey })
  const agent = new Agent({
    id: 'commission-agent',
    name: 'Beresin Commission Agent',
    instructions: COMMISSION_AGENT_INSTRUCTIONS,
    model: anthropic(options.model),
    tools: options.tools,
  })

  const mastra = new Mastra({
    storage,
    agents: {
      commissionAgent: agent,
    },
  })

  return { agent, mastra, storage }
}
