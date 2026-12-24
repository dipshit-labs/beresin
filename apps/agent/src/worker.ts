import type {
  CommandType,
  CommissionAnalysisCompletedEvent,
  CommissionAnalysisFailedEvent,
  CommissionAnalysisStartedEvent,
  FailureCode,
  FailureStage,
} from './contracts/messages.ts'
import type { CommissionScope } from './db/scoped-repository.ts'
import type { CommissionModelAdapter } from './mastra/agents/model-adapter.ts'
import type { CommissionTools } from './mastra/tools/commission-tools.ts'
import type { ClaimedCommandRow, CommandClaim } from './queue/command-queue.ts'

import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'

import { ContractValidationError, validateAnalyzeCommission } from './contracts/messages.ts'
import { createAgentDb } from './db/client.ts'
import { ScopedCommissionRepository } from './db/scoped-repository.ts'
import { createCommissionRequestContext } from './mastra/request-context.ts'
import { createCommissionTools } from './mastra/tools/commission-tools.ts'
import {
  claimNextCommand,
  completeCommandTransaction,
  failCommandTransaction,
  finishProcessedCommand,
  getProcessedCommandStatus,
  LeaseLostError,
  recoverExpiredCommand,
  startCommandTransaction,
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
  status?: 'Completed' | 'Failed' | 'LeaseLost' | 'Retried'
  alreadyProcessed?: boolean
}

const COMMAND_TYPES: CommandType[] = ['AnalyzeCommission']
const TRANSIENT_PG_CODES = new Set([
  '08000',
  '08003',
  '08006',
  '40001',
  '40P01',
  '53300',
  '57P01',
  '57P02',
  '57P03',
])

interface Failure {
  code: FailureCode
  stage: FailureStage
}

function isTransientDatabaseError(err: unknown): boolean {
  return err instanceof pg.DatabaseError && !!err.code && TRANSIENT_PG_CODES.has(err.code)
}

function classifyError(err: unknown): Failure {
  if (err instanceof ContractValidationError) {
    if (err.schemaName === 'AnalyzeCommission.schema.json') {
      return { code: 'InputUnavailable', stage: 'Input' }
    }
    if (err.schemaName === 'CommissionAnalysisCompleted.schema.json') {
      return { code: 'InvalidRecommendation', stage: 'Recommendation' }
    }
  }
  if (isTransientDatabaseError(err)) {
    return { code: 'DataUnavailable', stage: 'ReadData' }
  }
  return { code: 'WorkflowFailed', stage: 'Workflow' }
}

function validateClaimedCommand(
  row: ClaimedCommandRow,
): ReturnType<typeof validateAnalyzeCommission> {
  const envelope = validateAnalyzeCommission(row.payload)
  if (
    envelope.commandId !== row.id ||
    envelope.type !== row.command_type ||
    envelope.schemaVersion !== row.schema_version ||
    envelope.runId !== row.run_id ||
    envelope.commissionId !== row.commission_id ||
    envelope.workspaceId !== row.workspace_id
  ) {
    throw new ContractValidationError(
      'AnalyzeCommission.schema.json',
      'Command payload does not match queue row metadata',
    )
  }
  return envelope
}

function buildClarificationReplyFields(command?: {
  clarificationId?: string
  replyRevision?: number
}): { clarificationId: string; replyRevision: number } | Record<string, never> {
  if (command?.clarificationId !== undefined && command.replyRevision !== undefined) {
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

  #failureEvent(
    row: ClaimedCommandRow,
    failure: Failure,
    command?: ReturnType<typeof validateAnalyzeCommission>,
  ): CommissionAnalysisFailedEvent {
    return {
      type: 'CommissionAnalysisFailed',
      briefVersion: command?.briefVersion ?? 1,
      commandId: row.id,
      commandType: row.command_type,
      commissionId: row.commission_id,
      eventId: this.#eventIdGenerator(),
      occurredAt: this.#now().toISOString(),
      runId: row.run_id,
      schemaVersion: 1,
      workspaceId: row.workspace_id,
      ...buildClarificationReplyFields(command),
      failure: { ...failure, attempts: row.attempts },
    }
  }

  async processNextCommand(): Promise<ProcessResult> {
    const recovered = await recoverExpiredCommand(this.#pool, COMMAND_TYPES, row => {
      let command: ReturnType<typeof validateAnalyzeCommission> | undefined
      try {
        command = validateClaimedCommand(row)
      } catch (err) {
        if (!(err instanceof ContractValidationError)) throw err
      }
      return {
        errorSummary: 'Workflow: WorkflowFailed',
        failureEvent: this.#failureEvent(
          row,
          { code: 'WorkflowFailed', stage: 'Workflow' },
          command,
        ),
      }
    })
    if (recovered) return { claimed: true, ...recovered }

    const row = await claimNextCommand(this.#pool, {
      commandTypes: COMMAND_TYPES,
      leaseDurationMs: this.#leaseDurationMs,
      workerId: this.#workerId,
    })
    if (!row) return { claimed: false }

    try {
      return await this.#processClaim(row, {
        attempt: row.attempts,
        claimedBy: this.#workerId,
        commandId: row.id,
      })
    } catch (err) {
      if (!(err instanceof LeaseLostError)) throw err
      return { claimed: true, commandId: row.id, status: 'LeaseLost' }
    }
  }

  async #processClaim(row: ClaimedCommandRow, claim: CommandClaim): Promise<ProcessResult> {
    const metadata = {
      ...claim,
      commandType: row.command_type,
      commissionId: row.commission_id,
      runId: row.run_id,
      workspaceId: row.workspace_id,
    }
    let command: ReturnType<typeof validateAnalyzeCommission> | undefined

    try {
      const status = await getProcessedCommandStatus(this.#pool, row.id)
      if (status) {
        await finishProcessedCommand(this.#pool, claim, status)
        return { alreadyProcessed: true, claimed: true, commandId: row.id, status }
      }

      const occurredAt = this.#now().toISOString()
      command = validateClaimedCommand(row)
      const replyFields = buildClarificationReplyFields(command)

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
      await startCommandTransaction(this.#pool, claim, startedEvent)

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
        quote: result.quote,
        recommendation: result.recommendation,
        schedule: result.schedule,
        unknowns: result.unknowns,
        warnings: result.warnings,
      }

      const { alreadyProcessed } = await completeCommandTransaction(this.#pool, {
        ...metadata,
        events: [completedEvent],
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
      if (err instanceof LeaseLostError) throw err

      const failure = classifyError(err)
      const errorSummary = `${failure.stage}: ${failure.code}`
      if (failure.code === 'DataUnavailable' && row.attempts < row.max_attempts) {
        await failCommandTransaction(this.#pool, {
          ...metadata,
          errorSummary,
          retryable: true,
          retryDelayMs: Math.min(60_000, 2000 * 2 ** (row.attempts - 1)),
        })
        return { claimed: true, commandId: row.id, status: 'Retried' }
      }

      await failCommandTransaction(this.#pool, {
        ...metadata,
        errorSummary,
        failureEvent: this.#failureEvent(row, failure, command),
        retryable: false,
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
        try {
          await sleep(this.#pollIntervalMs, undefined, { signal })
        } catch (err) {
          if (!signal?.aborted) throw err
        }
      }
    }
  }

  stop(): void {
    this.#running = false
  }
}
