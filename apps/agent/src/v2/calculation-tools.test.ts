import type { AddressInfo } from 'node:net'

import type { RetryBudgetLedger } from '../contracts/messages.ts'
import type { Content, Model } from '../mastra/agents/model-adapter/test-fixtures.ts'
import type { RetryBudgetRow, RunRetryBudget } from '../queue/retry-budget/types.ts'
import type {
  AuthorizedQuoteCalculationResult,
  AuthorizedScheduleCalculationResult,
  CalculateRunQuoteInput,
  CalculateRunScheduleInput,
} from './calculation-schemas.ts'
import type { InternalQuoteCalculationRequest } from './quote-calculation-client.ts'
import type { InternalScheduleCalculationRequest } from './schedule-calculation-client.ts'
import type { V2CommissionToolCallRecordedEvent } from './tool-runtime.ts'
import type {
  ActiveV2Environment,
  AnalyzeCommissionV2Command,
  LeasedV2CommandRow,
  RunInput,
  V2CommissionRequestContextValues,
} from './types.ts'

import { Agent } from '@mastra/core/agent'
import { RequestContext } from '@mastra/core/request-context'
import { isValidationError } from '@mastra/core/tools'
import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import { generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, request as httpsRequest } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'

import { validateRetryBudgetLedger } from '../contracts/messages.ts'
import { classifyInferenceFailure, classifyWorkerError } from '../errors/classification.ts'
import { buildOutcomeUpdate } from '../queue/retry-budget/transitions.ts'
import { resolveV2WorkerTools } from '../worker/v2-commission-worker.ts'
import {
  buildV2AnalysisOutcomeResult,
  buildV2FailureOutcome,
  buildV2ToolEvents,
  classifyV2Failure,
} from '../worker/v2-outcomes.ts'
import { createBriefEvidenceClient } from './brief-evidence-client.ts'
import { createReadBriefEvidenceTool } from './brief-evidence-tool.ts'
import { isValidCalendarDate } from './calculation-schemas.ts'
import {
  CALCULATE_RUN_QUOTE_TOOL_ID,
  CALCULATE_RUN_SCHEDULE_TOOL_ID,
  createCalculateRunQuoteTool,
  createCalculateRunScheduleTool,
} from './calculation-tools.ts'
import { validateV2Event } from './events.ts'
import { mapInternalV2ErrorToFailure } from './internal-http.ts'
import { assertValidV2Invocation } from './invocation.ts'
import { createV2MastraModelAdapter } from './model-adapter.ts'
import {
  createQuoteCalculationClient,
  QUOTE_CALCULATION_ENDPOINT_PATH,
  QUOTE_CALCULATION_UNPROCESSABLE_CODES,
} from './quote-calculation-client.ts'
import {
  createV2CommissionRequestContext,
  readV2CommissionRequestContext,
  v2CommissionRequestContextSchema,
} from './request-context.ts'
import {
  createScheduleCalculationClient,
  SCHEDULE_CALCULATION_ENDPOINT_PATH,
  SCHEDULE_CALCULATION_UNPROCESSABLE_CODES,
} from './schedule-calculation-client.ts'
import {
  createV2ToolCallCollector,
  runWithV2ToolCallObserver,
  toV2AnalysisFailedEvent,
  toV2ToolCallRecordedEvent,
} from './tool-runtime.ts'
import {
  V2AuthorizationDeniedError,
  V2InputUnavailableError,
  V2StaleInputError,
  V2ToolFailedError,
} from './types.ts'

interface ExampleEntry<T = Record<string, unknown>> {
  name: string
  schema: string
  valid: boolean
  value: T
}

const INTERNAL_EXAMPLES = JSON.parse(
  readFileSync(
    new URL('../../../../contracts/http/internal/v2/examples.json', import.meta.url),
    'utf8',
  ),
) as ExampleEntry[]

const PUBLIC_V2_EXAMPLES = JSON.parse(
  readFileSync(new URL('../../../../contracts/http/v2/examples.json', import.meta.url), 'utf8'),
) as ExampleEntry[]

const HANDOFF_EXAMPLE = JSON.parse(
  readFileSync(
    new URL('../../../../contracts/handoff/v2/example-handoff.json', import.meta.url),
    'utf8',
  ),
) as {
  activeEnvironment: { deployment: string; fixtureGeneration: number }
  briefEvidenceReads: Array<{ request: { locator: unknown }; response: unknown }>
  command: AnalyzeCommissionV2Command
  queueMetadata: { commandRow: Omit<LeasedV2CommandRow, 'lease'> }
}

const CONFORMANCE = JSON.parse(
  readFileSync(
    new URL('../../../../contracts/handoff/v2/conformance-cases.json', import.meta.url),
    'utf8',
  ),
) as {
  activeEnvironment: { deployment: string; fixtureGeneration: number }
  invocations: {
    replyLinked: {
      command: AnalyzeCommissionV2Command
      queueMetadata: Omit<LeasedV2CommandRow, 'lease'>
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

function getExample<T>(list: ExampleEntry[], name: string): T {
  const entry = list.find(item => item.name === name)
  if (!entry) {
    throw new Error(`Missing canonical example: ${name}`)
  }
  return structuredClone(entry.value) as T
}

function derLength(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length])
  const bytes: number[] = []
  let value = length
  while (value > 0) {
    bytes.unshift(value & 0xff)
    value >>= 8
  }
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

function derNode(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content])
}

function derSequence(...parts: Buffer[]): Buffer {
  return derNode(0x30, Buffer.concat(parts))
}

function derSet(...parts: Buffer[]): Buffer {
  return derNode(0x31, Buffer.concat(parts))
}

function derOid(oid: string): Buffer {
  const arcs = oid.split('.').map(Number)
  const bytes = [arcs[0]! * 40 + arcs[1]!]
  for (const arc of arcs.slice(2)) {
    const encoded = [arc & 0x7f]
    let rest = arc >>> 7
    while (rest > 0) {
      encoded.unshift((rest & 0x7f) | 0x80)
      rest >>>= 7
    }
    bytes.push(...encoded)
  }
  return derNode(0x06, Buffer.from(bytes))
}

function createLoopbackTlsCertificate(): { key: Buffer; cert: Buffer } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const spki = publicKey.export({ type: 'spki', format: 'der' })
  const sigAlg = derSequence(derOid('1.2.840.10045.4.3.2'))
  const commonName = derSequence(
    derSet(derSequence(derOid('2.5.4.3'), derNode(0x0c, Buffer.from('127.0.0.1', 'utf8')))),
  )
  const validity = derSequence(
    derNode(0x17, Buffer.from('200101000000Z', 'ascii')),
    derNode(0x17, Buffer.from('350101000000Z', 'ascii')),
  )
  const basicConstraints = derSequence(
    derOid('2.5.29.19'),
    derNode(0x01, Buffer.from([0xff])),
    derNode(0x04, derSequence(derNode(0x01, Buffer.from([0xff])))),
  )
  const sanValue = derSequence(
    derNode(0x82, Buffer.from('localhost', 'ascii')),
    derNode(0x87, Buffer.from([127, 0, 0, 1])),
  )
  const subjectAltName = derSequence(derOid('2.5.29.17'), derNode(0x04, sanValue))
  const tbs = derSequence(
    derNode(0xa0, derNode(0x02, Buffer.from([0x02]))),
    derNode(0x02, Buffer.from([0x01])),
    sigAlg,
    commonName,
    validity,
    commonName,
    spki,
    derNode(0xa3, derSequence(basicConstraints, subjectAltName)),
  )
  const signature = sign('sha256', tbs, privateKey)
  const certDer = derSequence(
    tbs,
    sigAlg,
    derNode(0x03, Buffer.concat([Buffer.from([0x00]), signature])),
  )
  const certPem = [
    '-----BEGIN CERTIFICATE-----',
    ...(certDer.toString('base64').match(/.{1,64}/g) ?? []),
    '-----END CERTIFICATE-----',
    '',
  ].join('\n')
  return {
    key: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })),
    cert: Buffer.from(certPem, 'utf8'),
  }
}

const LOOPBACK_TLS = createLoopbackTlsCertificate()
const SECRET_BEARER_TOKEN = 'env-secret-worker-calc-token-7d3a91'
const FOREIGN_ID = '20000000-0000-4000-8000-000000000999'
const BOUND_BRIEF_ID = '20000000-0000-4000-8000-000000000104'
const NOW = new Date('2026-12-28T03:00:00Z')
const LIVE_LEASE = {
  attempt: 1,
  claimedBy: 'agent-worker-calc-01',
  isLive: true,
  leaseExpiresAt: new Date('2026-12-28T03:05:00Z'),
} as const

interface CapturedRequest {
  authorization: string | undefined
  bodyText: string
  cookie: string | undefined
  method: string | undefined
  url: string | undefined
}

interface ControlledReply {
  body: unknown
  contentType?: string
  headers?: Record<string, string>
  status: number
}

const activeServers: Array<{ close: () => Promise<void> }> = []

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop()
    if (server) await server.close()
  }
})

function createPinnedHttpsFetch(ca: Buffer): typeof globalThis.fetch {
  return (input, init) =>
    new Promise((resolve, reject) => {
      const target =
        input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)
      const headers = new Headers(init?.headers)
      const reqHeaders: Record<string, string> = {}
      headers.forEach((value, key) => {
        reqHeaders[key] = value
      })
      const req = httpsRequest(
        target,
        {
          ca,
          headers: reqHeaders,
          method: init?.method ?? 'GET',
          rejectUnauthorized: true,
          signal: init?.signal ?? undefined,
        },
        res => {
          const status = res.statusCode ?? 500
          if (init?.redirect === 'error' && status >= 300 && status < 400) {
            res.resume()
            reject(new TypeError('Redirect refused'))
            return
          }
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => {
            const responseHeaders = new Headers()
            for (const [key, value] of Object.entries(res.headers)) {
              if (Array.isArray(value)) {
                for (const item of value) responseHeaders.append(key, item)
              } else if (value !== undefined) {
                responseHeaders.set(key, value)
              }
            }
            const body = status === 204 || status === 304 ? null : Buffer.concat(chunks)
            resolve(new Response(body, { headers: responseHeaders, status }))
          })
        },
      )
      req.on('error', reject)
      if (init?.body !== undefined && init.body !== null) {
        req.write(typeof init.body === 'string' ? init.body : String(init.body))
      }
      req.end()
    })
}

