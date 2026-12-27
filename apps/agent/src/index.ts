import { pathToFileURL } from 'node:url'

import { assertAgentRole, createAgentDb, createAgentPool } from './db/client.ts'
import { env } from './lib/env.ts'
import { createCommissionModelAdapter } from './mastra/agents/model-adapter/commission-adapter.ts'
import { createMastraDraftSource } from './mastra/agents/model-adapter/mastra-draft-source.ts'
import { createStubCommissionModelAdapter } from './mastra/agents/model-adapter/stub-adapter.ts'
import { createMastraRuntime } from './mastra/index.ts'
import { CommissionWorker } from './worker/commission-worker.ts'

async function main(): Promise<void> {
  const pool = createAgentPool(env.AGENT_DATABASE_URL)
  try {
    await assertAgentRole(pool)
    const db = createAgentDb(pool)
    const runtime = createMastraRuntime({
      apiKey: env.ANTHROPIC_API_KEY,
      db,
      model: env.ANTHROPIC_MODEL,
      pool,
    })
    const controller = new AbortController()
    const shutdown = () => controller.abort()
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)

    const modelAdapter = env.ANTHROPIC_API_KEY
      ? createCommissionModelAdapter(
          createMastraDraftSource(runtime.mastra.getAgentById('commission-agent')),
        )
      : createStubCommissionModelAdapter()

    const worker = new CommissionWorker({
      leaseDurationMs: env.LEASE_DURATION_MS,
      modelAdapter,
      pollIntervalMs: env.POLL_INTERVAL_MS,
      pool,
      tools: runtime.tools,
      workerId: env.WORKER_ID,
    })

    await worker.start(controller.signal)
  } catch (err) {
    await pool.end().catch(() => undefined)
    throw err
  }
  await pool.end()
}

const isDirectEntry =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isDirectEntry) {
  main().catch((err: unknown) => {
    console.error(err)
    process.exitCode = 1
  })
}
