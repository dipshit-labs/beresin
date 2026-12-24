import type pg from 'pg'

import type {
  AgentEvent,
  CommissionAnalysisCompletedEvent,
  CommissionAnalysisFailedEvent,
  CommissionAnalysisStartedEvent,
} from './contracts/messages.ts'
import type { CommissionScope } from './db/scoped-repository.ts'
import type { CommissionModelAdapter } from './mastra/agents/model-adapter.ts'
import type { CommissionTools } from './mastra/tools/commission-tools.ts'
import type { RecordedToolCall } from './mastra/tools/tool-call-recorder.ts'
import type { ClaimedCommandRow, CommandQueuePort } from './queue/command-queue.ts'

import { randomUUID } from 'node:crypto'

import {
  ContractValidationError,
  validateAnalysisResult,
  validateAnalyzeCommission,
} from './contracts/messages.ts'
import { createAgentDb } from './db/client.ts'
import { ScopedCommissionRepository } from './db/scoped-repository.ts'
import {
  classifyWorkerError,
  computeRetryDelayMs,
  DEFAULT_RETRY_BASE_DELAY_MS,
  DEFAULT_RETRY_MAX_DELAY_MS,
  sanitizeErrorSummary,
} from './errors.ts'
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
  queue?: CommandQueuePort
  verifyRunInput?: (scope: CommissionScope) => Promise<void>
  pollIntervalMs?: number
  leaseDurationMs?: number
  retryBaseDelayMs?: number
  retryMaxDelayMs?: number
  now?: () => Date
  eventIdGenerator?: () => string
  onError?: (err: unknown) => void
}

export interface ProcessResult {
  claimed: boolean
  commandId?: string
  status?: 'Completed' | 'Retried' | 'Failed' | 'LeaseLost'
  alreadyProcessed?: boolean
  retryDelayMs?: number
}

type ClarificationReplyFields =
  | { clarificationId: string; replyRevision: number }
  | Record<string, never>

function verifyCommandEnvelopeMatchesRow(
  row: ClaimedCommandRow,
  envelope: ReturnType<typeof validateAnalyzeCommission>,
): void {
  if (
    envelope.commandId !== row.id ||
    envelope.runId !== row.run_id ||
    envelope.commissionId !== row.commission_id ||
    envelope.workspaceId !== row.workspace_id
  ) {
    throw new ContractValidationError(
      'AnalyzeCommission.schema.json',
      'Command payload identifiers do not match queue row metadata',
    )
  }
}

function readBriefVersionHint(payload: unknown): number {
  if (typeof payload !== 'object' || payload === null || !('briefVersion' in payload)) {
    return 1
  }
  const value = (payload as { briefVersion?: unknown }).briefVersion
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1) {
    return value
  }
  return 1
}

function buildClarificationReplyFields(command: {
  clarificationId?: string
  replyRevision?: number
}): ClarificationReplyFields {
  if (command.clarificationId !== undefined && command.replyRevision !== undefined) {
    return {
      clarificationId: command.clarificationId,
      replyRevision: command.replyRevision,
    }
  }
  return {}
}

export class CommissionWorker {
  readonly #db: ReturnType<typeof createAgentDb>
  readonly #modelAdapter: CommissionModelAdapter
  readonly #tools: CommissionTools
  readonly #queue: CommandQueuePort
  readonly #verifyRunInput: (scope: CommissionScope) => Promise<void>
  readonly #workerId: string
  readonly #pollIntervalMs: number
  readonly #leaseDurationMs: number
  readonly #retryBaseDelayMs: number
  readonly #retryMaxDelayMs: number
  readonly #now: () => Date
  readonly #eventIdGenerator: () => string
  readonly #onError: (err: unknown) => void
  #running = false

