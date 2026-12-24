import type { WorkingSchedule } from './working-hours.ts'

import { describe, expect, it } from 'vitest'

import { MON_TO_FRI_JAKARTA as monToFriJakarta } from '../../test/fixtures.ts'
import { isWorkingDay, projectTurnaroundDate } from './working-hours.ts'

describe('working hours and calendar exceptions calculator', () => {
  it('matches clear-brief fixture: 2027-01-04 + 5 Mon-Fri working days = 2027-01-11', () => {
    expect(projectTurnaroundDate('2027-01-04', 5, monToFriJakarta)).toBe('2027-01-11')
  })

  it('matches ambiguous-commercial-overlap fixture: 2027-01-05 + 10 Mon-Fri working days = 2027-01-19', () => {
    expect(projectTurnaroundDate('2027-01-05', 10, monToFriJakarta)).toBe('2027-01-19')
  })

  it('matches earliestFeasibleDeliveryDate projection: 2027-01-22 + 10 Mon-Fri working days = 2027-02-05', () => {
    expect(projectTurnaroundDate('2027-01-22', 10, monToFriJakarta)).toBe('2027-02-05')
  })

  it('shifts delivery by one working day for a full-day calendar exception at Asia/Jakarta midnight boundaries', () => {
    // 2027-01-06 00:00 WIB = 2027-01-05T17:00:00Z, 2027-01-07 00:00 WIB = 2027-01-06T17:00:00Z
    const schedule: WorkingSchedule = {
      ...monToFriJakarta,
      calendarExceptions: [{ endsAt: '2027-01-06T17:00:00Z', startsAt: '2027-01-05T17:00:00Z' }],
    }

    expect(isWorkingDay('2027-01-06', schedule)).toBe(false)
    expect(projectTurnaroundDate('2027-01-04', 5, schedule)).toBe('2027-01-12')
  })

  it('skips a day when an exception covers the entire working window and keeps it when partial', () => {
    // 09:00-17:00 WIB on 2027-01-06 = 02:00Z-10:00Z
    const fullWindowBlocked: WorkingSchedule = {
      ...monToFriJakarta,
      calendarExceptions: [{ endsAt: '2027-01-06T10:00:00Z', startsAt: '2027-01-06T02:00:00Z' }],
    }
    expect(isWorkingDay('2027-01-06', fullWindowBlocked)).toBe(false)

    // 12:00-13:00 WIB on 2027-01-06 = 05:00Z-06:00Z
    const partialWindowBlocked: WorkingSchedule = {
      ...monToFriJakarta,
      calendarExceptions: [{ endsAt: '2027-01-06T06:00:00Z', startsAt: '2027-01-06T05:00:00Z' }],
    }
    expect(isWorkingDay('2027-01-06', partialWindowBlocked)).toBe(true)
  })

  it('counts a day only if some working time remains after all exceptions', () => {
    const schedule = {
      ...monToFriJakarta,
      calendarExceptions: [
        { endsAt: '2027-01-06T10:00:00Z', startsAt: '2027-01-06T06:00:00Z' },
        { endsAt: '2027-01-06T06:00:00Z', startsAt: '2027-01-06T02:00:00Z' },
      ],
    }
    expect(projectTurnaroundDate('2027-01-05', 1, schedule)).toBe('2027-01-07')
  })

  it('handles multi-day holiday spans and non-standard Tue-Sat working schedules', () => {
    const tueToSat: WorkingSchedule = {
      timeZone: 'Asia/Jakarta',
      calendarExceptions: [
        // Block Wed 2027-01-06 00:00 WIB through Fri 2027-01-08 00:00 WIB (Wed & Thu off)
        { endsAt: '2027-01-07T17:00:00Z', startsAt: '2027-01-05T17:00:00Z' },
      ],
      workingHours: [
        { dayOfWeek: 'tuesday', endTime: '18:00', startTime: '10:00' },
        { dayOfWeek: 'wednesday', endTime: '18:00', startTime: '10:00' },
        { dayOfWeek: 'thursday', endTime: '18:00', startTime: '10:00' },
        { dayOfWeek: 'friday', endTime: '18:00', startTime: '10:00' },
        { dayOfWeek: 'saturday', endTime: '24:00', startTime: '10:00' },
      ],
    }

    // Start Tue 2027-01-05: Wed off, Thu off, Fri (1), Sat (2), Sun off, Mon off, Tue (3)
    expect(isWorkingDay('2027-01-06', tueToSat)).toBe(false)
    expect(isWorkingDay('2027-01-07', tueToSat)).toBe(false)
    expect(isWorkingDay('2027-01-09', tueToSat)).toBe(true)
    expect(projectTurnaroundDate('2027-01-05', 3, tueToSat)).toBe('2027-01-12')
  })

  it('rejects invalid start dates and allows leap-day turnaround projection', () => {
    expect(() => projectTurnaroundDate('2027-02-30', 1, monToFriJakarta)).toThrow()
    expect(projectTurnaroundDate('2028-02-28', 1, monToFriJakarta)).toBe('2028-02-29')
  })
})
