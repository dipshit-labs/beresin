import type {
  BriefSourceRef,
  RunInput,
  V2CommissionRequestContextValues,
  V2NonRetryableError,
  V2NonRetryableFailure,
} from './types.ts'

import { z } from 'zod'

import { cloneAndFreezeRunInput } from './invocation.ts'
import { getBoundBriefSourceRef, v2CommissionRequestContextSchema } from './request-context.ts'
import {
  createV2NonRetryableFailure,
  isV2NonRetryableError,
  V2_COMMISSION_AGENT_MODE,
  V2_SCHEMA_VERSION,
  V2AuthorizationDeniedError,
  V2InputUnavailableError,
  V2StaleInputError,
  V2ToolFailedError,
} from './types.ts'

export const BRIEF_EVIDENCE_ENDPOINT_PATH = '/internal/v2/analysis-runs/brief-evidence'
export const DEFAULT_BRIEF_EVIDENCE_TIMEOUT_MS = 10_000

/**
 * Non-empty RFC 6901 JSON Pointer matching `ajv-formats` `json-pointer` + `minLength: 1`.
 */
export const NON_EMPTY_JSON_POINTER_PATTERN = /^(?:\/(?:[^~/]|~0|~1)*)+$/

const POSITIVE_SAFE_INT = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
const NONNEGATIVE_SAFE_INT = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/
const OPAQUE_BEARER_TOKEN_PATTERN = /^[\x21-\x7E]+$/
const PUBLIC_PROXY_PATH_PATTERN = /^\/api\/v[12](?:\/|$)/i
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

export interface BriefFieldReadLocator {
  readonly kind: 'Field'
  readonly pointer: string
}

export interface BriefBlockReadLocator {
  readonly blockId: string
  readonly kind: 'Block'
}

export type BriefEvidenceReadLocator = BriefFieldReadLocator | BriefBlockReadLocator

export interface BriefEvidenceReadRequest {
  readonly commandId: string
  readonly input: RunInput
  readonly locator: BriefEvidenceReadLocator
  readonly mode: typeof V2_COMMISSION_AGENT_MODE
  readonly schemaVersion: typeof V2_SCHEMA_VERSION
  readonly source: BriefSourceRef
}

export interface BriefMoneyValue {
  readonly amount: number
  readonly currency: string
}

export interface BriefAddOnSelectionValue {
  readonly addOnId: string
  readonly quantity: number
}

export type BriefFieldScalar = string | number | boolean

export type BriefFieldValue =
  | BriefFieldScalar
  | BriefMoneyValue
  | BriefAddOnSelectionValue
  | BriefFieldScalar[]

export interface BriefBlockCitationLocator {
  readonly blockId: string
  readonly kind: 'Block'
  readonly quote: string
}

export interface BriefFieldEvidence {
  readonly locator: BriefFieldReadLocator
  readonly source: BriefSourceRef
  readonly value: BriefFieldValue
}

export interface BriefBlockEvidence {
  readonly locator: BriefBlockCitationLocator
  readonly passage: string
  readonly source: BriefSourceRef
}

export type BriefEvidenceReadResponse = BriefFieldEvidence | BriefBlockEvidence

export type BriefEvidenceProblemCode =
  | 'invalid_request'
  | 'worker_authentication_required'
  | 'evidence_access_denied'
  | 'stale_run_input'
  | 'invalid_evidence_locator'
  | 'service_unavailable'

export interface ParsedBriefEvidenceProblem {
  readonly httpStatus: number
  readonly problemCode: BriefEvidenceProblemCode | 'unexpected_error'
}

const EXPECTED_PROBLEM_CODE_BY_STATUS: Readonly<Record<number, BriefEvidenceProblemCode>> = {
  400: 'invalid_request',
  401: 'worker_authentication_required',
  403: 'evidence_access_denied',
  409: 'stale_run_input',
  422: 'invalid_evidence_locator',
  503: 'service_unavailable',
}

export const briefSourceRefSchema = z
  .object({
    id: z.uuid(),
    kind: z.literal('Brief'),
    revision: POSITIVE_SAFE_INT,
  })
  .strict()

export const briefFieldReadLocatorSchema = z
  .object({
    kind: z.literal('Field'),
    pointer: z.string().min(1).regex(NON_EMPTY_JSON_POINTER_PATTERN),
  })
  .strict()

export const briefBlockReadLocatorSchema = z
  .object({
    blockId: z.uuid(),
    kind: z.literal('Block'),
  })
  .strict()

export const briefEvidenceReadLocatorSchema = z.discriminatedUnion('kind', [
  briefFieldReadLocatorSchema,
  briefBlockReadLocatorSchema,
])

const briefMoneyValueSchema = z
  .object({
    amount: NONNEGATIVE_SAFE_INT,
    currency: z.string().regex(CURRENCY_CODE_PATTERN),
  })
  .strict()

