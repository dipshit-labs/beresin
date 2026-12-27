import type {
  BlockedFailureCode,
  FailureCode,
  FailureStage,
  RetryableFailureCode,
} from '../contracts/messages.ts'

import {
  classifyProviderError,
  MastraError,
  MastraNonRetryableError,
  PROVIDER_CALL_ERROR_NAME,
} from '@mastra/core/error'

import { ContractValidationError } from '../contracts/messages.ts'
import {
  AuthorizationDeniedError,
  CorrectableGuardrailRejectionError,
  HardSafetyBlockError,
  InvalidStructuredOutputError,
  RetryExhaustedError,
  StaleInputError,
  WorkerStageError,
} from './stage-errors.ts'

export interface WorkerErrorClassification {
  code: FailureCode
  stage: FailureStage
  retryable: boolean
}

export type InferenceFailureClassification =
  | { kind: 'Retryable'; reason: RetryableFailureCode; stage: FailureStage; v1Code: FailureCode }
  | { kind: 'Blocked'; reason: BlockedFailureCode; stage: FailureStage; v1Code: FailureCode }
  | {
      kind: 'Exhausted'
      lastReason?: RetryableFailureCode
      reason: 'RetryExhausted'
      stage: FailureStage
      v1Code: FailureCode
    }
  | { kind: 'NonRetryable'; stage: FailureStage; v1Code: FailureCode }

type ProviderFailureKind = ReturnType<typeof classifyProviderError>

const TRANSIENT_PG_SQLSTATES: ReadonlySet<string> = new Set([
  '08000',
  '08003',
  '08006',
  '40001',
  '40P01',
  '53300',
  '57014',
  '57P01',
  '57P02',
  '57P03',
])

const TIMEOUT_NETWORK_CODES: ReadonlySet<string> = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
])

const UNAVAILABLE_NETWORK_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'ENOTFOUND',
  'UND_ERR_SOCKET',
])

const STRUCTURED_OUTPUT_ERROR_IDS: ReadonlySet<string> = new Set([
  'STRUCTURED_OUTPUT_SCHEMA_VALIDATION_FAILED',
  'STRUCTURED_OUTPUT_OBJECT_UNDEFINED',
  'STRUCTURED_OUTPUT_TRUNCATED',
])

const STRUCTURED_OUTPUT_ERROR_NAMES: ReadonlySet<string> = new Set([
  'AI_JSONParseError',
  'AI_TypeValidationError',
  'AI_NoObjectGeneratedError',
])

const PROVIDER_KIND_TO_INFERENCE: Readonly<
  Partial<Record<ProviderFailureKind, InferenceFailureClassification>>
