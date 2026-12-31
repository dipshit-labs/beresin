import type { V2NonRetryableFailure } from './types.ts'

import {
  createV2NonRetryableFailure,
  isV2NonRetryableError,
  V2AuthorizationDeniedError,
  V2InputUnavailableError,
  V2StaleInputError,
  V2ToolFailedError,
} from './types.ts'

export const DEFAULT_INTERNAL_V2_TIMEOUT_MS = 10_000

/**
 * Non-empty RFC 6901 JSON Pointer matching `ajv-formats` `json-pointer` + `minLength: 1`.
 */
export const NON_EMPTY_JSON_POINTER_PATTERN = /^(?:\/(?:[^~/]|~0|~1)*)+$/
export const OPAQUE_BEARER_TOKEN_PATTERN = /^[\x21-\x7E]+$/

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

export interface ParsedInternalV2Problem<TCode extends string> {
  readonly httpStatus: number
  readonly problemCode: TCode | 'unexpected_error'
}

export interface CreateInternalV2HttpClientOptions {
  /**
   * Explicit test-only escape hatch permitting `http://` ONLY for loopback hosts (`127.0.0.1`,
   * `localhost`, `[::1]`). Production configuration must keep this false.
   */
  readonly allowInsecureLoopbackHttp?: boolean
  /**
   * Dedicated per-environment Bearer service credential sourced from worker environment config.
   * Sent strictly in the `Authorization: Bearer` HTTP header.
   */
  readonly bearerToken: string | (() => string)
  readonly fetch?: typeof globalThis.fetch
  readonly internalOrigin: string
  readonly timeoutMs?: number
  /**
   * Non-retryable failure code mapped when the internal Go endpoint returns unrecovered `503` or is
   * unreachable. Defaults to `InputUnavailable`.
   */
  readonly unavailableFailureCode?: 'InputUnavailable' | 'ToolFailed'
}

export interface InternalV2JsonPosterConfig<TCode extends string> {
  readonly endpointPath: string
  readonly expectedCodesByStatus: Readonly<Record<number, ReadonlySet<TCode>>>
  readonly label: string
  readonly timeoutLabel?: string
}

export interface InternalV2JsonPoster {
  readonly endpointUrl: string
  post: (requestBody: unknown, signal?: AbortSignal) => Promise<unknown>
}

export function resolveInternalV2EndpointUrl(
  internalOrigin: string,
  endpointPath: string,
  allowInsecureLoopbackHttp = false,
  label = 'Internal v2',
): URL {
  let parsed: URL
  try {
    parsed = new URL(internalOrigin)
  } catch {
    throw new Error(`${label} origin must be a valid HTTPS origin URL`)
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error(`${label} origin must not embed URL credentials`)
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new Error(`${label} origin must not include a query string or fragment`)
  }
  if (parsed.pathname !== '/') {
    throw new Error(`${label} origin must be a bare private origin without a path`)
  }

  const isAllowedLoopback =
    allowInsecureLoopbackHttp &&
    parsed.protocol === 'http:' &&
    LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())

  if (parsed.protocol !== 'https:' && !isAllowedLoopback) {
    throw new Error(
      allowInsecureLoopbackHttp
        ? `${label} origin must use https:, or loopback http: in test mode`
        : `${label} origin must use https:`,
    )
  }
  return new URL(endpointPath, parsed.origin)
}

export function validateBearerToken(token: unknown): string {
  if (typeof token !== 'string' || !OPAQUE_BEARER_TOKEN_PATTERN.test(token)) {
    throw new Error('Worker Bearer service credential must be a non-empty opaque ASCII token')
  }
  return token
}

export function parseInternalV2Problem<TCode extends string>(
  httpStatus: number,
  rawBody: string,
  expectedCodesByStatus: Readonly<Record<number, ReadonlySet<TCode>>>,
): ParsedInternalV2Problem<TCode> {
  const expectedCodes = expectedCodesByStatus[httpStatus]
  if (!expectedCodes) {
    return { httpStatus, problemCode: 'unexpected_error' }
  }
  try {
    const parsed: unknown = JSON.parse(rawBody)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>
      if (
        typeof record.code === 'string' &&
        expectedCodes.has(record.code as TCode) &&
        record.status === httpStatus
      ) {
        return { httpStatus, problemCode: record.code as TCode }
      }
    }
  } catch {
    // Discard malformed problem bodies without leaking raw text.
  }
  return { httpStatus, problemCode: 'unexpected_error' }
}

export function mapInternalV2ErrorToFailure(error: unknown): V2NonRetryableFailure {
  if (isV2NonRetryableError(error)) {
    return error.failure
  }
  return createV2NonRetryableFailure('ToolFailed')
}

export function createInternalV2JsonPoster<TCode extends string>(
  options: CreateInternalV2HttpClientOptions,
  config: InternalV2JsonPosterConfig<TCode>,
): InternalV2JsonPoster {
  const endpoint = resolveInternalV2EndpointUrl(
    options.internalOrigin,
    config.endpointPath,
    options.allowInsecureLoopbackHttp ?? false,
    config.label,
  )
  const timeoutMs = options.timeoutMs ?? DEFAULT_INTERNAL_V2_TIMEOUT_MS
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new Error(`${config.timeoutLabel ?? config.label} timeoutMs must be a positive integer`)
  }

  const staticToken =
    typeof options.bearerToken === 'string' ? validateBearerToken(options.bearerToken) : undefined
  const getBearerToken = typeof options.bearerToken === 'function' ? options.bearerToken : undefined
  const fetchImpl = options.fetch ?? globalThis.fetch
  const UnavailableError =
    options.unavailableFailureCode === 'ToolFailed' ? V2ToolFailedError : V2InputUnavailableError

  return {
    endpointUrl: endpoint.toString(),
    async post(requestBody, signal) {
      let token: string
      if (staticToken !== undefined) {
        token = staticToken
      } else {
        try {
          token = validateBearerToken(getBearerToken?.())
        } catch {
          // Fail closed on missing/malformed/throwing dynamic credentials without leaking secrets or transport codes.
          throw new V2AuthorizationDeniedError()
        }
      }

      let response: Response
      try {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        response = await fetchImpl(endpoint, {
          body: JSON.stringify(requestBody),
          credentials: 'omit',
          method: 'POST',
          redirect: 'error',
          signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal,
          headers: {
            accept: 'application/json, application/problem+json',
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
        })
      } catch {
        // Never attach raw transport/fetch causes so credentials or provider classifiers cannot leak/retry.
        throw new UnavailableError({ problemCode: 'service_unavailable' })
      }

      const rawBody = await response.text().catch(() => '')
      if (response.status !== 200) {
        const problem = parseInternalV2Problem(
          response.status,
          rawBody,
          config.expectedCodesByStatus,
        )
        switch (problem.httpStatus) {
          case 401:
          case 403:
            throw new V2AuthorizationDeniedError(problem)
          case 409:
            throw new V2StaleInputError(problem)
          case 503:
            throw new UnavailableError(problem)
          default:
            // 400, 422, and unexpected statuses fail closed as ToolFailed.
            throw new V2ToolFailedError(problem)
        }
      }

      try {
        return JSON.parse(rawBody) as unknown
      } catch {
        throw new V2ToolFailedError({ httpStatus: 200 })
      }
    },
  }
}
