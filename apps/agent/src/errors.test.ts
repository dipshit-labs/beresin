import {
  ErrorCategory,
  ErrorDomain,
  MastraError,
  MastraNonRetryableError,
} from '@mastra/core/error'
import { describe, expect, it } from 'vitest'

import { ContractValidationError } from './contracts/messages.ts'
import {
  classifyWorkerError,
  computeRetryDelayMs,
  DataUnavailableError,
  InputUnavailableError,
  InvalidRecommendationError,
  ModelUnavailableError,
  sanitizeErrorSummary,
  ToolExecutionError,
} from './errors.ts'

describe('classifyWorkerError', () => {
  it('maps typed WorkerStageError subclasses directly', () => {
    expect(classifyWorkerError(new InputUnavailableError('bad run'))).toEqual({
      code: 'InputUnavailable',
      retryable: false,
      stage: 'Input',
    })
    expect(classifyWorkerError(new DataUnavailableError('missing pricing'))).toEqual({
      code: 'DataUnavailable',
      retryable: false,
      stage: 'ReadData',
    })
    expect(classifyWorkerError(new DataUnavailableError('db blip', { retryable: true }))).toEqual({
      code: 'DataUnavailable',
      retryable: true,
      stage: 'ReadData',
    })
    expect(
      classifyWorkerError(new ModelUnavailableError('rate limit', { retryable: true })),
    ).toEqual({
      code: 'ModelUnavailable',
      retryable: true,
      stage: 'Model',
    })
    expect(classifyWorkerError(new ModelUnavailableError('bad key'))).toEqual({
      code: 'ModelUnavailable',
      retryable: false,
      stage: 'Model',
    })
    expect(classifyWorkerError(new ToolExecutionError('tool boom'))).toEqual({
      code: 'ToolFailed',
      retryable: false,
      stage: 'Tool',
    })
    expect(classifyWorkerError(new InvalidRecommendationError('bad schema'))).toEqual({
      code: 'InvalidRecommendation',
      retryable: false,
      stage: 'Recommendation',
    })
  })

  it('classifies ContractValidationError by schema name', () => {
    expect(
      classifyWorkerError(new ContractValidationError('AnalyzeCommission.schema.json', 'missing')),
    ).toEqual({
      code: 'InputUnavailable',
      retryable: false,
      stage: 'Input',
    })
    expect(
      classifyWorkerError(new ContractValidationError('analysis-result.schema.json', 'bad quote')),
    ).toEqual({
      code: 'InvalidRecommendation',
      retryable: false,
      stage: 'Recommendation',
    })
    expect(
      classifyWorkerError(
        new ContractValidationError('CommissionAnalysisCompleted.schema.json', 'bad event'),
      ),
    ).toEqual({
      code: 'InvalidRecommendation',
      retryable: false,
      stage: 'Recommendation',
    })
    expect(
      classifyWorkerError(
        new ContractValidationError('CommissionToolCallRecorded.schema.json', 'bad summary'),
      ),
    ).toEqual({
      code: 'WorkflowFailed',
      retryable: false,
      stage: 'Workflow',
    })
  })

  it('unwraps cause on non-LLM MastraError wrappers', () => {
    const wrapped = new MastraError(
      {
        id: 'AGENT_RUN_FAILED',
        category: ErrorCategory.SYSTEM,
        domain: ErrorDomain.AGENT,
        text: 'Agent execution failed',
      },
      new ModelUnavailableError('transient 503', { retryable: true }),
    )
    expect(classifyWorkerError(wrapped)).toEqual({
      code: 'ModelUnavailable',
      retryable: true,
      stage: 'Model',
    })
  })

  it.each(['08006', '40001', '40P01', '53300', '57P01'])(
    'classifies transient PostgreSQL SQLSTATE %s as retryable DataUnavailable',
    code => {
      const err = Object.assign(new Error('pg transient failure'), { code })
      expect(classifyWorkerError(err)).toEqual({
        code: 'DataUnavailable',
        retryable: true,
        stage: 'ReadData',
      })
    },
  )

  it('classifies transient provider errors as retryable ModelUnavailable', () => {
    const rateLimited = Object.assign(new Error('Too Many Requests'), { statusCode: 429 })
    expect(classifyWorkerError(rateLimited)).toEqual({
      code: 'ModelUnavailable',
      retryable: true,
      stage: 'Model',
    })

    const overloaded = Object.assign(new Error('Service Unavailable'), { statusCode: 503 })
    expect(classifyWorkerError(overloaded)).toEqual({
      code: 'ModelUnavailable',
      retryable: true,
      stage: 'Model',
    })

    const anthropicOverloaded = Object.assign(new Error('Overloaded'), { statusCode: 529 })
    expect(classifyWorkerError(anthropicOverloaded)).toEqual({
      code: 'ModelUnavailable',
      retryable: true,
      stage: 'Model',
    })

    const timedOut = Object.assign(new Error('Request timed out'), { code: 'ETIMEDOUT' })
    expect(classifyWorkerError(timedOut)).toEqual({
      code: 'ModelUnavailable',
      retryable: true,
      stage: 'Model',
    })

    const connReset = Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' })
    expect(classifyWorkerError(connReset)).toEqual({
      code: 'ModelUnavailable',
      retryable: true,
      stage: 'Model',
    })
  })

  it('classifies non-retryable provider errors and MastraNonRetryableError as terminal', () => {
    const unauthorized = Object.assign(new Error('Unauthorized API key'), { statusCode: 401 })
    expect(classifyWorkerError(unauthorized)).toEqual({
      code: 'ModelUnavailable',
      retryable: false,
      stage: 'Model',
    })

    const badRequest = Object.assign(new Error('Invalid request payload'), { statusCode: 400 })
    expect(classifyWorkerError(badRequest)).toEqual({
      code: 'ModelUnavailable',
      retryable: false,
      stage: 'Model',
    })

    const nonRetryable = new MastraNonRetryableError('Do not retry', {
      cause: new ModelUnavailableError('rate limit', { retryable: true }),
    })
    expect(classifyWorkerError(nonRetryable).retryable).toBe(false)

    const mastraAuth = new MastraError({
      id: 'LLM_AUTH_ERROR',
      category: ErrorCategory.THIRD_PARTY,
      details: { statusCode: 401 },
      domain: ErrorDomain.LLM,
      text: 'Invalid API key',
    })
    expect(classifyWorkerError(mastraAuth)).toEqual({
      code: 'ModelUnavailable',
      retryable: false,
      stage: 'Model',
    })
  })

  it('classifies unknown generic errors as non-retryable WorkflowFailed', () => {
    expect(classifyWorkerError(new Error('unexpected failure'))).toEqual({
      code: 'WorkflowFailed',
      retryable: false,
      stage: 'Workflow',
    })
    expect(classifyWorkerError('plain string error')).toEqual({
      code: 'WorkflowFailed',
      retryable: false,
      stage: 'Workflow',
    })
  })
})