> = {
  timeout: { kind: 'Retryable', reason: 'Timeout', stage: 'Model', v1Code: 'ModelUnavailable' },
  auth: {
    kind: 'Blocked',
    reason: 'AuthorizationDenied',
    stage: 'Model',
    v1Code: 'ModelUnavailable',
  },
  rate_limited: {
    kind: 'Retryable',
    reason: 'RateLimited',
    stage: 'Model',
    v1Code: 'ModelUnavailable',
  },
  unavailable: {
    kind: 'Retryable',
    reason: 'ProviderUnavailable',
    stage: 'Model',
    v1Code: 'ModelUnavailable',
  },
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function findInCauseChain<T>(
  err: unknown,
  inspect: (node: Record<string, unknown>) => T | undefined,
): T | undefined {
  const seen = new Set<object>()
  let current: unknown = err
  while (isRecord(current) && !seen.has(current)) {
    const match = inspect(current)
    if (match !== undefined) return match
    seen.add(current)
    current = current.cause
  }
  return undefined
}

export function isContentFilterError(error: unknown): boolean {
  return (
    findInCauseChain(error, node =>
      node instanceof MastraError &&
      node.id === 'STRUCTURED_OUTPUT_TRUNCATED' &&
      isRecord(node.details) &&
      node.details.finishReason === 'content-filter'
        ? true
        : undefined,
    ) === true
  )
}

export function isStructuredOutputError(error: unknown): boolean {
  if (isContentFilterError(error)) return false
  return (
    findInCauseChain(error, node => {
      if (!(node instanceof Error)) return undefined
      if (node instanceof MastraError && STRUCTURED_OUTPUT_ERROR_IDS.has(node.id)) return true
      return STRUCTURED_OUTPUT_ERROR_NAMES.has(node.name) ? true : undefined
    }) === true
  )
}

function readStringCode(err: unknown): string | undefined {
  return isRecord(err) && typeof err.code === 'string' ? err.code : undefined
}

function readStatusCode(err: unknown): number | undefined {
  if (!isRecord(err)) return undefined
  const details = isRecord(err.details) ? err.details : undefined
  for (const candidate of [err.statusCode, err.status, details?.statusCode, details?.status]) {
    if (typeof candidate === 'number' && Number.isInteger(candidate)) return candidate
  }
  return undefined
}

function classifyTransportError(error: Record<string, unknown>): RetryableFailureCode | undefined {
  const netCode = readStringCode(error) ?? ''
  const name = typeof error.name === 'string' ? error.name : undefined
  if (
    TIMEOUT_NETWORK_CODES.has(netCode) ||
    name === 'TimeoutError' ||
    name === 'MastraTimeoutError'
  ) {
    return 'Timeout'
  }
  if (UNAVAILABLE_NETWORK_CODES.has(netCode)) return 'ProviderUnavailable'
  if (error.isRetryable === true && name !== undefined && PROVIDER_CALL_ERROR_NAME.test(name)) {
    const statusCode = readStatusCode(error)
    if (statusCode === 408 || statusCode === 504) return 'Timeout'
    if (statusCode === 429) return 'RateLimited'
    return 'ProviderUnavailable'
  }
  return undefined
}

function classifyProviderInferenceFailure(err: unknown): InferenceFailureClassification | null {
  let providerKind = classifyProviderError(err)
  if (providerKind === 'unknown') {
    const statusCode = readStatusCode(err)
    if (statusCode !== undefined) providerKind = classifyProviderError({ statusCode })
  }
  const mapped = PROVIDER_KIND_TO_INFERENCE[providerKind]
  if (mapped) return mapped
  if (providerKind !== 'unknown') {
    return { kind: 'NonRetryable', stage: 'Model', v1Code: 'ModelUnavailable' }
  }
  const transportReason = findInCauseChain(err, classifyTransportError)
  return transportReason
    ? { kind: 'Retryable', reason: transportReason, stage: 'Model', v1Code: 'ModelUnavailable' }
    : null
}

function classifyContractValidationError(err: ContractValidationError): WorkerErrorClassification {
  if (
    err.schemaName.includes('AnalyzeCommission') ||
    err.schemaName.includes('ResumeCommissionAnalysis')
  ) {
    return { code: 'InputUnavailable', retryable: false, stage: 'Input' }
  }
  if (
    err.schemaName === 'analysis-result.schema.json' ||
    err.schemaName.includes('CommissionAnalysisCompleted')
  ) {
    return { code: 'InvalidRecommendation', retryable: false, stage: 'Recommendation' }
  }
  return { code: 'WorkflowFailed', retryable: false, stage: 'Workflow' }
}

export function classifyWorkerError(err: unknown): WorkerErrorClassification {
  if (err instanceof MastraNonRetryableError) {
    const inner = err.cause ? classifyWorkerError(err.cause) : null
    return inner
      ? { ...inner, retryable: false }
      : { code: 'WorkflowFailed', retryable: false, stage: 'Workflow' }
  }
  if (isContentFilterError(err)) {
    return { code: 'InvalidRecommendation', retryable: false, stage: 'Recommendation' }
  }
  if (err instanceof WorkerStageError) {
    return { code: err.code, retryable: err.retryable, stage: err.stage }
  }
  if (err instanceof ContractValidationError) {
    return classifyContractValidationError(err)
  }

  const pgCode = readStringCode(err)
  if (pgCode !== undefined && TRANSIENT_PG_SQLSTATES.has(pgCode)) {
    return { code: 'DataUnavailable', retryable: true, stage: 'ReadData' }
  }

  const provider = classifyProviderInferenceFailure(err)
  if (provider) {
    return {
      code: provider.v1Code,
      retryable: provider.kind === 'Retryable',
      stage: provider.stage,
    }
  }
  if (err instanceof MastraError && err.domain === 'LLM') {
    return { code: 'ModelUnavailable', retryable: false, stage: 'Model' }
  }
  if (err instanceof MastraError && err.cause !== undefined) {
    return classifyWorkerError(err.cause)
  }
  return { code: 'WorkflowFailed', retryable: false, stage: 'Workflow' }
}

function classifyTypedInferenceError(err: unknown): InferenceFailureClassification | null {
  if (err instanceof RetryExhaustedError) {
    return {
      kind: 'Exhausted',
      lastReason: err.lastReason,
      reason: 'RetryExhausted',
      stage: err.stage,
      v1Code: err.code,
    }
  }
  if (err instanceof AuthorizationDeniedError) {
    return { kind: 'Blocked', reason: 'AuthorizationDenied', stage: err.stage, v1Code: err.code }
  }
  if (err instanceof StaleInputError) {
    return { kind: 'Blocked', reason: 'StaleInput', stage: err.stage, v1Code: err.code }
  }
  if (err instanceof HardSafetyBlockError) {
    return { kind: 'Blocked', reason: 'HardSafetyBlock', stage: err.stage, v1Code: err.code }
  }
  if (isContentFilterError(err)) {
    return {
      kind: 'Blocked',
      reason: 'HardSafetyBlock',
      stage: 'Recommendation',
      v1Code: 'InvalidRecommendation',
    }
  }
  if (err instanceof CorrectableGuardrailRejectionError) {
    return {
      kind: 'Retryable',
      reason: 'CorrectableGuardrailRejection',
      stage: err.stage,
      v1Code: err.code,
    }
  }
  if (err instanceof InvalidStructuredOutputError || isStructuredOutputError(err)) {
    return {
      kind: 'Retryable',
      reason: 'InvalidStructuredOutput',
      stage: 'Recommendation',
      v1Code: 'InvalidRecommendation',
    }
  }
  return null
}

function classifyFallbackInferenceFailure(err: unknown): InferenceFailureClassification {
  if (err instanceof WorkerStageError) {
    return err.retryable && err.code === 'ModelUnavailable'
      ? { kind: 'Retryable', reason: 'ProviderUnavailable', stage: err.stage, v1Code: err.code }
      : { kind: 'NonRetryable', stage: err.stage, v1Code: err.code }
  }
  if (err instanceof ContractValidationError) {
    const classified = classifyContractValidationError(err)
    return { kind: 'NonRetryable', stage: classified.stage, v1Code: classified.code }
  }
  if (err instanceof MastraError && err.cause !== undefined) {
    return classifyInferenceFailure(err.cause)
  }
  if (err instanceof MastraError && err.domain === 'LLM') {
    return { kind: 'NonRetryable', stage: 'Model', v1Code: 'ModelUnavailable' }
  }
  return { kind: 'NonRetryable', stage: 'Workflow', v1Code: 'WorkflowFailed' }
}

export function classifyInferenceFailure(err: unknown): InferenceFailureClassification {
  const typed = classifyTypedInferenceError(err)
  if (typed) return typed

  if (err instanceof MastraNonRetryableError) {
    const inner = err.cause ? classifyInferenceFailure(err.cause) : null
    if (inner?.kind === 'Blocked' || inner?.kind === 'Exhausted') return inner
    return {
      kind: 'NonRetryable',
      stage: inner?.stage ?? 'Workflow',
      v1Code: inner?.v1Code ?? 'WorkflowFailed',
    }
  }

  return classifyProviderInferenceFailure(err) ?? classifyFallbackInferenceFailure(err)
}
