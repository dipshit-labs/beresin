import type { AuthorizedScheduleCalculationResult } from './calculation-schemas.ts'
import type { QuoteCalculationClient } from './quote-calculation-client.ts'
import type { ScheduleCalculationClient } from './schedule-calculation-client.ts'
import type { V2RecordedToolCall, V2ToolCallOrigin, V2WarningCode } from './tool-runtime.ts'

import {
  authorizedQuoteCalculationResultSchema,
  authorizedScheduleCalculationResultSchema,
  calculateRunQuoteInputSchema,
  calculateRunScheduleInputSchema,
} from './calculation-schemas.ts'
import {
  CALCULATE_RUN_QUOTE_TOOL_ID,
  CALCULATE_RUN_SCHEDULE_TOOL_ID,
  createScopedV2Tool,
} from './tool-runtime.ts'
import { isV2NonRetryableError } from './types.ts'

export { CALCULATE_RUN_QUOTE_TOOL_ID, CALCULATE_RUN_SCHEDULE_TOOL_ID }

const DEADLINE_RUSH_CONFLICT_CODES: ReadonlySet<
  AuthorizedScheduleCalculationResult['deadlineAssessment']['conflicts'][number]
> = new Set([
  'projected_delivery_after_preferred_deadline',
  'proposed_delivery_after_preferred_deadline',
  'earliest_feasible_after_preferred_deadline',
])

export interface CreateCalculateRunQuoteToolOptions {
  readonly client: QuoteCalculationClient
  readonly onToolCall?: (record: V2RecordedToolCall) => void
  readonly origin?: V2ToolCallOrigin
}

export interface CreateCalculateRunScheduleToolOptions {
  readonly client: ScheduleCalculationClient
  readonly onToolCall?: (record: V2RecordedToolCall) => void
  readonly origin?: V2ToolCallOrigin
}

export function createCalculateRunQuoteTool(options: CreateCalculateRunQuoteToolOptions) {
  return createScopedV2Tool({
    id: CALCULATE_RUN_QUOTE_TOOL_ID,
    inputSchema: calculateRunQuoteInputSchema,
    invalidInputMessage: 'Invalid calculateRunQuote calculation input.',
    origin: options.origin,
    outputSchema: authorizedQuoteCalculationResultSchema,
    shouldAbortRun: isV2NonRetryableError,
    description:
      'Request a deterministic Quote calculation from Go for the exact Service revision bound to the active CommissionAgent Analysis Run.',
    onToolCall: options.onToolCall,
    execute: (trustedContext, inputData, signal) =>
      options.client.calculateRunQuote(trustedContext, inputData, { signal }),
    summarizeSuccess: () => ({
      summary: { kind: 'Calculation', recordCount: 1 },
      warnings: [],
    }),
  })
}

export function createCalculateRunScheduleTool(options: CreateCalculateRunScheduleToolOptions) {
  return createScopedV2Tool({
    id: CALCULATE_RUN_SCHEDULE_TOOL_ID,
    inputSchema: calculateRunScheduleInputSchema,
    invalidInputMessage: 'Invalid calculateRunSchedule calculation input.',
    origin: options.origin,
    outputSchema: authorizedScheduleCalculationResultSchema,
    shouldAbortRun: isV2NonRetryableError,
    description:
      'Request a deterministic redacted scheduling feasibility and peak Capacity calculation from Go for the active CommissionAgent Analysis Run.',
    onToolCall: options.onToolCall,
    execute: (trustedContext, inputData, signal) =>
      options.client.calculateRunSchedule(trustedContext, inputData, { signal }),
    summarizeSuccess: result => {
      const warnings: V2WarningCode[] = []
      if (result.capacity.exceedsSoftLimit) {
        warnings.push('CapacityExceeded')
      }
      if (
        result.deadlineAssessment.conflicts.some(code => DEADLINE_RUSH_CONFLICT_CODES.has(code))
      ) {
        warnings.push('RushDeadline')
      }
      return {
        summary: { kind: 'Calculation', recordCount: 1 },
        warnings,
      }
    },
  })
}

export type CalculateRunQuoteTool = ReturnType<typeof createCalculateRunQuoteTool>
export type CalculateRunScheduleTool = ReturnType<typeof createCalculateRunScheduleTool>
