import type {
  AuthorizedScheduleCalculationResult,
  CalculateRunScheduleInput,
} from './calculation-schemas.ts'
import type { CreateInternalV2HttpClientOptions, ParsedInternalV2Problem } from './internal-http.ts'
import type { RunInput, V2CommissionRequestContextValues } from './types.ts'

import {
  authorizedScheduleCalculationResultSchema,
  calculateRunScheduleInputSchema,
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

export const SCHEDULE_CALCULATION_ENDPOINT_PATH = '/internal/v2/analysis-runs/schedule-calculations'

export const SCHEDULE_CALCULATION_UNPROCESSABLE_CODES = [
  'invalid_date_range',
  'invalid_time_zone',
  'invalid_working_hours',
  'invalid_calendar_exception',
  'turnaround_projection_exceeded',
  'quote_calculation_mismatch',
] as const

export type ScheduleCalculationUnprocessableCode =
  (typeof SCHEDULE_CALCULATION_UNPROCESSABLE_CODES)[number]

export type ScheduleCalculationProblemCode =
  | 'invalid_request'
  | 'worker_authentication_required'
  | 'schedule_access_denied'
  | 'stale_run_input'
  | ScheduleCalculationUnprocessableCode
  | 'service_unavailable'

export type ParsedScheduleCalculationProblem =
  ParsedInternalV2Problem<ScheduleCalculationProblemCode>

const EXPECTED_SCHEDULE_PROBLEM_CODES_BY_STATUS: Readonly<
  Record<number, ReadonlySet<ScheduleCalculationProblemCode>>
> = {
  400: new Set(['invalid_request']),
  401: new Set(['worker_authentication_required']),
  403: new Set(['schedule_access_denied']),
  409: new Set(['stale_run_input']),
  422: new Set(SCHEDULE_CALCULATION_UNPROCESSABLE_CODES),
  503: new Set(['service_unavailable']),
}

const CANONICAL_SCHEDULE_POINTERS = [
  '/capacity/peakCount',
  '/capacity/busiestDates',
  '/capacity/riskState',
  '/capacity/softLimit',
  '/capacity/dailyBreakdown/0/totalCount',
  '/dates/projectedDeliveryDate',
  '/dates/earliestFeasibleDeliveryDate',
  '/turnaround/estimatedTurnaroundWorkingDays',
  '/turnaround/partialWorkingDaysCount',
  '/alternatives/outcome',
] as const

export interface InternalScheduleCalculationRequest {
  readonly commandId: string
  readonly estimatedTurnaroundWorkingDays: number
  readonly input: RunInput
  readonly mode: typeof V2_COMMISSION_AGENT_MODE
  readonly projectionOrigin: 'proposed_start'
  readonly proposedDeliveryDate?: string
  readonly proposedStartDate: string
  readonly quoteRef?: {
    readonly id: string
    readonly kind: 'QuoteCalculation'
  }
  readonly schemaVersion: typeof V2_SCHEMA_VERSION
}

export interface ScheduleCalculationClient {
  calculateRunSchedule: (
    context: V2CommissionRequestContextValues,
    input: CalculateRunScheduleInput,
    options?: { signal?: AbortSignal },
  ) => Promise<AuthorizedScheduleCalculationResult>
  readonly endpointUrl: string
}

export function buildRunScheduleCalculationRequest(
  context: V2CommissionRequestContextValues,
  input: CalculateRunScheduleInput,
): InternalScheduleCalculationRequest {
  const trusted = v2CommissionRequestContextSchema.safeParse(context)
  if (!trusted.success) {
    throw new V2AuthorizationDeniedError()
  }
  const parsedInput = calculateRunScheduleInputSchema.safeParse(input)
  if (!parsedInput.success) {
    throw new V2ToolFailedError()
  }
  return {
    commandId: trusted.data.commandId,
    estimatedTurnaroundWorkingDays: parsedInput.data.estimatedTurnaroundWorkingDays,
    input: cloneAndFreezeRunInput(trusted.data.input),
    mode: V2_COMMISSION_AGENT_MODE,
    projectionOrigin: 'proposed_start',
    ...(parsedInput.data.proposedDeliveryDate !== undefined
      ? { proposedDeliveryDate: parsedInput.data.proposedDeliveryDate }
      : {}),
    proposedStartDate: parsedInput.data.proposedStartDate,
    ...(parsedInput.data.quoteRef !== undefined ? { quoteRef: parsedInput.data.quoteRef } : {}),
    schemaVersion: V2_SCHEMA_VERSION,
  }
}

export function parseScheduleCalculationProblem(
  httpStatus: number,
  rawBody: string,
): ParsedScheduleCalculationProblem {
  return parseInternalV2Problem(httpStatus, rawBody, EXPECTED_SCHEDULE_PROBLEM_CODES_BY_STATUS)
}

function validateScheduleRefMatch(
  actual: AuthorizedScheduleCalculationResult['quoteRef'],
  expected: InternalScheduleCalculationRequest['quoteRef'],
): boolean {
  if (expected === undefined) return actual === undefined
  return actual !== undefined && actual.kind === 'QuoteCalculation' && actual.id === expected.id
}

function validateScheduleBindings(
  result: AuthorizedScheduleCalculationResult,
  request: InternalScheduleCalculationRequest,
): boolean {
  const expectedRangeEnd = request.proposedDeliveryDate ?? result.turnaround.projectedDeliveryDate
  const hasPreferredDeadline = result.dates.clientPreferredDeadline !== undefined
  const hasProposedDelivery = result.dates.proposedDeliveryDate !== undefined
  const startCountedConsistent =
    result.turnaround.startDateCountedAsDayOne ===
    (result.turnaround.firstWorkingDate === result.turnaround.projectionStartDate)
  const projectedFlagConsistent =
    hasPreferredDeadline ===
    (result.deadlineAssessment.preferredDeadlineMetByProjectedDelivery !== undefined)
  const proposedFlagConsistent =
    (hasPreferredDeadline && hasProposedDelivery) ===
    (result.deadlineAssessment.preferredDeadlineMetByProposedDelivery !== undefined)

  return (
    startCountedConsistent &&
    projectedFlagConsistent &&
    proposedFlagConsistent &&
    result.scheduleRef.kind === 'ScheduleCalculation' &&
    result.scheduleRef.id === result.calculationId &&
    result.commissionId === request.input.commissionId &&
    result.turnaround.projectionOrigin === 'proposed_start' &&
    result.turnaround.projectionStartDate === request.proposedStartDate &&
    result.dates.proposedStartDate === request.proposedStartDate &&
    result.dates.proposedDeliveryDate === request.proposedDeliveryDate &&
    result.turnaround.estimatedTurnaroundWorkingDays === request.estimatedTurnaroundWorkingDays &&
    result.turnaround.countedWorkingDays === request.estimatedTurnaroundWorkingDays &&
    result.turnaround.projectedDeliveryDate === result.dates.projectedDeliveryDate &&
    result.turnaround.partialWorkingDaysCount === result.turnaround.partialWorkingDates.length &&
    result.dates.evaluatedRange.startDate === request.proposedStartDate &&
    result.dates.evaluatedRange.endDate === expectedRangeEnd &&
    result.dates.evaluatedRange.startDate <= result.dates.evaluatedRange.endDate &&
    validateScheduleRefMatch(result.quoteRef, request.quoteRef) &&
    (result.draftRevision === undefined || result.draftRevision === request.input.draftRevision)
  )
}

function validateScheduleAlternatives(result: AuthorizedScheduleCalculationResult): boolean {
  const itemsValid = result.alternatives.items.every(
    item =>
      item.partialWorkingDaysCount === item.partialWorkingDates.length &&
      item.startDate <= item.deliveryDate,
  )
  if (!itemsValid) return false
  if (result.capacity.riskState !== 'over_capacity') {
    return result.dates.earliestFeasibleDeliveryDate === result.turnaround.projectedDeliveryDate
  }
  if (result.alternatives.outcome === 'alternatives_found') {
    return result.dates.earliestFeasibleDeliveryDate === result.alternatives.items[0]?.deliveryDate
  }
  return result.dates.earliestFeasibleDeliveryDate === null
}

function validateScheduleLocators(result: AuthorizedScheduleCalculationResult): boolean {
  const pointers = [
    ...CANONICAL_SCHEDULE_POINTERS,
    ...result.capacity.dailyBreakdown.map(
      (_, index) => `/capacity/dailyBreakdown/${index}/totalCount`,
    ),
  ]
  return pointers.every(
    pointer =>
      resolveJsonPointer(result, pointer).found &&
      isValidV2Citation({
        locator: { kind: 'CalculationLine', pointer },
        source: result.scheduleRef,
      }),
  )
}

export function validateRunScheduleResponse(
  rawBody: unknown,
  request: InternalScheduleCalculationRequest,
): AuthorizedScheduleCalculationResult {
  if (hasPrivateQueueMetadata(rawBody)) {
    throw new V2ToolFailedError({ httpStatus: 200 })
  }
  const parsed = authorizedScheduleCalculationResultSchema.safeParse(rawBody)
  if (!parsed.success) {
    throw new V2ToolFailedError({ httpStatus: 200 })
  }
  const result = parsed.data
  if (
    !validateScheduleBindings(result, request) ||
    !validateScheduleAlternatives(result) ||
    !validateScheduleLocators(result)
  ) {
    throw new V2ToolFailedError({ httpStatus: 200 })
  }
  return result
}

export function createScheduleCalculationClient(
  options: CreateInternalV2HttpClientOptions,
): ScheduleCalculationClient {
  const poster = createInternalV2JsonPoster(options, {
    endpointPath: SCHEDULE_CALCULATION_ENDPOINT_PATH,
    expectedCodesByStatus: EXPECTED_SCHEDULE_PROBLEM_CODES_BY_STATUS,
    label: 'Internal Schedule calculation',
    timeoutLabel: 'Schedule calculation',
  })

  return {
    endpointUrl: poster.endpointUrl,
    async calculateRunSchedule(context, input, callOptions) {
      const request = buildRunScheduleCalculationRequest(context, input)
      const parsedBody = await poster.post(request, callOptions?.signal)
      return validateRunScheduleResponse(parsedBody, request)
    },
  }
}
