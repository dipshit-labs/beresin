import type { CommissionScope } from '../../db/scoped-repository.ts'
import type { CommissionReadPort } from './commission-tools.ts'

import { isValidationError } from '@mastra/core/tools'
import { setImmediate } from 'node:timers/promises'
import { describe, expect, it, vi } from 'vitest'

import { validateEvent } from '../../contracts/messages.ts'
import { createStubCommissionModelAdapter } from '../agents/model-adapter/stub-adapter.ts'
import { createCommissionRequestContext } from '../request-context.ts'
import { createCommissionTools } from './commission-tools.ts'
import {
  createToolCallCollector,
  runWithToolCallObserver,
  toToolCallRecordedEvent,
} from './tool-call-recorder.ts'

const SCOPE: CommissionScope = {
  briefVersion: 1,
  commissionId: '20000000-0000-4000-8000-000000000001',
  runId: '30000000-0000-4000-8000-000000000001',
  workspaceId: '10000000-0000-4000-8000-000000000001',
}
const BOUND_SCOPE = {
  ...SCOPE,
  clarificationId: '60000000-0000-4000-8000-000000000001',
  replyRevision: 1,
}

const REFERENCE_TIME = new Date('2027-01-04T02:00:00Z')

function createFakeRepo(scope: CommissionScope): CommissionReadPort {
  return {
    readBrief: async () => ({
      answers: [],
      attachments: [],
      budgetAmount: 400000,
      budgetCurrency: 'IDR',
      clientName: 'Dina Maharani',
      commissionId: scope.commissionId,
      description: 'Ilustrasi setengah badan untuk avatar pribadi.',
      preferredDeadline: '2027-01-11',
      serviceTitle: 'Ilustrasi Avatar Karakter',
      submittedAt: '2027-01-04T02:00:00.000Z',
      version: 1,
      workspaceId: scope.workspaceId,
    }),
    readClarificationReply: async () => null,
    readServicePolicy: async () => ({
      defaultMilestoneLabels: ['Sketsa', 'Pewarnaan', 'Penyerahan'],
      extraRevisionPrice: 75000,
      includedRevisions: 2,
      policySource: 'workspaceDefault',
      terms: 'Biaya tersembunyi Rp 999.999 tidak boleh dihitung dari teks kebijakan.',
    }),
    readStructuredPricing: async () => ({
      basePrice: 350000,
      commercialUsageFee: { type: 'fixed', amount: 200000 },
      currency: 'IDR',
      estimatedTurnaroundDays: 5,
      rushFee: { type: 'percentage', basisPoints: 2000 },
      addOns: [
        {
          id: '90000000-0000-4000-8000-000000000000',
          label: 'Latar ilustrasi detail',
          price: 120000,
        },
      ],
    }),
    readWorkingHours: async () => ({
      calendarExceptions: [],
      capacitySoftLimit: 2,
      timeZone: 'Asia/Jakarta',
      workingHours: [
        { dayOfWeek: 'monday', endTime: '17:00', startTime: '09:00' },
        { dayOfWeek: 'tuesday', endTime: '17:00', startTime: '09:00' },
        { dayOfWeek: 'wednesday', endTime: '17:00', startTime: '09:00' },
        { dayOfWeek: 'thursday', endTime: '17:00', startTime: '09:00' },
        { dayOfWeek: 'friday', endTime: '17:00', startTime: '09:00' },
      ],
    }),
    readWorkload: async () => [
      {
        commissionId: '20000000-0000-4000-8000-000000000001',
        endDate: '2027-01-11',
        kind: 'Hold',
        startDate: '2027-01-04',
      },
      {
        commissionId: '20000000-0000-4000-8000-000000000011',
        endDate: '2027-01-11',
        kind: 'Project',
        startDate: '2027-01-04',
      },
    ],
  }
}

