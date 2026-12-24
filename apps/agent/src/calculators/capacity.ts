import type { OverlappingCommitment, Schedule } from '../contracts/messages.ts'
import type { WorkingSchedule } from './working-hours.ts'

import { addCalendarDays, compareLocalDates, parseLocalDate } from '../lib/date.ts'
import { projectTurnaroundDate } from './working-hours.ts'

export const DEFAULT_CAPACITY_SOFT_LIMIT = 2

export interface ActiveCommitment extends OverlappingCommitment {
  commissionId: string
}

export interface CalculateCapacityInput {
  currentCommissionId: string
  referenceDate: string
  preferredDeadline?: string
  proposedStartDate?: string
  proposedDeliveryDate?: string
  turnaroundWorkingDays: number
  workingSchedule: WorkingSchedule
  softLimit?: number | null
  commitments: ActiveCommitment[]
}

const MAX_FEASIBILITY_ITERATIONS = 3650

function findOverlappingCommitments(
  windowStart: string,
  windowEnd: string,
  { currentCommissionId, commitments }: CalculateCapacityInput,
): ActiveCommitment[] {
  const seen = new Set<string>()
  const overlapping: ActiveCommitment[] = []
  const start = +parseLocalDate(windowStart)
  const end = +parseLocalDate(windowEnd)
  for (const c of commitments) {
    if (c.commissionId === currentCommissionId || seen.has(c.commissionId)) continue
    const first = +parseLocalDate(c.endDate)
    const last = +parseLocalDate(c.startDate)
    if (Math.min(first, last) <= end && Math.max(first, last) >= start) {
      seen.add(c.commissionId)
      overlapping.push(c)
    }
  }
  return overlapping
}

function findEarliestFeasibleDeliveryDate(
  input: CalculateCapacityInput,
  softLimit: number,
  projectedDeliveryDate: string,
): string {
  const { referenceDate, turnaroundWorkingDays, workingSchedule } = input
  let candidateStart = referenceDate
  let candidateDelivery = projectedDeliveryDate

  for (let i = 0; i < MAX_FEASIBILITY_ITERATIONS; i++) {
    const overlaps = findOverlappingCommitments(candidateStart, candidateDelivery, input)
    if (overlaps.length <= softLimit) return candidateDelivery

    let earliestEnd = overlaps[0]!.endDate
    for (let j = 1; j < overlaps.length; j++) {
      const endDate = overlaps[j]!.endDate
      if (endDate < earliestEnd) earliestEnd = endDate
    }

    const afterEarliestEnd = addCalendarDays(earliestEnd, 1)
    candidateStart =
      compareLocalDates(afterEarliestEnd, candidateStart) > 0
        ? afterEarliestEnd
        : addCalendarDays(candidateStart, 1)
    candidateDelivery = projectTurnaroundDate(
      candidateStart,
      turnaroundWorkingDays,
      workingSchedule,
    )
  }

  throw new Error(
    `Unable to find feasible delivery date from ${referenceDate} within ${MAX_FEASIBILITY_ITERATIONS} iterations`,
  )
}

export function calculateCapacity(input: CalculateCapacityInput): Schedule {
  parseLocalDate(input.referenceDate)
  const softLimit = input.softLimit === undefined ? DEFAULT_CAPACITY_SOFT_LIMIT : input.softLimit
  if (softLimit !== null && (!Number.isInteger(softLimit) || softLimit < 1)) {
    throw new Error(`softLimit must be a positive integer or null, got ${softLimit}`)
  }

  const projectedDeliveryDate = projectTurnaroundDate(
    input.referenceDate,
    input.turnaroundWorkingDays,
    input.workingSchedule,
  )

  const proposedStartDate = input.proposedStartDate ?? input.referenceDate
  const preferredDeliveryDate =
    input.preferredDeadline !== undefined &&
    compareLocalDates(input.preferredDeadline, proposedStartDate) >= 0
      ? input.preferredDeadline
      : undefined
  const proposedDeliveryDate =
    input.proposedDeliveryDate ??
    preferredDeliveryDate ??
    (proposedStartDate === input.referenceDate
      ? projectedDeliveryDate
      : projectTurnaroundDate(
          proposedStartDate,
          input.turnaroundWorkingDays,
          input.workingSchedule,
        ))

  if (compareLocalDates(proposedDeliveryDate, proposedStartDate) < 0) {
    throw new Error(
      `proposedDeliveryDate (${proposedDeliveryDate}) cannot precede proposedStartDate (${proposedStartDate})`,
    )
  }

  const overlappingCommitments = findOverlappingCommitments(
    proposedStartDate,
    proposedDeliveryDate,
    input,
  ).map(({ endDate, kind, startDate }) => ({ endDate, kind, startDate }))

  const exceedsSoftLimit = softLimit !== null && overlappingCommitments.length > softLimit
  const earliestFeasibleDeliveryDate =
    softLimit === null
      ? projectedDeliveryDate
      : findEarliestFeasibleDeliveryDate(input, softLimit, projectedDeliveryDate)

  const schedule: Schedule = {
    earliestFeasibleDeliveryDate,
    projectedDeliveryDate,
    proposedDeliveryDate,
    proposedStartDate,
    referenceDate: input.referenceDate,
    turnaroundWorkingDays: input.turnaroundWorkingDays,
    capacity: {
      exceedsSoftLimit,
      overlappingCommitments,
      softLimit,
    },
  }
  if (input.preferredDeadline !== undefined) {
    schedule.preferredDeadline = input.preferredDeadline
  }
  return schedule
}
