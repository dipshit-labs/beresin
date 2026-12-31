import type { CreateInternalV2HttpClientOptions, ParsedInternalV2Problem } from './internal-http.ts'
import type {
  BriefSourceRef,
  RunInput,
  V2CommissionRequestContextValues,
  V2NonRetryableFailure,
} from './types.ts'

import { z } from 'zod'

import {
  createInternalV2JsonPoster,
  DEFAULT_INTERNAL_V2_TIMEOUT_MS,
  mapInternalV2ErrorToFailure,
  NON_EMPTY_JSON_POINTER_PATTERN,
  parseInternalV2Problem,
  resolveInternalV2EndpointUrl,
  validateBearerToken,
} from './internal-http.ts'
import { cloneAndFreezeRunInput } from './invocation.ts'
import { getBoundBriefSourceRef, v2CommissionRequestContextSchema } from './request-context.ts'
import {
  V2_COMMISSION_AGENT_MODE,
  V2_SCHEMA_VERSION,
  V2AuthorizationDeniedError,
  V2ToolFailedError,
} from './types.ts'

export { NON_EMPTY_JSON_POINTER_PATTERN, validateBearerToken }

export const BRIEF_EVIDENCE_ENDPOINT_PATH = '/internal/v2/analysis-runs/brief-evidence'
export const DEFAULT_BRIEF_EVIDENCE_TIMEOUT_MS = DEFAULT_INTERNAL_V2_TIMEOUT_MS

const POSITIVE_SAFE_INT = z.number().int().min(1)
const NONNEGATIVE_SAFE_INT = z.number().int().min(0)
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/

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

export type ParsedBriefEvidenceProblem = ParsedInternalV2Problem<BriefEvidenceProblemCode>

const EXPECTED_PROBLEM_CODES_BY_STATUS: Readonly<
  Record<number, ReadonlySet<BriefEvidenceProblemCode>>
> = {
  400: new Set(['invalid_request']),
  401: new Set(['worker_authentication_required']),
  403: new Set(['evidence_access_denied']),
  409: new Set(['stale_run_input']),
  422: new Set(['invalid_evidence_locator']),
  503: new Set(['service_unavailable']),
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

const briefFieldScalarSchema = z.union([z.string().min(1), z.number(), z.boolean()])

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

export type CreateBriefEvidenceClientOptions = CreateInternalV2HttpClientOptions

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
  return resolveInternalV2EndpointUrl(
    internalOrigin,
    BRIEF_EVIDENCE_ENDPOINT_PATH,
    allowInsecureLoopbackHttp,
    'Internal Brief evidence',
  )
}

export function buildBriefEvidenceReadRequest(
  context: V2CommissionRequestContextValues,
  locator: BriefEvidenceReadLocator,
): BriefEvidenceReadRequest {
  const trusted = v2CommissionRequestContextSchema.safeParse(context)
  if (!trusted.success) {
    throw new V2AuthorizationDeniedError()
  }
  const boundBrief = getBoundBriefSourceRef(trusted.data)
  const parsedLocator = briefEvidenceReadLocatorSchema.safeParse(locator)
  if (!parsedLocator.success) {
    throw new V2ToolFailedError()
  }
  return {
    commandId: trusted.data.commandId,
    input: cloneAndFreezeRunInput(trusted.data.input),
    locator: parsedLocator.data,
    mode: V2_COMMISSION_AGENT_MODE,
    schemaVersion: V2_SCHEMA_VERSION,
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
  return parseInternalV2Problem(httpStatus, rawBody, EXPECTED_PROBLEM_CODES_BY_STATUS)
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
    response.locator.blockId !== request.locator.blockId ||
    response.passage !== response.locator.quote
  ) {
    throw new V2ToolFailedError({ httpStatus: 200 })
  }
  return response
}

export function mapBriefEvidenceErrorToFailure(error: unknown): V2NonRetryableFailure {
  return mapInternalV2ErrorToFailure(error)
}

export function createBriefEvidenceClient(
  options: CreateBriefEvidenceClientOptions,
): BriefEvidenceClient {
  const poster = createInternalV2JsonPoster(options, {
    endpointPath: BRIEF_EVIDENCE_ENDPOINT_PATH,
    expectedCodesByStatus: EXPECTED_PROBLEM_CODES_BY_STATUS,
    label: 'Internal Brief evidence',
    timeoutLabel: 'Brief evidence',
  })

  return {
    endpointUrl: poster.endpointUrl,
    async readBriefEvidence(context, locator, callOptions) {
      const request = buildBriefEvidenceReadRequest(context, locator)
      const parsedBody = await poster.post(request, callOptions?.signal)
      return validateBriefEvidenceReadResponse(parsedBody, request)
    },
  }
}
