import type pg from 'pg'

import type { AgentEvent } from '../contracts/messages.ts'
import type { CommissionScope } from '../db/scoped-repository.ts'
import type {
  CommissionAnalysisOutcome,
  CommissionModelAdapter,
} from '../mastra/agents/model-adapter/types.ts'
import type { CommissionTools } from '../mastra/tools/commission-tools.ts'
import type { ToolCallCollector } from '../mastra/tools/tool-call-recorder.ts'
import type {
  ClaimedCommandRow,
  CommandDisposition,
  TerminalOutcome,
} from '../queue/command-queue.ts'
import type {
  CommissionWorkerOptions,
  EventFields,
  ProcessResult,
  Queue,
  QueueCommand,
  RetryBudgetStore,
} from './types.ts'

import { setTimeout as sleep } from 'node:timers/promises'

import { ContractValidationError } from '../contracts/messages.ts'
import { createAgentDb } from '../db/client.ts'
import { resolveResumeRunInput, ScopedCommissionRepository } from '../db/scoped-repository.ts'
import { classifyInferenceFailure, classifyWorkerError } from '../errors/classification.ts'
import { computeRetryDelayMs, sanitizeErrorSummary } from '../errors/retry.ts'
import { InputUnavailableError, StaleInputError } from '../errors/stage-errors.ts'
import { createCommissionRequestContext } from '../mastra/request-context.ts'
import { createCommissionTools } from '../mastra/tools/commission-tools.ts'
import {
  createToolCallCollector,
  runWithToolCallObserver,
} from '../mastra/tools/tool-call-recorder.ts'
import { createPgCommandQueue, LeaseLostError } from '../queue/command-queue.ts'
import { createPgRetryBudgetStore } from '../queue/retry-budget/store.ts'
import {
  assertRetryBudgetCanDispatch,
  recordInferenceFailureOutcome,
  toAuthorizationError,
} from '../queue/retry-budget/transitions.ts'
import {
  commandEventFields,
  parseStoredAnalysisOutcome,
  readReplyHint,
  validateClaimedCommand,
} from './command-input.ts'
import { maintainLease } from './lease.ts'
import {
  buildAnalysisOutcomeResult,
  buildEventMetadata,
  buildFailureBudgetMeta,
  buildFailureOutcome,
  buildRecoveredFailureOutcome,
  buildToolEvents,
  toFailureBudgetMeta,
} from './outcomes.ts'

type RunRetryBudget = ReturnType<RetryBudgetStore['createRunBudget']>
type BudgetSnapshot = Awaited<ReturnType<RetryBudgetStore['getSnapshot']>>
type CheckpointRow = { state: Record<string, unknown> | null; status: string } | undefined

function isDuplicateResumeOwner(
  cpRow: CheckpointRow,
  clarificationId: string,
  commandId: string,
): boolean {
  if (cpRow?.state?.clarificationId !== clarificationId) return false
  return (
    (cpRow.status === 'Running' && cpRow.state?.startedCommandId !== commandId) ||
    cpRow.status === 'Completed' ||
    cpRow.status === 'Failed'
  )
}

export class CommissionWorker {
  readonly #createRepository: (scope: CommissionScope) => ScopedCommissionRepository
  readonly #db: ReturnType<typeof createAgentDb>
  readonly #leaseDurationMs: number
  readonly #modelAdapter: CommissionModelAdapter
  readonly #now: () => Date
  readonly #onError: (err: unknown) => void
  readonly #pollIntervalMs: number
  readonly #queue: Queue
  readonly #retryBaseDelayMs: number | undefined
  readonly #retryBudgets: RetryBudgetStore
  #running = false
  readonly #tools: CommissionTools
  readonly #workerId: string

