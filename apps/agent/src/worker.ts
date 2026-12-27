import type pg from 'pg'

import type { AgentEvent } from './contracts/messages.ts'
import type { CommissionScope } from './db/scoped-repository.ts'
import type { WorkerErrorClassification } from './errors/classification.ts'
import type {
  CommissionAnalysisOutcome,
  CommissionModelAdapter,
} from './mastra/agents/model-adapter/types.ts'
import type { CommissionTools } from './mastra/tools/commission-tools.ts'
import type { ToolCallCollector, ToolCallEventEnvelope } from './mastra/tools/tool-call-recorder.ts'
import type {
  ClaimedCommandRow,
  CommandDisposition,
  TerminalOutcome,
} from './queue/command-queue.ts'

import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

import {
  ContractValidationError,
  validateAnalysisResult,
  validateAnalyzeCommission,
  validateResumeCommissionAnalysis,
} from './contracts/messages.ts'
import { createAgentDb } from './db/client.ts'
import { resolveResumeRunInput, ScopedCommissionRepository } from './db/scoped-repository.ts'
import { classifyWorkerError } from './errors/classification.ts'
import { computeRetryDelayMs, sanitizeErrorSummary } from './errors/retry.ts'
import { InputUnavailableError, InvalidRecommendationError } from './errors/stage-errors.ts'
import { UUID_PATTERN, validateClarificationQuestions } from './lib/clarification.ts'
import { createCommissionRequestContext } from './mastra/request-context.ts'
import { createCommissionTools } from './mastra/tools/commission-tools.ts'
import {
  createToolCallCollector,
  runWithToolCallObserver,
  toToolCallRecordedEvent,
} from './mastra/tools/tool-call-recorder.ts'
import { createPgCommandQueue, LeaseLostError } from './queue/command-queue.ts'

export interface CommissionWorkerOptions {
  pool: pg.Pool
  modelAdapter: CommissionModelAdapter
  workerId: string
  tools?: CommissionTools
  pollIntervalMs?: number
  leaseDurationMs?: number
  retryBaseDelayMs?: number
  now?: () => Date
  onError?: (err: unknown) => void
}

export interface ProcessResult {
  claimed: boolean
  commandId?: string
  status?: CommandDisposition | 'Retried' | 'LeaseLost'
  alreadyProcessed?: boolean
  retryDelayMs?: number
}

type EventFields = Omit<ToolCallEventEnvelope, 'eventId'>
type Queue = ReturnType<typeof createPgCommandQueue>
type QueueCommand = Parameters<Queue['finishCommand']>[0]

function maintainLease(renew: () => Promise<void>, intervalMs: number, command: QueueCommand) {
  const timer = new AbortController()
  const ownership = new AbortController()
  const renewal = (async () => {
    try {
      while (!timer.signal.aborted) {
        await sleep(intervalMs, undefined, { signal: timer.signal }).catch((error: unknown) => {
          if (!timer.signal.aborted) throw error
        })
        if (timer.signal.aborted) return
        await renew()
      }
    } catch (cause) {
      ownership.abort(
        cause instanceof LeaseLostError
          ? cause
          : new LeaseLostError(command.commandId, command.claimedBy, { cause }),
      )
    }
  })()

  return {
    signal: ownership.signal,
    async stop() {
      timer.abort()
      await renewal
    },
  }
}

function validateClaimedCommand(row: ClaimedCommandRow) {
  const envelope =
    row.command_type === 'ResumeCommissionAnalysis'
      ? validateResumeCommissionAnalysis(row.payload)
      : validateAnalyzeCommission(row.payload)
  if (
    envelope.commandId !== row.id ||
    envelope.type !== row.command_type ||
    envelope.schemaVersion !== row.schema_version ||
    envelope.runId !== row.run_id ||
    envelope.commissionId !== row.commission_id ||
    envelope.workspaceId !== row.workspace_id
  ) {
    throw new ContractValidationError(
      `${row.command_type}.schema.json`,
      'Command payload does not match queue row metadata',
    )
  }
  return envelope
}

function readBriefVersionHint(payload: ClaimedCommandRow['payload']): number {
  const value = payload?.briefVersion
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : 1
}

