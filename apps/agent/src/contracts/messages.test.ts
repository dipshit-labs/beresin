import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { ContractValidationError, validateAnalyzeCommission, validateEvent } from './messages.ts'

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
})
