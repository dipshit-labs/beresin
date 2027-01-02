import type { Content, Model } from '../../src/mastra/agents/model-adapter/test-fixtures.ts'
import type {
  AuthorizedQuoteCalculationResult,
  AuthorizedScheduleCalculationResult,
  CalculateRunQuoteInput,
  CalculateRunScheduleInput,
} from '../../src/v2/calculation-schemas.ts'
import type { AnalyzeCommissionV2Command, RunInput } from '../../src/v2/types.ts'

import { Agent } from '@mastra/core/agent'
import { writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'

import { createAgentPool } from '../../src/db/client.ts'
import {
  createCalculateRunQuoteTool,
  createCalculateRunScheduleTool,
} from '../../src/v2/calculation-tools.ts'
import { hasPrivateQueueMetadata, isStrictJsonEqual, validateV2Event } from '../../src/v2/events.ts'
import { createV2MastraModelAdapter } from '../../src/v2/model-adapter.ts'
import {
  createQuoteCalculationClient,
  QUOTE_CALCULATION_ENDPOINT_PATH,
} from '../../src/v2/quote-calculation-client.ts'
import { v2CommissionRequestContextSchema } from '../../src/v2/request-context.ts'
import {
  createScheduleCalculationClient,
  SCHEDULE_CALCULATION_ENDPOINT_PATH,
} from '../../src/v2/schedule-calculation-client.ts'
import {
  V2_COMMISSION_AGENT_MODE,
  V2_NON_RETRYABLE_SAFE_MESSAGES,
  V2_SCHEMA_VERSION,
} from '../../src/v2/types.ts'
import { V2CommissionWorker } from '../../src/worker/v2-commission-worker.ts'
import { buildV2AnalysisResult } from './worker-test-harness.ts'

type CalculationToolName = 'calculateRunQuote' | 'calculateRunSchedule'
type WorkerOutcomeCode =
  | 'Completed'
  | 'AuthorizationDenied'
  | 'StaleInput'
  | 'RejectedInvalidBriefBinding'

interface ProblemPayload {
  type: string
  code: string
  status: number
  title: string
}

interface ScenarioCall {
  args: CalculateRunQuoteInput | CalculateRunScheduleInput
  inputOverride?: Partial<RunInput>
  omitAuthorization?: true
  problem?: ProblemPayload
  status: number
  tool: CalculationToolName
}

interface Scenario {
  call?: ScenarioCall
  command: AnalyzeCommissionV2Command
  deployment: string
  privateMarkers: string[]
  workerCode: WorkerOutcomeCode
}

interface RetryLedger {
  commandId: string
  extraAttempts: never[]
  runId: string
  schemaVersion: 2
}

interface ObservedExchange {
  after: unknown
  before: unknown
  cache: string | null
  challenge: string | null
  contentType: string | null
  credentials: RequestCredentials | undefined
  inputOverrideKeys: string[]
  method: string | undefined
  omitAuthorization: boolean
  originalAccept: string | null
  originalBody: string
  originalBodyHasBearer: boolean
  originalContentType: string | null
  originalHasBearer: boolean
  path: string
  rawResponseBody: string
  redirect: RequestRedirect | undefined
  requestPath: string
  sentHasAuthorization: boolean
  status: number
  tool: CalculationToolName
}

interface EventRow {
  event_type: string
  payload: { payload: unknown }
}

const ENDPOINT_PATHS: Readonly<Record<CalculationToolName, string>> = {
  calculateRunQuote: QUOTE_CALCULATION_ENDPOINT_PATH,
  calculateRunSchedule: SCHEDULE_CALCULATION_ENDPOINT_PATH,
}

const scenario: Scenario | undefined = process.env.CALCULATION_E2E_SCENARIO
  ? (JSON.parse(process.env.CALCULATION_E2E_SCENARIO) as Scenario)
  : undefined

// Launched by Go's TestPrivateCalculationWorker with its private HTTPS listener
// and disposable, fully migrated PostgreSQL database.
it.skipIf(!scenario)('runs scoped calculations through the private Go listener', async () => {
  if (!scenario) throw new Error('Go calculation scenario is required')
  const { call, command, deployment, workerCode } = scenario
  const { commandId, input } = command
  const { runId } = input
  const rejected = call === undefined
  const allowed = workerCode === 'Completed'

  const dbUrl = requireEnv('CALCULATION_E2E_DB')
  const origin = requireEnv('CALCULATION_E2E_ORIGIN')
  const bearer = requireEnv('CALCULATION_E2E_BEARER')
  const resultPath = allowed ? requireEnv('CALCULATION_E2E_RESULT') : undefined
  const privateMarkers = collectPrivateMarkers(scenario, bearer, dbUrl)
  const modelForbiddenIds = [commandId, runId, input.workspaceId, deployment]
  const initialModelForbiddenIds = [...modelForbiddenIds, input.commissionId, input.serviceId]
  const expectedLedger: RetryLedger = { commandId, extraAttempts: [], runId, schemaVersion: 2 }

  const pool = createAgentPool(dbUrl)
  try {
    const role = await pool.query<{ current_user: string }>('SELECT current_user')
    expect(role.rows[0]?.current_user).toBe('beresin_agent')

    async function readLedger() {
      const result = await pool.query<{ ledger: unknown; terminal_failure_code: string | null }>(
        `SELECT ledger, terminal_failure_code FROM agent_workflow.inference_retry_budgets
         WHERE run_id = $1 AND command_id = $2`,
        [runId, commandId],
      )
      return result.rows[0]
    }

    expect(await readLedger()).toBeUndefined()

    const exchanges: ObservedExchange[] = []
    let requests = 0
    const observeFetch = (tool: CalculationToolName): typeof globalThis.fetch =>
      createObservedFetch({
        bearer,
        call,
        exchanges,
        input,
        tool,
        onRequest: () => {
          requests += 1
        },
        readLedger: async () => (await readLedger())?.ledger,
      })

    const incoming = new Array<Parameters<Model['doGenerate']>[0]>()
    const model = createControlledModel(incoming, call)
    const agent = new Agent({
      id: 'private-calculations-test',
      name: 'Private calculations integration',
      errorProcessorDefaults: false,
      instructions: 'Use only the scoped calculation tools bound to the active run.',
      maxProcessorRetries: 0,
      maxRetries: 0,
      model,
      requestContextSchema: v2CommissionRequestContextSchema,
    })
    const worker = new V2CommissionWorker({
      deployment,
      modelAdapter: createV2MastraModelAdapter(agent),
      pool,
      retryBaseDelayMs: 0,
      workerId: 'private-calculations-test',
      quoteCalculationTool: createCalculateRunQuoteTool({
        client: createQuoteCalculationClient({
          bearerToken: bearer,
          fetch: observeFetch('calculateRunQuote'),
          internalOrigin: origin,
        }),
      }),
      scheduleCalculationTool: createCalculateRunScheduleTool({
        client: createScheduleCalculationClient({
          bearerToken: bearer,
          fetch: observeFetch('calculateRunSchedule'),
          internalOrigin: origin,
        }),
      }),
    })

    const disposition = await worker.processNextCommand()
    const expectedCalls = call ? [call] : []
    expect(requests).toBe(expectedCalls.length)
    expect(exchanges).toHaveLength(expectedCalls.length)
    const parsedResponses = expectedCalls.map((expectedCall, index) =>
      assertCapturedExchange(
        exchanges[index]!,
        expectedCall,
        command,
        expectedLedger,
        privateMarkers,
      ),
    )

    const expectedInferenceCalls = rejected ? 0 : allowed ? 2 : 1
    const { commandRow, terminalLedger } = await assertDispositionAndSettlement({
      allowed,
      commandId,
      disposition,
      expectedInferenceCalls,
      expectedLedger,
      incomingCount: incoming.length,
      pool,
      readLedger,
      rejected,
      workerCode,
    })

    const events = (
      await pool.query<EventRow>(
        'SELECT event_type, payload FROM agent_events WHERE command_id = $1',
        [commandId],
      )
    ).rows
    assertWorkerEvents(events, scenario, privateMarkers)
    assertModelExposure(
      incoming,
      scenario,
      parsedResponses[0],
      privateMarkers,
      modelForbiddenIds,
      initialModelForbiddenIds,
    )

    if (allowed && resultPath !== undefined && exchanges[0]) {
      writeVerifiedResultFile(resultPath, exchanges[0].rawResponseBody, [
        ...privateMarkers,
        ...modelForbiddenIds,
      ])
    }

    const logMarkers = [...privateMarkers, input.workspaceId]
    for (const [index, exchange] of exchanges.entries()) {
      writeSanitizedLog(
        sanitizeExchangeLog(commandId, runId, exchange, parsedResponses[index]),
        logMarkers,
      )
    }
    writeSanitizedLog(
      {
        commandStatus: commandRow?.status,
        disposition: disposition.status,
        inferenceCalls: incoming.length,
        rejectionReason: disposition.rejectionReason,
        requests,
        resultCount: allowed ? exchanges.length : 0,
        terminalLedger,
      },
      logMarkers,
    )
    process.stdout.write('private-calculations:verified\n')
  } finally {
    await pool.end()
  }
})

function requireEnv(name: string): string {
  const value = process.env[name]
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return value
}

async function assertDispositionAndSettlement(options: {
  allowed: boolean
  commandId: string
  disposition: Awaited<ReturnType<V2CommissionWorker['processNextCommand']>>
  expectedInferenceCalls: number
  expectedLedger: RetryLedger
  incomingCount: number
  pool: ReturnType<typeof createAgentPool>
  rejected: boolean
  workerCode: WorkerOutcomeCode
  readLedger: () => Promise<{ ledger: unknown; terminal_failure_code: string | null } | undefined>
}) {
  const {
    allowed,
    commandId,
    disposition,
    expectedInferenceCalls,
    expectedLedger,
    incomingCount,
    pool,
    readLedger,
    rejected,
    workerCode,
  } = options
  const expectedDisposition = rejected
    ? { rejectionReason: workerCode, status: 'DeadLettered' }
    : { status: allowed ? 'Completed' : 'Failed' }
  expect(disposition).toMatchObject({ claimed: true, commandId, ...expectedDisposition })
  expect(incomingCount).toBe(expectedInferenceCalls)

  const commandRow = (
    await pool.query<{ last_error: string | null; status: string }>(
      'SELECT status, last_error FROM public.agent_commands WHERE id = $1',
      [commandId],
    )
  ).rows[0]
  expect(commandRow?.status).toBe(allowed ? 'Completed' : 'DeadLettered')
  expect(rejected ? commandRow?.last_error : null).toBe(rejected ? `Input: ${workerCode}` : null)

  const terminalLedger = await readLedger()
  expect(terminalLedger).toEqual(
    rejected ? undefined : { ledger: expectedLedger, terminal_failure_code: workerCode },
  )
  return { commandRow, terminalLedger }
}

function createObservedFetch(options: {
  bearer: string
  call: ScenarioCall | undefined
  exchanges: ObservedExchange[]
  input: RunInput
  tool: CalculationToolName
  onRequest: () => void
  readLedger: () => Promise<unknown>
}): typeof globalThis.fetch {
  const { bearer, call, exchanges, input, onRequest, readLedger, tool } = options
  return async (url, init) => {
    onRequest()
    if (!call) {
      return new Response('{}', {
        headers: { 'content-type': 'application/json' },
        status: 500,
      })
    }

    const requestUrl = new URL(url instanceof Request ? url.url : String(url))
    const originalHeaders = new Headers(init?.headers)
    const originalBody = String(init?.body ?? '')
    const nextHeaders = new Headers(originalHeaders)
    if (call.omitAuthorization) {
      nextHeaders.delete('authorization')
    }
    const sentBody =
      call.inputOverride !== undefined
        ? JSON.stringify({
            ...(JSON.parse(originalBody) as Record<string, unknown>),
            input: { ...input, ...call.inputOverride },
          })
        : originalBody

    // Capture transport facts without throwing assertions inside internal-http.ts's catch block.
    const before = await readLedger()
    const response = await fetch(url, {
      ...init,
      body: sentBody,
      headers: nextHeaders,
    })
    const after = await readLedger()
    const rawResponseBody = await response.clone().text()
    const inputOverrideKeys =
      call.inputOverride !== undefined ? Object.keys(call.inputOverride).toSorted() : []

    exchanges.push({
      after,
      before,
      cache: response.headers.get('cache-control'),
      challenge: response.headers.get('www-authenticate'),
      contentType: response.headers.get('content-type')?.split(';')[0]?.trim() ?? null,
      credentials: init?.credentials,
      inputOverrideKeys,
      method: init?.method,
      omitAuthorization: call.omitAuthorization === true,
      originalAccept: originalHeaders.get('accept'),
      originalBody,
      originalBodyHasBearer: originalBody.includes(bearer),
      originalContentType: originalHeaders.get('content-type'),
      originalHasBearer: originalHeaders.get('authorization') === `Bearer ${bearer}`,
      path: new URL(response.url).pathname,
      rawResponseBody,
      redirect: init?.redirect,
      requestPath: requestUrl.pathname,
      sentHasAuthorization: nextHeaders.has('authorization'),
      status: response.status,
      tool,
    })
    return response
  }
}

function createControlledModel(
  incoming: Parameters<Model['doGenerate']>[0][],
  call: ScenarioCall | undefined,
): Model {
  const decision = JSON.stringify({ decision: 'Completed', result: buildV2AnalysisResult() })
  const toolCalls: Content = call
    ? [
        {
          type: 'tool-call',
          input: JSON.stringify(call.args),
          toolCallId: 'calculation-0',
          toolName: call.tool,
        },
      ]
    : []
  return {
    modelId: 'private-calculations-test',
    provider: 'local',
    specificationVersion: 'v3',
    supportedUrls: {},
    async doGenerate(options) {
      incoming.push(options)
      const selectingTools = incoming.length === 1
      return {
        content: selectingTools ? toolCalls : [{ type: 'text', text: decision }],
        finishReason: { raw: undefined, unified: selectingTools ? 'tool-calls' : 'stop' },
        warnings: [],
        usage: {
          inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
          outputTokens: { reasoning: 0, text: 1, total: 1 },
        },
      }
    },
    async doStream() {
      throw new Error('The controlled provider only supports generate')
    },
  }
}

function collectStringValues(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    out.add(value)
    return
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectStringValues(entry, out)
    }
    return
  }
  if (value !== null && typeof value === 'object') {
    for (const entry of Object.values(value)) {
      collectStringValues(entry, out)
    }
  }
}