async function startControlledHttpsServer(handler: (req: CapturedRequest) => ControlledReply) {
  const captured: CapturedRequest[] = []
  const server = createServer({ key: LOOPBACK_TLS.key, cert: LOOPBACK_TLS.cert }, (req, res) => {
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
  const handle = {
    captured,
    fetch: createPinnedHttpsFetch(LOOPBACK_TLS.cert),
    origin: `https://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve()))),
  }
  activeServers.push(handle)
  return handle
}

function makeBoundRunInput(base: RunInput, overrides: Partial<RunInput> = {}): RunInput {
  const briefVersion = overrides.briefVersion ?? base.briefVersion
  const hasBrief = base.selectedSources.some(source => source.kind === 'Brief')
  const selectedSources = overrides.selectedSources
    ? overrides.selectedSources
    : hasBrief
      ? base.selectedSources
      : [
          { id: BOUND_BRIEF_ID, kind: 'Brief' as const, revision: briefVersion },
          ...base.selectedSources,
        ]
  return {
    ...base,
    ...overrides,
    briefVersion,
    selectedSources,
  }
}

function makeValidatedInvocation(
  input: RunInput,
  commandId = '10000000-0000-4000-8000-000000000101',
  deployment = 'competition-wib-01',
  fixtureGeneration = 1,
) {
  const command: AnalyzeCommissionV2Command = { commandId, input, schemaVersion: 2 }
  const row: LeasedV2CommandRow = {
    id: commandId,
    commandType: 'AnalyzeCommission',
    commissionId: input.commissionId,
    deployment,
    fixtureGeneration,
    lease: LIVE_LEASE,
    persistedMode: 'CommissionAgent',
    runId: input.runId,
    schemaVersion: 2,
    workspaceId: input.workspaceId,
  }
  const activeEnvironment: ActiveV2Environment = { deployment, fixtureGeneration, now: NOW }
  return assertValidV2Invocation(row, command, activeEnvironment)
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
    'CommissionAnalysisCompleted.schema.json',
  ]) {
    const schema = JSON.parse(readFileSync(new URL(file, schemaDir), 'utf8')) as Record<
      string,
      unknown
    >
    ajv.addSchema(schema, file)
  }
  return {
    validateCompletedEvent: ajv.getSchema('CommissionAnalysisCompleted.schema.json')!,
    validateFailedEvent: ajv.getSchema('CommissionAnalysisFailed.schema.json')!,
    validateToolEvent: ajv.getSchema('CommissionToolCallRecorded.schema.json')!,
  }
}

const v2Validators = createV2MessagingValidators()

const CANONICAL_QUOTE_REQ = getExample<InternalQuoteCalculationRequest>(
  INTERNAL_EXAMPLES,
  'Valid InternalQuoteCalculationRequest with linked answer and standalone selection',
)
const CANONICAL_QUOTE_EMPTY_REQ = getExample<InternalQuoteCalculationRequest>(
  INTERNAL_EXAMPLES,
  'Valid InternalQuoteCalculationRequest with empty answers and selections',
)
const CANONICAL_QUOTE_RESULT = getExample<AuthorizedQuoteCalculationResult>(
  INTERNAL_EXAMPLES,
  'Valid AuthorizedQuoteCalculationResult with pending policy suggestion and undocumented condition',
)
const CANONICAL_QUOTE_ROUNDING_RESULT = getExample<AuthorizedQuoteCalculationResult>(
  INTERNAL_EXAMPLES,
  'Valid AuthorizedQuoteCalculationResult with half-unit rounding IDR 50005 at 1000 bps qty 2 totaling 60007',
)
const CANONICAL_QUOTE_AFTER_CONFIRM_RESULT = getExample<AuthorizedQuoteCalculationResult>(
  PUBLIC_V2_EXAMPLES,
  'Valid AuthorizedQuoteCalculationResult revision 3 after Designer confirms custom item',
)

const CANONICAL_SCHEDULE_REQ = getExample<InternalScheduleCalculationRequest>(
  INTERNAL_EXAMPLES,
  'Valid InternalScheduleCalculationRequest with explicit delivery date and quoteRef',
)
const CANONICAL_SCHEDULE_MINIMAL_REQ = getExample<InternalScheduleCalculationRequest>(
  INTERNAL_EXAMPLES,
  'Valid InternalScheduleCalculationRequest omitting optional delivery date and quoteRef',
)
const CANONICAL_SCHEDULE_OVER_CAPACITY = getExample<AuthorizedScheduleCalculationResult>(
  INTERNAL_EXAMPLES,
  'Valid redacted AuthorizedScheduleCalculationResult returned to worker with peak 3 and three alternatives',
)
const CANONICAL_SCHEDULE_WITHIN_CAPACITY = getExample<AuthorizedScheduleCalculationResult>(
  PUBLIC_V2_EXAMPLES,
  'Valid AuthorizedScheduleCalculationResult within_capacity at soft limit 2 with three sequential Projects',
)
const CANONICAL_SCHEDULE_NO_ALT = getExample<AuthorizedScheduleCalculationResult>(
  PUBLIC_V2_EXAMPLES,
  'Valid AuthorizedScheduleCalculationResult over_capacity with no feasible alternative in 90-day window',
)
const CANONICAL_SCHEDULE_WARNINGS_DISABLED = getExample<AuthorizedScheduleCalculationResult>(
  PUBLIC_V2_EXAMPLES,
  'Valid AuthorizedScheduleCalculationResult with warnings disabled (softLimit null)',
)

const QUOTE_INVOCATION = makeValidatedInvocation(makeBoundRunInput(CANONICAL_QUOTE_REQ.input))
const QUOTE_CONTEXT = readV2CommissionRequestContext(
  createV2CommissionRequestContext(QUOTE_INVOCATION),
)
const QUOTE_REV4_INVOCATION = makeValidatedInvocation(
  makeBoundRunInput(CANONICAL_QUOTE_EMPTY_REQ.input),
)
const QUOTE_REV4_CONTEXT = readV2CommissionRequestContext(
  createV2CommissionRequestContext(QUOTE_REV4_INVOCATION),
)
const SCHEDULE_INVOCATION = makeValidatedInvocation(
  makeBoundRunInput(CANONICAL_SCHEDULE_REQ.input, { draftRevision: 2 }),
)
const SCHEDULE_CONTEXT = readV2CommissionRequestContext(
  createV2CommissionRequestContext(SCHEDULE_INVOCATION),
)

async function captureError(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
    return undefined
  } catch (err) {
    return err
  }
}

function makeRawRequestContext(
  base: V2CommissionRequestContextValues,
  overrides: Record<string, unknown>,
) {
  const ctx = new RequestContext()
  const values: Record<string, unknown> = {
    boundBriefId: base.boundBriefId,
    commandId: base.commandId,
    input: base.input,
    mode: 'CommissionAgent',
    schemaVersion: 2,
    ...overrides,
  }
  for (const [key, value] of Object.entries(values)) ctx.set(key, value)
  return ctx
}

function createInMemoryRetryBudget(commandId: string, runId: string) {
  let extraAttempts = 0
  const authorizedOperations: string[] = []
  let status: 'Active' | 'Blocked' | 'Exhausted' | 'Terminal' = 'Active'
  const ledger: RetryBudgetLedger = {
    commandId,
    extraAttempts: [],
    runId,
    schemaVersion: 2,
  }
  const budget: RunRetryBudget = {
    async authorizeDispatch(request) {
      const isExtraAttempt = 'reason' in request
      if (isExtraAttempt) {
        extraAttempts += 1
        ledger.extraAttempts.push({
          attemptId: `80000000-0000-4000-8000-00000000000${extraAttempts}`,
          operationId: request.operationId,
          origin: request.origin,
          reason: request.reason,
        })
      }
      const operationId = `90000000-0000-4000-8000-00000000001${authorizedOperations.length + 1}`
      authorizedOperations.push(operationId)
      return {
        isExtraAttempt,
        kind: 'Authorized',
        ledger: structuredClone(ledger),
        operationId,
        ...(isExtraAttempt ? { origin: request.origin, reason: request.reason } : {}),
      }
    },
    async inspect() {
      return {
        extraAttemptsUsed: extraAttempts,
        lastFailureReason: null,
        ledger: structuredClone(ledger),
        operations: [],
        recordedOutcome: null,
        recordedOutcomeCommandId: null,
        remainingExtraAttempts: Math.max(0, 2 - extraAttempts),
        status,
        terminalFailureCode: null,
      }
    },
    async recordOutcome(_token, outcome) {
      if (outcome.kind === 'BlockedFailure') status = 'Blocked'
      if (outcome.kind === 'Succeeded') status = 'Terminal'
      return { ledger: structuredClone(ledger), recorded: true, status }
    },
  }
  return {
    authorizedOperations,
    budget,
    getExtraAttempts: () => extraAttempts,
    getLedger: () => structuredClone(ledger),
  }
}

function makeControlledModel(
  produce: (
    callIndex: number,
    options: Parameters<Model['doGenerate']>[0],
  ) => {
    content: Content
    finishReason: 'tool-calls' | 'stop'
  },
) {
  const incoming: Parameters<Model['doGenerate']>[0][] = []
  const model: Model = {
    modelId: 'calc-tools-test',
    provider: 'local',
    specificationVersion: 'v3',
    supportedUrls: {},
    async doGenerate(options) {
      incoming.push(options)
      const produced = produce(incoming.length, options)
      return {
        content: produced.content,
        finishReason: { raw: undefined, unified: produced.finishReason },
        warnings: [],
        usage: {
          inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
          outputTokens: { reasoning: 0, text: 1, total: 1 },
        },
      }
    },
    async doStream() {
      throw new Error('Controlled provider only supports generate')
    },
  }
  return { incoming, model }
}

function createRealTestAgent(model: Model, tools?: Record<string, unknown>) {
  return new Agent({
    id: 'calc-tools-test-agent',
    name: 'Calculation tools test agent',
    errorProcessorDefaults: false,
    instructions: 'Use scoped Go tools only.',
    maxProcessorRetries: 0,
    maxRetries: 0,
    model,
    requestContextSchema: v2CommissionRequestContextSchema,
    ...(tools ? { tools: tools as never } : {}),
  })
}

function makeQuoteInput(request: InternalQuoteCalculationRequest): CalculateRunQuoteInput {
  return {
    answers: request.answers,
    ...(request.intendedUse !== undefined ? { intendedUse: request.intendedUse } : {}),
    selections: request.selections,
  }
}

function makeScheduleInput(request: InternalScheduleCalculationRequest): CalculateRunScheduleInput {
  return {
    estimatedTurnaroundWorkingDays: request.estimatedTurnaroundWorkingDays,
    projectionOrigin: 'proposed_start',
    ...(request.proposedDeliveryDate !== undefined
      ? { proposedDeliveryDate: request.proposedDeliveryDate }
      : {}),
    proposedStartDate: request.proposedStartDate,
    ...(request.quoteRef !== undefined ? { quoteRef: request.quoteRef } : {}),
  }
}

describe('Quote and Schedule clients transport and credential policy over private HTTPS', () => {
  it('enforces bare HTTPS origins and rejects insecure HTTP, public proxy paths, embedded credentials, query strings, and redirects', async () => {
    const server = await startControlledHttpsServer(() => ({
      body: {},
      headers: { Location: 'https://other.example/leak' },
      status: 302,
    }))

    for (const createClient of [createQuoteCalculationClient, createScheduleCalculationClient]) {
      expect(() =>
        createClient({
          bearerToken: SECRET_BEARER_TOKEN,
          internalOrigin: 'http://api.internal.beresin.example',
        }),
      ).toThrow(/https/i)

      for (const badOrigin of [
        'https://api.internal.beresin.example/api/v1',
        'https://api.internal.beresin.example/api/v2',
        'https://api.internal.beresin.example/internal/v2',
        'https://user:pass@api.internal.beresin.example',
        'https://api.internal.beresin.example?token=abc',
        'https://api.internal.beresin.example#frag',
      ]) {
        expect(() =>
          createClient({
            bearerToken: SECRET_BEARER_TOKEN,
            internalOrigin: badOrigin,
          }),
        ).toThrow()
      }

      for (const badToken of ['', '   ', 'secret with space', 'secret\r\nX-Evil: 1']) {
        const thrown = await captureError(async () =>
          createClient({
            bearerToken: badToken,
            internalOrigin: 'https://api.internal.beresin.example',
          }),
        )
        expect(thrown).toBeInstanceOf(Error)
        expect(String(thrown)).not.toContain('secret')
      }
    }

    const quoteClient = createQuoteCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })
    const scheduleClient = createScheduleCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })

    const quoteErr = await captureError(() =>
      quoteClient.calculateRunQuote(QUOTE_CONTEXT, makeQuoteInput(CANONICAL_QUOTE_REQ)),
    )
    const scheduleErr = await captureError(() =>
      scheduleClient.calculateRunSchedule(
        SCHEDULE_CONTEXT,
        makeScheduleInput(CANONICAL_SCHEDULE_REQ),
      ),
    )
    expect(quoteErr).toBeInstanceOf(V2InputUnavailableError)
    expect(scheduleErr).toBeInstanceOf(V2InputUnavailableError)
    expect(server.captured).toHaveLength(2)
  })

  it('fails closed with V2AuthorizationDeniedError and 0 retries when dynamic bearerToken throws or returns malformed credentials', async () => {
    const server = await startControlledHttpsServer(() => ({ body: {}, status: 200 }))
    const secretMarker = 'vault-secret-99221'
    const badProviders: Array<() => string> = [
      () => {
        throw Object.assign(new Error(`vault timeout ${secretMarker}`), { code: 'ETIMEDOUT' })
      },
      () => '   ',
      () => `${secretMarker}\r\nX-Bad: 1`,
    ]

    for (const bearerToken of badProviders) {
      const quoteClient = createQuoteCalculationClient({
        bearerToken,
        fetch: server.fetch,
        internalOrigin: server.origin,
      })
      const scheduleClient = createScheduleCalculationClient({
        bearerToken,
        fetch: server.fetch,
        internalOrigin: server.origin,
      })
      for (const err of [
        await captureError(() =>
          quoteClient.calculateRunQuote(QUOTE_CONTEXT, makeQuoteInput(CANONICAL_QUOTE_REQ)),
        ),
        await captureError(() =>
          scheduleClient.calculateRunSchedule(
            SCHEDULE_CONTEXT,
            makeScheduleInput(CANONICAL_SCHEDULE_REQ),
          ),
        ),
      ]) {
        expect(err).toBeInstanceOf(V2AuthorizationDeniedError)
        expect(classifyInferenceFailure(err)).toMatchObject({
          kind: 'Blocked',
          reason: 'AuthorizationDenied',
        })
        expect(classifyWorkerError(err).retryable).toBe(false)
        expect(`${String(err)} ${JSON.stringify(err)}`).not.toContain(secretMarker)
      }
    }
    expect(server.captured).toHaveLength(0)
  })
})

describe('canonical Quote and Schedule wire exchanges over controlled private HTTPS', () => {
  it('exchanges canonical Quote requests and responses with header-only Bearer auth and ordered reply-linked RunInput', async () => {
    const responses = [
      CANONICAL_QUOTE_RESULT,
      CANONICAL_QUOTE_ROUNDING_RESULT,
      CANONICAL_QUOTE_AFTER_CONFIRM_RESULT,
    ]
    let call = 0
    const server = await startControlledHttpsServer(() => {
      const body = responses[call]!
      call += 1
      return { body, status: 200 }
    })
    const client = createQuoteCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })

    const first = await client.calculateRunQuote(QUOTE_CONTEXT, makeQuoteInput(CANONICAL_QUOTE_REQ))
    const second = await client.calculateRunQuote(
      QUOTE_REV4_CONTEXT,
      makeQuoteInput(CANONICAL_QUOTE_EMPTY_REQ),
    )
    const third = await client.calculateRunQuote(QUOTE_CONTEXT, makeQuoteInput(CANONICAL_QUOTE_REQ))

    expect(first).toEqual(CANONICAL_QUOTE_RESULT)
    expect(second.totalAmount).toEqual({ amount: 60007, currency: 'IDR' })
    expect(second.addOnLines[0]?.resolvedUnitAmount).toEqual({ amount: 5001, currency: 'IDR' })
    expect(third.customItems).toHaveLength(1)
    expect(server.captured[0]).toMatchObject({
      authorization: `Bearer ${SECRET_BEARER_TOKEN}`,
      cookie: undefined,
      method: 'POST',
      url: QUOTE_CALCULATION_ENDPOINT_PATH,
    })
    expect(server.captured[0]!.bodyText).not.toContain(SECRET_BEARER_TOKEN)
    expect(server.captured[0]!.bodyText).not.toContain('competition-wib-01')

    const sentFirst = JSON.parse(server.captured[0]!.bodyText) as InternalQuoteCalculationRequest
    expect(sentFirst).toEqual({
      ...CANONICAL_QUOTE_REQ,
      input: QUOTE_CONTEXT.input,
    })

    // Verify reply-linked RunInput array order is preserved verbatim.
    const replyInvocation = assertValidV2Invocation(
      { ...CONFORMANCE.invocations.replyLinked.queueMetadata, lease: LIVE_LEASE },
      CONFORMANCE.invocations.replyLinked.command,
      {
        deployment: CONFORMANCE.activeEnvironment.deployment,
        fixtureGeneration: CONFORMANCE.activeEnvironment.fixtureGeneration,
        now: NOW,
      },
    )
    const replyCtx = readV2CommissionRequestContext(
      createV2CommissionRequestContext(replyInvocation),
    )
    const replyServer = await startControlledHttpsServer(() => ({
      status: 200,
      body: {
        ...CANONICAL_QUOTE_ROUNDING_RESULT,
        commissionId: replyCtx.input.commissionId,
        serviceId: replyCtx.input.serviceId,
        serviceRevision: replyCtx.input.serviceRevision,
      },
    }))
    const replyClient = createQuoteCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: replyServer.fetch,
      internalOrigin: replyServer.origin,
    })
    await replyClient.calculateRunQuote(replyCtx, { answers: [], selections: [] })
    const sentReply = JSON.parse(
      replyServer.captured[0]!.bodyText,
    ) as InternalQuoteCalculationRequest
    expect(sentReply.input.replies).toEqual(replyCtx.input.replies)
    expect(sentReply.input.instructionRefs).toEqual(replyCtx.input.instructionRefs)
    expect(sentReply.input.selectedSources).toEqual(replyCtx.input.selectedSources)
  })

  it('exchanges canonical Schedule requests and responses including within_capacity, over_capacity, no_feasible_alternative_in_window, and warnings_disabled', async () => {
    const server = await startControlledHttpsServer(req => {
      const parsed = JSON.parse(req.bodyText) as InternalScheduleCalculationRequest
      if (parsed.proposedDeliveryDate === '2027-01-08' && parsed.quoteRef) {
        return {
          body: req.url?.includes('schedule') ? CANONICAL_SCHEDULE_OVER_CAPACITY : {},
          status: 200,
        }
      }
      if (parsed.estimatedTurnaroundWorkingDays === 2) {
        return { body: CANONICAL_SCHEDULE_NO_ALT, status: 200 }
      }
      return { body: CANONICAL_SCHEDULE_WARNINGS_DISABLED, status: 200 }
    })
    const client = createScheduleCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })

    const overCap = await client.calculateRunSchedule(
      SCHEDULE_CONTEXT,
      makeScheduleInput(CANONICAL_SCHEDULE_REQ),
    )
    expect(overCap).toEqual(CANONICAL_SCHEDULE_OVER_CAPACITY)
    expect(server.captured[0]).toMatchObject({
      authorization: `Bearer ${SECRET_BEARER_TOKEN}`,
      cookie: undefined,
      method: 'POST',
      url: SCHEDULE_CALCULATION_ENDPOINT_PATH,
    })
    const sentOverCap = JSON.parse(
      server.captured[0]!.bodyText,
    ) as InternalScheduleCalculationRequest
    expect(sentOverCap).toEqual({
      ...CANONICAL_SCHEDULE_REQ,
      input: SCHEDULE_CONTEXT.input,
    })

    const noAlt = await client.calculateRunSchedule(SCHEDULE_CONTEXT, {
      estimatedTurnaroundWorkingDays: 2,
      proposedStartDate: '2027-01-04',
    })
    expect(noAlt.alternatives.outcome).toBe('no_feasible_alternative_in_window')
    expect(noAlt.dates.earliestFeasibleDeliveryDate).toBeNull()

    const disabledServer = await startControlledHttpsServer(() => ({
      body: CANONICAL_SCHEDULE_WARNINGS_DISABLED,
      status: 200,
    }))
    const disabledClient = createScheduleCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: disabledServer.fetch,
      internalOrigin: disabledServer.origin,
    })
    const disabled = await disabledClient.calculateRunSchedule(SCHEDULE_CONTEXT, {
      estimatedTurnaroundWorkingDays: 2,
      proposedStartDate: '2027-01-04',
    })
    expect(disabled.capacity.riskState).toBe('warnings_disabled')
    expect(disabled.capacity.softLimit).toBeNull()

    const withinServer = await startControlledHttpsServer(() => ({
      body: CANONICAL_SCHEDULE_WITHIN_CAPACITY,
      status: 200,
    }))
    const withinClient = createScheduleCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: withinServer.fetch,
      internalOrigin: withinServer.origin,
    })
    const within = await withinClient.calculateRunSchedule(
      SCHEDULE_CONTEXT,
      makeScheduleInput(CANONICAL_SCHEDULE_REQ),
    )
    expect(within.capacity.riskState).toBe('within_capacity')
    expect(within.capacity.peakCount).toBe(2)
  })

  it('preserves ordered reply-linked RunInput on Schedule calls and omits optional delivery date and quoteRef when absent', async () => {
    const replyInvocation = assertValidV2Invocation(
      { ...CONFORMANCE.invocations.replyLinked.queueMetadata, lease: LIVE_LEASE },
      CONFORMANCE.invocations.replyLinked.command,
      {
        deployment: CONFORMANCE.activeEnvironment.deployment,
        fixtureGeneration: CONFORMANCE.activeEnvironment.fixtureGeneration,
        now: NOW,
      },
    )
    const replyCtx = readV2CommissionRequestContext(
      createV2CommissionRequestContext(replyInvocation),
    )
    const server = await startControlledHttpsServer(() => ({
      status: 200,
      body: {
        ...CANONICAL_SCHEDULE_NO_ALT,
        commissionId: replyCtx.input.commissionId,
        turnaround: {
          ...CANONICAL_SCHEDULE_NO_ALT.turnaround,
          countedWorkingDays: 5,
          estimatedTurnaroundWorkingDays: 5,
        },
      },
    }))
    const client = createScheduleCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })
    await client.calculateRunSchedule(replyCtx, makeScheduleInput(CANONICAL_SCHEDULE_MINIMAL_REQ))
    const sent = JSON.parse(server.captured[0]!.bodyText) as InternalScheduleCalculationRequest
    expect('proposedDeliveryDate' in sent).toBe(false)
    expect('quoteRef' in sent).toBe(false)
    expect(sent.input.replies).toEqual(replyCtx.input.replies)
    expect(sent.input.instructionRefs).toEqual(replyCtx.input.instructionRefs)
    expect(sent.input.selectedSources).toEqual(replyCtx.input.selectedSources)
  })

  it('preserves valid calendar dates below year 0100 while rejecting year 0000 and invalid low-year dates', async () => {
    expect(isValidCalendarDate('0001-01-01')).toBe(true)
    expect(isValidCalendarDate('0004-02-29')).toBe(true)
    expect(isValidCalendarDate('0099-01-01')).toBe(true)
    expect(isValidCalendarDate('0099-12-31')).toBe(true)
    expect(isValidCalendarDate('0100-01-01')).toBe(true)
    expect(isValidCalendarDate('0000-01-01')).toBe(false)
    expect(isValidCalendarDate('0000-02-29')).toBe(false)
    expect(isValidCalendarDate('0001-02-29')).toBe(false)
    expect(isValidCalendarDate('0100-02-29')).toBe(false)

    const server = await startControlledHttpsServer(() => ({
      body: CANONICAL_QUOTE_RESULT,
      status: 200,
    }))
    const client = createQuoteCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })
    const lowYearAnswers = [
      {
        type: 'date' as const,
        fieldId: '82000000-0000-4000-8000-000000000001',
        value: '0099-12-31',
      },
      {
        type: 'date' as const,
        fieldId: '82000000-0000-4000-8000-000000000002',
        value: '0004-02-29',
      },
    ]
    await client.calculateRunQuote(QUOTE_CONTEXT, {
      answers: lowYearAnswers,
      selections: [],
    })
    const sent = JSON.parse(server.captured[0]!.bodyText) as InternalQuoteCalculationRequest
    expect(sent.answers).toEqual(lowYearAnswers)
  })
})

describe('strict model input allowlisting before HTTP', () => {
  it('rejects forbidden Quote inputs and canonical negative request examples with sanitized ValidationError and 0 HTTP calls', async () => {
    const server = await startControlledHttpsServer(() => ({ body: {}, status: 200 }))
    const collector = createV2ToolCallCollector()
    const quoteClient = createQuoteCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })
    const quoteTool = createCalculateRunQuoteTool({
      client: quoteClient,
      onToolCall: collector.onToolCall,
    })
    const requestContext = createV2CommissionRequestContext(QUOTE_INVOCATION)
    const secret = 'injected-quote-arg-secret-1144'

    const invalidInputs: unknown[] = [
      { answers: [], customItems: [], selections: [] },
      { answers: [], selections: [], workspaceId: FOREIGN_ID },
      { answers: [], commissionId: FOREIGN_ID, selections: [] },
      { answers: [], selections: [], serviceRevision: 99 },
      { answers: [], bearerToken: secret, selections: [] },
      { answers: [], endpointUrl: `https://evil.example/${secret}`, selections: [] },
      { answers: [], confirmProposalSend: true, selections: [] },
      { answers: [], selections: [], sql: `SELECT * FROM services WHERE x='${secret}'` },
      {
        answers: [],
        selections: [
          { addOnId: '81000000-0000-4000-8000-000000000001', quantity: 1 },
          { addOnId: '81000000-0000-4000-8000-000000000001', quantity: 1 },
        ],
      },
      {
        selections: [],
        answers: [
          { type: 'date', fieldId: '82000000-0000-4000-8000-000000000001', value: '2027-02-29' },
        ],
      },
      {
        selections: [],
        answers: [
          { type: 'date', fieldId: '82000000-0000-4000-8000-000000000001', value: '0000-01-01' },
        ],
      },
      {
        selections: [],
        answers: [
          { type: 'date', fieldId: '82000000-0000-4000-8000-000000000001', value: '0001-02-29' },
        ],
      },
      {
        answers: [],
        selections: [{ addOnId: '81000000-0000-4000-8000-000000000001', quantity: 0 }],
      },
      { answers: [], intendedUse: '', selections: [] },
    ]

    for (const example of INTERNAL_EXAMPLES.filter(
      entry => !entry.valid && entry.schema === 'InternalQuoteCalculationRequest',
    )) {
      const { commandId: _c, input: _i, ...modelArgs } = example.value
      invalidInputs.push(modelArgs)
    }

    for (const badInput of invalidInputs) {
      const result = await quoteTool.execute!(badInput as never, { requestContext })
      expect(isValidationError(result)).toBe(true)
      expect(JSON.stringify(result)).not.toContain(secret)
      expect(JSON.stringify(result)).not.toContain('Provided input')
    }

    expect(server.captured).toHaveLength(0)
    expect(collector.getRecords()).toHaveLength(invalidInputs.length)
    for (const record of collector.getRecords()) {
      expect(record).toMatchObject({
        origin: 'Model',
        status: 'Failed',
        summary: { kind: 'NoResult' },
        tool: CALCULATE_RUN_QUOTE_TOOL_ID,
        warnings: [],
      })
      const event = toV2ToolCallRecordedEvent(QUOTE_CONTEXT, record)
      expect(v2Validators.validateToolEvent(event)).toBe(true)
      expect(JSON.stringify(event)).not.toContain(secret)
    }
  })

  it('rejects forbidden Schedule inputs, agreed_start, calendar overrides, and invalid dates with 0 HTTP calls', async () => {
    const server = await startControlledHttpsServer(() => ({ body: {}, status: 200 }))
    const collector = createV2ToolCallCollector()
    const scheduleClient = createScheduleCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })
    const scheduleTool = createCalculateRunScheduleTool({
      client: scheduleClient,
      onToolCall: collector.onToolCall,
    })
    const requestContext = createV2CommissionRequestContext(SCHEDULE_INVOCATION)
    const secret = 'injected-schedule-arg-secret-2255'

    const baseInput = {
      estimatedTurnaroundWorkingDays: 5,
      proposedStartDate: '2027-01-04',
    }
    const invalidInputs: unknown[] = [
      { ...baseInput, projectionOrigin: 'agreed_start' },
      { ...baseInput, replacingItemId: '91000000-0000-4000-8000-000000000001' },
      { ...baseInput, workloadItems: [] },
      { ...baseInput, workingHours: [] },
      { ...baseInput, calendarExceptions: [] },
      { ...baseInput, timeZone: 'Asia/Jakarta' },
      { ...baseInput, softLimit: 10 },
      { ...baseInput, confirmation: { confirmed: true } },
      { ...baseInput, draftRevision: 2 },
      { ...baseInput, workspaceId: FOREIGN_ID },
      { ...baseInput, bearerToken: secret },
      { ...baseInput, internalOrigin: `https://evil.example/${secret}` },
      { ...baseInput, proposedStartDate: '2027-02-29' },
      { ...baseInput, proposedStartDate: '0000-01-01' },
      { ...baseInput, proposedDeliveryDate: '2027-04-31' },
      { ...baseInput, estimatedTurnaroundWorkingDays: 0 },
      {
        ...baseInput,
        quoteRef: { id: '84000000-0000-4000-8000-000000000001', kind: 'ScheduleCalculation' },
      },
    ]

    for (const example of INTERNAL_EXAMPLES.filter(
      entry => !entry.valid && entry.schema === 'InternalScheduleCalculationRequest',
    )) {
      const { commandId: _c, input: _i, ...modelArgs } = example.value
      invalidInputs.push(modelArgs)
    }

    for (const badInput of invalidInputs) {
      const result = await scheduleTool.execute!(badInput as never, { requestContext })
      expect(isValidationError(result)).toBe(true)
      expect(JSON.stringify(result)).not.toContain(secret)
      expect(JSON.stringify(result)).not.toContain('Provided input')
    }

    expect(server.captured).toHaveLength(0)
    expect(collector.getRecords()).toHaveLength(invalidInputs.length)
    for (const record of collector.getRecords()) {
      expect(record).toMatchObject({
        origin: 'Model',
        status: 'Failed',
        summary: { kind: 'NoResult' },
        tool: CALCULATE_RUN_SCHEDULE_TOOL_ID,
        warnings: [],
      })
      expect(
        v2Validators.validateToolEvent(toV2ToolCallRecordedEvent(SCHEDULE_CONTEXT, record)),
      ).toBe(true)
    }
  })
})

