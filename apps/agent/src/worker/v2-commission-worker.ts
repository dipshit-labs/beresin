import type pg from 'pg'

import type {
  InferenceFailureClassification,
  WorkerErrorClassification,
} from '../errors/classification.ts'
import type { CommandDisposition } from '../queue/command-queue.ts'
import type { RetryBudgetSnapshot, RunRetryBudget } from '../queue/retry-budget/types.ts'
import type { ClaimedV2CommandRow, V2QueueCommand } from '../queue/v2-command-queue.ts'
import type { V2ToolCallCollector } from '../v2/brief-evidence-tool.ts'
import type {
  AnalyzeV2CommissionContext,
  V2BriefEvidenceTool,
  V2CommissionAnalysisOutcome,
  V2CommissionModelAdapter,
} from '../v2/model-adapter.ts'
import type {
  TrustedV2Invocation,
  V2InvocationRejectionReason,
  V2InvocationValidationResult,
} from '../v2/types.ts'

import { setTimeout as sleep } from 'node:timers/promises'

import { ContractValidationError } from '../contracts/messages.ts'
import { classifyInferenceFailure, classifyWorkerError } from '../errors/classification.ts'
import { computeRetryDelayMs, sanitizeErrorSummary } from '../errors/retry.ts'
import { RetryExhaustedError } from '../errors/stage-errors.ts'
import { LeaseLostError } from '../queue/command-queue.ts'
import { createPgRetryBudgetStore } from '../queue/retry-budget/store.ts'
import {
  assertRetryBudgetCanDispatch,
  recordInferenceFailureOutcome,
  toAuthorizationError,
} from '../queue/retry-budget/transitions.ts'
import {
  createPgV2CommandQueue,
  parseV2ClaimedCommandRow,
  StaleGenerationError,
} from '../queue/v2-command-queue.ts'
import { createV2ToolCallCollector, runWithV2ToolCallObserver } from '../v2/brief-evidence-tool.ts'
import { validateV2Invocation } from '../v2/invocation.ts'
import { createV2CommissionRequestContext } from '../v2/request-context.ts'
import { isV2NonRetryableError, V2StaleInputError } from '../v2/types.ts'
import { maintainLease } from './lease.ts'
import {
  buildV2AnalysisOutcomeResult,
  buildV2FailureOutcome,
  buildV2RecoveredFailureOutcome,
  buildV2RetryCheckpointState,
  buildV2StartedEvent,
  buildV2ToolEvents,
  classifyV2Failure,
  parseStoredV2AnalysisOutcome,
} from './v2-outcomes.ts'

type V2Queue = ReturnType<typeof createPgV2CommandQueue>
type RetryBudgetStore = ReturnType<typeof createPgRetryBudgetStore>

export interface V2CommissionWorkerOptions {
  briefEvidenceTool?: V2BriefEvidenceTool
  deployment: string
  expectedFixtureGeneration?: number
  leaseDurationMs?: number
  modelAdapter: V2CommissionModelAdapter
  now?: () => Date
  onError?: (err: unknown) => void
  pollIntervalMs?: number
  pool: pg.Pool
  retryBaseDelayMs?: number
  workerId: string
}

export interface V2ProcessResult {
  alreadyProcessed?: boolean
  claimed: boolean
  commandId?: string
  rejectionReason?: V2InvocationRejectionReason
  retryDelayMs?: number
  status?: CommandDisposition | 'Retried' | 'LeaseLost' | 'DeadLettered' | 'StaleGeneration'
}

export function admitV2Command(
  row: ClaimedV2CommandRow,
  activeEnvironment: { deployment: string; fixtureGeneration?: number },
  claimedBy?: string,
): V2InvocationValidationResult {
  const leasedRow = parseV2ClaimedCommandRow(row, claimedBy)
  return validateV2Invocation(leasedRow, row.payload, {
    deployment: activeEnvironment.deployment,
    fixtureGeneration: activeEnvironment.fixtureGeneration ?? leasedRow.fixtureGeneration ?? 0,
    now: row.db_now,
  })
}

