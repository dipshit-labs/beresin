import type { AgentEvent } from '../contracts/messages.ts'
import type {
  InferenceFailureClassification,
  WorkerErrorClassification,
} from '../errors/classification.ts'
import type { CommissionAnalysisOutcome } from '../mastra/agents/model-adapter/types.ts'
import type { ToolCallCollector } from '../mastra/tools/tool-call-recorder.ts'
import type { TerminalOutcome } from '../queue/command-queue.ts'
import type { RetryBudgetSnapshot } from '../queue/retry-budget/types.ts'
import type { EventFields, FailureBudgetMeta, QueueCommand } from './types.ts'

import { randomUUID } from 'node:crypto'

import { validateAnalysisResult } from '../contracts/messages.ts'
import {
  createBlockedError,
  InvalidRecommendationError,
  RetryExhaustedError,
  toBlockedFailureCode,
} from '../errors/stage-errors.ts'
import { validateClarificationQuestions } from '../lib/clarification.ts'
import { toToolCallRecordedEvent } from '../mastra/tools/tool-call-recorder.ts'
import { getLastFailureReason } from '../queue/retry-budget/transitions.ts'

export function buildEventMetadata(fields: EventFields, now: () => Date) {
  return {
    ...fields,
    eventId: randomUUID(),
    occurredAt: now().toISOString(),
    schemaVersion: 1 as const,
  }
}

export function buildToolEvents(
  collector: ToolCallCollector | undefined,
  fields: EventFields,
): AgentEvent[] {
  return (
    collector
      ?.getRecords()
      .map(record => toToolCallRecordedEvent(record, { ...fields, eventId: randomUUID() })) ?? []
  )
}

export interface BuildFailureOutcomeParams {
  attempts: number
  budgetMeta?: FailureBudgetMeta
  collector?: ToolCallCollector
  failure: Pick<WorkerErrorClassification, 'code' | 'stage'>
  fields: EventFields
  now: () => Date
  preserveCheckpoint?: boolean
  skipEvents?: boolean
}

export function buildFailureOutcome(params: BuildFailureOutcomeParams): TerminalOutcome {
  const {
    attempts,
    budgetMeta,
    collector,
    failure: { code, stage },
    fields,
    now,
    preserveCheckpoint = false,
    skipEvents = false,
  } = params
  const errorSummary = `${stage}: ${code}`
  const events = skipEvents ? [] : buildToolEvents(collector, fields)
  if (!skipEvents) {
    events.push({
      ...buildEventMetadata(fields, now),
      type: 'CommissionAnalysisFailed',
      failure: { attempts, code, stage },
    })
  }
  return {
    errorSummary,
    events,
    ...(preserveCheckpoint ? { preserveCheckpoint: true } : {}),
    checkpointState: {
      attempts,
      error: errorSummary,
      failureCode: code,
      failureStage: stage,
      ...(budgetMeta?.extraAttemptsUsed !== undefined
        ? { extraAttemptsUsed: budgetMeta.extraAttemptsUsed }
        : {}),
      ...(budgetMeta?.terminalFailureCode !== undefined
        ? { terminalFailureCode: budgetMeta.terminalFailureCode }
        : {}),
    },
  }
}

export function toFailureBudgetMeta(
  budget: RetryBudgetSnapshot | null,
  terminalFailureCode?: string,
): FailureBudgetMeta | undefined {
  if (!budget) return undefined
  const code = terminalFailureCode ?? budget.terminalFailureCode ?? undefined
  return {
    extraAttemptsUsed: budget.extraAttemptsUsed,
    ...(code !== undefined ? { terminalFailureCode: code } : {}),
  }
}

export function buildFailureBudgetMeta(
  budgetSnapshot: RetryBudgetSnapshot | null,
  inferenceFailure: InferenceFailureClassification,
): FailureBudgetMeta | undefined {
  let code: string | undefined
  if (inferenceFailure.kind === 'Exhausted') code = 'RetryExhausted'
  else if (inferenceFailure.kind === 'Blocked') code = inferenceFailure.reason
  return toFailureBudgetMeta(budgetSnapshot, code)
}

export function buildRecoveredFailureOutcome(params: {
  attempts: number
  budget: RetryBudgetSnapshot | null
  fields: EventFields
  preserveCheckpoint: boolean
  now: () => Date
}): TerminalOutcome {
  const { attempts, budget, fields, now, preserveCheckpoint } = params
  let failure: Pick<WorkerErrorClassification, 'code' | 'stage'> = {
    code: 'WorkflowFailed',
    stage: 'Workflow',
  }
  let terminalFailureCode: string | undefined

  if (budget?.status === 'Exhausted') {
    const exhausted = new RetryExhaustedError(
      getLastFailureReason(budget.lastFailureReason, budget.ledger),
    )
    failure = { code: exhausted.code, stage: exhausted.stage }
    terminalFailureCode = 'RetryExhausted'
  } else if (budget?.status === 'Blocked') {
    const code = toBlockedFailureCode(budget.terminalFailureCode)
    const blocked = createBlockedError(code)
    failure = { code: blocked.code, stage: blocked.stage }
    terminalFailureCode = code
  }

  return buildFailureOutcome({
    attempts,
    budgetMeta: toFailureBudgetMeta(budget, terminalFailureCode),
    failure,
    fields,
    now,
    preserveCheckpoint,
  })
}

export function buildAnalysisOutcomeResult(params: {
  allowClarification: boolean
  command: QueueCommand
  events: AgentEvent[]
  fields: EventFields
  isResume: boolean
  outcome: CommissionAnalysisOutcome
  now: () => Date
}): { status: 'ClarificationNeeded' | 'Completed'; terminalOutcome: TerminalOutcome } {
  const { allowClarification, command, events, fields, isResume, now, outcome } = params
  const toolCallCount = events.length

  if (outcome.kind === 'ClarificationNeeded') {
    if (!allowClarification || isResume) {
      throw new InvalidRecommendationError('Clarification is not allowed for this command')
    }
    const questions = validateClarificationQuestions(outcome.questions)
    events.push({
      ...buildEventMetadata(fields, now),
      type: 'CommissionClarificationNeeded',
      clarificationId: outcome.clarificationId,
      commandType: 'AnalyzeCommission',
      questions,
    })
    return {
      status: 'ClarificationNeeded',
      terminalOutcome: {
        events,
        checkpointState: {
          attempt: command.attempt,
          briefVersion: fields.briefVersion,
          clarificationId: outcome.clarificationId,
          language: outcome.language,
          questions,
          startedCommandId: command.commandId,
        },
      },
    }
  }

  const result = validateAnalysisResult(outcome.result)
  events.push({
    ...buildEventMetadata(fields, now),
    type: 'CommissionAnalysisCompleted',
    ...result,
  })
  return {
    status: 'Completed',
    terminalOutcome: {
      events,
      checkpointState: {
        attempt: command.attempt,
        briefVersion: fields.briefVersion,
        exceedsSoftLimit: result.schedule.capacity.exceedsSoftLimit,
        toolCallCount,
        usageRights: result.recommendation.usageRights.kind,
        ...(fields.clarificationId !== undefined
          ? { clarificationId: fields.clarificationId }
          : {}),
        ...(fields.replyRevision !== undefined ? { replyRevision: fields.replyRevision } : {}),
      },
    },
  }
}
