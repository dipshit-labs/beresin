import type { AddressInfo } from 'node:net'

import type { RetryBudgetRow } from '../queue/retry-budget/types.ts'
import type { BriefEvidenceReadRequest } from './brief-evidence-client.ts'
import type {
  ActiveV2Environment,
  LeasedV2CommandRow,
  V2CommissionRequestContextValues,
} from './types.ts'

import { RequestContext } from '@mastra/core/request-context'
import { isValidationError } from '@mastra/core/tools'
import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'

import { validateRetryBudgetLedger } from '../contracts/messages.ts'
import { classifyInferenceFailure, classifyWorkerError } from '../errors/classification.ts'
import { buildOutcomeUpdate } from '../queue/retry-budget/transitions.ts'
import {
  BRIEF_EVIDENCE_ENDPOINT_PATH,
  createBriefEvidenceClient,
  mapBriefEvidenceErrorToFailure,
  parseBriefEvidenceProblem,
} from './brief-evidence-client.ts'
import {
  createReadBriefEvidenceTool,
  createV2ToolCallCollector,
  runWithV2ToolCallObserver,
  toV2AnalysisFailedEvent,
  toV2ToolCallRecordedEvent,
} from './brief-evidence-tool.ts'
import { assertValidV2Invocation, validateV2Invocation } from './invocation.ts'
import {
  createV2CommissionRequestContext,
  readV2CommissionRequestContext,
} from './request-context.ts'
import {
  isV2NonRetryableError,
  V2_NON_RETRYABLE_SAFE_MESSAGES,
  V2AuthorizationDeniedError,
  V2InputUnavailableError,
  V2StaleInputError,
  V2ToolFailedError,
} from './types.ts'

const HANDOFF_EXAMPLE = JSON.parse(
  readFileSync(
    new URL('../../../../contracts/handoff/v2/example-handoff.json', import.meta.url),
    'utf8',
  ),
) as {
  trustedRequestContext: V2CommissionRequestContextValues
  activeEnvironment: {
    deployment: string
    endpointPath: string
    fixtureGeneration: number
    internalOrigin: string
  }
  briefEvidenceReads: Array<{
    request: BriefEvidenceReadRequest
    response: unknown
  }>
  command: {
    commandId: string
    input: V2CommissionRequestContextValues['input']
    schemaVersion: 2
  }
  queueMetadata: {
    commandRow: Omit<LeasedV2CommandRow, 'lease'>
  }
}

const CONFORMANCE = JSON.parse(
  readFileSync(
    new URL('../../../../contracts/handoff/v2/conformance-cases.json', import.meta.url),
    'utf8',
  ),
) as {
  activeEnvironment: {
    deployment: string
    fixtureGeneration: number
  }
  invocations: {
    replyLinked: {
      queueMetadata: Omit<LeasedV2CommandRow, 'lease'>
      command: {
        commandId: string
        input: V2CommissionRequestContextValues['input']
        schemaVersion: 2
      }
    }
  }
  replayAndRetryBudgetScenario: {
    ledgers: {
      one: {
        commandId: string
        runId: string
        schemaVersion: 2
        extraAttempts: Array<{
          attemptId: string
          operationId: string
          origin: 'Provider' | 'Mastra' | 'QueueRedelivery'
          reason:
            | 'Timeout'
            | 'ProviderUnavailable'
            | 'RateLimited'
            | 'InvalidStructuredOutput'
            | 'CorrectableGuardrailRejection'
        }>
      }
    }
  }
}

const NOW = new Date('2026-12-28T03:00:00Z')
const LIVE_LEASE = {
  attempt: 1,
  claimedBy: 'agent-worker-01',
  isLive: true,
  leaseExpiresAt: new Date('2026-12-28T03:05:00Z'),
} as const

const ACTIVE_ENV: ActiveV2Environment = {
  deployment: HANDOFF_EXAMPLE.activeEnvironment.deployment,
  fixtureGeneration: HANDOFF_EXAMPLE.activeEnvironment.fixtureGeneration,
  now: NOW,
}

const VALIDATED_INVOCATION = assertValidV2Invocation(
  { ...HANDOFF_EXAMPLE.queueMetadata.commandRow, lease: LIVE_LEASE },
  HANDOFF_EXAMPLE.command,
  ACTIVE_ENV,
)
const TRUSTED_CONTEXT: V2CommissionRequestContextValues = readV2CommissionRequestContext(
  createV2CommissionRequestContext(VALIDATED_INVOCATION),
)
const SECRET_BEARER_TOKEN = 'env-secret-worker-token-9f3c7a21'

interface CapturedRequest {
  authorization: string | undefined
  bodyText: string
  cookie: string | undefined
  method: string | undefined
  url: string | undefined
}

async function startControlledServer(
  handler: (req: CapturedRequest) => {
    body: unknown
    contentType?: string
    headers?: Record<string, string>
    status: number
  },
) {
  const captured: CapturedRequest[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const record: CapturedRequest = {
        authorization: req.headers.authorization,
        bodyText: Buffer.concat(chunks).toString('utf8'),
        cookie: req.headers.cookie,
        method: req.method,
        url: req.url,
      }
      captured.push(record)
      const reply = handler(record)
      res.writeHead(reply.status, {
        'Cache-Control': 'no-store',
        'Content-Type': reply.contentType ?? 'application/json',
        ...(reply.headers ?? {}),
      })
      res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  return {
    captured,
    origin: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve()))),
  }
}

