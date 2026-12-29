import type pg from 'pg'

import type { V2AgentEvent, V2AnalysisResult } from '../../src/v2/events.ts'
import type { AnalyzeCommissionV2Command, RunInput } from '../../src/v2/types.ts'
import type { CommissionWorkerOptions } from '../../src/worker/types.ts'
import type { V2CommissionWorkerOptions } from '../../src/worker/v2-commission-worker.ts'
import type { IsolatedAgentTestEnv } from '../pg-harness.ts'

import { afterAll, beforeAll, beforeEach, expect } from 'vitest'

import { validateEvent, validateRetryBudgetLedger } from '../../src/contracts/messages.ts'
import { createStubCommissionModelAdapter } from '../../src/mastra/agents/model-adapter/stub-adapter.ts'
import { hasPrivateQueueMetadata, validateV2Event } from '../../src/v2/events.ts'
import { CommissionWorker } from '../../src/worker/commission-worker.ts'
import { V2CommissionWorker } from '../../src/worker/v2-commission-worker.ts'
import {
  enqueueAnalyzeCommand,
  FIXTURE_REFERENCE_TIME,
  seedSyntheticWorkspaces,
  WORKSPACE_A,
} from '../fixtures.ts'
import { createIsolatedAgentTestEnv } from '../pg-harness.ts'

const clear = {
  commandId: WORKSPACE_A.clearCommandId,
  commissionId: WORKSPACE_A.clearCommissionId,
  runId: WORKSPACE_A.clearRunId,
  workspaceId: WORKSPACE_A.workspaceId,
}
const clearId = [clear.commandId]
const ambiguous = {
  commandId: WORKSPACE_A.ambiguousCommandId,
  commissionId: WORKSPACE_A.ambiguousCommissionId,
  runId: WORKSPACE_A.ambiguousRunId,
  workspaceId: WORKSPACE_A.workspaceId,
}
const resumeCmd1 = '40000000-0000-4000-8000-000000000011'
const resumeCmd2 = '40000000-0000-4000-8000-000000000012'
export const V2_TEST_DEPLOYMENT = 'competition-wib-01'

export function buildV2RunInput(overrides: Partial<RunInput> = {}): RunInput {
  const briefVersion = overrides.briefVersion ?? 1
  return {
    autonomousRoundAvailable: true,
    briefVersion,
    commissionId: WORKSPACE_A.clearCommissionId,
    replies: [],
    runId: WORKSPACE_A.clearRunId,
    serviceId: WORKSPACE_A.avatarServiceId,
    serviceRevision: 2,
    workspaceId: WORKSPACE_A.workspaceId,
    instructionRefs: [
      {
        id: '20000000-0000-4000-8000-000000000205',
        kind: 'DesignerInstruction',
        revision: 1,
      },
      {
        id: '20000000-0000-4000-8000-000000000206',
        kind: 'DesignerInstruction',
        revision: 3,
      },
    ],
    selectedSources: [
      {
        id: WORKSPACE_A.clearBriefId,
        kind: 'Brief',
        revision: briefVersion,
      },
      {
        id: WORKSPACE_A.avatarServiceId,
        kind: 'ServicePolicy',
        revision: 2,
      },
      {
        id: '20000000-0000-4000-8000-000000000207',
        kind: 'RequestFormField',
        revision: 1,
      },
    ],
    ...overrides,
  }
}

export function buildV2AnalysisResult(overrides: Partial<V2AnalysisResult> = {}): V2AnalysisResult {
  return {
    suggestedQuestions: [],
    unknowns: [],
    changeGroups: [
      {
        changeGroupId: '70000000-0000-4000-8000-000000000201',
        dependsOn: [],
        terms: {
          usageRights: {
            kind: 'Personal',
            terms: 'Personal streaming avatar usage only.',
          },
        },
      },
    ],
    findings: [
      {
        kind: 'Fact',
        text: 'Client requested a half-body character illustration for personal use.',
        citations: [
          {
            locator: {
              kind: 'Field',
              pointer: '/preferredDeadline',
            },
            source: {
              id: WORKSPACE_A.clearBriefId,
              kind: 'Brief',
              revision: 1,
            },
          },
        ],
      },
    ],
    ...overrides,
  }
}

