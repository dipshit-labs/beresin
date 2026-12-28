import type { FailureStage, RetryableFailureCode } from '../contracts/messages.ts'
import type {
  InferenceFailureClassification,
  WorkerErrorClassification,
} from '../errors/classification.ts'
import type { RetryBudgetSnapshot } from '../queue/retry-budget/types.ts'
import type { V2QueueCommand, V2TerminalOutcome } from '../queue/v2-command-queue.ts'
import type { V2ToolCallCollector } from '../v2/brief-evidence-tool.ts'
import type {
  V2AgentEvent,
  V2ClarificationQuestion,
  V2CommissionAnalysisCompletedEvent,
  V2CommissionAnalysisFailedEvent,
  V2CommissionAnalysisStartedEvent,
  V2CommissionClarificationNeededEvent,
  V2FailurePayload,
} from '../v2/events.ts'
import type { V2CommissionAnalysisOutcome } from '../v2/model-adapter.ts'
import type { TrustedV2Invocation, V2NonRetryableFailureCode } from '../v2/types.ts'
import type { FailureBudgetMeta } from './types.ts'

import { randomUUID } from 'node:crypto'

import { classifyInferenceFailure, classifyWorkerError } from '../errors/classification.ts'
import {
  InvalidRecommendationError,
  RetryExhaustedError,
  toBlockedFailureCode,
} from '../errors/stage-errors.ts'
import { UUID_PATTERN } from '../lib/clarification.ts'
import { toV2ToolCallRecordedEvent } from '../v2/brief-evidence-tool.ts'
import {
  V2_RETRYABLE_SAFE_MESSAGES,
  validateV2AnalysisResult,
  validateV2Event,
} from '../v2/events.ts'
import { cloneAndFreezeRunInput } from '../v2/invocation.ts'
import {
  createV2NonRetryableFailure,
  isV2NonRetryableError,
  toV2FailureOutcome,
  V2_SCHEMA_VERSION,
} from '../v2/types.ts'

