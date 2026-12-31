import type { NextRequest } from 'next/server'

const DEFAULT_API_ORIGIN = 'http://127.0.0.1:8080'
const DEFAULT_UPSTREAM_TIMEOUT_MS = 15_000
// oxlint-disable-next-line no-control-regex -- intentionally rejects ASCII control characters in proxy path segments
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'authorization',
  'content-type',
  'cookie',
  'idempotency-key',
  'origin',
  'referer',
  'sec-fetch-site',
  'x-forwarded-for',
  'x-request-id',
] as const

const FORWARDED_RESPONSE_HEADERS = [
  'cache-control',
  'content-type',
  'location',
  'retry-after',
  'vary',
  'x-request-id',
] as const

const SINGLE_LABEL_HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

function parseIpv4Octets(hostname: string): readonly [number, number, number, number] | null {
  const parts = hostname.split('.')
  if (parts.length !== 4) {
    return null
  }
  const octets: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null
    }
    const value = Number.parseInt(part, 10)
    if (value < 0 || value > 255) {
      return null
    }
    octets.push(value)
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!]
}

function isTrustedInternalHttpHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase()
  if (normalized === '[::1]' || SINGLE_LABEL_HOST_PATTERN.test(normalized)) {
    return true
  }
  const ipv4 = parseIpv4Octets(normalized)
  if (!ipv4) {
    return false
  }
  const [first, second] = ipv4
  return (
    first === 127 ||
    first === 10 ||
    (first === 192 && second === 168) ||
    (first === 172 && second >= 16 && second <= 31)
  )
}

function isAllowedApiOrigin(url: URL): boolean {
  if (!url.hostname || url.username || url.password || url.search || url.hash) {
    return false
  }
  if (url.pathname !== '/') {
    return false
  }
  if (url.protocol === 'https:') {
    return true
  }
  if (url.protocol === 'http:') {
    return isTrustedInternalHttpHost(url.hostname)
  }
  return false
}

function resolveApiBaseUrl(): URL | null {
  const configured = process.env.API_ORIGIN?.trim()
  const origin = configured && configured.length > 0 ? configured : DEFAULT_API_ORIGIN
  try {
    const parsed = new URL(origin.replace(/\/+$/, ''))
    return isAllowedApiOrigin(parsed) ? parsed : null
  } catch {
    return null
  }
}

function resolveUpstreamTimeoutMs(): number {
  const raw = process.env.API_V2_PROXY_TIMEOUT_MS?.trim()
  if (!raw) {
    return DEFAULT_UPSTREAM_TIMEOUT_MS
  }
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_UPSTREAM_TIMEOUT_MS
}

function isUnsafePathSegment(segment: string): boolean {
  if (!segment || segment === '.' || segment === '..') {
    return true
  }
  if (segment.includes('/') || segment.includes('\\')) {
    return true
  }
  return CONTROL_CHAR_PATTERN.test(segment)
}

function buildTargetUrl(
  baseUrl: URL,
  pathSegments: readonly string[],
  search: string,
): string | null {
  if (pathSegments.length === 0 || pathSegments.some(isUnsafePathSegment)) {
    return null
  }

  const encodedPath = pathSegments.map(segment => encodeURIComponent(segment)).join('/')
  let targetUrl: URL
  try {
    targetUrl = new URL(`/api/v2/${encodedPath}${search}`, baseUrl)
  } catch {
    return null
  }

  if (targetUrl.origin !== baseUrl.origin || !targetUrl.pathname.startsWith('/api/v2/')) {
    return null
  }

  return targetUrl.toString()
}

function createProblemResponse(
  status: number,
  code: string,
  title: string,
  detail: string,
): Response {
  const problem = {
    type: 'about:blank',
    code,
    detail,
    status,
    title,
  }
  return new Response(JSON.stringify(problem), {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/problem+json',
      vary: 'Cookie',
    },
  })
}

function hasCacheControlDirective(headerValue: string, directive: string): boolean {
  const target = directive.toLowerCase()
  return headerValue
    .split(',')
    .map(part => part.trim().toLowerCase())
    .some(part => part === target)
}

