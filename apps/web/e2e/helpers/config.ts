export const DEMO_DESIGNER_SLUG = 'demo-studio'

export const DEMO_SERVICES = {
  avatar: {
    slug: 'ilustrasi-avatar',
    title: 'Ilustrasi Avatar Karakter',
  },
  mascot: {
    slug: 'ilustrasi-maskot',
    title: 'Ilustrasi Maskot Brand',
  },
  poster: {
    slug: 'poster-acara',
    title: 'Desain Poster & Key Visual Acara',
  },
} as const

export const DEMO_SEED_FIXTURES = {
  ambiguousRequestClient: 'Bagas Wijaya',
  clearRequestClient: 'Dina Maharani',
  inProgressProjectClient: 'Raka Pratama',
  toDoProjectClient: 'Nadia Kusuma',
} as const

export interface E2EConfig {
  readonly agentTimeoutMs: number
  readonly apiUrl: string
  readonly baseUrl: string
  readonly demoOperatorToken: string | null
  readonly forceBypassClarification: boolean
  readonly resetBeforeSuite: boolean
}

const DEFAULT_BASE_URL = 'http://localhost:3000'
const DEFAULT_API_URL = 'http://127.0.0.1:8080'
const DEFAULT_AGENT_TIMEOUT_MS = 120_000

function parseBooleanFlag(value: string | undefined): boolean | null {
  if (value === undefined) {
    return null
  }
  const normalized = value.trim().toLowerCase()
  if (normalized === '1' || normalized === 'true' || normalized === 'yes') {
    return true
  }
  if (normalized === '0' || normalized === 'false' || normalized === 'no') {
    return false
  }
  return null
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback
  }
  const parsed = Number.parseInt(value.trim(), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function stripTrailingSlashes(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

export function loadE2EConfig(): E2EConfig {
  const skipReset = parseBooleanFlag(process.env.E2E_SKIP_DEMO_RESET)
  const resetBeforeFlag = parseBooleanFlag(process.env.E2E_RESET_BEFORE_SUITE)
  const resetBeforeSuite = skipReset === true ? false : (resetBeforeFlag ?? true)

  const rawOperatorToken =
    process.env.E2E_DEMO_OPERATOR_TOKEN?.trim() || process.env.DEMO_OPERATOR_TOKEN?.trim() || null

  return {
    agentTimeoutMs: parsePositiveInt(process.env.E2E_AGENT_TIMEOUT_MS, DEFAULT_AGENT_TIMEOUT_MS),
    apiUrl: stripTrailingSlashes(process.env.E2E_API_URL ?? DEFAULT_API_URL),
    baseUrl: stripTrailingSlashes(process.env.E2E_BASE_URL ?? DEFAULT_BASE_URL),
    demoOperatorToken: rawOperatorToken,
    forceBypassClarification: parseBooleanFlag(process.env.E2E_FORCE_BYPASS_CLARIFICATION) === true,
    resetBeforeSuite,
  }
}

/**
 * Format a `YYYY-MM-DD` date offset from today in `Asia/Jakarta` (matching the seeded demo
 * Workspace time zone) so preferred deadlines and overlap windows never go stale.
 */
export function formatJakartaDateOffset(daysFromToday: number): string {
  const now = new Date()
  const jakartaFormatter = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
  })
  const [yearPart, monthPart, dayPart] = jakartaFormatter.format(now).split('-')
  const year = Number.parseInt(yearPart ?? '2026', 10)
  const month = Number.parseInt(monthPart ?? '1', 10)
  const day = Number.parseInt(dayPart ?? '1', 10)

  const utcDate = new Date(Date.UTC(year, month - 1, day + daysFromToday))
  const yyyy = String(utcDate.getUTCFullYear())
  const mm = String(utcDate.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(utcDate.getUTCDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}
