import { pathToFileURL } from 'node:url'

import { createStubCommissionModelAdapter } from './agent/model-adapter.ts'
import { loadWorkerConfig } from './config.ts'
import { assertAgentRole, createAgentPool } from './db/client.ts'
import { CommissionWorker } from './worker.ts'

export {
  COMMISSION_AGENT_INSTRUCTIONS,
  createMastraCommissionRuntime,
} from './agent/commission-agent.ts'
export type { CommissionModelAdapter } from './agent/model-adapter.ts'
export { createStubCommissionModelAdapter } from './agent/model-adapter.ts'
export type { ActiveCommitment, CalculateCapacityInput } from './calculators/capacity.ts'
export { calculateCapacity, DEFAULT_CAPACITY_SOFT_LIMIT } from './calculators/capacity.ts'
export type { CalculateQuoteInput, CatalogAddOn } from './calculators/quote.ts'
export { calculateQuote, InvalidQuoteInputError } from './calculators/quote.ts'
export type {
  CalendarException,
  DayOfWeek,
  WorkingPeriod,
  WorkingSchedule,
} from './calculators/working-hours.ts'
export {
  addCalendarDays,
  compareLocalDates,
  formatLocalDate,
  getDayOfWeek,
  getLocalDateInTimeZone,
  isWorkingDay,
  localDateTimeToUtcMs,
  parseLocalDate,
  projectTurnaroundDate,
} from './calculators/working-hours.ts'
export type { WorkerConfig } from './config.ts'
export { loadWorkerConfig } from './config.ts'
export {
  ContractValidationError,
  validateAnalyzeCommission,
  validateEvent,
} from './contracts/messages.ts'
export { AGENT_ROLE_NAME, assertAgentRole, createAgentDb, createAgentPool } from './db/client.ts'
export type { CommissionScope } from './db/scoped-repository.ts'
export { ScopedCommissionRepository } from './db/scoped-repository.ts'
export {
  claimNextCommand,
  completeCommandTransaction,
  failCommandTransaction,
  getProcessedCommandStatus,
  insertAgentEvent,
  LeaseLostError,
} from './queue/command-queue.ts'
export type { CommissionReadPort } from './tools/commission-tools.ts'
export { createCommissionTools } from './tools/commission-tools.ts'
export type { CommissionWorkerOptions, ProcessResult } from './worker.ts'
export { CommissionWorker } from './worker.ts'
export const serviceName = 'agent'

async function main(): Promise<void> {
  const config = loadWorkerConfig()
  const pool = createAgentPool(config.agentDatabaseUrl)
  await assertAgentRole(pool)

  const controller = new AbortController()
  const shutdown = () => controller.abort()
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)

  const worker = new CommissionWorker({
    leaseDurationMs: config.leaseDurationMs,
    modelAdapter: createStubCommissionModelAdapter(),
    pollIntervalMs: config.pollIntervalMs,
    pool,
    workerId: config.workerId,
  })

  try {
    await worker.start(controller.signal)
  } finally {
    await pool.end()
  }
}

const isDirectEntry =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isDirectEntry) {
  main().catch((err: unknown) => {
    console.error(err)
    process.exitCode = 1
  })
}