describe('strict 200 contract, binding, locator, and redaction validation', () => {
  it('rejects malformed or out-of-scope Quote 200 payloads including canonical negative examples', async () => {
    const negativeExamples = [
      ...INTERNAL_EXAMPLES.filter(
        entry => !entry.valid && entry.schema === 'AuthorizedQuoteCalculationResult',
      ),
      ...PUBLIC_V2_EXAMPLES.filter(
        entry => !entry.valid && entry.schema === 'AuthorizedQuoteCalculationResult',
      ),
    ].map(entry => entry.value)

    const tamperedPayloads: unknown[] = [
      ...negativeExamples,
      'not-json',
      { ...CANONICAL_QUOTE_RESULT, quoteRef: { id: FOREIGN_ID, kind: 'QuoteCalculation' } },
      { ...CANONICAL_QUOTE_RESULT, commissionId: FOREIGN_ID },
      { ...CANONICAL_QUOTE_RESULT, serviceId: FOREIGN_ID },
      { ...CANONICAL_QUOTE_RESULT, serviceRevision: 4 },
      { ...CANONICAL_QUOTE_RESULT, addOnsSubtotal: { amount: 100000, currency: 'USD' } },
      {
        ...CANONICAL_QUOTE_RESULT,
        pricingBasis: { ...CANONICAL_QUOTE_RESULT.pricingBasis, compounding: true },
      },
      {
        ...CANONICAL_QUOTE_RESULT,
        policySuggestions: [
          {
            ...CANONICAL_QUOTE_RESULT.policySuggestions[0]!,
            includedInTotal: true,
          },
        ],
      },
      {
        ...CANONICAL_QUOTE_RESULT,
        policySuggestions: [
          {
            ...CANONICAL_QUOTE_RESULT.policySuggestions[0]!,
            citations: [
              {
                locator: { kind: 'Field', pointer: 'bad-pointer' },
                source: {
                  id: '83000000-0000-4000-8000-000000000001',
                  kind: 'ServicePolicy',
                  revision: 3,
                },
              },
            ],
          },
        ],
      },
      { ...CANONICAL_QUOTE_RESULT, deployment: 'competition-wib-01' },
    ]

    let index = 0
    const server = await startControlledHttpsServer(() => {
      const body = tamperedPayloads[index]!
      index += 1
      return { body, status: 200 }
    })
    const client = createQuoteCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })

    for (let i = 0; i < tamperedPayloads.length; i += 1) {
      const caught = await captureError(() =>
        client.calculateRunQuote(QUOTE_CONTEXT, makeQuoteInput(CANONICAL_QUOTE_REQ)),
      )
      expect(caught).toBeInstanceOf(V2ToolFailedError)
      expect((caught as V2ToolFailedError).httpStatus).toBe(200)
    }
  })

  it('rejects malformed, unredacted, or mismatched Schedule 200 payloads including canonical negative examples', async () => {
    const negativeExamples = [
      ...INTERNAL_EXAMPLES.filter(
        entry => !entry.valid && entry.schema === 'AuthorizedScheduleCalculationResult',
      ),
      ...PUBLIC_V2_EXAMPLES.filter(
        entry => !entry.valid && entry.schema === 'AuthorizedScheduleCalculationResult',
      ),
    ].map(entry => entry.value)

    const agreedStartExample = getExample<AuthorizedScheduleCalculationResult>(
      PUBLIC_V2_EXAMPLES,
      'Valid AuthorizedScheduleCalculationResult for agreed_start keeping Agreement Dates distinct',
    )
    const tamperedPayloads: unknown[] = [
      ...negativeExamples,
      agreedStartExample,
      'not-json',
      {
        ...CANONICAL_SCHEDULE_OVER_CAPACITY,
        turnaround: {
          ...CANONICAL_SCHEDULE_OVER_CAPACITY.turnaround,
          startDateCountedAsDayOne: false,
        },
      },
      {
        ...CANONICAL_SCHEDULE_OVER_CAPACITY,
        deadlineAssessment: {
          conflicts: CANONICAL_SCHEDULE_OVER_CAPACITY.deadlineAssessment.conflicts,
          hasDeadlineConflict: true,
        },
      },
      {
        ...CANONICAL_SCHEDULE_OVER_CAPACITY,
        deadlineAssessment: {
          conflicts: CANONICAL_SCHEDULE_OVER_CAPACITY.deadlineAssessment.conflicts,
          hasDeadlineConflict: true,
          preferredDeadlineMetByProjectedDelivery: true,
        },
      },
      {
        ...CANONICAL_SCHEDULE_OVER_CAPACITY,
        scheduleRef: { id: FOREIGN_ID, kind: 'ScheduleCalculation' },
      },
      { ...CANONICAL_SCHEDULE_OVER_CAPACITY, commissionId: FOREIGN_ID },
      {
        ...CANONICAL_SCHEDULE_OVER_CAPACITY,
        quoteRef: { id: FOREIGN_ID, kind: 'QuoteCalculation' },
      },
      { ...CANONICAL_SCHEDULE_OVER_CAPACITY, draftRevision: 99 },
      { ...CANONICAL_SCHEDULE_OVER_CAPACITY, redactedForCommissionOnly: false },
      { ...CANONICAL_SCHEDULE_OVER_CAPACITY, proposalMutated: true },
      { ...CANONICAL_SCHEDULE_OVER_CAPACITY, projectMutated: true },
      { ...CANONICAL_SCHEDULE_OVER_CAPACITY, timeZone: 'Local' },
      { ...CANONICAL_SCHEDULE_OVER_CAPACITY, timeZone: 'Mars/Olympus_Mons' },
      {
        ...CANONICAL_SCHEDULE_OVER_CAPACITY,
        schedulingPolicy: {
          ...CANONICAL_SCHEDULE_OVER_CAPACITY.schedulingPolicy,
          feeShortensTurnaround: true,
        },
      },
      {
        ...CANONICAL_SCHEDULE_OVER_CAPACITY,
        dates: {
          ...CANONICAL_SCHEDULE_OVER_CAPACITY.dates,
          earliestFeasibleDeliveryDate: '2027-01-14',
        },
      },
      {
        ...CANONICAL_SCHEDULE_WITHIN_CAPACITY,
        capacity: {
          ...CANONICAL_SCHEDULE_WITHIN_CAPACITY.capacity,
          peakCount: 3,
        },
      },
      {
        ...CANONICAL_SCHEDULE_OVER_CAPACITY,
        capacity: {
          ...CANONICAL_SCHEDULE_OVER_CAPACITY.capacity,
          peakCount: 2,
        },
      },
      {
        ...CANONICAL_SCHEDULE_OVER_CAPACITY,
        capacity: {
          ...CANONICAL_SCHEDULE_OVER_CAPACITY.capacity,
          peakCount: 1,
        },
      },
      { ...CANONICAL_SCHEDULE_OVER_CAPACITY, fixtureGeneration: 1 },
    ]

    let index = 0
    const server = await startControlledHttpsServer(() => {
      const body = tamperedPayloads[index]!
      index += 1
      return { body, status: 200 }
    })
    const client = createScheduleCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })

    for (let i = 0; i < tamperedPayloads.length; i += 1) {
      const caught = await captureError(() =>
        client.calculateRunSchedule(SCHEDULE_CONTEXT, makeScheduleInput(CANONICAL_SCHEDULE_REQ)),
      )
      expect(caught).toBeInstanceOf(V2ToolFailedError)
      expect((caught as V2ToolFailedError).httpStatus).toBe(200)
    }
  })
})

