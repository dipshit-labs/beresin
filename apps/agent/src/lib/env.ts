import { createEnv } from '@t3-oss/env-core'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-6'
const DEFAULT_POLL_INTERVAL_MS = 1000
const DEFAULT_LEASE_DURATION_MS = 60_000

export const env = createEnv({
  emptyStringAsUndefined: true,
  isServer: true,
  runtimeEnv: process.env,
  server: {
    AGENT_DATABASE_URL: z.string().min(1),
    ANTHROPIC_API_KEY: z.string().trim().min(1).optional(),
    ANTHROPIC_MODEL: z.string().min(1).default(DEFAULT_ANTHROPIC_MODEL),
    LEASE_DURATION_MS: z.coerce.number().int().positive().default(DEFAULT_LEASE_DURATION_MS),
    POLL_INTERVAL_MS: z.coerce.number().int().positive().default(DEFAULT_POLL_INTERVAL_MS),
    REQUIRE_LIVE_MODEL: z.enum(['true', 'false']).default('false'),
    WORKER_ID: z
      .string()
      .min(1)
      .default(() => `agent-${randomUUID().slice(0, 8)}`),
  },
})

if (env.REQUIRE_LIVE_MODEL === 'true' && !env.ANTHROPIC_API_KEY) {
  throw new Error('ANTHROPIC_API_KEY is required when REQUIRE_LIVE_MODEL=true')
}