function collectPrivateMarkers(scenario: Scenario, bearer: string, dbUrl: string): string[] {
  const markers = new Set<string>([bearer, dbUrl, ...scenario.privateMarkers])
  try {
    const password = new URL(dbUrl).password
    if (password.length >= 8) {
      markers.add(password)
      const decoded = decodeURIComponent(password)
      if (decoded.length >= 8) markers.add(decoded)
    }
  } catch {
    // Non-URL DSNs remain protected as complete strings.
  }
  if (scenario.call?.inputOverride !== undefined) {
    const boundValues = new Set<string>()
    collectStringValues(scenario.command.input, boundValues)
    const overrideValues = new Set<string>()
    collectStringValues(scenario.call.inputOverride, overrideValues)
    for (const value of overrideValues) {
      if (value.length >= 8 && !boundValues.has(value)) {
        markers.add(value)
      }
    }
  }
  return [...markers]
}

function assertNoPrivateMarkers(text: string, markers: readonly string[], label: string): void {
  for (const marker of markers) {
    expect(text.includes(marker), `${label} leaked a private marker`).toBe(false)
  }
}

function buildExpectedNormalRequest(
  call: ScenarioCall,
  command: AnalyzeCommissionV2Command,
): Record<string, unknown> {
  if (call.tool === 'calculateRunQuote') {
    const args = call.args as CalculateRunQuoteInput
    return {
      answers: args.answers,
      commandId: command.commandId,
      input: command.input,
      ...(args.intendedUse !== undefined ? { intendedUse: args.intendedUse } : {}),
      mode: V2_COMMISSION_AGENT_MODE,
      schemaVersion: V2_SCHEMA_VERSION,
      selections: args.selections,
    }
  }
  const args = call.args as CalculateRunScheduleInput
  return {
    commandId: command.commandId,
    estimatedTurnaroundWorkingDays: args.estimatedTurnaroundWorkingDays,
    input: command.input,
    mode: V2_COMMISSION_AGENT_MODE,
    projectionOrigin: 'proposed_start',
    ...(args.proposedDeliveryDate !== undefined
      ? { proposedDeliveryDate: args.proposedDeliveryDate }
      : {}),
    proposedStartDate: args.proposedStartDate,
    ...(args.quoteRef !== undefined ? { quoteRef: args.quoteRef } : {}),
    schemaVersion: V2_SCHEMA_VERSION,
  }
}