describe('denials, stale runs, invalid data, outages, and malformed problem responses', () => {
  it('maps every Quote problem code and malformed problem body fail-closed with zero retries', async () => {
    const cases: Array<{
      code: string
      expectedClass: new (...args: never[]) => unknown
      expectedFailureCode: string
      expectedParsedCode: string
      status: number
    }> = [
      {
        code: 'invalid_request',
        expectedClass: V2ToolFailedError,
        expectedFailureCode: 'ToolFailed',
        expectedParsedCode: 'invalid_request',
        status: 400,
      },
      {
        code: 'worker_authentication_required',
        expectedClass: V2AuthorizationDeniedError,
        expectedFailureCode: 'AuthorizationDenied',
        expectedParsedCode: 'worker_authentication_required',
        status: 401,
      },
      {
        code: 'pricing_access_denied',
        expectedClass: V2AuthorizationDeniedError,
        expectedFailureCode: 'AuthorizationDenied',
        expectedParsedCode: 'pricing_access_denied',
        status: 403,
      },
      {
        code: 'stale_run_input',
        expectedClass: V2StaleInputError,
        expectedFailureCode: 'StaleInput',
        expectedParsedCode: 'stale_run_input',
        status: 409,
      },
      ...QUOTE_CALCULATION_UNPROCESSABLE_CODES.map(code => ({
        code,
        expectedClass: V2ToolFailedError,
        expectedFailureCode: 'ToolFailed',
        expectedParsedCode: code,
        status: 422,
      })),
      {
        code: 'service_unavailable',
        expectedClass: V2InputUnavailableError,
        expectedFailureCode: 'InputUnavailable',
        expectedParsedCode: 'service_unavailable',
        status: 503,
      },
      {
        code: 'evidence_access_denied',
        expectedClass: V2AuthorizationDeniedError,
        expectedFailureCode: 'AuthorizationDenied',
        expectedParsedCode: 'unexpected_error',
        status: 403,
      },
    ]

    let active = cases[0]!
    const server = await startControlledHttpsServer(() => ({
      contentType: 'application/problem+json',
      headers: active.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : undefined,
      status: active.status,
      body: {
        type: 'about:blank',
        code: active.code,
        detail: `leak ${SECRET_BEARER_TOKEN}`,
        status: active.status,
        title: 'Problem',
      },
    }))
    const client = createQuoteCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })

    for (const testCase of cases) {
      active = testCase
      const caught = await captureError(() =>
        client.calculateRunQuote(QUOTE_CONTEXT, makeQuoteInput(CANONICAL_QUOTE_REQ)),
      )
      expect(caught).toBeInstanceOf(testCase.expectedClass)
      expect((caught as { problemCode?: string }).problemCode).toBe(testCase.expectedParsedCode)
      const failure = mapInternalV2ErrorToFailure(caught)
      expect(failure.code).toBe(testCase.expectedFailureCode)
      expect(failure.retryDelta).toBe(0)
      const event = toV2AnalysisFailedEvent(QUOTE_CONTEXT, failure)
      expect(v2Validators.validateFailedEvent(event)).toBe(true)
      expect(JSON.stringify(event)).not.toContain(SECRET_BEARER_TOKEN)
    }

    const quoteProblemSchemas = new Set([
      'WorkerUnauthorizedProblem',
      'InvalidRequestProblem',
      'StaleRunInputProblem',
      'ServiceUnavailableProblem',
      'PricingAccessDeniedProblem',
      'PricingCalculationUnprocessableProblem',
    ])
    const canonicalQuoteProblems = INTERNAL_EXAMPLES.filter(
      entry => entry.valid && quoteProblemSchemas.has(entry.schema),
    )
    expect(canonicalQuoteProblems.length).toBeGreaterThan(0)
    let activeCanonicalProblem: Record<string, unknown> = canonicalQuoteProblems[0]!.value
    const canonicalProblemServer = await startControlledHttpsServer(() => ({
      body: activeCanonicalProblem,
      contentType: 'application/problem+json',
      headers: activeCanonicalProblem.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : undefined,
      status: activeCanonicalProblem.status as number,
    }))
    const canonicalProblemClient = createQuoteCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: canonicalProblemServer.fetch,
      internalOrigin: canonicalProblemServer.origin,
    })
    for (const entry of canonicalQuoteProblems) {
      activeCanonicalProblem = entry.value
      const caught = await captureError(() =>
        canonicalProblemClient.calculateRunQuote(
          QUOTE_CONTEXT,
          makeQuoteInput(CANONICAL_QUOTE_REQ),
        ),
      )
      expect((caught as { problemCode?: string }).problemCode).toBe(entry.value.code)
      const event = toV2AnalysisFailedEvent(QUOTE_CONTEXT, mapInternalV2ErrorToFailure(caught))
      expect(v2Validators.validateFailedEvent(event)).toBe(true)
      const errors =
        (entry.value.errors as Array<{ message: string; pointer: string }> | undefined) ?? []
      for (const errItem of errors) {
        expect(JSON.stringify(event)).not.toContain(errItem.pointer)
      }
    }

    active = {
      code: 'service_unavailable',
      expectedClass: V2ToolFailedError,
      expectedFailureCode: 'ToolFailed',
      expectedParsedCode: 'service_unavailable',
      status: 503,
    }
    const toolFailedClient = createQuoteCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
      unavailableFailureCode: 'ToolFailed',
    })
    expect(
      await captureError(() =>
        toolFailedClient.calculateRunQuote(QUOTE_CONTEXT, makeQuoteInput(CANONICAL_QUOTE_REQ)),
      ),
    ).toBeInstanceOf(V2ToolFailedError)
  })

  it('maps every Schedule problem code, preserves retry ledger on 503, and rejects malformed problem bodies', async () => {
    const cases: Array<{
      code: string
      expectedClass: new (...args: never[]) => unknown
      expectedFailureCode: string
      expectedParsedCode: string
      status: number
    }> = [
      {
        code: 'invalid_request',
        expectedClass: V2ToolFailedError,
        expectedFailureCode: 'ToolFailed',
        expectedParsedCode: 'invalid_request',
        status: 400,
      },
      {
        code: 'worker_authentication_required',
        expectedClass: V2AuthorizationDeniedError,
        expectedFailureCode: 'AuthorizationDenied',
        expectedParsedCode: 'worker_authentication_required',
        status: 401,
      },
      {
        code: 'schedule_access_denied',
        expectedClass: V2AuthorizationDeniedError,
        expectedFailureCode: 'AuthorizationDenied',
        expectedParsedCode: 'schedule_access_denied',
        status: 403,
      },
      {
        code: 'stale_run_input',
        expectedClass: V2StaleInputError,
        expectedFailureCode: 'StaleInput',
        expectedParsedCode: 'stale_run_input',
        status: 409,
      },
      ...SCHEDULE_CALCULATION_UNPROCESSABLE_CODES.map(code => ({
        code,
        expectedClass: V2ToolFailedError,
        expectedFailureCode: 'ToolFailed',
        expectedParsedCode: code,
        status: 422,
      })),
      {
        code: 'service_unavailable',
        expectedClass: V2InputUnavailableError,
        expectedFailureCode: 'InputUnavailable',
        expectedParsedCode: 'service_unavailable',
        status: 503,
      },
      {
        code: 'pricing_access_denied',
        expectedClass: V2AuthorizationDeniedError,
        expectedFailureCode: 'AuthorizationDenied',
        expectedParsedCode: 'unexpected_error',
        status: 403,
      },
    ]

    let active = cases[0]!
    const server = await startControlledHttpsServer(() => ({
      contentType: 'application/problem+json',
      headers: active.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : undefined,
      status: active.status,
      body: {
        type: 'about:blank',
        code: active.code,
        detail: `internal secret ${SECRET_BEARER_TOKEN}`,
        status: active.status,
        title: 'Problem',
      },
    }))
    const client = createScheduleCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })

    for (const testCase of cases) {
      active = testCase
      const caught = await captureError(() =>
        client.calculateRunSchedule(SCHEDULE_CONTEXT, makeScheduleInput(CANONICAL_SCHEDULE_REQ)),
      )
      expect(caught).toBeInstanceOf(testCase.expectedClass)
      expect((caught as { problemCode?: string }).problemCode).toBe(testCase.expectedParsedCode)
      const failure = mapInternalV2ErrorToFailure(caught)
      expect(failure.code).toBe(testCase.expectedFailureCode)
      expect(failure.retryDelta).toBe(0)
      expect(
        v2Validators.validateFailedEvent(toV2AnalysisFailedEvent(SCHEDULE_CONTEXT, failure)),
      ).toBe(true)
    }

    const scheduleProblemSchemas = new Set([
      'WorkerUnauthorizedProblem',
      'InvalidRequestProblem',
      'StaleRunInputProblem',
      'ServiceUnavailableProblem',
      'ScheduleAccessDeniedProblem',
      'ScheduleCalculationUnprocessableProblem',
    ])
    const canonicalScheduleProblems = INTERNAL_EXAMPLES.filter(
      entry => entry.valid && scheduleProblemSchemas.has(entry.schema),
    )
    expect(canonicalScheduleProblems.length).toBeGreaterThan(0)
    let activeCanonicalProblem: Record<string, unknown> = canonicalScheduleProblems[0]!.value
    const canonicalProblemServer = await startControlledHttpsServer(() => ({
      body: activeCanonicalProblem,
      contentType: 'application/problem+json',
      headers: activeCanonicalProblem.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : undefined,
      status: activeCanonicalProblem.status as number,
    }))
    const canonicalProblemClient = createScheduleCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: canonicalProblemServer.fetch,
      internalOrigin: canonicalProblemServer.origin,
    })
    for (const entry of canonicalScheduleProblems) {
      activeCanonicalProblem = entry.value
      const caught = await captureError(() =>
        canonicalProblemClient.calculateRunSchedule(
          SCHEDULE_CONTEXT,
          makeScheduleInput(CANONICAL_SCHEDULE_REQ),
        ),
      )
      expect((caught as { problemCode?: string }).problemCode).toBe(entry.value.code)
      const event = toV2AnalysisFailedEvent(SCHEDULE_CONTEXT, mapInternalV2ErrorToFailure(caught))
      expect(v2Validators.validateFailedEvent(event)).toBe(true)
      const errors =
        (entry.value.errors as Array<{ message: string; pointer: string }> | undefined) ?? []
      for (const errItem of errors) {
        expect(JSON.stringify(event)).not.toContain(errItem.pointer)
      }
    }

    // Confirm valid-calendar-date out-of-order range reaches Go boundary to trigger 422 invalid_date_range.
    active = {
      code: 'invalid_date_range',
      expectedClass: V2ToolFailedError,
      expectedFailureCode: 'ToolFailed',
      expectedParsedCode: 'invalid_date_range',
      status: 422,
    }
    const rangeErr = await captureError(() =>
      client.calculateRunSchedule(SCHEDULE_CONTEXT, {
        estimatedTurnaroundWorkingDays: 5,
        proposedDeliveryDate: '2027-01-03',
        proposedStartDate: '2027-01-04',
      }),
    )
    expect(rangeErr).toBeInstanceOf(V2ToolFailedError)
    expect((rangeErr as V2ToolFailedError).problemCode).toBe('invalid_date_range')

    // Confirm 503 preserves an existing retry-budget ledger with 0 extra attempts added.
    active = {
      code: 'service_unavailable',
      expectedClass: V2InputUnavailableError,
      expectedFailureCode: 'InputUnavailable',
      expectedParsedCode: 'service_unavailable',
      status: 503,
    }
    const caught503 = await captureError(() =>
      client.calculateRunSchedule(SCHEDULE_CONTEXT, makeScheduleInput(CANONICAL_SCHEDULE_REQ)),
    )
    const classification503 = classifyInferenceFailure(caught503)
    expect(classification503.kind).toBe('NonRetryable')

    const priorLedger = validateRetryBudgetLedger(
      CONFORMANCE.replayAndRetryBudgetScenario.ledgers.one,
    )
    const row: RetryBudgetRow = {
      active_attempt_id: null,
      active_operation_id: '90000000-0000-4000-8000-000000000204',
      command_id: priorLedger.commandId,
      commission_id: SCHEDULE_CONTEXT.input.commissionId,
      last_failure_reason: 'Timeout',
      ledger: priorLedger,
      recorded_outcome: null,
      recorded_outcome_command_id: null,
      run_id: priorLedger.runId,
      status: 'Active',
      terminal_failure_code: null,
      workspace_id: SCHEDULE_CONTEXT.input.workspaceId,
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
    const updateAfter503 = buildOutcomeUpdate(
      row,
      priorLedger.commandId,
      priorLedger,
      row.operations as never,
      { operationId: '90000000-0000-4000-8000-000000000204' },
      { kind: 'NonInferenceFailure' },
    )
    expect(validateRetryBudgetLedger(updateAfter503.ledger)).toEqual(priorLedger)
    expect(updateAfter503.status).toBe('Active')
  })
})

