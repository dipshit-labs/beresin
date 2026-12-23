import type { ActiveCommitment } from '../../calculators/capacity.ts'
import type {
  CommissionScope,
  ScopedBrief,
  ScopedClarificationReply,
  ScopedServicePolicy,
  ScopedStructuredPricing,
  ScopedWorkingHours,
} from '../../db/scoped-repository.ts'

import { createTool } from '@mastra/core/tools'
import { z } from 'zod'

import { calculateCapacity } from '../../calculators/capacity.ts'
import { calculateQuote } from '../../calculators/quote.ts'
import { projectTurnaroundDate } from '../../calculators/working-hours.ts'
import { getLocalDateInTimeZone } from '../../lib/date.ts'
import { commissionRequestContextSchema, readCommissionRequestContext } from '../request-context.ts'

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
  createRepository: (scope: CommissionScope) => CommissionReadPort
}

const ISO_DATE_SCHEMA = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD local date')
const EMPTY_STRICT_INPUT = z.object({}).strict()

const dayOfWeekSchema = z.enum([
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
])

const feeRuleSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('fixed'),
    amount: z.number(),
  }),
  z.object({
    type: z.literal('percentage'),
    basisPoints: z.number(),
  }),
])

const scopedBriefOutputSchema = z
  .object({
    budgetAmount: z.number().nullable(),
    budgetCurrency: z.string().nullable(),
    clientName: z.string(),
    commissionId: z.string(),
    description: z.string(),
    preferredDeadline: z.string().nullable(),
    serviceTitle: z.string(),
    submittedAt: z.string(),
    version: z.number().int().positive(),
    workspaceId: z.string(),
    answers: z.array(
      z.object({
        type: z.enum(['short_text', 'long_text', 'single_choice']),
        prompt: z.string(),
        questionKey: z.string(),
        value: z.string(),
      }),
    ),
    attachments: z.array(
      z.object({
        contentType: z.string(),
        fileId: z.string(),
        fileName: z.string(),
        position: z.number().int().nonnegative(),
        sizeBytes: z.number().int().nonnegative(),
      }),
    ),
  })
  .nullable()

const scopedClarificationReplyOutputSchema = z
  .object({
    answeredAt: z.string().nullable(),
    clarificationId: z.string(),
    replyRevision: z.number().int().nonnegative(),
    status: z.enum(['Pending', 'Answered', 'Bypassed']),
    answers: z
      .array(
        z.object({
          answer: z.string(),
          questionId: z.string(),
        }),
      )
      .nullable(),
    questions: z.array(
      z.object({
        question: z.string(),
        questionId: z.string(),
        topic: z.string(),
      }),
    ),
  })
  .nullable()

const scopedServicePolicyOutputSchema = z
  .object({
    defaultMilestoneLabels: z.array(z.string()),
    extraRevisionPrice: z.number().nullable(),
    includedRevisions: z.number().int().nonnegative(),
    policySource: z.enum(['workspaceDefault', 'serviceSpecific']),
    terms: z.string(),
  })
  .nullable()

const scopedStructuredPricingOutputSchema = z
  .object({
    basePrice: z.number(),
    commercialUsageFee: feeRuleSchema,
    currency: z.string(),
    estimatedTurnaroundDays: z.number().int().positive(),
    rushFee: feeRuleSchema.nullable(),
    addOns: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        price: z.number(),
      }),
    ),
  })
  .nullable()

const scopedWorkingHoursOutputSchema = z
  .object({
    capacitySoftLimit: z.number().int().positive().nullable(),
    timeZone: z.string(),
    calendarExceptions: z.array(
      z.object({
        endsAt: z.string(),
        startsAt: z.string(),
      }),
    ),
    workingHours: z.array(
      z.object({
        dayOfWeek: dayOfWeekSchema,
        endTime: z.string(),
        startTime: z.string(),
      }),
    ),
  })
  .nullable()

