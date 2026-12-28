import {
  AuthorizationDeniedError,
  InputUnavailableError,
  StaleInputError,
  ToolExecutionError,
} from '../errors/stage-errors.ts'

export const V2_SCHEMA_VERSION = 2 as const
export const V2_COMMISSION_AGENT_MODE = 'CommissionAgent' as const

export type V2SchemaVersion = typeof V2_SCHEMA_VERSION
export type V2AgentMode = typeof V2_COMMISSION_AGENT_MODE

export const VERSIONED_SOURCE_KINDS = [
  'Brief',
  'ClarificationReply',
  'ServicePolicy',
  'RequestFormField',
  'AddOn',
  'DesignerInstruction',
  'InternalNote',
  'File',
] as const

export type VersionedSourceKind = (typeof VERSIONED_SOURCE_KINDS)[number]

export const CALCULATION_SOURCE_KINDS = ['QuoteCalculation', 'ScheduleCalculation'] as const

export type CalculationSourceKind = (typeof CALCULATION_SOURCE_KINDS)[number]

export interface VersionedSourceRef {
  readonly kind: VersionedSourceKind
  readonly id: string
  readonly revision: number
}

export interface BriefSourceRef {
  readonly kind: 'Brief'
  readonly id: string
  readonly revision: number
}

export interface CalculationRef {
  readonly kind: CalculationSourceKind
  readonly id: string
}

export type SourceRef = VersionedSourceRef | CalculationRef

export interface ClarificationReplyRef {
  readonly clarificationId: string
  readonly replyRevision: number
}

export interface RunInput {
  readonly workspaceId: string
  readonly commissionId: string
  readonly runId: string
  readonly briefVersion: number
  readonly serviceId: string
  readonly serviceRevision: number
  readonly draftRevision?: number
  readonly replies: readonly ClarificationReplyRef[]
  readonly instructionRefs: readonly SourceRef[]
  readonly selectedSources: readonly SourceRef[]
  readonly autonomousRoundAvailable: boolean
}

export type V2RunInput = RunInput

export interface AnalyzeCommissionV2Command {
  readonly schemaVersion: V2SchemaVersion
  readonly commandId: string
  readonly input: RunInput
}

export interface V2CommandLease {
  readonly claimedBy: string
  readonly attempt: number
  readonly leaseExpiresAt: Date | string
  readonly isLive?: boolean
}

export interface ValidatedV2CommandLease {
  readonly claimedBy: string
  readonly attempt: number
  readonly leaseExpiresAt: Date
}

export interface LeasedV2CommandRow {
  readonly id: string
  readonly commandType: string
  readonly schemaVersion: number
  readonly persistedMode?: string | null
  readonly runId: string
  readonly commissionId: string
  readonly workspaceId: string
  readonly deployment?: string | null
  readonly fixtureGeneration?: number | null
  readonly lease?: V2CommandLease | null
}

export interface ValidatedV2QueueMetadata {
  readonly id: string
  readonly commandType: 'AnalyzeCommission'
  readonly schemaVersion: V2SchemaVersion
  readonly persistedMode: V2AgentMode
  readonly runId: string
  readonly commissionId: string
  readonly workspaceId: string
  readonly deployment: string
  readonly fixtureGeneration: number
  readonly lease: ValidatedV2CommandLease
}

export interface ActiveV2Environment {
  readonly deployment: string
  readonly fixtureGeneration: number
  readonly now?: Date
}

export interface TrustedV2Invocation {
  readonly schemaVersion: V2SchemaVersion
  readonly commandId: string
  readonly mode: V2AgentMode
  readonly boundBrief: BriefSourceRef
  readonly boundBriefId: string
  readonly input: RunInput
  readonly queueMetadata: ValidatedV2QueueMetadata
}

export interface V2CommissionRequestContextValues {
  readonly schemaVersion: V2SchemaVersion
  readonly commandId: string
  readonly mode: V2AgentMode
  readonly boundBriefId: string
  readonly input: RunInput
}

export type V2RetryableFailureCode =
  | 'Timeout'
  | 'ProviderUnavailable'
  | 'RateLimited'
  | 'InvalidStructuredOutput'
  | 'CorrectableGuardrailRejection'

export type V2NonRetryableFailureCode =
  | 'AuthorizationDenied'
  | 'StaleInput'
  | 'HardSafetyBlock'
  | 'RetryExhausted'
  | 'InputUnavailable'
  | 'ToolFailed'
  | 'WorkflowFailed'

export type V2FailureCode = V2RetryableFailureCode | V2NonRetryableFailureCode

/**
 * Exact non-disclosing safe messages mandated by
 * `contracts/messaging/v2/schemas/CommissionAnalysisFailed.schema.json`.
 */
export const V2_NON_RETRYABLE_SAFE_MESSAGES: Readonly<Record<V2NonRetryableFailureCode, string>> =
  Object.freeze({
    AuthorizationDenied: 'Analysis could not access its inputs.',
    HardSafetyBlock: 'Analysis did not pass the required safety check.',
    InputUnavailable: 'Analysis could not access its inputs.',
    RetryExhausted: 'Analysis could not finish. You can continue manually.',
    StaleInput: 'The Commission changed before analysis finished.',
    ToolFailed: 'Analysis could not finish a required step.',
    WorkflowFailed: 'Analysis could not finish. You can continue manually.',
  })

/**
 * Strict wire payload shape for non-retryable `CommissionAnalysisFailed` events
 * (`additionalProperties: false` in `CommissionAnalysisFailed.schema.json`).
 */
export interface V2FailureOutcome {
  readonly code: V2NonRetryableFailureCode
  readonly safeMessage: string
  readonly retryable: false
}

export interface V2NonRetryableFailure extends V2FailureOutcome {
  readonly retryDelta: 0
}

