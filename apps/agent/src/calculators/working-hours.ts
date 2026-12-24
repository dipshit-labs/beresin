import type { DayOfWeek } from '../lib/date.ts'

import { parseISO } from 'date-fns'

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
  return exceptions
    .map(ex => {
      const startMs = +parseISO(ex.startsAt)
      const endMs = +parseISO(ex.endsAt)
      if (endMs > startMs) return { endMs, startMs }
      throw new Error(`Invalid calendar exception interval: ${ex.startsAt}..${ex.endsAt}`)
    })
    .sort((left, right) => left.startMs - right.startMs)
}

function hasUnblockedTime({ startMs, endMs }: EpochInterval, blockers: EpochInterval[]): boolean {
  if (endMs <= startMs || Number.isNaN(startMs) || Number.isNaN(endMs)) return false
  for (const block of blockers) {
    if (block.startMs > startMs) return true
    startMs = Math.max(startMs, block.endMs)
    if (startMs >= endMs) return false
  }
  return true
}

export function isWorkingDay(isoDate: string, schedule: WorkingSchedule): boolean {
  return workingDay(isoDate, schedule, () => parseExceptionIntervals(schedule.calendarExceptions))
}

function workingDay(
  isoDate: string,
  schedule: WorkingSchedule,
  getBlockers: () => EpochInterval[],
): boolean {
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

  const blockers = getBlockers()
  return baseIntervals.some(interval => hasUnblockedTime(interval, blockers))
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

  let blockers: EpochInterval[] | undefined
  const getBlockers = () => (blockers ??= parseExceptionIntervals(schedule.calendarExceptions))
  let cursor = startDate
  let remaining = turnaroundWorkingDays
  for (let scanned = 0; scanned < MAX_TURNAROUND_SCAN_DAYS; scanned++) {
    cursor = addCalendarDays(cursor, 1)
    if (workingDay(cursor, schedule, getBlockers) && --remaining === 0) return cursor
  }

  throw new Error(
    `Unable to project ${turnaroundWorkingDays} working days from ${startDate} within ${MAX_TURNAROUND_SCAN_DAYS} calendar days`,
  )
}
