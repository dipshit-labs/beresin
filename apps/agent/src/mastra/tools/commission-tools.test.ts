import type { CommissionScope } from '../../db/scoped-repository.ts'
import type { CommissionReadPort } from './commission-tools.ts'

import { isValidationError } from '@mastra/core/tools'
import { describe, expect, it, vi } from 'vitest'

import { createCommissionRequestContext } from '../request-context.ts'
import { createCommissionTools } from './commission-tools.ts'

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
