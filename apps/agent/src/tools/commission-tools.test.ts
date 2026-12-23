import type { CommissionReadPort } from './commission-tools.ts'

import { describe, expect, it } from 'vitest'

import { createCommissionTools } from './commission-tools.ts'

function createFakeRepo(): CommissionReadPort {
  return {
    scope: {
      briefVersion: 1,
      commissionId: '20000000-0000-4000-8000-000000000001',
      runId: '30000000-0000-4000-8000-000000000001',
      workspaceId: '10000000-0000-4000-8000-000000000001',
    },
    readBrief: async () => ({
      answers: [],
      attachments: [],
      budgetAmount: 400000,
      budgetCurrency: 'IDR',
      clientName: 'Dina Maharani',
      commissionId: '20000000-0000-4000-8000-000000000001',
      description: 'Ilustrasi setengah badan untuk avatar pribadi.',
      preferredDeadline: '2027-01-11',
      serviceTitle: 'Ilustrasi Avatar Karakter',
      submittedAt: '2027-01-04T02:00:00.000Z',
      version: 1,
      workspaceId: '10000000-0000-4000-8000-000000000001',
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

async function isValidInput(
  schema: { '~standard': { validate: (value: unknown) => unknown } } | undefined,
  value: unknown,
): Promise<boolean> {
  if (!schema) return false
  const result = (await schema['~standard'].validate(value)) as { issues?: unknown[] }
  return !result.issues || result.issues.length === 0
}

describe('commission Mastra tools security and determinism', () => {
  it('rejects arbitrary SQL and model-supplied entity IDs on every tool input schema', async () => {
    const tools = createCommissionTools({
      referenceTime: new Date('2027-01-04T02:00:00Z'),
      repo: createFakeRepo(),
    })

    const readOnlyTools = [
      tools.ReadBrief,
      tools.ReadClarificationReply,
      tools.ReadServicePolicy,
      tools.ReadStructuredPricing,
      tools.ReadWorkingHours,
      tools.ReadWorkload,
    ]

    for (const tool of readOnlyTools) {
      expect(await isValidInput(tool.inputSchema, {})).toBe(true)
      expect(
        await isValidInput(tool.inputSchema, {
          commissionId: '20000000-0000-4000-8000-000000000099',
        }),
      ).toBe(false)
      expect(
        await isValidInput(tool.inputSchema, {
          workspaceId: '10000000-0000-4000-8000-000000000099',
        }),
      ).toBe(false)
      expect(
        await isValidInput(tool.inputSchema, {
          serviceId: '11000000-0000-4000-8000-000000000099',
        }),
      ).toBe(false)
      expect(await isValidInput(tool.inputSchema, { sql: 'SELECT * FROM designers' })).toBe(false)
    }

    expect(
      await isValidInput(tools.CalculateQuote.inputSchema, {
        basePrice: 1,
        selectedAddOnIds: [],
        usageRights: 'Personal',
      }),
    ).toBe(false)
    expect(
      await isValidInput(tools.CalculateQuote.inputSchema, {
        commissionId: '20000000-0000-4000-8000-000000000099',
        selectedAddOnIds: [],
        usageRights: 'Personal',
      }),
    ).toBe(false)
    expect(
      await isValidInput(tools.CheckCapacity.inputSchema, {
        workspaceId: '10000000-0000-4000-8000-000000000099',
      }),
    ).toBe(false)
    expect(
      await isValidInput(tools.CheckCapacity.inputSchema, {
        sql: 'SELECT * FROM holds',
      }),
    ).toBe(false)
  })

  it('computes CalculateQuote and CheckCapacity strictly from repository data', async () => {
    const tools = createCommissionTools({
      referenceTime: new Date('2027-01-04T02:00:00Z'),
      repo: createFakeRepo(),
    })

    const quote = await tools.CalculateQuote.execute!(
      {
        preferredDeadline: '2027-01-08',
        selectedAddOnIds: ['90000000-0000-4000-8000-000000000000'],
        usageRights: 'Commercial',
      },
      {} as never,
    )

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
      {} as never,
    )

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
  })
})
