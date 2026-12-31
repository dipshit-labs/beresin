import { z } from 'zod'

import { isStrictJsonEqual } from './events.ts'
import { NON_EMPTY_JSON_POINTER_PATTERN } from './internal-http.ts'
import { CALCULATION_SOURCE_KINDS, VERSIONED_SOURCE_KINDS } from './types.ts'

export const POSITIVE_SAFE_INT = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
export const NONNEGATIVE_SAFE_INT = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const IANA_TIME_ZONE_PATTERN = /^(?:UTC|[A-Za-z_]+(?:\/[\w+.-]+){1,2})$/
const ARRAY_INDEX_PATTERN = /^(?:0|[1-9]\d*)$/

const nonEmptyText = z.string().min(1)
const coordinateSchema = z.number().min(0).max(1)
const jsonPointerSchema = nonEmptyText.regex(NON_EMPTY_JSON_POINTER_PATTERN)

export function isValidCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const parsed = new Date(0)
  parsed.setUTCFullYear(year, month - 1, day)
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  )
}

export function isValidIanaTimeZone(value: string): boolean {
  if (value === 'Local' || value.length < 1 || value.length > 128) return false
  if (!IANA_TIME_ZONE_PATTERN.test(value)) return false
  try {
    const formatter = new Intl.DateTimeFormat(undefined, { timeZone: value })
    void formatter.resolvedOptions()
    return true
  } catch {
    return false
  }
}

export function hasUniqueStrings(items: readonly string[]): boolean {
  return new Set(items).size === items.length
}

export function hasUniqueJsonItems(items: readonly unknown[]): boolean {
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      if (isStrictJsonEqual(items[i], items[j])) return false
    }
  }
  return true
}

export function resolveJsonPointer(
  target: unknown,
  pointer: string,
): { found: boolean; value: unknown } {
  if (!NON_EMPTY_JSON_POINTER_PATTERN.test(pointer)) {
    return { found: false, value: undefined }
  }
  const segments = pointer
    .slice(1)
    .split('/')
    .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
  let current: unknown = target
  for (const segment of segments) {
    if (current === null || typeof current !== 'object') {
      return { found: false, value: undefined }
    }
    if (Array.isArray(current)) {
      if (!ARRAY_INDEX_PATTERN.test(segment)) {
        return { found: false, value: undefined }
      }
      const index = Number(segment)
      if (!Number.isSafeInteger(index) || index < 0 || index >= current.length) {
        return { found: false, value: undefined }
      }
      current = current[index]
      continue
    }
    if (!Object.hasOwn(current, segment)) {
      return { found: false, value: undefined }
    }
    current = (current as Record<string, unknown>)[segment]
  }
  return { found: true, value: current }
}

export const calendarDateSchema = z
  .string()
  .regex(DATE_PATTERN)
  .refine(isValidCalendarDate, 'Invalid calendar date')

export const rfc3339TimestampSchema = z.iso.datetime({ offset: true })

export const ianaTimeZoneSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(IANA_TIME_ZONE_PATTERN)
  .refine(isValidIanaTimeZone, 'Invalid IANA time zone')

export const moneySchema = z
  .object({
    amount: NONNEGATIVE_SAFE_INT,
    currency: z.string().regex(CURRENCY_CODE_PATTERN),
  })
  .strict()

export const servicePolicySourceRefSchema = z
  .object({
    id: z.uuid(),
    kind: z.literal('ServicePolicy'),
    revision: POSITIVE_SAFE_INT,
  })
  .strict()

export const quoteCalculationRefSchema = z
  .object({
    id: z.uuid(),
    kind: z.literal('QuoteCalculation'),
  })
  .strict()

export const scheduleCalculationRefSchema = z
  .object({
    id: z.uuid(),
    kind: z.literal('ScheduleCalculation'),
  })
  .strict()

export const linkedFormChoiceRefSchema = z
  .object({
    fieldId: z.uuid(),
    optionId: z.uuid(),
  })
  .strict()

