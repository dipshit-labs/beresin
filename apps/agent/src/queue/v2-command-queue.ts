import type pg from 'pg'

import type { V2AgentEvent, V2CommissionAnalysisStartedEvent } from '../v2/events.ts'
import type { LeasedV2CommandRow, RunInput, TrustedV2Invocation } from '../v2/types.ts'
import type { CheckpointStatus, CommandClaim, CommandDisposition } from './command-queue.ts'
import type { RetryBudgetSnapshot } from './retry-budget/types.ts'

import { ContractValidationError } from '../contracts/messages.ts'
import {
  areV2RunInputsEqual,
  hasPrivateQueueMetadata,
  parseExactPositiveSafeBigInt,
  validateV2Event,
} from '../v2/events.ts'
import { cloneAndFreezeRunInput, validateV2Invocation } from '../v2/invocation.ts'
import { V2AuthorizationDeniedError, V2StaleInputError } from '../v2/types.ts'
import { inTransaction, LeaseLostError } from './command-queue.ts'
import {
  markV2RetryBudgetTerminalIfExists,
  recoverAndMarkV2BudgetTerminalIfExists,
} from './retry-budget/store.ts'

export class StaleGenerationError extends V2StaleInputError {
  readonly deployment: string
  readonly fixtureGeneration: number

  constructor(deployment: string, fixtureGeneration: number) {
    super({ reason: 'BlockedRetiredGeneration' })
    this.deployment = deployment
    this.fixtureGeneration = fixtureGeneration
  }
}

export interface ClaimedV2CommandRow {
  attempts: number
  claimed_by?: string | null
  command_type: string
  commission_id: string
  db_now: Date
  deployment: string | null
  fixture_generation: string | null
  id: string
  lease_expires_at: Date
  max_attempts: number
  payload: unknown
  persisted_mode: string | null
  run_id: string
  schema_version: number
  workspace_id: string
}

export interface V2QueueMetadata {
  deployment: string
  fixtureGeneration: number
}

export type V2CommandClaim = CommandClaim & V2QueueMetadata

export type V2QueueCommand = V2CommandClaim & {
  commandType: 'AnalyzeCommission'
  commissionId: string
  input: RunInput
  runId: string
  schemaVersion: 2
  workspaceId: string
}

export interface V2RejectedClaimRow {
  attempts: number
  claimedBy: string
  commandId: string
  deployment: string | null
  fixtureGeneration: string | null
}

export interface V2TerminalOutcome {
  checkpointState: Record<string, unknown>
  errorSummary?: string
  events: V2AgentEvent[]
  preserveCheckpoint?: boolean
}

export type V2StartCommandResult =
  | { kind: 'AlreadyProcessed'; status: CommandDisposition }
  | { kind: 'Started' }

export interface V2RecoveredExpiredResult {
  alreadyProcessed: boolean
  commandId: string
  status: CommandDisposition | 'DeadLettered'
}

export type V2RecoveryOutcomeBuilder = (
  command: V2QueueCommand,
  budgetSnapshot: RetryBudgetSnapshot | null,
) => Promise<V2TerminalOutcome> | V2TerminalOutcome

// Test expiry after acquiring the row lock, since the lock wait can outlast the lease.
const LOCK_V2_CLAIM = `
  WITH locked AS MATERIALIZED (
    SELECT id, lease_expires_at
    FROM public.agent_commands
    WHERE id = $1
      AND schema_version = 2
      AND command_type = 'AnalyzeCommission'
      AND persisted_mode = 'CommissionAgent'
      AND status = 'Claimed'
      AND claimed_by = $2
      AND attempts = $3
      AND deployment = $4
      AND fixture_generation = $5::bigint
    FOR UPDATE
  )
`

function leaseSeconds(leaseDurationMs: number): number {
  return Math.max(1, Math.ceil(leaseDurationMs / 1000))
}

function assertV2ClaimOwner(result: pg.QueryResult, claim: V2CommandClaim): void {
  if (result.rowCount !== 1) {
    throw new LeaseLostError(claim.commandId, claim.claimedBy)
  }
}