function appendVaryCookie(headers: Headers): void {
  const existingVary = headers.get('vary')
  if (!existingVary) {
    headers.set('vary', 'Cookie')
    return
  }

  const tokens = existingVary
    .split(',')
    .map(token => token.trim())
    .filter(Boolean)

  if (!tokens.some(token => token.toLowerCase() === 'cookie')) {
    tokens.push('Cookie')
  }
  headers.set('vary', tokens.join(', '))
}

function getUpstreamSetCookies(headers: Headers): readonly string[] {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie()
  }
  const single = headers.get('set-cookie')
  return single ? [single] : []
}

function buildForwardedResponseHeaders(upstream: Response, isPrivateResponse: boolean): Headers {
  const responseHeaders = new Headers()
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) {
      responseHeaders.set(name, value)
    }
  }

  const existingCacheControl = responseHeaders.get('cache-control') ?? ''
  if (!hasCacheControlDirective(existingCacheControl, 'no-store')) {
    responseHeaders.set('cache-control', 'no-store')
  }

  const setCookies = getUpstreamSetCookies(upstream.headers)
  for (const cookie of setCookies) {
    responseHeaders.append('set-cookie', cookie)
  }

  if (isPrivateResponse || setCookies.length > 0 || upstream.status >= 400) {
    appendVaryCookie(responseHeaders)
  }

  return responseHeaders
}

function createUpstreamAbortSignal(
  requestSignal: AbortSignal | undefined,
): AbortSignal | undefined {
  const timeoutMs = resolveUpstreamTimeoutMs()
  const timeoutSignal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined

  if (requestSignal && timeoutSignal && typeof AbortSignal.any === 'function') {
    return AbortSignal.any([requestSignal, timeoutSignal])
  }
  return timeoutSignal ?? requestSignal
}

async function proxyToGoApiV2(
  request: NextRequest,
  context: { readonly params: Promise<{ readonly path: string[] }> },
): Promise<Response> {
  const baseUrl = resolveApiBaseUrl()
  if (!baseUrl) {
    return createProblemResponse(
      503,
      'upstream_unavailable',
      'Service Unavailable',
      'Konfigurasi server API tidak valid. Coba lagi beberapa saat lagi.',
    )
  }

  const { path } = await context.params
  const targetUrl = buildTargetUrl(baseUrl, path, request.nextUrl.search)
  if (!targetUrl) {
    return createProblemResponse(
      400,
      'invalid_path',
      'Bad Request',
      'Path permintaan API v2 tidak valid.',
    )
  }

  const requestHeaders = new Headers()
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name)
    if (value) {
      requestHeaders.set(name, value)
    }
  }

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  let body: ArrayBuffer | undefined
  if (hasBody) {
    try {
      body = await request.arrayBuffer()
    } catch {
      return createProblemResponse(
        400,
        'invalid_request',
        'Bad Request',
        'Isi permintaan tidak dapat dibaca. Coba kirim ulang.',
      )
    }
  }

  let upstream: Response
  try {
    upstream = await fetch(targetUrl, {
      body: body && body.byteLength > 0 ? body : undefined,
      headers: requestHeaders,
      method: request.method,
      redirect: 'manual',
      signal: createUpstreamAbortSignal(request.signal),
    })
  } catch {
    return createProblemResponse(
      503,
      'upstream_unavailable',
      'Service Unavailable',
      'Server Beresin tidak dapat dijangkau saat ini. Periksa koneksimu lalu coba lagi.',
    )
  }

  const isPrivateResponse =
    path[0] !== 'public' || requestHeaders.has('cookie') || requestHeaders.has('authorization')

  const responseHeaders = buildForwardedResponseHeaders(upstream, isPrivateResponse)

  if (upstream.status === 204 || upstream.status === 304) {
    return new Response(null, {
      headers: responseHeaders,
      status: upstream.status,
    })
  }

  return new Response(upstream.body, {
    headers: responseHeaders,
    status: upstream.status,
  })
}

export const dynamic = 'force-dynamic'

export const GET = proxyToGoApiV2
export const POST = proxyToGoApiV2
export const PATCH = proxyToGoApiV2
export const PUT = proxyToGoApiV2
export const DELETE = proxyToGoApiV2