describe('real v2 worker tool path through Mastra Agent and controlled private HTTPS', () => {
  it('exposes only documented input keys, executes Brief + Quote + Schedule tools, and records sanitized events across origins with 0 extra retries', async () => {
    const [fieldExample] = HANDOFF_EXAMPLE.briefEvidenceReads
    const server = await startControlledHttpsServer(req => {
      if (req.url === '/internal/v2/analysis-runs/brief-evidence') {
        return { body: fieldExample!.response, status: 200 }
      }
      if (req.url === QUOTE_CALCULATION_ENDPOINT_PATH) {
        return { body: CANONICAL_QUOTE_RESULT, status: 200 }
      }
      if (req.url === SCHEDULE_CALCULATION_ENDPOINT_PATH) {
        return { body: CANONICAL_SCHEDULE_OVER_CAPACITY, status: 200 }
      }
      return { body: {}, status: 404 }
    })

    const briefClient = createBriefEvidenceClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })
    const quoteClient = createQuoteCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })
    const scheduleClient = createScheduleCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })

    const handoffBriefId = (fieldExample!.response as { source: { id: string } }).source.id
    const invocation = makeValidatedInvocation(
      makeBoundRunInput(CANONICAL_QUOTE_REQ.input, {
        draftRevision: 2,
        selectedSources: [{ id: handoffBriefId, kind: 'Brief', revision: 1 }],
      }),
    )
    const requestContext = createV2CommissionRequestContext(invocation)
    const workerTools = resolveV2WorkerTools({
      briefEvidenceTool: createReadBriefEvidenceTool({ client: briefClient, origin: 'Preload' }),
      quoteCalculationTool: createCalculateRunQuoteTool({
        client: quoteClient,
        origin: 'Application',
      }),
      scheduleCalculationTool: createCalculateRunScheduleTool({
        client: scheduleClient,
        origin: 'Model',
      }),
    })
    expect(workerTools).toBeDefined()

    const completedDecision = JSON.stringify({
      decision: 'Completed',
      result: {
        changeGroups: [],
        quoteRef: CANONICAL_QUOTE_RESULT.quoteRef,
        scheduleRef: CANONICAL_SCHEDULE_OVER_CAPACITY.scheduleRef,
        suggestedQuestions: [],
        unknowns: [],
        findings: [
          {
            kind: 'Calculation',
            text: 'The deterministic Quote total is IDR 600000.',
            citations: [
              {
                locator: { kind: 'CalculationLine', pointer: '/totalAmount' },
                source: CANONICAL_QUOTE_RESULT.quoteRef,
              },
            ],
          },
          {
            kind: 'Calculation',
            text: 'Peak daily Capacity reaches 3 items on 2027-01-06.',
            citations: [
              {
                locator: { kind: 'CalculationLine', pointer: '/capacity/peakCount' },
                source: CANONICAL_SCHEDULE_OVER_CAPACITY.scheduleRef,
              },
            ],
          },
        ],
      },
    })

    const { incoming, model } = makeControlledModel(callIndex => {
      if (callIndex === 1) {
        return {
          finishReason: 'tool-calls',
          content: [
            {
              type: 'tool-call',
              input: JSON.stringify({ locator: { kind: 'Field', pointer: '/preferredDeadline' } }),
              toolCallId: 'tc-brief',
              toolName: 'readBriefEvidence',
            },
            {
              type: 'tool-call',
              input: JSON.stringify(makeQuoteInput(CANONICAL_QUOTE_REQ)),
              toolCallId: 'tc-quote',
              toolName: CALCULATE_RUN_QUOTE_TOOL_ID,
            },
            {
              type: 'tool-call',
              input: JSON.stringify(makeScheduleInput(CANONICAL_SCHEDULE_REQ)),
              toolCallId: 'tc-schedule',
              toolName: CALCULATE_RUN_SCHEDULE_TOOL_ID,
            },
          ],
        }
      }
      return { content: [{ type: 'text', text: completedDecision }], finishReason: 'stop' }
    })

    const adapter = createV2MastraModelAdapter(createRealTestAgent(model))
    const collector = createV2ToolCallCollector()
    const retry = createInMemoryRetryBudget(invocation.commandId, invocation.input.runId)

    const outcome = await runWithV2ToolCallObserver(collector, () =>
      adapter.analyze({
        invocation,
        referenceTime: NOW,
        requestContext,
        retryBaseDelayMs: 0,
        retryBudget: retry.budget,
        tools: workerTools,
      }),
    )

    expect(outcome.kind).toBe('Completed')
    expect(incoming).toHaveLength(2)
    expect(retry.getExtraAttempts()).toBe(0)
    expect(server.captured).toHaveLength(3)
    for (const capturedReq of server.captured) {
      expect(capturedReq.authorization).toBe(`Bearer ${SECRET_BEARER_TOKEN}`)
      expect(capturedReq.cookie).toBeUndefined()
      expect(capturedReq.method).toBe('POST')
      expect(capturedReq.bodyText).not.toContain(SECRET_BEARER_TOKEN)
      expect(capturedReq.bodyText).not.toContain('competition-wib-01')
      const parsedBody = JSON.parse(capturedReq.bodyText) as {
        commandId: string
        input: RunInput
        mode: string
        schemaVersion: number
      }
      expect(parsedBody).toMatchObject({
        commandId: invocation.commandId,
        input: invocation.input,
        mode: 'CommissionAgent',
        schemaVersion: 2,
      })
    }

    const quoteSchema = incoming[0]?.tools?.find(
      tool => tool.type === 'function' && tool.name === CALCULATE_RUN_QUOTE_TOOL_ID,
    )
    const scheduleSchema = incoming[0]?.tools?.find(
      tool => tool.type === 'function' && tool.name === CALCULATE_RUN_SCHEDULE_TOOL_ID,
    )
    expect(
      quoteSchema?.type === 'function'
        ? Object.keys(quoteSchema.inputSchema.properties ?? {}).toSorted()
        : [],
    ).toEqual(['answers', 'intendedUse', 'selections'])
    expect(
      scheduleSchema?.type === 'function'
        ? Object.keys(scheduleSchema.inputSchema.properties ?? {}).toSorted()
        : [],
    ).toEqual([
      'estimatedTurnaroundWorkingDays',
      'projectionOrigin',
      'proposedDeliveryDate',
      'proposedStartDate',
      'quoteRef',
    ])

    const toolEvents = buildV2ToolEvents(collector, invocation).filter(
      (event): event is V2CommissionToolCallRecordedEvent =>
        event.type === 'CommissionToolCallRecorded',
    )
    expect(toolEvents).toHaveLength(3)
    const byTool = new Map(toolEvents.map(event => [event.payload.tool, event.payload]))
    expect(byTool.get('readBriefEvidence')).toMatchObject({
      origin: 'Preload',
      status: 'Succeeded',
      summary: { kind: 'SourceRead', recordCount: 1 },
      warnings: [],
    })
    expect(byTool.get(CALCULATE_RUN_QUOTE_TOOL_ID)).toMatchObject({
      origin: 'Application',
      status: 'Succeeded',
      summary: { kind: 'Calculation', recordCount: 1 },
      warnings: [],
    })
    expect(byTool.get(CALCULATE_RUN_SCHEDULE_TOOL_ID)).toMatchObject({
      origin: 'Model',
      status: 'Succeeded',
      summary: { kind: 'Calculation', recordCount: 1 },
      warnings: ['CapacityExceeded', 'RushDeadline'],
    })

    const built = buildV2AnalysisOutcomeResult({
      events: toolEvents,
      invocation,
      outcome,
      command: {
        attempt: 1,
        claimedBy: 'agent-worker-calc-01',
        commandId: invocation.commandId,
        commandType: 'AnalyzeCommission',
        commissionId: invocation.input.commissionId,
        deployment: 'competition-wib-01',
        fixtureGeneration: 1,
        input: invocation.input,
        runId: invocation.input.runId,
        schemaVersion: 2,
        workspaceId: invocation.input.workspaceId,
      },
      now: () => NOW,
    })
    expect(built.status).toBe('Completed')
    for (const event of built.terminalOutcome.events) {
      expect(() => validateV2Event(event)).not.toThrow()
    }
    expect(v2Validators.validateCompletedEvent(built.terminalOutcome.events.at(-1))).toBe(true)

    const wireText = JSON.stringify({ events: built.terminalOutcome.events, incoming })
    expect(wireText).not.toContain(SECRET_BEARER_TOKEN)
    expect(wireText).not.toContain('competition-wib-01')
    const incomingText = JSON.stringify(incoming)
    for (const forbidden of [
      SECRET_BEARER_TOKEN,
      invocation.commandId,
      invocation.input.runId,
      invocation.input.workspaceId,
      'competition-wib-01',
    ]) {
      expect(incomingText).not.toContain(forbidden)
    }
  })

  it('aborts the Mastra run after one step with zero fabricated totals and zero retry spend on 401/403/409/422/503, malformed 200, and polluted RequestContext', async () => {
    const cases: Array<{
      name: string
      body: unknown
      expectedClass: new (...args: never[]) => unknown
      expectedCode: string
      status: number
      toolName: 'calculateRunQuote' | 'calculateRunSchedule'
    }> = [
      {
        name: 'missing auth 401 on Quote',
        expectedClass: V2AuthorizationDeniedError,
        expectedCode: 'AuthorizationDenied',
        status: 401,
        toolName: CALCULATE_RUN_QUOTE_TOOL_ID,
        body: {
          type: 'about:blank',
          code: 'worker_authentication_required',
          detail: SECRET_BEARER_TOKEN,
          status: 401,
          title: 'Unauthorized',
        },
      },
      {
        name: 'foreign scope 403 on Schedule',
        expectedClass: V2AuthorizationDeniedError,
        expectedCode: 'AuthorizationDenied',
        status: 403,
        toolName: CALCULATE_RUN_SCHEDULE_TOOL_ID,
        body: {
          type: 'about:blank',
          code: 'schedule_access_denied',
          detail: FOREIGN_ID,
          status: 403,
          title: 'Forbidden',
        },
      },
      {
        name: 'stale run 409 on Quote',
        body: { type: 'about:blank', code: 'stale_run_input', status: 409, title: 'Conflict' },
        expectedClass: V2StaleInputError,
        expectedCode: 'StaleInput',
        status: 409,
        toolName: CALCULATE_RUN_QUOTE_TOOL_ID,
      },
      {
        name: 'invalid data 422 on Schedule',
        expectedClass: V2ToolFailedError,
        expectedCode: 'ToolFailed',
        status: 422,
        toolName: CALCULATE_RUN_SCHEDULE_TOOL_ID,
        body: {
          type: 'about:blank',
          code: 'quote_calculation_mismatch',
          status: 422,
          title: 'Unprocessable',
        },
      },
      {
        name: 'unavailable 503 on Quote',
        expectedClass: V2InputUnavailableError,
        expectedCode: 'InputUnavailable',
        status: 503,
        toolName: CALCULATE_RUN_QUOTE_TOOL_ID,
        body: {
          type: 'about:blank',
          code: 'service_unavailable',
          status: 503,
          title: 'Unavailable',
        },
      },
      {
        name: 'unredacted otherClientProjects in Schedule 200',
        expectedClass: V2ToolFailedError,
        expectedCode: 'ToolFailed',
        status: 200,
        toolName: CALCULATE_RUN_SCHEDULE_TOOL_ID,
        body: {
          ...CANONICAL_SCHEDULE_OVER_CAPACITY,
          otherClientProjects: [{ clientName: 'Private Other Client' }],
        },
      },
      {
        name: 'rebased serviceRevision in Quote 200',
        body: { ...CANONICAL_QUOTE_RESULT, serviceRevision: 99 },
        expectedClass: V2ToolFailedError,
        expectedCode: 'ToolFailed',
        status: 200,
        toolName: CALCULATE_RUN_QUOTE_TOOL_ID,
      },
    ]

    let active = cases[0]!
    const server = await startControlledHttpsServer(() => ({
      body: active.body,
      contentType: active.status === 200 ? 'application/json' : 'application/problem+json',
      headers: active.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : undefined,
      status: active.status,
    }))

    const quoteClient = createQuoteCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })
    const scheduleClient = createScheduleCalculationClient({
      bearerToken: SECRET_BEARER_TOKEN,
      fetch: server.fetch,
      internalOrigin: server.origin,
    })
    const workerTools = resolveV2WorkerTools({
      quoteCalculationTool: createCalculateRunQuoteTool({ client: quoteClient }),
      scheduleCalculationTool: createCalculateRunScheduleTool({ client: scheduleClient }),
    })

    for (const testCase of cases) {
      active = testCase
      const { incoming, model } = makeControlledModel(() => ({
        finishReason: 'tool-calls',
        content: [
          {
            type: 'tool-call',
            toolCallId: `tc-${testCase.expectedCode}`,
            toolName: testCase.toolName,
            input: JSON.stringify(
              testCase.toolName === CALCULATE_RUN_QUOTE_TOOL_ID
                ? makeQuoteInput(CANONICAL_QUOTE_REQ)
                : makeScheduleInput(CANONICAL_SCHEDULE_REQ),
            ),
          },
        ],
      }))
      const adapter = createV2MastraModelAdapter(createRealTestAgent(model))
      const collector = createV2ToolCallCollector()
      const retry = createInMemoryRetryBudget(
        QUOTE_INVOCATION.commandId,
        QUOTE_INVOCATION.input.runId,
      )

      const caught = await captureError(() =>
        runWithV2ToolCallObserver(collector, () =>
          adapter.analyze({
            invocation: QUOTE_INVOCATION,
            referenceTime: NOW,
            requestContext: createV2CommissionRequestContext(QUOTE_INVOCATION),
            retryBaseDelayMs: 0,
            retryBudget: retry.budget,
            tools: workerTools,
          }),
        ),
      )

      expect(caught).toBeInstanceOf(testCase.expectedClass)
      expect(incoming).toHaveLength(1)
      expect(retry.getExtraAttempts()).toBe(0)

      const { classified } = classifyV2Failure(caught, await retry.budget.inspect())
      const terminal = buildV2FailureOutcome({
        budgetSnapshot: await retry.budget.inspect(),
        classified,
        collector,
        command: {
          attempt: 1,
          claimedBy: 'agent-worker-calc-01',
          commandId: QUOTE_INVOCATION.commandId,
          commandType: 'AnalyzeCommission',
          commissionId: QUOTE_INVOCATION.input.commissionId,
          deployment: 'competition-wib-01',
          fixtureGeneration: 1,
          input: QUOTE_INVOCATION.input,
          runId: QUOTE_INVOCATION.input.runId,
          schemaVersion: 2,
          workspaceId: QUOTE_INVOCATION.input.workspaceId,
        },
        now: () => NOW,
      })

      expect(classified.failure.code).toBe(testCase.expectedCode)
      expect(classified.failure.retryable).toBe(false)
      expect(terminal.events).toHaveLength(2)
      expect(terminal.events[0]).toMatchObject({
        type: 'CommissionToolCallRecorded',
        payload: {
          origin: 'Model',
          status: 'Failed',
          summary: { kind: 'NoResult' },
          tool: testCase.toolName,
          warnings: [],
        },
      })
      expect(terminal.events[1]).toMatchObject({
        type: 'CommissionAnalysisFailed',
        payload: { code: testCase.expectedCode, retryable: false },
      })
      for (const event of terminal.events) {
        expect(() => validateV2Event(event)).not.toThrow()
      }
      const eventWire = JSON.stringify(terminal.events)
      expect(eventWire).not.toContain(SECRET_BEARER_TOKEN)
      expect(eventWire).not.toContain('Private Other Client')
    }

    // Verify polluted RequestContext blocks before HTTP and emits AuthorizationDenied.
    const requestCountBefore = server.captured.length
    const pollutedCtx = createV2CommissionRequestContext(QUOTE_INVOCATION)
    pollutedCtx.setRaw('bearerToken', SECRET_BEARER_TOKEN)
    const { incoming: pollutedIncoming, model: pollutedModel } = makeControlledModel(() => ({
      finishReason: 'tool-calls',
      content: [
        {
          type: 'tool-call',
          input: JSON.stringify(makeQuoteInput(CANONICAL_QUOTE_REQ)),
          toolCallId: 'tc-polluted',
          toolName: CALCULATE_RUN_QUOTE_TOOL_ID,
        },
      ],
    }))
    const pollutedErr = await captureError(() =>
      createV2MastraModelAdapter(createRealTestAgent(pollutedModel)).analyze({
        invocation: QUOTE_INVOCATION,
        referenceTime: NOW,
        requestContext: pollutedCtx,
        tools: workerTools,
      }),
    )
    expect(pollutedErr).toBeInstanceOf(V2AuthorizationDeniedError)
    expect(pollutedIncoming).toHaveLength(0)
    expect(server.captured).toHaveLength(requestCountBefore)
  })

  it('overrides preconfigured calculation tools per call without mutating the shared Agent and rejects invalid direct tool RequestContext', async () => {
    const serverA = await startControlledHttpsServer(() => ({
      body: CANONICAL_QUOTE_RESULT,
      status: 200,
    }))
    const serverB = await startControlledHttpsServer(() => ({
      body: CANONICAL_QUOTE_RESULT,
      status: 200,
    }))
    const preconfigured = createCalculateRunQuoteTool({
      client: createQuoteCalculationClient({
        bearerToken: SECRET_BEARER_TOKEN,
        fetch: serverA.fetch,
        internalOrigin: serverA.origin,
      }),
    })
    const perCall = createCalculateRunQuoteTool({
      client: createQuoteCalculationClient({
        bearerToken: SECRET_BEARER_TOKEN,
        fetch: serverB.fetch,
        internalOrigin: serverB.origin,
      }),
    })

    let callCount = 0
    const { model } = makeControlledModel(() => {
      callCount += 1
      if (callCount % 2 === 1) {
        return {
          finishReason: 'tool-calls',
          content: [
            {
              type: 'tool-call',
              input: JSON.stringify(makeQuoteInput(CANONICAL_QUOTE_REQ)),
              toolCallId: `tc-override-${callCount}`,
              toolName: CALCULATE_RUN_QUOTE_TOOL_ID,
            },
          ],
        }
      }
      return {
        finishReason: 'stop',
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              decision: 'Completed',
              result: {
                changeGroups: [],
                findings: [],
                suggestedQuestions: [],
                unknowns: [],
              },
            }),
          },
        ],
      }
    })
    const sharedAgent = createRealTestAgent(model, { [CALCULATE_RUN_QUOTE_TOOL_ID]: preconfigured })
    const adapter = createV2MastraModelAdapter(sharedAgent)

    await adapter.analyze({
      invocation: QUOTE_INVOCATION,
      referenceTime: NOW,
      requestContext: createV2CommissionRequestContext(QUOTE_INVOCATION),
      tools: { calculateRunQuote: perCall },
    })
    expect(serverB.captured).toHaveLength(1)
    expect(serverA.captured).toHaveLength(0)

    await adapter.analyze({
      invocation: QUOTE_INVOCATION,
      referenceTime: NOW,
      requestContext: createV2CommissionRequestContext(QUOTE_INVOCATION),
    })
    expect(serverA.captured).toHaveLength(1)
    expect(serverB.captured).toHaveLength(1)

    const wrongModeCtx = makeRawRequestContext(QUOTE_CONTEXT, { mode: 'SchedulingAssistant' })
    const directQuoteErr = await captureError(() =>
      perCall.execute!(makeQuoteInput(CANONICAL_QUOTE_REQ), {
        requestContext: wrongModeCtx as never,
      }),
    )
    expect(directQuoteErr).toBeInstanceOf(V2AuthorizationDeniedError)

    const scheduleTool = createCalculateRunScheduleTool({
      client: createScheduleCalculationClient({
        bearerToken: SECRET_BEARER_TOKEN,
        fetch: serverA.fetch,
        internalOrigin: serverA.origin,
      }),
    })
    const directScheduleErr = await captureError(() =>
      scheduleTool.execute!(makeScheduleInput(CANONICAL_SCHEDULE_REQ), {
        requestContext: wrongModeCtx as never,
      }),
    )
    expect(directScheduleErr).toBeInstanceOf(V2AuthorizationDeniedError)

    // Verify invalid model arguments routed through createV2MastraModelAdapter are blocked by
    // Mastra's pre-execute schema gate with 0 HTTP calls and error: true tool results.
    const capturedBefore = serverA.captured.length
    const badArgsCollector = createV2ToolCallCollector()
    const { incoming: badArgsIncoming, model: badArgsModel } = makeControlledModel(callIndex =>
      callIndex === 1
        ? {
            finishReason: 'tool-calls',
            content: [
              {
                type: 'tool-call',
                input: JSON.stringify({ answers: [], customItems: [], selections: [] }),
                toolCallId: 'tc-bad-quote',
                toolName: CALCULATE_RUN_QUOTE_TOOL_ID,
              },
              {
                type: 'tool-call',
                toolCallId: 'tc-bad-schedule',
                toolName: CALCULATE_RUN_SCHEDULE_TOOL_ID,
                input: JSON.stringify({
                  estimatedTurnaroundWorkingDays: 5,
                  proposedStartDate: '2027-01-04',
                  replacingItemId: '91000000-0000-4000-8000-000000000001',
                  workloadItems: [],
                }),
              },
            ],
          }
        : {
            finishReason: 'stop',
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  decision: 'Completed',
                  result: { changeGroups: [], findings: [], suggestedQuestions: [], unknowns: [] },
                }),
              },
            ],
          },
    )
    await runWithV2ToolCallObserver(badArgsCollector, () =>
      createV2MastraModelAdapter(createRealTestAgent(badArgsModel)).analyze({
        invocation: QUOTE_INVOCATION,
        referenceTime: NOW,
        requestContext: createV2CommissionRequestContext(QUOTE_INVOCATION),
        tools: { calculateRunQuote: preconfigured, calculateRunSchedule: scheduleTool },
      }),
    )
    expect(serverA.captured).toHaveLength(capturedBefore)
    expect(badArgsCollector.getRecords()).toHaveLength(0)
    const toolResultParts = (badArgsIncoming[1]?.prompt ?? [])
      .filter(message => message.role === 'tool')
      .flatMap(message => message.content)
      .filter(part => part.type === 'tool-result')
    expect(toolResultParts).toHaveLength(2)
    expect(toolResultParts.map(part => part.toolName).toSorted()).toEqual([
      CALCULATE_RUN_QUOTE_TOOL_ID,
      CALCULATE_RUN_SCHEDULE_TOOL_ID,
    ])
    for (const part of toolResultParts) {
      expect(part.output).toMatchObject({
        type: 'json',
        value: { error: true },
      })
    }
  })
})