export const pricingUnitRuleSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('fixed'),
      unitAmount: moneySchema,
    })
    .strict(),
  z
    .object({
      basisPoints: NONNEGATIVE_SAFE_INT,
      kind: z.literal('percentage'),
    })
    .strict(),
])

const versionedSourceRefSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(VERSIONED_SOURCE_KINDS),
    revision: POSITIVE_SAFE_INT,
  })
  .strict()

const fileSourceRefSchema = z
  .object({
    id: z.uuid(),
    kind: z.literal('File'),
    revision: POSITIVE_SAFE_INT,
  })
  .strict()

const calculationRefSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(CALCULATION_SOURCE_KINDS),
  })
  .strict()

const fieldLocatorSchema = z
  .object({
    kind: z.literal('Field'),
    pointer: jsonPointerSchema,
  })
  .strict()

const blockLocatorSchema = z
  .object({
    blockId: z.uuid(),
    kind: z.literal('Block'),
    quote: nonEmptyText,
  })
  .strict()

const fileRegionLocatorSchema = z
  .object({
    bottom: coordinateSchema,
    kind: z.literal('FileRegion'),
    left: coordinateSchema,
    page: POSITIVE_SAFE_INT.optional(),
    right: coordinateSchema,
    top: coordinateSchema,
  })
  .strict()

const calculationLineLocatorSchema = z
  .object({
    kind: z.literal('CalculationLine'),
    pointer: jsonPointerSchema,
  })
  .strict()

export const v2CitationSchema = z.union([
  z
    .object({
      locator: z.union([fieldLocatorSchema, blockLocatorSchema]),
      source: versionedSourceRefSchema,
    })
    .strict(),
  z
    .object({
      locator: fileRegionLocatorSchema,
      source: fileSourceRefSchema,
    })
    .strict(),
  z
    .object({
      locator: calculationLineLocatorSchema,
      source: calculationRefSchema,
    })
    .strict(),
])

export const briefAnswerInputSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('text'),
      fieldId: z.uuid(),
      value: nonEmptyText,
    })
    .strict(),
  z
    .object({
      type: z.literal('choice'),
      fieldId: z.uuid(),
      value: z.array(z.uuid()).min(1).refine(hasUniqueStrings, 'Choice option IDs must be unique'),
    })
    .strict(),
  z
    .object({
      type: z.literal('number'),
      fieldId: z.uuid(),
      value: z.number().finite(),
    })
    .strict(),
  z
    .object({
      type: z.literal('date'),
      fieldId: z.uuid(),
      value: calendarDateSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('files'),
      fieldId: z.uuid(),
      value: z
        .array(z.uuid())
        .min(1)
        .max(5)
        .refine(hasUniqueStrings, 'File answer IDs must be unique'),
    })
    .strict(),
])

export const briefAddOnSelectionSchema = z
  .object({
    addOnId: z.uuid(),
    quantity: POSITIVE_SAFE_INT,
  })
  .strict()

export const calculateRunQuoteInputSchema = z
  .object({
    intendedUse: nonEmptyText.optional(),
    answers: z
      .array(briefAnswerInputSchema)
      .refine(hasUniqueJsonItems, 'Duplicate answers are not permitted'),
    selections: z
      .array(briefAddOnSelectionSchema)
      .refine(hasUniqueJsonItems, 'Duplicate selections are not permitted'),
  })
  .strict()

const pricingCalculationPolicySchema = z
  .object({
    compounding: z.literal(false),
    feeAdjustsDates: z.literal(false),
    percentageBase: z.literal('base_price_only'),
    roundingMode: z.literal('half_up_per_unit'),
  })
  .strict()

