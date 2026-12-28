import type pg from 'pg'

import type { RetryBudgetLedger } from '../../contracts/messages.ts'
import type { CommissionScope } from '../../db/scoped-repository.ts'
import type { QueueCommand } from '../command-queue.ts'
import type { V2QueueCommand } from '../v2-command-queue.ts'
import type {
  RetryBudgetRow,
  RetryBudgetSnapshot,
  RowUpdateFields,
  RunRetryBudget,
} from './types.ts'

import { validateRetryBudgetLedger } from '../../contracts/messages.ts'
import { InputUnavailableError } from '../../errors/stage-errors.ts'
import { inTransaction, lockLiveClaim } from '../command-queue.ts'
import { assertActiveV2Generation, lockLiveV2Claim } from '../v2-command-queue.ts'
import {
  buildOutcomeUpdate,
  buildStaleInputBlockedUpdate,
  planActiveDispatch,
  resolveNonActiveAuthorization,
  toSnapshot,
} from './transitions.ts'

const RETRY_BUDGET_COLUMNS = `
  run_id, command_id, commission_id, workspace_id, ledger, operations, status,
  terminal_failure_code, last_failure_reason, recorded_outcome_command_id,
  recorded_outcome, active_operation_id, active_attempt_id
`

const RETRY_BUDGET_SELECT = `
  SELECT ${RETRY_BUDGET_COLUMNS}
  FROM agent_workflow.inference_retry_budgets
  WHERE run_id = $1
`

function assertScopeMatch(row: RetryBudgetRow, command: QueueCommand): void {
  if (row.commission_id !== command.commissionId || row.workspace_id !== command.workspaceId) {
    throw new InputUnavailableError('Retry budget scope does not match command')
  }
  if (command.commandType === 'AnalyzeCommission' && row.command_id !== command.commandId) {
    throw new InputUnavailableError('Analysis Run is already bound to a different command')
  }
}

function assertV2LedgerBinding(ledger: RetryBudgetLedger, command: V2QueueCommand): void {
  if (
    ledger.schemaVersion !== 2 ||
    ledger.runId !== command.runId ||
    ledger.commandId !== command.commandId
  ) {
    throw new InputUnavailableError('Retry budget ledger binding does not match v2 command')
  }
}

async function isLiveRunScopeValid(
  client: pg.PoolClient,
  scope: CommissionScope,
): Promise<boolean> {
  const runResult = await client.query<{ ok: number }>(
    `
    SELECT 1 AS ok
    FROM public.agent_runs
    WHERE id = $1
      AND commission_id = $2
      AND workspace_id = $3
      AND brief_version = $4
      AND invalidated = FALSE
    LIMIT 1
    `,
    [scope.runId, scope.commissionId, scope.workspaceId, scope.briefVersion],
  )
  if (runResult.rowCount === 0) return false
  if (scope.clarificationId !== undefined && scope.replyRevision !== undefined) {
    const clarificationResult = await client.query<{ ok: number }>(
      `
      SELECT 1 AS ok
      FROM public.clarifications
      WHERE id = $1
        AND commission_id = $2
        AND reply_revision = $3
      LIMIT 1
      `,
      [scope.clarificationId, scope.commissionId, scope.replyRevision],
    )
    if (clarificationResult.rowCount === 0) return false
  }
  return true
}

async function ensureAndLockRow(
  client: pg.PoolClient,
  command: QueueCommand,
): Promise<RetryBudgetRow> {
  const initialLedger: RetryBudgetLedger = validateRetryBudgetLedger({
    commandId: command.commandId,
    extraAttempts: [],
    runId: command.runId,
    schemaVersion: 2,
  })
  await client.query(
    `
    INSERT INTO agent_workflow.inference_retry_budgets (
      run_id, command_id, commission_id, workspace_id, ledger, operations, status
    )
    VALUES ($1, $2, $3, $4, $5::jsonb, '[]'::jsonb, 'Active')
    ON CONFLICT (run_id) DO NOTHING
    `,
    [
      command.runId,
      command.commandId,
      command.commissionId,
      command.workspaceId,
      JSON.stringify(initialLedger),
    ],
  )
  const result = await client.query<RetryBudgetRow>(`${RETRY_BUDGET_SELECT} FOR UPDATE`, [
    command.runId,
  ])
  const row = result.rows[0]
  if (!row) {
    throw new Error(`Missing retry budget ledger for run ${command.runId}`)
  }
  assertScopeMatch(row, command)
  return row
}