describe('scoped Mastra reads', () => {
  it('rejects arbitrary SQL and model-supplied entity IDs before accessing data', async () => {
    const createRepository = vi.fn(createFakeRepo)
    const tools = createCommissionTools({ createRepository })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)
    for (const tool of Object.values(tools)) {
      for (const input of [
        { commissionId: SCOPE.commissionId },
        { workspaceId: SCOPE.workspaceId },
        { serviceId: 'untrusted-service' },
        { sql: 'SELECT * FROM designers' },
      ]) {
        expect(isValidationError(await tool.execute!(input as never, { requestContext }))).toBe(
          true,
        )
      }
      expect(isValidationError(await tool.execute!({}))).toBe(true)
    }
    expect(createRepository).not.toHaveBeenCalled()

    expect(await tools.ReadBrief.execute!({}, { requestContext })).toMatchObject({
      commissionId: SCOPE.commissionId,
      workspaceId: SCOPE.workspaceId,
    })
    expect(createRepository).toHaveBeenCalledExactlyOnceWith(SCOPE)
  })

  it('prices fixed and rush fees without treating policy prose as a charge and excludes its own Hold', async () => {
    const repo = createFakeRepo(SCOPE)
    const readBrief = repo.readBrief
    repo.readBrief = async () => ({ ...(await readBrief())!, preferredDeadline: '2027-01-08' })
    const outcome = await createStubCommissionModelAdapter({
      overridesByCommissionId: {
        [SCOPE.commissionId]: {
          selectedAddOnIds: ['90000000-0000-4000-8000-000000000000'],
          usageRights: 'Commercial',
        },
      },
    }).analyze({
      referenceTime: REFERENCE_TIME,
      requestContext: createCommissionRequestContext(SCOPE, REFERENCE_TIME),
      scope: SCOPE,
      tools: createCommissionTools({ createRepository: () => repo }),
    })
    expect(outcome.kind).toBe('Completed')
    if (outcome.kind !== 'Completed') return
    const { result } = outcome
    expect(result.quote).toEqual({
      baseAmount: 350000,
      currency: 'IDR',
      rushFeeAmount: 70000,
      totalAmount: 740000,
      usageRightsAmount: 200000,
      addOns: [
        {
          id: '90000000-0000-4000-8000-000000000000',
          amount: 120000,
          label: 'Latar ilustrasi detail',
        },
      ],
    })
    expect(result.schedule).toEqual({
      earliestFeasibleDeliveryDate: '2027-01-11',
      preferredDeadline: '2027-01-08',
      projectedDeliveryDate: '2027-01-11',
      proposedDeliveryDate: '2027-01-08',
      proposedStartDate: '2027-01-04',
      referenceDate: '2027-01-04',
      turnaroundWorkingDays: 5,
      capacity: {
        exceedsSoftLimit: false,
        softLimit: 2,
        overlappingCommitments: [
          { endDate: '2027-01-11', kind: 'Project', startDate: '2027-01-04' },
        ],
      },
    })
  })
})