function readReplyHint(
  payload: ClaimedCommandRow['payload'],
): { clarificationId: string; replyRevision: number } | undefined {
  const clarificationId = payload?.clarificationId
  const replyRevision = payload?.replyRevision
  if (
    typeof clarificationId === 'string' &&
    UUID_PATTERN.test(clarificationId) &&
    typeof replyRevision === 'number' &&
    Number.isSafeInteger(replyRevision) &&
    replyRevision >= 1
  ) {
    return { clarificationId, replyRevision }
  }
  return undefined
}

function commandEventFields(row: ClaimedCommandRow): EventFields {
  const replyHint = readReplyHint(row.payload)
  return {
    briefVersion: readBriefVersionHint(row.payload),
    commandId: row.id,
    commandType: row.command_type,
    commissionId: row.commission_id,
    runId: row.run_id,
    workspaceId: row.workspace_id,
    ...(replyHint ?? {}),
  }
}

export class CommissionWorker {
  readonly #db: ReturnType<typeof createAgentDb>
  readonly #queue: Queue
  readonly #modelAdapter: CommissionModelAdapter
  readonly #tools: CommissionTools
  readonly #createRepository: (scope: CommissionScope) => ScopedCommissionRepository
  readonly #workerId: string
  readonly #pollIntervalMs: number
  readonly #leaseDurationMs: number
  readonly #retryBaseDelayMs: number | undefined
  readonly #now: () => Date
  readonly #onError: (err: unknown) => void
  #running = false

  constructor(options: CommissionWorkerOptions) {
    const db = createAgentDb(options.pool)
    this.#db = db
    this.#createRepository = scope => new ScopedCommissionRepository(db, scope)
    this.#modelAdapter = options.modelAdapter
    this.#tools =
      options.tools ?? createCommissionTools({ createRepository: this.#createRepository })
    this.#queue = createPgCommandQueue(options.pool)
    this.#workerId = options.workerId
    this.#pollIntervalMs = options.pollIntervalMs ?? 1000
    this.#leaseDurationMs =
      Math.max(1, Math.ceil((options.leaseDurationMs ?? 60_000) / 1000)) * 1000
    this.#retryBaseDelayMs = options.retryBaseDelayMs
    this.#now = options.now ?? (() => new Date())
    this.#onError =
      options.onError ?? (err => console.error(`[commission-worker] ${sanitizeErrorSummary(err)}`))
  }

  #eventMetadata(fields: EventFields) {
    return {
      ...fields,
      eventId: randomUUID(),
      occurredAt: this.#now().toISOString(),
      schemaVersion: 1 as const,
    }
  }

  #toolEvents(collector: ToolCallCollector | undefined, fields: EventFields): AgentEvent[] {
    return (
      collector
        ?.getRecords()
        .map(record => toToolCallRecordedEvent(record, { ...fields, eventId: randomUUID() })) ?? []
    )
  }

