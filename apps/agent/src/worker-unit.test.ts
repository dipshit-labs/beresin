import type pg from 'pg'

import type { AgentEvent, AnalysisResult } from './contracts/messages.ts'
import type { CommissionModelAdapter } from './mastra/agents/model-adapter.ts'
import type { CommissionReadPort } from './mastra/tools/commission-tools.ts'
import type {
  ClaimedCommandRow,
  CommandQueuePort,
  CompleteCommandParams,
  FailCommandParams,
  StartCommandParams,
} from './queue/command-queue.ts'

import { describe, expect, it, vi } from 'vitest'

import { validateEvent } from './contracts/messages.ts'
import {
  DataUnavailableError,
  InputUnavailableError,
  InvalidRecommendationError,
  ModelUnavailableError,
} from './errors.ts'
import { createCommissionTools } from './mastra/tools/commission-tools.ts'
import { LeaseLostError } from './queue/command-queue.ts'
import { CommissionWorker } from './worker.ts'

const WORKSPACE_ID = '10000000-0000-4000-8000-000000000001'
const COMMISSION_ID = '20000000-0000-4000-8000-000000000001'
const RUN_ID = '30000000-0000-4000-8000-000000000001'
const COMMAND_ID = '40000000-0000-4000-8000-000000000001'

function makeAnalyzePayload(commandId = COMMAND_ID) {
  return {
    type: 'AnalyzeCommission',
    briefVersion: 1,
    commandId,
    commissionId: COMMISSION_ID,
    runId: RUN_ID,
    schemaVersion: 1,
    workspaceId: WORKSPACE_ID,
  }
}

function makeFakePool(): pg.Pool {
  return {
    connect: vi.fn(),
    end: vi.fn(),
    on: vi.fn(),
    query: vi.fn(),
  } as unknown as pg.Pool
}

function makeValidResult(): AnalysisResult {
  return {
    unknowns: [],
    warnings: [],
    quote: {
      addOns: [],
      baseAmount: 350_000,
      currency: 'IDR',
      rushFeeAmount: 0,
      totalAmount: 350_000,
      usageRightsAmount: 0,
    },
    recommendation: {
      milestoneLabels: ['Sketsa', 'Finalisasi'],
      revisions: { extraRevisionPrice: 75_000, includedRevisions: 2 },
      summary: 'Rekomendasi avatar pribadi.',
      usageRights: { kind: 'Personal', terms: 'Untuk penggunaan pribadi.' },
      scope: {
        deliverables: ['Satu PNG 2048x2048'],
        description: 'Ilustrasi avatar pribadi.',
        exclusions: ['Berkas sumber berlapis'],
      },
    },
    schedule: {
      earliestFeasibleDeliveryDate: '2027-01-12',
      preferredDeadline: '2027-01-12',
      projectedDeliveryDate: '2027-01-12',
      proposedDeliveryDate: '2027-01-12',
      proposedStartDate: '2027-01-05',
      referenceDate: '2027-01-05',
      turnaroundWorkingDays: 5,
      capacity: {
        exceedsSoftLimit: false,
        overlappingCommitments: [],
        softLimit: 2,
      },
    },
  }
}

