import {
  ErrorCategory,
  ErrorDomain,
  MastraError,
  MastraNonRetryableError,
} from '@mastra/core/error'
import { describe, expect, it } from 'vitest'

import { ContractValidationError } from '../contracts/messages.ts'
import {
  classifyInferenceFailure,
  classifyWorkerError,
  isStructuredOutputError,
} from './classification.ts'
import { computeRetryDelayMs, sanitizeErrorSummary } from './retry.ts'
import {
  AuthorizationDeniedError,
  CorrectableGuardrailRejectionError,
  DataUnavailableError,
  HardSafetyBlockError,
  InputUnavailableError,
  InvalidRecommendationError,
  InvalidStructuredOutputError,
  RETRY_EXHAUSTED_SAFE_MESSAGE,
  RetryExhaustedError,
  StaleInputError,
  ToolExecutionError,
} from './stage-errors.ts'

const transientModel = { code: 'ModelUnavailable', retryable: true, stage: 'Model' }
const terminalWorkflow = { code: 'WorkflowFailed', retryable: false, stage: 'Workflow' }

describe('classifyWorkerError', () => {
  it.each([
    [new InputUnavailableError('bad run'), 'InputUnavailable', 'Input', false],
    [new DataUnavailableError('missing pricing'), 'DataUnavailable', 'ReadData', false],
    [new DataUnavailableError('db blip', { retryable: true }), 'DataUnavailable', 'ReadData', true],
    [new ToolExecutionError('tool boom'), 'ToolFailed', 'Tool', false],
    [
      new InvalidRecommendationError('bad schema'),
      'InvalidRecommendation',
      'Recommendation',
      false,
    ],
  ] as const)('classifies stage error %s', (error, code, stage, retryable) => {
    expect(classifyWorkerError(error)).toEqual({ code, retryable, stage })
  })

  it.each([
    ['AnalyzeCommission', 'InputUnavailable', 'Input'],
    ['analysis-result', 'InvalidRecommendation', 'Recommendation'],
    ['CommissionAnalysisCompleted', 'InvalidRecommendation', 'Recommendation'],
    ['CommissionToolCallRecorded', 'WorkflowFailed', 'Workflow'],
  ] as const)('classifies %s schema violations', (schema, code, stage) => {
    const error = new ContractValidationError(`${schema}.schema.json`, 'invalid payload')
    expect(classifyWorkerError(error)).toEqual({ code, retryable: false, stage })
  })

  it('unwraps stage errors on non-LLM Mastra errors', () => {
    const wrapped = new MastraError(
      { id: 'AGENT_RUN_FAILED', category: ErrorCategory.SYSTEM, domain: ErrorDomain.AGENT },
      new DataUnavailableError('missing pricing'),
    )
    expect(classifyWorkerError(wrapped)).toEqual({
      code: 'DataUnavailable',
      retryable: false,
      stage: 'ReadData',
    })
  })

  it.each(['08006', '40001', '40P01', '53300', '57014', '57P01'])(
    'retries PostgreSQL SQLSTATE %s',
    code => {
      expect(classifyWorkerError({ code })).toEqual({
        code: 'DataUnavailable',
        retryable: true,
        stage: 'ReadData',
      })
    },
  )

  it.each([
    { statusCode: 429 },
    { statusCode: 503 },
    { statusCode: 529 },
    { status: 408 },
    { details: { status: 502 } },
    { code: 'ETIMEDOUT' },
    { code: 'ECONNRESET' },
  ])('retries provider failure %j', error => {
    expect(classifyWorkerError(error)).toEqual(transientModel)
  })

  it.each([
    { code: 'EPIPE', flag: true },
    { code: 'ECONNRESET', flag: false },
  ])('retries wrapped APICallError transport failure $code (SDK flag $flag)', ({ flag, code }) => {
    const cause = Object.assign(new Error('socket hang up'), { code })
    const call = Object.assign(new Error('Cannot connect to API', { cause }), {
      name: 'AI_APICallError',
      isRetryable: flag,
    })
    const wrapped = new MastraError(
      { id: 'LLM_REQUEST_FAILED', category: ErrorCategory.THIRD_PARTY, domain: ErrorDomain.LLM },
      call,
    )
    expect(classifyWorkerError(wrapped)).toEqual(transientModel)
  })

  it.each([
    { statusCode: 401 },
    { statusCode: 400 },
    { details: { statusCode: 401 } },
    new MastraNonRetryableError('Do not retry', { cause: { statusCode: 429 } }),
  ])('does not retry terminal provider failure %j', error => {
    expect(classifyWorkerError(error)).toEqual({ ...transientModel, retryable: false })
  })

  it.each([new Error('unexpected failure'), 'plain string error'])('does not retry %s', error => {
    expect(classifyWorkerError(error)).toEqual(terminalWorkflow)
  })
})

describe('computeRetryDelayMs', () => {
  it.each([
    [1, 2000],
    [2, 4000],
    [3, 8000],
    [10, 60_000],
  ])('backs off attempt %s', (attempt, delay) => {
    expect(computeRetryDelayMs(attempt)).toBe(delay)
  })

  it.each([
    [0, 500],
    [1, 500],
    [2, 1000],
    [3, 1500],
  ])('honors configured limits at attempt %s', (attempt, delay) => {
    expect(computeRetryDelayMs(attempt, { baseDelayMs: 500, maxDelayMs: 1500 })).toBe(delay)
  })
})

