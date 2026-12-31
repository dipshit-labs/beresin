import type {
  AuthorizedQuoteCalculationResult,
  CalculateRunQuoteInput,
} from './calculation-schemas.ts'
import type { CreateInternalV2HttpClientOptions, ParsedInternalV2Problem } from './internal-http.ts'
import type { RunInput, V2CommissionRequestContextValues } from './types.ts'

import {
  authorizedQuoteCalculationResultSchema,
  calculateRunQuoteInputSchema,
  resolveJsonPointer,
} from './calculation-schemas.ts'
import { hasPrivateQueueMetadata, isValidV2Citation } from './events.ts'
import { createInternalV2JsonPoster, parseInternalV2Problem } from './internal-http.ts'
import { cloneAndFreezeRunInput } from './invocation.ts'
import { v2CommissionRequestContextSchema } from './request-context.ts'
import {
  V2_COMMISSION_AGENT_MODE,
  V2_SCHEMA_VERSION,
  V2AuthorizationDeniedError,
  V2ToolFailedError,
} from './types.ts'

export const QUOTE_CALCULATION_ENDPOINT_PATH = '/internal/v2/analysis-runs/quote-calculations'

export const QUOTE_CALCULATION_UNPROCESSABLE_CODES = [
  'missing_required_addon_group',
  'addon_quantity_exceeds_maximum',
  'duplicate_addon_selection',
  'duplicate_linked_addon_selection',
  'conflicting_addon_selection',
  'invalid_addon_selection',
  'pricing_calculation_overflow',
  'currency_mismatch',
] as const

export type QuoteCalculationUnprocessableCode =
  (typeof QUOTE_CALCULATION_UNPROCESSABLE_CODES)[number]

export type QuoteCalculationProblemCode =
  | 'invalid_request'
  | 'worker_authentication_required'
  | 'pricing_access_denied'
  | 'stale_run_input'
  | QuoteCalculationUnprocessableCode
  | 'service_unavailable'

export type ParsedQuoteCalculationProblem = ParsedInternalV2Problem<QuoteCalculationProblemCode>

const EXPECTED_QUOTE_PROBLEM_CODES_BY_STATUS: Readonly<
  Record<number, ReadonlySet<QuoteCalculationProblemCode>>
> = {
  400: new Set(['invalid_request']),
  401: new Set(['worker_authentication_required']),
  403: new Set(['pricing_access_denied']),
  409: new Set(['stale_run_input']),
  422: new Set(QUOTE_CALCULATION_UNPROCESSABLE_CODES),
  503: new Set(['service_unavailable']),
}

const CANONICAL_QUOTE_POINTERS = [
  '/totalAmount',
  '/addOnsSubtotal',
  '/customItemsSubtotal',
  '/estimatedTurnaroundWorkingDays',
] as const

export interface InternalQuoteCalculationRequest {
  readonly answers: CalculateRunQuoteInput['answers']
  readonly commandId: string
  readonly input: RunInput
  readonly intendedUse?: string
  readonly mode: typeof V2_COMMISSION_AGENT_MODE
  readonly schemaVersion: typeof V2_SCHEMA_VERSION
  readonly selections: CalculateRunQuoteInput['selections']
}

export interface QuoteCalculationClient {
  calculateRunQuote: (
    context: V2CommissionRequestContextValues,
    input: CalculateRunQuoteInput,
    options?: { signal?: AbortSignal },
  ) => Promise<AuthorizedQuoteCalculationResult>
  readonly endpointUrl: string
}

export function buildRunQuoteCalculationRequest(
  context: V2CommissionRequestContextValues,
  input: CalculateRunQuoteInput,
): InternalQuoteCalculationRequest {
  const trusted = v2CommissionRequestContextSchema.safeParse(context)
  if (!trusted.success) {
    throw new V2AuthorizationDeniedError()
  }
  const parsedInput = calculateRunQuoteInputSchema.safeParse(input)
  if (!parsedInput.success) {
    throw new V2ToolFailedError()
  }
  return {
    answers: parsedInput.data.answers,
    commandId: trusted.data.commandId,
    input: cloneAndFreezeRunInput(trusted.data.input),
    ...(parsedInput.data.intendedUse !== undefined
      ? { intendedUse: parsedInput.data.intendedUse }
      : {}),
    mode: V2_COMMISSION_AGENT_MODE,
    schemaVersion: V2_SCHEMA_VERSION,
    selections: parsedInput.data.selections,
  }
}