const briefAddOnSelectionValueSchema = z
  .object({
    addOnId: z.uuid(),
    quantity: POSITIVE_SAFE_INT,
  })
  .strict()

const briefFieldScalarSchema = z.union([z.string().min(1), z.number().finite(), z.boolean()])

export const briefFieldValueSchema = z.union([
  briefFieldScalarSchema,
  briefMoneyValueSchema,
  briefAddOnSelectionValueSchema,
  z.array(briefFieldScalarSchema).min(1),
])

const briefBlockCitationLocatorSchema = z
  .object({
    blockId: z.uuid(),
    kind: z.literal('Block'),
    quote: z.string().min(1),
  })
  .strict()

const briefFieldEvidenceSchema = z
  .object({
    locator: briefFieldReadLocatorSchema,
    source: briefSourceRefSchema,
    value: briefFieldValueSchema,
  })
  .strict()

const briefBlockEvidenceSchema = z
  .object({
    locator: briefBlockCitationLocatorSchema,
    passage: z.string().min(1),
    source: briefSourceRefSchema,
  })
  .strict()

export const briefEvidenceReadResponseSchema = z.union([
  briefFieldEvidenceSchema,
  briefBlockEvidenceSchema,
])

export interface CreateBriefEvidenceClientOptions {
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

export interface BriefEvidenceClient {
  readonly endpointUrl: string
  readBriefEvidence: (
    context: V2CommissionRequestContextValues,
    locator: BriefEvidenceReadLocator,
    options?: { signal?: AbortSignal },
  ) => Promise<BriefEvidenceReadResponse>
}

export function resolveInternalBriefEvidenceUrl(
  internalOrigin: string,
  allowInsecureLoopbackHttp = false,
): URL {
  let parsed: URL
  try {
    parsed = new URL(internalOrigin)
  } catch {
    throw new Error('Internal Brief evidence origin must be a valid HTTPS origin URL')
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('Internal Brief evidence origin must not embed URL credentials')
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new Error('Internal Brief evidence origin must not include a query string or fragment')
  }
  if (PUBLIC_PROXY_PATH_PATTERN.test(parsed.pathname) || parsed.pathname !== '/') {
    throw new Error('Internal Brief evidence origin must be a bare private origin without a path')
  }

  if (parsed.protocol === 'https:') {
    return new URL(BRIEF_EVIDENCE_ENDPOINT_PATH, parsed.origin)
  }
  if (
    allowInsecureLoopbackHttp &&
    parsed.protocol === 'http:' &&
    LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    return new URL(BRIEF_EVIDENCE_ENDPOINT_PATH, parsed.origin)
  }

  throw new Error(
    allowInsecureLoopbackHttp
      ? 'Internal Brief evidence origin must use https:, or loopback http: in test mode'
      : 'Internal Brief evidence origin must use https:',
  )
}

export function validateBearerToken(token: unknown): string {
  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    token.trim() !== token ||
    !OPAQUE_BEARER_TOKEN_PATTERN.test(token)
  ) {
    throw new Error('Worker Bearer service credential must be a non-empty opaque ASCII token')
  }
  return token
}

export function buildBriefEvidenceReadRequest(
  context: V2CommissionRequestContextValues,
  locator: BriefEvidenceReadLocator,
): BriefEvidenceReadRequest {
  const trusted = v2CommissionRequestContextSchema.safeParse(context)
  if (!trusted.success) {
    throw new V2AuthorizationDeniedError()
  }
  const boundBrief = getBoundBriefSourceRef(trusted.data as V2CommissionRequestContextValues)
  const parsedLocator = briefEvidenceReadLocatorSchema.safeParse(locator)
  if (!parsedLocator.success) {
    throw new V2ToolFailedError()
  }
  return {
    commandId: trusted.data.commandId,
    input: cloneAndFreezeRunInput(trusted.data.input),
    mode: V2_COMMISSION_AGENT_MODE,
    schemaVersion: V2_SCHEMA_VERSION,
    locator:
      parsedLocator.data.kind === 'Field'
        ? { kind: 'Field', pointer: parsedLocator.data.pointer }
        : { blockId: parsedLocator.data.blockId, kind: 'Block' },
    source: {
      id: boundBrief.id,
      kind: 'Brief',
      revision: boundBrief.revision,
    },
  }
}

export function parseBriefEvidenceProblem(
  httpStatus: number,
  rawBody: string,
): ParsedBriefEvidenceProblem {
  const expectedCode = EXPECTED_PROBLEM_CODE_BY_STATUS[httpStatus]
  if (!expectedCode) {
    return { httpStatus, problemCode: 'unexpected_error' }
  }
  try {
    const parsed: unknown = JSON.parse(rawBody)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      (parsed as Record<string, unknown>).code === expectedCode &&
      (parsed as Record<string, unknown>).status === httpStatus
    ) {
      return { httpStatus, problemCode: expectedCode }
    }
  } catch {
    // Discard malformed problem bodies without leaking raw text.
  }
  return { httpStatus, problemCode: 'unexpected_error' }
}

