import type {
  RetryableFailureCode,
  RetryBudgetLedger,
  RetryOrigin,
} from '../../contracts/messages.ts'
import type { InferenceFailureClassification } from '../../errors/classification.ts'
import type { QueueCommand } from '../command-queue.ts'
import type {
  DispatchAuthorization,
  DispatchOutcomeInput,
  DispatchRequest,
  DispatchToken,
  OperationRecord,
  RecordedOutcomePayload,
  RetryBudgetRow,
  RetryBudgetSnapshot,
  RetryBudgetStatus,
  RowUpdateFields,
} from './types.ts'

import { randomUUID } from 'node:crypto'

import {
  MAX_EXTRA_INFERENCE_ATTEMPTS,
  validateRetryBudgetLedger,
} from '../../contracts/messages.ts'
import {
  createBlockedError,
  RetryExhaustedError,
  StaleInputError,
  toBlockedFailureCode,
} from '../../errors/stage-errors.ts'

interface RepeatTarget {
  operationId: string
  origin: RetryOrigin
  reason: RetryableFailureCode
}

interface DispatchPlan {
  authorization: DispatchAuthorization
  update: RowUpdateFields
}

export function getLastFailureReason(
  lastFailureReason: RetryableFailureCode | null,
  ledger: RetryBudgetLedger,
): RetryableFailureCode | undefined {
  return lastFailureReason ?? ledger.extraAttempts.at(-1)?.reason
}

export function toAuthorizationError(
  auth: Exclude<DispatchAuthorization, { kind: 'Authorized' }>,
): Error {
  if (auth.kind === 'Exhausted') return new RetryExhaustedError(auth.lastReason)
  if (auth.kind === 'Blocked') return createBlockedError(auth.reason)
  return new StaleInputError('Analysis Run is already terminal')
}

export function assertRetryBudgetCanDispatch(snapshot: RetryBudgetSnapshot): void {
  if (snapshot.status === 'Exhausted') {
    throw new RetryExhaustedError(getLastFailureReason(snapshot.lastFailureReason, snapshot.ledger))
  }
  if (snapshot.status === 'Blocked') {
    throw createBlockedError(toBlockedFailureCode(snapshot.terminalFailureCode))
  }
  if (snapshot.status === 'Terminal') {
    throw new StaleInputError('Analysis Run is already terminal')
  }
}

export async function recordInferenceFailureOutcome(
  record: (outcome: DispatchOutcomeInput) => Promise<{ status: RetryBudgetStatus }>,
  classified: InferenceFailureClassification,
): Promise<void> {
  if (classified.kind === 'Retryable') {
    const recorded = await record({ kind: 'RetryableFailure', reason: classified.reason })
    if (recorded.status === 'Exhausted') {
      throw new RetryExhaustedError(classified.reason)
    }
    return
  }
  if (classified.kind === 'Blocked') {
    await record({ kind: 'BlockedFailure', reason: classified.reason })
    return
  }
  if (classified.kind === 'NonRetryable') {
    await record({ code: classified.v1Code, kind: 'NonRetryableFailure' })
  }
}

function parseRecordedOutcome(value: unknown): RecordedOutcomePayload | null {
  if (typeof value !== 'object' || value === null || !('kind' in value) || !('value' in value)) {
    return null
  }
  return value.kind === 'ModelOutput' || value.kind === 'AnalysisOutcome'
    ? (value as RecordedOutcomePayload)
    : null
}

function retainOutcome(row: RetryBudgetRow, commandId: string) {
  const recordedOutcome =
    row.recorded_outcome_command_id === commandId
      ? parseRecordedOutcome(row.recorded_outcome)
      : null
  return {
    recordedOutcome,
    recordedOutcomeCommandId: recordedOutcome !== null ? row.recorded_outcome_command_id : null,
  }
}

function buildRowUpdate(
  row: RetryBudgetRow,
  ledger: RetryBudgetLedger,
  operations: OperationRecord[],
  overrides: Partial<RowUpdateFields> = {},
): RowUpdateFields {
  return {
    activeAttemptId: null,
    activeOperationId: null,
    lastFailureReason: row.last_failure_reason,
    ledger,
    operations,
    recordedOutcome: null,
    recordedOutcomeCommandId: null,
    status: 'Active',
    terminalFailureCode: null,
    ...overrides,
  }
}