export function parseQuoteCalculationProblem(
  httpStatus: number,
  rawBody: string,
): ParsedQuoteCalculationProblem {
  return parseInternalV2Problem(httpStatus, rawBody, EXPECTED_QUOTE_PROBLEM_CODES_BY_STATUS)
}

function validateQuoteBindings(
  result: AuthorizedQuoteCalculationResult,
  request: InternalQuoteCalculationRequest,
): boolean {
  return (
    result.quoteRef.kind === 'QuoteCalculation' &&
    result.quoteRef.id === result.calculationId &&
    result.commissionId === request.input.commissionId &&
    result.serviceId === request.input.serviceId &&
    result.serviceRevision === request.input.serviceRevision
  )
}

function collectQuoteCurrencies(result: AuthorizedQuoteCalculationResult): string[] {
  const currencies = [
    result.basePrice.currency,
    result.addOnsSubtotal.currency,
    result.customItemsSubtotal.currency,
    result.totalAmount.currency,
  ]
  for (const line of result.addOnLines) {
    currencies.push(line.resolvedUnitAmount.currency, line.lineAmount.currency)
    if (line.unitRule.kind === 'fixed') currencies.push(line.unitRule.unitAmount.currency)
  }
  for (const item of result.customItems) {
    currencies.push(item.resolvedUnitAmount.currency, item.lineAmount.currency)
    if (item.unitRule.kind === 'fixed') currencies.push(item.unitRule.unitAmount.currency)
  }
  for (const suggestion of result.policySuggestions) {
    if (suggestion.proposedUnitRule?.kind === 'fixed') {
      currencies.push(suggestion.proposedUnitRule.unitAmount.currency)
    }
  }
  return currencies
}

function validateQuoteCurrencies(result: AuthorizedQuoteCalculationResult): boolean {
  const expected = result.basePrice.currency
  return collectQuoteCurrencies(result).every(currency => currency === expected)
}

function validateQuoteCitationsAndLocators(result: AuthorizedQuoteCalculationResult): boolean {
  const embeddedCitations = [
    ...result.policySuggestions.flatMap(suggestion => suggestion.citations),
    ...result.undocumentedConditions.flatMap(condition => condition.citations),
    ...result.customItems.flatMap(item => item.citations ?? []),
  ]
  if (!embeddedCitations.every(citation => isValidV2Citation(citation))) {
    return false
  }

  const linePointers = [
    ...CANONICAL_QUOTE_POINTERS,
    ...result.addOnLines.map((_, index) => `/addOnLines/${index}/lineAmount`),
    ...result.customItems.map((_, index) => `/customItems/${index}/lineAmount`),
  ]
  return linePointers.every(
    pointer =>
      resolveJsonPointer(result, pointer).found &&
      isValidV2Citation({
        locator: { kind: 'CalculationLine', pointer },
        source: result.quoteRef,
      }),
  )
}

export function validateRunQuoteResponse(
  rawBody: unknown,
  request: InternalQuoteCalculationRequest,
): AuthorizedQuoteCalculationResult {
  if (hasPrivateQueueMetadata(rawBody)) {
    throw new V2ToolFailedError({ httpStatus: 200 })
  }
  const parsed = authorizedQuoteCalculationResultSchema.safeParse(rawBody)
  if (!parsed.success) {
    throw new V2ToolFailedError({ httpStatus: 200 })
  }
  const result = parsed.data
  if (
    !validateQuoteBindings(result, request) ||
    !validateQuoteCurrencies(result) ||
    !validateQuoteCitationsAndLocators(result)
  ) {
    throw new V2ToolFailedError({ httpStatus: 200 })
  }
  return result
}

export function createQuoteCalculationClient(
  options: CreateInternalV2HttpClientOptions,
): QuoteCalculationClient {
  const poster = createInternalV2JsonPoster(options, {
    endpointPath: QUOTE_CALCULATION_ENDPOINT_PATH,
    expectedCodesByStatus: EXPECTED_QUOTE_PROBLEM_CODES_BY_STATUS,
    label: 'Internal Quote calculation',
    timeoutLabel: 'Quote calculation',
  })

  return {
    endpointUrl: poster.endpointUrl,
    async calculateRunQuote(context, input, callOptions) {
      const request = buildRunQuoteCalculationRequest(context, input)
      const parsedBody = await poster.post(request, callOptions?.signal)
      return validateRunQuoteResponse(parsedBody, request)
    },
  }
}
