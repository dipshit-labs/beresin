import type {
  BlockedFailureCode,
  FailureCode,
  RetryableFailureCode,
  RetryBudgetLedger,
  RetryOrigin,
} from '../../contracts/messages.ts'

export type RetryBudgetStatus = 'Active' | 'Blocked' | 'Exhausted' | 'Terminal'
export type OperationKind = 'Step' | 'Screening'

export type OperationOutcome =
  | { kind: 'Succeeded' }
  | { kind: 'RetryableFailure'; reason: RetryableFailureCode }
  | { kind: 'BlockedFailure'; reason: BlockedFailureCode }
  | { code: FailureCode; kind: 'NonRetryableFailure' }

export interface OperationRecord {
  attemptId?: string
  commandId: string
  deliveryAttempt: number
  kind: OperationKind
  operationId: string
  outcome?: OperationOutcome
  status: 'Dispatched' | 'Succeeded' | 'Failed'
  stepKey: string
}

export type RecordedOutcomePayload =
  | { kind: 'ModelOutput'; value: unknown }
  | { kind: 'AnalysisOutcome'; value: unknown }

export interface RetryBudgetSnapshot {
  extraAttemptsUsed: number
  lastFailureReason: RetryableFailureCode | null
  ledger: RetryBudgetLedger
  operations: OperationRecord[]
  recordedOutcome: RecordedOutcomePayload | null
  recordedOutcomeCommandId: string | null
  remainingExtraAttempts: number
  status: RetryBudgetStatus
  terminalFailureCode: string | null
}

export type DispatchRequest =
  | { kind: OperationKind; stepKey: string }
  | {
      kind: OperationKind
      operationId: string
      origin: RetryOrigin
      reason: RetryableFailureCode
      stepKey: string
    }

export type DispatchAuthorization =
  | {
      attemptId?: string
      isExtraAttempt: boolean
      kind: 'Authorized'
      ledger: RetryBudgetLedger
      operationId: string
      origin?: RetryOrigin
      reason?: RetryableFailureCode
    }
  | {
      kind: 'Exhausted'
      lastReason?: RetryableFailureCode
      ledger: RetryBudgetLedger
      terminalFailureCode: string
    }
  | { kind: 'Blocked'; ledger: RetryBudgetLedger; reason: BlockedFailureCode }
  | { kind: 'Terminal'; ledger: RetryBudgetLedger }

export type AuthorizedDispatch = Extract<DispatchAuthorization, { kind: 'Authorized' }>

export type DispatchOutcomeInput =
  | { kind: 'Succeeded'; recordedOutcome?: RecordedOutcomePayload }
  | { kind: 'RetryableFailure'; reason: RetryableFailureCode }
  | { kind: 'BlockedFailure'; reason: BlockedFailureCode }
  | { code: FailureCode; kind: 'NonRetryableFailure' }
  | { kind: 'NonInferenceFailure' }

export interface DispatchToken {
  attemptId?: string
  operationId: string
}

export interface RecordOutcomeResult {
  ledger: RetryBudgetLedger
  reason?: 'NotActive' | 'Superseded'
  recorded: boolean
  status: RetryBudgetStatus
}

export interface RunRetryBudget {
  authorizeDispatch: (request: DispatchRequest) => Promise<DispatchAuthorization>
  inspect: () => Promise<RetryBudgetSnapshot>
  recordOutcome: (
    dispatch: DispatchToken,
    outcome: DispatchOutcomeInput,
  ) => Promise<RecordOutcomeResult>
}

export interface RetryBudgetRow {
  active_attempt_id: string | null
  active_operation_id: string | null
  command_id: string
  commission_id: string
  last_failure_reason: RetryableFailureCode | null
  ledger: unknown
  operations: unknown
  recorded_outcome: unknown
  recorded_outcome_command_id: string | null
  run_id: string
  status: RetryBudgetStatus
  terminal_failure_code: string | null
  workspace_id: string
}

export interface RowUpdateFields {
  activeAttemptId: string | null
  activeOperationId: string | null
  lastFailureReason: RetryableFailureCode | null
  ledger: RetryBudgetLedger
  operations: OperationRecord[]
  recordedOutcome: RecordedOutcomePayload | null
  recordedOutcomeCommandId: string | null
  status: RetryBudgetStatus
  terminalFailureCode: string | null
}
