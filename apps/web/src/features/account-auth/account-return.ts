export const DASHBOARD_PATH = '/dashboard'

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_RETURN_PATH_LENGTH = 256
const MAX_RETURN_INPUT_LENGTH = 512

const ALLOWED_WORKSPACE_SUBROUTES = new Set(['inbox', 'projects', 'services', 'settings'])

export interface SafeReturnResolution {
  readonly fallbackApplied: boolean
  readonly path: string
}

function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true
    }
  }
  return false
}

function isValidSlug(segment: string): boolean {
  return segment.length > 0 && segment.length <= 80 && SLUG_PATTERN.test(segment)
}

function isAllowedPublicRoute(segments: readonly string[]): boolean {
  if (segments[0] !== 'designers') {
    return false
  }
  if (segments.length === 2) {
    return isValidSlug(segments[1] ?? '')
  }
  if (
    (segments.length === 4 || (segments.length === 5 && segments[4] === 'brief')) &&
    segments[2] === 'services'
  ) {
    return isValidSlug(segments[1] ?? '') && isValidSlug(segments[3] ?? '')
  }
  return false
}

function isAllowedPrivateRoute(segments: readonly string[]): boolean {
  if (segments[0] === 'commissions') {
    return segments.length === 2 && UUID_PATTERN.test(segments[1] ?? '')
  }
  if (segments[0] === 'workspace') {
    if (segments.length === 1) {
      return true
    }
    if (segments.length === 2) {
      return ALLOWED_WORKSPACE_SUBROUTES.has(segments[1] ?? '')
    }
    if (segments.length === 3) {
      return (
        (segments[1] === 'inbox' || segments[1] === 'projects') &&
        UUID_PATTERN.test(segments[2] ?? '')
      )
    }
  }
  return false
}

/**
 * Client-side mirror of Go's `resolveAccountReturn` allowlist
 * (`apps/api/internal/auth/account_return.go`).
 *
 * Go remains the authoritative authorization check for `/commissions/{id}` and `/workspace/*`. This
 * guard guarantees Web never navigates to external, protocol-relative, malformed, or
 * non-allowlisted paths.
 */
export function resolveSafeReturnPath(
  rawPath: string | null | undefined,
  options: { readonly allowPrivate?: boolean } = {},
): SafeReturnResolution {
  const allowPrivate = options.allowPrivate ?? true
  if (!rawPath) {
    return { fallbackApplied: false, path: DASHBOARD_PATH }
  }

  const trimmed = rawPath.trim()
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_RETURN_PATH_LENGTH ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    hasControlChar(trimmed)
  ) {
    return { fallbackApplied: true, path: DASHBOARD_PATH }
  }

  const segments = trimmed.slice(1).split('/')
  if (segments.some(segment => segment.length === 0 || segment === '.' || segment === '..')) {
    return { fallbackApplied: true, path: DASHBOARD_PATH }
  }

  if (segments[0] === 'dashboard' && segments.length === 1) {
    return { fallbackApplied: false, path: DASHBOARD_PATH }
  }

  if (isAllowedPublicRoute(segments)) {
    return { fallbackApplied: false, path: trimmed }
  }

  if (allowPrivate && isAllowedPrivateRoute(segments)) {
    return { fallbackApplied: false, path: trimmed }
  }

  return { fallbackApplied: true, path: DASHBOARD_PATH }
}

/**
 * Prepares an optional `returnTo` string to send to Go HTTP v2 endpoints. Passes raw candidate
 * strings (<= 512 chars) so Go can evaluate and return `fallbackApplied: true` authoritatively,
 * while omitting empty or oversized values that would trigger 400.
 */
export function normalizeReturnToRequestInput(
  rawPath: string | null | undefined,
): string | undefined {
  if (!rawPath) {
    return undefined
  }
  const trimmed = rawPath.trim()
  if (!trimmed || [...trimmed].length > MAX_RETURN_INPUT_LENGTH) {
    return undefined
  }
  return trimmed
}

export interface BriefRouteTarget {
  readonly designerSlug: string
  readonly serviceSlug: string
}

/**
 * Extracts `{ designerSlug, serviceSlug }` when a safe return path points to a public Brief form.
 */
export function parseBriefReturnPath(path: string | null | undefined): BriefRouteTarget | null {
  const safe = resolveSafeReturnPath(path, { allowPrivate: false })
  if (safe.fallbackApplied) {
    return null
  }
  const segments = safe.path.slice(1).split('/')
  if (
    segments.length === 5 &&
    segments[0] === 'designers' &&
    segments[2] === 'services' &&
    segments[4] === 'brief' &&
    segments[1] &&
    segments[3]
  ) {
    return {
      designerSlug: segments[1],
      serviceSlug: segments[3],
    }
  }
  return null
}

export function buildAuthPath(options: {
  readonly fallback?: boolean
  readonly reason?: 'password_reset' | 'session_expired' | 'signed_out' | 'unverified' | 'verified'
  readonly returnTo?: string | null
  readonly tab?: 'login' | 'register'
}): string {
  const params = new URLSearchParams()
  if (options.returnTo) {
    const safe = resolveSafeReturnPath(options.returnTo)
    if (safe.path !== DASHBOARD_PATH || !safe.fallbackApplied) {
      params.set('returnTo', safe.path)
    }
  }
  if (options.reason) {
    params.set('reason', options.reason)
  }
  if (options.tab === 'register') {
    params.set('tab', 'register')
  }
  if (options.fallback) {
    params.set('fallback', '1')
  }
  const query = params.toString()
  return query ? `/auth?${query}` : '/auth'
}

