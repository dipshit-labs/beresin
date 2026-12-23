import type { ActiveCommitment } from '../calculators/capacity.ts'
import type {
  CommissionScope,
  ScopedBrief,
  ScopedClarificationReply,
  ScopedServicePolicy,
  ScopedStructuredPricing,
  ScopedWorkingHours,
} from '../db/scoped-repository.ts'

import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

import { calculateCapacity } from '../calculators/capacity.ts'
import { calculateQuote } from '../calculators/quote.ts'
import { getLocalDateInTimeZone, projectTurnaroundDate } from '../calculators/working-hours.ts'

export interface CommissionReadPort {
  readonly scope: CommissionScope
  readBrief: () => Promise<ScopedBrief | null>
  readClarificationReply: () => Promise<ScopedClarificationReply | null>
  readServicePolicy: () => Promise<ScopedServicePolicy | null>
  readStructuredPricing: () => Promise<ScopedStructuredPricing | null>
  readWorkingHours: () => Promise<ScopedWorkingHours | null>
  readWorkload: (asOf?: Date) => Promise<ActiveCommitment[]>
}

export interface CreateCommissionToolsOptions {
  repo: CommissionReadPort
  referenceTime?: Date
}

const ISO_DATE_SCHEMA = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD local date')
const EMPTY_STRICT_INPUT = z.object({}).strict()

export function createCommissionTools({ repo, referenceTime }: CreateCommissionToolsOptions) {
  const resolveNow = () => referenceTime ?? new Date()

  const readBrief = createTool({
    id: 'ReadBrief',
    inputSchema: EMPTY_STRICT_INPUT,
    description:
      'Read the scoped Commission Brief (without client email PII) and attachment metadata.',
    execute: async () => repo.readBrief(),
  })

  const readClarificationReply = createTool({
    id: 'ReadClarificationReply',
    description: 'Read the scoped Clarification round and Client reply, if any exists.',
    inputSchema: EMPTY_STRICT_INPUT,
    execute: async () => repo.readClarificationReply(),
  })

  const readServicePolicy = createTool({
    id: 'ReadServicePolicy',
    inputSchema: EMPTY_STRICT_INPUT,
    description:
      'Read the effective Service Policy (workspaceDefault or serviceSpecific) and default Milestone labels. Policy text is display context only, never a pricing rule.',
    execute: async () => repo.readServicePolicy(),
  })

  const readStructuredPricing = createTool({
    id: 'ReadStructuredPricing',
    inputSchema: EMPTY_STRICT_INPUT,
    description:
      'Read structured Service pricing rules (base price, fixed Add-ons, commercial usage fee, rush fee, turnaround days) without free-text policy terms.',
    execute: async () => repo.readStructuredPricing(),
  })

  const readWorkingHours = createTool({
    id: 'ReadWorkingHours',
    inputSchema: EMPTY_STRICT_INPUT,
    description:
      'Read the Workspace time zone, weekly Working Hours, Calendar Exceptions, and Capacity soft limit.',
    execute: async () => repo.readWorkingHours(),
  })

  const readWorkload = createTool({
    id: 'ReadWorkload',
    inputSchema: EMPTY_STRICT_INPUT,
    description:
      'Read active non-completed Projects and non-expired active Holds in the scoped Workspace (excluding this Commission).',
    execute: async () => repo.readWorkload(resolveNow()),
  })

  const calculateQuoteTool = createTool({
    id: 'CalculateQuote',
    description:
      'Deterministically compute the quote from repository-sourced structured Service pricing, selected Add-on IDs, usage rights, and optional preferred deadline.',
    inputSchema: z
      .object({
        preferredDeadline: ISO_DATE_SCHEMA.optional(),
        selectedAddOnIds: z.array(z.string().uuid()).default([]),
        usageRights: z.enum(['Personal', 'Commercial', 'Unknown']),
      })
      .strict(),
    execute: async input => {
      const [pricing, workingHours] = await Promise.all([
        repo.readStructuredPricing(),
        repo.readWorkingHours(),
      ])
      if (!pricing) {
        throw new Error('Structured pricing unavailable for scoped Commission')
      }
      if (!workingHours) {
        throw new Error('Working hours unavailable for scoped Commission')
      }

      const referenceDate = getLocalDateInTimeZone(resolveNow(), workingHours.timeZone)
      const projectedDeliveryDate = projectTurnaroundDate(
        referenceDate,
        pricing.estimatedTurnaroundDays,
        workingHours,
      )

      return calculateQuote({
        availableAddOns: pricing.addOns,
        basePrice: pricing.basePrice,
        commercialUsageFee: pricing.commercialUsageFee,
        currency: pricing.currency,
        preferredDeadline: input.preferredDeadline,
        projectedDeliveryDate,
        rushFee: pricing.rushFee,
        selectedAddOnIds: input.selectedAddOnIds,
        usageRights: input.usageRights,
      })
    },
  })

  const checkCapacityTool = createTool({
    id: 'CheckCapacity',
    description:
      'Deterministically count overlapping active Projects and active Holds against the Workspace soft limit and project turnaround and earliest feasible delivery dates.',
    inputSchema: z
      .object({
        preferredDeadline: ISO_DATE_SCHEMA.optional(),
        proposedDeliveryDate: ISO_DATE_SCHEMA.optional(),
        proposedStartDate: ISO_DATE_SCHEMA.optional(),
      })
      .strict(),
    execute: async input => {
      const asOf = resolveNow()
      const [pricing, workingHours, commitments] = await Promise.all([
        repo.readStructuredPricing(),
        repo.readWorkingHours(),
        repo.readWorkload(asOf),
      ])
      if (!pricing) {
        throw new Error('Structured pricing unavailable for scoped Commission')
      }
      if (!workingHours) {
        throw new Error('Working hours unavailable for scoped Commission')
      }

      const referenceDate = getLocalDateInTimeZone(asOf, workingHours.timeZone)
      return calculateCapacity({
        commitments,
        currentCommissionId: repo.scope.commissionId,
        preferredDeadline: input.preferredDeadline,
        proposedDeliveryDate: input.proposedDeliveryDate,
        proposedStartDate: input.proposedStartDate,
        referenceDate,
        softLimit: workingHours.capacitySoftLimit,
        turnaroundWorkingDays: pricing.estimatedTurnaroundDays,
        workingSchedule: workingHours,
      })
    },
  })

  return {
    CalculateQuote: calculateQuoteTool,
    CheckCapacity: checkCapacityTool,
    ReadBrief: readBrief,
    ReadClarificationReply: readClarificationReply,
    ReadServicePolicy: readServicePolicy,
    ReadStructuredPricing: readStructuredPricing,
    ReadWorkingHours: readWorkingHours,
    ReadWorkload: readWorkload,
  }
}

export type CommissionTools = ReturnType<typeof createCommissionTools>