function createV2MessagingValidators() {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  const schemaDir = new URL('../../../../contracts/messaging/v2/schemas/', import.meta.url)
  for (const file of [
    'common.schema.json',
    'analysis-result.schema.json',
    'CommissionToolCallRecorded.schema.json',
    'CommissionAnalysisFailed.schema.json',
  ]) {
    const schema = JSON.parse(readFileSync(new URL(file, schemaDir), 'utf8')) as Record<
      string,
      unknown
    >
    ajv.addSchema(schema, file)
  }
  return {
    validateFailedEvent: ajv.getSchema('CommissionAnalysisFailed.schema.json')!,
    validateToolEvent: ajv.getSchema('CommissionToolCallRecorded.schema.json')!,
  }
}

const v2Validators = createV2MessagingValidators()
const activeServers: Array<{ close: () => Promise<void> }> = []

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop()
    if (server) await server.close()
  }
})

describe('createBriefEvidenceClient transport and credential configuration', () => {
  it('enforces private HTTPS origin in production config and rejects public proxy paths or embedded credentials', () => {
    expect(() =>
      createBriefEvidenceClient({
        bearerToken: SECRET_BEARER_TOKEN,
        internalOrigin: 'http://api.internal.beresin.example',
      }),
    ).toThrow(/https/i)

    expect(() =>
      createBriefEvidenceClient({
        allowInsecureLoopbackHttp: true,
        bearerToken: SECRET_BEARER_TOKEN,
        internalOrigin: 'http://api.internal.beresin.example',
      }),
    ).toThrow(/loopback|https/i)

    for (const badOrigin of [
      'https://api.internal.beresin.example/api/v1',
      'https://api.internal.beresin.example/api/v2',
      'https://api.internal.beresin.example/internal/v2',
      'https://user:pass@api.internal.beresin.example',
      'https://api.internal.beresin.example?token=abc',
      'https://api.internal.beresin.example#frag',
    ]) {
      expect(() =>
        createBriefEvidenceClient({
          bearerToken: SECRET_BEARER_TOKEN,
          internalOrigin: badOrigin,
        }),
      ).toThrow()
    }
  })

  it('rejects empty, whitespace, or header-injecting bearer credentials without echoing them', () => {
    for (const emptyToken of ['', '   ']) {
      expect(() =>
        createBriefEvidenceClient({
          bearerToken: emptyToken,
          internalOrigin: 'https://api.internal.beresin.example',
        }),
      ).toThrow()
    }
    for (const badToken of ['secret with space', 'secret\r\nX-Evil: 1', 'secret\ntail']) {
      let thrown: unknown
      try {
        createBriefEvidenceClient({
          bearerToken: badToken,
          internalOrigin: 'https://api.internal.beresin.example',
        })
      } catch (err) {
        thrown = err
      }
      expect(thrown).toBeInstanceOf(Error)
      expect(String(thrown)).not.toContain('secret')
    }
  })

  it('fails closed with V2AuthorizationDeniedError and 0 retries when dynamic bearerToken callback throws or returns malformed credentials', async () => {
    const server = await startControlledServer(() => ({ body: {}, status: 200 }))
    activeServers.push(server)

    const secretMarker = 'dynamic-vault-secret-8844'
    const cases: Array<() => string> = [
      () => {
        throw Object.assign(new Error(`Vault timeout reading ${secretMarker}`), {
          code: 'ETIMEDOUT',
        })
      },
      () => '   ',
      () => `${secretMarker}\r\nX-Injected: 1`,
    ]

    for (const bearerToken of cases) {
      const client = createBriefEvidenceClient({
        allowInsecureLoopbackHttp: true,
        bearerToken,
        internalOrigin: server.origin,
      })

      let caught: unknown
      try {
        await client.readBriefEvidence(TRUSTED_CONTEXT, {
          kind: 'Field',
          pointer: '/preferredDeadline',
        })
      } catch (err) {
        caught = err
      }

      expect(caught).toBeInstanceOf(V2AuthorizationDeniedError)
      expect(classifyInferenceFailure(caught)).toMatchObject({
        kind: 'Blocked',
        reason: 'AuthorizationDenied',
      })
      expect(classifyWorkerError(caught).retryable).toBe(false)
      expect(`${String(caught)} ${JSON.stringify(caught)}`).not.toContain(secretMarker)
    }

    expect(server.captured).toHaveLength(0)
  })
})