function assertCapturedExchange(
  exchange: ObservedExchange,
  call: ScenarioCall,
  command: AnalyzeCommissionV2Command,
  expectedLedger: RetryLedger,
  privateMarkers: readonly string[],
): unknown {
  const expectedPath = ENDPOINT_PATHS[call.tool]
  const parsedOriginal: unknown = JSON.parse(exchange.originalBody)
  expect(
    isStrictJsonEqual(parsedOriginal, buildExpectedNormalRequest(call, command)),
    `normal scoped ${call.tool} request must match bound context and model args only`,
  ).toBe(true)

  // Schedule 403 intentionally forwards the caller-supplied foreign quoteRef; scan the rest of the verified request.
  const outboundBodyToScan =
    call.tool === 'calculateRunSchedule' &&
    call.status === 403 &&
    (call.args as CalculateRunScheduleInput).quoteRef !== undefined
      ? JSON.stringify({ ...(parsedOriginal as Record<string, unknown>), quoteRef: undefined })
      : exchange.originalBody
  assertNoPrivateMarkers(outboundBodyToScan, privateMarkers, 'outbound request body')
  assertNoPrivateMarkers(exchange.rawResponseBody, privateMarkers, `${call.tool} HTTP response`)

  expect({
    after: exchange.after,
    before: exchange.before,
    cache: exchange.cache,
    challenge: exchange.challenge,
    contentType: exchange.contentType,
    credentials: exchange.credentials,
    method: exchange.method,
    originalAccept: exchange.originalAccept,
    originalBodyHasBearer: exchange.originalBodyHasBearer,
    originalContentType: exchange.originalContentType,
    originalHasBearer: exchange.originalHasBearer,
    path: exchange.path,
    redirect: exchange.redirect,
    requestPath: exchange.requestPath,
    sentHasAuthorization: exchange.sentHasAuthorization,
    status: exchange.status,
    tool: exchange.tool,
  }).toEqual({
    after: expectedLedger,
    before: expectedLedger,
    cache: 'no-store',
    challenge: call.status === 401 ? 'Bearer' : null,
    contentType: call.status === 200 ? 'application/json' : 'application/problem+json',
    credentials: 'omit',
    method: 'POST',
    originalAccept: 'application/json, application/problem+json',
    originalBodyHasBearer: false,
    originalContentType: 'application/json',
    originalHasBearer: true,
    path: expectedPath,
    redirect: 'error',
    requestPath: expectedPath,
    sentHasAuthorization: !call.omitAuthorization,
    status: call.status,
    tool: call.tool,
  })

  const parsedResponse: unknown = JSON.parse(exchange.rawResponseBody)
  expect(hasPrivateQueueMetadata(parsedResponse)).toBe(false)
  expect(typeof parsedResponse === 'object' && parsedResponse !== null).toBe(true)
  expect(Array.isArray(parsedResponse)).toBe(false)
  expect(call.status === 200 ? true : parsedResponse).toEqual(
    call.status === 200 ? true : call.problem,
  )
  return parsedResponse
}