export function parseV2ClaimedCommandRow(
  row: ClaimedV2CommandRow,
  claimedBy?: string,
): LeasedV2CommandRow {
  return {
    id: row.id,
    commandType: row.command_type,
    commissionId: row.commission_id,
    deployment: row.deployment,
    fixtureGeneration: parseExactPositiveSafeBigInt(row.fixture_generation),
    persistedMode: row.persisted_mode,
    runId: row.run_id,
    schemaVersion: row.schema_version,
    workspaceId: row.workspace_id,
    lease: {
      attempt: row.attempts,
      claimedBy: claimedBy ?? row.claimed_by ?? '',
      leaseExpiresAt: row.lease_expires_at,
    },
  }
}

function assertValidV2Scope(deployment: string, fixtureGeneration: number): void {
  if (
    deployment.trim().length === 0 ||
    !Number.isSafeInteger(fixtureGeneration) ||
    fixtureGeneration < 1
  ) {
    throw new StaleGenerationError(deployment, fixtureGeneration)
  }
}

/**
 * Acquires the PostgreSQL FOR KEY SHARE generation lock via SECURITY DEFINER function
 * `public.lock_analysis_queue_generation`. MUST be called first inside every v2 transaction before
 * locking queue, checkpoint, retry budget, or event rows.
 */
export async function assertActiveV2Generation(
  client: pg.PoolClient,
  deployment: string,
  fixtureGeneration: number,
): Promise<void> {
  assertValidV2Scope(deployment, fixtureGeneration)
  const result = await client.query<{ active: boolean }>(
    `SELECT public.lock_analysis_queue_generation($1::text, $2::bigint) AS active`,
    [deployment, String(fixtureGeneration)],
  )
  if (result.rows[0]?.active !== true) {
    throw new StaleGenerationError(deployment, fixtureGeneration)
  }
}

export async function lockLiveV2Claim(client: pg.PoolClient, claim: V2CommandClaim): Promise<void> {
  const result = await client.query(
    `${LOCK_V2_CLAIM}
    SELECT id FROM locked WHERE lease_expires_at > clock_timestamp()`,
    [
      claim.commandId,
      claim.claimedBy,
      claim.attempt,
      claim.deployment,
      String(claim.fixtureGeneration),
    ],
  )
  assertV2ClaimOwner(result, claim)
}

function formatInputError(reason: string): string {
  return reason.startsWith('Input: ') ? reason : `Input: ${reason}`
}

function buildV2CheckpointPayload(
  command: V2QueueCommand,
  fields: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...fields,
    commandId: command.commandId,
    input: cloneAndFreezeRunInput(command.input),
    schemaVersion: 2,
  }
}

export async function insertV2AgentEvent(
  client: pg.PoolClient,
  event: V2AgentEvent,
  queueMetadata: V2QueueMetadata,
): Promise<void> {
  if (
    queueMetadata.deployment.trim().length === 0 ||
    parseExactPositiveSafeBigInt(queueMetadata.fixtureGeneration) === null
  ) {
    throw new StaleGenerationError(queueMetadata.deployment, queueMetadata.fixtureGeneration)
  }
  const valid = validateV2Event(event)
  await client.query(
    `
    INSERT INTO public.agent_events (
      id, event_type, schema_version, command_id, run_id, commission_id, workspace_id,
      deployment, fixture_generation, payload, occurred_at
    )
    VALUES ($1, $2, 2, $3, $4, $5, $6, $7, $8::bigint, $9::jsonb, $10)
    `,
    [
      valid.eventId,
      valid.type,
      valid.commandId,
      valid.input.runId,
      valid.input.commissionId,
      valid.input.workspaceId,
      queueMetadata.deployment,
      String(queueMetadata.fixtureGeneration),
      JSON.stringify(valid),
      valid.occurredAt,
    ],
  )
}

/**
 * Claims the next available v2 AnalyzeCommission command using FOR UPDATE SKIP LOCKED. Never claims
 * schema_version = 1 or ResumeCommissionAnalysis rows.
 */