describe('createBriefEvidenceClient Field and Block wire reads', () => {
  it('sends exact handoff Field and Block requests with Bearer credential only in Authorization header', async () => {
    const [fieldExample, blockExample] = HANDOFF_EXAMPLE.briefEvidenceReads
    const server = await startControlledServer(req => {
      const parsed = JSON.parse(req.bodyText) as BriefEvidenceReadRequest
      if (parsed.locator.kind === 'Field') {
        return { body: fieldExample!.response, status: 200 }
      }
      return { body: blockExample!.response, status: 200 }
    })
    activeServers.push(server)

    const client = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: server.origin,
    })

    const fieldResult = await client.readBriefEvidence(TRUSTED_CONTEXT, {
      kind: 'Field',
      pointer: '/preferredDeadline',
    })
    const blockResult = await client.readBriefEvidence(TRUSTED_CONTEXT, {
      blockId: '60000000-0000-4000-8000-000000000201',
      kind: 'Block',
    })

    expect(fieldResult).toEqual(fieldExample!.response)
    expect(blockResult).toEqual(blockExample!.response)
    expect(server.captured).toHaveLength(2)

    for (const [index, expectedRequest] of [
      fieldExample!.request,
      blockExample!.request,
    ].entries()) {
      const seen = server.captured[index]!
      expect(seen.method).toBe('POST')
      expect(seen.url).toBe(BRIEF_EVIDENCE_ENDPOINT_PATH)
      expect(seen.authorization).toBe(`Bearer ${SECRET_BEARER_TOKEN}`)
      expect(seen.cookie).toBeUndefined()
      expect(seen.bodyText).not.toContain(SECRET_BEARER_TOKEN)
      expect(JSON.parse(seen.bodyText)).toEqual(expectedRequest)
    }
  })

  it('accepts all permitted BriefFieldValue shapes (Money, AddOnSelection, non-empty scalar arrays, number, boolean)', async () => {
    const boundSource = {
      id: TRUSTED_CONTEXT.boundBriefId,
      kind: 'Brief' as const,
      revision: TRUSTED_CONTEXT.input.briefVersion,
    }
    const cases = [
      { pointer: '/budget', value: { amount: 1_250_000, currency: 'IDR' } },
      {
        pointer: '/selections/0',
        value: { addOnId: '20000000-0000-4000-8000-000000000120', quantity: 2 },
      },
      {
        pointer: '/answers/0/value',
        value: ['20000000-0000-4000-8000-000000000131', '20000000-0000-4000-8000-000000000132'],
      },
      { pointer: '/answers/1/count', value: 3 },
      { pointer: '/answers/2/urgent', value: true },
    ] as const
    const byPointer = new Map<string, unknown>(cases.map(item => [item.pointer, item.value]))

    const server = await startControlledServer(req => {
      const parsed = JSON.parse(req.bodyText) as BriefEvidenceReadRequest
      if (parsed.locator.kind !== 'Field') return { body: {}, status: 400 }
      return {
        status: 200,
        body: {
          locator: parsed.locator,
          source: boundSource,
          value: byPointer.get(parsed.locator.pointer),
        },
      }
    })
    activeServers.push(server)

    const client = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: server.origin,
    })

    for (const item of cases) {
      const response = await client.readBriefEvidence(TRUSTED_CONTEXT, {
        kind: 'Field',
        pointer: item.pointer,
      })
      expect(response).toEqual({
        locator: { kind: 'Field', pointer: item.pointer },
        source: boundSource,
        value: item.value,
      })
    }
  })

  it('rejects strict 200 contract violations including latest-Brief revision fallback, quote mismatch, and leaked fields', async () => {
    const boundSource = {
      id: TRUSTED_CONTEXT.boundBriefId,
      kind: 'Brief',
      revision: TRUSTED_CONTEXT.input.briefVersion,
    }
    const blockId = '60000000-0000-4000-8000-000000000201'
    const badResponses: Array<{
      name: string
      body: unknown
      locator: { blockId: string; kind: 'Block' } | { kind: 'Field'; pointer: string }
    }> = [
      {
        name: 'latest-Brief revision fallback (revision 2 instead of bound revision 1)',
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
        body: {
          locator: { kind: 'Field', pointer: '/preferredDeadline' },
          source: { ...boundSource, revision: 2 },
          value: '2027-02-20',
        },
      },
      {
        name: 'foreign Brief source ID',
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
        body: {
          locator: { kind: 'Field', pointer: '/preferredDeadline' },
          source: { ...boundSource, id: '20000000-0000-4000-8000-000000000999' },
          value: '2027-02-10',
        },
      },
      {
        name: 'mismatched Field pointer',
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
        body: {
          locator: { kind: 'Field', pointer: '/description' },
          source: boundSource,
          value: 'Unrequested description field',
        },
      },
      {
        name: 'Block passage not matching locator.quote',
        locator: { blockId, kind: 'Block' },
        body: {
          locator: { blockId, kind: 'Block', quote: 'Exact quote A' },
          passage: 'Different passage B',
          source: boundSource,
        },
      },
      {
        name: 'top-level leaked signedUrl',
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
        body: {
          locator: { kind: 'Field', pointer: '/preferredDeadline' },
          signedUrl: 'https://storage.beresin.example/private/secret.png',
          source: boundSource,
          value: '2027-02-10',
        },
      },
      {
        name: 'open object with claimToken inside BriefFieldValue',
        locator: { kind: 'Field', pointer: '/attachments/0' },
        body: {
          locator: { kind: 'Field', pointer: '/attachments/0' },
          source: boundSource,
          value: {
            claimToken: 'secret-claim-token',
            fileId: '20000000-0000-4000-8000-000000000140',
          },
        },
      },
      {
        name: 'empty scalar array in BriefFieldValue',
        locator: { kind: 'Field', pointer: '/answers/0/value' },
        body: {
          locator: { kind: 'Field', pointer: '/answers/0/value' },
          source: boundSource,
          value: [],
        },
      },
      {
        name: 'non-JSON 200 response body',
        body: 'not-valid-json',
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
      },
    ]

    let currentBody: unknown = null
    const server = await startControlledServer(() => ({ body: currentBody, status: 200 }))
    activeServers.push(server)

    const client = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: server.origin,
    })

    for (const testCase of badResponses) {
      currentBody = testCase.body
      let caught: unknown
      try {
        await client.readBriefEvidence(TRUSTED_CONTEXT, testCase.locator)
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(V2ToolFailedError)
      expect(isV2NonRetryableError(caught)).toBe(true)
      expect(mapBriefEvidenceErrorToFailure(caught)).toEqual({
        code: 'ToolFailed',
        retryable: false,
        retryDelta: 0,
        safeMessage: V2_NON_RETRYABLE_SAFE_MESSAGES.ToolFailed,
      })
      expect(classifyInferenceFailure(caught).kind).not.toBe('Retryable')
      expect(classifyWorkerError(caught).retryable).toBe(false)
      const serialized = JSON.stringify(caught) + String(caught)
      expect(serialized).not.toContain('secret-claim-token')
      expect(serialized).not.toContain('storage.beresin.example')
      expect(serialized).not.toContain('Unrequested description')
    }
  })

  it('maps 400/401/403/409/422/503 and transport failures to non-retryable errors without leaking server details or credentials', async () => {
    const scenarios = [
      {
        expectedClass: V2ToolFailedError,
        expectedClassificationKind: 'NonRetryable' as const,
        expectedCode: 'ToolFailed' as const,
        status: 400,
        body: {
          type: 'about:blank',
          code: 'invalid_request',
          detail: `bad body echoing ${SECRET_BEARER_TOKEN}`,
          errors: [{ message: 'secret leak', pointer: '/mode' }],
          status: 400,
          title: 'Bad Request',
        },
      },
      {
        expectedClass: V2AuthorizationDeniedError,
        expectedClassificationKind: 'Blocked' as const,
        expectedCode: 'AuthorizationDenied' as const,
        headers: { 'WWW-Authenticate': 'Bearer' },
        status: 401,
        body: {
          type: 'about:blank',
          bearerToken: SECRET_BEARER_TOKEN,
          code: 'worker_authentication_required',
          detail: `rejected token ${SECRET_BEARER_TOKEN}`,
          status: 401,
          title: 'Unauthorized',
        },
      },
      {
        expectedClass: V2AuthorizationDeniedError,
        expectedClassificationKind: 'Blocked' as const,
        expectedCode: 'AuthorizationDenied' as const,
        status: 403,
        body: {
          type: 'about:blank',
          code: 'evidence_access_denied',
          detail: 'Foreign workspace 20000000-0000-4000-8000-000000000999 has latestBriefVersion 9',
          latestBriefVersion: 9,
          status: 403,
          title: 'Forbidden',
          workspaceId: '20000000-0000-4000-8000-000000000999',
        },
      },
      {
        expectedClass: V2StaleInputError,
        expectedClassificationKind: 'Blocked' as const,
        expectedCode: 'StaleInput' as const,
        status: 409,
        body: {
          type: 'about:blank',
          code: 'stale_run_input',
          detail: 'Superseded by latestRunId 30000000-0000-4000-8000-000000000999',
          latestRunId: '30000000-0000-4000-8000-000000000999',
          status: 409,
          title: 'Conflict',
        },
      },
      {
        expectedClass: V2ToolFailedError,
        expectedClassificationKind: 'NonRetryable' as const,
        expectedCode: 'ToolFailed' as const,
        status: 422,
        body: {
          type: 'about:blank',
          availablePointers: ['/description', '/budget'],
          code: 'invalid_evidence_locator',
          detail: 'claimToken is disallowed; valid pointers are /description',
          status: 422,
          title: 'Unprocessable Content',
        },
      },
      {
        expectedClass: V2InputUnavailableError,
        expectedClassificationKind: 'NonRetryable' as const,
        expectedCode: 'InputUnavailable' as const,
        status: 503,
        body: {
          type: 'about:blank',
          code: 'service_unavailable',
          detail: 'pg connection refused on internal-db-01',
          status: 503,
          title: 'Service Unavailable',
        },
      },
      {
        body: '<html>502 upstream crash with raw details</html>',
        contentType: 'text/html',
        expectedClass: V2ToolFailedError,
        expectedClassificationKind: 'NonRetryable' as const,
        expectedCode: 'ToolFailed' as const,
        status: 502,
      },
    ]

    let activeScenario = scenarios[0]!
    const server = await startControlledServer(() => ({
      body: activeScenario.body,
      contentType: activeScenario.contentType ?? 'application/problem+json',
      headers: activeScenario.headers,
      status: activeScenario.status,
    }))
    activeServers.push(server)

    const client = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: server.origin,
    })

    for (const scenario of scenarios) {
      activeScenario = scenario
      const beforeCount = server.captured.length
      let caught: unknown
      try {
        await client.readBriefEvidence(TRUSTED_CONTEXT, {
          kind: 'Field',
          pointer: '/preferredDeadline',
        })
      } catch (err) {
        caught = err
      }

      // Client must perform exactly 1 HTTP request (zero implicit retries).
      expect(server.captured.length - beforeCount).toBe(1)
      expect(caught).toBeInstanceOf(scenario.expectedClass)
      expect(isV2NonRetryableError(caught)).toBe(true)
      expect(caught).not.toHaveProperty('status')
      expect(caught).not.toHaveProperty('statusCode')
      expect(caught).not.toHaveProperty('cause')
      expect(caught).not.toHaveProperty('details')

      const failure = mapBriefEvidenceErrorToFailure(caught)
      expect(failure).toEqual({
        code: scenario.expectedCode,
        retryable: false,
        retryDelta: 0,
        safeMessage: V2_NON_RETRYABLE_SAFE_MESSAGES[scenario.expectedCode],
      })

      // Crucial: classifyInferenceFailure & classifyWorkerError must NEVER treat denials/503 as retryable.
      expect(classifyInferenceFailure(caught).kind).toBe(scenario.expectedClassificationKind)
      expect(classifyWorkerError(caught).retryable).toBe(false)

      const leakedSurface = `${String(caught)} ${JSON.stringify(caught)}`
      for (const secretOrOracle of [
        SECRET_BEARER_TOKEN,
        'latestBriefVersion',
        'latestRunId',
        'availablePointers',
        'internal-db-01',
        'upstream crash',
        '20000000-0000-4000-8000-000000000999',
        '30000000-0000-4000-8000-000000000999',
      ]) {
        expect(leakedSurface).not.toContain(secretOrOracle)
      }
    }

    // HTTP redirect must fail closed as non-retryable InputUnavailable without leaking token.
    const redirectServer = await startControlledServer(() => ({
      body: '',
      headers: { Location: 'https://evil.example/steal-token' },
      status: 302,
    }))
    activeServers.push(redirectServer)

    const redirectClient = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: redirectServer.origin,
    })

    let redirectErr: unknown
    try {
      await redirectClient.readBriefEvidence(TRUSTED_CONTEXT, {
        kind: 'Field',
        pointer: '/preferredDeadline',
      })
    } catch (err) {
      redirectErr = err
    }
    expect(redirectErr).toBeInstanceOf(V2InputUnavailableError)
    expect(classifyInferenceFailure(redirectErr).kind).toBe('NonRetryable')
    expect(classifyWorkerError(redirectErr).retryable).toBe(false)
    expect(`${String(redirectErr)} ${JSON.stringify(redirectErr)}`).not.toContain(
      SECRET_BEARER_TOKEN,
    )
  })

  it('reports problemCode unexpected_error for mismatched or non-JSON problem bodies while still mapping fail-closed by httpStatus', async () => {
    expect(
      parseBriefEvidenceProblem(
        403,
        JSON.stringify({
          type: 'about:blank',
          code: 'evidence_access_denied',
          status: 403,
          title: 'Forbidden',
        }),
      ),
    ).toEqual({ httpStatus: 403, problemCode: 'evidence_access_denied' })

    expect(
      parseBriefEvidenceProblem(
        403,
        JSON.stringify({
          type: 'about:blank',
          code: 'stale_run_input',
          status: 403,
          title: 'Forbidden',
        }),
      ),
    ).toEqual({ httpStatus: 403, problemCode: 'unexpected_error' })

    expect(parseBriefEvidenceProblem(409, '<html>not json</html>')).toEqual({
      httpStatus: 409,
      problemCode: 'unexpected_error',
    })

    const mismatchedCases = [
      {
        contentType: 'application/problem+json',
        expectedClass: V2AuthorizationDeniedError,
        expectedSafeMessage: V2_NON_RETRYABLE_SAFE_MESSAGES.AuthorizationDenied,
        status: 403,
        body: {
          type: 'about:blank',
          code: 'stale_run_input',
          status: 403,
          title: 'Forbidden',
        },
      },
      {
        body: '<html>upstream conflict</html>',
        contentType: 'text/html',
        expectedClass: V2StaleInputError,
        expectedSafeMessage: V2_NON_RETRYABLE_SAFE_MESSAGES.StaleInput,
        status: 409,
      },
    ]

    let current = mismatchedCases[0]!
    const server = await startControlledServer(() => ({
      body: current.body,
      contentType: current.contentType,
      status: current.status,
    }))
    activeServers.push(server)

    const client = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: server.origin,
    })

    for (const item of mismatchedCases) {
      current = item
      let caught: unknown
      try {
        await client.readBriefEvidence(TRUSTED_CONTEXT, {
          kind: 'Field',
          pointer: '/preferredDeadline',
        })
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(item.expectedClass)
      expect(isV2NonRetryableError(caught)).toBe(true)
      if (!isV2NonRetryableError(caught)) return
      expect(caught.problemCode).toBe('unexpected_error')
      expect(caught.safeMessage).toBe(item.expectedSafeMessage)
      expect(classifyInferenceFailure(caught).kind).toBe('Blocked')
    }
  })
})