  #failureOutcome(
    fields: EventFields,
    attempts: number,
    { code, stage }: Pick<WorkerErrorClassification, 'code' | 'stage'>,
    collector?: ToolCallCollector,
    preserveCheckpoint = false,
    skipEvents = false,
  ): TerminalOutcome {
    const errorSummary = `${stage}: ${code}`
    const events = skipEvents ? [] : this.#toolEvents(collector, fields)
    if (!skipEvents) {
      events.push({
        ...this.#eventMetadata(fields),
        type: 'CommissionAnalysisFailed',
        failure: { attempts, code, stage },
      })
    }
    return {
      errorSummary,
      events,
      ...(preserveCheckpoint ? { preserveCheckpoint: true } : {}),
      checkpointState: {
        attempts,
        error: errorSummary,
        failureCode: code,
        failureStage: stage,
      },
    }
  }

  async #buildRecoveryOutcome(
    client: pg.PoolClient,
    row: ClaimedCommandRow,
  ): Promise<TerminalOutcome> {
    const run = await client.query<{ brief_version: number }>(
      `
      SELECT brief_version
      FROM public.agent_runs
      WHERE id = $1 AND commission_id = $2 AND workspace_id = $3
      LIMIT 1
      `,
      [row.run_id, row.commission_id, row.workspace_id],
    )
    const baseFields = commandEventFields(row)
    const fields =
      run.rows[0]?.brief_version !== undefined
        ? { ...baseFields, briefVersion: run.rows[0].brief_version }
        : baseFields

    if (row.command_type !== 'ResumeCommissionAnalysis') {
      return this.#failureOutcome(fields, row.attempts, {
        code: 'WorkflowFailed',
        stage: 'Workflow',
      })
    }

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
      [row.run_id],
    )
    const cpRow = checkpoint.rows[0]
    const ownsCheckpoint = cpRow?.status === 'Running' && cpRow.state?.startedCommandId === row.id
    const replyHint = readReplyHint(row.payload)
    if (!replyHint) {
      return this.#failureOutcome(
        fields,
        row.attempts,
        { code: 'InputUnavailable', stage: 'Input' },
        undefined,
        !ownsCheckpoint,
        true,
      )
    }

    const sameClarification = cpRow?.state?.clarificationId === replyHint.clarificationId
    const duplicateOwner =
      sameClarification &&
      ((cpRow.status === 'Running' && cpRow.state?.startedCommandId !== row.id) ||
        cpRow.status === 'Completed' ||
        cpRow.status === 'Failed')
    if (duplicateOwner) {
      return {
        checkpointState: {},
        errorSummary: 'Workflow: WorkflowFailed',
        events: [],
        preserveCheckpoint: true,
      }
    }

    return this.#failureOutcome(
      fields,
      row.attempts,
      { code: 'WorkflowFailed', stage: 'Workflow' },
      undefined,
      !ownsCheckpoint,
    )
  }

  async #replay(command: QueueCommand, status: CommandDisposition): Promise<ProcessResult> {
    await this.#queue.finishCommand(command, status)
    return { alreadyProcessed: true, claimed: true, commandId: command.commandId, status }
  }

  async #resolveCommandScope(
    payload: ReturnType<typeof validateClaimedCommand>,
    command: QueueCommand,
    fields: EventFields,
  ): Promise<
    | { allowClarification: boolean; fields: EventFields; ok: true; scope: CommissionScope }
    | { fields: EventFields; inactiveRun?: true; message: string; ok: false }
  > {
    const { commissionId, runId, workspaceId } = command
    if (payload.type === 'ResumeCommissionAnalysis') {
      const resolution = await resolveResumeRunInput(this.#db, {
        clarificationId: payload.clarificationId,
        commissionId,
        replyRevision: payload.replyRevision,
        runId,
        workspaceId,
      })
      if (!resolution.ok) {
        return {
          message: resolution.message,
          ok: false,
          ...(resolution.inactiveRun ? { inactiveRun: true } : {}),
          fields:
            resolution.briefVersion !== undefined
              ? { ...fields, briefVersion: resolution.briefVersion }
              : fields,
        }
      }
      return {
        allowClarification: false,
        fields: { ...fields, ...resolution.scope },
        ok: true,
        scope: resolution.scope,
      }
    }

    const scope: CommissionScope = {
      briefVersion: payload.briefVersion,
      commissionId,
      runId,
      workspaceId,
      ...(payload.clarificationId !== undefined && payload.replyRevision !== undefined
        ? { clarificationId: payload.clarificationId, replyRevision: payload.replyRevision }
        : {}),
    }
    const repo = this.#createRepository(scope)
    await repo.verifyRunInput()
    const allowClarification =
      scope.clarificationId === undefined && !(await repo.hasClarification())
    return { allowClarification, fields: { ...fields, ...scope }, ok: true, scope }
  }

  async #finishAnalysisOutcome(params: {
    allowClarification: boolean
    command: QueueCommand
    events: AgentEvent[]
    fields: EventFields
    isResume: boolean
    outcome: CommissionAnalysisOutcome
  }): Promise<ProcessResult> {
    const { allowClarification, command, events, fields, isResume, outcome } = params
    const claimed = { claimed: true, commandId: command.commandId }
    const toolCallCount = events.length

    if (outcome.kind === 'ClarificationNeeded') {
      if (!allowClarification || isResume) {
        throw new InvalidRecommendationError('Clarification is not allowed for this command')
      }
      const questions = validateClarificationQuestions(outcome.questions)
      events.push({
        ...this.#eventMetadata(fields),
        type: 'CommissionClarificationNeeded',
        clarificationId: outcome.clarificationId,
        commandType: 'AnalyzeCommission',
        questions,
      })
      const alreadyProcessed = await this.#queue.finishCommand(command, 'ClarificationNeeded', {
        events,
        checkpointState: {
          attempt: command.attempt,
          briefVersion: fields.briefVersion,
          clarificationId: outcome.clarificationId,
          language: outcome.language,
          questions,
          startedCommandId: command.commandId,
        },
      })
      return { ...claimed, alreadyProcessed, status: 'ClarificationNeeded' }
    }

    const result = validateAnalysisResult(outcome.result)
    events.push({
      ...this.#eventMetadata(fields),
      type: 'CommissionAnalysisCompleted',
      ...result,
    })
    const alreadyProcessed = await this.#queue.finishCommand(command, 'Completed', {
      events,
      checkpointState: {
        attempt: command.attempt,
        briefVersion: fields.briefVersion,
        exceedsSoftLimit: result.schedule.capacity.exceedsSoftLimit,
        toolCallCount,
        usageRights: result.recommendation.usageRights.kind,
        ...(fields.clarificationId !== undefined
          ? { clarificationId: fields.clarificationId }
          : {}),
        ...(fields.replyRevision !== undefined ? { replyRevision: fields.replyRevision } : {}),
      },
    })
    return { ...claimed, alreadyProcessed, status: 'Completed' }
  }

  async #finishDuplicateResume(
    command: QueueCommand,
    status: CommandDisposition,
    finishWork: () => Promise<void>,
  ): Promise<ProcessResult> {
    await finishWork()
    await this.#queue.finishCommand(command, status, {
      checkpointState: {},
      events: [],
      preserveCheckpoint: true,
    })
    return {
      alreadyProcessed: true,
      claimed: true,
      commandId: command.commandId,
      status,
    }
  }

  async #tryFinishInactiveDuplicateResume(
    payload: ReturnType<typeof validateClaimedCommand>,
    resolved: { inactiveRun?: true },
    command: QueueCommand,
    finishWork: () => Promise<void>,
  ): Promise<ProcessResult | null> {
    if (!resolved.inactiveRun || payload.type !== 'ResumeCommissionAnalysis') return null
    const duplicateStatus = await this.#queue.findDuplicateResumeStatus(
      command.runId,
      payload.clarificationId,
    )
    if (!duplicateStatus) return null
    return this.#finishDuplicateResume(command, duplicateStatus, finishWork)
  }

  async #handleAttemptError(params: {
    collector: ToolCallCollector | undefined
    command: QueueCommand
    didStart: boolean
    err: unknown
    fields: EventFields
    inputValidated: boolean
    isResume: boolean
    row: ClaimedCommandRow
    finishWork: () => Promise<void>
  }): Promise<ProcessResult> {
    const { collector, command, didStart, err, fields, finishWork, inputValidated, isResume, row } =
      params
    if (err instanceof LeaseLostError) throw err
    await finishWork()

    const claimed = { claimed: true, commandId: command.commandId }
    const { code, retryable, stage } = classifyWorkerError(err)
    if (retryable && command.attempt < row.max_attempts) {
      const retryDelayMs = computeRetryDelayMs(command.attempt, {
        baseDelayMs: this.#retryBaseDelayMs,
      })
      await this.#queue.retryCommand(command, retryDelayMs, `${stage}: ${code}`)
      return { ...claimed, retryDelayMs, status: 'Retried' }
    }

    const skipMalformedResumeEvents =
      isResume &&
      !inputValidated &&
      (err instanceof ContractValidationError || readReplyHint(row.payload) === undefined)
    await this.#queue.finishCommand(
      command,
      'Failed',
      this.#failureOutcome(
        fields,
        command.attempt,
        { code, stage },
        collector,
        isResume && !didStart,
        skipMalformedResumeEvents,
      ),
    )
    return { ...claimed, status: 'Failed' }
  }

  async #attempt(
    row: ClaimedCommandRow,
    command: QueueCommand,
    lease: ReturnType<typeof maintainLease>,
  ): Promise<ProcessResult> {
    const { commandId } = command
    const finishWork = async () => {
      await lease.stop()
      lease.signal.throwIfAborted()
    }

    // Replayed rows need not have a valid payload or a still-current Brief revision.
    const processedStatus = await this.#queue.getProcessedCommandStatus(commandId)
    if (processedStatus) {
      await finishWork()
      return this.#replay(command, processedStatus)
    }

    let fields = commandEventFields(row)
    let collector: ToolCallCollector | undefined
    let didStart = false
    let inputValidated = false
    const isResume = row.command_type === 'ResumeCommissionAnalysis'
    try {
      const payload = validateClaimedCommand(row)
      inputValidated = true
      const resolved = await this.#resolveCommandScope(payload, command, fields)
      fields = resolved.fields
      if (!resolved.ok) {
        const duplicate = await this.#tryFinishInactiveDuplicateResume(
          payload,
          resolved,
          command,
          finishWork,
        )
        if (duplicate) return duplicate
        throw new InputUnavailableError(resolved.message)
      }
      const { allowClarification, scope } = resolved
      lease.signal.throwIfAborted()

      const startResult = await this.#queue.startCommand(
        command,
        {
          ...this.#eventMetadata(fields),
          type: 'CommissionAnalysisStarted',
        },
        isResume && scope.clarificationId !== undefined
          ? { briefVersion: scope.briefVersion, clarificationId: scope.clarificationId }
          : undefined,
      )
      if (startResult.kind === 'AlreadyProcessed') {
        await finishWork()
        return this.#replay(command, startResult.status)
      }
      if (startResult.kind === 'Duplicate') {
        return this.#finishDuplicateResume(command, startResult.status, finishWork)
      }
      didStart = true
      lease.signal.throwIfAborted()

      collector = createToolCallCollector()
      const referenceTime = this.#now()
      const requestContext = createCommissionRequestContext(scope, referenceTime)
      const outcome = await runWithToolCallObserver(collector, () =>
        this.#modelAdapter.analyze({
          abortSignal: lease.signal,
          allowClarification,
          ...(startResult.resumable ? { priorClarification: startResult.resumable } : {}),
          referenceTime,
          requestContext,
          scope,
          tools: this.#tools,
        }),
      )
      await finishWork()
      const events = this.#toolEvents(collector, fields)
      return await this.#finishAnalysisOutcome({
        allowClarification,
        command,
        events,
        fields,
        isResume,
        outcome,
      })
    } catch (err) {
      return await this.#handleAttemptError({
        collector,
        command,
        didStart,
        err,
        fields,
        finishWork,
        inputValidated,
        isResume,
        row,
      })
    }
  }

  async processNextCommand(): Promise<ProcessResult> {
    const recovered = await this.#queue.recoverExpiredCommand((client, row) =>
      this.#buildRecoveryOutcome(client, row),
    )
    if (recovered) return { claimed: true, ...recovered }

    const row = await this.#queue.claimNextCommand({
      leaseDurationMs: this.#leaseDurationMs,
      workerId: this.#workerId,
    })

    if (!row) return { claimed: false }

    const command = {
      attempt: row.attempts,
      claimedBy: this.#workerId,
      commandId: row.id,
      commandType: row.command_type,
      commissionId: row.commission_id,
      runId: row.run_id,
      workspaceId: row.workspace_id,
    }
    const lease = maintainLease(
      () => this.#queue.renewLease(command, this.#leaseDurationMs),
      Math.floor(this.#leaseDurationMs / 3),
      command,
    )

    try {
      try {
        return await this.#attempt(row, command, lease)
      } finally {
        await lease.stop()
      }
    } catch (err) {
      const failure: unknown = lease.signal.aborted ? lease.signal.reason : err
      if (!(failure instanceof LeaseLostError)) throw failure
      this.#onError(failure)
      return { claimed: true, commandId: row.id, status: 'LeaseLost' }
    }
  }

  async start(signal?: AbortSignal): Promise<void> {
    this.#running = true
    const shouldContinue = () => this.#running && !signal?.aborted
    const waitPollInterval = () =>
      sleep(this.#pollIntervalMs, undefined, { signal }).catch((error: unknown) => {
        if (!signal?.aborted) throw error
      })

    while (shouldContinue()) {
      try {
        const result = await this.processNextCommand()
        if (!result.claimed && shouldContinue()) {
          await waitPollInterval()
        }
      } catch (err) {
        this.#onError(err)
        if (shouldContinue()) {
          await waitPollInterval()
        }
      }
    }
  }

  stop(): void {
    this.#running = false
  }
}
