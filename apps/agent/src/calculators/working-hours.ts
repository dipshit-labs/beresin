export type DayOfWeek =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday'

export interface WorkingPeriod {
  dayOfWeek: DayOfWeek
  startTime: string
  endTime: string
}

export interface CalendarException {
  startsAt: string
  endsAt: string
}

export interface WorkingSchedule {
  timeZone: string
  workingHours: WorkingPeriod[]
  calendarExceptions: CalendarException[]
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^(\d{2}):(\d{2})$/
const DAY_NAMES: DayOfWeek[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
]

const MAX_TURNAROUND_SCAN_DAYS = 3650

interface DateParts {
  year: number
  month: number
  day: number
}

interface EpochInterval {
  startMs: number
  endMs: number
}

export function parseLocalDate(isoDate: string): DateParts {
  const match = ISO_DATE_RE.exec(isoDate)
  if (!match) {
    throw new Error(`Invalid local date format (expected YYYY-MM-DD): ${isoDate}`)
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const utc = new Date(Date.UTC(year, month - 1, day))
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date: ${isoDate}`)
  }
  return { day, month, year }
}

export function formatLocalDate(parts: DateParts): string {
  const year = String(parts.year).padStart(4, '0')
  const month = String(parts.month).padStart(2, '0')
  const day = String(parts.day).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function addCalendarDays(isoDate: string, days: number): string {
  const { year, month, day } = parseLocalDate(isoDate)
  const utc = new Date(Date.UTC(year, month - 1, day + days))
  return formatLocalDate({
    day: utc.getUTCDate(),
    month: utc.getUTCMonth() + 1,
    year: utc.getUTCFullYear(),
  })
}

export function compareLocalDates(left: string, right: string): number {
  parseLocalDate(left)
  parseLocalDate(right)
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

export function getDayOfWeek(isoDate: string): DayOfWeek {
  const { year, month, day } = parseLocalDate(isoDate)
  const utc = new Date(Date.UTC(year, month - 1, day))
  return DAY_NAMES[utc.getUTCDay()] as DayOfWeek
}

function getTimeZoneFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    minute: '2-digit',
    month: '2-digit',
    second: '2-digit',
    timeZone,
    year: 'numeric',
  })
}

function extractWallClockParts(
  epochMs: number,
  formatter: Intl.DateTimeFormat,
): { day: number; hour: number; minute: number; month: number; second: number; year: number } {
  const parts = formatter.formatToParts(new Date(epochMs))
  const values: Record<string, number> = {}
  for (const part of parts) {
    if (part.type !== 'literal') {
      values[part.type] = Number(part.value)
    }
  }
  const hour = values.hour === 24 ? 0 : (values.hour ?? 0)
  return {
    day: values.day ?? 0,
    hour,
    minute: values.minute ?? 0,
    month: values.month ?? 0,
    second: values.second ?? 0,
    year: values.year ?? 0,
  }
}

export function getLocalDateInTimeZone(instant: Date, timeZone: string): string {
  const formatter = getTimeZoneFormatter(timeZone)
  const parts = extractWallClockParts(instant.getTime(), formatter)
  return formatLocalDate({ day: parts.day, month: parts.month, year: parts.year })
}

function parseTimeMinutes(time: string, allow24Hour: boolean): number {
  if (allow24Hour && time === '24:00') {
    return 24 * 60
  }
  const match = TIME_RE.exec(time)
  if (!match) {
    throw new Error(`Invalid local time format (expected HH:MM): ${time}`)
  }
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) {
    throw new Error(`Out-of-range local time: ${time}`)
  }
  return hours * 60 + minutes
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
  const dateParts = parseLocalDate(isoDate)
  const targetUtcAsIfLocal = Date.UTC(
    dateParts.year,
    dateParts.month - 1,
    dateParts.day,
    0,
    totalMinutes,
    0,
  )
  const formatter = getTimeZoneFormatter(timeZone)

  let estimate = targetUtcAsIfLocal
  for (let i = 0; i < 3; i++) {
    const observed = extractWallClockParts(estimate, formatter)
    const observedAsUtc = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second,
    )
    const diff = targetUtcAsIfLocal - observedAsUtc
    estimate += diff
    if (diff === 0) break
  }
  return estimate
}

function parseExceptionIntervals(exceptions: CalendarException[]): EpochInterval[] {
  return exceptions.map(ex => {
    const startMs = Date.parse(ex.startsAt)
    const endMs = Date.parse(ex.endsAt)
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      throw new Error(`Invalid calendar exception interval: ${ex.startsAt}..${ex.endsAt}`)
    }
    return { endMs, startMs }
  })
}

function subtractIntervals(base: EpochInterval[], blockers: EpochInterval[]): EpochInterval[] {
  let remaining = base
  for (const block of blockers) {
    const next: EpochInterval[] = []
    for (const seg of remaining) {
      if (block.endMs <= seg.startMs || block.startMs >= seg.endMs) {
        next.push(seg)
        continue
      }
      if (block.startMs > seg.startMs) {
        next.push({ endMs: block.startMs, startMs: seg.startMs })
      }
      if (block.endMs < seg.endMs) {
        next.push({ endMs: seg.endMs, startMs: block.endMs })
      }
    }
    remaining = next
    if (remaining.length === 0) break
  }
  return remaining
}

export function isWorkingDay(isoDate: string, schedule: WorkingSchedule): boolean {
  const dayOfWeek = getDayOfWeek(isoDate)
  const periods = schedule.workingHours.filter(p => p.dayOfWeek === dayOfWeek)
  if (periods.length === 0) {
    return false
  }

  const baseIntervals: EpochInterval[] = periods.map(period => {
    const startMin = parseTimeMinutes(period.startTime, false)
    const endMin = parseTimeMinutes(period.endTime, true)
    if (endMin <= startMin) {
      throw new Error(
        `Working period must end after it starts: ${period.dayOfWeek} ${period.startTime}-${period.endTime}`,
      )
    }
    return {
      endMs: localDateTimeToUtcMs(isoDate, endMin, schedule.timeZone),
      startMs: localDateTimeToUtcMs(isoDate, startMin, schedule.timeZone),
    }
  })

  const blockers = parseExceptionIntervals(schedule.calendarExceptions)
  const remaining = subtractIntervals(baseIntervals, blockers)
  return remaining.some(interval => interval.endMs > interval.startMs)
}

export function projectTurnaroundDate(
  startDate: string,
  turnaroundWorkingDays: number,
  schedule: WorkingSchedule,
): string {
  if (!Number.isInteger(turnaroundWorkingDays) || turnaroundWorkingDays < 1) {
    throw new Error(
      `turnaroundWorkingDays must be a positive integer, got ${turnaroundWorkingDays}`,
    )
  }
  if (schedule.workingHours.length === 0) {
    throw new Error('Working schedule must contain at least one working period')
  }
  parseLocalDate(startDate)

  let cursor = startDate
  let remaining = turnaroundWorkingDays
  for (let scanned = 0; scanned < MAX_TURNAROUND_SCAN_DAYS; scanned++) {
    cursor = addCalendarDays(cursor, 1)
    if (isWorkingDay(cursor, schedule)) {
      remaining -= 1
      if (remaining === 0) {
        return cursor
      }
    }
  }

  throw new Error(
    `Unable to project ${turnaroundWorkingDays} working days from ${startDate} within ${MAX_TURNAROUND_SCAN_DAYS} calendar days`,
  )
}