export function buildStaleInputBlockedUpdate(
  row: RetryBudgetRow,
  ledger: RetryBudgetLedger,
  operations: OperationRecord[],
): RowUpdateFields {
  return buildRowUpdate(row, ledger, operations, {
    status: 'Blocked',
    terminalFailureCode: 'StaleInput',
  })
}

export function toSnapshot(row: RetryBudgetRow, expectedCommandId?: string): RetryBudgetSnapshot {
  const ledger = validateRetryBudgetLedger(row.ledger)
  const operations = Array.isArray(row.operations) ? (row.operations as OperationRecord[]) : []
  const matchesCommand =
    expectedCommandId === undefined || row.recorded_outcome_command_id === expectedCommandId
  return {
    extraAttemptsUsed: ledger.extraAttempts.length,
    lastFailureReason: row.last_failure_reason,
    ledger,
    operations,
    recordedOutcome: matchesCommand ? parseRecordedOutcome(row.recorded_outcome) : null,
    recordedOutcomeCommandId: matchesCommand ? row.recorded_outcome_command_id : null,
    remainingExtraAttempts: Math.max(0, MAX_EXTRA_INFERENCE_ATTEMPTS - ledger.extraAttempts.length),
    status: row.status,
    terminalFailureCode: row.terminal_failure_code,
  }
}

function resolveRepeatTarget(
  request: DispatchRequest,
  existing: OperationRecord | undefined,
  lastFailureReason: RetryableFailureCode | null,
): RepeatTarget | null {
  if ('origin' in request) {
    return {
      operationId: request.operationId,
      origin: request.origin,
      reason: request.reason,
    }
  }
  if (!existing) return null
  let reason: RetryableFailureCode
  if (existing.status === 'Dispatched') {
    reason = 'Timeout'
  } else if (existing.outcome?.kind === 'RetryableFailure') {
    reason = existing.outcome.reason
  } else {
    // Keep the matched operation's identity instead of overwriting another failed step.
    reason = lastFailureReason ?? 'Timeout'
  }
  return { operationId: existing.operationId, origin: 'QueueRedelivery', reason }
}

export function resolveNonActiveAuthorization(
  row: RetryBudgetRow,
  ledger: RetryBudgetLedger,
): Exclude<DispatchAuthorization, { kind: 'Authorized' }> | null {
  if (row.status === 'Exhausted') {
    return {
      kind: 'Exhausted',
      lastReason: getLastFailureReason(row.last_failure_reason, ledger),
      ledger,
      terminalFailureCode: row.terminal_failure_code ?? 'RetryExhausted',
    }
  }
  if (row.status === 'Blocked') {
    return {
      kind: 'Blocked',
      ledger,
      reason: toBlockedFailureCode(row.terminal_failure_code),
    }
  }
  if (row.status === 'Terminal') {
    return { kind: 'Terminal', ledger }
  }
  return null
}

function planExtraAttemptDispatch(
  row: RetryBudgetRow,
  command: QueueCommand,
  ledger: RetryBudgetLedger,
  operations: OperationRecord[],
  request: DispatchRequest,
  repeatTarget: RepeatTarget,
): DispatchPlan {
  const attemptId = randomUUID()
  const nextLedger = validateRetryBudgetLedger({
    ...ledger,
    extraAttempts: [
      ...ledger.extraAttempts,
      {
        attemptId,
        operationId: repeatTarget.operationId,
        origin: repeatTarget.origin,
        reason: repeatTarget.reason,
      },
    ],
  })
  const nextOperations = operations.map((op): OperationRecord =>
    op.operationId === repeatTarget.operationId
      ? {
          ...op,
          attemptId,
          commandId: command.commandId,
          deliveryAttempt: command.attempt,
          outcome: undefined,
          status: 'Dispatched',
        }
      : op,
  )
  if (!nextOperations.some(op => op.operationId === repeatTarget.operationId)) {
    nextOperations.push({
      attemptId,
      commandId: command.commandId,
      deliveryAttempt: command.attempt,
      kind: request.kind,
      operationId: repeatTarget.operationId,
      status: 'Dispatched',
      stepKey: request.stepKey,
    })
  }
  return {
    authorization: {
      attemptId,
      isExtraAttempt: true,
      kind: 'Authorized',
      ledger: nextLedger,
      operationId: repeatTarget.operationId,
      origin: repeatTarget.origin,
      reason: repeatTarget.reason,
    },
    update: buildRowUpdate(row, nextLedger, nextOperations, {
      ...retainOutcome(row, command.commandId),
      activeAttemptId: attemptId,
      activeOperationId: repeatTarget.operationId,
      lastFailureReason: repeatTarget.reason,
    }),
  }
}

