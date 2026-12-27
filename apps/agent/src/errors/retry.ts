export interface RetryBackoffOptions {
  baseDelayMs?: number
  maxDelayMs?: number
}

export const DEFAULT_RETRY_BASE_DELAY_MS = 2000
export const DEFAULT_RETRY_MAX_DELAY_MS = 60_000
const MAX_ERROR_SUMMARY_LENGTH = 200

/**
 * Computes exponential retry backoff in milliseconds: baseDelayMs * 2^(attempt - 1), capped at
 * maxDelayMs.
 */
export function computeRetryDelayMs(attempt: number, options: RetryBackoffOptions = {}): number {
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS)
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS)
  const exponent = Math.max(0, Math.trunc(attempt) - 1)
  return Math.min(maxDelayMs, baseDelayMs * 2 ** exponent)
}

/**
 * Returns a single-line safe error summary stripped of stack traces and truncated to 200 chars.
 */
export function sanitizeErrorSummary(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() ?? ''
  if (firstLine.length === 0) {
    return 'Unknown worker error'
  }
  return firstLine.slice(0, MAX_ERROR_SUMMARY_LENGTH)
}
