import type pg from 'pg'

import type { AgentEvent, CommandType, FailureCode, FailureStage } from '../contracts/messages.ts'

import { validateEvent } from '../contracts/messages.ts'
import { DEFAULT_RETRY_BASE_DELAY_MS } from '../errors.ts'

export interface ClaimedCommandRow {
  id: string
  command_type: CommandType
  schema_version: number
  run_id: string
  commission_id: string
  workspace_id: string
  payload: Record<string, unknown>
  attempts: number
  max_attempts: number
}

export interface ClaimCommandOptions {
  workerId: string
  leaseDurationMs: number
  commandTypes?: CommandType[]
}

export class LeaseLostError extends Error {
  constructor(commandId: string, workerId: string) {
    super(`Claim lease lost for command ${commandId} held by ${workerId}`)
    this.name = 'LeaseLostError'
  }
}

export interface StartCommandParams {
  claimedBy: string
  commandId: string
  runId: string
  commissionId: string
  workspaceId: string
  checkpointState: Record<string, unknown>
  startedEvent: AgentEvent
}

export interface StartCommandResult {
  alreadyProcessed: boolean
  existingStatus?: 'Completed' | 'Failed'
  startedEmitted: boolean
}

export interface CompleteCommandParams {
  claimedBy: string
  commandId: string
  commandType: CommandType
  runId: string
  commissionId: string
  workspaceId: string
  checkpointStatus: 'Completed' | 'Failed'
  checkpointState: Record<string, unknown>
  events: AgentEvent[]
}

export interface FailCommandParams {
  claimedBy: string
  commandId: string
  commandType: CommandType
  runId: string
  commissionId: string
  workspaceId: string
  errorSummary: string
  retryable: boolean
  retryDelayMs?: number
  attempts?: number
  failureCode?: FailureCode
  failureStage?: FailureStage
  events?: AgentEvent[]
}

export interface CommandQueuePort {
  claimNextCommand: (options: ClaimCommandOptions) => Promise<ClaimedCommandRow | null>
  getProcessedCommandStatus: (commandId: string) => Promise<'Completed' | 'Failed' | null>
  startCommandTransaction: (params: StartCommandParams) => Promise<StartCommandResult>
  completeCommandTransaction: (
    params: CompleteCommandParams,
  ) => Promise<{ alreadyProcessed: boolean }>
  failCommandTransaction: (params: FailCommandParams) => Promise<void>
}

/**
 * Claims the next available command using FOR UPDATE SKIP LOCKED. Updates strictly the columns
 * granted to beresin_agent on public.agent_commands.
 */
export async function claimNextCommand(
  pool: pg.Pool,
  options: ClaimCommandOptions,
): Promise<ClaimedCommandRow | null> {
  const commandTypes = options.commandTypes ?? ['AnalyzeCommission']
  const leaseSeconds = Math.max(1, Math.ceil(options.leaseDurationMs / 1000))

  const result = await pool.query<ClaimedCommandRow>(
    `
    WITH candidate AS (
      SELECT id
      FROM public.agent_commands
      WHERE command_type = ANY($1::text[])
        AND attempts < max_attempts
        AND (
          (status = 'Pending' AND available_at <= now())
          OR (status = 'Claimed' AND lease_expires_at <= now())
        )
      ORDER BY available_at ASC, created_at ASC, id ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE public.agent_commands AS c
    SET status = 'Claimed',
        attempts = c.attempts + 1,
        claimed_by = $2,
        lease_expires_at = now() + make_interval(secs => $3::double precision),
        updated_at = now()
    FROM candidate
    WHERE c.id = candidate.id
    RETURNING
      c.id,
      c.command_type,
      c.schema_version,
      c.run_id,
      c.commission_id,
      c.workspace_id,
      c.payload,
      c.attempts,
      c.max_attempts
    `,
    [commandTypes, options.workerId, leaseSeconds],
  )

  return result.rows[0] ?? null
}

/**
 * Returns the durable checkpoint status ('Completed' | 'Failed') if commandId has already been
 * recorded in agent_workflow.processed_commands, or null if it has not been processed yet.
 */
export async function getProcessedCommandStatus(
  pool: pg.Pool,
  commandId: string,
): Promise<'Completed' | 'Failed' | null> {
  const result = await pool.query<{ status: string | null }>(
    `
    SELECT wc.status
    FROM agent_workflow.processed_commands AS pc
    LEFT JOIN agent_workflow.workflow_checkpoints AS wc ON wc.run_id = pc.run_id
    WHERE pc.command_id = $1
    LIMIT 1
    `,
    [commandId],
  )
  if ((result.rowCount ?? 0) === 0) {
    return null
  }
  return result.rows[0]?.status === 'Failed' ? 'Failed' : 'Completed'
}