function isStaleGenerationFailure(err: unknown): boolean {
  const seen = new Set<object>()
  let current: unknown = err
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    if (current instanceof StaleGenerationError) return true
    seen.add(current)
    current = 'cause' in current ? (current as { cause?: unknown }).cause : undefined
  }
  return false
}

function toV2QueueCommand(invocation: TrustedV2Invocation): V2QueueCommand {
  return {
    attempt: invocation.queueMetadata.lease.attempt,
    claimedBy: invocation.queueMetadata.lease.claimedBy,
    commandId: invocation.commandId,
    commandType: 'AnalyzeCommission',
    commissionId: invocation.input.commissionId,
    deployment: invocation.queueMetadata.deployment,
    fixtureGeneration: invocation.queueMetadata.fixtureGeneration,
    input: invocation.input,
    runId: invocation.input.runId,
    schemaVersion: 2,
    workspaceId: invocation.input.workspaceId,
  }
}

function validateWorkerConfig(options: V2CommissionWorkerOptions): void {
  if (
    typeof options.deployment !== 'string' ||
    options.deployment.trim().length === 0 ||
    options.deployment !== options.deployment.trim()
  ) {
    throw new Error('V2CommissionWorker requires a non-empty trimmed deployment name')
  }
  if (
    options.expectedFixtureGeneration !== undefined &&
    (!Number.isSafeInteger(options.expectedFixtureGeneration) ||
      options.expectedFixtureGeneration < 1)
  ) {
    throw new Error('V2CommissionWorker expectedFixtureGeneration must be a positive safe integer')
  }
}

export class V2CommissionWorker {
  readonly #briefEvidenceTool: V2BriefEvidenceTool | undefined
  readonly #deployment: string
  readonly #expectedFixtureGeneration: number | undefined
  readonly #leaseDurationMs: number
  readonly #modelAdapter: V2CommissionModelAdapter
  readonly #now: () => Date
  readonly #onError: (err: unknown) => void
  readonly #pollIntervalMs: number
  readonly #queue: V2Queue
  readonly #retryBaseDelayMs: number | undefined
  readonly #retryBudgets: RetryBudgetStore
  #running = false
  readonly #workerId: string

  constructor(options: V2CommissionWorkerOptions) {
    validateWorkerConfig(options)
    this.#briefEvidenceTool = options.briefEvidenceTool
    this.#deployment = options.deployment
    this.#expectedFixtureGeneration = options.expectedFixtureGeneration
    this.#modelAdapter = options.modelAdapter
    this.#queue = createPgV2CommandQueue(options.pool)
    this.#retryBudgets = createPgRetryBudgetStore(options.pool)
    this.#workerId = options.workerId
    this.#pollIntervalMs = options.pollIntervalMs ?? 1000
    this.#leaseDurationMs =
      Math.max(1, Math.ceil((options.leaseDurationMs ?? 60_000) / 1000)) * 1000
    this.#retryBaseDelayMs = options.retryBaseDelayMs
    this.#now = options.now ?? (() => new Date())
    this.#onError =
      options.onError ??
      (err => console.error(`[v2-commission-worker] ${sanitizeErrorSummary(err)}`))
  }

