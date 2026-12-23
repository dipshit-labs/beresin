import { randomUUID } from 'node:crypto'

export interface WorkerConfig {
  agentDatabaseUrl: string
  anthropicApiKey?: string
  anthropicModel: string
  workerId: string
  pollIntervalMs: number
  leaseDurationMs: number
}

const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-4-5'
const DEFAULT_POLL_INTERVAL_MS = 1000
const DEFAULT_LEASE_DURATION_MS = 60_000

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw === '') {
    return fallback
  }
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer, got ${raw}`)
  }
  return value
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const agentDatabaseUrl = env.AGENT_DATABASE_URL
  if (!agentDatabaseUrl) {
    throw new Error('AGENT_DATABASE_URL is required to run the Commission Agent worker')
  }

  return {
    agentDatabaseUrl,
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
    anthropicModel: env.ANTHROPIC_MODEL || DEFAULT_ANTHROPIC_MODEL,
    workerId: env.WORKER_ID || `agent-${randomUUID().slice(0, 8)}`,
    leaseDurationMs: parsePositiveInt(
      env.LEASE_DURATION_MS,
      DEFAULT_LEASE_DURATION_MS,
      'LEASE_DURATION_MS',
    ),
    pollIntervalMs: parsePositiveInt(
      env.POLL_INTERVAL_MS,
      DEFAULT_POLL_INTERVAL_MS,
      'POLL_INTERVAL_MS',
    ),
  }
}