async function persistRowUpdate(
  client: pg.PoolClient,
  runId: string,
  fields: RowUpdateFields,
): Promise<void> {
  const validLedger = validateRetryBudgetLedger(fields.ledger)
  await client.query(
    `
    UPDATE agent_workflow.inference_retry_budgets
    SET ledger = $2::jsonb,
        operations = $3::jsonb,
        status = $4,
        terminal_failure_code = $5,
        last_failure_reason = $6,
        recorded_outcome_command_id = $7,
        recorded_outcome = $8::jsonb,
        active_operation_id = $9,
        active_attempt_id = $10,
        updated_at = clock_timestamp()
    WHERE run_id = $1
    `,
    [
      runId,
      JSON.stringify(validLedger),
      JSON.stringify(fields.operations),
      fields.status,
      fields.terminalFailureCode,
      fields.lastFailureReason,
      fields.recordedOutcomeCommandId,
      fields.recordedOutcome === null ? null : JSON.stringify(fields.recordedOutcome),
      fields.activeOperationId,
      fields.activeAttemptId,
    ],
  )
}

async function markTerminalIfExists(
  client: pg.PoolClient,
  runId: string,
  code?: string,
): Promise<RetryBudgetRow | undefined> {
  const result = await client.query<RetryBudgetRow>(
    `
    UPDATE agent_workflow.inference_retry_budgets
    SET status = CASE
          WHEN $2 = 'RetryExhausted' THEN 'Exhausted'
          ELSE 'Terminal'
        END,
        terminal_failure_code = COALESCE($2, terminal_failure_code),
        active_operation_id = NULL,
        active_attempt_id = NULL,
        recorded_outcome_command_id = NULL,
        recorded_outcome = NULL,
        updated_at = clock_timestamp()
    WHERE run_id = $1
      AND status = 'Active'
    RETURNING ${RETRY_BUDGET_COLUMNS}
    `,
    [runId, code ?? null],
  )
  return result.rows[0]
}

