import type { DesignerCommission } from '@/lib/api'

import { describe, expect, it } from 'vitest'

import {
  createEmptyDraftForm,
  DEFAULT_VALIDITY_HOURS,
  formatDurationMs,
  remapArrayFieldErrors,
  resolveCapacityWarning,
  swapArrayFieldErrors,
  validateAndBuildDraftWrite,
  validateDraftReadyToSend,
} from './inbox-helpers'

describe('inbox-helpers validation and formatting', () => {
  it('enforces strict integer parsing and exact MoneyAmount scaling for IDR and non-IDR currencies', () => {
    const idrBase = createEmptyDraftForm('IDR')
    expect(idrBase.validityHours).toBe(String(DEFAULT_VALIDITY_HOURS))

    // Rejects fractional IDR, decimal validityHours, and exponent notation
    const invalidIdr = validateAndBuildDraftWrite(
      {
        ...idrBase,
        amount: '350000.5',
        includedRevisions: '1e2',
        validityHours: '72.5',
      },
      1,
      'IDR',
    )
    expect(invalidIdr.payload).toBeNull()
    expect(invalidIdr.errors['terms.amount']).toBeDefined()
    expect(invalidIdr.errors['terms.includedRevisions']).toBeDefined()
    expect(invalidIdr.errors.validityHours).toBeDefined()

    // Accepts large validityHours without arbitrary upper cap
    const validHighValidity = validateAndBuildDraftWrite(
      {
        ...idrBase,
        amount: '350000',
        includedRevisions: '3',
        validityHours: '720',
      },
      1,
      'IDR',
    )
    expect(validHighValidity.errors).toStrictEqual({})
    expect(validHighValidity.payload?.validityHours).toBe(720)
    expect(validHighValidity.payload?.terms.amount).toBe(350_000)

    // Exact string scaling for USD minor units (no floating-point multiplication)
    const usdBase = createEmptyDraftForm('USD')
    const validUsd = validateAndBuildDraftWrite(
      {
        ...usdBase,
        amount: '19.99',
        extraRevisionPrice: '5.5',
      },
      0,
      'USD',
    )
    expect(validUsd.errors).toStrictEqual({})
    expect(validUsd.payload?.terms.amount).toBe(1999)
    expect(validUsd.payload?.terms.extraRevisionPrice).toBe(550)

    // Rejects excess fractional digits for USD
    const excessUsd = validateAndBuildDraftWrite(
      {
        ...usdBase,
        amount: '19.999',
      },
      0,
      'USD',
    )
    expect(excessUsd.payload).toBeNull()
    expect(excessUsd.errors['terms.amount']).toBeDefined()
  })

  it('remaps and swaps array validation errors cleanly when removing or moving milestones', () => {
    const initialErrors = {
      'terms.amount': 'Harga wajib diisi.',
      'terms.milestoneLabels.0': 'Baris 0 kosong.',
      'terms.milestoneLabels.2': 'Baris 2 kosong.',
    }

    const afterRemove0 = remapArrayFieldErrors(initialErrors, 'terms.milestoneLabels', 0)
    expect(afterRemove0).toStrictEqual({
      'terms.amount': 'Harga wajib diisi.',
      'terms.milestoneLabels.1': 'Baris 2 kosong.',
    })

    const afterSwap = swapArrayFieldErrors(afterRemove0, 'terms.milestoneLabels', 0, 1)
    expect(afterSwap).toStrictEqual({
      'terms.amount': 'Harga wajib diisi.',
      'terms.milestoneLabels.0': 'Baris 2 kosong.',
    })
  })

  it('resolves capacity warnings only when strictly over softLimit or when server returns capacity problem', () => {
    const baseCommission: DesignerCommission = {
      id: '20000000-0000-4000-8000-000000000099',
      proposalVersions: [],
      serviceId: '11000000-0000-4000-8000-000000000001',
      serviceTitle: 'Layanan Uji',
      status: 'Open',
      analysis: {
        id: '30000000-0000-4000-8000-000000000099',
        invalidated: false,
        status: 'Completed',
      },
      brief: {
        answers: [],
        attachments: [],
        clientEmail: 'klien@example.com',
        clientName: 'Klien',
        description: 'Brief uji',
        submittedAt: '2026-12-23T10:00:00Z',
        version: 1,
      },
      draft: {
        revision: 1,
        validityHours: 72,
        aiSnapshot: {
          runId: '30000000-0000-4000-8000-000000000099',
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
            milestoneLabels: ['Sketsa'],
            revisions: { includedRevisions: 2 },
            scope: { deliverables: ['PNG'], description: 'Scope', exclusions: [] },
            summary: 'Ringkasan',
            usageRights: { kind: 'Personal' },
          },
          schedule: {
            earliestFeasibleDeliveryDate: '2026-12-30',
            projectedDeliveryDate: '2026-12-30',
            proposedDeliveryDate: '2026-12-30',
            proposedStartDate: '2026-12-25',
            referenceDate: '2026-12-24',
            turnaroundWorkingDays: 5,
            capacity: {
              exceedsSoftLimit: false,
              softLimit: 2,
              overlappingCommitments: [
                { endDate: '2026-12-28', kind: 'Project', startDate: '2026-12-24' },
                { endDate: '2026-12-29', kind: 'Hold', startDate: '2026-12-25' },
              ],
            },
          },
        },
        terms: {
          currency: 'IDR',
          deliveryDate: '2026-12-30',
          startDate: '2026-12-25',
        },
      },
    }

    // Equal to softLimit (2 === 2) must NOT warn
    expect(resolveCapacityWarning(baseCommission, null, 2, null)).toBeNull()
    // Null softLimit disables warning
    expect(resolveCapacityWarning(baseCommission, null, null, null)).toBeNull()
    // Strictly greater than softLimit (2 > 1) warns
    expect(resolveCapacityWarning(baseCommission, null, 1, null)).toStrictEqual({
      overlappingHolds: 1,
      overlappingProjects: 1,
      softLimit: 1,
      source: 'advisory',
    })
    // Server 409 capacity takes precedence
    expect(
      resolveCapacityWarning(baseCommission, null, 2, {
        overlappingHolds: 1,
        overlappingProjects: 2,
        softLimit: 2,
      }),
    ).toStrictEqual({
      overlappingHolds: 1,
      overlappingProjects: 2,
      softLimit: 2,
      source: 'server',
    })
  })

  it('formats tool call durations cleanly in ms and seconds', () => {
    expect(formatDurationMs(14)).toBe('14 ms')
    expect(formatDurationMs(1420)).toBe('1,42 dtk')
  })

  it('preserves explicitly empty additional terms in PUT payload and allows sending with terms: ""', () => {
    const base = createEmptyDraftForm('IDR')
    const built = validateAndBuildDraftWrite(
      {
        ...base,
        amount: '350000',
        deliverables: [{ id: 'd-0', value: 'PNG 2048x2048' }],
        includedRevisions: '2',
        milestoneLabels: [{ id: 'm-0', value: 'Sketsa' }],
        scope: 'Ilustrasi avatar satu karakter',
        terms: '',
        usageRights: 'Personal',
        validityHours: '72',
      },
      0,
      'IDR',
    )

    expect(built.errors).toStrictEqual({})
    expect(built.payload?.terms.terms).toBe('')

    const missing = validateDraftReadyToSend(
      { revision: 1, terms: built.payload!.terms, validityHours: 72 },
      'IDR',
    )
    expect(missing).toStrictEqual([])
  })
})
