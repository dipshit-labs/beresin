import type { ApiTransport, BriefGapTopic, MilestoneStatus } from '@/lib/api'

import { isApiError } from '@/lib/api'

/**
 * Deduplicate single-use magic-link verification requests per `(ApiTransport, commissionId, token)`
 * so React StrictMode's double-effect never consumes a single-use 15-minute token twice.
 *
 * Transient failures (network errors, `429`, `5xx`) are evicted from the cache on rejection so the
 * user can safely retry verification if the single-use token was never consumed.
 *
 * Scoped by `WeakMap<ApiTransport, ...>` so isolated test transport instances never interfere with
 * each other.
 */
const verificationPromiseCache = new WeakMap<ApiTransport, Map<string, Promise<void>>>()

export function isTransientVerificationError(error: unknown): boolean {
  if (!isApiError(error)) {
    return true
  }
  return error.isNetworkError || error.status === 429 || error.status >= 500
}

export function verifyGuestTokenOnce(
  api: ApiTransport,
  commissionId: string,
  token: string,
): Promise<void> {
  let byKey = verificationPromiseCache.get(api)
  if (!byKey) {
    byKey = new Map<string, Promise<void>>()
    verificationPromiseCache.set(api, byKey)
  }

  const key = `${commissionId}::${token}`
  const existing = byKey.get(key)
  if (existing) {
    return existing
  }

  const promise = api.verifyGuestClient(commissionId, { token }).catch((error: unknown) => {
    if (isTransientVerificationError(error) && byKey.get(key) === promise) {
      byKey.delete(key)
    }
    throw error
  })
  byKey.set(key, promise)
  return promise
}

export interface CountdownState {
  readonly expired: boolean
  readonly formatted: string
  readonly remainingMs: number
}

export function computeValidityCountdown(expiresAt: string, nowMs: number): CountdownState {
  const targetMs = Date.parse(expiresAt)
  if (Number.isNaN(targetMs)) {
    return { expired: true, formatted: 'Kedaluwarsa', remainingMs: 0 }
  }

  const remainingMs = Math.max(0, targetMs - nowMs)
  if (remainingMs <= 0) {
    return { expired: true, formatted: 'Kedaluwarsa', remainingMs: 0 }
  }

  const totalSeconds = Math.floor(remainingMs / 1000)
  const days = Math.floor(totalSeconds / 86_400)
  const hours = Math.floor((totalSeconds % 86_400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60

  const pad = (n: number) => String(n).padStart(2, '0')
  if (days > 0) {
    return {
      expired: false,
      formatted: `${days} hari ${hours} jam ${pad(minutes)} menit`,
      remainingMs,
    }
  }
  if (hours > 0) {
    return {
      expired: false,
      formatted: `${hours} jam ${pad(minutes)} menit ${pad(seconds)} detik`,
      remainingMs,
    }
  }
  if (minutes > 0) {
    return {
      expired: false,
      formatted: `${minutes} menit ${pad(seconds)} detik`,
      remainingMs,
    }
  }
  return {
    expired: false,
    formatted: `${seconds} detik`,
    remainingMs,
  }
}

export const BRIEF_GAP_TOPIC_LABELS: Readonly<Record<BriefGapTopic, string>> = {
  Budget: 'Anggaran',
  Deadline: 'Tenggat waktu',
  Deliverables: 'Hasil akhir',
  Other: 'Detail lainnya',
  Scope: 'Ruang lingkup',
  UsageRights: 'Hak penggunaan',
}

export const MILESTONE_STATUS_LABELS: Readonly<Record<MilestoneStatus, string>> = {
  Done: 'Selesai',
  'In Progress': 'Sedang dikerjakan',
  Pending: 'Belum dimulai',
}
