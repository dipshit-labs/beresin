import { isApiError, mapProblemFieldErrors } from './problem'

export type HttpV2ProblemCategory =
  | 'conflict'
  | 'credentials'
  | 'forbidden'
  | 'network'
  | 'not_found'
  | 'rate_limited'
  | 'registration_disabled'
  | 'session_expired'
  | 'unavailable'
  | 'unexpected'
  | 'validation'

export type HttpV2ConflictKind =
  | 'account_link'
  | 'idempotency'
  | 'other'
  | 'registration'
  | 'revision'
  | 'slug'

export interface HttpV2ProblemSummary {
  readonly category: HttpV2ProblemCategory
  readonly code: string
  readonly conflictKind?: HttpV2ConflictKind
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly isRecoverable: boolean
  readonly isSessionExpired: boolean
  readonly retryAfterSeconds?: number
  readonly status: number
}

const REVISION_CONFLICT_CODES = new Set([
  'policy_revision_conflict',
  'service_changed',
  'service_revision_conflict',
  'service_revision_mismatch',
])

const SLUG_CONFLICT_CODES = new Set(['service_slug_conflict', 'slug_conflict'])

const ACCOUNT_LINK_CONFLICT_CODES = new Set(['account_link_required', 'method_link_conflict'])

function resolveConflictKind(code: string): HttpV2ConflictKind {
  if (REVISION_CONFLICT_CODES.has(code)) {
    return 'revision'
  }
  if (SLUG_CONFLICT_CODES.has(code)) {
    return 'slug'
  }
  if (code === 'registration_conflict') {
    return 'registration'
  }
  if (ACCOUNT_LINK_CONFLICT_CODES.has(code)) {
    return 'account_link'
  }
  if (code === 'idempotency_key_conflict') {
    return 'idempotency'
  }
  return 'other'
}

export function isSessionExpiredError(error: unknown): boolean {
  return isApiError(error) && error.status === 401 && error.code !== 'invalid_credentials'
}

export function classifyHttpV2Problem(error: unknown): HttpV2ProblemSummary {
  if (!isApiError(error)) {
    return {
      category: 'unexpected',
      code: 'unexpected_error',
      fieldErrors: {},
      isRecoverable: true,
      isSessionExpired: false,
      status: 500,
    }
  }

  const fieldErrors = mapProblemFieldErrors(error.errors)

  if (error.status === 503 && error.code === 'registration_disabled') {
    return {
      category: 'registration_disabled',
      code: error.code,
      fieldErrors,
      isRecoverable: false,
      isSessionExpired: false,
      status: 503,
    }
  }

  if (error.isNetworkError || error.code === 'upstream_unavailable') {
    return {
      category: 'network',
      code: error.code,
      fieldErrors,
      isRecoverable: true,
      isSessionExpired: false,
      retryAfterSeconds: error.retryAfterSeconds,
      status: error.status || 503,
    }
  }

  if (error.status === 503) {
    return {
      category: 'unavailable',
      code: error.code,
      fieldErrors,
      isRecoverable: true,
      isSessionExpired: false,
      retryAfterSeconds: error.retryAfterSeconds,
      status: 503,
    }
  }

  if (error.status === 401) {
    if (error.code === 'invalid_credentials') {
      return {
        category: 'credentials',
        code: error.code,
        fieldErrors,
        isRecoverable: true,
        isSessionExpired: false,
        status: 401,
      }
    }
    return {
      category: 'session_expired',
      code: error.code,
      fieldErrors,
      isRecoverable: true,
      isSessionExpired: true,
      status: 401,
    }
  }

  if (error.status === 403) {
    return {
      category: 'forbidden',
      code: error.code,
      fieldErrors,
      isRecoverable: false,
      isSessionExpired: false,
      status: 403,
    }
  }

  if (error.status === 404) {
    return {
      category: 'not_found',
      code: error.code,
      fieldErrors,
      isRecoverable: false,
      isSessionExpired: false,
      status: 404,
    }
  }

  if (error.status === 409) {
    return {
      category: 'conflict',
      code: error.code,
      conflictKind: resolveConflictKind(error.code),
      fieldErrors,
      isRecoverable: true,
      isSessionExpired: false,
      status: 409,
    }
  }

  if (error.status === 429) {
    return {
      category: 'rate_limited',
      code: error.code,
      fieldErrors,
      isRecoverable: true,
      isSessionExpired: false,
      retryAfterSeconds: error.retryAfterSeconds,
      status: 429,
    }
  }

  if (error.status === 400 || error.status === 422) {
    return {
      category: 'validation',
      code: error.code,
      fieldErrors,
      isRecoverable: true,
      isSessionExpired: false,
      status: error.status,
    }
  }

  return {
    category: 'unexpected',
    code: error.code,
    fieldErrors,
    isRecoverable: true,
    isSessionExpired: false,
    retryAfterSeconds: error.retryAfterSeconds,
    status: error.status,
  }
}