const activeCommitmentsOutputSchema = z.array(
  z.object({
    commissionId: z.string(),
    endDate: z.string(),
    kind: z.enum(['Project', 'Hold']),
    startDate: z.string(),
  }),
)

const quoteOutputSchema = z.object({
  baseAmount: z.number(),
  currency: z.string(),
  rushFeeAmount: z.number(),
  totalAmount: z.number().nullable(),
  usageRightsAmount: z.number().nullable(),
  addOns: z.array(
    z.object({
      id: z.string(),
      amount: z.number(),
      label: z.string(),
    }),
  ),
})

const scheduleOutputSchema = z.object({
  earliestFeasibleDeliveryDate: z.string(),
  preferredDeadline: z.string().optional(),
  projectedDeliveryDate: z.string(),
  proposedDeliveryDate: z.string(),
  proposedStartDate: z.string(),
  referenceDate: z.string(),
  turnaroundWorkingDays: z.number().int().positive(),
  capacity: z.object({
    exceedsSoftLimit: z.boolean(),
    softLimit: z.number().int().positive().nullable(),
    overlappingCommitments: z.array(
      z.object({
        endDate: z.string(),
        kind: z.enum(['Project', 'Hold']),
        startDate: z.string(),
      }),
    ),
  }),
})

function resolveExecutionContext(
  createRepository: (scope: CommissionScope) => CommissionReadPort,
  requestContext: Parameters<typeof readCommissionRequestContext>[0] | undefined,
): {
  referenceTime: Date
  repo: CommissionReadPort
  scope: CommissionScope
} {
  if (!requestContext) {
    throw new Error('Missing Mastra requestContext for scoped Commission tool')
  }
  const { referenceTime, scope } = readCommissionRequestContext(requestContext)
  return {
    referenceTime,
    repo: createRepository(scope),
    scope,
  }
}

