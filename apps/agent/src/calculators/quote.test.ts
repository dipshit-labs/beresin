import type { CalculateQuoteInput } from './quote.ts'

import { describe, expect, it } from 'vitest'

import { WORKSPACE_A } from '../../test/fixtures.ts'
import { calculateQuote, InvalidQuoteInputError } from './quote.ts'

const firstAddOn = WORKSPACE_A.mascotAddOnId
const secondAddOn = '90000000-0000-4000-8000-000000000002'

function quoteFor(overrides: Partial<CalculateQuoteInput>) {
  return calculateQuote({
    availableAddOns: [],
    basePrice: 350000,
    commercialUsageFee: { type: 'fixed', amount: 200000 },
    currency: 'IDR',
    projectedDeliveryDate: '2027-01-11',
    rushFee: null,
    selectedAddOnIds: [],
    usageRights: 'Personal',
    ...overrides,
  })
}

describe('deterministic quote calculator', () => {
  it('matches clear-brief fixture for Personal usage with no add-ons or rush', () => {
    const quote = quoteFor({
      preferredDeadline: '2027-01-11',
      rushFee: { type: 'percentage', basisPoints: 2000 },
    })

    expect(quote).toEqual({
      addOns: [],
      baseAmount: 350000,
      currency: 'IDR',
      rushFeeAmount: 0,
      totalAmount: 350000,
      usageRightsAmount: 0,
    })
  })

  it('matches ambiguous-commercial-overlap fixture: commercial % + add-on + rush % on basePrice only', () => {
    const quote = quoteFor({
      availableAddOns: [{ id: firstAddOn, label: 'Format media sosial', price: 150000 }],
      basePrice: 800000,
      commercialUsageFee: { type: 'percentage', basisPoints: 3000 },
      preferredDeadline: '2027-01-15',
      projectedDeliveryDate: '2027-01-19',
      rushFee: { type: 'percentage', basisPoints: 2000 },
      selectedAddOnIds: [firstAddOn],
      usageRights: 'Commercial',
    })

    expect(quote).toEqual({
      baseAmount: 800000,
      currency: 'IDR',
      rushFeeAmount: 160000,
      totalAmount: 1350000,
      usageRightsAmount: 240000,
      addOns: [
        {
          id: firstAddOn,
          amount: 150000,
          label: 'Format media sosial',
        },
      ],
    })
  })

  it('supports fixed commercial usage and fixed rush fees', () => {
    const quote = quoteFor({
      basePrice: 1200000,
      commercialUsageFee: { type: 'fixed', amount: 400000 },
      preferredDeadline: '2027-01-08',
      projectedDeliveryDate: '2027-01-12',
      rushFee: { type: 'fixed', amount: 250000 },
      usageRights: 'Commercial',
    })

    expect(quote.usageRightsAmount).toBe(400000)
    expect(quote.rushFeeAmount).toBe(250000)
    expect(quote.totalAmount).toBe(1850000)
  })

  it('rounds exact halves up per catalog Fee specification (5 at 1000 bps = 1)', () => {
    const quote = quoteFor({
      basePrice: 5,
      commercialUsageFee: { type: 'percentage', basisPoints: 1000 },
      projectedDeliveryDate: '2027-01-12',
      usageRights: 'Commercial',
    })

    expect(quote.usageRightsAmount).toBe(1)
    expect(quote.rushFeeAmount).toBe(0)
    expect(quote.totalAmount).toBe(6)
  })

  it('returns zero rush fee when rush is disabled or deadline does not precede projection', () => {
    const base = {
      basePrice: 500000,
      commercialUsageFee: { type: 'fixed', amount: 100000 },
      projectedDeliveryDate: '2027-01-12',
    } as const
    const disabled = quoteFor({ ...base, preferredDeadline: '2027-01-06' })
    expect(disabled.rushFeeAmount).toBe(0)

    const onTime = quoteFor({
      ...base,
      preferredDeadline: '2027-01-12',
      rushFee: { type: 'fixed', amount: 200000 },
    })
    expect(onTime.rushFeeAmount).toBe(0)
  })

  it('sets usageRightsAmount and totalAmount to null when usage rights are Unknown', () => {
    const quote = quoteFor({
      availableAddOns: [{ id: firstAddOn, label: 'Extra', price: 100000 }],
      basePrice: 800000,
      commercialUsageFee: { type: 'percentage', basisPoints: 3000 },
      preferredDeadline: '2027-01-10',
      projectedDeliveryDate: '2027-01-15',
      rushFee: { type: 'fixed', amount: 150000 },
      selectedAddOnIds: [firstAddOn],
      usageRights: 'Unknown',
    })

    expect(quote.usageRightsAmount).toBeNull()
    expect(quote.totalAmount).toBeNull()
    expect(quote.rushFeeAmount).toBe(150000)
  })

  it('rejects unknown add-on IDs and deduplicates repeated add-on IDs in catalog order', () => {
    expect(() =>
      quoteFor({
        selectedAddOnIds: ['90000000-0000-4000-8000-000000000099'],
      }),
    ).toThrow(InvalidQuoteInputError)

    const quote = quoteFor({
      selectedAddOnIds: [secondAddOn, firstAddOn, secondAddOn],
      availableAddOns: [
        { id: firstAddOn, label: 'First', price: 50000 },
        { id: secondAddOn, label: 'Second', price: 75000 },
      ],
    })

    expect(quote.addOns.map(a => a.id)).toEqual([firstAddOn, secondAddOn])
    expect(quote.totalAmount).toBe(475000)
  })
})