export async function claimNextV2Command(
  pool: pg.Pool,
  workerId: string,
  leaseDurationMs: number,
  expectedScope?: V2QueueMetadata,
): Promise<ClaimedV2CommandRow | null> {
  if (expectedScope !== undefined) {
    assertValidV2Scope(expectedScope.deployment, expectedScope.fixtureGeneration)
  }
  const params: unknown[] = [workerId, leaseSeconds(leaseDurationMs)]
  let expectedFilter = ''
  if (expectedScope !== undefined) {
    params.push(expectedScope.deployment, String(expectedScope.fixtureGeneration))
    expectedFilter = 'AND deployment = $3 AND fixture_generation = $4::bigint'
  }
  const result = await pool.query<ClaimedV2CommandRow>(
    `
    WITH candidate AS (
      SELECT id
      FROM public.agent_commands
      WHERE schema_version = 2
        AND command_type = 'AnalyzeCommission'
        AND attempts < max_attempts
        AND (
          (status = 'Pending' AND available_at <= now())
          OR (status = 'Claimed' AND lease_expires_at <= clock_timestamp())
        )
        ${expectedFilter}
      ORDER BY available_at ASC, created_at ASC, id ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE public.agent_commands AS c
    SET status = 'Claimed',
        attempts = c.attempts + 1,
        claimed_by = $1,
        lease_expires_at = clock_timestamp() + make_interval(secs => $2::double precision),
        updated_at = now()
    FROM candidate
    WHERE c.id = candidate.id
    RETURNING
      c.id,
      c.command_type,
      c.schema_version,
      c.persisted_mode,
      c.run_id,
      c.commission_id,
      c.workspace_id,
      c.deployment,
      c.fixture_generation::text AS fixture_generation,
      c.payload,
      c.attempts,
      c.max_attempts,
      c.claimed_by,
      c.lease_expires_at,
      clock_timestamp() AS db_now
    `,
    params,
  )
  return result.rows[0] ?? null
}

