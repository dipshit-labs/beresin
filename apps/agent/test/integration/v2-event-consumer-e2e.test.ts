import type { Content, Model } from '../../src/mastra/agents/model-adapter/test-fixtures.ts'
import type { BriefEvidenceReadLocator } from '../../src/v2/brief-evidence-client.ts'
import type { AnalyzeCommissionV2Command } from '../../src/v2/types.ts'

import { Agent } from '@mastra/core/agent'
import { expect, it } from 'vitest'

import { createAgentPool } from '../../src/db/client.ts'
import { createBriefEvidenceClient } from '../../src/v2/brief-evidence-client.ts'
import { createReadBriefEvidenceTool } from '../../src/v2/brief-evidence-tool.ts'
import { createV2MastraModelAdapter } from '../../src/v2/model-adapter.ts'
import { v2CommissionRequestContextSchema } from '../../src/v2/request-context.ts'
import { V2CommissionWorker } from '../../src/worker/v2-commission-worker.ts'

interface E2EScenario {
  blockId: string
  briefId: string
  command: AnalyzeCommissionV2Command
  deployment: string
  expectedTerminalCode: string
  fixtureGeneration: number
  mode: 'completed' | 'clarification' | 'denied_401' | 'replay_only'
  questionId?: string
  serviceId: string
}

const scenario: E2EScenario | undefined = process.env.V2_EVENT_CONSUMER_E2E_SCENARIO
  ? (JSON.parse(process.env.V2_EVENT_CONSUMER_E2E_SCENARIO) as E2EScenario)
  : undefined

const expectedByMode: Record<
  E2EScenario['mode'],
  {
    alreadyProcessed: boolean
    httpStatuses: number[]
    inferenceCalls: number
    status?: string
  }
> = {
  clarification: {
    alreadyProcessed: false,
    httpStatuses: [200],
    inferenceCalls: 2,
    status: 'ClarificationNeeded',
  },
  completed: {
    alreadyProcessed: false,
    httpStatuses: [200, 200],
    inferenceCalls: 2,
    status: 'Completed',
  },
  denied_401: {
    alreadyProcessed: false,
    httpStatuses: [401],
    inferenceCalls: 1,
    status: 'Failed',
  },
  replay_only: {
    alreadyProcessed: true,
    httpStatuses: [],
    inferenceCalls: 0,
  },
}