export function createPgRetryBudgetStore(pool: pg.Pool) {
  return {
    async markTerminalIfExists(client: pg.PoolClient, runId: string, code?: string): Promise<void> {
      await markTerminalIfExists(client, runId, code)
    },

    createRunBudget(command: QueueCommand, scope?: CommissionScope): RunRetryBudget {
      return {
        authorizeDispatch: request =>
          inTransaction(pool, async client => {
            await lockLiveClaim(client, command)
            const row = await ensureAndLockRow(client, command)
            const { ledger, operations } = toSnapshot(row, command.commandId)

            const nonActive = resolveNonActiveAuthorization(row, ledger)
            if (nonActive !== null) return nonActive
            if (scope && !(await isLiveRunScopeValid(client, scope))) {
              await persistRowUpdate(
                client,
                command.runId,
                buildStaleInputBlockedUpdate(row, ledger, operations),
              )
              return { kind: 'Blocked', ledger, reason: 'StaleInput' }
            }

            const plan = planActiveDispatch(row, command, ledger, operations, request)
            await persistRowUpdate(client, command.runId, plan.update)
            return plan.authorization
          }),

        inspect: () =>
          inTransaction(pool, async client => {
            await lockLiveClaim(client, command)
            const row = await ensureAndLockRow(client, command)
            return toSnapshot(row, command.commandId)
          }),

        recordOutcome: (dispatch, outcome) =>
          inTransaction(pool, async client => {
            await lockLiveClaim(client, command)
            const row = await ensureAndLockRow(client, command)
            const { ledger, operations } = toSnapshot(row, command.commandId)

            if (row.status !== 'Active') {
              return { ledger, reason: 'NotActive', recorded: false, status: row.status }
            }
            const expectedAttemptId = dispatch.attemptId ?? null
            if (
              row.active_operation_id !== dispatch.operationId ||
              row.active_attempt_id !== expectedAttemptId
            ) {
              return { ledger, reason: 'Superseded', recorded: false, status: row.status }
            }
            if (scope && !(await isLiveRunScopeValid(client, scope))) {
              await persistRowUpdate(
                client,
                command.runId,
                buildStaleInputBlockedUpdate(row, ledger, operations),
              )
              return { ledger, reason: 'Superseded', recorded: false, status: 'Blocked' }
            }

            const update = buildOutcomeUpdate(
              row,
              command.commandId,
              ledger,
              operations,
              dispatch,
              outcome,
            )
            await persistRowUpdate(client, command.runId, update)
            return { ledger, recorded: true, status: update.status }
          }),
      }
    },

    createV2RunBudget(command: V2QueueCommand): RunRetryBudget {
      return {
        authorizeDispatch: request =>
          inTransaction(pool, async client => {
            await assertActiveV2Generation(client, command.deployment, command.fixtureGeneration)
            await lockLiveV2Claim(client, command)
            const row = await ensureAndLockRow(client, command)
            const { ledger, operations } = toSnapshot(row, command.commandId)
            assertV2LedgerBinding(ledger, command)

            const nonActive = resolveNonActiveAuthorization(row, ledger)
            if (nonActive !== null) return nonActive

            const plan = planActiveDispatch(row, command, ledger, operations, request)
            await persistRowUpdate(client, command.runId, plan.update)
            return plan.authorization
          }),

        inspect: () =>
          inTransaction(pool, async client => {
            await assertActiveV2Generation(client, command.deployment, command.fixtureGeneration)
            await lockLiveV2Claim(client, command)
            const row = await ensureAndLockRow(client, command)
            const snapshot = toSnapshot(row, command.commandId)
            assertV2LedgerBinding(snapshot.ledger, command)
            return snapshot
          }),

        recordOutcome: (dispatch, outcome) =>
          inTransaction(pool, async client => {
            await assertActiveV2Generation(client, command.deployment, command.fixtureGeneration)
            await lockLiveV2Claim(client, command)
            const row = await ensureAndLockRow(client, command)
            const { ledger, operations } = toSnapshot(row, command.commandId)
            assertV2LedgerBinding(ledger, command)

            if (row.status !== 'Active') {
              return { ledger, reason: 'NotActive', recorded: false, status: row.status }
            }
            const expectedAttemptId = dispatch.attemptId ?? null
            if (
              row.active_operation_id !== dispatch.operationId ||
              row.active_attempt_id !== expectedAttemptId
            ) {
              return { ledger, reason: 'Superseded', recorded: false, status: row.status }
            }

            const update = buildOutcomeUpdate(
              row,
              command.commandId,
              ledger,
              operations,
              dispatch,
              outcome,
            )
            await persistRowUpdate(client, command.runId, update)
            return { ledger, recorded: true, status: update.status }
          }),
      }
    },

    async getSnapshot(
      runId: string,
      expectedCommandId?: string,
    ): Promise<RetryBudgetSnapshot | null> {
      const result = await pool.query<RetryBudgetRow>(RETRY_BUDGET_SELECT, [runId])
      const row = result.rows[0]
      return row ? toSnapshot(row, expectedCommandId) : null
    },

    async recoverAndMarkTerminalIfExists(
      client: pg.PoolClient,
      runId: string,
      fallbackCode: string,
    ): Promise<RetryBudgetSnapshot | null> {
      const locked = await client.query<RetryBudgetRow>(`${RETRY_BUDGET_SELECT} FOR UPDATE`, [
        runId,
      ])
      const row = locked.rows[0]
      if (!row) return null
      if (row.status === 'Active') {
        const updated = await markTerminalIfExists(client, runId, fallbackCode)
        return toSnapshot(updated ?? row)
      }
      return toSnapshot(row)
    },
  }
}