export function setupWorkerHarness() {
  let currentEnv: IsolatedAgentTestEnv | undefined

  function getEnv(): IsolatedAgentTestEnv {
    if (!currentEnv) {
      throw new Error('Worker test harness is not initialized.')
    }
    return currentEnv
  }

  beforeAll(async () => {
    currentEnv = await createIsolatedAgentTestEnv()
    await seedSyntheticWorkspaces(currentEnv.adminPool)
  })

  beforeEach(async () => {
    await getEnv().adminPool.query(`
      DELETE FROM agent_events;
      DELETE FROM agent_commands;
      DELETE FROM public.analysis_queue_generations;
      DELETE FROM clarifications;
      DELETE FROM agent_workflow.inference_retry_budgets;
      DELETE FROM agent_workflow.processed_commands;
      DELETE FROM agent_workflow.workflow_checkpoints;
      UPDATE agent_runs
      SET brief_version = 1,
          clarification_id = NULL,
          reply_revision = NULL,
          status = 'Queued',
          invalidated = FALSE;
    `)
  })

  afterAll(async () => {
    await currentEnv?.cleanup()
  })

  function createWorker(options: Partial<CommissionWorkerOptions> = {}) {
    return new CommissionWorker({
      modelAdapter: createStubCommissionModelAdapter(),
      pool: getEnv().agentPool,
      workerId: 'worker-a',
      now: () => FIXTURE_REFERENCE_TIME,
      ...options,
    })
  }

  async function readEvents() {
    const { rows } = await getEnv().adminPool.query<{ payload: unknown }>(
      'SELECT payload FROM agent_events',
    )
    return rows.map(({ payload }) => validateEvent(payload))
  }

  async function readCheckpoint(runId: string = clear.runId) {
    const { rows } = await getEnv().adminPool.query<{
      state: Record<string, unknown>
      status: string
    }>('SELECT status, state FROM agent_workflow.workflow_checkpoints WHERE run_id = $1', [runId])
    return rows[0]
  }

  async function readRetryBudget(runId: string = clear.runId) {
    const { rows } = await getEnv().adminPool.query<{
      active_attempt_id: string | null
      active_operation_id: string | null
      last_failure_reason: string | null
      ledger: unknown
      status: string
      terminal_failure_code: string | null
      operations: Array<{
        attemptId?: string
        commandId: string
        operationId: string
        outcome?: { code?: string; kind: string; reason?: string }
        status: string
        stepKey: string
      }>
    }>(
      `SELECT status, terminal_failure_code, last_failure_reason, active_operation_id,
              active_attempt_id, ledger, operations
       FROM agent_workflow.inference_retry_budgets
       WHERE run_id = $1`,
      [runId],
    )
    const row = rows[0]
    if (!row) return undefined
    return { ...row, ledger: validateRetryBudgetLedger(row.ledger) }
  }

  async function readCommand() {
    const { rows } = await getEnv().adminPool.query<{
      claimed_by: string | null
      delay_ms: number
      is_future: boolean
      last_error: string | null
      lease_expires_at: Date | null
      status: string
    }>(
      `SELECT status, attempts, last_error, claimed_by, lease_expires_at,
              available_at > now() AS is_future,
              (EXTRACT(EPOCH FROM available_at - updated_at) * 1000)::float8 AS delay_ms
       FROM agent_commands WHERE id = $1`,
      clearId,
    )
    return rows[0]
  }

  async function readCommandById(commandId: string) {
    const { rows } = await getEnv().adminPool.query<{ last_error: string | null; status: string }>(
      'SELECT status, last_error FROM agent_commands WHERE id = $1',
      [commandId],
    )
    return rows[0]
  }

  const makeAvailable = () =>
    getEnv().adminPool.query(
      'UPDATE agent_commands SET available_at = now() WHERE id = $1',
      clearId,
    )

  const expireClaim = () =>
    getEnv().adminPool.query(
      'UPDATE agent_commands SET lease_expires_at = clock_timestamp() WHERE id = $1',
      clearId,
    )

  async function whileLocked<T>(
    query: string,
    run: () => Promise<T>,
    values?: string[],
  ): Promise<T> {
    const client = await getEnv().adminPool.connect()
    try {
      await client.query('BEGIN')
      await client.query(query, values)
      return await run()
    } finally {
      try {
        await client.query('ROLLBACK')
      } finally {
        client.release()
      }
    }
  }

  async function withV2ResetLock<T>(
    run: (client: pg.PoolClient) => Promise<T>,
    options: { commit?: boolean; deployment?: string } = {},
  ): Promise<T> {
    const client = await getEnv().adminPool.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        'SELECT deployment, fixture_generation FROM public.analysis_queue_generations WHERE deployment = $1 FOR UPDATE',
        [options.deployment ?? V2_TEST_DEPLOYMENT],
      )
      const result = await run(client)
      await client.query(options.commit ? 'COMMIT' : 'ROLLBACK')
      return result
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw err
    } finally {
      client.release()
    }
  }

  const replayWithoutPayload = () =>
    getEnv().adminPool.query(
      `UPDATE agent_commands SET status = 'Pending', attempts = 0, payload = 'null'::jsonb WHERE id = $1`,
      clearId,
    )

  async function suspendAmbiguousWithDeadlineGap() {
    const deadlineQuestionId = '70000000-0000-4000-8000-000000000002'
    const usageQuestionId = '70000000-0000-4000-8000-000000000001'
    await getEnv().adminPool.query(
      `UPDATE briefs
       SET preferred_deadline = NULL,
           description = 'Maskot kedai kopi, belum pasti untuk penggunaan pribadi atau komersial.'
       WHERE commission_id = $1`,
      [ambiguous.commissionId],
    )
    await enqueueAnalyzeCommand(getEnv().adminPool, ambiguous)
    const worker = createWorker({
      modelAdapter: createStubCommissionModelAdapter({
        overridesByCommissionId: {
          [WORKSPACE_A.ambiguousCommissionId]: {
            clarificationQuestions: [
              {
                question: 'Apakah maskot ini untuk penggunaan pribadi atau promosi komersial?',
                questionId: usageQuestionId,
                topic: 'UsageRights',
              },
              {
                question: 'Bulan dan tahun berapa tenggat waktu yang diharapkan?',
                questionId: deadlineQuestionId,
                topic: 'Deadline',
              },
            ],
          },
        },
      }),
    })
    expect(await worker.processNextCommand()).toEqual({
      alreadyProcessed: false,
      claimed: true,
      commandId: ambiguous.commandId,
      status: 'ClarificationNeeded',
    })
    const clarificationEvent = (await readEvents()).find(
      event => event.type === 'CommissionClarificationNeeded',
    )!
    expect(clarificationEvent.commandType).toBe('AnalyzeCommission')
    expect(clarificationEvent.questions).toHaveLength(2)
    return {
      clarificationId: clarificationEvent.clarificationId,
      deadlineQuestionId,
      questions: clarificationEvent.questions,
      usageQuestionId,
      worker,
    }
  }

  async function saveAnsweredClarification(params: {
    answers: Array<{ answer: string; questionId: string }>
    clarificationId: string
    questions: Array<{ question: string; questionId: string; topic: string }>
    replyRevision: number
  }) {
    await getEnv().adminPool.query(
      `INSERT INTO clarifications (id, commission_id, run_id, status, questions, answers, reply_revision, answered_at)
       VALUES ($1, $2, $3, 'Answered', $4::jsonb, $5::jsonb, $6, clock_timestamp())
       ON CONFLICT (commission_id) DO UPDATE
       SET status = 'Answered',
           answers = EXCLUDED.answers,
           reply_revision = EXCLUDED.reply_revision,
           answered_at = clock_timestamp()`,
      [
        params.clarificationId,
        ambiguous.commissionId,
        ambiguous.runId,
        JSON.stringify(params.questions),
        JSON.stringify(params.answers),
        params.replyRevision,
      ],
    )
    await getEnv().adminPool.query(
      `UPDATE agent_runs
       SET status = 'Queued', clarification_id = $2, reply_revision = $3
       WHERE id = $1`,
      [ambiguous.runId, params.clarificationId, params.replyRevision],
    )
  }

  function createV2Worker(options: Partial<V2CommissionWorkerOptions> = {}) {
    return new V2CommissionWorker({
      deployment: V2_TEST_DEPLOYMENT,
      pool: getEnv().agentPool,
      workerId: 'v2-worker-a',
      modelAdapter: {
        async analyze() {
          return {
            kind: 'Completed',
            result: buildV2AnalysisResult(),
          }
        },
      },
      now: () => FIXTURE_REFERENCE_TIME,
      ...options,
    })
  }

  async function setV2Generation(
    generation: number | string,
    deployment: string = V2_TEST_DEPLOYMENT,
  ) {
    await getEnv().adminPool.query(
      `INSERT INTO public.analysis_queue_generations (deployment, fixture_generation)
       VALUES ($1, $2::bigint)
       ON CONFLICT (deployment) DO UPDATE
       SET fixture_generation = EXCLUDED.fixture_generation`,
      [deployment, String(generation)],
    )
  }

  async function enqueueV2Command(
    params: {
      availableAtSql?: string
      commandId?: string
      deployment?: string
      fixtureGeneration?: number | string
      input?: RunInput
      maxAttempts?: number
      payload?: unknown
    } = {},
  ) {
    const commandId = params.commandId ?? '40000000-0000-4000-8000-000000000201'
    const input = params.input ?? buildV2RunInput()
    const payload: unknown =
      params.payload ??
      ({
        commandId,
        input,
        schemaVersion: 2,
      } satisfies AnalyzeCommissionV2Command)
    const deployment = params.deployment ?? V2_TEST_DEPLOYMENT
    const fixtureGeneration = String(params.fixtureGeneration ?? 1)
    const maxAttempts = params.maxAttempts ?? 3
    const availableAtExpr = params.availableAtSql ?? 'now()'
    await getEnv().adminPool.query(
      `INSERT INTO public.agent_commands (
         id, command_type, schema_version, persisted_mode, run_id, commission_id, workspace_id,
         deployment, fixture_generation, payload, max_attempts, available_at
       )
       VALUES ($1, 'AnalyzeCommission', 2, 'CommissionAgent', $2, $3, $4, $5, $6::bigint, $7::jsonb, $8, ${availableAtExpr})`,
      [
        commandId,
        input.runId,
        input.commissionId,
        input.workspaceId,
        deployment,
        fixtureGeneration,
        JSON.stringify(payload),
        maxAttempts,
      ],
    )
    return { commandId, deployment, fixtureGeneration, input }
  }

  async function readV2EventRows(commandId?: string) {
    const { rows } = await getEnv().adminPool.query<{
      id: string
      command_id: string
      commission_id: string
      deployment: string | null
      event_type: string
      fixture_generation: string | null
      payload: unknown
      run_id: string
      schema_version: number
      workspace_id: string
    }>(
      commandId === undefined
        ? `SELECT id, event_type, schema_version, command_id, run_id, commission_id, workspace_id,
                  deployment, fixture_generation::text AS fixture_generation, payload
           FROM public.agent_events
           WHERE schema_version = 2
           ORDER BY created_at ASC, id ASC`
        : `SELECT id, event_type, schema_version, command_id, run_id, commission_id, workspace_id,
                  deployment, fixture_generation::text AS fixture_generation, payload
           FROM public.agent_events
           WHERE schema_version = 2 AND command_id = $1
           ORDER BY created_at ASC, id ASC`,
      commandId === undefined ? [] : [commandId],
    )
    return rows.map(row => {
      expect(hasPrivateQueueMetadata(row.payload)).toBe(false)
      return {
        ...row,
        event: validateV2Event(row.payload) as V2AgentEvent,
      }
    })
  }

  async function readV2CommandRow(commandId: string) {
    const { rows } = await getEnv().adminPool.query<{
      id: string
      attempts: number
      claimed_by: string | null
      deployment: string | null
      fixture_generation: string | null
      last_error: string | null
      lease_expires_at: Date | null
      max_attempts: number
      persisted_mode: string | null
      schema_version: number
      status: string
    }>(
      `SELECT id, status, attempts, max_attempts, last_error, claimed_by, lease_expires_at,
              deployment, fixture_generation::text AS fixture_generation, persisted_mode, schema_version
       FROM public.agent_commands
       WHERE id = $1`,
      [commandId],
    )
    return rows[0]
  }

  const expireCommandClaim = (commandId: string) =>
    getEnv().adminPool.query(
      'UPDATE public.agent_commands SET lease_expires_at = clock_timestamp() WHERE id = $1',
      [commandId],
    )

  const makeCommandAvailable = (commandId: string) =>
    getEnv().adminPool.query(
      'UPDATE public.agent_commands SET available_at = now() WHERE id = $1',
      [commandId],
    )

  const replayV2Command = (commandId: string) =>
    getEnv().adminPool.query(
      `UPDATE public.agent_commands
       SET status = 'Pending',
           attempts = 0,
           available_at = now(),
           claimed_by = NULL,
           lease_expires_at = NULL,
           completed_at = NULL
       WHERE id = $1`,
      [commandId],
    )

  async function readProcessedCommands(commandId?: string) {
    const { rows } = await getEnv().adminPool.query<{
      command_id: string
      command_type: string
      disposition: string
      run_id: string
    }>(
      commandId === undefined
        ? 'SELECT command_id, command_type, run_id, disposition FROM agent_workflow.processed_commands'
        : 'SELECT command_id, command_type, run_id, disposition FROM agent_workflow.processed_commands WHERE command_id = $1',
      commandId === undefined ? [] : [commandId],
    )
    return rows
  }

  return {
    ambiguous,
    clear,
    clearId,
    createV2Worker,
    createWorker,
    enqueueV2Command,
    expireClaim,
    expireCommandClaim,
    makeAvailable,
    makeCommandAvailable,
    readCheckpoint,
    readCommand,
    readCommandById,
    readEvents,
    readProcessedCommands,
    readRetryBudget,
    readV2CommandRow,
    readV2EventRows,
    replayV2Command,
    replayWithoutPayload,
    resumeCmd1,
    resumeCmd2,
    saveAnsweredClarification,
    setV2Generation,
    suspendAmbiguousWithDeadlineGap,
    whileLocked,
    withV2ResetLock,
    get env() {
      return getEnv()
    },
  }
}