// Launched by Go's TestV2ProducerWorkerBriefEvidenceConsumerE2E with a Go-producer-committed
// command, real private Go HTTPS Brief evidence listener, and migrated PostgreSQL database.
it.skipIf(!scenario)(
  'executes a Go-committed v2 job through private HTTPS Brief reads and emits canonical v2 events',
  async () => {
    if (!scenario) throw new Error('V2_EVENT_CONSUMER_E2E_SCENARIO is required')

    const {
      blockId,
      briefId,
      command,
      deployment,
      expectedTerminalCode,
      fixtureGeneration,
      mode,
      questionId,
      serviceId,
    } = scenario
    const { commandId, input } = command
    const { runId } = input
    const pool = createAgentPool(process.env.V2_EVENT_CONSUMER_E2E_DB!)
    try {
      const role = await pool.query<{ current_user: string }>('SELECT current_user')
      expect(role.rows[0]?.current_user).toBe('beresin_agent')

      // Confirm business tables are unreadable by the worker role on the v2 path.
      for (const query of [
        'SELECT count(*) FROM public.commissions',
        'SELECT count(*) FROM public.briefs',
        'SELECT count(*) FROM public.agent_briefs',
        'SELECT count(*) FROM public.drafts',
      ]) {
        await expect(pool.query(query)).rejects.toMatchObject({ code: '42501' })
      }

      const bearer = process.env.V2_EVENT_CONSUMER_E2E_BEARER!
      const invalidBearer = process.env.V2_EVENT_CONSUMER_E2E_INVALID_BEARER!
      const origin = process.env.V2_EVENT_CONSUMER_E2E_ORIGIN!

      const httpStatuses: number[] = []
      const httpChallenges: (string | null)[] = []
      const client = createBriefEvidenceClient({
        internalOrigin: origin,
        bearerToken: () => (mode === 'denied_401' ? invalidBearer : bearer),
        async fetch(url, init) {
          const response = await fetch(url, init)
          httpStatuses.push(response.status)
          httpChallenges.push(response.headers.get('www-authenticate'))
          expect(response.headers.get('cache-control')).toBe('no-store')
          return response
        },
      })

      const locators: BriefEvidenceReadLocator[] =
        mode === 'completed'
          ? [
              { kind: 'Field', pointer: '/preferredDeadline' },
              { blockId, kind: 'Block' },
            ]
          : [{ blockId, kind: 'Block' }]

      const toolCalls: Content = locators.map((locator, index) => ({
        type: 'tool-call',
        input: JSON.stringify({ locator }),
        toolCallId: `e2e-read-${index}`,
        toolName: 'readBriefEvidence',
      }))

      const incoming: Parameters<Model['doGenerate']>[0][] = []
      const model: Model = {
        modelId: 'v2-consumer-e2e-controlled',
        provider: 'local',
        specificationVersion: 'v3',
        supportedUrls: {},
        async doGenerate(options) {
          incoming.push(options)
          if (incoming.length === 1) {
            return {
              content: toolCalls,
              finishReason: { raw: undefined, unified: 'tool-calls' },
              warnings: [],
              usage: {
                inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
                outputTokens: { reasoning: 0, text: 1, total: 1 },
              },
            }
          }

          // Extract the exact passage returned by Go's private Brief evidence endpoint.
          const toolResults = options.prompt
            .filter(message => message.role === 'tool')
            .flatMap(message => message.content)
            .filter(part => part.type === 'tool-result')
            .filter(part => part.toolName === 'readBriefEvidence')
            .map(part => part.output)

          let returnedPassage = ''
          for (const out of toolResults) {
            if (
              out.type === 'json' &&
              typeof out.value === 'object' &&
              out.value !== null &&
              'passage' in out.value &&
              typeof out.value.passage === 'string'
            ) {
              returnedPassage = out.value.passage
            }
          }

          const decision =
            mode === 'clarification'
              ? {
                  decision: 'ClarificationNeeded',
                  questions: [
                    {
                      questionId: questionId ?? '50000000-0000-4000-8000-000000000901',
                      text: 'How many packaging variants are planned for the Makassar exhibition?',
                    },
                  ],
                }
              : {
                  decision: 'Completed',
                  result: {
                    changeGroups: [
                      {
                        changeGroupId: '70000000-0000-4000-8000-000000000901',
                        dependsOn: [],
                        terms: {
                          scope: {
                            deliverables: ['Print-ready CMYK artwork', 'Web preview PNG'],
                            exclusions: ['Physical print production'],
                            description:
                              'Cocoa motif chocolate bar packaging artwork for the Makassar exhibition.',
                          },
                          usageRights: {
                            kind: 'Commercial',
                            terms: 'Commercial exhibition packaging print rights.',
                          },
                        },
                      },
                    ],
                    findings: [
                      {
                        kind: 'Fact',
                        text: 'Client requested cocoa motif artwork for exhibition chocolate packaging with a February deadline.',
                        citations: [
                          {
                            locator: {
                              blockId,
                              kind: 'Block',
                              quote: returnedPassage,
                            },
                            source: {
                              id: briefId,
                              kind: 'Brief',
                              revision: input.briefVersion,
                            },
                          },
                          {
                            locator: {
                              kind: 'Field',
                              pointer: '/preferredDeadline',
                            },
                            source: {
                              id: briefId,
                              kind: 'Brief',
                              revision: input.briefVersion,
                            },
                          },
                        ],
                      },
                      {
                        kind: 'Fact',
                        text: 'Configured Service policy defines the included revisions.',
                        citations: [
                          {
                            locator: {
                              kind: 'Field',
                              pointer: '/includedRevisions',
                            },
                            source: {
                              id: serviceId,
                              kind: 'ServicePolicy',
                              revision: input.serviceRevision,
                            },
                          },
                        ],
                      },
                    ],
                    suggestedQuestions: [
                      {
                        questionId: '50000000-0000-4000-8000-000000000902',
                        text: 'Do you already have die-cut box dimensions from the printer?',
                      },
                    ],
                    unknowns: [
                      {
                        description: 'Exact box dieline dimensions were not stated in the Brief.',
                        topic: 'Scope',
                      },
                    ],
                  },
                }

          return {
            content: [{ type: 'text', text: JSON.stringify(decision) }],
            finishReason: { raw: undefined, unified: 'stop' },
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

      const agent = new Agent({
        id: 'v2-consumer-e2e-agent',
        name: 'V2 consumer E2E agent',
        errorProcessorDefaults: false,
        instructions: 'Read bound Brief evidence and return a cited v2 analysis decision.',
        maxProcessorRetries: 0,
        maxRetries: 0,
        model,
        requestContextSchema: v2CommissionRequestContextSchema,
      })

      const worker = new V2CommissionWorker({
        briefEvidenceTool: createReadBriefEvidenceTool({ client }),
        deployment,
        expectedFixtureGeneration: fixtureGeneration,
        modelAdapter: createV2MastraModelAdapter(agent),
        pool,
        retryBaseDelayMs: 0,
        workerId: 'v2-consumer-e2e-worker',
      })

      const disposition = await worker.processNextCommand()
      const expected = expectedByMode[mode]
      expect(disposition).toMatchObject({
        claimed: true,
        commandId,
        ...(expected.alreadyProcessed ? { alreadyProcessed: true } : {}),
        ...(expected.status ? { status: expected.status } : {}),
      })
      expect(disposition.alreadyProcessed ?? false).toBe(expected.alreadyProcessed)
      expect(incoming).toHaveLength(expected.inferenceCalls)
      expect(httpStatuses).toEqual(expected.httpStatuses)
      expect(httpChallenges).toEqual(
        expected.httpStatuses.map(status => (status === 401 ? 'Bearer' : null)),
      )

      const ledgerRow = await pool.query<{
        ledger: { extraAttempts: unknown[] }
        terminal_failure_code: string | null
      }>(
        `SELECT ledger, terminal_failure_code
         FROM agent_workflow.inference_retry_budgets
         WHERE run_id = $1 AND command_id = $2`,
        [runId, commandId],
      )
      expect(ledgerRow.rows).toHaveLength(1)
      expect(ledgerRow.rows[0]?.ledger.extraAttempts).toEqual([])
      expect(ledgerRow.rows[0]?.terminal_failure_code).toBe(expectedTerminalCode)

      process.stdout.write(
        `${JSON.stringify({
          alreadyProcessed: disposition.alreadyProcessed ?? false,
          commandId,
          disposition: disposition.status,
          extraAttempts: ledgerRow.rows[0]?.ledger.extraAttempts.length ?? -1,
          httpStatuses,
          inferenceCalls: incoming.length,
          mode,
          runId,
          terminalFailureCode: ledgerRow.rows[0]?.terminal_failure_code,
        })}\n`,
      )
      process.stdout.write('v2-event-consumer-e2e:verified\n')
    } finally {
      await pool.end()
    }
  },
)
