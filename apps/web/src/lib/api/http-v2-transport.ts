import { ApiError, parseProblemResponse } from './problem'
import { isSessionExpiredError } from './v2-problem'

export type HttpV2Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface SessionExpiryEvent {
  readonly code: string
  readonly method: HttpV2Method
  readonly path: string
  readonly status: 401
}

export type HttpV2QueryParams = Readonly<Record<string, boolean | number | string | undefined>>

export interface HttpV2RequestOptions<TResponse = unknown> {
  readonly body?: unknown
  readonly headers?: Readonly<Record<string, string>>
  readonly idempotencyKey?: string
  readonly method: HttpV2Method
  readonly parse?: (payload: unknown) => TResponse
  readonly path: string
  readonly query?: HttpV2QueryParams
  readonly signal?: AbortSignal
  /**
   * Set true on credential-submission endpoints (for example `POST /session/password`) or
   * unauthenticated session probes (`GET /session`) where 401 should not trigger session-expiry
   * notifications.
   */
  readonly suppressSessionExpiryNotification?: boolean
}

export interface HttpV2MethodOptions<TResponse = unknown> {
  readonly headers?: Readonly<Record<string, string>>
  readonly idempotencyKey?: string
  readonly parse?: (payload: unknown) => TResponse
  readonly query?: HttpV2QueryParams
  readonly signal?: AbortSignal
  readonly suppressSessionExpiryNotification?: boolean
}

export interface HttpV2Transport {
  readonly delete: <TResponse = void>(
    path: string,
    options?: HttpV2MethodOptions<TResponse>,
  ) => Promise<TResponse>
  readonly get: <TResponse>(
    path: string,
    options?: HttpV2MethodOptions<TResponse>,
  ) => Promise<TResponse>
  readonly patch: <TResponse>(
    path: string,
    body?: unknown,
    options?: HttpV2MethodOptions<TResponse>,
  ) => Promise<TResponse>
  readonly post: <TResponse>(
    path: string,
    body?: unknown,
    options?: HttpV2MethodOptions<TResponse>,
  ) => Promise<TResponse>
  readonly put: <TResponse>(
    path: string,
    body?: unknown,
    options?: HttpV2MethodOptions<TResponse>,
  ) => Promise<TResponse>
  readonly request: <TResponse>(options: HttpV2RequestOptions<TResponse>) => Promise<TResponse>
}

export interface HttpV2TransportOptions {
  readonly baseUrl?: string
  readonly fetchImpl?: typeof fetch
  readonly onSessionExpired?: (event: SessionExpiryEvent) => void
}

const SENSITIVE_QUERY_KEY_PATTERN =
  /token|proof|password|secret|session|cookie|claim|verifier|authorization|credential/i

// oxlint-disable-next-line no-control-regex -- intentionally rejects ASCII control characters in request paths
const BLOCKED_PATH_PATTERN = /\.\.|[\\#\u0000-\u001F\u007F]|:\/\//

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

function createAbortError(signal?: AbortSignal): unknown {
  const reason: unknown = signal?.reason
  if (
    reason instanceof Error ||
    (typeof DOMException !== 'undefined' && reason instanceof DOMException)
  ) {
    return reason
  }
  return new DOMException('The operation was aborted.', 'AbortError')
}

function createNetworkApiError(): ApiError {
  return new ApiError({
    code: 'network_error',
    detail: 'Server Beresin tidak dapat dijangkau. Periksa koneksimu lalu coba lagi.',
    isNetworkError: true,
    status: 503,
    title: 'Koneksi terganggu',
  })
}

function assertSafeQueryKey(key: string): void {
  if (SENSITIVE_QUERY_KEY_PATTERN.test(key)) {
    throw new ApiError({
      code: 'unsafe_query_parameter',
      status: 400,
      title: 'Parameter permintaan tidak aman',
      detail:
        'Bukti autentikasi, token, atau kata sandi tidak boleh dikirim lewat parameter query URL.',
    })
  }
}

function buildRequestTarget(
  baseUrl: string,
  path: string,
  query?: HttpV2QueryParams,
): { readonly safePathname: string; readonly url: string } {
  if (!path.startsWith('/') || path.startsWith('//') || BLOCKED_PATH_PATTERN.test(path)) {
    throw new ApiError({
      code: 'invalid_path',
      detail: 'Path permintaan HTTP v2 tidak valid.',
      status: 400,
      title: 'Permintaan tidak valid',
    })
  }

  const queryIndex = path.indexOf('?')
  const pathname = queryIndex >= 0 ? path.slice(0, queryIndex) : path
  const searchParams = new URLSearchParams(queryIndex >= 0 ? path.slice(queryIndex + 1) : '')

  for (const key of searchParams.keys()) {
    assertSafeQueryKey(key)
  }

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) {
        continue
      }
      assertSafeQueryKey(key)
      searchParams.set(key, String(value))
    }
  }

  const serializedSearch = searchParams.toString()
  const url = `${baseUrl}${pathname}${serializedSearch ? `?${serializedSearch}` : ''}`
  return { safePathname: pathname, url }
}

