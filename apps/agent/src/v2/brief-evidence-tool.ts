import type { BriefEvidenceClient } from './brief-evidence-client.ts'
import type { V2CommissionRequestContextReader } from './request-context.ts'
import type { RunInput, V2CommissionRequestContextValues, V2FailureOutcome } from './types.ts'

import { createTool, isValidationError } from '@mastra/core/tools'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

import {
  briefEvidenceReadLocatorSchema,
  briefEvidenceReadResponseSchema,
} from './brief-evidence-client.ts'
import { cloneAndFreezeRunInput } from './invocation.ts'
import {
  readV2CommissionRequestContext,
  v2CommissionRequestContextSchema,
} from './request-context.ts'
import { V2_SCHEMA_VERSION, V2AuthorizationDeniedError, V2StaleInputError } from './types.ts'

export const READ_BRIEF_EVIDENCE_TOOL_ID = 'readBriefEvidence' as const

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
  readonly tool: typeof READ_BRIEF_EVIDENCE_TOOL_ID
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

export const readBriefEvidenceInputSchema = z
  .object({
    locator: briefEvidenceReadLocatorSchema,
  })
  .strict()

export const readBriefEvidenceOutputSchema = briefEvidenceReadResponseSchema

export interface V2ToolCallObserver {
  onToolCall?: (record: V2RecordedToolCall) => void
}

export interface V2ToolCallCollector extends V2ToolCallObserver {
  getRecords: () => V2RecordedToolCall[]
}

const v2ObserverStorage = new AsyncLocalStorage<{
  observer: V2ToolCallObserver
  pending: Set<Promise<unknown>>
}>()

const v2EvidenceDenial = new AsyncLocalStorage<AbortController>()

export async function abortOnV2EvidenceDenial<T>(
  signal: AbortSignal | undefined,
  generate: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const denial = new AbortController()
  const combined = signal ? AbortSignal.any([signal, denial.signal]) : denial.signal
  try {
    return await v2EvidenceDenial.run(denial, () => generate(combined))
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

export interface CreateReadBriefEvidenceToolOptions {
  readonly client: BriefEvidenceClient
  readonly onToolCall?: (record: V2RecordedToolCall) => void
  readonly origin?: V2ToolCallOrigin
}

export function createReadBriefEvidenceTool(options: CreateReadBriefEvidenceToolOptions) {
  const origin: V2ToolCallOrigin = options.origin ?? 'Model'

  const tool = createTool({
    id: READ_BRIEF_EVIDENCE_TOOL_ID,
    inputSchema: readBriefEvidenceInputSchema,
    outputSchema: readBriefEvidenceOutputSchema,
    requestContextSchema: v2CommissionRequestContextSchema,
    strict: true,
    description:
      'Read one permitted Brief field value or passage from the exact Brief revision bound to the active CommissionAgent Analysis Run.',
    execute: async (inputData, context) => {
      // Read scope strictly from trusted Mastra RequestContext; ignore agent threadId/resourceId.
      const trustedContext = readV2CommissionRequestContext(
        context?.requestContext as V2CommissionRequestContextReader | undefined,
      )
      return options.client.readBriefEvidence(trustedContext, inputData.locator, {
        signal: context?.abortSignal,
      })
    },
  })

  const baseExecute = tool.execute!
  tool.execute = (input, context) => {
    const startedMs = performance.now()
    const scoped = v2ObserverStorage.getStore()
    const record = (status: 'Succeeded' | 'Failed') => {
      if (!options.onToolCall && !scoped?.observer.onToolCall) return
      const summary: V2ToolCallSummary =
        status === 'Succeeded' ? { kind: 'SourceRead', recordCount: 1 } : { kind: 'NoResult' }
      const entry: V2RecordedToolCall = {
        durationMs: Math.max(0, Math.round(performance.now() - startedMs)),
        occurredAt: new Date().toISOString(),
        origin,
        status,
        summary,
        tool: READ_BRIEF_EVIDENCE_TOOL_ID,
        warnings: [],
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
        if (error instanceof V2AuthorizationDeniedError || error instanceof V2StaleInputError) {
          v2EvidenceDenial.getStore()?.abort(error)
        }
        throw error
      }

      if (isValidationError(result)) {
        record('Failed')
        return {
          error: true as const,
          message: 'Input validation failed for readBriefEvidence.',
          validationErrors: {
            errors: ['Invalid readBriefEvidence locator input.'],
            fields: {},
          },
        }
      }

      record('Succeeded')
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

export type ReadBriefEvidenceTool = ReturnType<typeof createReadBriefEvidenceTool>