function validateTurnaroundFields(
  value: {
    additionalTurnaroundEnabled: boolean
    additionalWorkingDays: number
    additionalWorkingDaysPerUnit: number
  },
  ctx: z.RefinementCtx,
): void {
  if (!value.additionalTurnaroundEnabled) {
    if (value.additionalWorkingDaysPerUnit !== 0 || value.additionalWorkingDays !== 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'Disabled additional turnaround must report zero extra Working Days',
      })
    }
    return
  }
  if (value.additionalWorkingDaysPerUnit < 1 || value.additionalWorkingDays < 1) {
    ctx.addIssue({
      code: 'custom',
      message: 'Enabled additional turnaround must report positive extra Working Days',
    })
  }
}

const authorizedCalculatedAddOnLineSchema = z
  .object({
    additionalTurnaroundEnabled: z.boolean(),
    additionalWorkingDays: NONNEGATIVE_SAFE_INT,
    additionalWorkingDaysPerUnit: NONNEGATIVE_SAFE_INT,
    addOnId: z.uuid(),
    groupId: z.uuid(),
    groupLabel: nonEmptyText,
    label: nonEmptyText,
    lineAmount: moneySchema,
    linkedFormChoice: linkedFormChoiceRefSchema.optional(),
    quantity: POSITIVE_SAFE_INT,
    resolvedUnitAmount: moneySchema,
    selectionSource: z.enum(['standalone', 'linked_choice']),
    unitRule: pricingUnitRuleSchema,
    visibility: z.enum(['client_selectable', 'quote_only']),
  })
  .strict()
  .superRefine((line, ctx) => {
    if (line.visibility === 'quote_only' && line.selectionSource !== 'standalone') {
      ctx.addIssue({
        code: 'custom',
        message: 'quote_only Add-on line must use standalone selectionSource',
      })
    }
    if (line.selectionSource === 'linked_choice' && line.linkedFormChoice === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'linked_choice Add-on line requires linkedFormChoice',
      })
    }
    if (line.selectionSource !== 'linked_choice' && line.linkedFormChoice !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'standalone Add-on line must omit linkedFormChoice',
      })
    }
    validateTurnaroundFields(line, ctx)
  })

const policyChargeSuggestionSchema = z
  .object({
    citations: z.array(v2CitationSchema).min(1),
    confirmedItemId: z.uuid().optional(),
    includedInTotal: z.literal(false),
    label: nonEmptyText,
    proposedQuantity: POSITIVE_SAFE_INT.optional(),
    proposedUnitRule: pricingUnitRuleSchema.optional(),
    status: z.enum(['pending_confirmation', 'confirmed', 'dismissed']),
    suggestionId: z.uuid(),
  })
  .strict()
  .superRefine((suggestion, ctx) => {
    if (!suggestion.citations.some(citation => citation.source.kind === 'ServicePolicy')) {
      ctx.addIssue({
        code: 'custom',
        message: 'PolicyChargeSuggestion requires at least one ServicePolicy citation',
      })
    }
    if (suggestion.status === 'confirmed' && suggestion.confirmedItemId === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'Confirmed PolicyChargeSuggestion requires confirmedItemId',
      })
    }
    if (suggestion.status !== 'confirmed' && suggestion.confirmedItemId !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'Unconfirmed PolicyChargeSuggestion must omit confirmedItemId',
      })
    }
  })

const undocumentedPricingConditionSchema = z
  .object({
    citations: z.array(v2CitationSchema).min(1),
    conditionId: z.uuid(),
    summary: nonEmptyText,
  })
  .strict()

const confirmedCustomQuoteItemLineSchema = z
  .object({
    additionalTurnaroundEnabled: z.boolean(),
    additionalWorkingDays: NONNEGATIVE_SAFE_INT,
    additionalWorkingDaysPerUnit: NONNEGATIVE_SAFE_INT,
    catalogMutation: z.literal('none'),
    citations: z.array(v2CitationSchema).min(1).optional(),
    confirmedByDesigner: z.literal(true),
    itemId: z.uuid(),
    label: nonEmptyText,
    lineAmount: moneySchema,
    quantity: POSITIVE_SAFE_INT,
    resolvedUnitAmount: moneySchema,
    scope: z.literal('commission_only'),
    sourceSuggestionId: z.uuid().optional(),
    unitRule: pricingUnitRuleSchema,
  })
  .strict()
  .superRefine(validateTurnaroundFields)