export function createCommissionTools({ createRepository }: CreateCommissionToolsOptions) {
  const readBrief = createTool({
    id: 'ReadBrief',
    inputSchema: EMPTY_STRICT_INPUT,
    outputSchema: scopedBriefOutputSchema,
    requestContextSchema: commissionRequestContextSchema,
    description:
      'Read the scoped Commission Brief (without client email PII) and attachment metadata.',
    execute: async (_inputData, context) => {
      const { repo } = resolveExecutionContext(createRepository, context?.requestContext)
      return repo.readBrief()
    },
  })

  const readClarificationReply = createTool({
    id: 'ReadClarificationReply',
    description: 'Read the scoped Clarification round and Client reply, if any exists.',
    inputSchema: EMPTY_STRICT_INPUT,
    outputSchema: scopedClarificationReplyOutputSchema,
    requestContextSchema: commissionRequestContextSchema,
    execute: async (_inputData, context) => {
      const { repo } = resolveExecutionContext(createRepository, context?.requestContext)
      return repo.readClarificationReply()
    },
  })

  const readServicePolicy = createTool({
    id: 'ReadServicePolicy',
    inputSchema: EMPTY_STRICT_INPUT,
    outputSchema: scopedServicePolicyOutputSchema,
    requestContextSchema: commissionRequestContextSchema,
    description:
      'Read the effective Service Policy (workspaceDefault or serviceSpecific) and default Milestone labels. Policy text is display context only, never a pricing rule.',
    execute: async (_inputData, context) => {
      const { repo } = resolveExecutionContext(createRepository, context?.requestContext)
      return repo.readServicePolicy()
    },
  })

  const readStructuredPricing = createTool({
    id: 'ReadStructuredPricing',
    inputSchema: EMPTY_STRICT_INPUT,
    outputSchema: scopedStructuredPricingOutputSchema,
    requestContextSchema: commissionRequestContextSchema,
    description:
      'Read structured Service pricing rules (base price, fixed Add-ons, commercial usage fee, rush fee, turnaround days) without free-text policy terms.',
    execute: async (_inputData, context) => {
      const { repo } = resolveExecutionContext(createRepository, context?.requestContext)
      return repo.readStructuredPricing()
    },
  })

  const readWorkingHours = createTool({
    id: 'ReadWorkingHours',
    inputSchema: EMPTY_STRICT_INPUT,
    outputSchema: scopedWorkingHoursOutputSchema,
    requestContextSchema: commissionRequestContextSchema,
    description:
      'Read the Workspace time zone, weekly Working Hours, Calendar Exceptions, and Capacity soft limit.',
    execute: async (_inputData, context) => {
      const { repo } = resolveExecutionContext(createRepository, context?.requestContext)
      return repo.readWorkingHours()
    },
  })

  const readWorkload = createTool({
    id: 'ReadWorkload',
    inputSchema: EMPTY_STRICT_INPUT,
    outputSchema: activeCommitmentsOutputSchema,
    requestContextSchema: commissionRequestContextSchema,
    description:
      'Read active non-completed Projects and non-expired active Holds in the scoped Workspace (excluding this Commission).',
    execute: async (_inputData, context) => {
      const { referenceTime, repo } = resolveExecutionContext(
        createRepository,
        context?.requestContext,
      )
      return repo.readWorkload(referenceTime)
    },
  })

  const calculateQuoteTool = createTool({
    id: 'CalculateQuote',
    outputSchema: quoteOutputSchema,
    requestContextSchema: commissionRequestContextSchema,
    description:
      'Deterministically compute the quote from repository-sourced structured Service pricing, selected Add-on IDs, usage rights, and optional preferred deadline.',
    inputSchema: z
      .object({
        preferredDeadline: ISO_DATE_SCHEMA.optional().describe(
          'Optional client preferred delivery date in YYYY-MM-DD local workspace format.',
        ),
        selectedAddOnIds: z
          .array(z.uuid())
          .default([])
          .describe('UUIDs of selected catalog Add-ons returned by ReadStructuredPricing.'),
        usageRights: z
          .enum(['Personal', 'Commercial', 'Unknown'])
          .describe(
            'Confirmed usage rights kind from the Brief or Clarification reply; use Unknown when ambiguous.',
          ),
      })
      .strict(),
    execute: async (input, context) => {
      const { referenceTime, repo } = resolveExecutionContext(
        createRepository,
        context?.requestContext,
      )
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

      const referenceDate = getLocalDateInTimeZone(referenceTime, workingHours.timeZone)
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
    outputSchema: scheduleOutputSchema,
    requestContextSchema: commissionRequestContextSchema,
    description:
      'Deterministically count overlapping active Projects and active Holds against the Workspace soft limit and project turnaround and earliest feasible delivery dates.',
    inputSchema: z
      .object({
        preferredDeadline: ISO_DATE_SCHEMA.optional().describe(
          'Optional client preferred delivery date in YYYY-MM-DD local workspace format.',
        ),
        proposedDeliveryDate: ISO_DATE_SCHEMA.optional().describe(
          'Optional proposed delivery date in YYYY-MM-DD local workspace format.',
        ),
        proposedStartDate: ISO_DATE_SCHEMA.optional().describe(
          'Optional proposed start date in YYYY-MM-DD local workspace format.',
        ),
      })
      .strict(),
    execute: async (input, context) => {
      const { referenceTime, repo, scope } = resolveExecutionContext(
        createRepository,
        context?.requestContext,
      )
      const [pricing, workingHours, commitments] = await Promise.all([
        repo.readStructuredPricing(),
        repo.readWorkingHours(),
        repo.readWorkload(referenceTime),
      ])
      if (!pricing) {
        throw new Error('Structured pricing unavailable for scoped Commission')
      }
      if (!workingHours) {
        throw new Error('Working hours unavailable for scoped Commission')
      }

      const referenceDate = getLocalDateInTimeZone(referenceTime, workingHours.timeZone)
      return calculateCapacity({
        commitments,
        currentCommissionId: scope.commissionId,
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