async function getProcessedV2CommandStatus(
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

async function saveV2Checkpoint(
  client: pg.PoolClient,
  command: Pick<V2QueueCommand, 'commissionId' | 'runId' | 'workspaceId'>,
  status: CheckpointStatus,
  state: Record<string, unknown>,
  onlyIfOwnerMatches = false,
): Promise<void> {
  if (hasPrivateQueueMetadata(state)) {
    throw new ContractValidationError(
      'v2/WorkflowCheckpoint',
      'Checkpoint state must not contain private queue metadata keys',
    )
  }
  const ownerGuard = onlyIfOwnerMatches
    ? `WHERE wc.commission_id = EXCLUDED.commission_id
      AND wc.workspace_id = EXCLUDED.workspace_id
      AND wc.state -> 'schemaVersion' = '2'::jsonb
      AND wc.state -> 'commandId' = EXCLUDED.state -> 'commandId'
      AND wc.state -> 'input' = EXCLUDED.state -> 'input'`
    : ''
  await client.query(
    `
    INSERT INTO agent_workflow.workflow_checkpoints AS wc (
      run_id, commission_id, workspace_id, status, state, updated_at
    )
    VALUES ($1, $2, $3, $4, $5::jsonb, now())
    ON CONFLICT (run_id) DO UPDATE
    SET status = EXCLUDED.status,
        state = EXCLUDED.state,
        updated_at = now()
    ${ownerGuard}
    `,
    [command.runId, command.commissionId, command.workspaceId, status, JSON.stringify(state)],
  )
}

function doesCheckpointMatchCommand(
  previousState: Record<string, unknown> | null,
  command: V2QueueCommand,
): boolean {
  return (
    previousState !== null &&
    previousState.schemaVersion === 2 &&
    previousState.commandId === command.commandId &&
    areV2RunInputsEqual(previousState.input, command.input)
  )
}

function assertExistingCheckpointBinding(
  previousState: Record<string, unknown> | null,
  command: V2QueueCommand,
): void {
  if (!doesCheckpointMatchCommand(previousState, command)) {
    throw new V2AuthorizationDeniedError()
  }
}

async function finalizeV2CommandStatus(
  client: pg.PoolClient,
  command: Pick<V2QueueCommand, 'commandId' | 'deployment' | 'fixtureGeneration'>,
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
    WHERE id = $1
      AND schema_version = 2
      AND deployment = $4
      AND fixture_generation = $5::bigint
    `,
    [
      command.commandId,
      status === 'Failed' ? 'DeadLettered' : 'Completed',
      errorSummary,
      command.deployment,
      String(command.fixtureGeneration),
    ],
  )
}

async function lockV2Checkpoint(
  client: pg.PoolClient,
  runId: string,
): Promise<{ state: Record<string, unknown> | null; status: string } | undefined> {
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
    [runId],
  )
  return checkpoint.rows[0]
}

async function finishLockedV2Command(
  client: pg.PoolClient,
  command: V2QueueCommand,
  status: CommandDisposition,
  outcome: V2TerminalOutcome | undefined,
  errorSummary: string | null,
  retryBudgetCode?: string,
  onlyIfCheckpointOwnerMatches = false,
): Promise<boolean> {
  await finalizeV2CommandStatus(client, command, status, errorSummary)
  if (!outcome) return true

  const processed = await client.query(
    `
    INSERT INTO agent_workflow.processed_commands (command_id, command_type, run_id, disposition)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (command_id) DO NOTHING
    `,
    [command.commandId, command.commandType, command.runId, status],
  )
  if ((processed.rowCount ?? 0) === 0) return true

  if (outcome.preserveCheckpoint !== true) {
    await saveV2Checkpoint(
      client,
      command,
      status === 'ClarificationNeeded' ? 'WaitingClarification' : status,
      buildV2CheckpointPayload(command, outcome.checkpointState),
      onlyIfCheckpointOwnerMatches,
    )
  }

  const defaultTerminalCode =
    status === 'Completed' || status === 'ClarificationNeeded' ? status : undefined
  const budgetTerminalCode = retryBudgetCode ?? defaultTerminalCode
  if (budgetTerminalCode !== undefined) {
    await markV2RetryBudgetTerminalIfExists(
      client,
      command.runId,
      command.commandId,
      budgetTerminalCode,
    )
  }

  for (const event of outcome.events) {
    await insertV2AgentEvent(client, event, command)
  }
  return false
}

function startV2Command(
  pool: pg.Pool,
  command: V2QueueCommand,
  startedEvent: V2CommissionAnalysisStartedEvent,
): Promise<V2StartCommandResult> {
  return inTransaction(pool, async client => {
    await assertActiveV2Generation(client, command.deployment, command.fixtureGeneration)
    await lockLiveV2Claim(client, command)

    const existing = await getProcessedV2CommandStatus(client, command.commandId)
    if (existing) return { kind: 'AlreadyProcessed', status: existing }

    const row = await lockV2Checkpoint(client, command.runId)
    const previousState = row?.state ?? null
    if (row) {
      assertExistingCheckpointBinding(previousState, command)
    }

    await saveV2Checkpoint(
      client,
      command,
      'Running',
      buildV2CheckpointPayload(command, {
        ...previousState,
        attempt: command.attempt,
        startedCommandId: command.commandId,
      }),
    )

    if (previousState?.startedCommandId !== command.commandId) {
      if (
        startedEvent.commandId !== command.commandId ||
        !areV2RunInputsEqual(startedEvent.input, command.input)
      ) {
        throw new V2AuthorizationDeniedError()
      }
      await insertV2AgentEvent(client, startedEvent, command)
    }

    return { kind: 'Started' }
  })
}

function renewV2Lease(
  pool: pg.Pool,
  claim: V2CommandClaim,
  leaseDurationMs: number,
): Promise<void> {
  return inTransaction(pool, async client => {
    await assertActiveV2Generation(client, claim.deployment, claim.fixtureGeneration)
    const updated = await client.query(
      `${LOCK_V2_CLAIM}
      UPDATE public.agent_commands AS c
      SET lease_expires_at = clock_timestamp() + make_interval(secs => $6::double precision),
          updated_at = clock_timestamp()
      FROM locked
      WHERE c.id = locked.id
        AND locked.lease_expires_at > clock_timestamp()
      `,
      [
        claim.commandId,
        claim.claimedBy,
        claim.attempt,
        claim.deployment,
        String(claim.fixtureGeneration),
        leaseSeconds(leaseDurationMs),
      ],
    )
    assertV2ClaimOwner(updated, claim)
  })
}

function retryV2Command(
  pool: pg.Pool,
  command: V2QueueCommand,
  delayMs: number,
  errorSummary: string,
  checkpointState: Record<string, unknown>,
): Promise<void> {
  return inTransaction(pool, async client => {
    await assertActiveV2Generation(client, command.deployment, command.fixtureGeneration)
    await lockLiveV2Claim(client, command)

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
        AND schema_version = 2
        AND deployment = $4
        AND fixture_generation = $5::bigint
      `,
      [
        command.commandId,
        Math.max(0, delayMs) / 1000,
        errorSummary,
        command.deployment,
        String(command.fixtureGeneration),
      ],
    )

    const row = await lockV2Checkpoint(client, command.runId)
    const previousState = row?.state ?? null
    if (row) {
      assertExistingCheckpointBinding(previousState, command)
    }

    await saveV2Checkpoint(
      client,
      command,
      'Running',
      buildV2CheckpointPayload(command, {
        ...previousState,
        ...checkpointState,
        attempt: command.attempt,
        ...(previousState?.startedCommandId !== undefined
          ? { startedCommandId: previousState.startedCommandId }
          : {}),
      }),
    )
  })
}

