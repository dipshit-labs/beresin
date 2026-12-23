import { describe, expect, it } from 'vitest'

import {
  buildMinimalServicePatch,
  parseFeeDraft,
} from '@/features/workspace/services/service-form-helpers'
import { validateWorkspaceSettingsForm } from '@/features/workspace/settings/settings-helpers'
import { createMockApiTransport } from '@/lib/api'

import {
  basisPointsToPercent,
  calculateFeeAmount,
  datetimeLocalToIso,
  formatMoneyAmount,
  isoToDatetimeLocalValue,
  moneyAmountToInputString,
  parseInputToMoneyAmount,
  parseNonNegativeIntegerInput,
  percentToBasisPoints,
  slugifyText,
  validateBriefQuestions,
  validateCalendarExceptions,
  validateWorkingHours,
} from './catalog-helpers'
import {
  MAX_ATTACHMENT_SIZE_BYTES,
  resolveSampleContentType,
  validateSampleFiles,
} from './file-validation'

describe('percentage <-> basisPoints and Fee arithmetic', () => {
  it('converts percentage and basis points accurately', () => {
    expect(percentToBasisPoints(15)).toBe(1500)
    expect(percentToBasisPoints(12.5)).toBe(1250)
    expect(percentToBasisPoints(0)).toBe(0)
    expect(basisPointsToPercent(1500)).toBe(15)
    expect(basisPointsToPercent(1250)).toBe(12.5)
    expect(() => percentToBasisPoints(-1)).toThrow(RangeError)
  })

  it('rounds exact halves up per OpenAPI Fee specification', () => {
    expect(calculateFeeAmount(5, { type: 'percentage', basisPoints: 1000 })).toBe(1)
    expect(calculateFeeAmount(800_000, { type: 'percentage', basisPoints: 3000 })).toBe(240_000)
    expect(calculateFeeAmount(800_000, { type: 'fixed', amount: 250_000 })).toBe(250_000)
  })
})

