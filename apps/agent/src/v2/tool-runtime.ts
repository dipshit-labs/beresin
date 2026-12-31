import type { z } from 'zod'

import type { V2CommissionRequestContextReader } from './request-context.ts'
import type { RunInput, V2CommissionRequestContextValues, V2FailureOutcome } from './types.ts'

import { createTool, isValidationError } from '@mastra/core/tools'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

import { cloneAndFreezeRunInput } from './invocation.ts'
import {
  readV2CommissionRequestContext,
  v2CommissionRequestContextSchema,
} from './request-context.ts'
import { V2_SCHEMA_VERSION, V2AuthorizationDeniedError } from './types.ts'

export const READ_BRIEF_EVIDENCE_TOOL_ID = 'readBriefEvidence' as const
export const CALCULATE_RUN_QUOTE_TOOL_ID = 'calculateRunQuote' as const
export const CALCULATE_RUN_SCHEDULE_TOOL_ID = 'calculateRunSchedule' as const

export type V2ToolId =
  | typeof READ_BRIEF_EVIDENCE_TOOL_ID
  | typeof CALCULATE_RUN_QUOTE_TOOL_ID
  | typeof CALCULATE_RUN_SCHEDULE_TOOL_ID

export type V2ToolCallOrigin = 'Model' | 'Preload' | 'Application'

export type V2WarningCode =
  | 'CapacityExceeded'
  | 'RushDeadline'
  | 'BudgetExceeded'
  | 'BriefGap'
  | 'UsageRightsMismatch'

export type V2ToolCallSummary =
  | { readonly kind: 'SourceRead'; readonly recordCount: number }
  | { readonly kind: 'Calculation'; readonly recordCount: number }
  | { readonly kind: 'NoResult' }

export interface V2ToolCallRecordedPayload {
  readonly durationMs: number
  readonly origin: V2ToolCallOrigin
  readonly status: 'Succeeded' | 'Failed'
  readonly summary: V2ToolCallSummary
  readonly tool: V2ToolId
  readonly warnings: readonly V2WarningCode[]
}

export interface V2RecordedToolCall extends V2ToolCallRecordedPayload {
  readonly occurredAt: string
}

export interface V2CommissionToolCallRecordedEvent {
  readonly commandId: string
  readonly eventId: string
  readonly input: RunInput
  readonly occurredAt: string
  readonly payload: V2ToolCallRecordedPayload
  readonly schemaVersion: typeof V2_SCHEMA_VERSION
  readonly type: 'CommissionToolCallRecorded'
}

export interface V2CommissionAnalysisFailedEvent {
  readonly commandId: string
  readonly eventId: string
  readonly input: RunInput
  readonly occurredAt: string
  readonly payload: V2FailureOutcome
  readonly schemaVersion: typeof V2_SCHEMA_VERSION
  readonly type: 'CommissionAnalysisFailed'
}

export interface V2ToolCallObserver {
  onToolCall?: (record: V2RecordedToolCall) => void
}

export interface V2ToolCallCollector extends V2ToolCallObserver {
  getRecords: () => V2RecordedToolCall[]
}

export interface ScopedV2ToolSuccessSummary {
  readonly summary: V2ToolCallSummary
  readonly warnings: readonly V2WarningCode[]
}

export interface CreateScopedV2ToolOptions<
  TId extends V2ToolId,
  TInputSchema extends z.ZodType,
  TOutputSchema extends z.ZodType,
> {
  readonly description: string
  readonly execute: (
    trustedContext: V2CommissionRequestContextValues,
    input: z.infer<TInputSchema>,
    signal?: AbortSignal,
  ) => Promise<z.infer<TOutputSchema>>
  readonly id: TId
  readonly inputSchema: TInputSchema
  readonly invalidInputMessage: string
  readonly onToolCall?: (record: V2RecordedToolCall) => void
  readonly origin?: V2ToolCallOrigin
  readonly outputSchema: TOutputSchema
  readonly shouldAbortRun: (error: unknown) => boolean
  readonly summarizeSuccess: (result: z.infer<TOutputSchema>) => ScopedV2ToolSuccessSummary
}

const v2ObserverStorage = new AsyncLocalStorage<{
  observer: V2ToolCallObserver
  pending: Set<Promise<unknown>>
}>()

const v2ToolDenial = new AsyncLocalStorage<AbortController>()

export async function abortOnV2ToolDenial<T>(
  signal: AbortSignal | undefined,
  generate: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const denial = new AbortController()
  const combined = signal ? AbortSignal.any([signal, denial.signal]) : denial.signal
  try {
    return await v2ToolDenial.run(denial, () => generate(combined))
  } finally {
    // Mastra can convert a tool exception into a tool result or an abort error.
    // Return the original typed denial to the worker in either case.
    denial.signal.throwIfAborted()
  }
}

export function runWithV2ToolCallObserver<T>(
  observer: V2ToolCallObserver,
  fn: () => Promise<T>,
): Promise<T> {
  const pending = new Set<Promise<unknown>>()
  return v2ObserverStorage.run({ observer, pending }, async () => {
    try {
      return await fn()
    } finally {
      while (pending.size > 0) await Promise.allSettled(pending)
    }
  })
}