export const authorizedQuoteCalculationResultSchema = z
  .object({
    additionalWorkingDays: NONNEGATIVE_SAFE_INT,
    addOnLines: z.array(authorizedCalculatedAddOnLineSchema),
    addOnsSubtotal: moneySchema,
    baseEstimatedTurnaroundWorkingDays: POSITIVE_SAFE_INT,
    basePrice: moneySchema,
    calculationId: z.uuid(),
    catalogMutated: z.literal(false),
    commissionId: z.uuid(),
    commitment: z.literal('quote_not_proposal'),
    customItems: z.array(confirmedCustomQuoteItemLineSchema),
    customItemsSubtotal: moneySchema,
    effectivePolicyRef: servicePolicySourceRefSchema.optional(),
    estimatedTurnaroundWorkingDays: POSITIVE_SAFE_INT,
    newerServiceRevisionAvailable: z.boolean().optional(),
    path: z.literal('authorized_quote'),
    policySuggestions: z.array(policyChargeSuggestionSchema),
    pricingBasis: pricingCalculationPolicySchema,
    quoteRef: quoteCalculationRefSchema,
    serviceId: z.uuid(),
    serviceRevision: POSITIVE_SAFE_INT,
    totalAmount: moneySchema,
    undocumentedConditions: z.array(undocumentedPricingConditionSchema),
  })
  .strict()

export const calculateRunScheduleInputSchema = z
  .object({
    estimatedTurnaroundWorkingDays: POSITIVE_SAFE_INT,
    projectionOrigin: z.literal('proposed_start').optional(),
    proposedDeliveryDate: calendarDateSchema.optional(),
    proposedStartDate: calendarDateSchema,
    quoteRef: quoteCalculationRefSchema.optional(),
  })
  .strict()

const uniqueDateArraySchema = z
  .array(calendarDateSchema)
  .refine(hasUniqueStrings, 'Dates must be unique')

const allDayDateRangeSchema = z
  .object({
    endDate: calendarDateSchema,
    startDate: calendarDateSchema,
  })
  .strict()

const agreementDateRangeSchema = z
  .object({
    deliveryDate: calendarDateSchema,
    startDate: calendarDateSchema,
  })
  .strict()

const scheduleCalculationPolicySchema = z
  .object({
    allDayBoundary: z.literal('start_inclusive_end_inclusive'),
    alternativeSearchWindowCalendarDays: z.literal(90),
    dailyCountRule: z.literal('distinct_items_including_proposed_once_per_local_date'),
    feeShortensTurnaround: z.literal(false),
    hourlyWeightingEnabled: z.literal(false),
    maxAlternatives: z.literal(3),
    overnightSplit: z.literal('midnight_workspace_time_zone'),
    partialWorkingDayRule: z.literal('counts_as_one_working_day_reported_separately'),
    softLimitEqualityIsOverload: z.literal(false),
    startDayRule: z.literal('proposed_or_agreed_start_inclusive_if_working'),
    timedBoundary: z.literal('start_inclusive_end_exclusive'),
  })
  .strict()

const scheduleTurnaroundProjectionSchema = z
  .object({
    countedWorkingDays: POSITIVE_SAFE_INT,
    estimatedTurnaroundWorkingDays: POSITIVE_SAFE_INT,
    firstWorkingDate: calendarDateSchema,
    partialWorkingDates: uniqueDateArraySchema,
    partialWorkingDaysCount: NONNEGATIVE_SAFE_INT,
    projectedDeliveryDate: calendarDateSchema,
    projectionOrigin: z.enum(['proposed_start', 'agreed_start']),
    projectionStartDate: calendarDateSchema,
    skippedUnavailableDates: uniqueDateArraySchema,
    startDateCountedAsDayOne: z.boolean(),
  })
  .strict()