describe('tool-call recording', () => {
  it('emits allowlisted summaries without any Brief, reply, attachment, client or policy content', async () => {
    const repo = createFakeRepo(SCOPE)
    const readBrief = repo.readBrief
    repo.readBrief = async () => ({
      ...(await readBrief())!,
      description: 'PRIVATE_BRIEF_SECRET_TEXT',
      attachments: [
        {
          contentType: 'image/png',
          fileId: '70000000-0000-4000-8000-000000000001',
          fileName: 'secret-reference-sketch.png',
          position: 0,
          sizeBytes: 123_456,
        },
      ],
    })
    repo.readClarificationReply = async () => ({
      answeredAt: '2027-01-05T03:00:00.000Z',
      answers: [{ answer: 'PRIVATE_ANSWER_TEXT', questionId: 'q1' }],
      clarificationId: BOUND_SCOPE.clarificationId,
      questions: [{ question: 'Usage?', questionId: 'q1', topic: 'UsageRights' }],
      replyRevision: BOUND_SCOPE.replyRevision,
      status: 'Answered',
    })
    const tools = createCommissionTools({ createRepository: () => repo })
    const requestContext = createCommissionRequestContext(BOUND_SCOPE, REFERENCE_TIME)
    const collector = createToolCallCollector()
    await runWithToolCallObserver(collector, async () => {
      for (const tool of Object.values(tools)) await tool.execute!({}, { requestContext })
    })
    const records = collector.getRecords()
    expect(records.map(r => [r.toolName, r.inputSummary.kind, r.outputSummary, r.status])).toEqual([
      ['ReadBrief', 'BriefRevision', { kind: 'BriefMetadata', recordCount: 1 }, 'Succeeded'],
      [
        'ReadClarificationReply',
        'ClarificationRevision',
        { kind: 'ReplyMetadata', recordCount: 1 },
        'Succeeded',
      ],
      [
        'ReadServicePolicy',
        'ServiceRules',
        { kind: 'PolicyMetadata', recordCount: 3 },
        'Succeeded',
      ],
      [
        'ReadStructuredPricing',
        'ServiceRules',
        { kind: 'PricingRules', recordCount: 1 },
        'Succeeded',
      ],
      ['ReadWorkingHours', 'ScheduleWindow', { kind: 'WorkingHours', recordCount: 5 }, 'Succeeded'],
      [
        'ReadWorkload',
        'ScheduleWindow',
        { kind: 'ActiveCommitments', recordCount: 2 },
        'Succeeded',
      ],
    ])
    const serialized = JSON.stringify(records)
    for (const forbidden of [
      'PRIVATE_BRIEF_SECRET_TEXT',
      'PRIVATE_ANSWER_TEXT',
      'Dina Maharani',
      'secret-reference-sketch.png',
      'Biaya tersembunyi',
    ]) {
      expect(serialized).not.toContain(forbidden)
    }
    for (const record of records) {
      expect(record.durationMs).toBeGreaterThanOrEqual(0)
      validateEvent(
        toToolCallRecordedEvent(record, {
          briefVersion: SCOPE.briefVersion,
          commandId: '40000000-0000-4000-8000-000000000001',
          commandType: 'AnalyzeCommission',
          commissionId: SCOPE.commissionId,
          eventId: '50000000-0000-4000-8000-000000000099',
          runId: SCOPE.runId,
          workspaceId: SCOPE.workspaceId,
        }),
      )
    }
  })

  it('distinguishes a valid null read from input and output validation failures', async () => {
    const repo = createFakeRepo(SCOPE)
    const readPolicy = repo.readServicePolicy
    repo.readServicePolicy = async () => ({ ...(await readPolicy())!, includedRevisions: -1 })
    const tools = createCommissionTools({ createRepository: () => repo })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)
    const collector = createToolCallCollector()
    await runWithToolCallObserver(collector, async () => {
      expect(await tools.ReadClarificationReply.execute!({}, { requestContext })).toBeNull()
      expect(
        isValidationError(await tools.ReadServicePolicy.execute!({}, { requestContext })),
      ).toBe(true)
      expect(isValidationError(await tools.ReadBrief.execute!({}))).toBe(true)
    })
    expect(collector.getRecords().map(r => [r.toolName, r.status, r.outputSummary.kind])).toEqual([
      ['ReadClarificationReply', 'Succeeded', 'NoResult'],
      ['ReadServicePolicy', 'Failed', 'NoResult'],
      ['ReadBrief', 'Failed', 'NoResult'],
    ])
  })

  it('waits for a pending sibling to record before the attempt rejection reaches the worker', async () => {
    const sibling = Promise.withResolvers<null>()
    const repo = createFakeRepo(BOUND_SCOPE)
    const failure = new Error('repository unavailable')
    repo.readServicePolicy = async () => {
      throw failure
    }
    repo.readClarificationReply = () => sibling.promise
    const tools = createCommissionTools({ createRepository: () => repo })
    const requestContext = createCommissionRequestContext(BOUND_SCOPE, REFERENCE_TIME)
    const collector = createToolCallCollector()
    const run = runWithToolCallObserver(collector, () =>
      Promise.all([
        tools.ReadServicePolicy.execute!({}, { requestContext }),
        tools.ReadClarificationReply.execute!({}, { requestContext }),
      ]),
    ).catch(error => ({ error, records: collector.getRecords() }))

    await setImmediate()
    sibling.resolve(null)
    expect(await run).toMatchObject({
      error: failure,
      records: [
        { outputSummary: { kind: 'NoResult' }, status: 'Failed', toolName: 'ReadServicePolicy' },
        {
          outputSummary: { kind: 'NoResult' },
          status: 'Succeeded',
          toolName: 'ReadClarificationReply',
        },
      ],
    })
  })

  it('isolates simultaneous attempts even when they use the same tools', async () => {
    const tools = createCommissionTools({ createRepository: createFakeRepo })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)
    const collectorA = createToolCallCollector()
    const collectorB = createToolCallCollector()
    await Promise.all([
      runWithToolCallObserver(collectorA, () => tools.ReadBrief.execute!({}, { requestContext })),
      runWithToolCallObserver(collectorB, () =>
        tools.ReadServicePolicy.execute!({}, { requestContext }),
      ),
    ])
    expect(collectorA.getRecords().map(r => r.toolName)).toEqual(['ReadBrief'])
    expect(collectorB.getRecords().map(r => r.toolName)).toEqual(['ReadServicePolicy'])
  })
})