function assertModelExposure(
  incoming: Parameters<Model['doGenerate']>[0][],
  scenario: Scenario,
  parsedResponse: unknown,
  privateMarkers: readonly string[],
  modelForbiddenIds: readonly string[],
  initialModelForbiddenIds: readonly string[],
): void {
  const { call, workerCode } = scenario
  const exposedToolNames = (incoming[0]?.tools ?? [])
    .filter(tool => tool.type === 'function')
    .map(tool => tool.name)
    .toSorted()
  expect(exposedToolNames).toEqual(call ? ['calculateRunQuote', 'calculateRunSchedule'] : [])

  assertNoPrivateMarkers(
    JSON.stringify(incoming[0] ?? ''),
    initialModelForbiddenIds,
    'initial model request',
  )
  assertNoPrivateMarkers(
    JSON.stringify(incoming),
    [...privateMarkers, ...modelForbiddenIds],
    'model traffic',
  )

  const modelToolResults = (incoming[1]?.prompt ?? [])
    .filter(message => message.role === 'tool')
    .flatMap(message => message.content)
    .filter(part => part.type === 'tool-result')
    .map(part => ({
      output: part.output,
      toolCallId: part.toolCallId,
      toolName: part.toolName,
    }))
  const allowed = workerCode === 'Completed'
  expect(modelToolResults).toEqual(
    allowed && call
      ? [
          {
            output: { type: 'json', value: parsedResponse },
            toolCallId: 'calculation-0',
            toolName: call.tool,
          },
        ]
      : [],
  )
  const actualValue =
    modelToolResults[0]?.output.type === 'json' ? modelToolResults[0].output.value : undefined
  expect(allowed ? isStrictJsonEqual(actualValue, parsedResponse) : true).toBe(true)
}

