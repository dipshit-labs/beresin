import type { E2EConfig } from './config'

const HEALTH_CHECK_TIMEOUT_MS = 5000
const DEMO_RESET_TIMEOUT_MS = 45_000
const MAX_RESET_CONFLICT_ATTEMPTS = 4
const RESET_CONFLICT_RETRY_DELAY_MS = 2000

async function probeEndpoint(
  label: string,
  url: string,
  expectedStatuses: readonly number[],
): Promise<{ readonly error?: string; readonly ok: boolean }> {
  try {
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS),
    })
    if (!expectedStatuses.includes(response.status)) {
      return {
        error: `${label} (${url}) responded with HTTP ${response.status} (expected ${expectedStatuses.join('/')})`,
        ok: false,
      }
    }
    return { ok: true }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return {
      error: `${label} (${url}) is unreachable: ${detail}`,
      ok: false,
    }
  }
}

/**
 * Verify that the real Web app, Go API, and seeded demo Workspace are reachable before running
 * browser tests so missing local services fail immediately with clear diagnostics.
 */
export async function assertFullStackReady(config: E2EConfig): Promise<void> {
  const checks = await Promise.all([
    probeEndpoint('Web app', `${config.baseUrl}/demo`, [200]),
    probeEndpoint('Go API healthz', `${config.apiUrl}/healthz`, [200]),
    probeEndpoint('Seeded demo launcher API', `${config.apiUrl}/api/v1/demo/launcher`, [200]),
  ])

  const failures = checks.filter(check => !check.ok).map(check => `- ${check.error ?? 'Unknown'}`)
  if (failures.length > 0) {
    throw new Error(
      [
        'Full-stack E2E preflight failed. Start the real local stack (Web, Go API, Agent worker, PostgreSQL, Mailpit, R2 dev bucket) and seed the demo Workspace before running Playwright:',
        ...failures,
        'Hint: configure E2E_BASE_URL / E2E_API_URL if your stack uses custom ports.',
      ].join('\n'),
    )
  }
}

export type DemoResetOutcome = 'reset_complete' | 'reset_pending_cleanup' | 'skipped'

function delay(ms: number): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, ms)
  })
}

async function isAcceptedResetBody(response: Response): Promise<boolean> {
  try {
    const body: unknown = await response.json()
    if (typeof body !== 'object' || body === null) {
      return false
    }
    const record = body as Record<string, unknown>
    return record.resetCommitted === true && record.storageCleanupPending === true
  } catch {
    return false
  }
}

/**
 * Optionally reset the shared demo Workspace via `POST /api/v1/demo/reset` before the smoke suite.
 * Never logs the bearer operator token. Accepts both `204` and `202` (`resetCommitted: true`).
 */
export async function resetDemoWorkspaceIfConfigured(config: E2EConfig): Promise<DemoResetOutcome> {
  if (!config.resetBeforeSuite) {
    return 'skipped'
  }
  if (!config.demoOperatorToken) {
    return 'skipped'
  }

  const resetUrl = `${config.apiUrl}/api/v1/demo/reset`
  for (let attempt = 1; attempt <= MAX_RESET_CONFLICT_ATTEMPTS; attempt += 1) {
    const response = await fetch(resetUrl, {
      method: 'POST',
      signal: AbortSignal.timeout(DEMO_RESET_TIMEOUT_MS),
      headers: {
        authorization: `Bearer ${config.demoOperatorToken}`,
      },
    })

    if (response.status === 204) {
      return 'reset_complete'
    }
    if (response.status === 202 && (await isAcceptedResetBody(response))) {
      return 'reset_pending_cleanup'
    }
    if (response.status === 409 && attempt < MAX_RESET_CONFLICT_ATTEMPTS) {
      await delay(RESET_CONFLICT_RETRY_DELAY_MS)
      continue
    }

    throw new Error(
      `Demo workspace reset failed at POST ${resetUrl} with HTTP ${response.status}. Check E2E_DEMO_OPERATOR_TOKEN / DEMO_OPERATOR_TOKEN and backend storage health, or set E2E_SKIP_DEMO_RESET=true if the demo workspace was freshly seeded.`,
    )
  }

  throw new Error(`Demo workspace reset at POST ${resetUrl} remained in progress (HTTP 409).`)
}