describe('currency-aware MoneyAmount helpers', () => {
  it('formats and parses IDR as whole rupiah and USD as ISO 4217 minor units', () => {
    expect(formatMoneyAmount(350_000, 'IDR')).toBe('Rp 350.000')
    expect(moneyAmountToInputString(350_000, 'IDR')).toBe('350000')
    expect(parseInputToMoneyAmount('350000', 'IDR')).toBe(350_000)

    expect(formatMoneyAmount(15_050, 'USD')).toContain('150,50')
    expect(moneyAmountToInputString(15_050, 'USD')).toBe('150.50')
    expect(parseInputToMoneyAmount('150.50', 'USD')).toBe(15_050)
    expect(parseInputToMoneyAmount('150,50', 'USD')).toBe(15_050)
    expect(parseInputToMoneyAmount('10.075', 'USD')).toBeNull()
    expect(parseInputToMoneyAmount('350000.5', 'IDR')).toBeNull()
    expect(parseInputToMoneyAmount('-10', 'IDR')).toBeNull()
  })

  it('validates strict integer inputs without truncating decimals or exponents', () => {
    expect(parseNonNegativeIntegerInput('0')).toBe(0)
    expect(parseNonNegativeIntegerInput('12')).toBe(12)
    expect(parseNonNegativeIntegerInput('1.9')).toBeNull()
    expect(parseNonNegativeIntegerInput('1e2')).toBeNull()
    expect(parseNonNegativeIntegerInput('')).toBeNull()
    expect(parseNonNegativeIntegerInput('-2')).toBeNull()
  })

  it('converts calendar exception timestamps in the Workspace IANA time zone and preserves unchanged instants', async () => {
    expect(datetimeLocalToIso('2026-12-24T00:00', 'Asia/Jakarta')).toBe('2026-12-23T17:00:00.000Z')
    expect(isoToDatetimeLocalValue('2026-12-23T17:00:00.000Z', 'Asia/Jakarta')).toBe(
      '2026-12-24T00:00',
    )

    const mock = createMockApiTransport({ initiallyAuthenticated: true })
    const baseline = await mock.updateWorkspace({
      timeZone: 'America/New_York',
      calendarExceptions: [
        {
          endsAt: '2026-11-01T07:30:45.000Z',
          startsAt: '2026-11-01T06:30:15.000Z',
        },
      ],
    })

    const result = validateWorkspaceSettingsForm(
      {
        capacityLimitEnabled: true,
        capacitySoftLimitInput: '2',
        currency: baseline.currency,
        extraRevisionEnabled: true,
        extraRevisionPriceInput: '75000',
        includedRevisionsInput: '2',
        intakeOpen: baseline.intakeOpen,
        policyTerms: 'Ketentuan baru',
        timeZone: 'America/New_York',
        exceptions: [
          {
            id: 'exc-1',
            endsAtDirty: false,
            endsAtLocal: isoToDatetimeLocalValue('2026-11-01T07:30:45.000Z', 'America/New_York'),
            originalEndsAt: '2026-11-01T07:30:45.000Z',
            originalStartsAt: '2026-11-01T06:30:15.000Z',
            startsAtDirty: false,
            startsAtLocal: isoToDatetimeLocalValue('2026-11-01T06:30:15.000Z', 'America/New_York'),
          },
        ],
        workingHours: baseline.workingHours.map((item, idx) => ({
          id: `wh-${idx}`,
          ...item,
        })),
      },
      baseline,
    )

    expect(result.errors).toStrictEqual({})
    // Untouched calendarExceptions and intakeOpen are omitted from the minimal PATCH
    expect(result.patch).toStrictEqual({
      defaultServicePolicy: {
        extraRevisionPrice: 75_000,
        includedRevisions: 2,
        terms: 'Ketentuan baru',
      },
    })
  })

  it('allows contract-valid percentage fees above 1000% and builds minimal ServicePatch', async () => {
    const parsed = parseFeeDraft(
      { type: 'percentage', amountInput: '', enabled: true, percentInput: '1001' },
      'IDR',
      false,
    )
    expect(parsed.error).toBeUndefined()
    expect(parsed.fee).toStrictEqual({ type: 'percentage', basisPoints: 100_100 })

    const mock = createMockApiTransport({ initiallyAuthenticated: true })
    const list = await mock.listServices()
    const existing = list.services[0]
    if (!existing) {
      throw new Error('Expected at least one seeded service')
    }
    const minimalPatch = buildMinimalServicePatch(existing, {
      addOns: existing.addOns,
      basePrice: existing.basePrice,
      briefQuestions: existing.briefQuestions,
      commercialUsageFee: existing.commercialUsageFee,
      defaultMilestoneLabels: existing.defaultMilestoneLabels,
      description: 'Deskripsi diperbarui',
      estimatedTurnaroundDays: existing.estimatedTurnaroundDays,
      intakeOpen: existing.intakeOpen,
      policySelection: existing.policySelection,
      rushFee: existing.rushFee,
      slug: existing.slug,
      title: existing.title,
    })
    expect(minimalPatch).toStrictEqual({ description: 'Deskripsi diperbarui' })
  })
})

describe('validateWorkingHours and validateCalendarExceptions', () => {
  it('requires at least one working period and rejects invalid or overlapping periods', () => {
    expect(validateWorkingHours([])).toHaveLength(1)

    expect(
      validateWorkingHours([
        { dayOfWeek: 'monday', endTime: '12:00', startTime: '09:00' },
        { dayOfWeek: 'monday', endTime: '24:00', startTime: '12:00' },
      ]),
    ).toHaveLength(0)

    const overlapIssues = validateWorkingHours([
      { dayOfWeek: 'monday', endTime: '13:00', startTime: '09:00' },
      { dayOfWeek: 'monday', endTime: '17:00', startTime: '12:30' },
    ])
    expect(overlapIssues).toHaveLength(1)
    expect(overlapIssues[0]?.message).toContain('tumpang tindih')

    const invertedIssues = validateWorkingHours([
      { dayOfWeek: 'tuesday', endTime: '09:00', startTime: '17:00' },
    ])
    expect(invertedIssues).toHaveLength(1)
    expect(invertedIssues[0]?.path).toBe('workingHours.0.endTime')
  })

  it('rejects calendar exceptions where endsAt is not strictly later than startsAt', () => {
    expect(
      validateCalendarExceptions([
        { endsAt: '2026-12-25T17:00:00.000Z', startsAt: '2026-12-25T09:00:00.000Z' },
      ]),
    ).toHaveLength(0)

    const issues = validateCalendarExceptions([
      { endsAt: '2026-12-25T09:00:00.000Z', startsAt: '2026-12-25T09:00:00.000Z' },
    ])
    expect(issues).toHaveLength(1)
    expect(issues[0]?.path).toBe('calendarExceptions.0.endsAt')
  })
})

