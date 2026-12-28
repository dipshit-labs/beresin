import type pg from 'pg'

import type {
  AgentEvent,
  ClarificationQuestion,
  CommandType,
  CommissionAnalysisStartedEvent,
} from '../contracts/messages.ts'
import type { BriefLanguage } from '../lib/language.ts'

import { validateEvent } from '../contracts/messages.ts'
import { InputUnavailableError } from '../errors/stage-errors.ts'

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

const DEFAULT_COMMAND_TYPES: CommandType[] = ['AnalyzeCommission', 'ResumeCommissionAnalysis']
export class LeaseLostError extends Error {
  constructor(commandId: string, workerId: string, options?: ErrorOptions) {
    super(`Claim lease lost for command ${commandId} held by ${workerId}`, options)
    this.name = 'LeaseLostError'
  }
}

export type CommandDisposition = 'Completed' | 'ClarificationNeeded' | 'Failed'
export type CheckpointStatus = 'Running' | 'WaitingClarification' | 'Completed' | 'Failed'

export interface ResumableCheckpoint {
  briefVersion: number
  clarificationId: string
  language?: BriefLanguage
  questions: ClarificationQuestion[]
}

export interface ResumeCheckpointExpectation {
  briefVersion: number
  clarificationId: string
}

export type StartCommandResult =
  | { kind: 'AlreadyProcessed'; status: CommandDisposition }
  | { kind: 'Duplicate'; status: CommandDisposition }
  | { kind: 'Started'; resumable?: ResumableCheckpoint }

export interface CommandClaim {
  attempt: number
  claimedBy: string
  commandId: string
}

interface RunKey {
  runId: string
  commissionId: string
  workspaceId: string
}

export interface CommandKey extends RunKey {
  commandId: string
  commandType: CommandType
}

export type QueueCommand = CommandClaim & CommandKey

export interface TerminalOutcome {
  checkpointState: Record<string, unknown>
  events: AgentEvent[]
  errorSummary?: string
  preserveCheckpoint?: boolean
}

function leaseSeconds(leaseDurationMs: number): number {
  return Math.max(1, Math.ceil(leaseDurationMs / 1000))
}

export async function inTransaction<T>(
  pool: pg.Pool,
  run: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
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
  const commandTypes = options.commandTypes ?? DEFAULT_COMMAND_TYPES

  const result = await pool.query<ClaimedCommandRow>(
    `
    WITH candidate AS (
      SELECT id
      FROM public.agent_commands
      WHERE schema_version = 1
        AND command_type = ANY($1::text[])
        AND attempts < max_attempts
        AND (
          (status = 'Pending' AND available_at <= now())
          OR (status = 'Claimed' AND lease_expires_at <= clock_timestamp())
        )
      ORDER BY available_at ASC, created_at ASC, id ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE public.agent_commands AS c
    SET status = 'Claimed',
        attempts = c.attempts + 1,
        claimed_by = $2,
        lease_expires_at = clock_timestamp() + make_interval(secs => $3::double precision),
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
    [commandTypes, options.workerId, leaseSeconds(options.leaseDurationMs)],
  )

  return result.rows[0] ?? null
}

/**
 * Returns the recorded command disposition if commandId is already in
 * agent_workflow.processed_commands, falling back to workflow_checkpoints.status only for legacy
 * rows written before processed_commands.disposition existed.
 */
async function getProcessedCommandStatus(
  client: pg.Pool | pg.PoolClient,
  commandId: string,
): Promise<CommandDisposition | null> {
  const result = await client.query<{
    checkpoint_status: string | null
    disposition: string | null
  }>(
    `
    SELECT pc.disposition, wc.status AS checkpoint_status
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
  const row = result.rows[0]
  if (
    row?.disposition === 'Completed' ||
    row?.disposition === 'ClarificationNeeded' ||
    row?.disposition === 'Failed'
  ) {
    return row.disposition
  }
  return row?.checkpoint_status === 'Failed' ? 'Failed' : 'Completed'
}

function checkpointStatusFor(disposition: CommandDisposition): CheckpointStatus {
  return disposition === 'ClarificationNeeded' ? 'WaitingClarification' : disposition
}

async function saveCheckpoint(
  client: pg.PoolClient,
  run: RunKey,
  status: CheckpointStatus,
  state: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `
    INSERT INTO agent_workflow.workflow_checkpoints (run_id, commission_id, workspace_id, status, state, updated_at)
    VALUES ($1, $2, $3, $4, $5::jsonb, now())
    ON CONFLICT (run_id) DO UPDATE
    SET status = EXCLUDED.status,
        state = EXCLUDED.state,
        updated_at = now()
    `,
    [run.runId, run.commissionId, run.workspaceId, status, JSON.stringify(state)],
  )
}