const scheduleDistinctDatesSchema = z
  .object({
    agreementDates: agreementDateRangeSchema.optional(),
    clientPreferredDeadline: calendarDateSchema.optional(),
    earliestFeasibleDeliveryDate: calendarDateSchema.nullable(),
    evaluatedRange: allDayDateRangeSchema,
    projectedDeliveryDate: calendarDateSchema,
    proposedDeliveryDate: calendarDateSchema.optional(),
    proposedStartDate: calendarDateSchema.optional(),
  })
  .strict()

export const deadlineConflictCodeSchema = z.enum([
  'projected_delivery_after_preferred_deadline',
  'proposed_delivery_after_preferred_deadline',
  'proposed_delivery_before_projected_delivery',
  'earliest_feasible_after_preferred_deadline',
])

const deadlineAssessmentSchema = z
  .object({
    hasDeadlineConflict: z.boolean(),
    preferredDeadlineMetByProjectedDelivery: z.boolean().optional(),
    preferredDeadlineMetByProposedDelivery: z.boolean().optional(),
    conflicts: z
      .array(deadlineConflictCodeSchema)
      .refine(hasUniqueStrings, 'Deadline conflict codes must be unique'),
  })
  .strict()
  .superRefine((assessment, ctx) => {
    if (assessment.hasDeadlineConflict !== assessment.conflicts.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'hasDeadlineConflict must match whether conflicts is non-empty',
      })
    }
  })

const dailyCapacitySummarySchema = z
  .object({
    activeProjectCount: NONNEGATIVE_SAFE_INT,
    date: calendarDateSchema,
    exceedsSoftLimit: z.boolean(),
    externalWorkCount: NONNEGATIVE_SAFE_INT,
    proposedWorkCount: z.literal(1),
    totalCount: POSITIVE_SAFE_INT,
    validHoldCount: NONNEGATIVE_SAFE_INT,
    workingDayState: z.enum(['full_working_day', 'partial_working_day', 'non_working_day']),
  })
  .strict()

const capacityAssessmentSchema = z
  .object({
    busiestDates: uniqueDateArraySchema.refine(items => items.length >= 1, 'busiestDates required'),
    confirmationRequired: z.boolean(),
    dailyBreakdown: z.array(dailyCapacitySummarySchema).min(1),
    exceedsSoftLimit: z.boolean(),
    peakCount: POSITIVE_SAFE_INT,
    riskState: z.enum(['within_capacity', 'over_capacity', 'warnings_disabled']),
    softLimit: POSITIVE_SAFE_INT.nullable(),
    warningsEnabled: z.boolean(),
  })
  .strict()
  .superRefine((capacity, ctx) => {
    if (capacity.riskState === 'warnings_disabled') {
      if (
        capacity.softLimit !== null ||
        capacity.warningsEnabled ||
        capacity.exceedsSoftLimit ||
        capacity.confirmationRequired
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'warnings_disabled capacity state violates contract invariants',
        })
      }
      return
    }
    const expectsOverload = capacity.riskState === 'over_capacity'
    if (
      capacity.softLimit === null ||
      !capacity.warningsEnabled ||
      capacity.exceedsSoftLimit !== expectsOverload ||
      capacity.confirmationRequired !== expectsOverload
    ) {
      ctx.addIssue({
        code: 'custom',
        message: `${capacity.riskState} capacity state violates contract invariants`,
      })
      return
    }
    const peakExceedsSoftLimit = capacity.peakCount > capacity.softLimit
    if (peakExceedsSoftLimit !== expectsOverload) {
      ctx.addIssue({
        code: 'custom',
        message: `${capacity.riskState} capacity state contradicts reported peakCount and softLimit`,
      })
    }
  })

const feasibleAlternativeWindowSchema = z
  .object({
    busiestDates: uniqueDateArraySchema.refine(items => items.length >= 1, 'busiestDates required'),
    deliveryDate: calendarDateSchema,
    meetsPreferredDeadline: z.boolean().optional(),
    partialWorkingDates: uniqueDateArraySchema,
    partialWorkingDaysCount: NONNEGATIVE_SAFE_INT,
    peakCount: POSITIVE_SAFE_INT,
    startDate: calendarDateSchema,
  })
  .strict()

