import type { QueueCommand } from './types.ts'

import { setTimeout as sleep } from 'node:timers/promises'

import { LeaseLostError } from '../queue/command-queue.ts'

export function maintainLease(
  renew: () => Promise<void>,
  intervalMs: number,
  command: QueueCommand,
) {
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