function finishV2Command(
  pool: pg.Pool,
  command: V2QueueCommand,
  status: CommandDisposition,
  outcome?: V2TerminalOutcome,
  retryBudgetCode?: string,
): Promise<void> {
  return inTransaction(pool, async client => {
    await assertActiveV2Generation(client, command.deployment, command.fixtureGeneration)
    await lockLiveV2Claim(client, command)
    await finishLockedV2Command(
      client,
      command,
      status,
      outcome,
      outcome?.errorSummary ?? null,
      retryBudgetCode,
    )
  })
}

async function rejectClaimedV2Command(
  pool: pg.Pool,
  row: V2RejectedClaimRow,
  reason: string,
): Promise<boolean> {
  const result = await pool.query(
    `
    UPDATE public.agent_commands
    SET status = 'DeadLettered',
        lease_expires_at = NULL,
        last_error = $6,
        updated_at = now(),
        completed_at = now()
    WHERE id = $1
      AND schema_version = 2
      AND status = 'Claimed'
      AND claimed_by = $2
      AND attempts = $3
      AND lease_expires_at > clock_timestamp()
      AND deployment IS NOT DISTINCT FROM $4
      AND fixture_generation IS NOT DISTINCT FROM $5::bigint
    `,
    [
      row.commandId,
      row.claimedBy,
      row.attempts,
      row.deployment,
      row.fixtureGeneration,
      formatInputError(reason),
    ],
  )
  return (result.rowCount ?? 0) === 1
}

const MAX_EXPIRED_RECOVERY_CANDIDATES_PER_POLL = 16

async function peekExpiredV2Candidate(
  pool: pg.Pool,
  activeDeployment: string,
  expectedFixtureGeneration: number | undefined,
  excludedIds: readonly string[],
): Promise<ClaimedV2CommandRow | null> {
  const params: unknown[] = [activeDeployment]
  const filters: string[] = []
  if (expectedFixtureGeneration !== undefined) {
    params.push(String(expectedFixtureGeneration))
    filters.push(`AND deployment = $1 AND fixture_generation = $${params.length}::bigint`)
  } else {
    filters.push('AND (deployment IS NULL OR deployment = $1)')
  }
  if (excludedIds.length > 0) {
    params.push(excludedIds)
    filters.push(`AND NOT (id = ANY($${params.length}::uuid[]))`)
  }
  const result = await pool.query<ClaimedV2CommandRow>(
    `
    SELECT
      id,
      command_type,
      schema_version,
      persisted_mode,
      run_id,
      commission_id,
      workspace_id,
      deployment,
      fixture_generation::text AS fixture_generation,
      payload,
      attempts,
      max_attempts,
      claimed_by,
      lease_expires_at,
      clock_timestamp() AS db_now
    FROM public.agent_commands
    WHERE schema_version = 2
      AND command_type = 'AnalyzeCommission'
      AND status = 'Claimed'
      AND attempts >= max_attempts
      AND lease_expires_at <= clock_timestamp()
      ${filters.join('\n      ')}
    ORDER BY available_at ASC, created_at ASC, id ASC
    LIMIT 1
    `,
    params,
  )
  return result.rows[0] ?? null
}

