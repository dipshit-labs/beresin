import type { NextRequest } from 'next/server'

const DEFAULT_API_ORIGIN = 'http://127.0.0.1:8080'

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'authorization',
  'content-type',
  'cookie',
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

function resolveApiBaseUrl(): URL {
  const configured = process.env.API_ORIGIN?.trim()
  const origin = configured && configured.length > 0 ? configured : DEFAULT_API_ORIGIN
  return new URL(origin.replace(/\/+$/, ''))
}

function isUnsafePathSegment(segment: string): boolean {
  if (!segment || segment === '.' || segment === '..') {
    return true
  }
  return segment.includes('/') || segment.includes('\\')
}

function buildTargetUrl(pathSegments: readonly string[], search: string): string | null {
  if (pathSegments.length === 0 || pathSegments.some(isUnsafePathSegment)) {
    return null
  }

  const baseUrl = resolveApiBaseUrl()
  const encodedPath = pathSegments.map(segment => encodeURIComponent(segment)).join('/')
  const targetUrl = new URL(`/api/v1/${encodedPath}${search}`, baseUrl)

  if (targetUrl.origin !== baseUrl.origin || !targetUrl.pathname.startsWith('/api/v1/')) {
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
    headers: { 'content-type': 'application/problem+json' },
    status,
  })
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

function buildForwardedResponseHeaders(upstream: Response, isPrivateRequest: boolean): Headers {
  const responseHeaders = new Headers()
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name)
    if (value) {
      responseHeaders.set(name, value)
    }
  }

  if (isPrivateRequest) {
    const existingCacheControl = responseHeaders.get('cache-control') ?? ''
    if (!existingCacheControl.toLowerCase().includes('no-store')) {
      responseHeaders.set('cache-control', 'no-store')
    }
    appendVaryCookie(responseHeaders)
  }

  const setCookies =
    typeof upstream.headers.getSetCookie === 'function' ? upstream.headers.getSetCookie() : []
  for (const cookie of setCookies) {
    responseHeaders.append('set-cookie', cookie)
  }

  return responseHeaders
}

async function proxyToGoApi(
  request: NextRequest,
  context: { readonly params: Promise<{ readonly path: string[] }> },
): Promise<Response> {
  const { path } = await context.params
  const targetUrl = buildTargetUrl(path, request.nextUrl.search)
  if (!targetUrl) {
    return createProblemResponse(
      400,
      'invalid_path',
      'Bad Request',
      'Path permintaan API tidak valid.',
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
  const body = hasBody ? await request.arrayBuffer() : undefined

  let upstream: Response
  try {
    upstream = await fetch(targetUrl, {
      body: body && body.byteLength > 0 ? body : undefined,
      headers: requestHeaders,
      method: request.method,
      redirect: 'manual',
    })
  } catch {
    return createProblemResponse(
      503,
      'upstream_unavailable',
      'Service Unavailable',
      'Server API lokal tidak dapat dijangkau. Pastikan Go API berjalan atau aktifkan mode mock.',
    )
  }

  const isPrivateRequest =
    path[0] === 'designer' ||
    path[0] === 'commissions' ||
    path[0] === 'demo' ||
    requestHeaders.has('cookie') ||
    requestHeaders.has('authorization')
  const responseHeaders = buildForwardedResponseHeaders(upstream, isPrivateRequest)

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

export const GET = proxyToGoApi
export const POST = proxyToGoApi
export const PATCH = proxyToGoApi
export const PUT = proxyToGoApi
export const DELETE = proxyToGoApi
