import { createEnv } from '@t3-oss/env-core'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-4-5'
const DEFAULT_POLL_INTERVAL_MS = 1000
const DEFAULT_LEASE_DURATION_MS = 60_000

export const env = createEnv({
  emptyStringAsUndefined: true,
  isServer: true,
  runtimeEnv: process.env,
  server: {
    AGENT_DATABASE_URL: z.string().min(1),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    ANTHROPIC_MODEL: z.string().min(1).default(DEFAULT_ANTHROPIC_MODEL),
    LEASE_DURATION_MS: z.coerce.number().int().positive().default(DEFAULT_LEASE_DURATION_MS),
    POLL_INTERVAL_MS: z.coerce.number().int().positive().default(DEFAULT_POLL_INTERVAL_MS),
    WORKER_ID: z
      .string()
      .min(1)
      .default(() => `agent-${randomUUID().slice(0, 8)}`),
  },
})
