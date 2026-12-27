import { getEventListeners } from 'node:events'
import pg from 'pg'
import { describe, expect, it, vi } from 'vitest'

import { createStubCommissionModelAdapter } from '../mastra/agents/model-adapter/stub-adapter.ts'
import { CommissionWorker } from './commission-worker.ts'

describe('CommissionWorker loop', () => {
  it('polls again after an unexpected claim failure without retaining an abort listener', async () => {
    const pool = new pg.Pool()
    const controller = new AbortController()
    const onError = vi.fn()
    const worker = new CommissionWorker({
      modelAdapter: createStubCommissionModelAdapter(),
      pollIntervalMs: 1,
      pool,
      workerId: 'test-worker',
      onError,
    })
    const failure = new Error('temporary database disconnect')
    let abortListeners: number | undefined
    const processNext = vi
      .spyOn(worker, 'processNextCommand')
      .mockRejectedValueOnce(failure)
      .mockImplementationOnce(async () => {
        abortListeners = getEventListeners(controller.signal, 'abort').length
        controller.abort()
        return { claimed: false }
      })

    try {
      await worker.start(controller.signal)
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError).toHaveBeenCalledWith(failure)
      expect(processNext).toHaveBeenCalledTimes(2)
      expect(abortListeners).toBe(0)
    } finally {
      await pool.end()
    }
  })
})
