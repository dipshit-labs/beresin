import type { ActiveV2Environment, LeasedV2CommandRow, TrustedV2Invocation } from './types.ts'

import { RequestContext } from '@mastra/core/request-context'
import { createTool } from '@mastra/core/tools'
import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { classifyInferenceFailure, classifyWorkerError } from '../errors/classification.ts'
import { assertValidV2Invocation, validateV2Invocation } from './invocation.ts'
import {
  createV2CommissionRequestContext,
  getBoundBriefSourceRef,
  readV2CommissionRequestContext,
  V2_TRUSTED_CONTEXT_KEYS,
  v2CommissionRequestContextSchema,
  validateV2CommissionRequestContextValues,
} from './request-context.ts'
import {
  isV2InvocationRejectedError,
  isV2NonRetryableError,
  toV2FailureOutcome,
  V2_NON_RETRYABLE_SAFE_MESSAGES,
  V2AuthorizationDeniedError,
  V2InputUnavailableError,
  V2StaleInputError,
  V2ToolFailedError,
} from './types.ts'

const handoffDir = fileURLToPath(new URL('../../../../contracts/handoff/v2/', import.meta.url))
const v2SchemasDir = fileURLToPath(
  new URL('../../../../contracts/messaging/v2/schemas/', import.meta.url),
)

function loadJson<T>(absolutePath: string): T {
  return JSON.parse(readFileSync(absolutePath, 'utf8')) as T
}

interface HandoffExample {
  activeEnvironment: {
    deployment: string
    fixtureGeneration: number
  }
  queueMetadata: {
    commandRow: Omit<LeasedV2CommandRow, 'lease'>
  }
  command: Record<string, unknown>
  trustedRequestContext: Record<string, unknown>
}

interface ConformanceMatrix {
  activeEnvironment: {
    deployment: string
    fixtureGeneration: number
  }
  invocations: Record<
    string,
    {
      command: Record<string, unknown>
      queueMetadata: Omit<LeasedV2CommandRow, 'lease'>
    }
  >
  schemaBoundaryRejections: Array<{
    id: string
    baseKind: string
    description: string
    inputPatch?: Record<string, unknown>
    invocationRef: string
    patch?: Record<string, unknown>
    schemaName: string
    schemaNamespace: string
  }>
  workerAdmissionRejections: Array<{
    id: string
    description: string
    expectedReason: string
    expectedRetryDelta: number
    invocationRef: string
    queueMetadataOverride?: Partial<Omit<LeasedV2CommandRow, 'lease'>>
    selectedSourcesWithoutBrief?: boolean
  }>
  retiredGenerationAndStaleCases: Array<{
    id: string
    description: string
    expectedFailureCode: string
    expectedRetryDelta: number
    expectedWorkerAdmitted: boolean
    expectedWorkerReason: string
    invocationRef: string
    queueMetadataOverride: Partial<Omit<LeasedV2CommandRow, 'lease'>>
    reusedFixtureIds: boolean
    runActive: boolean
    activeEnvironment: {
      deployment: string
      fixtureGeneration: number
    }
  }>
  v1ReinterpretationRejections: Array<{
    id: string
    description: string
    expectedReason: string
    expectedRetryDelta: number
    invocationRef?: string
    payload?: Record<string, unknown>
    queueRow?: Omit<LeasedV2CommandRow, 'lease'>
    queueRowOverride?: Partial<Omit<LeasedV2CommandRow, 'lease'>>
    v1Schema: string | null
  }>
}

const FIXED_NOW = new Date('2026-12-28T10:00:00.000Z')
const LIVE_LEASE_EXPIRES_AT = new Date('2026-12-28T10:05:00.000Z')

function withLiveLease(row: Omit<LeasedV2CommandRow, 'lease'>): LeasedV2CommandRow {
  return {
    ...row,
    lease: {
      attempt: 1,
      claimedBy: 'worker-v2-test',
      isLive: true,
      leaseExpiresAt: LIVE_LEASE_EXPIRES_AT,
    },
  }
}