function assertWorkerEvents(
  events: readonly EventRow[],
  { call, workerCode }: Scenario,
  privateMarkers: readonly string[],
): void {
  for (const row of events) {
    validateV2Event(row.payload)
    expect(hasPrivateQueueMetadata(row.payload.payload)).toBe(false)
  }
  assertNoPrivateMarkers(JSON.stringify(events), privateMarkers, 'agent_events')

  const rejected = call === undefined
  const allowed = workerCode === 'Completed'
  const outcomeEvent = allowed ? 'CommissionAnalysisCompleted' : 'CommissionAnalysisFailed'
  expect(events.map(event => event.event_type).toSorted()).toEqual(
    rejected ? [] : [outcomeEvent, 'CommissionAnalysisStarted', 'CommissionToolCallRecorded'],
  )

  const toolPayload = events.find(event => event.event_type === 'CommissionToolCallRecorded')
    ?.payload.payload as Record<string, unknown> | undefined
  const anyDuration = expect.any(Number) as unknown
  const summary =
    call?.status === 200 ? { kind: 'Calculation', recordCount: 1 } : { kind: 'NoResult' }
  const warnings =
    call?.status === 200 && call.tool === 'calculateRunSchedule'
      ? ['CapacityExceeded', 'RushDeadline']
      : []
  const expectedToolPayload = call
    ? {
        durationMs: anyDuration,
        origin: 'Model',
        status: call.status === 200 ? 'Succeeded' : 'Failed',
        summary,
        tool: call.tool,
        warnings,
      }
    : undefined
  expect(toolPayload).toEqual(expectedToolPayload)
  expect(call ? Number(toolPayload?.durationMs) : 0).toBeGreaterThanOrEqual(0)

  const failure = events.find(event => event.event_type === 'CommissionAnalysisFailed')
  const expectedFailure =
    workerCode === 'AuthorizationDenied' || workerCode === 'StaleInput'
      ? {
          code: workerCode,
          retryable: false,
          safeMessage: V2_NON_RETRYABLE_SAFE_MESSAGES[workerCode],
        }
      : undefined
  expect(failure?.payload.payload).toEqual(expectedFailure)
}

