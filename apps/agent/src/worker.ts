import type pg from 'pg'

import type {
  CommissionAnalysisCompletedEvent,
  CommissionAnalysisFailedEvent,
  CommissionAnalysisStartedEvent,
  FailureCode,
  FailureStage,
} from './contracts/messages.ts'
import type { CommissionScope } from './db/scoped-repository.ts'
import type { CommissionModelAdapter } from './mastra/agents/model-adapter.ts'
import type { CommissionTools } from './mastra/tools/commission-tools.ts'
import type { ClaimedCommandRow } from './queue/command-queue.ts'

import { randomUUID } from 'node:crypto'

import { ContractValidationError, validateAnalyzeCommission } from './contracts/messages.ts'
import { createAgentDb } from './db/client.ts'
import { ScopedCommissionRepository } from './db/scoped-repository.ts'
import { createCommissionRequestContext } from './mastra/request-context.ts'
import { createCommissionTools } from './mastra/tools/commission-tools.ts'
import {
  claimNextCommand,
  completeCommandTransaction,
  failCommandTransaction,
  getProcessedCommandStatus,
  insertAgentEvent,
} from './queue/command-queue.ts'

export interface CommissionWorkerOptions {
  pool: pg.Pool
  modelAdapter: CommissionModelAdapter
  workerId: string
  tools?: CommissionTools
  pollIntervalMs?: number
  leaseDurationMs?: number
  now?: () => Date
  eventIdGenerator?: () => string
}

export interface ProcessResult {
  claimed: boolean
  commandId?: string
  status?: 'Completed' | 'Failed'
  alreadyProcessed?: boolean
}

function classifyError(err: unknown): { code: FailureCode; stage: FailureStage } {
  if (err instanceof ContractValidationError) {
    if (err.schemaName.includes('AnalyzeCommission')) {
      return { code: 'InputUnavailable', stage: 'Input' }
    }
    return { code: 'InvalidRecommendation', stage: 'Recommendation' }
  }
  return { code: 'WorkflowFailed', stage: 'Workflow' }
}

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

function buildClarificationReplyFields(command: {
  clarificationId?: string
  replyRevision?: number
}): { clarificationId: string; replyRevision: number } | Record<string, never> {
  if (command.clarificationId !== undefined && command.replyRevision !== undefined) {
    return {
      clarificationId: command.clarificationId,
      replyRevision: command.replyRevision,
    }
  }
  return {}
}

export class CommissionWorker {
  readonly #pool: pg.Pool
  readonly #db: ReturnType<typeof createAgentDb>
  readonly #modelAdapter: CommissionModelAdapter
  readonly #tools: CommissionTools
  readonly #workerId: string
  readonly #pollIntervalMs: number
  readonly #leaseDurationMs: number
  readonly #now: () => Date
  readonly #eventIdGenerator: () => string
  #running = false

  constructor(options: CommissionWorkerOptions) {
    this.#pool = options.pool
    this.#db = createAgentDb(options.pool)
    this.#modelAdapter = options.modelAdapter
    this.#tools =
      options.tools ??
      createCommissionTools({
        createRepository: scope => new ScopedCommissionRepository(this.#db, scope),
      })
    this.#workerId = options.workerId
    this.#pollIntervalMs = options.pollIntervalMs ?? 1000
    this.#leaseDurationMs = options.leaseDurationMs ?? 60_000
    this.#now = options.now ?? (() => new Date())
    this.#eventIdGenerator = options.eventIdGenerator ?? (() => randomUUID())
  }

  async processNextCommand(): Promise<ProcessResult> {
    const row = await claimNextCommand(this.#pool, {
      commandTypes: ['AnalyzeCommission'],
      leaseDurationMs: this.#leaseDurationMs,
      workerId: this.#workerId,
    })

    if (!row) {
      return { claimed: false }
    }

    const processedStatus = await getProcessedCommandStatus(this.#pool, row.id)
    if (processedStatus !== null) {
      await completeCommandTransaction(this.#pool, {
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

    const occurredAt = this.#now().toISOString()
    let briefVersion = 1
    let replyFields: { clarificationId: string; replyRevision: number } | Record<string, never> = {}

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

      const repo = new ScopedCommissionRepository(this.#db, scope)
      await repo.verifyRunInput()

      const startedEvent: CommissionAnalysisStartedEvent = {
        type: 'CommissionAnalysisStarted',
        briefVersion: command.briefVersion,
        commandId: command.commandId,
        commandType: 'AnalyzeCommission',
        commissionId: command.commissionId,
        eventId: this.#eventIdGenerator(),
        runId: command.runId,
        schemaVersion: 1,
        workspaceId: command.workspaceId,
        ...replyFields,
        occurredAt,
      }
      await insertAgentEvent(this.#pool, startedEvent)

      const referenceTime = this.#now()
      const requestContext = createCommissionRequestContext(scope, referenceTime)

      const result = await this.#modelAdapter.analyze({
        referenceTime,
        requestContext,
        scope,
        tools: this.#tools,
      })

      const completedEvent: CommissionAnalysisCompletedEvent = {
        type: 'CommissionAnalysisCompleted',
        briefVersion: command.briefVersion,
        commandId: command.commandId,
        commandType: 'AnalyzeCommission',
        commissionId: command.commissionId,
        eventId: this.#eventIdGenerator(),
        runId: command.runId,
        schemaVersion: 1,
        workspaceId: command.workspaceId,
        ...replyFields,
        occurredAt: this.#now().toISOString(),
        ...result,
      }

      const { alreadyProcessed } = await completeCommandTransaction(this.#pool, {
        checkpointStatus: 'Completed',
        claimedBy: this.#workerId,
        commandId: command.commandId,
        commandType: 'AnalyzeCommission',
        commissionId: command.commissionId,
        events: [completedEvent],
        runId: command.runId,
        workspaceId: command.workspaceId,
        checkpointState: {
          briefVersion: command.briefVersion,
          exceedsSoftLimit: result.schedule.capacity.exceedsSoftLimit,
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
      const { code, stage } = classifyError(err)
      const message = err instanceof Error ? err.message : String(err)
      const failureEvent: CommissionAnalysisFailedEvent = {
        type: 'CommissionAnalysisFailed',
        briefVersion,
        commandId: row.id,
        commandType: 'AnalyzeCommission',
        commissionId: row.commission_id,
        eventId: this.#eventIdGenerator(),
        occurredAt: this.#now().toISOString(),
        runId: row.run_id,
        schemaVersion: 1,
        workspaceId: row.workspace_id,
        ...replyFields,
        failure: {
          attempts: row.attempts,
          code,
          stage,
        },
      }

      await failCommandTransaction(this.#pool, {
        claimedBy: this.#workerId,
        commandId: row.id,
        commandType: 'AnalyzeCommission',
        commissionId: row.commission_id,
        errorSummary: message.slice(0, 500),
        failureEvent,
        retryable: false,
        runId: row.run_id,
        workspaceId: row.workspace_id,
      })

      return {
        claimed: true,
        commandId: row.id,
        status: 'Failed',
      }
    }
  }

  async start(signal?: AbortSignal): Promise<void> {
    this.#running = true
    const shouldContinue = () => this.#running && !signal?.aborted
    while (shouldContinue()) {
      const result = await this.processNextCommand()
      if (!result.claimed && shouldContinue()) {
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
    }
  }

  stop(): void {
    this.#running = false
  }
}