function buildRequestHeaders(req: HttpV2RequestOptions): Headers {
  const headers = new Headers(req.headers)
  if (!headers.has('accept')) {
    headers.set('accept', 'application/json')
  }
  if (req.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }
  if (req.idempotencyKey) {
    headers.set('idempotency-key', req.idempotencyKey)
  }
  return headers
}

function throwAbortOrNetworkError(error: unknown, signal?: AbortSignal): never {
  if (isAbortError(error) || signal?.aborted) {
    throw isAbortError(error) ? error : createAbortError(signal)
  }
  throw createNetworkApiError()
}

async function executeFetch(
  fetchFn: typeof fetch,
  url: string,
  req: HttpV2RequestOptions,
): Promise<Response> {
  try {
    return await fetchFn(url, {
      body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
      cache: 'no-store',
      credentials: 'include',
      headers: buildRequestHeaders(req),
      method: req.method,
      ...(req.signal ? { signal: req.signal } : {}),
    })
  } catch (error) {
    throwAbortOrNetworkError(error, req.signal)
  }
}

async function parseJsonPayload(response: Response, signal?: AbortSignal): Promise<unknown> {
  let rawText: string
  try {
    rawText = await response.text()
  } catch (error) {
    throwAbortOrNetworkError(error, signal)
  }

  if (signal?.aborted) {
    throw createAbortError(signal)
  }

  try {
    return JSON.parse(rawText) as unknown
  } catch {
    throw new ApiError({
      code: 'invalid_response',
      detail: 'Format respons server tidak dapat dibaca.',
      status: 502,
      title: 'Respons server tidak valid',
    })
  }
}

function applyOptionalParser<TResponse>(
  payload: unknown,
  parse?: (payload: unknown) => TResponse,
): TResponse {
  if (!parse) {
    return payload as TResponse
  }
  try {
    return parse(payload)
  } catch (error) {
    if (error instanceof ApiError) {
      throw error
    }
    throw new ApiError({
      code: 'invalid_response',
      detail: 'Format respons server tidak sesuai kontrak.',
      status: 502,
      title: 'Respons server tidak valid',
    })
  }
}

export function createHttpV2Transport(options: HttpV2TransportOptions = {}): HttpV2Transport {
  const baseUrl = (options.baseUrl ?? '/api/v2').replace(/\/+$/, '')
  const fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
  const { onSessionExpired } = options

  async function request<TResponse>(req: HttpV2RequestOptions<TResponse>): Promise<TResponse> {
    const { safePathname, url } = buildRequestTarget(baseUrl, req.path, req.query)
    const response = await executeFetch(fetchFn, url, req)

    if (!response.ok) {
      const apiError = await parseProblemResponse(response)
      if (req.signal?.aborted) {
        throw createAbortError(req.signal)
      }
      if (!req.suppressSessionExpiryNotification && isSessionExpiredError(apiError)) {
        onSessionExpired?.({
          code: apiError.code,
          method: req.method,
          path: safePathname,
          status: 401,
        })
      }
      throw apiError
    }

    if (response.status === 204) {
      return undefined as TResponse
    }

    const payload = await parseJsonPayload(response, req.signal)
    return applyOptionalParser(payload, req.parse)
  }

  return {
    request,

    get<TResponse>(path: string, reqOptions?: HttpV2MethodOptions<TResponse>): Promise<TResponse> {
      return request<TResponse>({ ...reqOptions, method: 'GET', path })
    },

    post<TResponse>(
      path: string,
      body?: unknown,
      reqOptions?: HttpV2MethodOptions<TResponse>,
    ): Promise<TResponse> {
      return request<TResponse>({ ...reqOptions, body, method: 'POST', path })
    },

    patch<TResponse>(
      path: string,
      body?: unknown,
      reqOptions?: HttpV2MethodOptions<TResponse>,
    ): Promise<TResponse> {
      return request<TResponse>({ ...reqOptions, body, method: 'PATCH', path })
    },

    put<TResponse>(
      path: string,
      body?: unknown,
      reqOptions?: HttpV2MethodOptions<TResponse>,
    ): Promise<TResponse> {
      return request<TResponse>({ ...reqOptions, body, method: 'PUT', path })
    },

    delete<TResponse = void>(
      path: string,
      reqOptions?: HttpV2MethodOptions<TResponse>,
    ): Promise<TResponse> {
      return request<TResponse>({ ...reqOptions, method: 'DELETE', path })
    },
  }
}
