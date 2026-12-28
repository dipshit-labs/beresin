import type { ClaimedV2CommandRow } from '../queue/v2-command-queue.ts'
import type { V2AnalysisResult, V2CommissionAnalysisFailedEvent } from './events.ts'
import type { AnalyzeCommissionV2Command, RunInput } from './types.ts'

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { ContractValidationError } from '../contracts/messages.ts'
import { admitV2Command } from '../worker/v2-commission-worker.ts'
import {
  areV2RunInputsEqual,
  hasPrivateQueueMetadata,
  parseExactPositiveSafeBigInt,
  V2_RETRYABLE_SAFE_MESSAGES,
  validateV2AnalysisResult,
  validateV2Event,
} from './events.ts'
import { V2_NON_RETRYABLE_SAFE_MESSAGES } from './types.ts'

interface ExampleHandoffFixture {
  activeEnvironment: {
    deployment: string
    fixtureGeneration: number
  }
  command: AnalyzeCommissionV2Command
  events: Array<Record<string, unknown>>
  queueMetadata: {
    commandRow: {
      id: string
      commandType: string
      commissionId: string
      deployment: string
      fixtureGeneration: number
      persistedMode: string
      runId: string
      schemaVersion: number
      workspaceId: string
    }
  }
}

const HANDOFF = JSON.parse(
  readFileSync(
    new URL('../../../../contracts/handoff/v2/example-handoff.json', import.meta.url),
    'utf8',
  ),
) as ExampleHandoffFixture

const PRIVATE_METADATA_KEYS = [
  'deployment',
  'fixtureGeneration',
  'fixture_generation',
  'mode',
  'persistedMode',
  'persisted_mode',
] as const

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function makeClaimedRow(overrides: Partial<ClaimedV2CommandRow> = {}): ClaimedV2CommandRow {
  const row = HANDOFF.queueMetadata.commandRow
  const dbNow = new Date('2026-12-28T10:00:00.000Z')
  return {
    id: row.id,
    attempts: 1,
    claimed_by: 'v2-worker-unit',
    command_type: row.commandType,
    commission_id: row.commissionId,
    db_now: dbNow,
    deployment: row.deployment,
    fixture_generation: String(row.fixtureGeneration),
    lease_expires_at: new Date(dbNow.getTime() + 60_000),
    max_attempts: 3,
    payload: cloneJson(HANDOFF.command),
    persisted_mode: row.persistedMode,
    run_id: row.runId,
    schema_version: row.schemaVersion,
    workspace_id: row.workspaceId,
    ...overrides,
  }
}

function makeRichRunInput(): RunInput {
  return {
    autonomousRoundAvailable: false,
    briefVersion: 2,
    commissionId: HANDOFF.command.input.commissionId,
    draftRevision: 1,
    runId: HANDOFF.command.input.runId,
    serviceId: HANDOFF.command.input.serviceId,
    serviceRevision: 2,
    workspaceId: HANDOFF.command.input.workspaceId,
    instructionRefs: [
      {
        id: '20000000-0000-4000-8000-000000000206',
        kind: 'DesignerInstruction',
        revision: 3,
      },
      {
        id: '20000000-0000-4000-8000-000000000205',
        kind: 'DesignerInstruction',
        revision: 1,
      },
    ],
    replies: [
      {
        clarificationId: '80000000-0000-4000-8000-000000000002',
        replyRevision: 2,
      },
      {
        clarificationId: '80000000-0000-4000-8000-000000000001',
        replyRevision: 1,
      },
    ],
    selectedSources: [
      {
        id: '20000000-0000-4000-8000-000000000204',
        kind: 'Brief',
        revision: 2,
      },
      {
        id: '20000000-0000-4000-8000-000000000203',
        kind: 'ServicePolicy',
        revision: 2,
      },
      {
        id: '20000000-0000-4000-8000-000000000207',
        kind: 'RequestFormField',
        revision: 1,
      },
    ],
  }
}

