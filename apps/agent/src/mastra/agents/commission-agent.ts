import type { CommissionTools } from '../tools/commission-tools.ts'

import { Agent } from '@mastra/core/agent'

import { commissionRequestContextSchema } from '../request-context.ts'

export interface CreateCommissionAgentOptions {
  apiKey?: string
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
 * Creates the singleton Commission Agent wired with Mastra's built-in model router and
 * schema-validated RequestContext for per-command scoping.
 */
export function createCommissionAgent(options: CreateCommissionAgentOptions) {
  const modelId = (
    options.model.includes('/') ? options.model : `anthropic/${options.model}`
  ) as `${string}/${string}`

  return new Agent({
    id: 'commission-agent',
    name: 'Beresin Commission Agent',
    instructions: COMMISSION_AGENT_INSTRUCTIONS,
    model: options.apiKey ? { id: modelId, apiKey: options.apiKey } : modelId,
    requestContextSchema: commissionRequestContextSchema,
    tools: options.tools,
  })
}