describe('validateBriefQuestions and slugifyText', () => {
  it('enforces max 3 questions, unique slug keys, and >= 2 unique options for single_choice', () => {
    expect(slugifyText('Tujuan Penggunaan Karya?')).toBe('tujuan-penggunaan-karya')

    const valid = validateBriefQuestions([
      {
        key: 'tujuan',
        type: 'single_choice',
        options: ['Pribadi', 'Komersial'],
        prompt: 'Untuk kebutuhan apa?',
        required: true,
      },
      {
        key: 'referensi',
        type: 'long_text',
        prompt: 'Ceritakan nuansa warna',
        required: false,
      },
    ])
    expect(valid).toHaveLength(0)

    const duplicateAndShortOptions = validateBriefQuestions([
      {
        key: 'q-satu',
        type: 'single_choice',
        options: ['Sama', 'Sama'],
        prompt: 'Pilih satu',
        required: true,
      },
      {
        key: 'q-satu',
        type: 'single_choice',
        options: ['Hanya satu'],
        prompt: 'Pilih lagi',
        required: false,
      },
      { key: 'q-tiga', type: 'short_text', prompt: 'Tiga', required: false },
      { key: 'q-empat', type: 'short_text', prompt: 'Empat', required: false },
    ])

    expect(duplicateAndShortOptions.some(item => item.path === 'briefQuestions')).toBe(true)
    expect(duplicateAndShortOptions.some(item => item.path === 'briefQuestions.0.options')).toBe(
      true,
    )
    expect(duplicateAndShortOptions.some(item => item.path === 'briefQuestions.1.key')).toBe(true)
    expect(duplicateAndShortOptions.some(item => item.path === 'briefQuestions.1.options')).toBe(
      true,
    )
  })
})

describe('validateSampleFiles (PNG/JPG/WebP only, no PDF)', () => {
  it('accepts PNG, JPG, and WebP up to 10 MB and explicitly rejects PDF', () => {
    expect(resolveSampleContentType({ name: 'karya.png', type: 'image/png' })).toBe('image/png')
    expect(resolveSampleContentType({ name: 'karya.jpg', type: '' })).toBe('image/jpeg')
    expect(resolveSampleContentType({ name: 'karya.webp', type: 'image/webp' })).toBe('image/webp')
    expect(resolveSampleContentType({ name: 'brief.pdf', type: 'application/pdf' })).toBeNull()

    const result = validateSampleFiles(
      [],
      [
        { name: 'avatar.png', type: 'image/png', size: 250_000 },
        { name: 'katalog.pdf', type: 'application/pdf', size: 500_000 },
        { name: 'terlalu-besar.webp', type: 'image/webp', size: MAX_ATTACHMENT_SIZE_BYTES + 1 },
      ],
    )

    expect(result.accepted).toHaveLength(1)
    expect(result.accepted[0]?.name).toBe('avatar.png')
    expect(result.errors).toHaveLength(2)
    expect(result.errors[0]?.code).toBe('invalid_type')
    expect(result.errors[0]?.message).toContain('PNG, JPG, atau WebP')
    expect(result.errors[0]?.message).not.toContain('PDF')
    expect(result.errors[1]?.code).toBe('max_size')
  })
})