export function createV2ToolCallCollector(): V2ToolCallCollector {
  const records: V2RecordedToolCall[] = []
  return {
    getRecords: () => [...records],
    onToolCall: record => {
      records.push(record)
    },
  }
}

export function toV2ToolCallRecordedEvent(
  context: Pick<V2CommissionRequestContextValues, 'commandId' | 'input'>,
  record: V2RecordedToolCall,
  meta: { eventId?: string } = {},
): V2CommissionToolCallRecordedEvent {
  const summary: V2ToolCallSummary =
    record.summary.kind === 'NoResult'
      ? { kind: 'NoResult' }
      : { kind: record.summary.kind, recordCount: record.summary.recordCount }
  return {
    type: 'CommissionToolCallRecorded',
    commandId: context.commandId,
    eventId: meta.eventId ?? randomUUID(),
    input: cloneAndFreezeRunInput(context.input),
    occurredAt: record.occurredAt,
    schemaVersion: V2_SCHEMA_VERSION,
    payload: {
      durationMs: record.durationMs,
      origin: record.origin,
      status: record.status,
      summary,
      tool: record.tool,
      warnings: [...record.warnings],
    },
  }
}

export function toV2AnalysisFailedEvent(
  context: Pick<V2CommissionRequestContextValues, 'commandId' | 'input'>,
  failure: V2FailureOutcome,
  meta: { eventId?: string; occurredAt?: string } = {},
): V2CommissionAnalysisFailedEvent {
  // Keep retryDelta strictly outside the serialized CommissionAnalysisFailed payload.
  return {
    type: 'CommissionAnalysisFailed',
    commandId: context.commandId,
    eventId: meta.eventId ?? randomUUID(),
    input: cloneAndFreezeRunInput(context.input),
    occurredAt: meta.occurredAt ?? new Date().toISOString(),
    schemaVersion: V2_SCHEMA_VERSION,
    payload: {
      code: failure.code,
      retryable: false,
      safeMessage: failure.safeMessage,
    },
  }
}

export function createScopedV2Tool<
  TId extends V2ToolId,
  TInputSchema extends z.ZodType,
  TOutputSchema extends z.ZodType,
>(options: CreateScopedV2ToolOptions<TId, TInputSchema, TOutputSchema>) {
  const origin: V2ToolCallOrigin = options.origin ?? 'Model'

  const tool = createTool({
    id: options.id,
    description: options.description,
    inputSchema: options.inputSchema,
    outputSchema: options.outputSchema,
    requestContextSchema: v2CommissionRequestContextSchema,
    strict: true,
    execute: async (inputData, context) => {
      // Read scope strictly from trusted Mastra RequestContext; ignore agent threadId/resourceId.
      const trustedContext = readV2CommissionRequestContext(
        context?.requestContext as V2CommissionRequestContextReader | undefined,
      )
      const output = await options.execute(
        trustedContext,
        inputData as z.infer<TInputSchema>,
        context?.abortSignal,
      )
      return output as never
    },
  })

  const baseExecute = tool.execute!
  tool.execute = (input, context) => {
    const startedMs = performance.now()
    const scoped = v2ObserverStorage.getStore()
    const record = (
      status: 'Succeeded' | 'Failed',
      outcome: ScopedV2ToolSuccessSummary = { summary: { kind: 'NoResult' }, warnings: [] },
    ) => {
      if (!options.onToolCall && !scoped?.observer.onToolCall) return
      const entry: V2RecordedToolCall = {
        durationMs: Math.max(0, Math.round(performance.now() - startedMs)),
        occurredAt: new Date().toISOString(),
        origin,
        status,
        summary: outcome.summary,
        tool: options.id,
        warnings: [...new Set(outcome.warnings)],
      }
      options.onToolCall?.(entry)
      scoped?.observer.onToolCall?.call(scoped.observer, entry)
    }

    const work = (async () => {
      let result: Awaited<ReturnType<typeof baseExecute>>
      try {
        // Missing, invalid, wrong-mode, or polluted RequestContext must halt immediately with
        // non-retryable AuthorizationDenied (0 retries), never a Mastra ValidationError.
        try {
          readV2CommissionRequestContext(
            context?.requestContext as V2CommissionRequestContextReader | undefined,
          )
        } catch {
          throw new V2AuthorizationDeniedError()
        }
        result = await baseExecute(input, context)
      } catch (error) {
        record('Failed')
        if (options.shouldAbortRun(error)) {
          v2ToolDenial.getStore()?.abort(error)
        }
        throw error
      }

      if (isValidationError(result)) {
        record('Failed')
        return {
          error: true as const,
          message: `Input validation failed for ${options.id}.`,
          validationErrors: {
            errors: [options.invalidInputMessage],
            fields: {},
          },
        }
      }

      record('Succeeded', options.summarizeSuccess(result as z.infer<TOutputSchema>))
      return result
    })()

    if (scoped) {
      scoped.pending.add(work)
      const remove = () => scoped.pending.delete(work)
      void work.then(remove, remove)
    }

    return work
  }

  return tool
}