function createFakeTools() {
  const repo: CommissionReadPort = {
    scope: {
      briefVersion: 1,
      commissionId: COMMISSION_ID,
      runId: RUN_ID,
      workspaceId: WORKSPACE_ID,
    },
    readBrief: async () => ({
      answers: [],
      attachments: [],
      budgetAmount: 400_000,
      budgetCurrency: 'IDR',
      clientName: 'Dina Maharani',
      commissionId: COMMISSION_ID,
      description: 'PRIVATE_BRIEF_CONTENT',
      preferredDeadline: '2027-01-12',
      serviceTitle: 'Ilustrasi Avatar',
      submittedAt: '2027-01-05T02:00:00.000Z',
      version: 1,
      workspaceId: WORKSPACE_ID,
    }),
    readClarificationReply: async () => null,
    readServicePolicy: async () => ({
      defaultMilestoneLabels: ['Sketsa', 'Finalisasi'],
      extraRevisionPrice: 75_000,
      includedRevisions: 2,
      policySource: 'workspaceDefault',
      terms: 'Ketentuan default.',
    }),
    readStructuredPricing: async () => ({
      addOns: [],
      basePrice: 350_000,
      commercialUsageFee: { type: 'fixed', amount: 200_000 },
      currency: 'IDR',
      estimatedTurnaroundDays: 5,
      rushFee: null,
    }),
    readWorkingHours: async () => ({
      calendarExceptions: [],
      capacitySoftLimit: 2,
      timeZone: 'Asia/Jakarta',
      workingHours: [{ dayOfWeek: 'monday', endTime: '17:00', startTime: '09:00' }],
    }),
    readWorkload: async () => [],
  }
  return createCommissionTools({ createRepository: () => repo })
}

interface FakeQueueState {
  commands: Array<
    ClaimedCommandRow & {
      lastError: string | null
      status: 'Pending' | 'Claimed' | 'Completed' | 'DeadLettered'
    }
  >
  processedCommands: Map<string, 'Completed' | 'Failed'>
  checkpoints: Map<string, { state: Record<string, unknown>; status: string }>
  events: AgentEvent[]
  retryDelays: number[]
}

function createInMemoryQueue(
  initialCommands: Array<{ id?: string; maxAttempts?: number; payload?: Record<string, unknown> }>,
): { port: CommandQueuePort; state: FakeQueueState } {
  const state: FakeQueueState = {
    checkpoints: new Map(),
    events: [],
    processedCommands: new Map(),
    retryDelays: [],
    commands: initialCommands.map(cmd => ({
      id: cmd.id ?? COMMAND_ID,
      attempts: 0,
      command_type: 'AnalyzeCommission',
      commission_id: COMMISSION_ID,
      lastError: null,
      max_attempts: cmd.maxAttempts ?? 3,
      payload: cmd.payload ?? makeAnalyzePayload(cmd.id ?? COMMAND_ID),
      run_id: RUN_ID,
      schema_version: 1,
      status: 'Pending',
      workspace_id: WORKSPACE_ID,
    })),
  }

  const port: CommandQueuePort = {
    claimNextCommand: async () => {
      const next = state.commands.find(c => c.status === 'Pending' && c.attempts < c.max_attempts)
      if (!next) return null
      next.status = 'Claimed'
      next.attempts += 1
      return { ...next }
    },
    completeCommandTransaction: async (params: CompleteCommandParams) => {
      if (state.processedCommands.has(params.commandId)) {
        const cmd = state.commands.find(c => c.id === params.commandId)
        if (cmd) cmd.status = params.checkpointStatus === 'Failed' ? 'DeadLettered' : 'Completed'
        return { alreadyProcessed: true }
      }
      state.processedCommands.set(params.commandId, params.checkpointStatus)
      state.checkpoints.set(params.runId, {
        state: params.checkpointState,
        status: params.checkpointStatus,
      })
      for (const ev of params.events) {
        validateEvent(ev)
        state.events.push(ev)
      }
      const cmd = state.commands.find(c => c.id === params.commandId)
      if (cmd) cmd.status = params.checkpointStatus === 'Failed' ? 'DeadLettered' : 'Completed'
      return { alreadyProcessed: false }
    },
    failCommandTransaction: async (params: FailCommandParams) => {
      const cmd = state.commands.find(c => c.id === params.commandId)
      if (params.retryable) {
        state.retryDelays.push(params.retryDelayMs ?? 0)
        if (cmd) {
          cmd.status = 'Pending'
          cmd.lastError = params.errorSummary
        }
        return
      }
      if (!state.processedCommands.has(params.commandId)) {
        state.processedCommands.set(params.commandId, 'Failed')
        state.checkpoints.set(params.runId, {
          status: 'Failed',
          state: {
            attempts: params.attempts,
            error: params.errorSummary,
            failureCode: params.failureCode,
            failureStage: params.failureStage,
          },
        })
        for (const ev of params.events ?? []) {
          validateEvent(ev)
          state.events.push(ev)
        }
      }
      if (cmd) {
        cmd.status = 'DeadLettered'
        cmd.lastError = params.errorSummary
      }
    },
    getProcessedCommandStatus: async (commandId: string) =>
      state.processedCommands.get(commandId) ?? null,
    startCommandTransaction: async (params: StartCommandParams) => {
      const existing = state.processedCommands.get(params.commandId)
      if (existing) {
        return { alreadyProcessed: true, existingStatus: existing, startedEmitted: false }
      }
      const prev = state.checkpoints.get(params.runId)
      const alreadyStarted = prev?.state.startedCommandId === params.commandId
      state.checkpoints.set(params.runId, {
        state: { ...prev?.state, ...params.checkpointState, startedCommandId: params.commandId },
        status: 'Running',
      })
      if (!alreadyStarted) {
        validateEvent(params.startedEvent)
        state.events.push(params.startedEvent)
      }
      return { alreadyProcessed: false, startedEmitted: !alreadyStarted }
    },
  }

  return { port, state }
}

