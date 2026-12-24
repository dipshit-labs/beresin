import type {
  CommandType,
  CommissionToolCallRecordedEvent,
  Quote,
  Schedule,
  ToolName,
  WarningCode,
} from '../../contracts/messages.ts'
import type {
  ScopedBrief,
  ScopedClarificationReply,
  ScopedServicePolicy,
  ScopedStructuredPricing,
  ScopedWorkingHours,
} from '../../db/scoped-repository.ts'

import { isValidationError } from '@mastra/core/tools'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

import { compareLocalDates } from '../../lib/date.ts'

type ToolInputSummary = CommissionToolCallRecordedEvent['inputSummary']
type ToolOutputSummary = CommissionToolCallRecordedEvent['outputSummary']

export interface RecordedToolCall {
  toolCallId: string
  toolName: ToolName
  status: 'Succeeded' | 'Failed'
  durationMs: number
  inputSummary: ToolInputSummary
  outputSummary: ToolOutputSummary
  warningCodes: WarningCode[]
  occurredAt: string
}

interface ToolOutcome {
  outputSummary: ToolOutputSummary
  warningCodes?: WarningCode[]
}

export interface ToolCallObserver {
  onToolCall?: (record: RecordedToolCall) => void
}

export interface ToolCallCollector extends ToolCallObserver {
  getRecords: () => RecordedToolCall[]
}

export interface ToolCallEventEnvelope {
  eventId: string
  commandId: string
  commandType: CommandType
  runId: string
  commissionId: string
  workspaceId: string
  briefVersion: number
  clarificationId?: string
  replyRevision?: number
}

const INPUT_SUMMARY_BY_TOOL: Record<ToolName, ToolInputSummary> = {
  CalculateQuote: { kind: 'QuoteInputs' },
  CheckCapacity: { kind: 'ScheduleWindow' },
  ReadBrief: { kind: 'BriefRevision' },
  ReadClarificationReply: { kind: 'ClarificationRevision' },
  ReadServicePolicy: { kind: 'ServiceRules' },
  ReadStructuredPricing: { kind: 'ServiceRules' },
  ReadWorkingHours: { kind: 'ScheduleWindow' },
  ReadWorkload: { kind: 'ScheduleWindow' },
}

const observerStorage = new AsyncLocalStorage<{
  observer: ToolCallObserver
  pending: Set<Promise<unknown>>
}>()

export function runWithToolCallObserver<T>(
  observer: ToolCallObserver,
  fn: () => Promise<T>,
): Promise<T> {
  const pending = new Set<Promise<unknown>>()
  return observerStorage.run({ observer, pending }, async () => {
    try {
      return await fn()
    } finally {
      // A rejected read or generation can leave sibling calls in flight.
      while (pending.size) await Promise.allSettled(pending)
    }
  })
}

export async function observeToolCall<T>(
  toolName: ToolName,
  execute: () => T | Promise<T>,
): Promise<T> {
  const attempt = observerStorage.getStore()
  const notify = attempt?.observer.onToolCall
  if (!attempt || !notify) return execute()

  const started = performance.now()
  const record = (status: RecordedToolCall['status'], result: unknown) => {
    const durationMs = Math.round(performance.now() - started)
    const { outputSummary, warningCodes = [] } = summarizeToolCallResult(toolName, result)
    notify.call(attempt.observer, {
      durationMs,
      inputSummary: INPUT_SUMMARY_BY_TOOL[toolName],
      occurredAt: new Date().toISOString(),
      outputSummary,
      status,
      toolCallId: randomUUID(),
      toolName,
      warningCodes,
    })
  }

  const call = (async () => {
    let result: T
    try {
      result = await execute()
    } catch (error) {
      record('Failed', null)
      throw error
    }
    if (isValidationError(result)) record('Failed', null)
    else record('Succeeded', result)
    return result
  })()
  attempt.pending.add(call)
  const remove = () => attempt.pending.delete(call)
  void call.then(remove, remove)
  return call
}

export function createToolCallCollector(): ToolCallCollector {
  const records: RecordedToolCall[] = []
  return {
    getRecords: () => [...records],
    onToolCall: record => {
      records.push(record)
    },
  }
}