describe('sanitizeErrorSummary', () => {
  it('keeps the first line within 200 characters and falls back on empty text', () => {
    expect(sanitizeErrorSummary(new Error('Top line failure\n    at secretFn'))).toBe(
      'Top line failure',
    )
    expect(sanitizeErrorSummary(new Error('x'.repeat(260)))).toBe('x'.repeat(200))
    expect(sanitizeErrorSummary(new Error('   '))).toBe('Unknown worker error')
    expect(sanitizeErrorSummary('string error\nwith newline')).toBe('string error')
  })
})

describe('classifyInferenceFailure', () => {
  it('keeps structured output and exhausted errors retry-safe without leaking raw causes', () => {
    const invalid = new InvalidStructuredOutputError()
    expect(invalid.retryable).toBe(true)
    expect(invalid).not.toHaveProperty('cause')

    const exhausted = new RetryExhaustedError('InvalidStructuredOutput')
    expect(exhausted.message).toBe(RETRY_EXHAUSTED_SAFE_MESSAGE)
    expect(exhausted.retryable).toBe(false)
    expect(exhausted.code).toBe('InvalidRecommendation')
    expect(exhausted.stage).toBe('Recommendation')
    expect(exhausted).not.toHaveProperty('cause')
    expect(classifyInferenceFailure(exhausted)).toEqual({
      kind: 'Exhausted',
      lastReason: 'InvalidStructuredOutput',
      reason: 'RetryExhausted',
      stage: 'Recommendation',
      v1Code: 'InvalidRecommendation',
    })
  })

  it.each([
    [
      { code: 'ETIMEDOUT' },
      { kind: 'Retryable', reason: 'Timeout', stage: 'Model', v1Code: 'ModelUnavailable' },
    ],
    [
      { statusCode: 429 },
      { kind: 'Retryable', reason: 'RateLimited', stage: 'Model', v1Code: 'ModelUnavailable' },
    ],
    [
      { statusCode: 503 },
      {
        kind: 'Retryable',
        reason: 'ProviderUnavailable',
        stage: 'Model',
        v1Code: 'ModelUnavailable',
      },
    ],
    [
      new CorrectableGuardrailRejectionError(),
      {
        kind: 'Retryable',
        reason: 'CorrectableGuardrailRejection',
        stage: 'Recommendation',
        v1Code: 'InvalidRecommendation',
      },
    ],
    [
      { statusCode: 401 },
      {
        kind: 'Blocked',
        reason: 'AuthorizationDenied',
        stage: 'Model',
        v1Code: 'ModelUnavailable',
      },
    ],
    [
      new AuthorizationDeniedError('denied', 'Input'),
      {
        kind: 'Blocked',
        reason: 'AuthorizationDenied',
        stage: 'Input',
        v1Code: 'InputUnavailable',
      },
    ],
    [
      new StaleInputError(),
      { kind: 'Blocked', reason: 'StaleInput', stage: 'Input', v1Code: 'InputUnavailable' },
    ],
    [
      new HardSafetyBlockError(),
      {
        kind: 'Blocked',
        reason: 'HardSafetyBlock',
        stage: 'Recommendation',
        v1Code: 'InvalidRecommendation',
      },
    ],
    [
      new MastraNonRetryableError('stop', { cause: { statusCode: 429 } }),
      { kind: 'NonRetryable', stage: 'Model', v1Code: 'ModelUnavailable' },
    ],
    [
      new MastraNonRetryableError('stop', { cause: new HardSafetyBlockError() }),
      {
        kind: 'Blocked',
        reason: 'HardSafetyBlock',
        stage: 'Recommendation',
        v1Code: 'InvalidRecommendation',
      },
    ],
  ])('classifies %j accurately', (error, expected) => {
    expect(classifyInferenceFailure(error)).toEqual(expected)
  })

  it('detects Mastra structured output errors by ID and AI SDK error names', () => {
    const mastraSchemaError = new MastraError({
      id: 'STRUCTURED_OUTPUT_SCHEMA_VALIDATION_FAILED',
      category: ErrorCategory.USER,
      domain: ErrorDomain.LLM,
    })
    expect(isStructuredOutputError(mastraSchemaError)).toBe(true)
    expect(classifyInferenceFailure(mastraSchemaError)).toEqual({
      kind: 'Retryable',
      reason: 'InvalidStructuredOutput',
      stage: 'Recommendation',
      v1Code: 'InvalidRecommendation',
    })

    const aiParseError = Object.assign(new Error('bad json'), { name: 'AI_JSONParseError' })
    expect(isStructuredOutputError(aiParseError)).toBe(true)
    expect(isStructuredOutputError(new Error('other'))).toBe(false)
  })

  it('classifies Mastra content-filter truncation as HardSafetyBlock instead of structured output repair', () => {
    const filtered = new MastraError({
      id: 'STRUCTURED_OUTPUT_TRUNCATED',
      category: ErrorCategory.SYSTEM,
      details: { finishReason: 'content-filter', value: 'partial' },
      domain: ErrorDomain.AGENT,
    })
    expect(isStructuredOutputError(filtered)).toBe(false)
    expect(classifyInferenceFailure(filtered)).toEqual({
      kind: 'Blocked',
      reason: 'HardSafetyBlock',
      stage: 'Recommendation',
      v1Code: 'InvalidRecommendation',
    })

    const truncated = new MastraError({
      id: 'STRUCTURED_OUTPUT_TRUNCATED',
      category: ErrorCategory.SYSTEM,
      details: { finishReason: 'length', value: '{' },
      domain: ErrorDomain.AGENT,
    })
    expect(isStructuredOutputError(truncated)).toBe(true)
    expect(classifyInferenceFailure(truncated)).toEqual({
      kind: 'Retryable',
      reason: 'InvalidStructuredOutput',
      stage: 'Recommendation',
      v1Code: 'InvalidRecommendation',
    })
  })
})
