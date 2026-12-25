import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ENV_KEYS = [
  'AGENT_DATABASE_URL',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_MODEL',
  'LEASE_DURATION_MS',
  'POLL_INTERVAL_MS',
  'REQUIRE_LIVE_MODEL',
  'WORKER_ID',
] as const

describe('env', () => {
  beforeEach(() => {
    vi.resetModules()
    for (const key of ENV_KEYS) {
      vi.stubEnv(key, '')
    }
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('throws when AGENT_DATABASE_URL is missing or empty', async () => {
    await expect(import('./env.ts')).rejects.toThrow()
  })

  it('applies defaults when optional vars are empty strings', async () => {
    vi.stubEnv('AGENT_DATABASE_URL', 'postgres://beresin_agent:secret@localhost:5432/beresin')

    const { env } = await import('./env.ts')

    expect(env.AGENT_DATABASE_URL).toBe('postgres://beresin_agent:secret@localhost:5432/beresin')
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.ANTHROPIC_MODEL).toBe('claude-sonnet-5-6')
    expect(env.LEASE_DURATION_MS).toBe(60_000)
    expect(env.POLL_INTERVAL_MS).toBe(1000)
    expect(env.WORKER_ID).toMatch(/^agent-[\da-f]{8}$/)
  })

  it('parses valid overrides including numeric coercion', async () => {
    vi.stubEnv('AGENT_DATABASE_URL', 'postgres://beresin_agent:secret@localhost:5432/beresin')
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test')
    vi.stubEnv('REQUIRE_LIVE_MODEL', 'true')
    vi.stubEnv('ANTHROPIC_MODEL', 'claude-opus-4-5')
    vi.stubEnv('LEASE_DURATION_MS', '120000')
    vi.stubEnv('POLL_INTERVAL_MS', '2500')
    vi.stubEnv('WORKER_ID', 'worker-custom-1')

    const { env } = await import('./env.ts')

    expect(env.AGENT_DATABASE_URL).toBe('postgres://beresin_agent:secret@localhost:5432/beresin')
    expect(env.ANTHROPIC_API_KEY).toBe('sk-ant-test')
    expect(env.ANTHROPIC_MODEL).toBe('claude-opus-4-5')
    expect(env.LEASE_DURATION_MS).toBe(120_000)
    expect(env.POLL_INTERVAL_MS).toBe(2500)
    expect(env.WORKER_ID).toBe('worker-custom-1')
  })

  it('requires an API key when live model mode is required', async () => {
    vi.stubEnv('AGENT_DATABASE_URL', 'postgres://localhost/beresin')
    vi.stubEnv('REQUIRE_LIVE_MODEL', 'true')

    await expect(import('./env.ts')).rejects.toThrow('ANTHROPIC_API_KEY is required')
  })

  it.each(['0', '-5', '1.5', 'abc', '   '])(
    'throws for invalid POLL_INTERVAL_MS value: %j',
    async badValue => {
      vi.stubEnv('AGENT_DATABASE_URL', 'postgres://beresin_agent:secret@localhost:5432/beresin')
      vi.stubEnv('POLL_INTERVAL_MS', badValue)

      await expect(import('./env.ts')).rejects.toThrow()
    },
  )

  it.each(['0', '-5', '1.5', 'abc', '   '])(
    'throws for invalid LEASE_DURATION_MS value: %j',
    async badValue => {
      vi.stubEnv('AGENT_DATABASE_URL', 'postgres://beresin_agent:secret@localhost:5432/beresin')
      vi.stubEnv('LEASE_DURATION_MS', badValue)

      await expect(import('./env.ts')).rejects.toThrow()
    },
  )
})