export interface ClassifiedV2Failure {
  failure: V2FailurePayload
  retryBudgetCode: string
  stage: FailureStage
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toNonRetryablePayload(code: V2NonRetryableFailureCode): V2FailurePayload {
  return toV2FailureOutcome(createV2NonRetryableFailure(code))
}

function toRetryablePayload(code: RetryableFailureCode): V2FailurePayload {
  return {
    code,
    retryable: true,
    safeMessage: V2_RETRYABLE_SAFE_MESSAGES[code],
  }
}

function mapWorkerCodeToV2NonRetryable(
  classification: WorkerErrorClassification,
): V2NonRetryableFailureCode {
  if (classification.code === 'InputUnavailable' || classification.code === 'DataUnavailable') {
    return 'InputUnavailable'
  }
  if (classification.code === 'ToolFailed') {
    return 'ToolFailed'
  }
  return 'WorkflowFailed'
}

export function validateV2ClarificationQuestions(
  questions: readonly V2ClarificationQuestion[],
): V2ClarificationQuestion[] {
  if (questions.length === 0) {
    throw new InvalidRecommendationError('Clarification requires at least one question')
  }
  const seenIds = new Set<string>()
  return questions.map(item => {
    const questionId = item.questionId.trim()
    const text = item.text.trim()
    if (!UUID_PATTERN.test(questionId)) {
      throw new InvalidRecommendationError('Clarification questionId must be a valid UUID')
    }
    if (seenIds.has(questionId)) {
      throw new InvalidRecommendationError('Clarification questionId values must be unique')
    }
    if (text.length === 0) {
      throw new InvalidRecommendationError('Clarification question text must not be blank')
    }
    seenIds.add(questionId)
    return { questionId, text }
  })
}

export function parseStoredV2AnalysisOutcome(value: unknown): V2CommissionAnalysisOutcome | null {
  if (!isPlainRecord(value)) return null
  if (value.kind === 'Completed') {
    try {
      return { kind: 'Completed', result: validateV2AnalysisResult(value.result) }
    } catch {
      return null
    }
  }
  if (value.kind !== 'ClarificationNeeded') return null
  const { clarificationId, questions } = value
  if (
    typeof clarificationId !== 'string' ||
    !UUID_PATTERN.test(clarificationId) ||
    !Array.isArray(questions)
  ) {
    return null
  }
  const candidates: V2ClarificationQuestion[] = []
  for (const item of questions) {
    if (
      !isPlainRecord(item) ||
      typeof item.questionId !== 'string' ||
      typeof item.text !== 'string'
    ) {
      return null
    }
    candidates.push({ questionId: item.questionId, text: item.text })
  }
  try {
    return {
      clarificationId,
      kind: 'ClarificationNeeded',
      questions: validateV2ClarificationQuestions(candidates),
    }
  } catch {
    return null
  }
}

export function buildV2StartedEvent(
  invocation: Pick<TrustedV2Invocation, 'commandId' | 'input'>,
  now: () => Date,
): V2CommissionAnalysisStartedEvent {
  const event: V2CommissionAnalysisStartedEvent = {
    type: 'CommissionAnalysisStarted',
    commandId: invocation.commandId,
    eventId: randomUUID(),
    input: cloneAndFreezeRunInput(invocation.input),
    occurredAt: now().toISOString(),
    payload: {},
    schemaVersion: V2_SCHEMA_VERSION,
  }
  return validateV2Event(event) as V2CommissionAnalysisStartedEvent
}

export function buildV2ToolEvents(
  collector: V2ToolCallCollector | undefined,
  invocation: Pick<TrustedV2Invocation, 'commandId' | 'input'>,
): V2AgentEvent[] {
  if (!collector) return []
  return collector.getRecords().map(record =>
    validateV2Event(
      toV2ToolCallRecordedEvent(
        {
          commandId: invocation.commandId,
          input: invocation.input,
        },
        record,
        { eventId: randomUUID() },
      ),
    ),
  )
}

export function buildV2FailureBudgetMeta(
  budgetSnapshot: RetryBudgetSnapshot | null,
  terminalFailureCode?: string,
): FailureBudgetMeta | undefined {
  if (!budgetSnapshot) return undefined
  const code = terminalFailureCode ?? budgetSnapshot.terminalFailureCode ?? undefined
  return {
    extraAttemptsUsed: budgetSnapshot.extraAttemptsUsed,
    ...(code !== undefined ? { terminalFailureCode: code } : {}),
  }
}

export function classifyV2Failure(
  err: unknown,
  budgetSnapshot: RetryBudgetSnapshot | null,
): {
  classified: ClassifiedV2Failure
  inferenceFailure: InferenceFailureClassification
  workerClassification: WorkerErrorClassification
} {
  const workerClassification = classifyWorkerError(err)
  const inferenceFailure = classifyInferenceFailure(err)

  if (
    budgetSnapshot?.status === 'Exhausted' ||
    err instanceof RetryExhaustedError ||
    inferenceFailure.kind === 'Exhausted'
  ) {
    return {
      inferenceFailure,
      workerClassification,
      classified: {
        failure: toNonRetryablePayload('RetryExhausted'),
        retryBudgetCode: 'RetryExhausted',
        stage: inferenceFailure.stage,
      },
    }
  }

  if (isV2NonRetryableError(err)) {
    return {
      inferenceFailure,
      workerClassification,
      classified: {
        failure: toV2FailureOutcome(err.failure),
        retryBudgetCode: err.failureCode,
        stage: err.stage,
      },
    }
  }

  if (inferenceFailure.kind === 'Blocked') {
    return {
      inferenceFailure,
      workerClassification,
      classified: {
        failure: toNonRetryablePayload(inferenceFailure.reason),
        retryBudgetCode: inferenceFailure.reason,
        stage: inferenceFailure.stage,
      },
    }
  }

  if (budgetSnapshot?.status === 'Blocked') {
    const blockedCode = toBlockedFailureCode(budgetSnapshot.terminalFailureCode)
    return {
      inferenceFailure,
      workerClassification,
      classified: {
        failure: toNonRetryablePayload(blockedCode),
        retryBudgetCode: blockedCode,
        stage: workerClassification.stage,
      },
    }
  }

  if (inferenceFailure.kind === 'Retryable') {
    return {
      inferenceFailure,
      workerClassification,
      classified: {
        failure: toRetryablePayload(inferenceFailure.reason),
        retryBudgetCode: inferenceFailure.reason,
        stage: inferenceFailure.stage,
      },
    }
  }

  const code = mapWorkerCodeToV2NonRetryable(workerClassification)
  return {
    inferenceFailure,
    workerClassification,
    classified: {
      failure: toNonRetryablePayload(code),
      retryBudgetCode: code,
      stage: workerClassification.stage,
    },
  }
}

export function buildV2RetryCheckpointState(params: {
  budgetSnapshot: RetryBudgetSnapshot | null
  classified: ClassifiedV2Failure
  command: V2QueueCommand
}): { checkpointState: Record<string, unknown>; errorSummary: string } {
  const { budgetSnapshot, classified, command } = params
  const errorSummary = `${classified.stage}: ${classified.failure.code}`
  const budgetMeta = buildV2FailureBudgetMeta(budgetSnapshot)
  return {
    errorSummary,
    checkpointState: {
      attempt: command.attempt,
      commandId: command.commandId,
      error: errorSummary,
      failureCode: classified.failure.code,
      failureStage: classified.stage,
      input: cloneAndFreezeRunInput(command.input),
      retryable: true,
      schemaVersion: V2_SCHEMA_VERSION,
      startedCommandId: command.commandId,
      ...(budgetMeta?.extraAttemptsUsed !== undefined
        ? { extraAttemptsUsed: budgetMeta.extraAttemptsUsed }
        : {}),
    },
  }
}

export function buildV2FailureOutcome(params: {
  budgetSnapshot: RetryBudgetSnapshot | null
  classified: ClassifiedV2Failure
  collector?: V2ToolCallCollector
  command: V2QueueCommand
  preserveCheckpoint?: boolean
  now: () => Date
}): V2TerminalOutcome {
  const { budgetSnapshot, classified, collector, command, now, preserveCheckpoint = false } = params
  const errorSummary = `${classified.stage}: ${classified.failure.code}`
  const budgetMeta = buildV2FailureBudgetMeta(budgetSnapshot, classified.retryBudgetCode)
  const events: V2AgentEvent[] = buildV2ToolEvents(collector, command)
  const failedEvent: V2CommissionAnalysisFailedEvent = {
    type: 'CommissionAnalysisFailed',
    commandId: command.commandId,
    eventId: randomUUID(),
    input: cloneAndFreezeRunInput(command.input),
    occurredAt: now().toISOString(),
    payload: classified.failure,
    schemaVersion: V2_SCHEMA_VERSION,
  }
  events.push(validateV2Event(failedEvent))

  return {
    errorSummary,
    events,
    checkpointState: {
      attempt: command.attempt,
      commandId: command.commandId,
      error: errorSummary,
      failureCode: classified.failure.code,
      failureStage: classified.stage,
      input: cloneAndFreezeRunInput(command.input),
      retryable: classified.failure.retryable,
      schemaVersion: V2_SCHEMA_VERSION,
      startedCommandId: command.commandId,
      ...(budgetMeta?.extraAttemptsUsed !== undefined
        ? { extraAttemptsUsed: budgetMeta.extraAttemptsUsed }
        : {}),
      ...(budgetMeta?.terminalFailureCode !== undefined
        ? { terminalFailureCode: budgetMeta.terminalFailureCode }
        : {}),
    },
    ...(preserveCheckpoint ? { preserveCheckpoint: true } : {}),
  }
}

export function buildV2RecoveredFailureOutcome(params: {
  budget: RetryBudgetSnapshot | null
  command: V2QueueCommand
  now: () => Date
}): V2TerminalOutcome {
  const { budget, command, now } = params
  let classified: ClassifiedV2Failure = {
    failure: toNonRetryablePayload('WorkflowFailed'),
    retryBudgetCode: 'WorkflowFailed',
    stage: 'Workflow',
  }

  if (budget?.status === 'Exhausted') {
    classified = {
      failure: toNonRetryablePayload('RetryExhausted'),
      retryBudgetCode: 'RetryExhausted',
      stage: 'Model',
    }
  } else if (budget?.status === 'Blocked') {
    const blockedCode = toBlockedFailureCode(budget.terminalFailureCode)
    const stage: FailureStage =
      blockedCode === 'StaleInput'
        ? 'Input'
        : blockedCode === 'HardSafetyBlock'
          ? 'Recommendation'
          : 'Model'
    classified = {
      failure: toNonRetryablePayload(blockedCode),
      retryBudgetCode: blockedCode,
      stage,
    }
  }

  return buildV2FailureOutcome({
    budgetSnapshot: budget,
    classified,
    command,
    now,
  })
}

export function buildV2AnalysisOutcomeResult(params: {
  command: V2QueueCommand
  events: V2AgentEvent[]
  invocation: TrustedV2Invocation
  outcome: V2CommissionAnalysisOutcome
  now: () => Date
}): { status: 'ClarificationNeeded' | 'Completed'; terminalOutcome: V2TerminalOutcome } {
  const { command, events, invocation, now, outcome } = params
  const toolCallCount = events.length
  const frozenInput = cloneAndFreezeRunInput(invocation.input)

  if (outcome.kind === 'ClarificationNeeded') {
    if (!invocation.input.autonomousRoundAvailable || invocation.input.replies.length > 0) {
      throw new InvalidRecommendationError('Clarification is not allowed for this Analysis Run')
    }
    const questions = validateV2ClarificationQuestions(outcome.questions)
    const clarificationEvent: V2CommissionClarificationNeededEvent = {
      type: 'CommissionClarificationNeeded',
      commandId: invocation.commandId,
      eventId: randomUUID(),
      input: frozenInput,
      occurredAt: now().toISOString(),
      payload: { questions },
      schemaVersion: V2_SCHEMA_VERSION,
    }
    return {
      status: 'ClarificationNeeded',
      terminalOutcome: {
        events: [...events, validateV2Event(clarificationEvent)],
        checkpointState: {
          attempt: command.attempt,
          clarificationId: outcome.clarificationId,
          commandId: command.commandId,
          input: frozenInput,
          questionCount: questions.length,
          schemaVersion: V2_SCHEMA_VERSION,
          startedCommandId: command.commandId,
          toolCallCount,
        },
      },
    }
  }

  const result = validateV2AnalysisResult(outcome.result)
  const completedEvent: V2CommissionAnalysisCompletedEvent = {
    type: 'CommissionAnalysisCompleted',
    commandId: invocation.commandId,
    eventId: randomUUID(),
    input: frozenInput,
    occurredAt: now().toISOString(),
    payload: result,
    schemaVersion: V2_SCHEMA_VERSION,
  }
  return {
    status: 'Completed',
    terminalOutcome: {
      events: [...events, validateV2Event(completedEvent)],
      checkpointState: {
        attempt: command.attempt,
        commandId: command.commandId,
        findingCount: result.findings.length,
        input: frozenInput,
        schemaVersion: V2_SCHEMA_VERSION,
        startedCommandId: command.commandId,
        toolCallCount,
      },
    },
  }
}