describe('computeRetryDelayMs', () => {
  it('computes exponential backoff with cap using defaults', () => {
    expect(computeRetryDelayMs(1)).toBe(2000)
    expect(computeRetryDelayMs(2)).toBe(4000)
    expect(computeRetryDelayMs(3)).toBe(8000)
    expect(computeRetryDelayMs(10)).toBe(60_000)
  })

  it('respects custom baseDelayMs and maxDelayMs', () => {
    expect(computeRetryDelayMs(1, { baseDelayMs: 500, maxDelayMs: 1500 })).toBe(500)
    expect(computeRetryDelayMs(2, { baseDelayMs: 500, maxDelayMs: 1500 })).toBe(1000)
    expect(computeRetryDelayMs(3, { baseDelayMs: 500, maxDelayMs: 1500 })).toBe(1500)
    expect(computeRetryDelayMs(0, { baseDelayMs: 500, maxDelayMs: 1500 })).toBe(500)
  })
})

describe('sanitizeErrorSummary', () => {
  it('strips multiline stack traces and truncates to at most 200 characters', () => {
    const err = new Error(
      'Top line failure\n    at secretFn (/srv/app/secret.ts:42:9)\n    at main',
    )
    expect(sanitizeErrorSummary(err)).toBe('Top line failure')

    const longMessage = 'x'.repeat(260)
    const sanitized = sanitizeErrorSummary(new Error(longMessage))
    expect(sanitized.length).toBeLessThanOrEqual(200)
    expect(sanitized).toBe('x'.repeat(200))

    expect(sanitizeErrorSummary(new Error('   '))).toBe('Unknown worker error')
    expect(sanitizeErrorSummary('string error\nwith newline')).toBe('string error')
  })
})
