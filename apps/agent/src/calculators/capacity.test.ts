import type { ActiveCommitment, CalculateCapacityInput } from './capacity.ts'

import { describe, expect, it } from 'vitest'

import { MON_TO_FRI_JAKARTA, WORKSPACE_A } from '../../test/fixtures.ts'
import { calculateCapacity } from './capacity.ts'

const a = WORKSPACE_A

function capacity(overrides: Partial<CalculateCapacityInput>) {
  return calculateCapacity({
    commitments: [],
    currentCommissionId: a.ambiguousCommissionId,
    referenceDate: '2027-01-05',
    softLimit: 2,
    turnaroundWorkingDays: 5,
    workingSchedule: MON_TO_FRI_JAKARTA,
    ...overrides,
  })
}

function commitment(
  commissionId: string,
  kind: ActiveCommitment['kind'],
  startDate: string,
  endDate: string,
): ActiveCommitment {
  return { commissionId, endDate, kind, startDate }
}

const ambiguousCommitments = [
  commitment(a.project1CommissionId, 'Project', '2027-01-12', '2027-01-21'),
  commitment(a.project2CommissionId, 'Project', '2027-01-12', '2027-01-26'),
  commitment(a.activeHoldCommissionId, 'Hold', '2027-01-14', '2027-01-27'),
]

describe('deterministic capacity and feasibility calculator', () => {
  it('matches clear-brief fixture with zero overlaps', () => {
    const schedule = capacity({
      currentCommissionId: a.clearCommissionId,
      preferredDeadline: '2027-01-11',
      referenceDate: '2027-01-04',
      softLimit: undefined,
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
    const schedule = capacity({
      commitments: ambiguousCommitments,
      preferredDeadline: '2027-01-15',
      turnaroundWorkingDays: 10,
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
    const schedule = capacity({
      preferredDeadline: '2027-01-15',
      commitments: [
        commitment(a.project1CommissionId, 'Project', '2027-01-10', '2027-01-16'),
        commitment(a.project2CommissionId, 'Hold', '2027-01-12', '2027-01-20'),
      ],
    })

    expect(schedule.capacity.overlappingCommitments).toHaveLength(2)
    expect(schedule.capacity.exceedsSoftLimit).toBe(false)
    expect(schedule.earliestFeasibleDeliveryDate).toBe(schedule.projectedDeliveryDate)
  })

  it('disables warnings and feasibility push-out when softLimit is null while still listing overlaps', () => {
    const schedule = capacity({
      commitments: ambiguousCommitments,
      preferredDeadline: '2027-01-15',
      softLimit: null,
      turnaroundWorkingDays: 10,
    })

    expect(schedule.capacity.softLimit).toBeNull()
    expect(schedule.capacity.overlappingCommitments).toHaveLength(3)
    expect(schedule.capacity.exceedsSoftLimit).toBe(false)
    expect(schedule.earliestFeasibleDeliveryDate).toBe(schedule.projectedDeliveryDate)
  })

  it('excludes the current Commission own Hold from overlap count', () => {
    const schedule = capacity({
      commitments: [
        commitment(a.ambiguousCommissionId, 'Hold', '2027-01-05', '2027-01-12'),
        commitment(a.project1CommissionId, 'Project', '2027-01-05', '2027-01-12'),
        commitment(a.project2CommissionId, 'Project', '2027-01-05', '2027-01-12'),
      ],
    })

    expect(schedule.capacity.overlappingCommitments).toHaveLength(2)
    expect(schedule.capacity.exceedsSoftLimit).toBe(false)
  })

  it('respects calendar exceptions for both projected and earliest feasible dates', () => {
    // Block 2027-01-06 full day WIB (2027-01-05T17:00:00Z .. 2027-01-06T17:00:00Z)
    const workingSchedule = {
      ...MON_TO_FRI_JAKARTA,
      calendarExceptions: [{ endsAt: '2027-01-06T17:00:00Z', startsAt: '2027-01-05T17:00:00Z' }],
    }

    const schedule = capacity({
      referenceDate: '2027-01-04',
      softLimit: 1,
      workingSchedule,
      commitments: [
        commitment(a.project1CommissionId, 'Project', '2027-01-04', '2027-01-08'),
        commitment(a.project2CommissionId, 'Project', '2027-01-04', '2027-01-08'),
      ],
    })

    // Without commitments: Mon 4 -> Tue 5 (1), Wed 6 off, Thu 7 (2), Fri 8 (3), Mon 11 (4), Tue 12 (5)
    expect(schedule.projectedDeliveryDate).toBe('2027-01-12')
    // Earliest feasible starts after 2027-01-08 -> 2027-01-09 (Sat), +5 working days = Fri 2027-01-15
    expect(schedule.earliestFeasibleDeliveryDate).toBe('2027-01-15')
    expect(schedule.capacity.exceedsSoftLimit).toBe(true)
  })

  it('projects a missing proposed delivery from the proposed start using Working Hours', () => {
    const schedule = capacity({
      proposedStartDate: '2027-01-15',
      turnaroundWorkingDays: 2,
    })

    expect(schedule.projectedDeliveryDate).toBe('2027-01-07')
    expect(schedule.earliestFeasibleDeliveryDate).toBe('2027-01-07')
    expect(schedule.proposedDeliveryDate).toBe('2027-01-19')
  })

  it('deduplicates multiple commitments sharing the same commissionId', () => {
    const schedule = capacity({
      softLimit: 1,
      commitments: [
        commitment(a.project1CommissionId, 'Project', '2027-01-05', '2027-01-12'),
        commitment(a.project1CommissionId, 'Hold', '2027-01-05', '2027-01-12'),
      ],
    })

    expect(schedule.capacity.overlappingCommitments).toHaveLength(1)
    expect(schedule.capacity.exceedsSoftLimit).toBe(false)
  })

  it('counts commitments touching either end of the proposed window', () => {
    const schedule = capacity({
      proposedDeliveryDate: '2027-01-12',
      proposedStartDate: '2027-01-08',
      commitments: [
        commitment(a.project1CommissionId, 'Project', '2027-01-05', '2027-01-08'),
        commitment(a.activeHoldCommissionId, 'Hold', '2027-01-12', '2027-01-14'),
      ],
    })
    expect(schedule.capacity.overlappingCommitments).toEqual([
      { endDate: '2027-01-08', kind: 'Project', startDate: '2027-01-05' },
      { endDate: '2027-01-14', kind: 'Hold', startDate: '2027-01-12' },
    ])
  })
})
