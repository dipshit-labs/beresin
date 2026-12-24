import type { CommissionScope } from '../../db/scoped-repository.ts'
import type { CommissionReadPort } from './commission-tools.ts'
import type { RecordedToolCall } from './tool-call-recorder.ts'

import { isValidationError } from '@mastra/core/tools'
import { describe, expect, it, vi } from 'vitest'

import { validateEvent } from '../../contracts/messages.ts'
import { DataUnavailableError } from '../../errors.ts'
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

const REFERENCE_TIME = new Date('2027-01-04T02:00:00Z')

function createFakeRepo(scope: CommissionScope): CommissionReadPort {
  return {
    scope,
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

describe('commission Mastra tools security and determinism', () => {
  it('rejects arbitrary SQL and model-supplied entity IDs before calling the repository', async () => {
    const createRepository = vi.fn((scope: CommissionScope) => createFakeRepo(scope))
    const tools = createCommissionTools({ createRepository })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)

    const readOnlyTools = [
      tools.ReadBrief,
      tools.ReadClarificationReply,
      tools.ReadServicePolicy,
      tools.ReadStructuredPricing,
      tools.ReadWorkingHours,
      tools.ReadWorkload,
    ]

    for (const tool of readOnlyTools) {
      const forbiddenInputs = [
        { commissionId: '20000000-0000-4000-8000-000000000099' },
        { workspaceId: '10000000-0000-4000-8000-000000000099' },
        { serviceId: '11000000-0000-4000-8000-000000000099' },
        { sql: 'SELECT * FROM designers' },
      ]
      for (const badInput of forbiddenInputs) {
        const res = await tool.execute!(badInput as never, { requestContext })
        expect(isValidationError(res)).toBe(true)
      }
    }

    const quoteBadInputs = [
      { basePrice: 1, selectedAddOnIds: [], usageRights: 'Personal' },
      {
        commissionId: '20000000-0000-4000-8000-000000000099',
        selectedAddOnIds: [],
        usageRights: 'Personal',
      },
    ]
    for (const badInput of quoteBadInputs) {
      const res = await tools.CalculateQuote.execute!(badInput as never, { requestContext })
      expect(isValidationError(res)).toBe(true)
    }

    const capacityBadInputs = [
      { workspaceId: '10000000-0000-4000-8000-000000000099' },
      { sql: 'SELECT * FROM holds' },
    ]
    for (const badInput of capacityBadInputs) {
      const res = await tools.CheckCapacity.execute!(badInput as never, { requestContext })
      expect(isValidationError(res)).toBe(true)
    }

    expect(createRepository).not.toHaveBeenCalled()
  })

  it('returns a validation error when RequestContext is missing', async () => {
    const createRepository = vi.fn((scope: CommissionScope) => createFakeRepo(scope))
    const tools = createCommissionTools({ createRepository })

    const res = await tools.ReadBrief.execute!({})
    expect(isValidationError(res)).toBe(true)
    expect(createRepository).not.toHaveBeenCalled()
  })

  it('computes CalculateQuote and CheckCapacity strictly from repository data and validates outputs', async () => {
    const createRepository = vi.fn((scope: CommissionScope) => createFakeRepo(scope))
    const tools = createCommissionTools({ createRepository })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)

    const quote = await tools.CalculateQuote.execute!(
      {
        preferredDeadline: '2027-01-08',
        selectedAddOnIds: ['90000000-0000-4000-8000-000000000000'],
        usageRights: 'Commercial',
      },
      { requestContext },
    )

    expect(isValidationError(quote)).toBe(false)
    // 350000 base + 120000 add-on + 200000 commercial fixed + 70000 rush (20% of 350000)
    // Free-text policyTerms Rp 999.999 is completely ignored.
    expect(quote).toEqual({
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

    const capacity = await tools.CheckCapacity.execute!(
      { preferredDeadline: '2027-01-11' },
      { requestContext },
    )

    expect(isValidationError(capacity)).toBe(false)
    // Excludes the Commission's own Hold; counts only the other active Project.
    expect(capacity).toEqual({
      earliestFeasibleDeliveryDate: '2027-01-11',
      preferredDeadline: '2027-01-11',
      projectedDeliveryDate: '2027-01-11',
      proposedDeliveryDate: '2027-01-11',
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

    const brief = await tools.ReadBrief.execute!({}, { requestContext })
    expect(isValidationError(brief)).toBe(false)
    expect(createRepository).toHaveBeenCalledWith(SCOPE)
  })
})

describe('tool-call recording and safe summaries', () => {
  it('records schema-valid safe summaries for all 8 tools without leaking raw content', async () => {
    const richRepo = (scope: CommissionScope): CommissionReadPort => {
      const base = createFakeRepo(scope)
      return {
        ...base,
        readBrief: async () => ({
          ...(await base.readBrief())!,
          description: 'PRIVATE_BRIEF_SECRET_TEXT',
          attachments: [
            {
              contentType: 'image/png',
              fileId: '70000000-0000-4000-8000-000000000001',
              fileName: 'secret-reference-sketch.png',
              position: 0,
              sizeBytes: 123_456,
            },
            {
              contentType: 'application/pdf',
              fileId: '70000000-0000-4000-8000-000000000002',
              fileName: 'brand-guidelines.pdf',
              position: 1,
              sizeBytes: 654_321,
            },
          ],
        }),
        readClarificationReply: async () => ({
          answeredAt: '2027-01-05T03:00:00.000Z',
          answers: [{ answer: 'PRIVATE_ANSWER_TEXT', questionId: 'q1' }],
          clarificationId: '60000000-0000-4000-8000-000000000001',
          questions: [{ question: 'Usage?', questionId: 'q1', topic: 'UsageRights' }],
          replyRevision: 1,
          status: 'Answered',
        }),
        readWorkload: async () => [
          {
            commissionId: '20000000-0000-4000-8000-000000000011',
            endDate: '2027-01-11',
            kind: 'Project',
            startDate: '2027-01-04',
          },
          {
            commissionId: '20000000-0000-4000-8000-000000000012',
            endDate: '2027-01-12',
            kind: 'Project',
            startDate: '2027-01-04',
          },
          {
            commissionId: '20000000-0000-4000-8000-000000000013',
            endDate: '2027-01-13',
            kind: 'Hold',
            startDate: '2027-01-04',
          },
        ],
      }
    }

    let nextClock = 100
    let seq = 0
    const tools = createCommissionTools({
      createRepository: richRepo,
      clockMs: () => {
        nextClock += 12
        return nextClock
      },
      idGenerator: () => {
        seq += 1
        return `80000000-0000-4000-8000-${String(seq).padStart(12, '0')}`
      },
      now: () => new Date('2027-01-05T03:00:00Z'),
    })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)
    const collector = createToolCallCollector()

    await runWithToolCallObserver(collector, async () => {
      await tools.ReadBrief.execute!({}, { requestContext })
      await tools.ReadClarificationReply.execute!({}, { requestContext })
      await tools.ReadServicePolicy.execute!({}, { requestContext })
      await tools.ReadStructuredPricing.execute!({}, { requestContext })
      await tools.ReadWorkingHours.execute!({}, { requestContext })
      await tools.ReadWorkload.execute!({}, { requestContext })
      await tools.CalculateQuote.execute!(
        {
          preferredDeadline: '2027-01-08',
          selectedAddOnIds: ['90000000-0000-4000-8000-000000000000'],
          usageRights: 'Unknown',
        },
        { requestContext },
      )
      await tools.CheckCapacity.execute!({ preferredDeadline: '2027-01-08' }, { requestContext })
    })

    const records = collector.getRecords()
    expect(records).toHaveLength(8)

    expect(
      records.map(r => ({
        inputSummary: r.inputSummary,
        outputSummary: r.outputSummary,
        status: r.status,
        toolName: r.toolName,
        warningCodes: r.warningCodes,
      })),
    ).toEqual([
      {
        inputSummary: { kind: 'BriefRevision' },
        outputSummary: { kind: 'BriefMetadata', recordCount: 2 },
        status: 'Succeeded',
        toolName: 'ReadBrief',
        warningCodes: [],
      },
      {
        inputSummary: { kind: 'ClarificationRevision' },
        outputSummary: { kind: 'ReplyMetadata', recordCount: 1 },
        status: 'Succeeded',
        toolName: 'ReadClarificationReply',
        warningCodes: [],
      },
      {
        inputSummary: { kind: 'ServiceRules' },
        outputSummary: { kind: 'PolicyMetadata', recordCount: 3 },
        status: 'Succeeded',
        toolName: 'ReadServicePolicy',
        warningCodes: [],
      },
      {
        inputSummary: { kind: 'ServiceRules' },
        outputSummary: { kind: 'PricingRules', recordCount: 1 },
        status: 'Succeeded',
        toolName: 'ReadStructuredPricing',
        warningCodes: [],
      },
      {
        inputSummary: { kind: 'ScheduleWindow' },
        outputSummary: { kind: 'WorkingHours', recordCount: 5 },
        status: 'Succeeded',
        toolName: 'ReadWorkingHours',
        warningCodes: [],
      },
      {
        inputSummary: { kind: 'ScheduleWindow' },
        outputSummary: { kind: 'ActiveCommitments', recordCount: 3 },
        status: 'Succeeded',
        toolName: 'ReadWorkload',
        warningCodes: [],
      },
      {
        inputSummary: { kind: 'QuoteInputs' },
        outputSummary: { kind: 'QuoteBreakdown', recordCount: 1 },
        status: 'Succeeded',
        toolName: 'CalculateQuote',
        warningCodes: ['RushDeadline', 'BriefGap'],
      },
      {
        inputSummary: { kind: 'ScheduleWindow' },
        outputSummary: { kind: 'OverlappingCommitments', recordCount: 3 },
        status: 'Succeeded',
        toolName: 'CheckCapacity',
        warningCodes: ['CapacityExceeded', 'RushDeadline'],
      },
    ])

    const serialized = JSON.stringify(records)
    for (const forbidden of [
      'PRIVATE_BRIEF_SECRET_TEXT',
      'PRIVATE_ANSWER_TEXT',
      'Dina Maharani',
      'secret-reference-sketch.png',
      'brand-guidelines.pdf',
      'Biaya tersembunyi',
    ]) {
      expect(serialized).not.toContain(forbidden)
    }

    for (const record of records) {
      expect(record.durationMs).toBeGreaterThanOrEqual(0)
      const event = toToolCallRecordedEvent(record, {
        briefVersion: SCOPE.briefVersion,
        commandId: '40000000-0000-4000-8000-000000000001',
        commandType: 'AnalyzeCommission',
        commissionId: SCOPE.commissionId,
        eventId: '50000000-0000-4000-8000-000000000099',
        runId: SCOPE.runId,
        workspaceId: SCOPE.workspaceId,
      })
      expect(validateEvent(event).type).toBe('CommissionToolCallRecorded')
    }
  })

  it('records NoResult when nullable read tools return null', async () => {
    const nullRepo = (scope: CommissionScope): CommissionReadPort => ({
      ...createFakeRepo(scope),
      readBrief: async () => null,
      readClarificationReply: async () => null,
      readServicePolicy: async () => null,
      readStructuredPricing: async () => null,
      readWorkingHours: async () => null,
    })

    const tools = createCommissionTools({ createRepository: nullRepo })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)
    const collector = createToolCallCollector()

    await runWithToolCallObserver(collector, async () => {
      await tools.ReadBrief.execute!({}, { requestContext })
      await tools.ReadClarificationReply.execute!({}, { requestContext })
      await tools.ReadServicePolicy.execute!({}, { requestContext })
      await tools.ReadStructuredPricing.execute!({}, { requestContext })
      await tools.ReadWorkingHours.execute!({}, { requestContext })
    })

    for (const record of collector.getRecords()) {
      expect(record.status).toBe('Succeeded')
      expect(record.outputSummary).toEqual({ kind: 'NoResult' })
      expect(record.warningCodes).toEqual([])
    }
  })

  it('records Failed with NoResult and throws DataUnavailableError when pricing is missing', async () => {
    const missingPricingRepo = (scope: CommissionScope): CommissionReadPort => ({
      ...createFakeRepo(scope),
      readStructuredPricing: async () => null,
    })

    const tools = createCommissionTools({ createRepository: missingPricingRepo })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)
    const collector = createToolCallCollector()

    await expect(
      runWithToolCallObserver(collector, () =>
        tools.CalculateQuote.execute!(
          { selectedAddOnIds: [], usageRights: 'Personal' },
          { requestContext },
        ),
      ),
    ).rejects.toBeInstanceOf(DataUnavailableError)

    expect(collector.getRecords()).toHaveLength(1)
    expect(collector.getRecords()[0]).toMatchObject({
      inputSummary: { kind: 'QuoteInputs' },
      outputSummary: { kind: 'NoResult' },
      status: 'Failed',
      toolName: 'CalculateQuote',
      warningCodes: [],
    })
  })

  it('isolates concurrent tool-call observers via AsyncLocalStorage and invokes nested observers', async () => {
    const tools = createCommissionTools({ createRepository: createFakeRepo })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)
    const collectorA = createToolCallCollector()
    const collectorB = createToolCallCollector()
    const nestedCalls: RecordedToolCall[] = []

    await Promise.all([
      runWithToolCallObserver(collectorA, async () => {
        await runWithToolCallObserver({ onToolCall: call => nestedCalls.push(call) }, async () => {
          await tools.ReadBrief.execute!({}, { requestContext })
        })
      }),
      runWithToolCallObserver(collectorB, async () => {
        await tools.ReadServicePolicy.execute!({}, { requestContext })
      }),
    ])

    expect(collectorA.getRecords().map(r => r.toolName)).toEqual(['ReadBrief'])
    expect(nestedCalls.map(r => r.toolName)).toEqual(['ReadBrief'])
    expect(collectorB.getRecords().map(r => r.toolName)).toEqual(['ReadServicePolicy'])
  })
})
