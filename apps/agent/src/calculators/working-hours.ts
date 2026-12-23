import type { DayOfWeek } from '../lib/date.ts'

import { isAfter, isValid, parseISO } from 'date-fns'

import { addCalendarDays, getDayOfWeek, localDateTimeToUtcMs, parseLocalDate } from '../lib/date.ts'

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

const TIME_RE = /^(\d{2}):(\d{2})$/
const MAX_TURNAROUND_SCAN_DAYS = 3650
const MINUTES_PER_DAY = 24 * 60

interface EpochInterval {
  startMs: number
  endMs: number
}

function parseTimeMinutes(time: string, allow24Hour: boolean): number {
  if (allow24Hour && time === '24:00') {
    return MINUTES_PER_DAY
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

function parseExceptionIntervals(exceptions: CalendarException[]): EpochInterval[] {
  return exceptions.map(ex => {
    const start = parseISO(ex.startsAt)
    const end = parseISO(ex.endsAt)
    if (!isValid(start) || !isValid(end) || !isAfter(end, start)) {
      throw new Error(`Invalid calendar exception interval: ${ex.startsAt}..${ex.endsAt}`)
    }
    return { endMs: end.getTime(), startMs: start.getTime() }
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