async function deadLetterExpiredV2Candidate(
  pool: pg.Pool,
  candidate: ClaimedV2CommandRow,
  reason: string,
): Promise<V2RecoveredExpiredResult | null> {
  const result = await pool.query(
    `
    WITH locked AS (
      SELECT id
      FROM public.agent_commands
      WHERE id = $1
        AND schema_version = 2
        AND status = 'Claimed'
        AND attempts >= max_attempts
        AND lease_expires_at <= clock_timestamp()
        AND deployment IS NOT DISTINCT FROM $2
        AND fixture_generation IS NOT DISTINCT FROM $3::bigint
      FOR UPDATE SKIP LOCKED
    )
    UPDATE public.agent_commands AS c
    SET status = 'DeadLettered',
        lease_expires_at = NULL,
        last_error = $4,
        updated_at = now(),
        completed_at = now()
    FROM locked
    WHERE c.id = locked.id
    `,
    [candidate.id, candidate.deployment, candidate.fixture_generation, formatInputError(reason)],
  )
  return (result.rowCount ?? 0) === 1
    ? { alreadyProcessed: false, commandId: candidate.id, status: 'DeadLettered' }
    : null
}

function validateExpiredCandidate(
  candidate: ClaimedV2CommandRow,
  workerId: string,
  activeDeployment: string,
  expectedFixtureGeneration?: number,
) {
  const dbNow = candidate.db_now instanceof Date ? candidate.db_now : new Date(candidate.db_now)
  const parsed = parseV2ClaimedCommandRow(candidate, workerId)
  return validateV2Invocation(
    {
      ...parsed,
      lease: {
        attempt: Math.max(1, candidate.attempts),
        claimedBy: workerId,
        isLive: true,
        leaseExpiresAt: new Date(dbNow.getTime() + 60_000),
      },
    },
    candidate.payload,
    {
      deployment: activeDeployment,
      fixtureGeneration: expectedFixtureGeneration ?? parsed.fixtureGeneration ?? 0,
      now: dbNow,
    },
  )
}

async function recoverLockedExpiredV2Command(
  client: pg.PoolClient,
  candidateId: string,
  workerId: string,
  invocation: TrustedV2Invocation,
  buildRecoveryOutcome: V2RecoveryOutcomeBuilder,
): Promise<V2RecoveredExpiredResult | null> {
  const { deployment, fixtureGeneration } = invocation.queueMetadata
  await assertActiveV2Generation(client, deployment, fixtureGeneration)

  const locked = await client.query<{ id: string; attempts: number }>(
    `
    SELECT id, attempts
    FROM public.agent_commands
    WHERE id = $1
      AND schema_version = 2
      AND command_type = 'AnalyzeCommission'
      AND persisted_mode = 'CommissionAgent'
      AND status = 'Claimed'
      AND attempts >= max_attempts
      AND lease_expires_at <= clock_timestamp()
      AND deployment = $2
      AND fixture_generation = $3::bigint
    FOR UPDATE SKIP LOCKED
    `,
    [candidateId, deployment, String(fixtureGeneration)],
  )
  const lockedRow = locked.rows[0]
  if (!lockedRow) return null

  const command: V2QueueCommand = {
    attempt: lockedRow.attempts,
    claimedBy: workerId,
    commandId: invocation.commandId,
    commandType: 'AnalyzeCommission',
    commissionId: invocation.queueMetadata.commissionId,
    deployment,
    fixtureGeneration,
    input: invocation.input,
    runId: invocation.queueMetadata.runId,
    schemaVersion: 2,
    workspaceId: invocation.queueMetadata.workspaceId,
  }

  const existing = await getProcessedV2CommandStatus(client, command.commandId)
  if (existing) {
    await finalizeV2CommandStatus(client, command, existing, null)
    return {
      alreadyProcessed: true,
      commandId: command.commandId,
      status: existing,
    }
  }

  // Lock workflow_checkpoints before inference_retry_budgets to preserve global lock order.
  const existingCheckpoint = await lockV2Checkpoint(client, command.runId)

  const budgetSnapshot = await recoverAndMarkV2BudgetTerminalIfExists(
    client,
    command.runId,
    command.commandId,
    'WorkflowFailed',
  )
  const outcome = await buildRecoveryOutcome(command, budgetSnapshot)
  const preserveCheckpoint =
    outcome.preserveCheckpoint === true ||
    (existingCheckpoint !== undefined &&
      !doesCheckpointMatchCommand(existingCheckpoint.state, command))
  const finalOutcome =
    preserveCheckpoint && outcome.preserveCheckpoint !== true
      ? { ...outcome, preserveCheckpoint: true }
      : outcome

  const alreadyProcessed = await finishLockedV2Command(
    client,
    command,
    'Failed',
    finalOutcome,
    outcome.errorSummary ?? 'Workflow: WorkflowFailed',
    undefined,
    true,
  )
  if (alreadyProcessed) {
    const racedStatus = await getProcessedV2CommandStatus(client, command.commandId)
    return {
      alreadyProcessed: true,
      commandId: command.commandId,
      status: racedStatus ?? 'Failed',
    }
  }

  return { alreadyProcessed: false, commandId: command.commandId, status: 'Failed' }
}

