import { describe, expect, it } from 'vitest'

import {
  addCalendarDays,
  compareLocalDates,
  getDayOfWeek,
  getLocalDateInTimeZone,
  localDateTimeToUtcMs,
  parseLocalDate,
} from './date.ts'

describe('date utilities', () => {
  it('rejects invalid calendar dates and malformed formats while allowing leap day', () => {
    expect(() => parseLocalDate('2027-02-30')).toThrow()
    expect(() => parseLocalDate('2027-02-29')).toThrow()
    expect(() => parseLocalDate('2027-1-4')).toThrow()

    expect(parseLocalDate('2028-02-29').getTime()).toBe(Date.parse('2028-02-29T00:00:00Z'))
    expect(addCalendarDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(compareLocalDates('2028-02-28', '2028-02-29')).toBe(-1)
    expect(getDayOfWeek('2028-02-29')).toBe('tuesday')
  })

  it('resolves local dates across UTC midnight boundaries in Asia/Jakarta', () => {
    expect(getLocalDateInTimeZone(new Date('2027-01-05T16:59:59Z'), 'Asia/Jakarta')).toBe(
      '2027-01-05',
    )
    expect(getLocalDateInTimeZone(new Date('2027-01-05T17:30:00Z'), 'Asia/Jakarta')).toBe(
      '2027-01-06',
    )
  })

  it('converts local date-times including 24:00 and DST-observing zones to UTC', () => {
    // 2027-01-06 24:00 WIB = 2027-01-07 00:00 WIB = 2027-01-06T17:00:00Z
    expect(localDateTimeToUtcMs('2027-01-06', 1440, 'Asia/Jakarta')).toBe(
      Date.parse('2027-01-06T17:00:00Z'),
    )
    // America/New_York winter (EST, UTC-5) and summer (EDT, UTC-4)
    expect(localDateTimeToUtcMs('2027-01-15', 9 * 60, 'America/New_York')).toBe(
      Date.parse('2027-01-15T14:00:00Z'),
    )
    expect(localDateTimeToUtcMs('2027-07-15', 9 * 60, 'America/New_York')).toBe(
      Date.parse('2027-07-15T13:00:00Z'),
    )
  })
})