export function isRushDeadline(
  schedule: Pick<Schedule, 'preferredDeadline' | 'projectedDeliveryDate'>,
): boolean {
  return (
    schedule.preferredDeadline !== undefined &&
    compareLocalDates(schedule.preferredDeadline, schedule.projectedDeliveryDate) < 0
  )
}

function summarizeQuote(quote: Quote): ToolOutcome {
  const warningCodes: WarningCode[] = []
  if (quote.rushFeeAmount > 0) {
    warningCodes.push('RushDeadline')
  }
  if (quote.usageRightsAmount === null) {
    warningCodes.push('BriefGap')
  }
  return {
    outputSummary: { kind: 'QuoteBreakdown', recordCount: quote.addOns.length },
    warningCodes,
  }
}

function summarizeCapacity(schedule: Schedule): ToolOutcome {
  const warningCodes: WarningCode[] = []
  if (schedule.capacity.exceedsSoftLimit) {
    warningCodes.push('CapacityExceeded')
  }
  if (isRushDeadline(schedule)) {
    warningCodes.push('RushDeadline')
  }
  return {
    warningCodes,
    outputSummary: {
      kind: 'OverlappingCommitments',
      recordCount: schedule.capacity.overlappingCommitments.length,
    },
  }
}

/**
 * Produces strictly enumerated category/count summaries for CommissionToolCallRecorded events.
 * Never includes raw Brief text, client PII, attachment filenames, prompts, or hidden reasoning.
 */
function summarizeToolCallResult(toolName: ToolName, result: unknown): ToolOutcome {
  if (result == null) return { outputSummary: { kind: 'NoResult' } }
  switch (toolName) {
    case 'ReadBrief':
      return {
        outputSummary: {
          kind: 'BriefMetadata',
          recordCount: (result as ScopedBrief).attachments.length,
        },
      }
    case 'ReadClarificationReply':
      return {
        outputSummary: {
          kind: 'ReplyMetadata',
          recordCount: (result as ScopedClarificationReply).answers?.length ?? 0,
        },
      }
    case 'ReadServicePolicy':
      return {
        outputSummary: {
          kind: 'PolicyMetadata',
          recordCount: (result as ScopedServicePolicy).defaultMilestoneLabels.length,
        },
      }
    case 'ReadStructuredPricing':
      return {
        outputSummary: {
          kind: 'PricingRules',
          recordCount: (result as ScopedStructuredPricing).addOns.length,
        },
      }
    case 'ReadWorkingHours':
      return {
        outputSummary: {
          kind: 'WorkingHours',
          recordCount: (result as ScopedWorkingHours).workingHours.length,
        },
      }
    case 'ReadWorkload':
      return {
        outputSummary: { kind: 'ActiveCommitments', recordCount: (result as unknown[]).length },
      }
    case 'CalculateQuote':
      return summarizeQuote(result as Quote)
    case 'CheckCapacity':
      return summarizeCapacity(result as Schedule)
  }
}

export function toToolCallRecordedEvent(
  record: RecordedToolCall,
  envelope: ToolCallEventEnvelope,
): CommissionToolCallRecordedEvent {
  return {
    type: 'CommissionToolCallRecorded',
    briefVersion: envelope.briefVersion,
    commandId: envelope.commandId,
    commandType: envelope.commandType,
    commissionId: envelope.commissionId,
    durationMs: record.durationMs,
    eventId: envelope.eventId,
    inputSummary: record.inputSummary,
    occurredAt: record.occurredAt,
    outputSummary: record.outputSummary,
    runId: envelope.runId,
    schemaVersion: 1,
    status: record.status,
    toolCallId: record.toolCallId,
    toolName: record.toolName,
    warningCodes: [...record.warningCodes],
    workspaceId: envelope.workspaceId,
    ...(envelope.clarificationId !== undefined
      ? { clarificationId: envelope.clarificationId }
      : {}),
    ...(envelope.replyRevision !== undefined ? { replyRevision: envelope.replyRevision } : {}),
  }
}
