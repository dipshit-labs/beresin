import assert from 'node:assert/strict'
// oxlint-disable-next-line vitest/no-import-node-test -- Web helper unit tests run directly on Node.js.
import { describe, it } from 'node:test'

import {
  formatCurrency,
  formatDateId,
  formatDateRangeId,
  formatDateTimeWib,
  formatFileSizeId,
  formatIdr,
} from './format.ts'

describe('formatIdr', () => {
  it('formats whole rupiah with Indonesian thousand separators and no decimals', () => {
    assert.equal(formatIdr(0), 'Rp 0')
    assert.equal(formatIdr(750_000), 'Rp 750.000')
    assert.equal(formatIdr(1_250_000), 'Rp 1.250.000')
  })

  it('rounds fractional amounts and handles non-finite inputs safely', () => {
    assert.equal(formatIdr(125_000.6), 'Rp 125.001')
    assert.equal(formatIdr(Number.NaN), 'Rp 0')
    assert.equal(formatIdr(Number.POSITIVE_INFINITY), 'Rp 0')
  })
})

describe('formatCurrency', () => {
  it('defaults to IDR', () => {
    assert.equal(formatCurrency(500_000), 'Rp 500.000')
    assert.equal(formatCurrency(500_000, 'idr'), 'Rp 500.000')
  })
})

describe('formatDateId and formatDateTimeWib', () => {
  it('formats YYYY-MM-DD contract dates without shifting day across time zones', () => {
    assert.equal(formatDateId('2026-12-23'), '23 Desember 2026')
    assert.equal(formatDateId('2026-12-23', { timeZone: 'Pacific/Kiritimati' }), '23 Desember 2026')
    assert.equal(formatDateId('2026-12-23', { timeZone: 'Pacific/Honolulu' }), '23 Desember 2026')
    assert.equal(formatDateId('2026-01-01', { style: 'short' }), '01/01/2026')
  })

  it('applies custom time zones to timestamp inputs', () => {
    assert.equal(
      formatDateId('2026-12-23T18:00:00Z', { timeZone: 'Asia/Jakarta' }),
      '24 Desember 2026',
    )
    assert.equal(formatDateId('2026-12-23T18:00:00Z', { timeZone: 'UTC' }), '23 Desember 2026')
  })

  it('formats timestamps in WIB (UTC+7)', () => {
    assert.equal(formatDateTimeWib('2026-12-23T10:08:00Z'), '23 Desember 2026, 17.08 WIB')
  })

  it('formats date ranges and returns fallback for invalid dates', () => {
    assert.equal(
      formatDateRangeId('2026-12-24', '2026-12-30', 'long'),
      '24 Desember 2026 – 30 Desember 2026',
    )
    assert.equal(formatDateRangeId('2026-12-24', '2026-12-24', 'long'), '24 Desember 2026')
    assert.equal(formatDateId('bukan-tanggal'), '-')
    assert.equal(formatDateTimeWib('bukan-tanggal'), '-')
  })
})

describe('formatFileSizeId', () => {
  it('formats bytes, kilobytes, and megabytes in Indonesian decimal notation', () => {
    assert.equal(formatFileSizeId(0), '0 B')
    assert.equal(formatFileSizeId(850), '850 B')
    assert.equal(formatFileSizeId(45_600), '45,6 KB')
    assert.equal(formatFileSizeId(10_000_000), '10 MB')
    assert.equal(formatFileSizeId(2_500_000), '2,5 MB')
  })
})