describe('createReadBriefEvidenceTool integrated with validateV2Invocation and createV2CommissionRequestContext', () => {
  it('validates leased invocation -> builds trusted RequestContext -> reads Field and Block ignoring Mastra threadId -> emits schema-valid v2 summaries', async () => {
    const validated = validateV2Invocation(
      { ...HANDOFF_EXAMPLE.queueMetadata.commandRow, lease: LIVE_LEASE },
      HANDOFF_EXAMPLE.command,
      ACTIVE_ENV,
    )
    expect(validated.ok).toBe(true)
    if (!validated.ok) return

    const requestContext = createV2CommissionRequestContext(validated.invocation)
    expect(JSON.stringify(requestContext.toJSON())).not.toContain('competition-wib-01')
    expect(JSON.stringify(requestContext.toJSON())).not.toContain(SECRET_BEARER_TOKEN)

    const [fieldExample, blockExample] = HANDOFF_EXAMPLE.briefEvidenceReads
    const server = await startControlledServer(req => {
      const parsed = JSON.parse(req.bodyText) as BriefEvidenceReadRequest
      if (parsed.locator.kind === 'Field') {
        return { body: fieldExample!.response, status: 200 }
      }
      return { body: blockExample!.response, status: 200 }
    })
    activeServers.push(server)

    const client = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: server.origin,
    })
    const tool = createReadBriefEvidenceTool({ client })
    const collector = createV2ToolCallCollector()

    const [fieldResult, blockResult] = await runWithV2ToolCallObserver(collector, async () => [
      await tool.execute!(
        { locator: { kind: 'Field', pointer: '/preferredDeadline' } },
        {
          requestContext,
          agent: {
            agentId: 'commission-agent',
            messages: [],
            resourceId: 'foreign-resource-id',
            threadId: 'foreign-thread-id-must-be-ignored',
            toolCallId: 'tc-1',
            suspend: async () => undefined,
          },
        },
      ),
      await tool.execute!(
        { locator: { blockId: '60000000-0000-4000-8000-000000000201', kind: 'Block' } },
        {
          requestContext,
          agent: {
            agentId: 'commission-agent',
            messages: [],
            resourceId: 'foreign-resource-id',
            threadId: 'foreign-thread-id-must-be-ignored',
            toolCallId: 'tc-2',
            suspend: async () => undefined,
          },
        },
      ),
    ])

    expect(fieldResult).toEqual(fieldExample!.response)
    expect(blockResult).toEqual(blockExample!.response)
    expect(server.captured).toHaveLength(2)
    expect(server.captured[0]!.bodyText).not.toContain('foreign-thread-id-must-be-ignored')
    expect(server.captured[0]!.bodyText).not.toContain('foreign-resource-id')
    expect(JSON.parse(server.captured[0]!.bodyText)).toEqual(fieldExample!.request)
    expect(JSON.parse(server.captured[1]!.bodyText)).toEqual(blockExample!.request)

    const records = collector.getRecords()
    expect(records).toHaveLength(2)
    for (const record of records) {
      expect(record).toMatchObject({
        origin: 'Model',
        status: 'Succeeded',
        summary: { kind: 'SourceRead', recordCount: 1 },
        tool: 'readBriefEvidence',
        warnings: [],
      })
      expect(record.durationMs).toBeGreaterThanOrEqual(0)

      const event = toV2ToolCallRecordedEvent(TRUSTED_CONTEXT, record)
      expect(v2Validators.validateToolEvent(event)).toBe(true)

      const serialized = JSON.stringify(event)
      for (const secret of [
        SECRET_BEARER_TOKEN,
        '/preferredDeadline',
        '60000000-0000-4000-8000-000000000201',
        'Ilustrasi motif kakao',
        '2027-02-10',
        server.origin,
      ]) {
        expect(serialized).not.toContain(secret)
      }
    }
  })

  it('preserves exact array order of reply-linked RunInput through validateV2Invocation -> createV2CommissionRequestContext -> readBriefEvidence', async () => {
    const replyInvocation = assertValidV2Invocation(
      { ...CONFORMANCE.invocations.replyLinked.queueMetadata, lease: LIVE_LEASE },
      CONFORMANCE.invocations.replyLinked.command,
      {
        deployment: CONFORMANCE.activeEnvironment.deployment,
        fixtureGeneration: CONFORMANCE.activeEnvironment.fixtureGeneration,
        now: NOW,
      },
    )
    const requestContext = createV2CommissionRequestContext(replyInvocation)

    const server = await startControlledServer(req => {
      const parsed = JSON.parse(req.bodyText) as BriefEvidenceReadRequest
      return {
        status: 200,
        body: {
          locator: parsed.locator,
          source: parsed.source,
          value: '2027-03-01',
        },
      }
    })
    activeServers.push(server)

    const client = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: server.origin,
    })
    const tool = createReadBriefEvidenceTool({ client })
    const result = await tool.execute!(
      { locator: { kind: 'Field', pointer: '/preferredDeadline' } },
      { requestContext },
    )
    expect(isValidationError(result)).toBe(false)
    const sent = JSON.parse(server.captured[0]!.bodyText) as BriefEvidenceReadRequest
    expect(sent.input.replies).toEqual(CONFORMANCE.invocations.replyLinked.command.input.replies)
    expect(sent.input.instructionRefs).toEqual(
      CONFORMANCE.invocations.replyLinked.command.input.instructionRefs,
    )
    expect(sent.input.selectedSources).toEqual(
      CONFORMANCE.invocations.replyLinked.command.input.selectedSources,
    )
    expect(sent.input.draftRevision).toBe(1)
    expect(sent.input.autonomousRoundAvailable).toBe(false)
  })

  it('rejects scope overrides, caller quotes, bad pointers, SQL, and thread overrides before HTTP and sanitizes validation output', async () => {
    const server = await startControlledServer(() => ({ body: {}, status: 200 }))
    activeServers.push(server)

    const client = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: server.origin,
    })
    const collector = createV2ToolCallCollector()
    const tool = createReadBriefEvidenceTool({ client, onToolCall: collector.onToolCall })
    const requestContext = createV2CommissionRequestContext(VALIDATED_INVOCATION)

    const injectedSecret = 'injected-raw-arg-sentinel-9911'
    const invalidInputs: unknown[] = [
      {
        locator: {
          blockId: '60000000-0000-4000-8000-000000000201',
          kind: 'Block',
          quote: injectedSecret,
        },
      },
      { locator: { kind: 'Field', pointer: '' } },
      { locator: { kind: 'Field', pointer: 'preferredDeadline' } },
      { locator: { kind: 'Field', pointer: `/bad~2/${injectedSecret}` } },
      { locator: { kind: 'Field', pointer: '/dangling~' } },
      { locator: { bottom: 0.5, kind: 'FileRegion', left: 0.1, right: 0.5, top: 0.1 } },
      { locator: { kind: 'CalculationLine', pointer: '/totalAmount' } },
      {
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
        workspaceId: '20000000-0000-4000-8000-000000000999',
      },
      {
        commissionId: '20000000-0000-4000-8000-000000000999',
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
      },
      {
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
        threadId: injectedSecret,
      },
      {
        bearerToken: injectedSecret,
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
      },
      {
        fallbackToLatest: true,
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
      },
      {
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
        source: {
          id: TRUSTED_CONTEXT.boundBriefId,
          kind: 'Brief',
          revision: 99,
        },
      },
      {
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
        sql: `SELECT * FROM briefs WHERE secret = '${injectedSecret}'`,
      },
    ]

    for (const badInput of invalidInputs) {
      const result = await tool.execute!(badInput as never, { requestContext })
      expect(isValidationError(result)).toBe(true)
      const serializedError = JSON.stringify(result)
      expect(serializedError).not.toContain(injectedSecret)
      expect(serializedError).not.toContain('Provided input')
      expect(serializedError).not.toContain('SELECT * FROM briefs')
    }

    expect(server.captured).toHaveLength(0)
    const records = collector.getRecords()
    expect(records).toHaveLength(invalidInputs.length)
    for (const record of records) {
      expect(record).toMatchObject({
        origin: 'Model',
        status: 'Failed',
        summary: { kind: 'NoResult' },
        tool: 'readBriefEvidence',
        warnings: [],
      })
      const event = toV2ToolCallRecordedEvent(TRUSTED_CONTEXT, record)
      expect(v2Validators.validateToolEvent(event)).toBe(true)
      expect(JSON.stringify(event)).not.toContain(injectedSecret)
    }
  })

  it('throws V2AuthorizationDeniedError (Blocked, 0 retries) on missing, invalid, wrong-mode, mismatched, or polluted RequestContext before HTTP without leaking values', async () => {
    const server = await startControlledServer(() => ({ body: {}, status: 200 }))
    activeServers.push(server)

    const client = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: server.origin,
    })
    const collector = createV2ToolCallCollector()
    const tool = createReadBriefEvidenceTool({ client, onToolCall: collector.onToolCall })

    const assertAuthorizationDenied = async (
      run: () => Promise<unknown>,
      forbiddenSubstrings: readonly string[] = [],
    ) => {
      let caught: unknown
      try {
        await run()
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(V2AuthorizationDeniedError)
      expect(classifyInferenceFailure(caught)).toMatchObject({
        kind: 'Blocked',
        reason: 'AuthorizationDenied',
      })
      expect(classifyWorkerError(caught).retryable).toBe(false)
      const serialized = `${String(caught)} ${JSON.stringify(caught)}`
      for (const secret of [
        SECRET_BEARER_TOKEN,
        'Provided request context',
        ...forbiddenSubstrings,
      ]) {
        expect(serialized).not.toContain(secret)
      }
    }

    // Missing RequestContext
    await assertAuthorizationDenied(() =>
      tool.execute!({
        locator: { kind: 'Field', pointer: '/preferredDeadline' },
      }),
    )

    // Wrong mode in RequestContext
    const wrongModeCtx = new RequestContext()
    wrongModeCtx.set('schemaVersion', 2)
    wrongModeCtx.set('commandId', TRUSTED_CONTEXT.commandId)
    wrongModeCtx.set('mode', 'SchedulingAssistant')
    wrongModeCtx.set('boundBriefId', TRUSTED_CONTEXT.boundBriefId)
    wrongModeCtx.set('input', TRUSTED_CONTEXT.input)
    await assertAuthorizationDenied(() =>
      tool.execute!(
        { locator: { kind: 'Field', pointer: '/preferredDeadline' } },
        { requestContext: wrongModeCtx as never },
      ),
    )

    // Mismatched boundBriefId in RequestContext
    const mismatchedBriefCtx = new RequestContext()
    mismatchedBriefCtx.set('schemaVersion', 2)
    mismatchedBriefCtx.set('commandId', TRUSTED_CONTEXT.commandId)
    mismatchedBriefCtx.set('mode', 'CommissionAgent')
    mismatchedBriefCtx.set('boundBriefId', '20000000-0000-4000-8000-000000000999')
    mismatchedBriefCtx.set('input', TRUSTED_CONTEXT.input)
    await assertAuthorizationDenied(() =>
      tool.execute!(
        { locator: { kind: 'Field', pointer: '/preferredDeadline' } },
        { requestContext: mismatchedBriefCtx as never },
      ),
    )

    const forbiddenContextEntries: Array<[string, unknown]> = [
      ['mastra__authToken', SECRET_BEARER_TOKEN],
      ['bearerToken', SECRET_BEARER_TOKEN],
      ['deployment', 'competition-wib-01'],
      ['fixtureGeneration', 3],
      ['threadId', 'attacker-thread-id'],
      ['tenantId', '20000000-0000-4000-8000-000000000999'],
      ['fallbackToLatest', true],
      ['sessionCookie', 'account_session=secret-cookie'],
      ['claimToken', 'upload-claim-secret'],
      ['signedUrl', 'https://storage.beresin.example/private/signed'],
    ]

    for (const [key, value] of forbiddenContextEntries) {
      const ctx = createV2CommissionRequestContext(VALIDATED_INVOCATION)
      ctx.setRaw(key, value)
      await assertAuthorizationDenied(
        () =>
          tool.execute!(
            { locator: { kind: 'Field', pointer: '/preferredDeadline' } },
            { requestContext: ctx },
          ),
        ['secret-cookie', 'upload-claim-secret', 'attacker-thread-id'],
      )
    }

    expect(server.captured).toHaveLength(0)
    expect(collector.getRecords()).toHaveLength(3 + forbiddenContextEntries.length)
    expect(
      collector.getRecords().every(r => r.status === 'Failed' && r.summary.kind === 'NoResult'),
    ).toBe(true)
  })

  it('records safe failed NoResult summaries on 400/422, propagates 401/403/409 denials, validates v2 failure events, and preserves retry-budget ledger on 503', async () => {
    const toolCases = [
      {
        code: 'invalid_request',
        expectedErrorClass: V2ToolFailedError,
        expectedFailureCode: 'ToolFailed' as const,
        status: 400,
      },
      {
        code: 'invalid_evidence_locator',
        expectedErrorClass: V2ToolFailedError,
        expectedFailureCode: 'ToolFailed' as const,
        status: 422,
      },
      {
        code: 'worker_authentication_required',
        expectedErrorClass: V2AuthorizationDeniedError,
        expectedFailureCode: 'AuthorizationDenied' as const,
        status: 401,
      },
      {
        code: 'evidence_access_denied',
        expectedErrorClass: V2AuthorizationDeniedError,
        expectedFailureCode: 'AuthorizationDenied' as const,
        status: 403,
      },
      {
        code: 'stale_run_input',
        expectedErrorClass: V2StaleInputError,
        expectedFailureCode: 'StaleInput' as const,
        status: 409,
      },
    ]

    let activeCase: { code: string; status: number } = toolCases[0]!
    const server = await startControlledServer(() => ({
      contentType: 'application/problem+json',
      headers: activeCase.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : undefined,
      status: activeCase.status,
      body: {
        type: 'about:blank',
        code: activeCase.code,
        detail: `internal secret ${SECRET_BEARER_TOKEN}`,
        status: activeCase.status,
        title: 'Problem',
      },
    }))
    activeServers.push(server)

    const client = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: server.origin,
    })
    const collector = createV2ToolCallCollector()
    const tool = createReadBriefEvidenceTool({ client, onToolCall: collector.onToolCall })
    const requestContext = createV2CommissionRequestContext(VALIDATED_INVOCATION)

    for (const testCase of toolCases) {
      activeCase = testCase
      let caught: unknown
      try {
        await tool.execute!(
          { locator: { kind: 'Field', pointer: '/attachments/0/claimToken' } },
          { requestContext },
        )
      } catch (err) {
        caught = err
      }

      expect(caught).toBeInstanceOf(testCase.expectedErrorClass)
      const failure = mapBriefEvidenceErrorToFailure(caught)
      expect(failure.code).toBe(testCase.expectedFailureCode)
      expect(failure.retryDelta).toBe(0)

      const failedEvent = toV2AnalysisFailedEvent(TRUSTED_CONTEXT, failure)
      expect(v2Validators.validateFailedEvent(failedEvent)).toBe(true)
      expect(Object.keys(failedEvent.payload).sort()).toEqual(['code', 'retryable', 'safeMessage'])
      expect(JSON.stringify(failedEvent)).not.toContain(SECRET_BEARER_TOKEN)
    }

    // Verify safe Failed/NoResult tool-call recording without raw args or secrets.
    const records = collector.getRecords()
    expect(records).toHaveLength(toolCases.length)
    for (const record of records) {
      expect(record).toMatchObject({
        origin: 'Model',
        status: 'Failed',
        summary: { kind: 'NoResult' },
        tool: 'readBriefEvidence',
        warnings: [],
      })
      const toolEvent = toV2ToolCallRecordedEvent(TRUSTED_CONTEXT, record)
      expect(v2Validators.validateToolEvent(toolEvent)).toBe(true)
      const serialized = JSON.stringify(toolEvent)
      expect(serialized).not.toContain('/attachments/0/claimToken')
      expect(serialized).not.toContain(SECRET_BEARER_TOKEN)
    }

    // Drive retry-budget accounting directly from the actual thrown 503 error's classification:
    // if 503 were ever misclassified as Retryable, this test fails and would mutate the ledger.
    activeCase = { code: 'service_unavailable', status: 503 }
    let caught503: unknown
    try {
      await tool.execute!(
        { locator: { kind: 'Field', pointer: '/preferredDeadline' } },
        { requestContext },
      )
    } catch (err) {
      caught503 = err
    }
    expect(caught503).toBeInstanceOf(V2InputUnavailableError)
    const classification503 = classifyInferenceFailure(caught503)
    expect(classification503.kind).toBe('NonRetryable')

    const priorLedger = validateRetryBudgetLedger(
      CONFORMANCE.replayAndRetryBudgetScenario.ledgers.one,
    )
    const row: RetryBudgetRow = {
      active_attempt_id: null,
      active_operation_id: '90000000-0000-4000-8000-000000000204',
      command_id: priorLedger.commandId,
      commission_id: TRUSTED_CONTEXT.input.commissionId,
      last_failure_reason: 'Timeout',
      ledger: priorLedger,
      recorded_outcome: null,
      recorded_outcome_command_id: null,
      run_id: priorLedger.runId,
      status: 'Active',
      terminal_failure_code: null,
      workspace_id: TRUSTED_CONTEXT.input.workspaceId,
      operations: [
        {
          commandId: priorLedger.commandId,
          deliveryAttempt: 1,
          kind: 'Step',
          operationId: '90000000-0000-4000-8000-000000000204',
          status: 'Dispatched',
          stepKey: 'step:0',
        },
      ],
    }
    const outcomeFor503 =
      classification503.kind === 'Retryable'
        ? ({ kind: 'RetryableFailure', reason: classification503.reason } as const)
        : ({ kind: 'NonInferenceFailure' } as const)
    const updateAfter503 = buildOutcomeUpdate(
      row,
      priorLedger.commandId,
      priorLedger,
      row.operations as never,
      { operationId: '90000000-0000-4000-8000-000000000204' },
      outcomeFor503,
    )
    const validatedLedgerAfter503 = validateRetryBudgetLedger(updateAfter503.ledger)
    expect(validatedLedgerAfter503).toEqual(priorLedger)
    expect(validatedLedgerAfter503.extraAttempts).toHaveLength(1)
    expect(updateAfter503.status).toBe('Active')

    const failed503Event = toV2AnalysisFailedEvent(
      TRUSTED_CONTEXT,
      mapBriefEvidenceErrorToFailure(caught503),
    )
    expect(v2Validators.validateFailedEvent(failed503Event)).toBe(true)

    // Verify configurable ToolFailed mapping for unrecovered 503.
    const toolFailedClient = createBriefEvidenceClient({
      allowInsecureLoopbackHttp: true,
      bearerToken: SECRET_BEARER_TOKEN,
      internalOrigin: server.origin,
      unavailableFailureCode: 'ToolFailed',
    })
    const toolWithToolFailed503 = createReadBriefEvidenceTool({ client: toolFailedClient })
    let err503ToolFailed: unknown
    try {
      await toolWithToolFailed503.execute!(
        { locator: { kind: 'Field', pointer: '/preferredDeadline' } },
        { requestContext },
      )
    } catch (err) {
      err503ToolFailed = err
    }
    expect(err503ToolFailed).toBeInstanceOf(V2ToolFailedError)
    expect(classifyInferenceFailure(err503ToolFailed).kind).toBe('NonRetryable')
    expect(classifyWorkerError(err503ToolFailed).retryable).toBe(false)
  })
})