export type V2InvocationRejectionReason =
  | 'RejectedLegacyOrUnsupportedCommand'
  | 'RejectedMissingQueueMetadata'
  | 'RejectedUnsupportedMode'
  | 'RejectedInvalidV2Payload'
  | 'RejectedRowPayloadMismatch'
  | 'RejectedInvalidBriefBinding'
  | 'BlockedDeploymentMismatch'
  | 'BlockedRetiredGeneration'
  | 'BlockedExpiredLease'

export type V2InvocationValidationResult =
  | {
      readonly invocation: TrustedV2Invocation
      readonly ok: true
      readonly retryDelta: 0
    }
  | {
      readonly failure: V2NonRetryableFailure
      readonly ok: false
      readonly reason: V2InvocationRejectionReason
      readonly retryDelta: 0
    }

export interface V2NonRetryableErrorOptions {
  readonly httpStatus?: number
  readonly problemCode?: string
  readonly reason?: V2InvocationRejectionReason
}

export function createV2NonRetryableFailure(
  code: V2NonRetryableFailureCode,
): V2NonRetryableFailure {
  return Object.freeze({
    code,
    retryable: false,
    retryDelta: 0,
    safeMessage: V2_NON_RETRYABLE_SAFE_MESSAGES[code],
  })
}

export function toV2FailureOutcome(failure: V2FailureOutcome): V2FailureOutcome {
  return Object.freeze({
    code: failure.code,
    retryable: false,
    safeMessage: failure.safeMessage,
  })
}

export class V2AuthorizationDeniedError extends AuthorizationDeniedError {
  readonly failureCode = 'AuthorizationDenied' as const
  readonly safeMessage: string
  readonly failure: V2NonRetryableFailure
  readonly retryDelta = 0 as const
  readonly httpStatus: number | undefined
  readonly problemCode: string | undefined
  readonly reason: V2InvocationRejectionReason | undefined

  constructor(options: V2NonRetryableErrorOptions = {}) {
    const failure = createV2NonRetryableFailure('AuthorizationDenied')
    super(failure.safeMessage, 'Input')
    this.safeMessage = failure.safeMessage
    this.failure = failure
    this.httpStatus = options.httpStatus
    this.problemCode = options.problemCode
    this.reason = options.reason
  }
}

export class V2StaleInputError extends StaleInputError {
  readonly failureCode = 'StaleInput' as const
  readonly safeMessage: string
  readonly failure: V2NonRetryableFailure
  readonly retryDelta = 0 as const
  readonly httpStatus: number | undefined
  readonly problemCode: string | undefined
  readonly reason: V2InvocationRejectionReason | undefined

  constructor(options: V2NonRetryableErrorOptions = {}) {
    const failure = createV2NonRetryableFailure('StaleInput')
    super(failure.safeMessage)
    this.safeMessage = failure.safeMessage
    this.failure = failure
    this.httpStatus = options.httpStatus
    this.problemCode = options.problemCode
    this.reason = options.reason
  }
}

export class V2InputUnavailableError extends InputUnavailableError {
  readonly failureCode = 'InputUnavailable' as const
  readonly safeMessage: string
  readonly failure: V2NonRetryableFailure
  readonly retryDelta = 0 as const
  readonly httpStatus: number | undefined
  readonly problemCode: string | undefined
  readonly reason: V2InvocationRejectionReason | undefined

  constructor(options: V2NonRetryableErrorOptions = {}) {
    const failure = createV2NonRetryableFailure('InputUnavailable')
    super(failure.safeMessage, { retryable: false })
    this.safeMessage = failure.safeMessage
    this.failure = failure
    this.httpStatus = options.httpStatus
    this.problemCode = options.problemCode
    this.reason = options.reason
  }
}

export class V2ToolFailedError extends ToolExecutionError {
  readonly failureCode = 'ToolFailed' as const
  readonly safeMessage: string
  readonly failure: V2NonRetryableFailure
  readonly retryDelta = 0 as const
  readonly httpStatus: number | undefined
  readonly problemCode: string | undefined
  readonly reason: V2InvocationRejectionReason | undefined

  constructor(options: V2NonRetryableErrorOptions = {}) {
    const failure = createV2NonRetryableFailure('ToolFailed')
    super(failure.safeMessage, { retryable: false })
    this.safeMessage = failure.safeMessage
    this.failure = failure
    this.httpStatus = options.httpStatus
    this.problemCode = options.problemCode
    this.reason = options.reason
  }
}

export type V2NonRetryableError =
  | V2AuthorizationDeniedError
  | V2StaleInputError
  | V2InputUnavailableError
  | V2ToolFailedError

export type V2InvocationRejectedError = V2NonRetryableError & {
  readonly reason: V2InvocationRejectionReason
}

export function isV2NonRetryableError(value: unknown): value is V2NonRetryableError {
  return (
    value instanceof V2AuthorizationDeniedError ||
    value instanceof V2StaleInputError ||
    value instanceof V2InputUnavailableError ||
    value instanceof V2ToolFailedError
  )
}

export function isV2InvocationRejectedError(value: unknown): value is V2InvocationRejectedError {
  return isV2NonRetryableError(value) && value.reason !== undefined
}

export function createV2InvocationRejectedError(
  reason: V2InvocationRejectionReason,
  code: 'AuthorizationDenied' | 'StaleInput' | 'InputUnavailable',
): V2InvocationRejectedError {
  if (code === 'StaleInput') {
    return new V2StaleInputError({ reason }) as V2InvocationRejectedError
  }
  if (code === 'AuthorizationDenied') {
    return new V2AuthorizationDeniedError({ reason }) as V2InvocationRejectedError
  }
  return new V2InputUnavailableError({ reason }) as V2InvocationRejectedError
}
