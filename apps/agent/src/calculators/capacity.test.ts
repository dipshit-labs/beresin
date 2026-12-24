import type { WorkingSchedule } from './working-hours.ts'

import { describe, expect, it } from 'vitest'

import { calculateCapacity } from './capacity.ts'

const monToFriJakarta: WorkingSchedule = {
  calendarExceptions: [],
  timeZone: 'Asia/Jakarta',
  workingHours: [
    { dayOfWeek: 'monday', endTime: '17:00', startTime: '09:00' },
    { dayOfWeek: 'tuesday', endTime: '17:00', startTime: '09:00' },
    { dayOfWeek: 'wednesday', endTime: '17:00', startTime: '09:00' },
    { dayOfWeek: 'thursday', endTime: '17:00', startTime: '09:00' },
    { dayOfWeek: 'friday', endTime: '17:00', startTime: '09:00' },
  ],
}

describe('deterministic capacity and feasibility calculator', () => {
  it('matches clear-brief fixture with zero overlaps', () => {
    const schedule = calculateCapacity({
      commitments: [],
      currentCommissionId: '20000000-0000-4000-8000-000000000001',
      preferredDeadline: '2027-01-11',
      referenceDate: '2027-01-04',
      turnaroundWorkingDays: 5,
      workingSchedule: monToFriJakarta,
    })

    expect(schedule).toEqual({
      earliestFeasibleDeliveryDate: '2027-01-11',
      preferredDeadline: '2027-01-11',
      projectedDeliveryDate: '2027-01-11',
      proposedDeliveryDate: '2027-01-11',
      proposedStartDate: '2027-01-04',
      referenceDate: '2027-01-04',
      turnaroundWorkingDays: 5,
      capacity: {
        exceedsSoftLimit: false,
        overlappingCommitments: [],
        softLimit: 2,
      },
    })
  })

  it('matches ambiguous-commercial-overlap fixture exactly', () => {
    const schedule = calculateCapacity({
      currentCommissionId: '20000000-0000-4000-8000-000000000002',
      preferredDeadline: '2027-01-15',
      referenceDate: '2027-01-05',
      softLimit: 2,
      turnaroundWorkingDays: 10,
      workingSchedule: monToFriJakarta,
      commitments: [
        {
          commissionId: '20000000-0000-4000-8000-000000000011',
          endDate: '2027-01-21',
          kind: 'Project',
          startDate: '2027-01-12',
        },
        {
          commissionId: '20000000-0000-4000-8000-000000000012',
          endDate: '2027-01-26',
          kind: 'Project',
          startDate: '2027-01-12',
        },
        {
          commissionId: '20000000-0000-4000-8000-000000000013',
          endDate: '2027-01-27',
          kind: 'Hold',
          startDate: '2027-01-14',
        },
      ],
    })

    expect(schedule).toEqual({
      earliestFeasibleDeliveryDate: '2027-02-05',
      preferredDeadline: '2027-01-15',
      projectedDeliveryDate: '2027-01-19',
      proposedDeliveryDate: '2027-01-15',
      proposedStartDate: '2027-01-05',
      referenceDate: '2027-01-05',
      turnaroundWorkingDays: 10,
      capacity: {
        exceedsSoftLimit: true,
        softLimit: 2,
        overlappingCommitments: [
          { endDate: '2027-01-21', kind: 'Project', startDate: '2027-01-12' },
          { endDate: '2027-01-26', kind: 'Project', startDate: '2027-01-12' },
          { endDate: '2027-01-27', kind: 'Hold', startDate: '2027-01-14' },
        ],
      },
    })
  })

  it('does not warn when overlap count equals the soft limit', () => {
    const schedule = calculateCapacity({
      currentCommissionId: '20000000-0000-4000-8000-000000000002',
      preferredDeadline: '2027-01-15',
      referenceDate: '2027-01-05',
      softLimit: 2,
      turnaroundWorkingDays: 5,
      workingSchedule: monToFriJakarta,
      commitments: [
        {
          commissionId: '20000000-0000-4000-8000-000000000011',
          endDate: '2027-01-16',
          kind: 'Project',
          startDate: '2027-01-10',
        },
        {
          commissionId: '20000000-0000-4000-8000-000000000012',
          endDate: '2027-01-20',
          kind: 'Hold',
          startDate: '2027-01-12',
        },
      ],
    })

    expect(schedule.capacity.overlappingCommitments).toHaveLength(2)
    expect(schedule.capacity.exceedsSoftLimit).toBe(false)
    expect(schedule.earliestFeasibleDeliveryDate).toBe(schedule.projectedDeliveryDate)
  })

  it('disables warnings and feasibility push-out when softLimit is null while still listing overlaps', () => {
    const schedule = calculateCapacity({
      currentCommissionId: '20000000-0000-4000-8000-000000000002',
      preferredDeadline: '2027-01-15',
      referenceDate: '2027-01-05',
      softLimit: null,
      turnaroundWorkingDays: 10,
      workingSchedule: monToFriJakarta,
      commitments: [
        {
          commissionId: '20000000-0000-4000-8000-000000000011',
          endDate: '2027-01-21',
          kind: 'Project',
          startDate: '2027-01-12',
        },
        {
          commissionId: '20000000-0000-4000-8000-000000000012',
          endDate: '2027-01-26',
          kind: 'Project',
          startDate: '2027-01-12',
        },
        {
          commissionId: '20000000-0000-4000-8000-000000000013',
          endDate: '2027-01-27',
          kind: 'Hold',
          startDate: '2027-01-14',
        },
      ],
    })

    expect(schedule.capacity.softLimit).toBeNull()
    expect(schedule.capacity.overlappingCommitments).toHaveLength(3)
    expect(schedule.capacity.exceedsSoftLimit).toBe(false)
    expect(schedule.earliestFeasibleDeliveryDate).toBe(schedule.projectedDeliveryDate)
  })

  it('excludes the current Commission own Hold from overlap count', () => {
    const schedule = calculateCapacity({
      currentCommissionId: '20000000-0000-4000-8000-000000000002',
      referenceDate: '2027-01-05',
      softLimit: 2,
      turnaroundWorkingDays: 5,
      workingSchedule: monToFriJakarta,
      commitments: [
        {
          commissionId: '20000000-0000-4000-8000-000000000002',
          endDate: '2027-01-12',
          kind: 'Hold',
          startDate: '2027-01-05',
        },
        {
          commissionId: '20000000-0000-4000-8000-000000000011',
          endDate: '2027-01-12',
          kind: 'Project',
          startDate: '2027-01-05',
        },
        {
          commissionId: '20000000-0000-4000-8000-000000000012',
          endDate: '2027-01-12',
          kind: 'Project',
          startDate: '2027-01-05',
        },
      ],
    })

    expect(schedule.capacity.overlappingCommitments).toHaveLength(2)
    expect(schedule.capacity.exceedsSoftLimit).toBe(false)
  })

  it('respects calendar exceptions for both projected and earliest feasible dates', () => {
    // Block 2027-01-06 full day WIB (2027-01-05T17:00:00Z .. 2027-01-06T17:00:00Z)
    const withHoliday: WorkingSchedule = {
      ...monToFriJakarta,
      calendarExceptions: [{ endsAt: '2027-01-06T17:00:00Z', startsAt: '2027-01-05T17:00:00Z' }],
    }

    const schedule = calculateCapacity({
      currentCommissionId: '20000000-0000-4000-8000-000000000002',
      referenceDate: '2027-01-04',
      softLimit: 1,
      turnaroundWorkingDays: 5,
      workingSchedule: withHoliday,
      commitments: [
        {
          commissionId: '20000000-0000-4000-8000-000000000011',
          endDate: '2027-01-08',
          kind: 'Project',
          startDate: '2027-01-04',
        },
        {
          commissionId: '20000000-0000-4000-8000-000000000012',
          endDate: '2027-01-08',
          kind: 'Project',
          startDate: '2027-01-04',
        },
      ],
    })

    // Without commitments: Mon 4 -> Tue 5 (1), Wed 6 off, Thu 7 (2), Fri 8 (3), Mon 11 (4), Tue 12 (5)
    expect(schedule.projectedDeliveryDate).toBe('2027-01-12')
    // Earliest feasible starts after 2027-01-08 -> 2027-01-09 (Sat), +5 working days = Fri 2027-01-15
    expect(schedule.earliestFeasibleDeliveryDate).toBe('2027-01-15')
    expect(schedule.capacity.exceedsSoftLimit).toBe(true)
  })

  it('projects a missing proposed delivery from the proposed start using Working Hours', () => {
    const schedule = calculateCapacity({
      commitments: [],
      currentCommissionId: '20000000-0000-4000-8000-000000000002',
      proposedStartDate: '2027-01-15',
      referenceDate: '2027-01-05',
      turnaroundWorkingDays: 2,
      workingSchedule: monToFriJakarta,
    })

    expect(schedule.projectedDeliveryDate).toBe('2027-01-07')
    expect(schedule.proposedDeliveryDate).toBe('2027-01-19')
  })

  it('deduplicates multiple commitments sharing the same commissionId', () => {
    const schedule = calculateCapacity({
      currentCommissionId: '20000000-0000-4000-8000-000000000002',
      referenceDate: '2027-01-05',
      softLimit: 1,
      turnaroundWorkingDays: 5,
      workingSchedule: monToFriJakarta,
      commitments: [
        {
          commissionId: '20000000-0000-4000-8000-000000000011',
          endDate: '2027-01-12',
          kind: 'Project',
          startDate: '2027-01-05',
        },
        {
          commissionId: '20000000-0000-4000-8000-000000000011',
          endDate: '2027-01-12',
          kind: 'Hold',
          startDate: '2027-01-05',
        },
      ],
    })

    expect(schedule.capacity.overlappingCommitments).toHaveLength(1)
    expect(schedule.capacity.exceedsSoftLimit).toBe(false)
  })
})