async function recordProcessedAndCheckpoint(
  client: pg.PoolClient,
  params: {
    checkpointState: Record<string, unknown>
    checkpointStatus: 'Completed' | 'Failed'
    commandId: string
    commandType: CommandType
    commissionId: string
    runId: string
    workspaceId: string
  },
): Promise<boolean> {
  const processed = await client.query(
    `
    INSERT INTO agent_workflow.processed_commands (command_id, command_type, run_id)
    VALUES ($1, $2, $3)
    ON CONFLICT (command_id) DO NOTHING
    RETURNING command_id
    `,
    [params.commandId, params.commandType, params.runId],
  )

  const alreadyProcessed = processed.rowCount === 0
  if (!alreadyProcessed) {
    await client.query(
      `
      INSERT INTO agent_workflow.workflow_checkpoints (run_id, commission_id, workspace_id, status, state, updated_at)
      VALUES ($1, $2, $3, $4, $5::jsonb, now())
      ON CONFLICT (run_id) DO UPDATE
      SET status = EXCLUDED.status,
          state = EXCLUDED.state,
          updated_at = now()
      `,
      [
        params.runId,
        params.commissionId,
        params.workspaceId,
        params.checkpointStatus,
        JSON.stringify(params.checkpointState),
      ],
    )
  }
  return alreadyProcessed
}

async function finalizeCommandStatus(
  client: pg.PoolClient,
  params: {
    claimedBy: string
    commandId: string
    errorSummary: string | null
    status: 'Completed' | 'DeadLettered'
  },
): Promise<void> {
  const updated = await client.query(
    `
    UPDATE public.agent_commands
    SET status = $2,
        lease_expires_at = NULL,
        last_error = CASE WHEN $2 = 'DeadLettered' AND $3::text IS NULL THEN last_error ELSE $3 END,
        updated_at = now(),
        completed_at = now()
    WHERE id = $1
      AND status = 'Claimed'
      AND claimed_by = $4
    `,
    [params.commandId, params.status, params.errorSummary, params.claimedBy],
  )
  if ((updated.rowCount ?? 0) !== 1) {
    throw new LeaseLostError(params.commandId, params.claimedBy)
  }
}

/**
 * Validates an event against canonical JSON Schema and inserts only the producer-owned columns
 * granted to beresin_agent on public.agent_events.
 */
export async function insertAgentEvent(
  client: pg.Pool | pg.PoolClient,
  event: AgentEvent,
): Promise<void> {
  const valid = validateEvent(event)
  await client.query(
    `
    INSERT INTO public.agent_events (
      id, event_type, schema_version, command_id, run_id, commission_id, workspace_id, payload, occurred_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
    `,
    [
      valid.eventId,
      valid.type,
      valid.schemaVersion,
      valid.commandId,
      valid.runId,
      valid.commissionId,
      valid.workspaceId,
      JSON.stringify(valid),
      valid.occurredAt,
    ],
  )
}

/**
 * Atomically marks a command processed in agent_workflow.processed_commands, upserts its workflow
 * checkpoint, inserts outgoing events (only on first processing), and marks public.agent_commands
 * Completed (fenced by claimed_by).
 */
export async function completeCommandTransaction(
  pool: pg.Pool,
  params: CompleteCommandParams,
): Promise<{ alreadyProcessed: boolean }> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const alreadyProcessed = await recordProcessedAndCheckpoint(client, params)
    if (!alreadyProcessed) {
      for (const event of params.events) {
        await insertAgentEvent(client, event)
      }
    }

    await finalizeCommandStatus(client, {
      claimedBy: params.claimedBy,
      commandId: params.commandId,
      errorSummary: null,
      status: params.checkpointStatus === 'Failed' ? 'DeadLettered' : 'Completed',
    })

    await client.query('COMMIT')
    return { alreadyProcessed }
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

/**
 * Atomically checks command deduplication, fences the claim lease, upserts the Running workflow
 * checkpoint, and inserts CommissionAnalysisStarted once per commandId (skipping duplicate event
 * insertion on retries).
 */
