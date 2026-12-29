import type { Content, Model } from '../../src/mastra/agents/model-adapter/test-fixtures.ts'
import type { BriefEvidenceReadRequest } from '../../src/v2/brief-evidence-client.ts'
import type { AnalyzeCommissionV2Command } from '../../src/v2/types.ts'

import { Agent } from '@mastra/core/agent'
import { expect, it } from 'vitest'

import { createAgentPool } from '../../src/db/client.ts'
import { createBriefEvidenceClient } from '../../src/v2/brief-evidence-client.ts'
import { createReadBriefEvidenceTool } from '../../src/v2/brief-evidence-tool.ts'
import { createV2MastraModelAdapter } from '../../src/v2/model-adapter.ts'
import { v2CommissionRequestContextSchema } from '../../src/v2/request-context.ts'
import { V2CommissionWorker } from '../../src/worker/v2-commission-worker.ts'
import { buildV2AnalysisResult } from './worker-test-harness.ts'

interface Scenario {
  command: AnalyzeCommissionV2Command
  deployment: string
  workerCode: string
  reads: { Request: BriefEvidenceReadRequest; Response: unknown; Status: number }[]
}

const scenario: Scenario | undefined = process.env.BRIEF_EVIDENCE_E2E_SCENARIO
  ? (JSON.parse(process.env.BRIEF_EVIDENCE_E2E_SCENARIO) as Scenario)
  : undefined

// Launched by Go's TestPrivateBriefEvidenceWorker with its private HTTPS listener
// and disposable, fully migrated PostgreSQL database.
it.skipIf(!scenario)('reads Brief evidence through the private Go listener', async () => {
  if (!scenario) throw new Error('Go integration scenario is required')
  const { command, deployment, reads, workerCode } = scenario
  const { commandId, input } = command
  const { runId } = input
  const pool = createAgentPool(process.env.BRIEF_EVIDENCE_E2E_DB!)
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

    const incoming = new Array<Parameters<Model['doGenerate']>[0]>()
    const bearer = process.env.BRIEF_EVIDENCE_E2E_BEARER!
    const invalidBearer = process.env.BRIEF_EVIDENCE_E2E_INVALID_BEARER!
    const origin = process.env.BRIEF_EVIDENCE_E2E_ORIGIN!
    const firstSuccess = Promise.withResolvers<void>()
    const mixed = reads.some(read => read.Status === 200) && reads.some(read => read.Status === 401)
    let requests = 0
    const exchanges: {
      after: unknown
      authorizedHeaderOnly: boolean
      before: unknown
      cache: string | null
      challenge: string | null
      method: string | undefined
      path: string
      request: BriefEvidenceReadRequest
      response: unknown
      status: number
    }[] = []
    const client = createBriefEvidenceClient({
      internalOrigin: origin,
      bearerToken: () => (reads[requests]?.Status === 401 ? invalidBearer : bearer),
      async fetch(url, init) {
        const expectedStatus = reads[requests]?.Status
        requests += 1
        // Let the successful tool finish before Go rejects its sibling. Both
        // calls come from the same provider step and use the real HTTPS client.
        if (mixed && expectedStatus === 401) await firstSuccess.promise
        const sentBearer = expectedStatus === 401 ? invalidBearer : bearer
        // Observe the real transport without changing requests or responses.
        const before = (await readLedger())?.ledger
        const response = await fetch(url, init)
        const requestBody = String(init?.body)
        exchanges.push({
          after: (await readLedger())?.ledger,
          before,
          cache: response.headers.get('cache-control'),
          challenge: response.headers.get('www-authenticate'),
          method: init?.method,
          path: new URL(response.url).pathname,
          request: JSON.parse(requestBody) as BriefEvidenceReadRequest,
          response: (await response.clone().json()) as unknown,
          status: response.status,
          authorizedHeaderOnly:
            new Headers(init?.headers).get('authorization') === `Bearer ${sentBearer}` &&
            !requestBody.includes(bearer) &&
            !requestBody.includes(invalidBearer),
        })
        return response
      },
    })

    const decision = JSON.stringify({ decision: 'Completed', result: buildV2AnalysisResult() })
    const toolCalls: Content = reads.map(({ Request }, index) => ({
      type: 'tool-call',
      input: JSON.stringify({ locator: Request.locator }),
      toolCallId: `brief-read-${index}`,
      toolName: 'readBriefEvidence',
    }))
    const model: Model = {
      modelId: 'private-evidence-test',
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
    const agent = new Agent({
      id: 'private-evidence-test',
      name: 'Private Brief evidence integration',
      errorProcessorDefaults: false,
      instructions: 'Read only the bound Brief evidence.',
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
      workerId: 'private-evidence-test',
      briefEvidenceTool: createReadBriefEvidenceTool({
        client,
        onToolCall: record => {
          if (record.status === 'Succeeded') firstSuccess.resolve()
        },
      }),
    })

    const disposition = await worker.processNextCommand()
    const rejected = reads.length === 0
    const allowed = workerCode === 'Completed'
    expect(disposition).toMatchObject({
      claimed: true,
      commandId,
      ...(rejected
        ? { rejectionReason: workerCode, status: 'DeadLettered' }
        : { status: allowed ? 'Completed' : 'Failed' }),
    })
    expect(incoming).toHaveLength(rejected ? 0 : allowed ? 2 : 1)

    const terminalLedger = await readLedger()
    const expectedLedger = { commandId, extraAttempts: [], runId, schemaVersion: 2 }
    expect(terminalLedger).toEqual(
      rejected ? undefined : { ledger: expectedLedger, terminal_failure_code: workerCode },
    )

    const events = (
      await pool.query<{ event_type: string; payload: { payload: unknown } }>(
        `SELECT event_type, payload FROM agent_events WHERE command_id = $1
         ORDER BY payload #>> '{payload,status}'`,
        [commandId],
      )
    ).rows
    assertWorkerEvents(events, scenario)

    const privateMarkers = privateFixtureMarkers(bearer, invalidBearer)
    assertModelExposure(incoming, scenario, privateMarkers)
    const eventWire = JSON.stringify(events)
    for (const marker of privateMarkers) {
      expect(eventWire.includes(marker)).toBe(false)
    }

    expect(requests).toBe(reads.length)
    expect(exchanges).toHaveLength(reads.length)
    for (const { Request, Response, Status: status } of reads) {
      const exchange = exchanges.find(entry => entry.request.locator.kind === Request.locator.kind)
      expect(exchange).toEqual({
        after: expectedLedger,
        authorizedHeaderOnly: true,
        before: expectedLedger,
        cache: 'no-store',
        challenge: status === 401 ? 'Bearer' : null,
        method: 'POST',
        path: '/internal/v2/analysis-runs/brief-evidence',
        request: Request,
        response: Response,
        status,
      })
      process.stdout.write(
        `${JSON.stringify({
          commandId,
          locator: exchange?.request.locator,
          response: exchange?.response,
          retryLedger: { after: exchange?.after, before: exchange?.before },
          runId,
          source: exchange?.request.source,
          status: exchange?.status,
        })}\n`,
      )
    }
    process.stdout.write(
      `${JSON.stringify({
        disposition: disposition.status,
        inferenceCalls: incoming.length,
        rejectionReason: disposition.rejectionReason,
        requests,
        terminalLedger,
      })}\n`,
    )
    process.stdout.write('private-brief-evidence:verified\n')
  } finally {
    await pool.end()
  }
})

