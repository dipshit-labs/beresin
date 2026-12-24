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

import { AsyncLocalStorage } from 'node:async_hooks'

import { compareLocalDates } from '../../lib/date.ts'

export type ToolInputSummary = CommissionToolCallRecordedEvent['inputSummary']
export type ToolOutputSummary = CommissionToolCallRecordedEvent['outputSummary']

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

export interface ToolCallSummary {
  inputSummary: ToolInputSummary
  outputSummary: ToolOutputSummary
  warningCodes: WarningCode[]
}

export interface ToolCallObserver {
  onToolCall?: (record: RecordedToolCall) => void
  onToolResult?: (toolName: ToolName, input: unknown, result: unknown) => void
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

const observerStorage = new AsyncLocalStorage<ToolCallObserver[]>()

export function getToolCallInputSummary(toolName: ToolName): ToolInputSummary {
  return INPUT_SUMMARY_BY_TOOL[toolName]
}

export function getActiveToolCallObservers(): ToolCallObserver[] {
  return observerStorage.getStore() ?? []
}

/**
 * Runs `fn` with an active tool-call observer. Nested calls preserve parent observers so both the
 * worker and model adapter can observe tool executions without leaking across concurrent runs.
 */
export function runWithToolCallObserver<T>(
  observer: ToolCallObserver,
  fn: () => Promise<T>,
): Promise<T> {
  const existing = observerStorage.getStore() ?? []
  return observerStorage.run([...existing, observer], fn)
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

function summarizeQuote(quote: Quote): {
  outputSummary: ToolOutputSummary
  warningCodes: WarningCode[]
} {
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

function summarizeCapacity(schedule: Schedule): {
  outputSummary: ToolOutputSummary
  warningCodes: WarningCode[]
} {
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
export function summarizeToolCallResult(toolName: ToolName, result: unknown): ToolCallSummary {
  const inputSummary = getToolCallInputSummary(toolName)

  if (result === null || result === undefined) {
    return {
      inputSummary,
      outputSummary: { kind: 'NoResult' },
      warningCodes: [],
    }
  }

  switch (toolName) {
    case 'ReadBrief': {
      const brief = result as ScopedBrief
      return {
        inputSummary,
        outputSummary: { kind: 'BriefMetadata', recordCount: brief.attachments.length },
        warningCodes: [],
      }
    }
    case 'ReadClarificationReply': {
      const reply = result as ScopedClarificationReply
      return {
        inputSummary,
        outputSummary: { kind: 'ReplyMetadata', recordCount: reply.answers?.length ?? 0 },
        warningCodes: [],
      }
    }
    case 'ReadServicePolicy': {
      const policy = result as ScopedServicePolicy
      return {
        inputSummary,
        warningCodes: [],
        outputSummary: {
          kind: 'PolicyMetadata',
          recordCount: policy.defaultMilestoneLabels.length,
        },
      }
    }
    case 'ReadStructuredPricing': {
      const pricing = result as ScopedStructuredPricing
      return {
        inputSummary,
        outputSummary: { kind: 'PricingRules', recordCount: pricing.addOns.length },
        warningCodes: [],
      }
    }
    case 'ReadWorkingHours': {
      const hours = result as ScopedWorkingHours
      return {
        inputSummary,
        outputSummary: { kind: 'WorkingHours', recordCount: hours.workingHours.length },
        warningCodes: [],
      }
    }
    case 'ReadWorkload': {
      const commitments = result as unknown[]
      return {
        inputSummary,
        outputSummary: { kind: 'ActiveCommitments', recordCount: commitments.length },
        warningCodes: [],
      }
    }
    case 'CalculateQuote':
      return { inputSummary, ...summarizeQuote(result as Quote) }
    case 'CheckCapacity':
      return { inputSummary, ...summarizeCapacity(result as Schedule) }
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