  async #rejectPreInference(
    row: ClaimedV2CommandRow,
    reason: V2InvocationRejectionReason,
  ): Promise<V2ProcessResult> {
    if (reason === 'BlockedExpiredLease') {
      return {
        claimed: true,
        commandId: row.id,
        rejectionReason: 'BlockedExpiredLease',
        status: 'LeaseLost',
      }
    }
    const rejected = await this.#queue.rejectClaimedCommand(
      {
        attempts: row.attempts,
        claimedBy: this.#workerId,
        commandId: row.id,
        deployment: row.deployment,
        fixtureGeneration: row.fixture_generation,
      },
      reason,
    )
    return {
      claimed: true,
      commandId: row.id,
      rejectionReason: reason,
      status: rejected ? 'DeadLettered' : 'StaleGeneration',
    }
  }

  async #replay(command: V2QueueCommand, status: CommandDisposition): Promise<V2ProcessResult> {
    try {
      await this.#queue.finishCommand(command, status)
      return {
        alreadyProcessed: true,
        claimed: true,
        commandId: command.commandId,
        status,
      }
    } catch (err) {
      if (isStaleGenerationFailure(err)) {
        this.#onError(err)
        return {
          claimed: true,
          commandId: command.commandId,
          rejectionReason: 'BlockedRetiredGeneration',
          status: 'StaleGeneration',
        }
      }
      if (err instanceof LeaseLostError) {
        this.#onError(err)
        return { claimed: true, commandId: command.commandId, status: 'LeaseLost' }
      }
      throw err
    }
  }

  #canRetryAttempt(
    command: V2QueueCommand,
    row: ClaimedV2CommandRow,
    err: unknown,
    workerClassification: WorkerErrorClassification,
    inferenceFailure: InferenceFailureClassification,
    budgetSnapshot: RetryBudgetSnapshot | null,
  ): boolean {
    if (!workerClassification.retryable || command.attempt >= row.max_attempts) return false
    if (isV2NonRetryableError(err)) return false
    if (
      budgetSnapshot?.status === 'Exhausted' ||
      budgetSnapshot?.status === 'Blocked' ||
      budgetSnapshot?.status === 'Terminal'
    ) {
      return false
    }
    const isInferenceRetry =
      inferenceFailure.kind === 'Retryable' &&
      (workerClassification.stage === 'Model' || workerClassification.stage === 'Recommendation')
    if (!isInferenceRetry || budgetSnapshot === null) return true
    return budgetSnapshot.remainingExtraAttempts > 0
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
    command: V2QueueCommand,
    retryBudget: RunRetryBudget,
    collector: V2ToolCallCollector,
    analyzeInput: AnalyzeV2CommissionContext,
    signal: AbortSignal,
  ): Promise<V2CommissionAnalysisOutcome> {
    const auth = await retryBudget.authorizeDispatch({ kind: 'Step', stepKey: 'analyze' })
    if (auth.kind !== 'Authorized') throw toAuthorizationError(auth)
    let outcome: V2CommissionAnalysisOutcome
    try {
      outcome = await runWithV2ToolCallObserver(collector, () =>
        this.#modelAdapter.analyze(analyzeInput),
      )
    } catch (analyzeErr) {
      if (
        isStaleGenerationFailure(analyzeErr) ||
        analyzeErr instanceof LeaseLostError ||
        signal.aborted
      ) {
        throw analyzeErr
      }
      await this.#recordCoarseAnalyzeFailure(retryBudget, auth, analyzeErr)
      throw analyzeErr
    }
    signal.throwIfAborted()
    const recorded = await retryBudget.recordOutcome(auth, {
      kind: 'Succeeded',
      recordedOutcome: { kind: 'AnalysisOutcome', value: outcome },
    })
    if (!recorded.recorded) {
      if (recorded.status === 'Blocked') throw new V2StaleInputError()
      if (recorded.status === 'Exhausted') throw new RetryExhaustedError()
      throw new LeaseLostError(command.commandId, this.#workerId)
    }
    return outcome
  }

  async #resolveAnalysisOutcome(params: {
    analyzeInput: AnalyzeV2CommissionContext
    budgetSnapshot: RetryBudgetSnapshot
    collector: V2ToolCallCollector
    command: V2QueueCommand
    retryBudget: RunRetryBudget
    signal: AbortSignal
  }): Promise<V2CommissionAnalysisOutcome> {
    const { analyzeInput, budgetSnapshot, collector, command, retryBudget, signal } = params
    if (budgetSnapshot.recordedOutcome?.kind === 'AnalysisOutcome') {
      const parsed = parseStoredV2AnalysisOutcome(budgetSnapshot.recordedOutcome.value)
      if (parsed === null) {
        throw new ContractValidationError(
          'v2/analysis-result.schema.json',
          'Persisted v2 analysis outcome failed validation',
        )
      }
      return parsed
    }
    if (this.#modelAdapter.managesRetryBudget) {
      return runWithV2ToolCallObserver(collector, () => this.#modelAdapter.analyze(analyzeInput))
    }
    return this.#analyzeWithCoarseBudget(command, retryBudget, collector, analyzeInput, signal)
  }

  async #handleAdmittedError(params: {
    collector: V2ToolCallCollector | undefined
    command: V2QueueCommand
    err: unknown
    row: ClaimedV2CommandRow
    finishWork: () => Promise<void>
  }): Promise<V2ProcessResult> {
    const { collector, command, err, finishWork, row } = params
    if (isStaleGenerationFailure(err) || err instanceof LeaseLostError) throw err
    await finishWork()

    const budgetSnapshot = await this.#retryBudgets.getSnapshot(command.runId, command.commandId)
    const { classified, inferenceFailure, workerClassification } = classifyV2Failure(
      err,
      budgetSnapshot,
    )

    if (
      this.#canRetryAttempt(
        command,
        row,
        err,
        workerClassification,
        inferenceFailure,
        budgetSnapshot,
      )
    ) {
      const retryDelayMs = computeRetryDelayMs(command.attempt, {
        baseDelayMs: this.#retryBaseDelayMs,
      })
      const { checkpointState, errorSummary } = buildV2RetryCheckpointState({
        budgetSnapshot,
        classified,
        command,
      })
      const toolEvents = buildV2ToolEvents(collector, command)
      await this.#queue.retryCommand(
        command,
        retryDelayMs,
        errorSummary,
        checkpointState,
        toolEvents.length > 0 ? toolEvents : undefined,
      )
      return {
        claimed: true,
        commandId: command.commandId,
        retryDelayMs,
        status: 'Retried',
      }
    }

    const terminalOutcome = buildV2FailureOutcome({
      budgetSnapshot,
      classified,
      collector,
      command,
      now: this.#now,
    })
    await this.#queue.finishCommand(command, 'Failed', terminalOutcome, classified.retryBudgetCode)
    return { claimed: true, commandId: command.commandId, status: 'Failed' }
  }

  async #executeAdmitted(
    row: ClaimedV2CommandRow,
    invocation: TrustedV2Invocation,
    command: V2QueueCommand,
    lease: ReturnType<typeof maintainLease>,
  ): Promise<V2ProcessResult> {
    const finishWork = async () => {
      await lease.stop()
      lease.signal.throwIfAborted()
    }

    let collector: V2ToolCallCollector | undefined
    try {
      lease.signal.throwIfAborted()
      collector = createV2ToolCallCollector()
      const referenceTime = this.#now()
      const requestContext = createV2CommissionRequestContext(invocation)
      const retryBudget = this.#retryBudgets.createV2RunBudget(command)
      const budgetSnapshot = await retryBudget.inspect()
      assertRetryBudgetCanDispatch(budgetSnapshot)

      const analyzeInput: AnalyzeV2CommissionContext = {
        abortSignal: lease.signal,
        invocation,
        referenceTime,
        requestContext,
        ...(this.#retryBaseDelayMs !== undefined
          ? { retryBaseDelayMs: this.#retryBaseDelayMs }
          : {}),
        retryBudget,
        ...(this.#briefEvidenceTool !== undefined
          ? { tools: { readBriefEvidence: this.#briefEvidenceTool } }
          : {}),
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
      const events = buildV2ToolEvents(collector, invocation)
      const { status, terminalOutcome } = buildV2AnalysisOutcomeResult({
        command,
        events,
        invocation,
        now: this.#now,
        outcome,
      })
      await this.#queue.finishCommand(command, status, terminalOutcome, status)
      return {
        alreadyProcessed: false,
        claimed: true,
        commandId: command.commandId,
        status,
      }
    } catch (err) {
      return this.#handleAdmittedError({
        collector,
        command,
        err,
        finishWork,
        row,
      })
    }
  }

  async #handlePreStartError(
    row: ClaimedV2CommandRow,
    command: V2QueueCommand,
    err: unknown,
  ): Promise<V2ProcessResult> {
    if (isStaleGenerationFailure(err)) {
      return this.#rejectPreInference(row, 'BlockedRetiredGeneration')
    }
    if (err instanceof LeaseLostError) {
      this.#onError(err)
      return { claimed: true, commandId: row.id, status: 'LeaseLost' }
    }
    const { classified } = classifyV2Failure(err, null)
    const terminalOutcome = buildV2FailureOutcome({
      budgetSnapshot: null,
      classified,
      command,
      now: this.#now,
      preserveCheckpoint: true,
    })
    try {
      await this.#queue.finishCommand(
        command,
        'Failed',
        terminalOutcome,
        classified.retryBudgetCode,
      )
      return { claimed: true, commandId: command.commandId, status: 'Failed' }
    } catch (finishErr) {
      if (isStaleGenerationFailure(finishErr)) {
        this.#onError(finishErr)
        return {
          claimed: true,
          commandId: command.commandId,
          rejectionReason: 'BlockedRetiredGeneration',
          status: 'StaleGeneration',
        }
      }
      if (finishErr instanceof LeaseLostError) {
        this.#onError(finishErr)
        return { claimed: true, commandId: command.commandId, status: 'LeaseLost' }
      }
      throw finishErr
    }
  }

  async #recoverExpired(): Promise<V2ProcessResult> {
    const recovered = await this.#queue.recoverExpiredCommand(
      this.#workerId,
      this.#deployment,
      (command: V2QueueCommand, budgetSnapshot: RetryBudgetSnapshot | null) =>
        buildV2RecoveredFailureOutcome({
          budget: budgetSnapshot,
          command,
          now: this.#now,
        }),
    )
    if (!recovered) return { claimed: false }
    return {
      claimed: true,
      commandId: recovered.commandId,
      ...(recovered.status === 'StaleGeneration'
        ? { rejectionReason: 'BlockedRetiredGeneration' as const }
        : {}),
      status: recovered.status,
    }
  }

  async #runAdmittedWithLease(
    row: ClaimedV2CommandRow,
    invocation: TrustedV2Invocation,
    command: V2QueueCommand,
  ): Promise<V2ProcessResult> {
    const lease = maintainLease(
      () => this.#queue.renewLease(command, this.#leaseDurationMs),
      Math.max(1, Math.floor(this.#leaseDurationMs / 3)),
      command,
    )

    try {
      try {
        return await this.#executeAdmitted(row, invocation, command, lease)
      } finally {
        await lease.stop()
      }
    } catch (err) {
      const failure: unknown = lease.signal.aborted ? lease.signal.reason : err
      if (isStaleGenerationFailure(failure)) {
        this.#onError(failure)
        return {
          claimed: true,
          commandId: row.id,
          rejectionReason: 'BlockedRetiredGeneration',
          status: 'StaleGeneration',
        }
      }
      if (failure instanceof LeaseLostError) {
        this.#onError(failure)
        return { claimed: true, commandId: row.id, status: 'LeaseLost' }
      }
      throw failure
    }
  }

  async processNextCommand(): Promise<V2ProcessResult> {
    const row = await this.#queue.claimNextCommand(this.#workerId, this.#leaseDurationMs)
    if (!row) {
      return this.#recoverExpired()
    }

    const admission = admitV2Command(
      row,
      {
        deployment: this.#deployment,
        ...(this.#expectedFixtureGeneration !== undefined
          ? { fixtureGeneration: this.#expectedFixtureGeneration }
          : {}),
      },
      this.#workerId,
    )
    if (!admission.ok) {
      return this.#rejectPreInference(row, admission.reason)
    }

    const { invocation } = admission
    const command = toV2QueueCommand(invocation)
    let startResult: Awaited<ReturnType<V2Queue['startCommand']>>
    try {
      startResult = await this.#queue.startCommand(
        command,
        buildV2StartedEvent(invocation, this.#now),
      )
    } catch (err) {
      return this.#handlePreStartError(row, command, err)
    }

    if (startResult.kind === 'AlreadyProcessed') {
      return this.#replay(command, startResult.status)
    }

    return this.#runAdmittedWithLease(row, invocation, command)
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