function assertModelExposure(
  incoming: Parameters<Model['doGenerate']>[0][],
  scenario: Scenario,
  privateMarkers: string[],
) {
  const { reads, workerCode } = scenario
  const exposedTool = incoming[0]?.tools?.find(
    tool => tool.type === 'function' && tool.name === 'readBriefEvidence',
  )
  const toolInputKeys =
    exposedTool?.type === 'function' ? Object.keys(exposedTool.inputSchema.properties ?? {}) : []
  expect(toolInputKeys).toEqual(reads.length === 0 ? [] : ['locator'])
  const modelReadResults = incoming[1]?.prompt
    .filter(message => message.role === 'tool')
    .flatMap(message => message.content)
    .filter(part => part.type === 'tool-result')
    .filter(part => part.toolName === 'readBriefEvidence')
    .map(part => part.output)
  expect(modelReadResults ?? []).toEqual(
    workerCode === 'Completed' ? reads.map(read => ({ type: 'json', value: read.Response })) : [],
  )

  const modelWire = JSON.stringify(incoming)
  const { command, deployment } = scenario
  for (const marker of [
    ...privateMarkers,
    command.commandId,
    command.input.runId,
    command.input.commissionId,
    command.input.workspaceId,
    deployment,
  ]) {
    expect(modelWire.includes(marker)).toBe(false)
  }
}

function privateFixtureMarkers(bearer: string, invalidBearer: string) {
  return [
    bearer,
    invalidBearer,
    'Fictional Brief for a different Commission.',
    'Fictional replacement passage.',
    'fixture@example.test',
  ]
}

function assertWorkerEvents(
  events: { event_type: string; payload: { payload: unknown } }[],
  { reads, workerCode }: Scenario,
) {
  const rejected = reads.length === 0
  const allowed = workerCode === 'Completed'
  const outcomeEvent = allowed ? 'CommissionAnalysisCompleted' : 'CommissionAnalysisFailed'
  expect(events.map(event => event.event_type).toSorted()).toEqual(
    rejected
      ? []
      : [
          outcomeEvent,
          'CommissionAnalysisStarted',
          ...reads.map(() => 'CommissionToolCallRecorded'),
        ],
  )
  const toolEvents = events.filter(event => event.event_type === 'CommissionToolCallRecorded')
  const expectedToolOutcomes = reads
    .map(read => ({
      durationMs: expect.any(Number),
      origin: 'Model',
      status: read.Status === 200 ? 'Succeeded' : 'Failed',
      summary: read.Status === 200 ? { kind: 'SourceRead', recordCount: 1 } : { kind: 'NoResult' },
      tool: 'readBriefEvidence',
      warnings: [],
    }))
    .toSorted((left, right) => left.status.localeCompare(right.status))
  expect(toolEvents.map(event => event.payload.payload)).toEqual(expectedToolOutcomes)
  const failure = events.find(event => event.event_type === 'CommissionAnalysisFailed')
  expect(failure?.payload.payload).toEqual(
    allowed || rejected
      ? undefined
      : {
          code: workerCode,
          retryable: false,
          safeMessage:
            workerCode === 'StaleInput'
              ? 'The Commission changed before analysis finished.'
              : 'Analysis could not access its inputs.',
        },
  )
}