  constructor(options: CommissionWorkerOptions) {
    this.#db = createAgentDb(options.pool)
    this.#modelAdapter = options.modelAdapter
    this.#tools =
      options.tools ??
      createCommissionTools({
        createRepository: scope => new ScopedCommissionRepository(this.#db, scope),
      })
    this.#queue = options.queue ?? createPgCommandQueue(options.pool)
    this.#verifyRunInput =
      options.verifyRunInput ??
      (scope => new ScopedCommissionRepository(this.#db, scope).verifyRunInput())
    this.#workerId = options.workerId
    this.#pollIntervalMs = options.pollIntervalMs ?? 1000
    this.#leaseDurationMs = options.leaseDurationMs ?? 60_000
    this.#retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS
    this.#retryMaxDelayMs = options.retryMaxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS
    this.#now = options.now ?? (() => new Date())
    this.#eventIdGenerator = options.eventIdGenerator ?? (() => randomUUID())
    this.#onError =
      options.onError ?? (err => console.error(`[commission-worker] ${sanitizeErrorSummary(err)}`))
  }

  #buildToolCallEvents(
    records: RecordedToolCall[],
    base: {
      briefVersion: number
      commandId: string
      commissionId: string
      runId: string
      workspaceId: string
    },
    replyFields: ClarificationReplyFields,
  ): AgentEvent[] {
    return records.map(record =>
      toToolCallRecordedEvent(record, {
        ...base,
        ...replyFields,
        commandType: 'AnalyzeCommission',
        eventId: this.#eventIdGenerator(),
      }),
    )
  }

  #handleLeaseLost(err: LeaseLostError, commandId: string): ProcessResult {
    this.#onError(err)
    return { claimed: true, commandId, status: 'LeaseLost' }
  }

  async #finalizeReplay(
    row: ClaimedCommandRow,
    processedStatus: 'Completed' | 'Failed',
  ): Promise<ProcessResult> {
    await this.#queue.completeCommandTransaction({
      checkpointState: {},
      checkpointStatus: processedStatus,
      claimedBy: this.#workerId,
      commandId: row.id,
      commandType: row.command_type,
      commissionId: row.commission_id,
      events: [],
      runId: row.run_id,
      workspaceId: row.workspace_id,
    })
    return {
      alreadyProcessed: true,
      claimed: true,
      commandId: row.id,
      status: processedStatus,
    }
  }

  async #handleFailure(
    err: unknown,
    context: {
      briefVersion: number
      replyFields: ClarificationReplyFields
      row: ClaimedCommandRow
      started: boolean
      toolRecords: RecordedToolCall[]
    },
  ): Promise<ProcessResult> {
    if (err instanceof LeaseLostError) {
      return this.#handleLeaseLost(err, context.row.id)
    }

    const { code, retryable, stage } = classifyWorkerError(err)
    const errorSummary = sanitizeErrorSummary(err)
    const shouldRetry = retryable && context.row.attempts < context.row.max_attempts

    try {
      if (shouldRetry) {
        const retryDelayMs = computeRetryDelayMs(context.row.attempts, {
          baseDelayMs: this.#retryBaseDelayMs,
          maxDelayMs: this.#retryMaxDelayMs,
        })
        await this.#queue.failCommandTransaction({
          claimedBy: this.#workerId,
          commandId: context.row.id,
          commandType: 'AnalyzeCommission',
          commissionId: context.row.commission_id,
          errorSummary,
          retryable: true,
          retryDelayMs,
          runId: context.row.run_id,
          workspaceId: context.row.workspace_id,
        })
        return {
          claimed: true,
          commandId: context.row.id,
          retryDelayMs,
          status: 'Retried',
        }
      }

      const toolEvents = context.started
        ? this.#buildToolCallEvents(
            context.toolRecords,
            {
              briefVersion: context.briefVersion,
              commandId: context.row.id,
              commissionId: context.row.commission_id,
              runId: context.row.run_id,
              workspaceId: context.row.workspace_id,
            },
            context.replyFields,
          )
        : []

      const failureEvent: CommissionAnalysisFailedEvent = {
        type: 'CommissionAnalysisFailed',
        briefVersion: context.briefVersion,
        commandId: context.row.id,
        commandType: 'AnalyzeCommission',
        commissionId: context.row.commission_id,
        eventId: this.#eventIdGenerator(),
        occurredAt: this.#now().toISOString(),
        runId: context.row.run_id,
        schemaVersion: 1,
        workspaceId: context.row.workspace_id,
        ...context.replyFields,
        failure: {
          attempts: context.row.attempts,
          code,
          stage,
        },
      }

      await this.#queue.failCommandTransaction({
        attempts: context.row.attempts,
        claimedBy: this.#workerId,
        commandId: context.row.id,
        commandType: 'AnalyzeCommission',
        commissionId: context.row.commission_id,
        errorSummary,
        events: [...toolEvents, failureEvent],
        failureCode: code,
        failureStage: stage,
        retryable: false,
        runId: context.row.run_id,
        workspaceId: context.row.workspace_id,
      })

      return {
        claimed: true,
        commandId: context.row.id,
        status: 'Failed',
      }
    } catch (queueErr) {
      if (queueErr instanceof LeaseLostError) {
        return this.#handleLeaseLost(queueErr, context.row.id)
      }
      throw queueErr
    }
  }

  async processNextCommand(): Promise<ProcessResult> {
    const row = await this.#queue.claimNextCommand({
      commandTypes: ['AnalyzeCommission'],
      leaseDurationMs: this.#leaseDurationMs,
      workerId: this.#workerId,
    })

    if (!row) {
      return { claimed: false }
    }

    const processedStatus = await this.#queue.getProcessedCommandStatus(row.id)
    if (processedStatus !== null) {
      try {
        return await this.#finalizeReplay(row, processedStatus)
      } catch (err) {
        if (err instanceof LeaseLostError) {
          return this.#handleLeaseLost(err, row.id)
        }
        throw err
      }
    }

    const collector = createToolCallCollector()
    let briefVersion = readBriefVersionHint(row.payload)
    let replyFields: ClarificationReplyFields = {}
    let started = false

    try {
      const command = validateAnalyzeCommission(row.payload)
      verifyCommandEnvelopeMatchesRow(row, command)
      briefVersion = command.briefVersion
      replyFields = buildClarificationReplyFields(command)

      const scope: CommissionScope = {
        briefVersion: command.briefVersion,
        commissionId: command.commissionId,
        runId: command.runId,
        workspaceId: command.workspaceId,
        ...replyFields,
      }

      await this.#verifyRunInput(scope)

      const startedEvent: CommissionAnalysisStartedEvent = {
        type: 'CommissionAnalysisStarted',
        briefVersion: command.briefVersion,
        commandId: command.commandId,
        commandType: 'AnalyzeCommission',
        commissionId: command.commissionId,
        eventId: this.#eventIdGenerator(),
        occurredAt: this.#now().toISOString(),
        runId: command.runId,
        schemaVersion: 1,
        workspaceId: command.workspaceId,
        ...replyFields,
      }

      const startResult = await this.#queue.startCommandTransaction({
        checkpointState: { attempt: row.attempts, briefVersion: command.briefVersion },
        claimedBy: this.#workerId,
        commandId: command.commandId,
        commissionId: command.commissionId,
        runId: command.runId,
        startedEvent,
        workspaceId: command.workspaceId,
      })

      if (startResult.alreadyProcessed) {
        return await this.#finalizeReplay(row, startResult.existingStatus ?? 'Completed')
      }
      started = true

      const referenceTime = this.#now()
      const requestContext = createCommissionRequestContext(scope, referenceTime)

      const rawResult = await runWithToolCallObserver(collector, () =>
        this.#modelAdapter.analyze({
          referenceTime,
          requestContext,
          scope,
          tools: this.#tools,
        }),
      )
      const result = validateAnalysisResult(rawResult)

      const toolEvents = this.#buildToolCallEvents(
        collector.getRecords(),
        {
          briefVersion: command.briefVersion,
          commandId: command.commandId,
          commissionId: command.commissionId,
          runId: command.runId,
          workspaceId: command.workspaceId,
        },
        replyFields,
      )

      const completedEvent: CommissionAnalysisCompletedEvent = {
        type: 'CommissionAnalysisCompleted',
        briefVersion: command.briefVersion,
        commandId: command.commandId,
        commandType: 'AnalyzeCommission',
        commissionId: command.commissionId,
        eventId: this.#eventIdGenerator(),
        occurredAt: this.#now().toISOString(),
        runId: command.runId,
        schemaVersion: 1,
        workspaceId: command.workspaceId,
        ...replyFields,
        ...result,
      }

      const { alreadyProcessed } = await this.#queue.completeCommandTransaction({
        checkpointStatus: 'Completed',
        claimedBy: this.#workerId,
        commandId: command.commandId,
        commandType: 'AnalyzeCommission',
        commissionId: command.commissionId,
        events: [...toolEvents, completedEvent],
        runId: command.runId,
        workspaceId: command.workspaceId,
        checkpointState: {
          attempt: row.attempts,
          briefVersion: command.briefVersion,
          exceedsSoftLimit: result.schedule.capacity.exceedsSoftLimit,
          toolCallCount: toolEvents.length,
          usageRights: result.recommendation.usageRights.kind,
        },
      })

      return {
        alreadyProcessed,
        claimed: true,
        commandId: row.id,
        status: 'Completed',
      }
    } catch (err) {
      return this.#handleFailure(err, {
        briefVersion,
        replyFields,
        row,
        started,
        toolRecords: collector.getRecords(),
      })
    }
  }

  async start(signal?: AbortSignal): Promise<void> {
    this.#running = true
    const shouldContinue = () => this.#running && !signal?.aborted
    const waitPollInterval = async () => {
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, this.#pollIntervalMs)
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            resolve()
          },
          { once: true },
        )
      })
    }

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