  constructor(options: CommissionWorkerOptions) {
    const db = createAgentDb(options.pool)
    this.#db = db
    this.#createRepository = scope => new ScopedCommissionRepository(db, scope)
    this.#modelAdapter = options.modelAdapter
    this.#tools =
      options.tools ?? createCommissionTools({ createRepository: this.#createRepository })
    this.#queue = createPgCommandQueue(options.pool)
    this.#retryBudgets = createPgRetryBudgetStore(options.pool)
    this.#workerId = options.workerId
    this.#pollIntervalMs = options.pollIntervalMs ?? 1000
    this.#leaseDurationMs =
      Math.max(1, Math.ceil((options.leaseDurationMs ?? 60_000) / 1000)) * 1000
    this.#retryBaseDelayMs = options.retryBaseDelayMs
    this.#now = options.now ?? (() => new Date())
    this.#onError =
      options.onError ?? (err => console.error(`[commission-worker] ${sanitizeErrorSummary(err)}`))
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
      const recovered = await this.#retryBudgets.recoverAndMarkTerminalIfExists(
        client,
        row.run_id,
        'WorkflowFailed',
      )
      return buildRecoveredFailureOutcome({
        attempts: row.attempts,
        budget: recovered,
        fields,
        now: this.#now,
        preserveCheckpoint: false,
      })
    }

    // Lock workflow_checkpoints before inference_retry_budgets to preserve global lock ordering.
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
      const recovered = ownsCheckpoint
        ? await this.#retryBudgets.recoverAndMarkTerminalIfExists(
            client,
            row.run_id,
            'InputUnavailable',
          )
        : null
      return buildFailureOutcome({
        attempts: row.attempts,
        budgetMeta: toFailureBudgetMeta(recovered),
        failure: { code: 'InputUnavailable', stage: 'Input' },
        fields,
        now: this.#now,
        preserveCheckpoint: !ownsCheckpoint,
        skipEvents: true,
      })
    }

    if (isDuplicateResumeOwner(cpRow, replyHint.clarificationId, row.id)) {
      return {
        checkpointState: {},
        errorSummary: 'Workflow: WorkflowFailed',
        events: [],
        preserveCheckpoint: true,
      }
    }

    const recovered = ownsCheckpoint
      ? await this.#retryBudgets.recoverAndMarkTerminalIfExists(
          client,
          row.run_id,
          'WorkflowFailed',
        )
      : null
    return buildRecoveredFailureOutcome({
      attempts: row.attempts,
      budget: recovered,
      fields,
      now: this.#now,
      preserveCheckpoint: !ownsCheckpoint,
    })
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
    const { status, terminalOutcome } = buildAnalysisOutcomeResult({
      allowClarification,
      command,
      events,
      fields,
      isResume,
      now: this.#now,
      outcome,
    })
    const alreadyProcessed = await this.#queue.finishCommand(
      command,
      status,
      terminalOutcome,
      status === 'Completed'
        ? client => this.#retryBudgets.markTerminalIfExists(client, command.runId, 'Completed')
        : undefined,
    )
    return { alreadyProcessed, claimed: true, commandId: command.commandId, status }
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

  #canRetryAttempt(
    command: QueueCommand,
    row: ClaimedCommandRow,
    classification: ReturnType<typeof classifyWorkerError>,
    inferenceFailure: ReturnType<typeof classifyInferenceFailure>,
    budgetSnapshot: BudgetSnapshot,
  ): boolean {
    if (!classification.retryable || command.attempt >= row.max_attempts) return false
    const isInferenceRetry =
      inferenceFailure.kind === 'Retryable' &&
      (classification.stage === 'Model' || classification.stage === 'Recommendation')
    if (!isInferenceRetry || budgetSnapshot === null) return true
    return (
      budgetSnapshot.status !== 'Exhausted' &&
      budgetSnapshot.status !== 'Blocked' &&
      budgetSnapshot.remainingExtraAttempts > 0
    )
  }

  async #recordCoarseAnalyzeFailure(
    retryBudget: RunRetryBudget,
    dispatch: { attemptId?: string; operationId: string },
    analyzeErr: unknown,
  ): Promise<void> {
    const classified = classifyInferenceFailure(analyzeErr)
    const workerClass = classifyWorkerError(analyzeErr)
    if (
      classified.kind === 'NonRetryable' &&
      (workerClass.retryable ||
        (workerClass.stage !== 'Model' && workerClass.stage !== 'Recommendation'))
    ) {
      await retryBudget.recordOutcome(dispatch, { kind: 'NonInferenceFailure' })
      return
    }
    await recordInferenceFailureOutcome(
      outcome => retryBudget.recordOutcome(dispatch, outcome),
      classified,
    )
  }

  async #analyzeWithCoarseBudget(
    command: QueueCommand,
    retryBudget: RunRetryBudget,
    collector: ToolCallCollector,
    analyzeInput: Parameters<CommissionModelAdapter['analyze']>[0],
    signal: AbortSignal,
  ): Promise<CommissionAnalysisOutcome> {
    const auth = await retryBudget.authorizeDispatch({ kind: 'Step', stepKey: 'analyze' })
    if (auth.kind !== 'Authorized') throw toAuthorizationError(auth)
    let outcome: CommissionAnalysisOutcome
    try {
      outcome = await runWithToolCallObserver(collector, () =>
        this.#modelAdapter.analyze(analyzeInput),
      )
    } catch (analyzeErr) {
      if (analyzeErr instanceof LeaseLostError || signal.aborted) throw analyzeErr
      await this.#recordCoarseAnalyzeFailure(retryBudget, auth, analyzeErr)
      throw analyzeErr
    }
    signal.throwIfAborted()
    const recorded = await retryBudget.recordOutcome(auth, {
      kind: 'Succeeded',
      recordedOutcome: { kind: 'AnalysisOutcome', value: outcome },
    })
    if (!recorded.recorded) {
      if (recorded.status === 'Blocked') throw new StaleInputError('Analysis Run was superseded')
      throw new LeaseLostError(command.commandId, this.#workerId)
    }
    return outcome
  }

  async #resolveAnalysisOutcome(params: {
    analyzeInput: Parameters<CommissionModelAdapter['analyze']>[0]
    budgetSnapshot: Awaited<ReturnType<RunRetryBudget['inspect']>>
    collector: ToolCallCollector
    command: QueueCommand
    retryBudget: RunRetryBudget
    signal: AbortSignal
  }): Promise<CommissionAnalysisOutcome> {
    const { analyzeInput, budgetSnapshot, collector, command, retryBudget, signal } = params
    if (budgetSnapshot.recordedOutcome?.kind === 'AnalysisOutcome') {
      const parsed = parseStoredAnalysisOutcome(budgetSnapshot.recordedOutcome.value)
      if (parsed === null) {
        throw new ContractValidationError(
          'AnalysisResult.schema.json',
          'Persisted analysis outcome failed validation',
        )
      }
      return parsed
    }
    if (this.#modelAdapter.managesRetryBudget) {
      return runWithToolCallObserver(collector, () => this.#modelAdapter.analyze(analyzeInput))
    }
    return this.#analyzeWithCoarseBudget(command, retryBudget, collector, analyzeInput, signal)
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
    const classification = classifyWorkerError(err)
    const { code, stage } = classification
    const inferenceFailure = classifyInferenceFailure(err)
    const budgetSnapshot = didStart ? await this.#retryBudgets.getSnapshot(command.runId) : null

    if (this.#canRetryAttempt(command, row, classification, inferenceFailure, budgetSnapshot)) {
      const retryDelayMs = computeRetryDelayMs(command.attempt, {
        baseDelayMs: this.#retryBaseDelayMs,
      })
      await this.#queue.retryCommand(command, retryDelayMs, `${stage}: ${code}`)
      return { ...claimed, retryDelayMs, status: 'Retried' }
    }

    const budgetMeta = buildFailureBudgetMeta(budgetSnapshot, inferenceFailure)
    const skipMalformedResumeEvents =
      isResume &&
      !inputValidated &&
      (err instanceof ContractValidationError || readReplyHint(row.payload) === undefined)
    await this.#queue.finishCommand(
      command,
      'Failed',
      buildFailureOutcome({
        attempts: command.attempt,
        budgetMeta,
        collector,
        failure: { code, stage },
        fields,
        now: this.#now,
        preserveCheckpoint: isResume && !didStart,
        skipEvents: skipMalformedResumeEvents,
      }),
      isResume && !didStart
        ? undefined
        : client =>
            this.#retryBudgets.markTerminalIfExists(
              client,
              command.runId,
              budgetMeta?.terminalFailureCode ?? code,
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
          ...buildEventMetadata(fields, this.#now),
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
      const retryBudget = this.#retryBudgets.createRunBudget(command, scope)
      const budgetSnapshot = await retryBudget.inspect()
      assertRetryBudgetCanDispatch(budgetSnapshot)
      const requestContext = createCommissionRequestContext(scope, referenceTime)
      const analyzeInput = {
        abortSignal: lease.signal,
        allowClarification,
        ...(startResult.resumable ? { priorClarification: startResult.resumable } : {}),
        referenceTime,
        requestContext,
        retryBaseDelayMs: this.#retryBaseDelayMs,
        retryBudget,
        scope,
        tools: this.#tools,
      }
      const outcome = await this.#resolveAnalysisOutcome({
        analyzeInput,
        budgetSnapshot,
        collector,
        command,
        retryBudget,
        signal: lease.signal,
      })
      await finishWork()
      const events = buildToolEvents(collector, fields)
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