export async function startCommandTransaction(
  pool: pg.Pool,
  params: StartCommandParams,
): Promise<StartCommandResult> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const existing = await client.query<{ status: string | null }>(
      `
      SELECT wc.status
      FROM agent_workflow.processed_commands AS pc
      LEFT JOIN agent_workflow.workflow_checkpoints AS wc ON wc.run_id = pc.run_id
      WHERE pc.command_id = $1
      LIMIT 1
      `,
      [params.commandId],
    )
    if ((existing.rowCount ?? 0) > 0) {
      await client.query('COMMIT')
      return {
        alreadyProcessed: true,
        existingStatus: existing.rows[0]?.status === 'Failed' ? 'Failed' : 'Completed',
        startedEmitted: false,
      }
    }

    const leaseCheck = await client.query(
      `
      UPDATE public.agent_commands
      SET updated_at = now()
      WHERE id = $1
        AND status = 'Claimed'
        AND claimed_by = $2
      `,
      [params.commandId, params.claimedBy],
    )
    if ((leaseCheck.rowCount ?? 0) !== 1) {
      throw new LeaseLostError(params.commandId, params.claimedBy)
    }

    const checkpoint = await client.query<{ state: Record<string, unknown> | null }>(
      `
      SELECT state
      FROM agent_workflow.workflow_checkpoints
      WHERE run_id = $1
      FOR UPDATE
      `,
      [params.runId],
    )

    const previousState = checkpoint.rows[0]?.state ?? {}
    const alreadyStarted = previousState.startedCommandId === params.commandId
    const nextState: Record<string, unknown> = {
      ...previousState,
      ...params.checkpointState,
      startedCommandId: params.commandId,
    }

    await client.query(
      `
      INSERT INTO agent_workflow.workflow_checkpoints (run_id, commission_id, workspace_id, status, state, updated_at)
      VALUES ($1, $2, $3, 'Running', $4::jsonb, now())
      ON CONFLICT (run_id) DO UPDATE
      SET status = 'Running',
          state = EXCLUDED.state,
          updated_at = now()
      `,
      [params.runId, params.commissionId, params.workspaceId, JSON.stringify(nextState)],
    )

    if (!alreadyStarted) {
      await insertAgentEvent(client, params.startedEvent)
    }

    await client.query('COMMIT')
    return { alreadyProcessed: false, startedEmitted: !alreadyStarted }
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

async function requeueCommandWithBackoff(
  client: pg.PoolClient,
  params: FailCommandParams,
): Promise<void> {
  const delaySeconds = Math.max(0, (params.retryDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS) / 1000)
  const updated = await client.query(
    `
    UPDATE public.agent_commands
    SET status = 'Pending',
        available_at = now() + make_interval(secs => $2::double precision),
        claimed_by = NULL,
        lease_expires_at = NULL,
        last_error = $3,
        updated_at = now()
    WHERE id = $1
      AND status = 'Claimed'
      AND claimed_by = $4
    `,
    [params.commandId, delaySeconds, params.errorSummary, params.claimedBy],
  )
  if ((updated.rowCount ?? 0) !== 1) {
    throw new LeaseLostError(params.commandId, params.claimedBy)
  }
}

async function deadLetterCommand(client: pg.PoolClient, params: FailCommandParams): Promise<void> {
  const checkpointState: Record<string, unknown> = {
    error: params.errorSummary,
    ...(params.attempts !== undefined ? { attempts: params.attempts } : {}),
    ...(params.failureCode !== undefined ? { failureCode: params.failureCode } : {}),
    ...(params.failureStage !== undefined ? { failureStage: params.failureStage } : {}),
  }
  const alreadyProcessed = await recordProcessedAndCheckpoint(client, {
    checkpointState,
    checkpointStatus: 'Failed',
    commandId: params.commandId,
    commandType: params.commandType,
    commissionId: params.commissionId,
    runId: params.runId,
    workspaceId: params.workspaceId,
  })

  if (!alreadyProcessed) {
    for (const event of params.events ?? []) {
      await insertAgentEvent(client, event)
    }
  }

  await finalizeCommandStatus(client, {
    claimedBy: params.claimedBy,
    commandId: params.commandId,
    errorSummary: params.errorSummary,
    status: 'DeadLettered',
  })
}

/**
 * Transitions a failed command to either Pending (with backoff) or DeadLettered (fenced by
 * claimed_by), recording the terminal failure checkpoint and events atomically when exhausted.
 */
export async function failCommandTransaction(
  pool: pg.Pool,
  params: FailCommandParams,
): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    if (params.retryable) {
      await requeueCommandWithBackoff(client, params)
    } else {
      await deadLetterCommand(client, params)
    }
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export function createPgCommandQueue(pool: pg.Pool): CommandQueuePort {
  return {
    claimNextCommand: options => claimNextCommand(pool, options),
    completeCommandTransaction: params => completeCommandTransaction(pool, params),
    failCommandTransaction: params => failCommandTransaction(pool, params),
    getProcessedCommandStatus: commandId => getProcessedCommandStatus(pool, commandId),
    startCommandTransaction: params => startCommandTransaction(pool, params),
  }
}
