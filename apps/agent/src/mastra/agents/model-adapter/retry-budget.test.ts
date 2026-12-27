import { describe, expect, it } from 'vitest'

import {
  AuthorizationDeniedError,
  HardSafetyBlockError,
  RETRY_EXHAUSTED_SAFE_MESSAGE,
  RetryExhaustedError,
  StaleInputError,
} from '../../../errors/stage-errors.ts'
import {
  createFakeRunRetryBudget,
  draftContent,
  expectCompleted,
  liveAdapter,
  responseContext,
} from './test-fixtures.ts'

describe('Mastra retry budget enforcement', () => {
  it('blocks content-filter provider responses with text or empty text without retrying', async () => {
    for (const content of [[{ type: 'text' as const, text: '{"summary":"partial"}' }], []]) {
      const ctx = responseContext()
      const fake = createFakeRunRetryBudget()
      let calls = 0
      const adapter = liveAdapter(
        ctx.tools,
        () => {
          calls += 1
          return content
        },
        'content-filter',
      )

      await expect(
        adapter.analyze({ ...ctx, retryBaseDelayMs: 0, retryBudget: fake.budget }),
      ).rejects.toBeInstanceOf(HardSafetyBlockError)
      expect(calls).toBe(1)
      expect(fake.getSnapshot().status).toBe('Blocked')
      expect(fake.getSnapshot().terminalFailureCode).toBe('HardSafetyBlock')
      expect(fake.getSnapshot().extraAttemptsUsed).toBe(0)
    }
  })

  it('repairs incomplete Draft decision envelope inside the retry budget instead of failing non-retryably', async () => {
    const ctx = responseContext()
    const fake = createFakeRunRetryBudget()
    let calls = 0
    const adapter = liveAdapter(ctx.tools, () => {
      calls += 1
      if (calls === 1) {
        return [{ type: 'text', text: JSON.stringify({ decision: 'Draft' }) }]
      }
      return draftContent()
    })

    expectCompleted(
      await adapter.analyze({
        ...ctx,
        allowClarification: true,
        retryBaseDelayMs: 0,
        retryBudget: fake.budget,
      }),
    )
    expect(calls).toBe(2)
    expect(fake.getSnapshot().ledger.extraAttempts).toMatchObject([
      { origin: 'Mastra', reason: 'InvalidStructuredOutput' },
    ])
  })

  it('replays a durably recorded ModelOutput without calling the provider again', async () => {
    const ctx = responseContext()
    const fake = createFakeRunRetryBudget()
    let calls = 0
    const adapter = liveAdapter(ctx.tools, () => {
      calls += 1
      return draftContent()
    })

    expectCompleted(
      await adapter.analyze({ ...ctx, retryBaseDelayMs: 0, retryBudget: fake.budget }),
    )
    expect(calls).toBe(1)
    expect(fake.getSnapshot().recordedOutcome?.kind).toBe('ModelOutput')

    expectCompleted(
      await adapter.analyze({ ...ctx, retryBaseDelayMs: 0, retryBudget: fake.budget }),
    )
    expect(calls).toBe(1)
  })

  it('exempts initial Screening calls and shares the 2-credit cap for repeat screening', async () => {
    const fake = createFakeRunRetryBudget()
    const first = await fake.budget.authorizeDispatch({
      kind: 'Screening',
      stepKey: 'screening:input',
    })
    expect(first).toMatchObject({ isExtraAttempt: false, kind: 'Authorized' })
    if (first.kind !== 'Authorized') throw new Error('expected authorized')
    await fake.budget.recordOutcome(
      { operationId: first.operationId },
      { kind: 'RetryableFailure', reason: 'CorrectableGuardrailRejection' },
    )

    const repeat1 = await fake.budget.authorizeDispatch({
      kind: 'Screening',
      operationId: first.operationId,
      origin: 'Mastra',
      reason: 'CorrectableGuardrailRejection',
      stepKey: 'screening:input',
    })
    expect(repeat1).toMatchObject({ isExtraAttempt: true, kind: 'Authorized' })
    if (repeat1.kind !== 'Authorized') throw new Error('expected authorized')
    await fake.budget.recordOutcome(
      { attemptId: repeat1.attemptId, operationId: repeat1.operationId },
      { kind: 'Succeeded' },
    )

    const repeat2 = await fake.budget.authorizeDispatch({
      kind: 'Step',
      operationId: first.operationId,
      origin: 'Provider',
      reason: 'Timeout',
      stepKey: 'step:0',
    })
    expect(repeat2).toMatchObject({ isExtraAttempt: true, kind: 'Authorized' })
    expect(fake.getSnapshot().remainingExtraAttempts).toBe(0)
  })

  it('cancels provider retry backoff on abort without charging an extra attempt', async () => {
    const ctx = responseContext()
    const fake = createFakeRunRetryBudget()
    const controller = new AbortController()
    let calls = 0
    const adapter = liveAdapter(ctx.tools, () => {
      calls += 1
      setTimeout(() => controller.abort(new Error('Lease lost during backoff')), 10)
      throw Object.assign(new Error('rate limited'), { statusCode: 429 })
    })

    await expect(
      adapter.analyze({
        ...ctx,
        abortSignal: controller.signal,
        retryBaseDelayMs: 5_000,
        retryBudget: fake.budget,
      }),
    ).rejects.toThrow()
    expect(calls).toBe(1)
    expect(fake.getSnapshot().extraAttemptsUsed).toBe(0)
    expect(fake.getSnapshot().lastFailureReason).toBe('RateLimited')
  })

  it('disables implicit Mastra and SDK retries when no durable ledger is provided', async () => {
    const ctx = responseContext()
    let calls = 0
    const adapter = liveAdapter(ctx.tools, () => {
      calls += 1
      throw Object.assign(new Error('Provider temporarily unavailable'), { statusCode: 503 })
    })
    await expect(adapter.analyze(ctx)).rejects.toThrow()
    expect(calls).toBe(1)
  })

  it('shares one 2-extra-attempt allowance across timeout, invalid structure, and one Mastra repair', async () => {
    const ctx = responseContext()
    const fake = createFakeRunRetryBudget()
    let calls = 0
    const adapter = liveAdapter(ctx.tools, () => {
      calls += 1
      if (calls === 1) {
        throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
      }
      if (calls === 2) {
        return [{ type: 'text', text: '{"summary":1,"secret":"PRIVATE_PROMPT_MARKER"}' }]
      }
      return [{ type: 'text', text: 'not-json-PRIVATE_PROMPT_MARKER' }]
    })

    const err = await adapter.analyze({ ...ctx, retryBudget: fake.budget }).catch(e => e)
    expect(err).toBeInstanceOf(RetryExhaustedError)
    expect(err.message).toBe(RETRY_EXHAUSTED_SAFE_MESSAGE)
    expect(err).not.toHaveProperty('cause')
    expect(calls).toBe(3)

    const snap = fake.getSnapshot()
    expect(snap.status).toBe('Exhausted')
    expect(snap.terminalFailureCode).toBe('RetryExhausted')
    expect(snap.ledger.extraAttempts.map(a => ({ origin: a.origin, reason: a.reason }))).toEqual([
      { origin: 'Provider', reason: 'Timeout' },
      { origin: 'Mastra', reason: 'InvalidStructuredOutput' },
    ])
  })

  it('repairs empty model output once against the durable ledger', async () => {
    const ctx = responseContext()
    const fake = createFakeRunRetryBudget()
    let calls = 0
    const adapter = liveAdapter(ctx.tools, () => {
      calls += 1
      return calls === 1 ? [] : draftContent()
    })

    const outcome = expectCompleted(await adapter.analyze({ ...ctx, retryBudget: fake.budget }))
    expect(outcome.recommendation.usageRights.kind).toBe('Commercial')
    expect(calls).toBe(2)
    expect(fake.getSnapshot().ledger.extraAttempts).toMatchObject([
      { origin: 'Mastra', reason: 'InvalidStructuredOutput' },
    ])
  })

  it('does not charge initial tool-call steps against the retry budget', async () => {
    const ctx = responseContext()
    const fake = createFakeRunRetryBudget()
    let calls = 0
    const adapter = liveAdapter(ctx.tools, () => {
      calls += 1
      if (calls === 1) {
        return [
          {
            type: 'tool-call',
            input: '{}',
            toolCallId: 'tool-1',
            toolName: 'ReadStructuredPricing',
          },
        ]
      }
      if (calls === 2) {
        throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
      }
      return draftContent()
    })

    expectCompleted(await adapter.analyze({ ...ctx, retryBudget: fake.budget }))
    expect(calls).toBe(3)
    expect(fake.getSnapshot().ledger.extraAttempts).toMatchObject([
      { origin: 'Provider', reason: 'Timeout' },
    ])
  })

  it('commits step:0 outcome before authorizing step:1 when recordOutcome is async', async () => {
    const ctx = responseContext()
    const fake = createFakeRunRetryBudget()
    let activeOperationId: string | null = null
    let calls = 0
    const budget: typeof fake.budget = {
      authorizeDispatch: async request => {
        const auth = await fake.budget.authorizeDispatch(request)
        if (auth.kind === 'Authorized') {
          activeOperationId = auth.operationId
        }
        return auth
      },
      inspect: () => fake.budget.inspect(),
      recordOutcome: async (dispatch, outcome) => {
        await new Promise(resolve => setTimeout(resolve, 25))
        if (activeOperationId !== dispatch.operationId) {
          return {
            ledger: fake.getSnapshot().ledger,
            reason: 'Superseded',
            recorded: false,
            status: 'Active',
          }
        }
        const recorded = await fake.budget.recordOutcome(dispatch, outcome)
        if (recorded.recorded) {
          activeOperationId = null
        }
        return recorded
      },
    }
    const adapter = liveAdapter(ctx.tools, () => {
      calls += 1
      if (calls === 1) {
        return [
          {
            type: 'tool-call',
            input: '{}',
            toolCallId: 'tool-1',
            toolName: 'ReadStructuredPricing',
          },
        ]
      }
      return draftContent()
    })

    expectCompleted(await adapter.analyze({ ...ctx, retryBudget: budget }))
    expect(calls).toBe(2)
    expect(fake.getSnapshot().ledger.extraAttempts).toEqual([])
  })

  it.each([
    [
      'auth denied',
      Object.assign(new Error('unauthorized'), { statusCode: 401 }),
      AuthorizationDeniedError,
    ],
    ['stale input', new StaleInputError(), StaleInputError],
    ['hard safety block', new HardSafetyBlockError(), HardSafetyBlockError],
  ])('does not retry blocked failure: %s', async (_label, failure, expectedClass) => {
    const ctx = responseContext()
    const fake = createFakeRunRetryBudget()
    let calls = 0
    const adapter = liveAdapter(ctx.tools, () => {
      calls += 1
      throw failure
    })

    await expect(adapter.analyze({ ...ctx, retryBudget: fake.budget })).rejects.toBeInstanceOf(
      expectedClass,
    )
    expect(calls).toBe(1)
    expect(fake.getSnapshot().status).toBe('Blocked')
    expect(fake.getSnapshot().extraAttemptsUsed).toBe(0)
  })

  it('leaves the active operation Dispatched on abort without retrying', async () => {
    const ctx = responseContext()
    const fake = createFakeRunRetryBudget()
    const controller = new AbortController()
    let calls = 0
    const adapter = liveAdapter(ctx.tools, () => {
      calls += 1
      controller.abort(new Error('Lease lost'))
      throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
    })

    await expect(
      adapter.analyze({ ...ctx, abortSignal: controller.signal, retryBudget: fake.budget }),
    ).rejects.toThrow()
    expect(calls).toBe(1)
    expect(fake.getSnapshot().extraAttemptsUsed).toBe(0)
    expect(fake.getSnapshot().operations[0]?.status).toBe('Dispatched')
  })

  it('records actual last failure reason when repair times out after invalid structured output', async () => {
    const ctx = responseContext()
    const fake = createFakeRunRetryBudget()
    let calls = 0
    const adapter = liveAdapter(ctx.tools, () => {
      calls += 1
      if (calls === 1) return [{ type: 'text', text: '{"summary":1}' }]
      throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
    })

    const err = await adapter
      .analyze({ ...ctx, retryBaseDelayMs: 0, retryBudget: fake.budget })
      .catch(e => e)
    expect(err).toBeInstanceOf(RetryExhaustedError)
    expect((err as RetryExhaustedError).code).toBe('ModelUnavailable')
    expect(fake.getSnapshot().lastFailureReason).toBe('Timeout')
    expect(calls).toBe(3)
  })
})
