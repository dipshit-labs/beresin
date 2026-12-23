import { tz, TZDate } from '@date-fns/tz'
import { addDays, compareAsc, format, getDay, isValid, parseISO } from 'date-fns'

export type DayOfWeek =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DAY_NAMES: DayOfWeek[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
]

const MINUTES_PER_DAY = 24 * 60
const utcTz = tz('UTC')

export function parseLocalDate(isoDate: string): TZDate {
  if (!ISO_DATE_RE.test(isoDate)) {
    throw new Error(`Invalid local date format (expected YYYY-MM-DD): ${isoDate}`)
  }
  const parsed = parseISO(isoDate, { in: utcTz })
  if (!isValid(parsed) || format(parsed, 'yyyy-MM-dd', { in: utcTz }) !== isoDate) {
    throw new Error(`Invalid calendar date: ${isoDate}`)
  }
  return parsed
}

export function formatLocalDate(date: Date): string {
  return format(date, 'yyyy-MM-dd', { in: utcTz })
}

export function addCalendarDays(isoDate: string, days: number): string {
  return formatLocalDate(addDays(parseLocalDate(isoDate), days, { in: utcTz }))
}

export function compareLocalDates(left: string, right: string): number {
  return compareAsc(parseLocalDate(left), parseLocalDate(right))
}

export function getDayOfWeek(isoDate: string): DayOfWeek {
  return DAY_NAMES[getDay(parseLocalDate(isoDate), { in: utcTz })] as DayOfWeek
}

export function getLocalDateInTimeZone(instant: Date, timeZone: string): string {
  return format(instant, 'yyyy-MM-dd', { in: tz(timeZone) })
}

/**
 * Converts a local calendar date + minutes-since-midnight in an IANA time zone into a UTC epoch
 * millisecond timestamp without relying on the host time zone.
 */
export function localDateTimeToUtcMs(
  isoDate: string,
  totalMinutes: number,
  timeZone: string,
): number {
  const baseDate = parseLocalDate(isoDate)
  const dayOffset = Math.floor(totalMinutes / MINUTES_PER_DAY)
  const remainingMinutes = totalMinutes - dayOffset * MINUTES_PER_DAY
  const targetDate = dayOffset === 0 ? baseDate : addDays(baseDate, dayOffset, { in: utcTz })
  const hour = Math.floor(remainingMinutes / 60)
  const minute = remainingMinutes % 60

  return new TZDate(
    targetDate.getUTCFullYear(),
    targetDate.getUTCMonth(),
    targetDate.getUTCDate(),
    hour,
    minute,
    0,
    timeZone,
  ).getTime()
}
