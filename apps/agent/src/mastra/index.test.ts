import type pg from 'pg'

import { describe, expect, it, vi } from 'vitest'

import { createMastraRuntime } from './index.ts'

describe('createMastraRuntime', () => {
  it('registers the singleton commission agent with validated request context and all 8 tools', () => {
    const fakePool = {
      connect: vi.fn(),
      end: vi.fn(),
      on: vi.fn(),
      query: vi.fn(),
    } as unknown as pg.Pool

    const runtime = createMastraRuntime({
      model: 'claude-sonnet-4-5',
      pool: fakePool,
    })

    const agent = runtime.mastra.getAgentById('commission-agent')
    expect(agent.id).toBe('commission-agent')
    expect(agent.requestContextSchema).toBeDefined()
    expect(Object.keys(runtime.tools).toSorted()).toEqual([
      'CalculateQuote',
      'CheckCapacity',
      'ReadBrief',
      'ReadClarificationReply',
      'ReadServicePolicy',
      'ReadStructuredPricing',
      'ReadWorkingHours',
      'ReadWorkload',
    ])
  })
})
