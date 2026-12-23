import type pg from 'pg'

import type { AgentEvent, CommandType } from '../contracts/messages.ts'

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

export interface CompleteCommandParams {
  commandId: string
  commandType: CommandType
  runId: string
  commissionId: string
  workspaceId: string
  checkpointStatus: string
  checkpointState: Record<string, unknown>
  events: AgentEvent[]
}

export interface FailCommandParams {
  commandId: string
  commandType: CommandType
  runId: string
  commissionId: string
  workspaceId: string
  errorSummary: string
  retryable: boolean
  retryDelayMs?: number
  failureEvent?: AgentEvent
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
 * Checks whether a command ID has already been durably recorded in
 * agent_workflow.processed_commands so replayed deliveries can short-circuit.
 */
export async function isCommandProcessed(pool: pg.Pool, commandId: string): Promise<boolean> {
  const result = await pool.query(
    'SELECT 1 FROM agent_workflow.processed_commands WHERE command_id = $1 LIMIT 1',
    [commandId],
  )
  return (result.rowCount ?? 0) > 0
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
 * Completed.
 */
export async function completeCommandTransaction(
  pool: pg.Pool,
  params: CompleteCommandParams,
): Promise<{ alreadyProcessed: boolean }> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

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

      for (const event of params.events) {
        await insertAgentEvent(client, event)
      }
    }

    await client.query(
      `
      UPDATE public.agent_commands
      SET status = 'Completed',
          lease_expires_at = NULL,
          last_error = NULL,
          updated_at = now(),
          completed_at = now()
      WHERE id = $1
      `,
      [params.commandId],
    )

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
 * Transitions a failed command to either Pending (with backoff) or DeadLettered, recording the
 * terminal failure checkpoint and event atomically when exhausted.
 */
export async function failCommandTransaction(
  pool: pg.Pool,
  params: FailCommandParams,
): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    if (params.retryable) {
      const delaySeconds = Math.max(1, Math.ceil((params.retryDelayMs ?? 5000) / 1000))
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
        [params.commandId, delaySeconds, params.errorSummary],
      )
    } else {
      const processed = await client.query(
        `
        INSERT INTO agent_workflow.processed_commands (command_id, command_type, run_id)
        VALUES ($1, $2, $3)
        ON CONFLICT (command_id) DO NOTHING
        RETURNING command_id
        `,
        [params.commandId, params.commandType, params.runId],
      )

      if (processed.rowCount !== 0) {
        await client.query(
          `
          INSERT INTO agent_workflow.workflow_checkpoints (run_id, commission_id, workspace_id, status, state, updated_at)
          VALUES ($1, $2, $3, 'Failed', $4::jsonb, now())
          ON CONFLICT (run_id) DO UPDATE
          SET status = 'Failed',
              state = EXCLUDED.state,
              updated_at = now()
          `,
          [
            params.runId,
            params.commissionId,
            params.workspaceId,
            JSON.stringify({ error: params.errorSummary }),
          ],
        )

        if (params.failureEvent) {
          await insertAgentEvent(client, params.failureEvent)
        }
      }

      await client.query(
        `
        UPDATE public.agent_commands
        SET status = 'DeadLettered',
            lease_expires_at = NULL,
            last_error = $2,
            updated_at = now(),
            completed_at = now()
        WHERE id = $1
        `,
        [params.commandId, params.errorSummary],
      )
    }

    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}