async function finalizeCommandStatus(
  client: pg.PoolClient,
  commandId: string,
  status: CommandDisposition,
  errorSummary: string | null,
): Promise<void> {
  await client.query(
    `
    UPDATE public.agent_commands
    SET status = $2,
        lease_expires_at = NULL,
        last_error = CASE WHEN $2 = 'DeadLettered' AND $3::text IS NULL THEN last_error ELSE $3 END,
        updated_at = now(),
        completed_at = now()
    WHERE id = $1 AND schema_version = 1
    `,
    [commandId, status === 'Failed' ? 'DeadLettered' : 'Completed', errorSummary],
  )
}

function assertClaimOwner(result: pg.QueryResult, claim: CommandClaim): void {
  if (result.rowCount !== 1) {
    throw new LeaseLostError(claim.commandId, claim.claimedBy)
  }
}

// Test expiry after acquiring the row lock, since the lock wait can outlast the lease.
const LOCK_CLAIM = `
  WITH locked AS MATERIALIZED (
    SELECT id, lease_expires_at
    FROM public.agent_commands
    WHERE id = $1
      AND schema_version = 1
      AND status = 'Claimed'
      AND claimed_by = $2
      AND attempts = $3
    FOR UPDATE
  )
`

export async function lockLiveClaim(client: pg.PoolClient, claim: CommandClaim): Promise<void> {
  const result = await client.query(
    `${LOCK_CLAIM}
    SELECT id FROM locked WHERE lease_expires_at > clock_timestamp()`,
    [claim.commandId, claim.claimedBy, claim.attempt],
  )
  assertClaimOwner(result, claim)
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

async function finishLockedCommand(
  client: pg.PoolClient,
  command: CommandKey,
  status: CommandDisposition,
  outcome?: TerminalOutcome,
  onBeforeCommit?: (client: pg.PoolClient) => Promise<void>,
): Promise<boolean> {
  await finalizeCommandStatus(client, command.commandId, status, outcome?.errorSummary ?? null)
  if (!outcome) return true

  const processed = await client.query(
    `
    INSERT INTO agent_workflow.processed_commands (command_id, command_type, run_id, disposition)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (command_id) DO NOTHING
    `,
    [command.commandId, command.commandType, command.runId, status],
  )
  if (processed.rowCount === 0) return true

  if (outcome.preserveCheckpoint !== true) {
    await saveCheckpoint(client, command, checkpointStatusFor(status), outcome.checkpointState)
  }
  if (onBeforeCommit) {
    await onBeforeCommit(client)
  }
  for (const event of outcome.events) {
    await insertAgentEvent(client, event)
  }
  return false
}

function finishCommand(
  pool: pg.Pool,
  command: QueueCommand,
  status: CommandDisposition,
  outcome?: TerminalOutcome,
  onBeforeCommit?: (client: pg.PoolClient) => Promise<void>,
): Promise<boolean> {
  return inTransaction(pool, async client => {
    await lockLiveClaim(client, command)
    return finishLockedCommand(client, command, status, outcome, onBeforeCommit)
  })
}

function recoverExpiredCommand(
  pool: pg.Pool,
  commandTypes: CommandType[],
  buildFailure: (
    client: pg.PoolClient,
    row: ClaimedCommandRow,
  ) => Promise<TerminalOutcome> | TerminalOutcome,
): Promise<{ alreadyProcessed: boolean; commandId: string; status: CommandDisposition } | null> {
  return inTransaction(pool, async client => {
    const result = await client.query<ClaimedCommandRow>(
      `
      SELECT id, command_type, schema_version, run_id, commission_id, workspace_id, payload,
             attempts, max_attempts
      FROM public.agent_commands
      WHERE schema_version = 1
        AND command_type = ANY($1::text[])
        AND status = 'Claimed'
        AND attempts >= max_attempts
        AND lease_expires_at <= clock_timestamp()
      ORDER BY available_at ASC, created_at ASC, id ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
      `,
      [commandTypes],
    )
    const row = result.rows[0]
    if (!row) return null

    const command = {
      commandId: row.id,
      commandType: row.command_type,
      commissionId: row.commission_id,
      runId: row.run_id,
      workspaceId: row.workspace_id,
    }
    const existing = await getProcessedCommandStatus(client, command.commandId)
    const status = existing ?? 'Failed'
    const alreadyProcessed = await finishLockedCommand(
      client,
      command,
      status,
      existing ? undefined : await buildFailure(client, row),
    )
    return { alreadyProcessed, commandId: command.commandId, status }
  })
}

async function loadFallbackResumableClarification(
  client: pg.PoolClient,
  command: QueueCommand,
  resumeExpectation: ResumeCheckpointExpectation,
): Promise<{ kind: 'Resumable'; resumable: ResumableCheckpoint }> {
  // Allow resuming pre-C3 waiting runs that have an answered Clarification row but no checkpoint yet.
  const clarification = await client.query<{ questions: unknown }>(
    `
    SELECT questions
    FROM public.clarifications
    WHERE id = $1
      AND commission_id = $2
      AND run_id = $3
      AND status = 'Answered'
      AND answers IS NOT NULL
    LIMIT 1
    `,
    [resumeExpectation.clarificationId, command.commissionId, command.runId],
  )
  const questions = Array.isArray(clarification.rows[0]?.questions)
    ? (clarification.rows[0].questions as ClarificationQuestion[])
    : null
  if (!questions || questions.length === 0) {
    throw new InputUnavailableError(
      `Workflow checkpoint for run ${command.runId} is not resumable for Clarification ${resumeExpectation.clarificationId}`,
    )
  }
  return {
    kind: 'Resumable',
    resumable: {
      briefVersion: resumeExpectation.briefVersion,
      clarificationId: resumeExpectation.clarificationId,
      questions,
    },
  }
}

async function resolveResumeCheckpoint(
  client: pg.PoolClient,
  command: QueueCommand,
  row: { state: Record<string, unknown> | null; status: string } | undefined,
  resumeExpectation: ResumeCheckpointExpectation | undefined,
): Promise<
  | { kind: 'Duplicate'; status: CommandDisposition }
  | { kind: 'Resumable'; resumable: ResumableCheckpoint }
> {
  if (!resumeExpectation) {
    throw new InputUnavailableError(
      `Workflow checkpoint for run ${command.runId} is missing expected Clarification metadata`,
    )
  }
  if (!row) {
    return loadFallbackResumableClarification(client, command, resumeExpectation)
  }

  const previousState = row.state
  const sameClarification = previousState?.clarificationId === resumeExpectation.clarificationId
  if (sameClarification) {
    if (row.status === 'Running' && previousState?.startedCommandId !== command.commandId) {
      return { kind: 'Duplicate', status: 'Completed' }
    }
    if (row.status === 'Completed' || row.status === 'Failed') {
      return { kind: 'Duplicate', status: row.status }
    }
  }

  const isResumable =
    row.status === 'WaitingClarification' ||
    (row.status === 'Running' && previousState?.startedCommandId === command.commandId)
  const questions = Array.isArray(previousState?.questions)
    ? (previousState.questions as ClarificationQuestion[])
    : null
  if (
    !isResumable ||
    !sameClarification ||
    previousState?.briefVersion !== resumeExpectation.briefVersion ||
    !questions ||
    questions.length === 0
  ) {
    throw new InputUnavailableError(
      `Workflow checkpoint for run ${command.runId} is not resumable for Clarification ${resumeExpectation.clarificationId}`,
    )
  }

  return {
    kind: 'Resumable',
    resumable: {
      briefVersion: resumeExpectation.briefVersion,
      clarificationId: resumeExpectation.clarificationId,
      ...(previousState.language === 'en' || previousState.language === 'id'
        ? { language: previousState.language }
        : {}),
      questions,
    },
  }
}

function startCommand(
  pool: pg.Pool,
  command: QueueCommand,
  startedEvent: CommissionAnalysisStartedEvent,
  resumeExpectation?: ResumeCheckpointExpectation,
): Promise<StartCommandResult> {
  return inTransaction(pool, async client => {
    await lockLiveClaim(client, command)
    const existing = await getProcessedCommandStatus(client, command.commandId)
    if (existing) return { kind: 'AlreadyProcessed', status: existing }

    const checkpoint = await client.query<{
      state: Record<string, unknown> | null
      status: string
    }>(
      `
      SELECT status, state
      FROM agent_workflow.workflow_checkpoints
      WHERE run_id = $1
      FOR UPDATE
      `,
      [command.runId],
    )
    const row = checkpoint.rows[0]
    const previousState = row?.state
    let resumable: ResumableCheckpoint | undefined

    if (command.commandType === 'ResumeCommissionAnalysis') {
      const resolution = await resolveResumeCheckpoint(client, command, row, resumeExpectation)
      if (resolution.kind === 'Duplicate') {
        return resolution
      }
      resumable = resolution.resumable
    }

    await saveCheckpoint(client, command, 'Running', {
      ...previousState,
      attempt: command.attempt,
      briefVersion: startedEvent.briefVersion,
      startedCommandId: command.commandId,
      ...(startedEvent.clarificationId !== undefined
        ? { clarificationId: startedEvent.clarificationId }
        : {}),
      ...(startedEvent.replyRevision !== undefined
        ? { replyRevision: startedEvent.replyRevision }
        : {}),
      ...(resumable && !Array.isArray(previousState?.questions)
        ? {
            questions: resumable.questions,
            ...(resumable.language ? { language: resumable.language } : {}),
          }
        : {}),
    })
    if (previousState?.startedCommandId !== command.commandId) {
      await insertAgentEvent(client, startedEvent)
    }
    return resumable ? { kind: 'Started', resumable } : { kind: 'Started' }
  })
}

async function retryCommand(
  pool: pg.Pool,
  claim: CommandClaim,
  delayMs: number,
  errorSummary: string,
): Promise<void> {
  const updated = await pool.query(
    `${LOCK_CLAIM}
    UPDATE public.agent_commands AS c
    SET status = 'Pending',
        available_at = now() + make_interval(secs => $4::double precision),
        claimed_by = NULL,
        lease_expires_at = NULL,
        last_error = $5,
        updated_at = now()
    FROM locked
    WHERE c.id = locked.id
      AND locked.lease_expires_at > clock_timestamp()
    `,
    [claim.commandId, claim.claimedBy, claim.attempt, delayMs / 1000, errorSummary],
  )
  assertClaimOwner(updated, claim)
}

async function renewLease(
  pool: pg.Pool,
  claim: CommandClaim,
  leaseDurationMs: number,
): Promise<void> {
  const updated = await pool.query(
    `${LOCK_CLAIM}
    UPDATE public.agent_commands AS c
    SET lease_expires_at = clock_timestamp() + make_interval(secs => $4::double precision),
        updated_at = clock_timestamp()
    FROM locked
    WHERE c.id = locked.id
      AND locked.lease_expires_at > clock_timestamp()
    `,
    [claim.commandId, claim.claimedBy, claim.attempt, leaseSeconds(leaseDurationMs)],
  )
  assertClaimOwner(updated, claim)
}

async function findDuplicateResumeStatus(
  pool: pg.Pool,
  runId: string,
  clarificationId: string,
): Promise<'Completed' | 'Failed' | null> {
  const result = await pool.query<{ state: Record<string, unknown> | null; status: string }>(
    `
    SELECT status, state
    FROM agent_workflow.workflow_checkpoints
    WHERE run_id = $1
    `,
    [runId],
  )
  const row = result.rows[0]
  if (
    row &&
    row.state?.clarificationId === clarificationId &&
    (row.status === 'Completed' || row.status === 'Failed')
  ) {
    return row.status
  }
  return null
}

export function createPgCommandQueue(pool: pg.Pool) {
  return {
    claimNextCommand: (options: ClaimCommandOptions) => claimNextCommand(pool, options),
    findDuplicateResumeStatus: (runId: string, clarificationId: string) =>
      findDuplicateResumeStatus(pool, runId, clarificationId),
    finishCommand: (
      command: QueueCommand,
      status: CommandDisposition,
      outcome?: TerminalOutcome,
      onBeforeCommit?: (client: pg.PoolClient) => Promise<void>,
    ) => finishCommand(pool, command, status, outcome, onBeforeCommit),
    getProcessedCommandStatus: (commandId: string) => getProcessedCommandStatus(pool, commandId),
    recoverExpiredCommand: (
      buildFailure: (
        client: pg.PoolClient,
        row: ClaimedCommandRow,
      ) => Promise<TerminalOutcome> | TerminalOutcome,
    ) => recoverExpiredCommand(pool, DEFAULT_COMMAND_TYPES, buildFailure),
    renewLease: (claim: CommandClaim, leaseDurationMs: number) =>
      renewLease(pool, claim, leaseDurationMs),
    retryCommand: (claim: CommandClaim, delayMs: number, errorSummary: string) =>
      retryCommand(pool, claim, delayMs, errorSummary),
    startCommand: (
      command: QueueCommand,
      startedEvent: CommissionAnalysisStartedEvent,
      resumeExpectation?: ResumeCheckpointExpectation,
    ) => startCommand(pool, command, startedEvent, resumeExpectation),
  }
}
