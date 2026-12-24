import type { FailureCode, FailureStage } from './contracts/messages.ts'

import { classifyProviderError, MastraError, MastraNonRetryableError } from '@mastra/core/error'

import { ContractValidationError } from './contracts/messages.ts'

export interface WorkerErrorClassification {
  code: FailureCode
  stage: FailureStage
  retryable: boolean
}

export interface RetryBackoffOptions {
  baseDelayMs?: number
  maxDelayMs?: number
}

export interface WorkerStageErrorOptions {
  cause?: unknown
  retryable?: boolean
}

export const DEFAULT_RETRY_BASE_DELAY_MS = 2000
export const DEFAULT_RETRY_MAX_DELAY_MS = 60_000
const MAX_ERROR_SUMMARY_LENGTH = 200

const TRANSIENT_PG_SQLSTATES = new Set([
  '08000',
  '08003',
  '08006',
  '40001',
  '40P01',
  '53300',
  '57P01',
  '57P02',
  '57P03',
])

const RETRYABLE_PROVIDER_KINDS = new Set(['rate_limited', 'timeout', 'unavailable'])
const NON_RETRYABLE_PROVIDER_KINDS = new Set([
  'auth',
  'quota',
  'context_overflow',
  'model_rejected',
  'tool_history_rejected',
  'invalid_request',
])

const RETRYABLE_NETWORK_CODES = new Set([
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
])
const RETRYABLE_HTTP_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504, 529])
const NON_RETRYABLE_HTTP_STATUS_CODES = new Set([400, 401, 403, 404, 422])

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

export class ModelUnavailableError extends WorkerStageError {
  constructor(message: string, options: WorkerStageErrorOptions = {}) {
    super('ModelUnavailable', 'Model', message, options)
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

function readStringCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return undefined
  }
  const value = (err as { code?: unknown }).code
  return typeof value === 'string' ? value : undefined
}

function readStatusCode(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined
  }
  const record = err as {
    details?: { status?: unknown; statusCode?: unknown }
    status?: unknown
    statusCode?: unknown
  }
  for (const candidate of [
    record.statusCode,
    record.status,
    record.details?.statusCode,
    record.details?.status,
  ]) {
    if (typeof candidate === 'number' && Number.isInteger(candidate)) {
      return candidate
    }
  }
  return undefined
}

function classifyProviderFailure(err: unknown): WorkerErrorClassification | null {
  const providerKind = classifyProviderError(err)
  if (RETRYABLE_PROVIDER_KINDS.has(providerKind)) {
    return { code: 'ModelUnavailable', retryable: true, stage: 'Model' }
  }
  if (NON_RETRYABLE_PROVIDER_KINDS.has(providerKind)) {
    return { code: 'ModelUnavailable', retryable: false, stage: 'Model' }
  }

  const statusCode = readStatusCode(err)
  if (statusCode !== undefined) {
    if (RETRYABLE_HTTP_STATUS_CODES.has(statusCode)) {
      return { code: 'ModelUnavailable', retryable: true, stage: 'Model' }
    }
    if (NON_RETRYABLE_HTTP_STATUS_CODES.has(statusCode)) {
      return { code: 'ModelUnavailable', retryable: false, stage: 'Model' }
    }
  }

  const code = readStringCode(err)
  if (code !== undefined && RETRYABLE_NETWORK_CODES.has(code)) {
    return { code: 'ModelUnavailable', retryable: true, stage: 'Model' }
  }

  if (err instanceof MastraError && err.domain === 'LLM') {
    return { code: 'ModelUnavailable', retryable: false, stage: 'Model' }
  }

  return null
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
    if (inner) {
      return { ...inner, retryable: false }
    }
    return { code: 'WorkflowFailed', retryable: false, stage: 'Workflow' }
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

  const provider = classifyProviderFailure(err)
  if (provider) {
    return provider
  }

  if (err instanceof MastraError && err.cause !== undefined) {
    return classifyWorkerError(err.cause)
  }

  return { code: 'WorkflowFailed', retryable: false, stage: 'Workflow' }
}

/**
 * Computes exponential retry backoff in milliseconds: baseDelayMs * 2^(attempt - 1), capped at
 * maxDelayMs.
 */
export function computeRetryDelayMs(attempt: number, options: RetryBackoffOptions = {}): number {
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS)
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS)
  const exponent = Math.max(0, Math.trunc(attempt) - 1)
  return Math.min(maxDelayMs, baseDelayMs * 2 ** exponent)
}

/**
 * Returns a single-line safe error summary stripped of stack traces and truncated to 200 chars.
 */
export function sanitizeErrorSummary(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() ?? ''
  if (firstLine.length === 0) {
    return 'Unknown worker error'
  }
  return firstLine.slice(0, MAX_ERROR_SUMMARY_LENGTH)
}