function makeActiveEnv(env: {
  deployment: string
  fixtureGeneration: number
}): ActiveV2Environment {
  return {
    deployment: env.deployment,
    fixtureGeneration: env.fixtureGeneration,
    now: FIXED_NOW,
  }
}

function createFailedEventValidator() {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  for (const file of [
    'common.schema.json',
    'analysis-result.schema.json',
    'CommissionAnalysisFailed.schema.json',
  ]) {
    ajv.addSchema(loadJson<Record<string, unknown>>(`${v2SchemasDir}${file}`), file)
  }
  const validate = ajv.getSchema('CommissionAnalysisFailed.schema.json')
  if (!validate) {
    throw new Error('Missing CommissionAnalysisFailed.schema.json')
  }
  return validate
}

describe('v2 invocation validation', () => {
  const example = loadJson<HandoffExample>(`${handoffDir}example-handoff.json`)
  const conformance = loadJson<ConformanceMatrix>(`${handoffDir}conformance-cases.json`)
  const validateFailedEvent = createFailedEventValidator()

  it('validates the canonical initial handoff example and preserves exact RunInput order and immutability', () => {
    const commandCopy = structuredClone(example.command)
    const row = withLiveLease(example.queueMetadata.commandRow)

    const result = validateV2Invocation(row, commandCopy, makeActiveEnv(example.activeEnvironment))

    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.retryDelta).toBe(0)
    expect(result.invocation.schemaVersion).toBe(2)
    expect(result.invocation.commandId).toBe(example.trustedRequestContext.commandId)
    expect(result.invocation.mode).toBe('CommissionAgent')
    expect(result.invocation.boundBriefId).toBe(example.trustedRequestContext.boundBriefId)
    expect(result.invocation.boundBrief).toEqual({
      id: example.trustedRequestContext.boundBriefId,
      kind: 'Brief',
      revision: 1,
    })
    expect(result.invocation.input).toEqual(example.trustedRequestContext.input)

    // Mutating the original caller payload must not alter the validated invocation.
    const originalInput = commandCopy.input as {
      instructionRefs: unknown[]
      selectedSources: unknown[]
    }
    originalInput.instructionRefs.reverse()
    originalInput.selectedSources.reverse()

    expect(result.invocation.input).toEqual(example.trustedRequestContext.input)
    expect(Object.isFrozen(result.invocation)).toBe(true)
    expect(Object.isFrozen(result.invocation.input)).toBe(true)
    expect(Object.isFrozen(result.invocation.input.instructionRefs)).toBe(true)
    expect(Object.isFrozen(result.invocation.input.selectedSources)).toBe(true)
  })

  it('validates the reply-linked conformance invocation and preserves exact ordered replies', () => {
    const replyLinked = conformance.invocations.replyLinked!
    const invocation = assertValidV2Invocation(
      withLiveLease(replyLinked.queueMetadata),
      structuredClone(replyLinked.command),
      makeActiveEnv(conformance.activeEnvironment),
    )

    expect(invocation.input.autonomousRoundAvailable).toBe(false)
    expect(invocation.input.draftRevision).toBe(1)
    expect(invocation.input.replies).toEqual([
      {
        clarificationId: '20000000-0000-4000-8000-000000000208',
        replyRevision: 1,
      },
      {
        clarificationId: '20000000-0000-4000-8000-000000000209',
        replyRevision: 1,
      },
    ])
  })

  it('rejects every v1 reinterpretation and missing-metadata case from conformance-cases.json with zero retries', () => {
    const activeEnv = makeActiveEnv(conformance.activeEnvironment)

    for (const item of conformance.v1ReinterpretationRejections) {
      let row: LeasedV2CommandRow
      let payload: unknown

      if (item.invocationRef) {
        const base = conformance.invocations[item.invocationRef]!
        row = withLiveLease({
          ...base.queueMetadata,
          ...(item.queueRowOverride ?? {}),
        })
        payload = structuredClone(base.command)
      } else {
        row = withLiveLease(item.queueRow!)
        payload = structuredClone(item.payload!)
      }

      const result = validateV2Invocation(row, payload, activeEnv)
      expect({ id: item.id, ok: result.ok }).toEqual({ id: item.id, ok: false })
      if (result.ok) continue

      expect({
        id: item.id,
        reason: result.reason,
        retryable: result.failure.retryable,
        retryDelta: result.retryDelta,
        safeMessage: result.failure.safeMessage,
      }).toEqual({
        id: item.id,
        reason: item.expectedReason,
        retryable: false,
        retryDelta: item.expectedRetryDelta,
        safeMessage: V2_NON_RETRYABLE_SAFE_MESSAGES[result.failure.code],
      })
    }
  })

  it('rejects every workerAdmissionRejections case from conformance-cases.json with zero retries', () => {
    const activeEnv = makeActiveEnv(conformance.activeEnvironment)

    for (const item of conformance.workerAdmissionRejections) {
      const base = conformance.invocations[item.invocationRef]!
      const row = withLiveLease({
        ...base.queueMetadata,
        ...(item.queueMetadataOverride ?? {}),
      })
      const payload = structuredClone(base.command) as {
        input: { selectedSources: Array<{ kind: string }> }
      }
      if (item.selectedSourcesWithoutBrief) {
        payload.input.selectedSources = payload.input.selectedSources.filter(
          source => source.kind !== 'Brief',
        )
      }

      const result = validateV2Invocation(row, payload, activeEnv)
      expect({ id: item.id, ok: result.ok }).toEqual({ id: item.id, ok: false })
      if (result.ok) continue

      expect({
        id: item.id,
        reason: result.reason,
        retryable: result.failure.retryable,
        retryDelta: result.retryDelta,
      }).toEqual({
        id: item.id,
        reason: item.expectedReason,
        retryable: false,
        retryDelta: item.expectedRetryDelta,
      })
    }
  })

  it('rejects every AnalyzeCommission schemaBoundaryRejections case from conformance-cases.json', () => {
    const activeEnv = makeActiveEnv(conformance.activeEnvironment)
    const commandCases = conformance.schemaBoundaryRejections.filter(
      item => item.schemaNamespace === 'messaging' && item.schemaName === 'AnalyzeCommission',
    )
    expect(commandCases.length).toBeGreaterThan(0)

    for (const item of commandCases) {
      const base = conformance.invocations[item.invocationRef]!
      const payload = structuredClone(base.command) as Record<string, unknown> & {
        input: Record<string, unknown>
      }
      if (item.inputPatch) {
        Object.assign(payload.input, item.inputPatch)
      }
      if (item.patch) {
        Object.assign(payload, item.patch)
      }

      const result = validateV2Invocation(withLiveLease(base.queueMetadata), payload, activeEnv)
      expect({ id: item.id, ok: result.ok }).toEqual({ id: item.id, ok: false })
      if (result.ok) continue

      expect({
        id: item.id,
        reason: result.reason,
        retryable: result.failure.retryable,
        retryDelta: result.retryDelta,
      }).toEqual({
        id: item.id,
        reason: 'RejectedInvalidV2Payload',
        retryable: false,
        retryDelta: 0,
      })
    }
  })

  it('enforces every retiredGenerationAndStaleCases admission rule from conformance-cases.json', () => {
    for (const item of conformance.retiredGenerationAndStaleCases) {
      const base = conformance.invocations[item.invocationRef]!
      const row = withLiveLease({
        ...base.queueMetadata,
        ...item.queueMetadataOverride,
      })
      const result = validateV2Invocation(
        row,
        structuredClone(base.command),
        makeActiveEnv(item.activeEnvironment),
      )

      expect({
        id: item.id,
        ok: result.ok,
        retryDelta: result.retryDelta,
        ...(result.ok
          ? {}
          : {
              code: result.failure.code,
              reason: result.reason,
              retryable: result.failure.retryable,
            }),
      }).toEqual({
        id: item.id,
        ok: item.expectedWorkerAdmitted,
        retryDelta: item.expectedRetryDelta,
        ...(item.expectedWorkerAdmitted
          ? {}
          : {
              code: item.expectedFailureCode,
              reason: item.expectedWorkerReason,
              retryable: false,
            }),
      })
    }
  })

  it('rejects row-to-payload mismatches across commandId, runId, commissionId, and workspaceId', () => {
    const base = conformance.invocations.initial!
    const activeEnv = makeActiveEnv(conformance.activeEnvironment)
    const mismatchedId = '99999999-0000-4000-8000-000000000999'

    for (const field of ['id', 'runId', 'commissionId', 'workspaceId'] as const) {
      const result = validateV2Invocation(
        withLiveLease({ ...base.queueMetadata, [field]: mismatchedId }),
        structuredClone(base.command),
        activeEnv,
      )
      expect({ field, ok: result.ok }).toEqual({ field, ok: false })
      if (result.ok) continue

      expect({
        code: result.failure.code,
        field,
        reason: result.reason,
        retryable: result.failure.retryable,
        retryDelta: result.retryDelta,
      }).toEqual({
        code: 'AuthorizationDenied',
        field,
        reason: 'RejectedRowPayloadMismatch',
        retryable: false,
        retryDelta: 0,
      })
    }
  })

  it('rejects multiple Brief entries or a Brief entry whose revision differs from input.briefVersion', () => {
    const base = conformance.invocations.initial!
    const activeEnv = makeActiveEnv(conformance.activeEnvironment)

    const duplicateBriefPayload = structuredClone(base.command) as {
      input: { selectedSources: Array<{ id: string; kind: string; revision: number }> }
    }
    duplicateBriefPayload.input.selectedSources.push({
      id: '20000000-0000-4000-8000-000000000999',
      kind: 'Brief',
      revision: 1,
    })

    const duplicateResult = validateV2Invocation(
      withLiveLease(base.queueMetadata),
      duplicateBriefPayload,
      activeEnv,
    )
    expect(duplicateResult).toMatchObject({
      ok: false,
      reason: 'RejectedInvalidBriefBinding',
      retryDelta: 0,
    })

    const wrongRevisionPayload = structuredClone(base.command) as {
      input: { selectedSources: Array<{ id: string; kind: string; revision: number }> }
    }
    const briefEntry = wrongRevisionPayload.input.selectedSources.find(s => s.kind === 'Brief')!
    briefEntry.revision = 2

    const wrongRevisionResult = validateV2Invocation(
      withLiveLease(base.queueMetadata),
      wrongRevisionPayload,
      activeEnv,
    )
    expect(wrongRevisionResult).toMatchObject({
      ok: false,
      reason: 'RejectedInvalidBriefBinding',
      retryDelta: 0,
    })
  })

  it('rejects missing, expired, boundary-expired, revoked, or malformed claim leases and invalid active environments', () => {
    const base = conformance.invocations.initial!
    const activeEnv = makeActiveEnv(conformance.activeEnvironment)

    const badLeases: Array<LeasedV2CommandRow['lease']> = [
      null,
      undefined,
      { attempt: 1, claimedBy: 'worker-1', isLive: false, leaseExpiresAt: LIVE_LEASE_EXPIRES_AT },
      { attempt: 1, claimedBy: '   ', isLive: true, leaseExpiresAt: LIVE_LEASE_EXPIRES_AT },
      { attempt: 0, claimedBy: 'worker-1', isLive: true, leaseExpiresAt: LIVE_LEASE_EXPIRES_AT },
      { attempt: 1, claimedBy: 'worker-1', isLive: true, leaseExpiresAt: FIXED_NOW },
      {
        attempt: 1,
        claimedBy: 'worker-1',
        isLive: true,
        leaseExpiresAt: new Date(FIXED_NOW.getTime() - 1000),
      },
      { attempt: 1, claimedBy: 'worker-1', isLive: true, leaseExpiresAt: 'not-a-date' },
    ]

    for (const lease of badLeases) {
      const result = validateV2Invocation(
        { ...base.queueMetadata, lease },
        structuredClone(base.command),
        activeEnv,
      )
      expect(result).toMatchObject({
        failure: { code: 'StaleInput', retryable: false },
        ok: false,
        reason: 'BlockedExpiredLease',
        retryDelta: 0,
      })
    }

    const blankEnvResult = validateV2Invocation(
      withLiveLease(base.queueMetadata),
      structuredClone(base.command),
      { deployment: '   ', fixtureGeneration: 3, now: FIXED_NOW },
    )
    expect(blankEnvResult).toMatchObject({
      ok: false,
      reason: 'BlockedDeploymentMismatch',
      retryDelta: 0,
    })

    const zeroGenEnvResult = validateV2Invocation(
      withLiveLease(base.queueMetadata),
      structuredClone(base.command),
      { deployment: 'competition-wib-01', fixtureGeneration: 0, now: FIXED_NOW },
    )
    expect(zeroGenEnvResult).toMatchObject({
      ok: false,
      reason: 'BlockedRetiredGeneration',
      retryDelta: 0,
    })
  })

  it('produces non-retryable stage errors that never classify as Retryable and never leak raw secrets', () => {
    const base = conformance.invocations.initial!
    const secretMarker = 'SECRET_BEARER_TOKEN_NEVER_LEAK'

    let caught: unknown
    try {
      assertValidV2Invocation(
        withLiveLease({ ...base.queueMetadata, persistedMode: secretMarker }),
        { ...structuredClone(base.command), leakedSecret: secretMarker },
        makeActiveEnv(conformance.activeEnvironment),
      )
    } catch (err) {
      caught = err
    }

    expect(isV2InvocationRejectedError(caught)).toBe(true)
    if (!isV2InvocationRejectedError(caught)) return

    expect(caught.reason).toBe('RejectedUnsupportedMode')
    expect(caught.failureCode).toBe('AuthorizationDenied')
    expect(caught.retryable).toBe(false)
    expect(caught.retryDelta).toBe(0)
    expect(caught.message).not.toContain(secretMarker)
    expect(JSON.stringify(caught)).not.toContain(secretMarker)

    const errorsToCheck = [
      caught,
      new V2AuthorizationDeniedError({
        httpStatus: 401,
        problemCode: 'worker_authentication_required',
      }),
      new V2StaleInputError({ httpStatus: 409, problemCode: 'stale_run_input' }),
      new V2InputUnavailableError({ httpStatus: 503, problemCode: 'service_unavailable' }),
      new V2ToolFailedError({ httpStatus: 422, problemCode: 'invalid_evidence_locator' }),
    ]

    for (const err of errorsToCheck) {
      expect(isV2NonRetryableError(err)).toBe(true)
      expect(classifyInferenceFailure(err).kind).not.toBe('Retryable')
      expect(classifyWorkerError(err).retryable).toBe(false)
      expect('status' in err).toBe(false)
      expect('statusCode' in err).toBe(false)

      const failedEvent = {
        type: 'CommissionAnalysisFailed',
        commandId: base.command.commandId,
        eventId: '40000000-0000-4000-8000-000000000299',
        input: base.command.input,
        occurredAt: '2026-12-28T10:15:00+07:00',
        payload: toV2FailureOutcome(err.failure),
        schemaVersion: 2,
      }
      expect(validateFailedEvent(failedEvent)).toBe(true)
    }
  })
})