function writeVerifiedResultFile(
  resultPath: string,
  rawResponseBody: string,
  forbiddenMarkers: readonly string[],
): void {
  const resultContent = rawResponseBody.trim()
  assertNoPrivateMarkers(resultContent, forbiddenMarkers, 'result file')
  const parsed: unknown = JSON.parse(resultContent)
  expect(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)).toBe(true)
  expect(hasPrivateQueueMetadata(parsed)).toBe(false)
  writeFileSync(resultPath, resultContent, { encoding: 'utf8', mode: 0o600 })
}

function sanitizeExchangeLog(
  commandId: string,
  runId: string,
  exchange: ObservedExchange,
  parsedResponse: unknown,
): Record<string, unknown> {
  const base = {
    cache: exchange.cache,
    challenge: exchange.challenge,
    commandId,
    contentType: exchange.contentType,
    inputOverrideKeys: exchange.inputOverrideKeys,
    omitAuthorization: exchange.omitAuthorization,
    path: exchange.path,
    retryLedger: { after: exchange.after, before: exchange.before },
    runId,
    status: exchange.status,
    tool: exchange.tool,
  }
  if (exchange.status !== 200) {
    return { ...base, problem: parsedResponse }
  }
  if (exchange.tool === 'calculateRunQuote') {
    const result = parsedResponse as AuthorizedQuoteCalculationResult
    return {
      ...base,
      addOnLineCount: result.addOnLines.length,
      addOnsSubtotal: result.addOnsSubtotal,
      basePrice: result.basePrice,
      calculationId: result.calculationId,
      catalogMutated: result.catalogMutated,
      commitment: result.commitment,
      customItemsSubtotal: result.customItemsSubtotal,
      estimatedTurnaroundWorkingDays: result.estimatedTurnaroundWorkingDays,
      quoteRef: result.quoteRef,
      serviceId: result.serviceId,
      serviceRevision: result.serviceRevision,
      totalAmount: result.totalAmount,
    }
  }
  const result = parsedResponse as AuthorizedScheduleCalculationResult
  return {
    ...base,
    alternativesOutcome: result.alternatives.outcome,
    calculationId: result.calculationId,
    confirmationRequired: result.capacity.confirmationRequired,
    earliestFeasibleDeliveryDate: result.dates.earliestFeasibleDeliveryDate,
    estimatedTurnaroundWorkingDays: result.turnaround.estimatedTurnaroundWorkingDays,
    exceedsSoftLimit: result.capacity.exceedsSoftLimit,
    holdMutated: result.holdMutated,
    partialWorkingDaysCount: result.turnaround.partialWorkingDaysCount,
    peakCount: result.capacity.peakCount,
    projectedDeliveryDate: result.dates.projectedDeliveryDate,
    projectMutated: result.projectMutated,
    proposalMutated: result.proposalMutated,
    quoteRef: result.quoteRef,
    redactedForCommissionOnly: result.redactedForCommissionOnly,
    riskState: result.capacity.riskState,
    scheduleRef: result.scheduleRef,
    snapshotImmutable: result.snapshotImmutable,
    softLimit: result.capacity.softLimit,
    timeZone: result.timeZone,
  }
}

function writeSanitizedLog(record: Record<string, unknown>, forbiddenMarkers: readonly string[]) {
  const line = JSON.stringify(record)
  assertNoPrivateMarkers(line, forbiddenMarkers, 'sanitized stdout log')
  process.stdout.write(`${line}\n`)
}