async function tryRecoverExpiredV2Candidate(
  pool: pg.Pool,
  candidate: ClaimedV2CommandRow,
  workerId: string,
  activeDeployment: string,
  buildRecoveryOutcome: V2RecoveryOutcomeBuilder,
  expectedFixtureGeneration?: number,
): Promise<V2RecoveredExpiredResult | null> {
  const validation = validateExpiredCandidate(
    candidate,
    workerId,
    activeDeployment,
    expectedFixtureGeneration,
  )
  if (!validation.ok) {
    return deadLetterExpiredV2Candidate(pool, candidate, validation.reason)
  }

  try {
    return await inTransaction(pool, client =>
      recoverLockedExpiredV2Command(
        client,
        candidate.id,
        workerId,
        validation.invocation,
        buildRecoveryOutcome,
      ),
    )
  } catch (err) {
    if (err instanceof StaleGenerationError) {
      return deadLetterExpiredV2Candidate(pool, candidate, 'BlockedRetiredGeneration')
    }
    throw err
  }
}

async function recoverExpiredV2Command(
  pool: pg.Pool,
  workerId: string,
  activeDeployment: string,
  buildRecoveryOutcome: V2RecoveryOutcomeBuilder,
  expectedFixtureGeneration?: number,
): Promise<V2RecoveredExpiredResult | null> {
  if (expectedFixtureGeneration !== undefined) {
    assertValidV2Scope(activeDeployment, expectedFixtureGeneration)
  }
  const attemptedIds: string[] = []
  while (attemptedIds.length < MAX_EXPIRED_RECOVERY_CANDIDATES_PER_POLL) {
    const candidate = await peekExpiredV2Candidate(
      pool,
      activeDeployment,
      expectedFixtureGeneration,
      attemptedIds,
    )
    if (!candidate) return null

    const recovered = await tryRecoverExpiredV2Candidate(
      pool,
      candidate,
      workerId,
      activeDeployment,
      buildRecoveryOutcome,
      expectedFixtureGeneration,
    )
    if (recovered) return recovered
    attemptedIds.push(candidate.id)
  }
  return null
}

export function createPgV2CommandQueue(pool: pg.Pool) {
  return {
    claimNextCommand: (
      workerId: string,
      leaseDurationMs: number,
      expectedScope?: V2QueueMetadata,
    ) => claimNextV2Command(pool, workerId, leaseDurationMs, expectedScope),
    finishCommand: (
      command: V2QueueCommand,
      status: CommandDisposition,
      outcome?: V2TerminalOutcome,
      retryBudgetCode?: string,
    ) => finishV2Command(pool, command, status, outcome, retryBudgetCode),
    recoverExpiredCommand: (
      workerId: string,
      activeDeployment: string,
      buildRecoveryOutcome: V2RecoveryOutcomeBuilder,
      expectedFixtureGeneration?: number,
    ) =>
      recoverExpiredV2Command(
        pool,
        workerId,
        activeDeployment,
        buildRecoveryOutcome,
        expectedFixtureGeneration,
      ),
    rejectClaimedCommand: (row: V2RejectedClaimRow, reason: string) =>
      rejectClaimedV2Command(pool, row, reason),
    renewLease: (claim: V2CommandClaim, leaseDurationMs: number) =>
      renewV2Lease(pool, claim, leaseDurationMs),
    retryCommand: (
      command: V2QueueCommand,
      delayMs: number,
      errorSummary: string,
      checkpointState: Record<string, unknown>,
    ) => retryV2Command(pool, command, delayMs, errorSummary, checkpointState),
    startCommand: (command: V2QueueCommand, startedEvent: V2CommissionAnalysisStartedEvent) =>
      startV2Command(pool, command, startedEvent),
  }
}
