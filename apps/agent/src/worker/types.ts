import type pg from 'pg'

import type { CommissionModelAdapter } from '../mastra/agents/model-adapter/types.ts'
import type { CommissionTools } from '../mastra/tools/commission-tools.ts'
import type { ToolCallEventEnvelope } from '../mastra/tools/tool-call-recorder.ts'
import type {
  CommandDisposition,
  createPgCommandQueue,
  QueueCommand,
} from '../queue/command-queue.ts'
import type { createPgRetryBudgetStore } from '../queue/retry-budget/store.ts'

export type { QueueCommand }

export interface CommissionWorkerOptions {
  leaseDurationMs?: number
  modelAdapter: CommissionModelAdapter
  now?: () => Date
  onError?: (err: unknown) => void
  pollIntervalMs?: number
  pool: pg.Pool
  retryBaseDelayMs?: number
  tools?: CommissionTools
  workerId: string
}

export interface ProcessResult {
  alreadyProcessed?: boolean
  claimed: boolean
  commandId?: string
  retryDelayMs?: number
  status?: CommandDisposition | 'Retried' | 'LeaseLost'
}

export type EventFields = Omit<ToolCallEventEnvelope, 'eventId'>
export type Queue = ReturnType<typeof createPgCommandQueue>
export type RetryBudgetStore = ReturnType<typeof createPgRetryBudgetStore>

export interface FailureBudgetMeta {
  extraAttemptsUsed?: number
  terminalFailureCode?: string
}
