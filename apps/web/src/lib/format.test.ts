import { describe, expect, it } from 'vitest'

import {
  formatCurrency,
  formatDateId,
  formatDateRangeId,
  formatDateTimeWib,
  formatFileSizeId,
  formatIdr,
} from './format'

describe('formatIdr', () => {
  it('formats whole rupiah with Indonesian thousand separators and no decimals', () => {
    expect(formatIdr(0)).toBe('Rp 0')
    expect(formatIdr(750_000)).toBe('Rp 750.000')
    expect(formatIdr(1_250_000)).toBe('Rp 1.250.000')
  })

  it('rounds fractional amounts and handles non-finite inputs safely', () => {
    expect(formatIdr(125_000.6)).toBe('Rp 125.001')
    expect(formatIdr(Number.NaN)).toBe('Rp 0')
    expect(formatIdr(Number.POSITIVE_INFINITY)).toBe('Rp 0')
  })
})

describe('formatCurrency', () => {
  it('defaults to IDR', () => {
    expect(formatCurrency(500_000)).toBe('Rp 500.000')
    expect(formatCurrency(500_000, 'idr')).toBe('Rp 500.000')
  })
})

describe('formatDateId and formatDateTimeWib', () => {
  it('formats YYYY-MM-DD contract dates without shifting day across time zones', () => {
    expect(formatDateId('2026-12-23')).toBe('23 Desember 2026')
    expect(formatDateId('2026-12-23', { timeZone: 'Pacific/Kiritimati' })).toBe('23 Desember 2026')
    expect(formatDateId('2026-12-23', { timeZone: 'Pacific/Honolulu' })).toBe('23 Desember 2026')
    expect(formatDateId('2026-01-01', { style: 'short' })).toBe('01/01/2026')
  })

  it('applies custom time zones to timestamp inputs', () => {
    expect(formatDateId('2026-12-23T18:00:00Z', { timeZone: 'Asia/Jakarta' })).toBe(
      '24 Desember 2026',
    )
    expect(formatDateId('2026-12-23T18:00:00Z', { timeZone: 'UTC' })).toBe('23 Desember 2026')
  })

  it('formats timestamps in WIB (UTC+7)', () => {
    expect(formatDateTimeWib('2026-12-23T10:08:00Z')).toBe('23 Desember 2026, 17.08 WIB')
  })

  it('formats date ranges and returns fallback for invalid dates', () => {
    expect(formatDateRangeId('2026-12-24', '2026-12-30', 'long')).toBe(
      '24 Desember 2026 – 30 Desember 2026',
    )
    expect(formatDateRangeId('2026-12-24', '2026-12-24', 'long')).toBe('24 Desember 2026')
    expect(formatDateId('bukan-tanggal')).toBe('-')
    expect(formatDateTimeWib('bukan-tanggal')).toBe('-')
  })
})

describe('formatFileSizeId', () => {
  it('formats bytes, kilobytes, and megabytes in Indonesian decimal notation', () => {
    expect(formatFileSizeId(0)).toBe('0 B')
    expect(formatFileSizeId(850)).toBe('850 B')
    expect(formatFileSizeId(45_600)).toBe('45,6 KB')
    expect(formatFileSizeId(10_000_000)).toBe('10 MB')
    expect(formatFileSizeId(2_500_000)).toBe('2,5 MB')
  })
})
