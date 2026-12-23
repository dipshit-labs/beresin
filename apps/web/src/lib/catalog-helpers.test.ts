import { describe, expect, it } from 'vitest'

import {
  basisPointsToPercent,
  calculateFeeAmount,
  formatMoneyAmount,
  moneyAmountToInputString,
  parseInputToMoneyAmount,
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
    expect(parseInputToMoneyAmount('-10', 'IDR')).toBeNull()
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