const alternativeSearchResultSchema = z
  .object({
    items: z.array(feasibleAlternativeWindowSchema).max(3),
    maxAlternatives: z.literal(3),
    outcome: z.enum(['alternatives_found', 'no_feasible_alternative_in_window', 'not_required']),
    searchWindowCalendarDays: z.literal(90),
    searchWindowEndDate: calendarDateSchema,
    searchWindowStartDate: calendarDateSchema,
  })
  .strict()
  .superRefine((alternatives, ctx) => {
    if (alternatives.outcome === 'alternatives_found') {
      if (alternatives.items.length < 1 || alternatives.items.length > 3) {
        ctx.addIssue({
          code: 'custom',
          message: 'alternatives_found requires 1 to 3 items',
        })
      }
      return
    }
    if (alternatives.items.length !== 0) {
      ctx.addIssue({
        code: 'custom',
        message: `${alternatives.outcome} requires empty items`,
      })
    }
  })

export const authorizedScheduleCalculationResultSchema = z
  .object({
    alternatives: alternativeSearchResultSchema,
    calculationId: z.uuid(),
    capacity: capacityAssessmentSchema,
    commissionId: z.uuid(),
    commitment: z.literal('schedule_evaluation_only'),
    dates: scheduleDistinctDatesSchema,
    deadlineAssessment: deadlineAssessmentSchema,
    draftRevision: POSITIVE_SAFE_INT.optional(),
    evaluatedAt: rfc3339TimestampSchema,
    holdMutated: z.literal(false),
    path: z.literal('authorized_schedule'),
    projectMutated: z.literal(false),
    proposalMutated: z.literal(false),
    quoteRef: quoteCalculationRefSchema.optional(),
    redactedForCommissionOnly: z.literal(true),
    scheduleRef: scheduleCalculationRefSchema,
    schedulingPolicy: scheduleCalculationPolicySchema,
    snapshotImmutable: z.literal(true),
    timeZone: ianaTimeZoneSchema,
    turnaround: scheduleTurnaroundProjectionSchema,
  })
  .strict()
  .superRefine((result, ctx) => {
    if (result.turnaround.projectionOrigin === 'proposed_start') {
      if (result.dates.proposedStartDate === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'proposed_start result requires dates.proposedStartDate',
        })
      }
    } else if (
      result.draftRevision !== undefined ||
      result.dates.agreementDates === undefined ||
      result.dates.proposedStartDate !== undefined ||
      result.dates.proposedDeliveryDate !== undefined
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'agreed_start result violates distinct-date constraints',
      })
    }

    if (result.capacity.riskState === 'over_capacity') {
      if (result.alternatives.outcome === 'not_required') {
        ctx.addIssue({
          code: 'custom',
          message: 'over_capacity result must report an alternative search outcome',
        })
      }
    } else if (
      result.alternatives.outcome !== 'not_required' ||
      typeof result.dates.earliestFeasibleDeliveryDate !== 'string'
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'non-overloaded result requires not_required and earliestFeasibleDeliveryDate',
      })
    }

    if (
      result.alternatives.outcome === 'no_feasible_alternative_in_window' &&
      result.dates.earliestFeasibleDeliveryDate !== null
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'no_feasible_alternative_in_window requires null earliestFeasibleDeliveryDate',
      })
    }
  })

export type CalculateRunQuoteInput = z.infer<typeof calculateRunQuoteInputSchema>
export type AuthorizedQuoteCalculationResult = z.infer<
  typeof authorizedQuoteCalculationResultSchema
>
export type CalculateRunScheduleInput = z.infer<typeof calculateRunScheduleInputSchema>
export type AuthorizedScheduleCalculationResult = z.infer<
  typeof authorizedScheduleCalculationResultSchema
>