describe('v2 trusted Mastra RequestContext', () => {
  const example = loadJson<HandoffExample>(`${handoffDir}example-handoff.json`)
  const conformance = loadJson<ConformanceMatrix>(`${handoffDir}conformance-cases.json`)

  function getValidatedExampleInvocation(): TrustedV2Invocation {
    return assertValidV2Invocation(
      withLiveLease(example.queueMetadata.commandRow),
      structuredClone(example.command),
      makeActiveEnv(example.activeEnvironment),
    )
  }

  it('builds trusted Mastra RequestContext matching example-handoff.json and excludes queue metadata and credentials', () => {
    const invocation = getValidatedExampleInvocation()
    const requestContext = createV2CommissionRequestContext(invocation)

    expect(Array.from(requestContext.keys()).sort()).toEqual([...V2_TRUSTED_CONTEXT_KEYS].sort())
    expect(requestContext.toJSON()).toEqual(example.trustedRequestContext)
    expect(requestContext.has('deployment' as never)).toBe(false)
    expect(requestContext.has('fixtureGeneration' as never)).toBe(false)
    expect(requestContext.has('lease' as never)).toBe(false)
    expect(requestContext.has('queueMetadata' as never)).toBe(false)
    expect(requestContext.has('bearerToken' as never)).toBe(false)

    const values = readV2CommissionRequestContext(requestContext)
    expect(values).toEqual(example.trustedRequestContext)
    expect(validateV2CommissionRequestContextValues(example.trustedRequestContext)).toEqual(
      example.trustedRequestContext,
    )
    expect(
      Object.isFrozen(validateV2CommissionRequestContextValues(example.trustedRequestContext)),
    ).toBe(true)
    expect(Object.isFrozen(values)).toBe(true)
    expect(Object.isFrozen(values.input)).toBe(true)
    expect(Object.isFrozen(values.input.instructionRefs)).toBe(true)
    expect(Object.isFrozen(values.input.selectedSources)).toBe(true)
    expect(getBoundBriefSourceRef(values)).toEqual({
      id: example.trustedRequestContext.boundBriefId,
      kind: 'Brief',
      revision: 1,
    })
  })

  it('preserves exact ordered replies, instructionRefs, and selectedSources through RequestContext round-trip', () => {
    const replyLinked = conformance.invocations.replyLinked!
    const invocation = assertValidV2Invocation(
      withLiveLease(replyLinked.queueMetadata),
      structuredClone(replyLinked.command),
      makeActiveEnv(conformance.activeEnvironment),
    )

    const requestContext = createV2CommissionRequestContext(invocation)
    const values = readV2CommissionRequestContext(requestContext)

    expect(values.input.replies).toEqual(invocation.input.replies)
    expect(values.input.instructionRefs).toEqual(invocation.input.instructionRefs)
    expect(values.input.selectedSources).toEqual(invocation.input.selectedSources)
  })

  it('rejects credentials, private queue metadata, and selector overrides on create and read', () => {
    const invocation = getValidatedExampleInvocation()
    const forbiddenEntries: Array<[string, unknown]> = [
      ['bearerToken', 'secret-token'],
      ['mastra__authToken', 'secret-token'],
      ['deployment', 'competition-wib-01'],
      ['fixtureGeneration', 3],
      ['threadId', 'mastra-thread-id'],
      ['tenantId', 'tenant-override'],
      ['fallbackToLatest', true],
      ['sessionCookie', 'sid=abc'],
      ['claimToken', 'claim-secret'],
      ['signedUrl', 'https://r2.example/private'],
    ]

    for (const [key, value] of forbiddenEntries) {
      const poisonedInvocation = {
        ...invocation,
        [key]: value,
      } as unknown as TrustedV2Invocation

      expect(() => createV2CommissionRequestContext(poisonedInvocation)).toThrow(
        V2AuthorizationDeniedError,
      )

      const poisonedContext = createV2CommissionRequestContext(invocation)
      poisonedContext.set(key as never, value as never)
      expect(() => readV2CommissionRequestContext(poisonedContext)).toThrow(
        V2AuthorizationDeniedError,
      )
    }

    const contextWithQueueMetadata = createV2CommissionRequestContext(invocation)
    contextWithQueueMetadata.set('queueMetadata' as never, invocation.queueMetadata as never)
    expect(() => readV2CommissionRequestContext(contextWithQueueMetadata)).toThrow(
      V2AuthorizationDeniedError,
    )

    expect(() => readV2CommissionRequestContext(undefined)).toThrow(V2AuthorizationDeniedError)
  })

  it('rejects boundBriefId mismatch, duplicate RunInput items, non-CommissionAgent mode, and invalid autonomousRoundAvailable', () => {
    const invocation = getValidatedExampleInvocation()

    // boundBriefId mismatch
    const wrongBriefContext = new RequestContext()
    wrongBriefContext.set('schemaVersion', 2)
    wrongBriefContext.set('commandId', invocation.commandId)
    wrongBriefContext.set('mode', 'CommissionAgent')
    wrongBriefContext.set('boundBriefId', '20000000-0000-4000-8000-000000000999')
    wrongBriefContext.set('input', structuredClone(invocation.input))
    expect(() => readV2CommissionRequestContext(wrongBriefContext)).toThrow(
      V2AuthorizationDeniedError,
    )

    // Wrong mode
    const wrongModeContext = new RequestContext()
    wrongModeContext.set('schemaVersion', 2)
    wrongModeContext.set('commandId', invocation.commandId)
    wrongModeContext.set('mode', 'SchedulingAssistant')
    wrongModeContext.set('boundBriefId', invocation.boundBriefId)
    wrongModeContext.set('input', structuredClone(invocation.input))
    expect(() => readV2CommissionRequestContext(wrongModeContext)).toThrow(
      V2AuthorizationDeniedError,
    )

    // Duplicate instructionRefs item
    const dupInput = structuredClone(invocation.input) as unknown as {
      instructionRefs: Array<{ id: string; kind: string; revision: number }>
    }
    dupInput.instructionRefs.push(structuredClone(dupInput.instructionRefs[0]!))
    const dupContext = new RequestContext()
    dupContext.set('schemaVersion', 2)
    dupContext.set('commandId', invocation.commandId)
    dupContext.set('mode', 'CommissionAgent')
    dupContext.set('boundBriefId', invocation.boundBriefId)
    dupContext.set('input', dupInput)
    expect(() => readV2CommissionRequestContext(dupContext)).toThrow(V2AuthorizationDeniedError)

    // replies non-empty with autonomousRoundAvailable: true
    const replyLinked = conformance.invocations.replyLinked!
    const badReplyInput = structuredClone(replyLinked.command.input) as Record<string, unknown>
    badReplyInput.autonomousRoundAvailable = true
    const badReplyContext = new RequestContext()
    badReplyContext.set('schemaVersion', 2)
    badReplyContext.set('commandId', replyLinked.command.commandId)
    badReplyContext.set('mode', 'CommissionAgent')
    badReplyContext.set('boundBriefId', '20000000-0000-4000-8000-000000000204')
    badReplyContext.set('input', badReplyInput)
    expect(() => readV2CommissionRequestContext(badReplyContext)).toThrow(
      V2AuthorizationDeniedError,
    )
  })

  it('integrates v2CommissionRequestContextSchema with Mastra createTool to accept valid context and reject extra keys', async () => {
    const invocation = getValidatedExampleInvocation()
    const tool = createTool({
      id: 'testV2ContextTool',
      description: 'Test v2 RequestContext integration',
      inputSchema: z.object({}).strict(),
      outputSchema: z.object({ boundBriefId: z.uuid(), commandId: z.uuid() }).strict(),
      requestContextSchema: v2CommissionRequestContextSchema,
      execute: async (_, { requestContext }) => {
        const trusted = readV2CommissionRequestContext(requestContext)
        return { boundBriefId: trusted.boundBriefId, commandId: trusted.commandId }
      },
    })

    const validContext = createV2CommissionRequestContext(invocation)
    const okResult = await tool.execute!({}, { requestContext: validContext })
    expect(okResult).toEqual({
      boundBriefId: invocation.boundBriefId,
      commandId: invocation.commandId,
    })

    const poisonedContext = createV2CommissionRequestContext(invocation)
    poisonedContext.set('bearerToken' as never, 'should-fail' as never)
    const badResult = await tool.execute!({}, { requestContext: poisonedContext })
    expect(badResult).toMatchObject({ error: true })
  })
})
