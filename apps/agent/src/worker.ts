import type pg from 'pg'

import type { AgentEvent } from './contracts/messages.ts'
import type { CommissionScope } from './db/scoped-repository.ts'
import type { CommissionModelAdapter } from './mastra/agents/model-adapter.ts'
import type { CommissionTools } from './mastra/tools/commission-tools.ts'
import type { ToolCallCollector, ToolCallEventEnvelope } from './mastra/tools/tool-call-recorder.ts'
import type { ClaimedCommandRow } from './queue/command-queue.ts'

import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

import {
  ContractValidationError,
  validateAnalysisResult,
  validateAnalyzeCommission,
} from './contracts/messages.ts'
import { createAgentDb } from './db/client.ts'
import { ScopedCommissionRepository } from './db/scoped-repository.ts'
import { classifyWorkerError, computeRetryDelayMs, sanitizeErrorSummary } from './errors.ts'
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
  status?: 'Completed' | 'Retried' | 'Failed' | 'LeaseLost'
  alreadyProcessed?: boolean
  retryDelayMs?: number
}

type EventFields = Omit<ToolCallEventEnvelope, 'eventId'>
type Queue = ReturnType<typeof createPgCommandQueue>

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

function readBriefVersionHint(payload: ClaimedCommandRow['payload']): number {
  const value = payload?.briefVersion
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : 1
}

export class CommissionWorker {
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
    this.#createRepository = scope => new ScopedCommissionRepository(db, scope)
    this.#modelAdapter = options.modelAdapter
    this.#tools =
      options.tools ?? createCommissionTools({ createRepository: this.#createRepository })
    this.#queue = createPgCommandQueue(options.pool)
    this.#workerId = options.workerId
    this.#pollIntervalMs = options.pollIntervalMs ?? 1000
    this.#leaseDurationMs = options.leaseDurationMs ?? 60_000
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

  async #replay(
    command: Parameters<Queue['finishCommand']>[0],
    status: 'Completed' | 'Failed',
  ): Promise<ProcessResult> {
    await this.#queue.finishCommand(command, status)
    return { alreadyProcessed: true, claimed: true, commandId: command.commandId, status }
  }

  async #attempt(row: ClaimedCommandRow): Promise<ProcessResult> {
    const {
      id: commandId,
      run_id: runId,
      commission_id: commissionId,
      workspace_id: workspaceId,
    } = row
    const command = {
      claimedBy: this.#workerId,
      commandId,
      commandType: row.command_type,
      commissionId,
      runId,
      workspaceId,
    }
    const claimed = { claimed: true, commandId }

    // Replayed rows need not have a valid payload or a still-current Brief revision.
    const processedStatus = await this.#queue.getProcessedCommandStatus(commandId)
    if (processedStatus) return this.#replay(command, processedStatus)

    let fields: EventFields = {
      briefVersion: readBriefVersionHint(row.payload),
      commandId,
      commandType: command.commandType,
      commissionId,
      runId,
      workspaceId,
    }
    let collector: ToolCallCollector | undefined
    try {
      const payload = validateAnalyzeCommission(row.payload)
      verifyCommandEnvelopeMatchesRow(row, payload)
      const scope: CommissionScope = {
        briefVersion: payload.briefVersion,
        commissionId,
        runId,
        workspaceId,
        ...(payload.clarificationId !== undefined && payload.replyRevision !== undefined
          ? { clarificationId: payload.clarificationId, replyRevision: payload.replyRevision }
          : {}),
      }
      fields = { ...fields, ...scope }
      await this.#createRepository(scope).verifyRunInput()

      const existing = await this.#queue.startCommand(command, row.attempts, {
        ...this.#eventMetadata(fields),
        type: 'CommissionAnalysisStarted',
      })
      if (existing) return this.#replay(command, existing)

      collector = createToolCallCollector()
      const referenceTime = this.#now()
      const requestContext = createCommissionRequestContext(scope, referenceTime)
      const result = validateAnalysisResult(
        await runWithToolCallObserver(collector, () =>
          this.#modelAdapter.analyze({ referenceTime, requestContext, scope, tools: this.#tools }),
        ),
      )
      const events = this.#toolEvents(collector, fields)
      const toolCallCount = events.length
      events.push({
        ...this.#eventMetadata(fields),
        type: 'CommissionAnalysisCompleted',
        ...result,
      })
      const alreadyProcessed = await this.#queue.finishCommand(command, 'Completed', {
        events,
        checkpointState: {
          attempt: row.attempts,
          briefVersion: fields.briefVersion,
          exceedsSoftLimit: result.schedule.capacity.exceedsSoftLimit,
          toolCallCount,
          usageRights: result.recommendation.usageRights.kind,
        },
      })
      return { ...claimed, alreadyProcessed, status: 'Completed' }
    } catch (err) {
      if (err instanceof LeaseLostError) throw err

      const { code, retryable, stage } = classifyWorkerError(err)
      const errorSummary = `${stage}: ${code}`
      if (retryable && row.attempts < row.max_attempts) {
        const retryDelayMs = computeRetryDelayMs(row.attempts, {
          baseDelayMs: this.#retryBaseDelayMs,
        })
        await this.#queue.retryCommand(command, retryDelayMs, errorSummary)
        return { ...claimed, retryDelayMs, status: 'Retried' }
      }

      const events = this.#toolEvents(collector, fields)
      events.push({
        ...this.#eventMetadata(fields),
        type: 'CommissionAnalysisFailed',
        failure: { attempts: row.attempts, code, stage },
      })
      await this.#queue.finishCommand(command, 'Failed', {
        errorSummary,
        events,
        checkpointState: {
          attempts: row.attempts,
          error: errorSummary,
          failureCode: code,
          failureStage: stage,
        },
      })
      return { ...claimed, status: 'Failed' }
    }
  }

  async processNextCommand(): Promise<ProcessResult> {
    const row = await this.#queue.claimNextCommand({
      leaseDurationMs: this.#leaseDurationMs,
      workerId: this.#workerId,
    })

    if (!row) return { claimed: false }

    try {
      return await this.#attempt(row)
    } catch (err) {
      if (!(err instanceof LeaseLostError)) throw err
      this.#onError(err)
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