export function validateBriefEvidenceReadResponse(
  rawBody: unknown,
  request: BriefEvidenceReadRequest,
): BriefEvidenceReadResponse {
  const parsed = briefEvidenceReadResponseSchema.safeParse(rawBody)
  if (!parsed.success) {
    throw new V2ToolFailedError({ httpStatus: 200 })
  }
  const response = parsed.data
  if (
    response.source.kind !== 'Brief' ||
    response.source.id !== request.source.id ||
    response.source.revision !== request.source.revision
  ) {
    throw new V2ToolFailedError({ httpStatus: 200 })
  }

  if (request.locator.kind === 'Field') {
    if (response.locator.kind !== 'Field' || response.locator.pointer !== request.locator.pointer) {
      throw new V2ToolFailedError({ httpStatus: 200 })
    }
    return response
  }

  if (
    !('passage' in response) ||
    response.locator.kind !== 'Block' ||
    response.locator.blockId !== request.locator.blockId ||
    response.passage !== response.locator.quote
  ) {
    throw new V2ToolFailedError({ httpStatus: 200 })
  }
  return response
}

export function mapBriefEvidenceErrorToFailure(error: unknown): V2NonRetryableFailure {
  if (isV2NonRetryableError(error)) {
    return error.failure
  }
  return createV2NonRetryableFailure('ToolFailed')
}

function createUnavailableError(
  unavailableFailureCode: 'InputUnavailable' | 'ToolFailed',
  httpStatus?: number,
): V2NonRetryableError {
  const meta =
    httpStatus !== undefined
      ? { httpStatus, problemCode: 'service_unavailable' as const }
      : { problemCode: 'service_unavailable' as const }
  return unavailableFailureCode === 'ToolFailed'
    ? new V2ToolFailedError(meta)
    : new V2InputUnavailableError(meta)
}

function mapNonOkResponseToError(
  problem: ParsedBriefEvidenceProblem,
  unavailableFailureCode: 'InputUnavailable' | 'ToolFailed',
): never {
  switch (problem.httpStatus) {
    case 401:
    case 403:
      throw new V2AuthorizationDeniedError(problem)
    case 409:
      throw new V2StaleInputError(problem)
    case 400:
    case 422:
      throw new V2ToolFailedError(problem)
    case 503:
      throw createUnavailableError(unavailableFailureCode, 503)
    default:
      throw new V2ToolFailedError(problem)
  }
}

function buildAbortSignal(timeoutMs: number, callerSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  return callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal
}

export function createBriefEvidenceClient(
  options: CreateBriefEvidenceClientOptions,
): BriefEvidenceClient {
  const endpoint = resolveInternalBriefEvidenceUrl(
    options.internalOrigin,
    options.allowInsecureLoopbackHttp ?? false,
  )
  const timeoutMs = options.timeoutMs ?? DEFAULT_BRIEF_EVIDENCE_TIMEOUT_MS
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new Error('Brief evidence timeoutMs must be a positive integer')
  }

  const staticToken =
    typeof options.bearerToken === 'string' ? validateBearerToken(options.bearerToken) : undefined
  const getBearerToken =
    typeof options.bearerToken === 'function' ? options.bearerToken : () => staticToken!
  const fetchImpl = options.fetch ?? globalThis.fetch
  const unavailableFailureCode = options.unavailableFailureCode ?? 'InputUnavailable'

  return {
    endpointUrl: endpoint.toString(),
    async readBriefEvidence(context, locator, callOptions) {
      const request = buildBriefEvidenceReadRequest(context, locator)
      let token: string
      try {
        token = validateBearerToken(getBearerToken())
      } catch {
        // Fail closed on missing/malformed/throwing dynamic credentials without leaking secrets or transport codes.
        throw new V2AuthorizationDeniedError()
      }

      let response: Response
      try {
        response = await fetchImpl(endpoint, {
          body: JSON.stringify(request),
          credentials: 'omit',
          method: 'POST',
          redirect: 'error',
          signal: buildAbortSignal(timeoutMs, callOptions?.signal),
          headers: {
            accept: 'application/json, application/problem+json',
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
        })
      } catch {
        // Never attach raw transport/fetch causes so credentials or provider classifiers cannot leak/retry.
        throw createUnavailableError(unavailableFailureCode)
      }

      const rawBody = await response.text().catch(() => '')
      if (response.status !== 200) {
        const problem = parseBriefEvidenceProblem(response.status, rawBody)
        mapNonOkResponseToError(problem, unavailableFailureCode)
      }

      let parsedBody: unknown
      try {
        parsedBody = JSON.parse(rawBody)
      } catch {
        throw new V2ToolFailedError({ httpStatus: 200 })
      }
      return validateBriefEvidenceReadResponse(parsedBody, request)
    },
  }
}
