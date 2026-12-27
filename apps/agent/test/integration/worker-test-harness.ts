import type { CommissionWorkerOptions } from '../../src/worker/types.ts'
import type { IsolatedAgentTestEnv } from '../pg-harness.ts'

import { afterAll, beforeAll, beforeEach, expect } from 'vitest'

import { validateEvent, validateRetryBudgetLedger } from '../../src/contracts/messages.ts'
import { createStubCommissionModelAdapter } from '../../src/mastra/agents/model-adapter/stub-adapter.ts'
import { CommissionWorker } from '../../src/worker/commission-worker.ts'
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

  return {
    ambiguous,
    clear,
    clearId,
    createWorker,
    expireClaim,
    makeAvailable,
    readCheckpoint,
    readCommand,
    readCommandById,
    readEvents,
    readRetryBudget,
    replayWithoutPayload,
    resumeCmd1,
    resumeCmd2,
    saveAnsweredClarification,
    suspendAmbiguousWithDeadlineGap,
    whileLocked,
    get env() {
      return getEnv()
    },
  }
}