describe('CommissionWorker C2 unit behavior', () => {
  it('emits Started, safe ToolCallRecorded events, and validated Completed atomically', async () => {
    const { port, state } = createInMemoryQueue([{}])
    const tools = createFakeTools()
    const modelAdapter: CommissionModelAdapter = {
      analyze: async ({ requestContext, tools: t }) => {
        await t.ReadBrief.execute!({}, { requestContext })
        await t.CheckCapacity.execute!({}, { requestContext })
        return makeValidResult()
      },
    }

    const worker = new CommissionWorker({
      modelAdapter,
      pool: makeFakePool(),
      queue: port,
      tools,
      workerId: 'w1',
      verifyRunInput: async () => undefined,
    })

    const res = await worker.processNextCommand()
    expect(res).toEqual({
      alreadyProcessed: false,
      claimed: true,
      commandId: COMMAND_ID,
      status: 'Completed',
    })

    expect(state.events.map(e => e.type)).toEqual([
      'CommissionAnalysisStarted',
      'CommissionToolCallRecorded',
      'CommissionToolCallRecorded',
      'CommissionAnalysisCompleted',
    ])
    expect(JSON.stringify(state.events.slice(1, 3))).not.toContain('PRIVATE_BRIEF_CONTENT')
    expect(state.checkpoints.get(RUN_ID)?.status).toBe('Completed')
  })

  it('deduplicates replayed commands without duplicating Started or tool-call events', async () => {
    const { port, state } = createInMemoryQueue([{}])
    const tools = createFakeTools()
    const worker = new CommissionWorker({
      pool: makeFakePool(),
      queue: port,
      tools,
      workerId: 'w1',
      modelAdapter: {
        analyze: async ({ requestContext, tools: t }) => {
          await t.ReadBrief.execute!({}, { requestContext })
          return makeValidResult()
        },
      },
      verifyRunInput: async () => undefined,
    })

    expect((await worker.processNextCommand()).alreadyProcessed).toBe(false)
    const eventCountAfterFirst = state.events.length
    expect(eventCountAfterFirst).toBe(3)

    // Replay command delivery
    state.commands[0]!.status = 'Pending'
    state.commands[0]!.attempts = 0
    const replay = await worker.processNextCommand()
    expect(replay).toEqual({
      alreadyProcessed: true,
      claimed: true,
      commandId: COMMAND_ID,
      status: 'Completed',
    })
    expect(state.events).toHaveLength(eventCountAfterFirst)
  })

  it('retries transient ModelUnavailable with exponential backoff and does not duplicate Started', async () => {
    const { port, state } = createInMemoryQueue([{ maxAttempts: 3 }])
    const tools = createFakeTools()
    let callCount = 0

    const worker = new CommissionWorker({
      pool: makeFakePool(),
      queue: port,
      retryBaseDelayMs: 1000,
      retryMaxDelayMs: 10_000,
      tools,
      workerId: 'w1',
      modelAdapter: {
        analyze: async ({ requestContext, tools: t }) => {
          callCount += 1
          await t.ReadBrief.execute!({}, { requestContext })
          if (callCount === 1) {
            throw new ModelUnavailableError('429 rate limited', { retryable: true })
          }
          return makeValidResult()
        },
      },
      verifyRunInput: async () => undefined,
    })

    const first = await worker.processNextCommand()
    expect(first).toEqual({
      claimed: true,
      commandId: COMMAND_ID,
      retryDelayMs: 1000,
      status: 'Retried',
    })
    expect(state.retryDelays).toEqual([1000])
    expect(state.events.map(e => e.type)).toEqual(['CommissionAnalysisStarted'])

    const second = await worker.processNextCommand()
    expect(second).toEqual({
      alreadyProcessed: false,
      claimed: true,
      commandId: COMMAND_ID,
      status: 'Completed',
    })
    expect(state.events.map(e => e.type)).toEqual([
      'CommissionAnalysisStarted',
      'CommissionToolCallRecorded',
      'CommissionAnalysisCompleted',
    ])
  })

  it('emits CommissionAnalysisFailed after exhausting transient retries', async () => {
    const { port, state } = createInMemoryQueue([{ maxAttempts: 3 }])
    const worker = new CommissionWorker({
      pool: makeFakePool(),
      queue: port,
      retryBaseDelayMs: 500,
      retryMaxDelayMs: 5000,
      tools: createFakeTools(),
      workerId: 'w1',
      modelAdapter: {
        analyze: async () => {
          throw new ModelUnavailableError('503 service unavailable', { retryable: true })
        },
      },
      verifyRunInput: async () => undefined,
    })

    expect((await worker.processNextCommand()).status).toBe('Retried')
    expect((await worker.processNextCommand()).status).toBe('Retried')
    expect((await worker.processNextCommand()).status).toBe('Failed')

    expect(state.retryDelays).toEqual([500, 1000])
    expect(state.commands[0]?.status).toBe('DeadLettered')
    const failed = state.events.find(e => e.type === 'CommissionAnalysisFailed')
    expect(failed).toMatchObject({
      type: 'CommissionAnalysisFailed',
      failure: {
        attempts: 3,
        code: 'ModelUnavailable',
        stage: 'Model',
      },
    })
    expect(state.checkpoints.get(RUN_ID)?.status).toBe('Failed')
  })

  it.each([
    ['InputUnavailable', 'Input', new InputUnavailableError('bad input')],
    ['DataUnavailable', 'ReadData', new DataUnavailableError('missing pricing')],
    ['InvalidRecommendation', 'Recommendation', new InvalidRecommendationError('bad output')],
    ['ModelUnavailable', 'Model', new ModelUnavailableError('bad api key', { retryable: false })],
  ] as const)(
    'immediately dead-letters non-retryable %s error without retrying',
    async (expectedCode, expectedStage, error) => {
      const { port, state } = createInMemoryQueue([{ maxAttempts: 3 }])
      const worker = new CommissionWorker({
        pool: makeFakePool(),
        queue: port,
        tools: createFakeTools(),
        workerId: 'w1',
        modelAdapter: {
          analyze: async () => {
            throw error
          },
        },
        verifyRunInput: async () => undefined,
      })

      const res = await worker.processNextCommand()
      expect(res.status).toBe('Failed')
      expect(state.retryDelays).toEqual([])
      expect(state.commands[0]?.status).toBe('DeadLettered')

      const failed = state.events.find(e => e.type === 'CommissionAnalysisFailed')
      expect(failed).toMatchObject({
        type: 'CommissionAnalysisFailed',
        failure: {
          attempts: 1,
          code: expectedCode,
          stage: expectedStage,
        },
      })
    },
  )

  it('records failed tool call alongside CommissionAnalysisFailed on terminal attempt', async () => {
    const { port, state } = createInMemoryQueue([{ maxAttempts: 1 }])
    const brokenRepo: CommissionReadPort = {
      scope: {
        briefVersion: 1,
        commissionId: COMMISSION_ID,
        runId: RUN_ID,
        workspaceId: WORKSPACE_ID,
      },
      readBrief: async () => null,
      readClarificationReply: async () => null,
      readServicePolicy: async () => null,
      readStructuredPricing: async () => null,
      readWorkingHours: async () => null,
      readWorkload: async () => [],
    }
    const tools = createCommissionTools({ createRepository: () => brokenRepo })
    const worker = new CommissionWorker({
      pool: makeFakePool(),
      queue: port,
      tools,
      workerId: 'w1',
      modelAdapter: {
        analyze: async ({ requestContext, tools: t }) => {
          await t.CalculateQuote.execute!(
            { selectedAddOnIds: [], usageRights: 'Personal' },
            { requestContext },
          )
          return makeValidResult()
        },
      },
      verifyRunInput: async () => undefined,
    })

    const res = await worker.processNextCommand()
    expect(res.status).toBe('Failed')
    expect(state.events.map(e => e.type)).toEqual([
      'CommissionAnalysisStarted',
      'CommissionToolCallRecorded',
      'CommissionAnalysisFailed',
    ])
    expect(state.events[1]).toMatchObject({
      type: 'CommissionToolCallRecorded',
      outputSummary: { kind: 'NoResult' },
      status: 'Failed',
    })
  })

  it('returns LeaseLost without emitting events when lease is lost', async () => {
    const { port, state } = createInMemoryQueue([{}])
    const onError = vi.fn()
    port.completeCommandTransaction = async () => {
      throw new LeaseLostError(COMMAND_ID, 'w1')
    }
    const worker = new CommissionWorker({
      pool: makeFakePool(),
      queue: port,
      tools: createFakeTools(),
      workerId: 'w1',
      modelAdapter: {
        analyze: async () => makeValidResult(),
      },
      onError,
      verifyRunInput: async () => undefined,
    })

    const res = await worker.processNextCommand()
    expect(res).toEqual({
      claimed: true,
      commandId: COMMAND_ID,
      status: 'LeaseLost',
    })
    expect(onError).toHaveBeenCalledTimes(1)
    expect(state.events.map(e => e.type)).toEqual(['CommissionAnalysisStarted'])
  })

  it('keeps the worker loop alive after unexpected claim errors and processes subsequent commands', async () => {
    const { port, state } = createInMemoryQueue([{}])
    const originalClaim = port.claimNextCommand
    const controller = new AbortController()
    const onError = vi.fn()
    let claims = 0

    port.claimNextCommand = async options => {
      claims += 1
      if (claims === 1) {
        throw new Error('temporary database disconnect')
      }
      const row = await originalClaim(options)
      if (!row) {
        controller.abort()
      }
      return row
    }

    const worker = new CommissionWorker({
      pollIntervalMs: 5,
      pool: makeFakePool(),
      queue: port,
      tools: createFakeTools(),
      workerId: 'w1',
      modelAdapter: {
        analyze: async () => makeValidResult(),
      },
      onError,
      verifyRunInput: async () => undefined,
    })

    await worker.start(controller.signal)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(state.commands[0]?.status).toBe('Completed')
    expect(state.events.some(e => e.type === 'CommissionAnalysisCompleted')).toBe(true)
  })

  it('preserves valid briefVersion hint when an invalid command payload fails validation', async () => {
    const { port, state } = createInMemoryQueue([
      { payload: { type: 'AnalyzeCommission', briefVersion: 3, schemaVersion: 1 } },
    ])
    const worker = new CommissionWorker({
      modelAdapter: { analyze: async () => makeValidResult() },
      pool: makeFakePool(),
      queue: port,
      tools: createFakeTools(),
      workerId: 'w1',
      verifyRunInput: async () => undefined,
    })

    expect((await worker.processNextCommand()).status).toBe('Failed')
    expect(state.events[0]).toMatchObject({
      type: 'CommissionAnalysisFailed',
      briefVersion: 3,
    })
  })
})
