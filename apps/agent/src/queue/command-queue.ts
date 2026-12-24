import type pg from 'pg'

import type {
  AgentEvent,
  CommandType,
  CommissionAnalysisFailedEvent,
  CommissionAnalysisStartedEvent,
} from '../contracts/messages.ts'

import { validateEvent } from '../contracts/messages.ts'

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

type TerminalStatus = 'Completed' | 'Failed'

export interface CommandClaim {
  attempt: number
  claimedBy: string
  commandId: string
}

interface CommandMetadata {
  commandId: string
  commandType: CommandType
  runId: string
  commissionId: string
  workspaceId: string
}

interface CompleteCommandParams extends CommandClaim, CommandMetadata {
  checkpointState: Record<string, unknown>
  events: AgentEvent[]
}

interface TerminalFailure {
  errorSummary: string
  failureEvent: CommissionAnalysisFailedEvent
}

type FailCommandParams = CommandClaim &
  CommandMetadata &
  (
    | { errorSummary: string; retryable: true; retryDelayMs: number }
    | ({ retryable: false } & TerminalFailure)
  )

async function inTransaction<T>(
  pool: pg.Pool,
  run: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect()
  let discardClient = false
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    try {
      await client.query('ROLLBACK')
    } catch {
      discardClient = true
    }
    throw err
  } finally {
    client.release(discardClient)
  }
}

async function lockActiveClaim(client: pg.PoolClient, claim: CommandClaim): Promise<void> {
  // Evaluate expiry after locking the matching attempt, even if acquiring the lock has to wait.
  const result = await client.query(
    `
    WITH claim AS MATERIALIZED (
      SELECT lease_expires_at
      FROM public.agent_commands
      WHERE id = $1
        AND status = 'Claimed'
        AND claimed_by = $2
        AND attempts = $3
      FOR UPDATE
    )
    SELECT 1 FROM claim WHERE lease_expires_at > clock_timestamp()
    `,
    [claim.commandId, claim.claimedBy, claim.attempt],
  )
  if (result.rowCount !== 1) {
    throw new LeaseLostError(claim.commandId, claim.claimedBy)
  }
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
  client: pg.Pool | pg.PoolClient,
  commandId: string,
): Promise<TerminalStatus | null> {
  const result = await client.query<{ status: string | null }>(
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
  params: CommandMetadata,
  status: TerminalStatus,
  state: Record<string, unknown>,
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
      [params.runId, params.commissionId, params.workspaceId, status, JSON.stringify(state)],
    )
  }
  return alreadyProcessed
}

async function finalizeCommandStatus(
  client: pg.PoolClient,
  commandId: string,
  status: TerminalStatus,
  errorSummary: string | null,
): Promise<void> {
  // Both normal completion and expiry recovery lock the command before calling this helper.
  await client.query(
    `
    UPDATE public.agent_commands
    SET status = $2,
        lease_expires_at = NULL,
        last_error = $3,
        updated_at = now(),
        completed_at = now()
    WHERE id = $1
    `,
    [commandId, status === 'Failed' ? 'DeadLettered' : 'Completed', errorSummary],
  )
}

/**
 * Validates an event against canonical JSON Schema and inserts only the producer-owned columns
 * granted to beresin_agent on public.agent_events.
 */
async function insertAgentEvent(client: pg.PoolClient, event: AgentEvent): Promise<void> {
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

async function writeTerminalCommand(
  client: pg.PoolClient,
  command: CommandMetadata,
  status: TerminalStatus,
  state: Record<string, unknown>,
  events: AgentEvent[],
  errorSummary: string | null,
): Promise<boolean> {
  await finalizeCommandStatus(client, command.commandId, status, errorSummary)
  const alreadyProcessed = await recordProcessedAndCheckpoint(client, command, status, state)
  if (!alreadyProcessed) {
    for (const event of events) {
      await insertAgentEvent(client, event)
    }
  }
  return alreadyProcessed
}

export function startCommandTransaction(
  pool: pg.Pool,
  claim: CommandClaim,
  event: CommissionAnalysisStartedEvent,
): Promise<void> {
  return inTransaction(pool, async client => {
    await lockActiveClaim(client, claim)
    const started = await client.query(
      `
      SELECT 1
      FROM public.agent_events
      WHERE command_id = $1 AND event_type = 'CommissionAnalysisStarted'
      LIMIT 1
      `,
      [claim.commandId],
    )
    if (started.rowCount === 0) {
      await insertAgentEvent(client, event)
    }
  })
}

export function finishProcessedCommand(
  pool: pg.Pool,
  claim: CommandClaim,
  status: TerminalStatus,
): Promise<void> {
  return inTransaction(pool, async client => {
    await lockActiveClaim(client, claim)
    await finalizeCommandStatus(client, claim.commandId, status, null)
  })
}

export function completeCommandTransaction(
  pool: pg.Pool,
  params: CompleteCommandParams,
): Promise<{ alreadyProcessed: boolean }> {
  return inTransaction(pool, async client => {
    await lockActiveClaim(client, params)
    const alreadyProcessed = await writeTerminalCommand(
      client,
      params,
      'Completed',
      params.checkpointState,
      params.events,
      null,
    )
    return { alreadyProcessed }
  })
}

export function failCommandTransaction(pool: pg.Pool, params: FailCommandParams): Promise<void> {
  return inTransaction(pool, async client => {
    await lockActiveClaim(client, params)
    if (params.retryable) {
      await client.query(
        `
        UPDATE public.agent_commands
        SET status = 'Pending',
            available_at = now() + make_interval(secs => $2::double precision),
            claimed_by = NULL,
            lease_expires_at = NULL,
            last_error = $3,
            updated_at = now()
        WHERE id = $1
        `,
        [params.commandId, params.retryDelayMs / 1000, params.errorSummary],
      )
    } else {
      await writeTerminalCommand(
        client,
        params,
        'Failed',
        { error: params.errorSummary },
        [params.failureEvent],
        params.errorSummary,
      )
    }
  })
}

export function recoverExpiredCommand(
  pool: pg.Pool,
  commandTypes: CommandType[],
  buildFailure: (row: ClaimedCommandRow) => TerminalFailure,
): Promise<{ alreadyProcessed: boolean; commandId: string; status: TerminalStatus } | null> {
  return inTransaction(pool, async client => {
    const { rows } = await client.query<ClaimedCommandRow>(
      `
      SELECT id, command_type, schema_version, run_id, commission_id, workspace_id, payload,
             attempts, max_attempts
      FROM public.agent_commands
      WHERE command_type = ANY($1::text[])
        AND status = 'Claimed'
        AND attempts >= max_attempts
        AND lease_expires_at <= clock_timestamp()
      ORDER BY available_at ASC, created_at ASC, id ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
      `,
      [commandTypes],
    )
    const row = rows[0]
    if (!row) return null

    const status = await getProcessedCommandStatus(client, row.id)
    if (status) {
      await finalizeCommandStatus(client, row.id, status, null)
      return { alreadyProcessed: true, commandId: row.id, status }
    }

    const { errorSummary, failureEvent } = buildFailure(row)
    await writeTerminalCommand(
      client,
      {
        commandId: row.id,
        commandType: row.command_type,
        commissionId: row.commission_id,
        runId: row.run_id,
        workspaceId: row.workspace_id,
      },
      'Failed',
      { error: errorSummary },
      [failureEvent],
      errorSummary,
    )
    return { alreadyProcessed: false, commandId: row.id, status: 'Failed' }
  })
}
