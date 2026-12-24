import { describe, expect, it } from 'vitest'

import { calculateQuote, InvalidQuoteInputError } from './quote.ts'

describe('deterministic quote calculator', () => {
  it('matches clear-brief fixture for Personal usage with no add-ons or rush', () => {
    const quote = calculateQuote({
      availableAddOns: [],
      basePrice: 350000,
      commercialUsageFee: { type: 'fixed', amount: 200000 },
      currency: 'IDR',
      preferredDeadline: '2027-01-11',
      projectedDeliveryDate: '2027-01-11',
      rushFee: { type: 'percentage', basisPoints: 2000 },
      selectedAddOnIds: [],
      usageRights: 'Personal',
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
    const quote = calculateQuote({
      basePrice: 800000,
      commercialUsageFee: { type: 'percentage', basisPoints: 3000 },
      currency: 'IDR',
      preferredDeadline: '2027-01-15',
      projectedDeliveryDate: '2027-01-19',
      rushFee: { type: 'percentage', basisPoints: 2000 },
      selectedAddOnIds: ['90000000-0000-4000-8000-000000000001'],
      usageRights: 'Commercial',
      availableAddOns: [
        {
          id: '90000000-0000-4000-8000-000000000001',
          label: 'Format media sosial',
          price: 150000,
        },
      ],
    })

    expect(quote).toEqual({
      baseAmount: 800000,
      currency: 'IDR',
      rushFeeAmount: 160000,
      totalAmount: 1350000,
      usageRightsAmount: 240000,
      addOns: [
        {
          id: '90000000-0000-4000-8000-000000000001',
          amount: 150000,
          label: 'Format media sosial',
        },
      ],
    })
  })

  it('supports fixed commercial usage and fixed rush fees', () => {
    const quote = calculateQuote({
      availableAddOns: [],
      basePrice: 1200000,
      commercialUsageFee: { type: 'fixed', amount: 400000 },
      currency: 'IDR',
      preferredDeadline: '2027-01-08',
      projectedDeliveryDate: '2027-01-12',
      rushFee: { type: 'fixed', amount: 250000 },
      selectedAddOnIds: [],
      usageRights: 'Commercial',
    })

    expect(quote.usageRightsAmount).toBe(400000)
    expect(quote.rushFeeAmount).toBe(250000)
    expect(quote.totalAmount).toBe(1850000)
  })

  it('rounds exact halves up per catalog Fee specification (5 at 1000 bps = 1)', () => {
    const quote = calculateQuote({
      availableAddOns: [],
      basePrice: 5,
      commercialUsageFee: { type: 'percentage', basisPoints: 1000 },
      currency: 'IDR',
      projectedDeliveryDate: '2027-01-12',
      rushFee: null,
      selectedAddOnIds: [],
      usageRights: 'Commercial',
    })

    expect(quote.usageRightsAmount).toBe(1)
    expect(quote.rushFeeAmount).toBe(0)
    expect(quote.totalAmount).toBe(6)
  })

  it('returns zero rush fee when rush is disabled or deadline does not precede projection', () => {
    const disabled = calculateQuote({
      availableAddOns: [],
      basePrice: 500000,
      commercialUsageFee: { type: 'fixed', amount: 100000 },
      currency: 'IDR',
      preferredDeadline: '2027-01-06',
      projectedDeliveryDate: '2027-01-12',
      rushFee: null,
      selectedAddOnIds: [],
      usageRights: 'Personal',
    })
    expect(disabled.rushFeeAmount).toBe(0)

    const onTime = calculateQuote({
      availableAddOns: [],
      basePrice: 500000,
      commercialUsageFee: { type: 'fixed', amount: 100000 },
      currency: 'IDR',
      preferredDeadline: '2027-01-12',
      projectedDeliveryDate: '2027-01-12',
      rushFee: { type: 'fixed', amount: 200000 },
      selectedAddOnIds: [],
      usageRights: 'Personal',
    })
    expect(onTime.rushFeeAmount).toBe(0)
  })

  it('sets usageRightsAmount and totalAmount to null when usage rights are Unknown', () => {
    const quote = calculateQuote({
      basePrice: 800000,
      commercialUsageFee: { type: 'percentage', basisPoints: 3000 },
      currency: 'IDR',
      preferredDeadline: '2027-01-10',
      projectedDeliveryDate: '2027-01-15',
      rushFee: { type: 'fixed', amount: 150000 },
      selectedAddOnIds: ['90000000-0000-4000-8000-000000000001'],
      usageRights: 'Unknown',
      availableAddOns: [
        { id: '90000000-0000-4000-8000-000000000001', label: 'Extra', price: 100000 },
      ],
    })

    expect(quote.usageRightsAmount).toBeNull()
    expect(quote.totalAmount).toBeNull()
    expect(quote.rushFeeAmount).toBe(150000)
  })

  it('rejects unknown add-on IDs and deduplicates repeated add-on IDs in catalog order', () => {
    expect(() =>
      calculateQuote({
        availableAddOns: [],
        basePrice: 350000,
        commercialUsageFee: { type: 'fixed', amount: 200000 },
        currency: 'IDR',
        projectedDeliveryDate: '2027-01-11',
        rushFee: null,
        selectedAddOnIds: ['90000000-0000-4000-8000-000000000099'],
        usageRights: 'Personal',
      }),
    ).toThrow(InvalidQuoteInputError)

    const quote = calculateQuote({
      basePrice: 350000,
      commercialUsageFee: { type: 'fixed', amount: 200000 },
      currency: 'IDR',
      projectedDeliveryDate: '2027-01-11',
      rushFee: null,
      usageRights: 'Personal',
      availableAddOns: [
        { id: '90000000-0000-4000-8000-000000000001', label: 'First', price: 50000 },
        { id: '90000000-0000-4000-8000-000000000002', label: 'Second', price: 75000 },
      ],
      selectedAddOnIds: [
        '90000000-0000-4000-8000-000000000002',
        '90000000-0000-4000-8000-000000000001',
        '90000000-0000-4000-8000-000000000002',
      ],
    })

    expect(quote.addOns.map(a => a.id)).toEqual([
      '90000000-0000-4000-8000-000000000001',
      '90000000-0000-4000-8000-000000000002',
    ])
    expect(quote.totalAmount).toBe(475000)
  })
})
