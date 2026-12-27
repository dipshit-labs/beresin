import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import {
  ContractValidationError,
  validateAnalysisResult,
  validateAnalyzeCommission,
  validateEvent,
  validateResumeCommissionAnalysis,
  validateRetryBudgetLedger,
} from './messages.ts'

const fixturesDir = fileURLToPath(
  new URL('../../../../contracts/messaging/v1/fixtures', import.meta.url),
)

function loadFixture(relativePath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(fixturesDir, relativePath), 'utf8')) as Record<
    string,
    unknown
  >
}

describe('messaging contracts loader and validator', () => {
  it('accepts the canonical AnalyzeCommission fixture', () => {
    const fixture = loadFixture('clear-brief/01-analyze-commission.json')
    const parsed = validateAnalyzeCommission(fixture)

    expect(parsed.type).toBe('AnalyzeCommission')
    expect(parsed.schemaVersion).toBe(1)
    expect(parsed.briefVersion).toBe(1)
    expect(parsed.commandId).toBe('40000000-0000-4000-8000-000000000001')
    expect(parsed.runId).toBe('30000000-0000-4000-8000-000000000001')
    expect(parsed.commissionId).toBe('20000000-0000-4000-8000-000000000001')
    expect(parsed.workspaceId).toBe('10000000-0000-4000-8000-000000000001')
  })

  it('rejects AnalyzeCommission missing briefVersion, malformed UUID, or wrong schemaVersion', () => {
    const fixture = loadFixture('clear-brief/01-analyze-commission.json')
    const { briefVersion: _, ...withoutBriefVersion } = fixture

    expect(() => validateAnalyzeCommission(withoutBriefVersion)).toThrow(ContractValidationError)
    expect(() => validateAnalyzeCommission({ ...fixture, workspaceId: 'not-a-uuid' })).toThrow(
      ContractValidationError,
    )
    expect(() => validateAnalyzeCommission({ ...fixture, schemaVersion: 2 })).toThrow(
      ContractValidationError,
    )
  })

  it('accepts canonical started, completed, and failed events', () => {
    const started = loadFixture('clear-brief/02-analysis-started.json')
    const completed = loadFixture('clear-brief/04-analysis-completed.json')
    const ambiguousCompleted = loadFixture(
      'ambiguous-commercial-overlap/07-analysis-completed.json',
    )
    const failed = loadFixture('terminal-failure/03-analysis-failed.json')

    expect(validateEvent(started).type).toBe('CommissionAnalysisStarted')
    expect(validateEvent(completed).type).toBe('CommissionAnalysisCompleted')
    expect(validateEvent(ambiguousCompleted).type).toBe('CommissionAnalysisCompleted')
    expect(validateEvent(failed).type).toBe('CommissionAnalysisFailed')
  })

  it('rejects CommissionAnalysisCompleted when usageRightsAmount is null and totalAmount is non-null', () => {
    const completed = loadFixture('clear-brief/04-analysis-completed.json')
    const quote = completed.quote as Record<string, unknown>

    expect(() =>
      validateEvent({
        ...completed,
        quote: {
          ...quote,
          totalAmount: 350000,
          usageRightsAmount: null,
        },
        recommendation: {
          ...(completed.recommendation as Record<string, unknown>),
          usageRights: { kind: 'Unknown' },
        },
      }),
    ).toThrow(ContractValidationError)
  })

  it('rejects events with an unknown type', () => {
    expect(() => validateEvent({ type: 'NotARealEvent' })).toThrow(ContractValidationError)
  })

  it('accepts canonical CommissionToolCallRecorded fixtures and rejects extra summary fields', () => {
    const clearToolCall = loadFixture('clear-brief/03-tool-call-recorded.json')
    const ambiguousToolCall = loadFixture('ambiguous-commercial-overlap/06-tool-call-recorded.json')

    expect(validateEvent(clearToolCall).type).toBe('CommissionToolCallRecorded')
    expect(validateEvent(ambiguousToolCall).type).toBe('CommissionToolCallRecorded')

    expect(() =>
      validateEvent({
        ...clearToolCall,
        inputSummary: {
          ...(clearToolCall.inputSummary as Record<string, unknown>),
          rawInput: 'Private Brief text',
        },
      }),
    ).toThrow(ContractValidationError)

    expect(() =>
      validateEvent({
        ...clearToolCall,
        outputSummary: {
          ...(clearToolCall.outputSummary as Record<string, unknown>),
          reasoning: 'Hidden chain of thought',
        },
      }),
    ).toThrow(ContractValidationError)
  })

  it('accepts valid AnalysisResult payloads extracted from completed fixtures', () => {
    for (const fixturePath of [
      'clear-brief/04-analysis-completed.json',
      'ambiguous-commercial-overlap/07-analysis-completed.json',
    ]) {
      const completed = loadFixture(fixturePath)
      const result = {
        quote: completed.quote,
        recommendation: completed.recommendation,
        schedule: completed.schedule,
        unknowns: completed.unknowns,
        warnings: completed.warnings,
      }
      expect(validateAnalysisResult(result)).toEqual(result)
    }
  })

  it('rejects invalid AnalysisResult payloads with ContractValidationError for analysis-result.schema.json', () => {
    const completed = loadFixture('clear-brief/04-analysis-completed.json')
    const baseResult = {
      quote: completed.quote as Record<string, unknown>,
      recommendation: completed.recommendation as Record<string, unknown>,
      schedule: completed.schedule as Record<string, unknown>,
      unknowns: completed.unknowns,
      warnings: completed.warnings,
    }

    const assertInvalid = (candidate: unknown) => {
      let caught: unknown
      try {
        validateAnalysisResult(candidate)
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(ContractValidationError)
      expect((caught as ContractValidationError).schemaName).toBe('analysis-result.schema.json')
    }

    // Personal usage rights must have usageRightsAmount === 0
    assertInvalid({
      ...baseResult,
      quote: { ...baseResult.quote, totalAmount: 550000, usageRightsAmount: 200000 },
    })

    // Unknown usage rights with null usageRightsAmount requires null totalAmount
    assertInvalid({
      ...baseResult,
      quote: { ...baseResult.quote, totalAmount: 350000, usageRightsAmount: null },
      recommendation: { ...baseResult.recommendation, usageRights: { kind: 'Unknown' } },
    })

    // Missing required field
    const { schedule: _, ...withoutSchedule } = baseResult
    assertInvalid(withoutSchedule)

    // Invalid date and enum
    assertInvalid({
      ...baseResult,
      schedule: { ...baseResult.schedule, referenceDate: '04-01-2027' },
    })
    assertInvalid({
      ...baseResult,
      warnings: [{ code: 'UnknownWarning', message: 'Invalid code' }],
    })
  })

  it('accepts canonical ResumeCommissionAnalysis and rejects briefVersion or incomplete reply fields', () => {
    const fixture = loadFixture('ambiguous-commercial-overlap/04-resume-commission-analysis.json')
    const parsed = validateResumeCommissionAnalysis(fixture)

    expect(parsed.type).toBe('ResumeCommissionAnalysis')
    expect(parsed.clarificationId).toBe('60000000-0000-4000-8000-000000000001')
    expect(parsed.replyRevision).toBe(1)

    expect(() => validateResumeCommissionAnalysis({ ...fixture, briefVersion: 1 })).toThrow(
      ContractValidationError,
    )
    const { replyRevision: _, ...withoutReplyRevision } = fixture
    expect(() => validateResumeCommissionAnalysis(withoutReplyRevision)).toThrow(
      ContractValidationError,
    )
  })

  it('accepts canonical CommissionClarificationNeeded and rejects empty questions or Resume commandType', () => {
    const fixture = loadFixture('ambiguous-commercial-overlap/03-clarification-needed.json')
    expect(validateEvent(fixture).type).toBe('CommissionClarificationNeeded')

    expect(() => validateEvent({ ...fixture, questions: [] })).toThrow(ContractValidationError)
    expect(() => validateEvent({ ...fixture, commandType: 'ResumeCommissionAnalysis' })).toThrow(
      ContractValidationError,
    )
  })

  it('validates canonical v2 retry-budget ledgers and enforces the 2-extra-attempt cap', () => {
    const commandId = '10000000-0000-4000-8000-000000000001'
    const runId = '20000000-0000-4000-8000-000000000001'
    const operationId = '40000000-0000-4000-8000-000000000001'
    const valid = validateRetryBudgetLedger({
      commandId,
      runId,
      schemaVersion: 2,
      extraAttempts: [
        {
          attemptId: '30000000-0000-4000-8000-000000000001',
          operationId,
          origin: 'Provider',
          reason: 'Timeout',
        },
        {
          attemptId: '30000000-0000-4000-8000-000000000002',
          operationId,
          origin: 'Mastra',
          reason: 'InvalidStructuredOutput',
        },
      ],
    })
    expect(valid.extraAttempts).toHaveLength(2)

    expect(() =>
      validateRetryBudgetLedger({
        commandId,
        runId,
        schemaVersion: 2,
        extraAttempts: [
          ...valid.extraAttempts,
          {
            attemptId: '30000000-0000-4000-8000-000000000003',
            operationId,
            origin: 'QueueRedelivery',
            reason: 'Timeout',
          },
        ],
      }),
    ).toThrow(ContractValidationError)

    expect(() =>
      validateRetryBudgetLedger({
        commandId,
        extraAttempts: [],
        runId,
        schemaVersion: 1,
      }),
    ).toThrow(ContractValidationError)

    expect(() =>
      validateRetryBudgetLedger({
        commandId,
        runId,
        schemaVersion: 2,
        extraAttempts: [
          {
            attemptId: '30000000-0000-4000-8000-000000000001',
            operationId,
            origin: 'Provider',
            rawError: 'PRIVATE_SECRET',
            reason: 'Timeout',
          },
        ],
      }),
    ).toThrow(ContractValidationError)
  })
})