describe('parseExactPositiveSafeBigInt', () => {
  it.each([
    [1, 1],
    [3, 3],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    [1n, 1],
    [42n, 42],
    [BigInt(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER],
    ['1', 1],
    ['3', 3],
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
  ])('parses valid positive safe integer %s -> %s', (raw, expected) => {
    expect(parseExactPositiveSafeBigInt(raw)).toBe(expected)
  })

  it.each([
    ['zero number', 0],
    ['negative number', -1],
    ['non-integer float', 3.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['MAX_SAFE_INTEGER + 1 number', Number.MAX_SAFE_INTEGER + 1],
    ['zero bigint', 0n],
    ['negative bigint', -1n],
    ['MAX_SAFE_INTEGER + 1 bigint', 9007199254740992n],
    ['PG BIGINT max bigint', 9223372036854775807n],
    ['zero string', '0'],
    ['negative string', '-1'],
    ['plus-prefixed string', '+3'],
    ['leading zero string', '03'],
    ['leading space string', ' 3'],
    ['trailing space string', '3 '],
    ['decimal string', '3.0'],
    ['scientific notation string', '1e3'],
    ['empty string', ''],
    ['MAX_SAFE_INTEGER + 1 string', '9007199254740992'],
    ['PG BIGINT max string', '9223372036854775807'],
    ['null', null],
    ['undefined', undefined],
    ['boolean', true],
    ['object', { value: 1 }],
  ])('rejects %s with null', (_label, raw) => {
    expect(parseExactPositiveSafeBigInt(raw)).toBeNull()
  })
})

describe('validateV2Event and validateV2AnalysisResult', () => {
  const completedFixture = HANDOFF.events.find(
    event => event.type === 'CommissionAnalysisCompleted',
  )!
  const analysisResultFixture = completedFixture.payload as V2AnalysisResult

  it('accepts all canonical v2 handoff events plus ClarificationNeeded and Failed variants', () => {
    for (const event of HANDOFF.events) {
      expect(validateV2Event(cloneJson(event))).toEqual(event)
    }

    const clarificationEvent = {
      type: 'CommissionClarificationNeeded',
      commandId: HANDOFF.command.commandId,
      eventId: '40000000-0000-4000-8000-000000000210',
      input: cloneJson(HANDOFF.command.input),
      occurredAt: '2026-12-28T10:00:04+07:00',
      schemaVersion: 2,
      payload: {
        questions: [
          {
            questionId: '50000000-0000-4000-8000-000000000210',
            text: 'Apakah desain kemasan mencakup sisi belakang kotak?',
          },
        ],
      },
    }
    expect(validateV2Event(clarificationEvent)).toEqual(clarificationEvent)

    const retryableFailed: V2CommissionAnalysisFailedEvent = {
      type: 'CommissionAnalysisFailed',
      commandId: HANDOFF.command.commandId,
      eventId: '40000000-0000-4000-8000-000000000211',
      input: cloneJson(HANDOFF.command.input),
      occurredAt: '2026-12-28T10:00:05+07:00',
      schemaVersion: 2,
      payload: {
        code: 'Timeout',
        retryable: true,
        safeMessage: V2_RETRYABLE_SAFE_MESSAGES.Timeout,
      },
    }
    expect(validateV2Event(retryableFailed)).toEqual(retryableFailed)

    const nonRetryableFailed: V2CommissionAnalysisFailedEvent = {
      type: 'CommissionAnalysisFailed',
      commandId: HANDOFF.command.commandId,
      eventId: '40000000-0000-4000-8000-000000000212',
      input: cloneJson(HANDOFF.command.input),
      occurredAt: '2026-12-28T10:00:06+07:00',
      schemaVersion: 2,
      payload: {
        code: 'RetryExhausted',
        retryable: false,
        safeMessage: V2_NON_RETRYABLE_SAFE_MESSAGES.RetryExhausted,
      },
    }
    expect(validateV2Event(nonRetryableFailed)).toEqual(nonRetryableFailed)

    expect(validateV2AnalysisResult(cloneJson(analysisResultFixture))).toEqual(
      analysisResultFixture,
    )
  })

  it('rejects unknown event types, extra properties, and mismatched failure retryable flags', () => {
    expect(() => validateV2Event(null)).toThrow(ContractValidationError)
    expect(() => validateV2Event({ type: 'UnknownEvent' })).toThrow(ContractValidationError)

    const extraTopLevel = { ...cloneJson(completedFixture), extraField: true }
    expect(() => validateV2Event(extraTopLevel)).toThrow(ContractValidationError)

    const badRetryableCombo = {
      type: 'CommissionAnalysisFailed',
      commandId: HANDOFF.command.commandId,
      eventId: '40000000-0000-4000-8000-000000000213',
      input: cloneJson(HANDOFF.command.input),
      occurredAt: '2026-12-28T10:00:06+07:00',
      schemaVersion: 2,
      payload: {
        code: 'RetryExhausted',
        retryable: true,
        safeMessage: V2_NON_RETRYABLE_SAFE_MESSAGES.RetryExhausted,
      },
    }
    expect(() => validateV2Event(badRetryableCombo)).toThrow(ContractValidationError)
  })

  it.each(PRIVATE_METADATA_KEYS)(
    'rejects private metadata key %s at top-level and nested depths in events and analysis results',
    privateKey => {
      const topLevel = { ...cloneJson(completedFixture), [privateKey]: 'leaked' }
      expect(hasPrivateQueueMetadata(topLevel)).toBe(true)
      expect(() => validateV2Event(topLevel)).toThrow(ContractValidationError)

      const nestedInInput = cloneJson(completedFixture)
      ;(nestedInInput.input as Record<string, unknown>)[privateKey] = 'leaked'
      expect(() => validateV2Event(nestedInInput)).toThrow(ContractValidationError)

      const nestedInResult = cloneJson(analysisResultFixture) as unknown as Record<string, unknown>
      const findings = nestedInResult.findings as Array<Record<string, unknown>>
      const citations = findings[0]!.citations as Array<Record<string, unknown>>
      ;(citations[0]!.locator as Record<string, unknown>)[privateKey] = 'leaked'
      expect(hasPrivateQueueMetadata(nestedInResult)).toBe(true)
      expect(() => validateV2AnalysisResult(nestedInResult)).toThrow(ContractValidationError)

      const nestedInEventPayload = cloneJson(completedFixture)
      nestedInEventPayload.payload = nestedInResult
      expect(() => validateV2Event(nestedInEventPayload)).toThrow(ContractValidationError)
    },
  )
})

describe('areV2RunInputsEqual', () => {
  it('returns true for identical valid RunInputs regardless of object key insertion order', () => {
    const a = makeRichRunInput()
    const b = Object.fromEntries(Object.entries(cloneJson(a)).reverse()) as unknown as RunInput
    expect(areV2RunInputsEqual(a, b)).toBe(true)
  })

  it('is sensitive to array order across replies, instructionRefs, and selectedSources', () => {
    const base = makeRichRunInput()

    expect(
      areV2RunInputsEqual(base, {
        ...base,
        replies: [...base.replies].reverse(),
      }),
    ).toBe(false)

    expect(
      areV2RunInputsEqual(base, {
        ...base,
        instructionRefs: [...base.instructionRefs].reverse(),
      }),
    ).toBe(false)

    expect(
      areV2RunInputsEqual(base, {
        ...base,
        selectedSources: [...base.selectedSources].reverse(),
      }),
    ).toBe(false)
  })

  it('is sensitive to optional draftRevision presence and value, and rejects invalid inputs', () => {
    const withDraft = makeRichRunInput()
    const { draftRevision: _omitted, ...withoutDraft } = withDraft

    expect(areV2RunInputsEqual(withDraft, withoutDraft)).toBe(false)
    expect(areV2RunInputsEqual(withDraft, { ...withDraft, draftRevision: 2 })).toBe(false)

    const invalid = { ...withDraft, briefVersion: 0 }
    expect(areV2RunInputsEqual(invalid, cloneJson(invalid))).toBe(false)
  })
})

describe('admitV2Command', () => {
  const activeEnv = {
    deployment: HANDOFF.activeEnvironment.deployment,
    fixtureGeneration: HANDOFF.activeEnvironment.fixtureGeneration,
  }

  it('admits a valid claimed v2 row and uses row.db_now instead of wall clock', () => {
    // Lease timestamps in 2020 would be expired under Date.now(), but live under row.db_now.
    const historicalDbNow = new Date('2020-01-01T00:00:00.000Z')
    const row = makeClaimedRow({
      db_now: historicalDbNow,
      lease_expires_at: new Date('2020-01-01T00:01:00.000Z'),
    })

    const admitted = admitV2Command(row, activeEnv, 'v2-worker-unit')
    expect(admitted).toMatchObject({
      ok: true,
      retryDelta: 0,
      invocation: {
        commandId: row.id,
        boundBrief: {
          id: '20000000-0000-4000-8000-000000000204',
          kind: 'Brief',
          revision: 1,
        },
        queueMetadata: {
          deployment: activeEnv.deployment,
          fixtureGeneration: activeEnv.fixtureGeneration,
        },
      },
    })

    // Conversely, a future wall-clock lease already at or behind row.db_now must be blocked.
    const farFuture = new Date('2099-01-01T00:00:00.000Z')
    const expiredByDbClock = admitV2Command(
      makeClaimedRow({ db_now: farFuture, lease_expires_at: farFuture }),
      activeEnv,
      'v2-worker-unit',
    )
    expect(expiredByDbClock).toMatchObject({
      failure: { code: 'StaleInput', retryable: false, retryDelta: 0 },
      ok: false,
      reason: 'BlockedExpiredLease',
      retryDelta: 0,
    })
  })

  it.each([
    {
      name: 'legacy schema_version = 1',
      code: 'InputUnavailable',
      reason: 'RejectedLegacyOrUnsupportedCommand',
      row: () => makeClaimedRow({ schema_version: 1 }),
    },
    {
      name: 'unsupported command_type ResumeCommissionAnalysis',
      code: 'InputUnavailable',
      reason: 'RejectedLegacyOrUnsupportedCommand',
      row: () => makeClaimedRow({ command_type: 'ResumeCommissionAnalysis' }),
    },
    {
      name: 'null deployment',
      code: 'InputUnavailable',
      reason: 'RejectedMissingQueueMetadata',
      row: () => makeClaimedRow({ deployment: null }),
    },
    {
      name: 'unsafe BIGINT fixture_generation (MAX_SAFE_INTEGER + 1)',
      code: 'InputUnavailable',
      reason: 'RejectedMissingQueueMetadata',
      row: () => makeClaimedRow({ fixture_generation: '9007199254740992' }),
    },
    {
      name: 'unsafe BIGINT fixture_generation (PG BIGINT max)',
      code: 'InputUnavailable',
      reason: 'RejectedMissingQueueMetadata',
      row: () => makeClaimedRow({ fixture_generation: '9223372036854775807' }),
    },
    {
      name: 'wrong persisted_mode',
      code: 'AuthorizationDenied',
      reason: 'RejectedUnsupportedMode',
      row: () => makeClaimedRow({ persisted_mode: 'LegacyWorker' }),
    },
    {
      name: 'null persisted_mode',
      code: 'AuthorizationDenied',
      reason: 'RejectedUnsupportedMode',
      row: () => makeClaimedRow({ persisted_mode: null }),
    },
    {
      name: 'invalid RunInput with extra key',
      code: 'InputUnavailable',
      reason: 'RejectedInvalidV2Payload',
      row: () => {
        const payload = cloneJson(HANDOFF.command) as unknown as Record<string, unknown>
        ;(payload.input as Record<string, unknown>).unexpected = true
        return makeClaimedRow({ payload })
      },
    },
    {
      name: 'row id != payload.commandId',
      code: 'AuthorizationDenied',
      reason: 'RejectedRowPayloadMismatch',
      row: () => makeClaimedRow({ id: '99999999-0000-4000-8000-000000000001' }),
    },
    {
      name: 'row run_id != payload.input.runId',
      code: 'AuthorizationDenied',
      reason: 'RejectedRowPayloadMismatch',
      row: () => makeClaimedRow({ run_id: '99999999-0000-4000-8000-000000000002' }),
    },
    {
      name: 'row commission_id != payload.input.commissionId',
      code: 'AuthorizationDenied',
      reason: 'RejectedRowPayloadMismatch',
      row: () => makeClaimedRow({ commission_id: '99999999-0000-4000-8000-000000000003' }),
    },
    {
      name: 'row workspace_id != payload.input.workspaceId',
      code: 'AuthorizationDenied',
      reason: 'RejectedRowPayloadMismatch',
      row: () => makeClaimedRow({ workspace_id: '99999999-0000-4000-8000-000000000004' }),
    },
    {
      name: 'missing Brief in selectedSources',
      code: 'InputUnavailable',
      reason: 'RejectedInvalidBriefBinding',
      row: () => {
        const payload = cloneJson(HANDOFF.command)
        return makeClaimedRow({
          payload: {
            ...payload,
            input: {
              ...payload.input,
              selectedSources: payload.input.selectedSources.filter(s => s.kind !== 'Brief'),
            },
          },
        })
      },
    },
    {
      name: 'duplicate Brief in selectedSources',
      code: 'InputUnavailable',
      reason: 'RejectedInvalidBriefBinding',
      row: () => {
        const payload = cloneJson(HANDOFF.command)
        const brief = payload.input.selectedSources.find(s => s.kind === 'Brief')!
        return makeClaimedRow({
          payload: {
            ...payload,
            input: {
              ...payload.input,
              selectedSources: [
                ...payload.input.selectedSources,
                { ...cloneJson(brief), id: '20000000-0000-4000-8000-000000000299' },
              ],
            },
          },
        })
      },
    },
    {
      name: 'Brief source revision != input.briefVersion',
      code: 'InputUnavailable',
      reason: 'RejectedInvalidBriefBinding',
      row: () => {
        const payload = cloneJson(HANDOFF.command)
        return makeClaimedRow({
          payload: {
            ...payload,
            input: {
              ...payload.input,
              briefVersion: 5,
            },
          },
        })
      },
    },
    {
      name: 'wrong deployment',
      code: 'StaleInput',
      reason: 'BlockedDeploymentMismatch',
      row: () => makeClaimedRow({ deployment: 'other-deployment' }),
    },
    {
      name: 'retired generation relative to activeEnvironment',
      code: 'StaleInput',
      reason: 'BlockedRetiredGeneration',
      row: () => makeClaimedRow({ fixture_generation: '2' }),
    },
    {
      name: 'absent active generation (fixtureGeneration: 0)',
      code: 'StaleInput',
      env: { deployment: HANDOFF.activeEnvironment.deployment, fixtureGeneration: 0 },
      reason: 'BlockedRetiredGeneration',
      row: () => makeClaimedRow(),
    },
    {
      name: 'expired lease (lease_expires_at < db_now)',
      code: 'StaleInput',
      reason: 'BlockedExpiredLease',
      row: () =>
        makeClaimedRow({
          db_now: new Date('2026-12-28T10:02:00.000Z'),
          lease_expires_at: new Date('2026-12-28T10:01:00.000Z'),
        }),
    },
  ])('rejects $name as $reason with retryDelta 0', ({ code, env, reason, row }) => {
    const result = admitV2Command(row(), env ?? activeEnv, 'v2-worker-unit')
    expect(result).toMatchObject({
      failure: { code, retryable: false, retryDelta: 0 },
      ok: false,
      reason,
      retryDelta: 0,
    })
  })
})
