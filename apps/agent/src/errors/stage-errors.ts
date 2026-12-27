import type {
  BlockedFailureCode,
  FailureCode,
  FailureStage,
  RetryableFailureCode,
} from '../contracts/messages.ts'

export interface WorkerStageErrorOptions {
  cause?: unknown
  retryable?: boolean
}

export const RETRY_EXHAUSTED_SAFE_MESSAGE = 'Analysis could not finish. You can continue manually.'

export class WorkerStageError extends Error {
  readonly code: FailureCode
  readonly stage: FailureStage
  readonly retryable: boolean

  constructor(
    code: FailureCode,
    stage: FailureStage,
    message: string,
    options: WorkerStageErrorOptions = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = new.target.name
    this.code = code
    this.stage = stage
    this.retryable = options.retryable ?? false
  }
}

export class InputUnavailableError extends WorkerStageError {
  constructor(message: string, options: WorkerStageErrorOptions = {}) {
    super('InputUnavailable', 'Input', message, options)
  }
}

export class DataUnavailableError extends WorkerStageError {
  constructor(message: string, options: WorkerStageErrorOptions = {}) {
    super('DataUnavailable', 'ReadData', message, options)
  }
}

export class ToolExecutionError extends WorkerStageError {
  constructor(message: string, options: WorkerStageErrorOptions = {}) {
    super('ToolFailed', 'Tool', message, options)
  }
}

export class InvalidRecommendationError extends WorkerStageError {
  constructor(message: string, options: WorkerStageErrorOptions = {}) {
    super('InvalidRecommendation', 'Recommendation', message, options)
  }
}

export class InvalidStructuredOutputError extends InvalidRecommendationError {
  constructor(message = 'Claude did not return a valid structured Draft') {
    // Omit raw cause so malformed model output and prompts cannot leak out of this boundary.
    super(message, { retryable: true })
  }
}

export class CorrectableGuardrailRejectionError extends InvalidRecommendationError {
  constructor(message = 'Model output failed a correctable guardrail check') {
    super(message, { retryable: true })
  }
}

export class AuthorizationDeniedError extends WorkerStageError {
  constructor(
    message = 'Access denied for this analysis request',
    stage: 'Input' | 'Model' = 'Model',
  ) {
    super(stage === 'Input' ? 'InputUnavailable' : 'ModelUnavailable', stage, message, {
      retryable: false,
    })
  }
}

export class StaleInputError extends InputUnavailableError {
  constructor(message = 'Input revision is no longer current') {
    super(message, { retryable: false })
  }
}

export class HardSafetyBlockError extends InvalidRecommendationError {
  constructor(message = 'Model output was blocked by a safety policy') {
    super(message, { retryable: false })
  }
}

export class RetryExhaustedError extends WorkerStageError {
  readonly lastReason: RetryableFailureCode | undefined

  constructor(lastReason?: RetryableFailureCode) {
    const isRecommendation =
      lastReason === 'InvalidStructuredOutput' || lastReason === 'CorrectableGuardrailRejection'
    super(
      isRecommendation ? 'InvalidRecommendation' : 'ModelUnavailable',
      isRecommendation ? 'Recommendation' : 'Model',
      RETRY_EXHAUSTED_SAFE_MESSAGE,
      { retryable: false },
    )
    this.lastReason = lastReason
  }
}

export function toBlockedFailureCode(code: string | null | undefined): BlockedFailureCode {
  if (code === 'StaleInput' || code === 'HardSafetyBlock') return code
  return 'AuthorizationDenied'
}

export function createBlockedError(reason: BlockedFailureCode): WorkerStageError {
  if (reason === 'AuthorizationDenied') return new AuthorizationDeniedError()
  if (reason === 'StaleInput') return new StaleInputError()
  return new HardSafetyBlockError()
}