export function buildDashboardReturnUrl(fallbackApplied: boolean): string {
  return fallbackApplied ? `${DASHBOARD_PATH}?fallback=1` : DASHBOARD_PATH
}

export interface ExtractedUrlTokenPayload {
  readonly queryTokenRejected: boolean
  readonly returnTo: string | null
  readonly source: 'fragment' | 'none' | 'query'
  readonly token: string | null
}

/**
 * Extracts a single-use verification or password-reset token from the URL fragment (`#token=...`),
 * defensively scrubs any accidental `?token=...` query parameter via `history.replaceState`, and
 * never redeems a query-carried token.
 *
 * Tokens must never remain in query strings, history entries, logs, or screenshots.
 */
export function extractAndScrubUrlToken(): ExtractedUrlTokenPayload {
  if (typeof globalThis.window === 'undefined') {
    return { queryTokenRejected: false, returnTo: null, source: 'none', token: null }
  }

  try {
    const currentUrl = new URL(globalThis.window.location.href)
    const fragmentParams = new URLSearchParams(currentUrl.hash.replace(/^#/, ''))
    const fragmentToken = fragmentParams.get('token')?.trim() ?? ''
    const queryToken = currentUrl.searchParams.get('token')?.trim() ?? ''
    const fragmentReturnTo = fragmentParams.get('returnTo')?.trim() ?? null
    const queryReturnTo = currentUrl.searchParams.get('returnTo')?.trim() ?? null

    let token: string | null = null
    let source: 'fragment' | 'none' | 'query' = 'none'
    let queryTokenRejected = false
    if (fragmentToken.length > 0) {
      token = fragmentToken
      source = 'fragment'
    } else if (queryToken.length > 0) {
      token = null
      source = 'query'
      queryTokenRejected = true
    }

    const shouldScrub =
      fragmentParams.has('token') ||
      fragmentParams.has('returnTo') ||
      currentUrl.searchParams.has('token')

    if (shouldScrub) {
      currentUrl.searchParams.delete('token')
      fragmentParams.delete('token')
      fragmentParams.delete('returnTo')
      const nextHash = fragmentParams.toString()
      currentUrl.hash = nextHash ? `#${nextHash}` : ''
      const cleanUrl = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`
      globalThis.window.history.replaceState(globalThis.window.history.state, '', cleanUrl)
    }

    return {
      queryTokenRejected,
      returnTo: fragmentReturnTo || queryReturnTo || null,
      source,
      token,
    }
  } catch {
    return { queryTokenRejected: false, returnTo: null, source: 'none', token: null }
  }
}

const ECMASCRIPT_WHITESPACE_ONLY = /^[\u0020\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\uFEFF]*$/

/**
 * Matches OpenAPI `NewPassword` and Go `validNewPassword`
 * (`apps/api/internal/auth/account_entry.go`): 12 to 128 Unicode code points, no control characters
 * (0x00-0x1f, 0x7f-0x9f), and at least one non-whitespace character before any U+2028/U+2029 line
 * separator.
 */
export function validateNewPasswordPolicy(password: string): string | null {
  const codePointLength = [...password].length
  if (codePointLength < 12) {
    return 'Gunakan minimal 12 karakter untuk kata sandi baru.'
  }
  if (codePointLength > 128) {
    return 'Kata sandi maksimal 128 karakter.'
  }
  if (hasControlChar(password)) {
    return 'Kata sandi tidak boleh berisi karakter kontrol.'
  }
  const lineSeparatorIndex = password.search(/[\u2028\u2029]/)
  const beforeSeparator = lineSeparatorIndex >= 0 ? password.slice(0, lineSeparatorIndex) : password
  if (ECMASCRIPT_WHITESPACE_ONLY.test(beforeSeparator)) {
    return 'Kata sandi tidak boleh hanya berisi spasi.'
  }
  return null
}

function hasAsciiControlOrSpace(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    if (code <= 0x20 || code === 0x7f) {
      return true
    }
  }
  return false
}

/**
 * Matches Go `validAccountEmail` (`apps/api/internal/auth/account_entry.go` + `email.go`): up to
 * 254 Unicode code points after trimming, no ASCII control/whitespace characters (preserving RFC
 * 6532 UTF-8 runes such as embedded U+00A0 accepted by Go's `net/mail`), single `@` with non-empty
 * local part, and a dotted domain without leading/trailing dots.
 */
export function isValidAccountEmail(email: string): boolean {
  const trimmed = email.trim()
  if (!trimmed || [...trimmed].length > 254 || hasAsciiControlOrSpace(trimmed)) {
    return false
  }
  const atIndex = trimmed.indexOf('@')
  if (atIndex <= 0 || atIndex !== trimmed.lastIndexOf('@')) {
    return false
  }
  const domain = trimmed.slice(atIndex + 1)
  return domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.')
}