export function planActiveDispatch(
  row: RetryBudgetRow,
  command: QueueCommand,
  ledger: RetryBudgetLedger,
  operations: OperationRecord[],
  request: DispatchRequest,
): DispatchPlan {
  const existing =
    'operationId' in request
      ? operations.findLast(op => op.operationId === request.operationId)
      : operations.findLast(
          op => op.commandId === command.commandId && op.stepKey === request.stepKey,
        )
  const repeatTarget = resolveRepeatTarget(request, existing, row.last_failure_reason)

  if (!repeatTarget) {
    const operationId = randomUUID()
    const nextOperations: OperationRecord[] = [
      ...operations,
      {
        commandId: command.commandId,
        deliveryAttempt: command.attempt,
        kind: request.kind,
        operationId,
        status: 'Dispatched',
        stepKey: request.stepKey,
      },
    ]
    return {
      authorization: { isExtraAttempt: false, kind: 'Authorized', ledger, operationId },
      update: buildRowUpdate(row, ledger, nextOperations, {
        ...retainOutcome(row, command.commandId),
        activeOperationId: operationId,
      }),
    }
  }

  if (ledger.extraAttempts.length >= MAX_EXTRA_INFERENCE_ATTEMPTS) {
    const lastReason = row.last_failure_reason ?? repeatTarget.reason
    return {
      authorization: {
        kind: 'Exhausted',
        lastReason,
        ledger,
        terminalFailureCode: 'RetryExhausted',
      },
      update: buildRowUpdate(row, ledger, operations, {
        lastFailureReason: lastReason,
        status: 'Exhausted',
        terminalFailureCode: 'RetryExhausted',
      }),
    }
  }

  return planExtraAttemptDispatch(row, command, ledger, operations, request, repeatTarget)
}

export function buildOutcomeUpdate(
  row: RetryBudgetRow,
  commandId: string,
  ledger: RetryBudgetLedger,
  operations: OperationRecord[],
  dispatch: DispatchToken,
  outcome: DispatchOutcomeInput,
): RowUpdateFields {
  const retained = retainOutcome(row, commandId)
  if (outcome.kind === 'NonInferenceFailure') {
    const nextOperations =
      dispatch.attemptId === undefined
        ? operations.filter(op => op.operationId !== dispatch.operationId)
        : operations.map((op): OperationRecord =>
            op.operationId === dispatch.operationId ? { ...op, status: 'Failed' } : op,
          )
    return buildRowUpdate(row, ledger, nextOperations, retained)
  }

  const recordedOpOutcome =
    outcome.kind === 'Succeeded' ? ({ kind: 'Succeeded' } as const) : outcome
  const nextStatus: OperationRecord['status'] =
    outcome.kind === 'Succeeded' ? 'Succeeded' : 'Failed'
  const nextOperations = operations.map((op): OperationRecord =>
    op.operationId === dispatch.operationId
      ? { ...op, outcome: recordedOpOutcome, status: nextStatus }
      : op,
  )

  if (outcome.kind === 'Succeeded') {
    return buildRowUpdate(row, ledger, nextOperations, {
      recordedOutcome: outcome.recordedOutcome ?? retained.recordedOutcome,
      recordedOutcomeCommandId:
        outcome.recordedOutcome !== undefined ? commandId : retained.recordedOutcomeCommandId,
    })
  }
  if (outcome.kind === 'BlockedFailure') {
    return buildRowUpdate(row, ledger, nextOperations, {
      status: 'Blocked',
      terminalFailureCode: outcome.reason,
    })
  }
  if (outcome.kind === 'NonRetryableFailure') {
    return buildRowUpdate(row, ledger, nextOperations, {
      status: 'Terminal',
      terminalFailureCode: outcome.code,
    })
  }
  const exhausted = ledger.extraAttempts.length >= MAX_EXTRA_INFERENCE_ATTEMPTS
  return buildRowUpdate(row, ledger, nextOperations, {
    ...(exhausted ? {} : retained),
    lastFailureReason: outcome.reason,
    status: exhausted ? 'Exhausted' : 'Active',
    terminalFailureCode: exhausted ? 'RetryExhausted' : null,
  })
}
