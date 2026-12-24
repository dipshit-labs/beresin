import type { ActiveCommitment } from '../../calculators/capacity.ts'
import type { ToolName } from '../../contracts/messages.ts'
import type {
  CommissionScope,
  ScopedBrief,
  ScopedClarificationReply,
  ScopedServicePolicy,
  ScopedStructuredPricing,
  ScopedWorkingHours,
} from '../../db/scoped-repository.ts'

import { createTool } from '@mastra/core/tools'
import { AsyncLocalStorage } from 'node:async_hooks'
import { z } from 'zod'

import { commissionRequestContextSchema, readCommissionRequestContext } from '../request-context.ts'
import { observeToolCall } from './tool-call-recorder.ts'

export interface CommissionReadPort {
  readonly scope: CommissionScope
  readBrief: () => Promise<ScopedBrief | null>
  readClarificationReply: () => Promise<ScopedClarificationReply | null>
  readServicePolicy: () => Promise<ScopedServicePolicy | null>
  readStructuredPricing: () => Promise<ScopedStructuredPricing | null>
  readWorkingHours: () => Promise<ScopedWorkingHours | null>
  readWorkload: (asOf?: Date) => Promise<ActiveCommitment[]>
}

interface CreateCommissionToolsOptions {
  createRepository: (scope: CommissionScope) => CommissionReadPort
}

// Mastra may copy the RequestContext. Keep validated reads in the attempt's async scope
// so the tools can reuse them without putting the Client reply in the RequestContext.
interface CommissionDraftReads {
  runId: string
  pricing: ScopedStructuredPricing
  reply: ScopedClarificationReply | null
}

const draftReads = new AsyncLocalStorage<CommissionDraftReads>()

export function runWithCommissionDraftReads<T>(reads: CommissionDraftReads, generate: () => T): T {
  return draftReads.run(reads, generate)
}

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

export function createCommissionTools({ createRepository }: CreateCommissionToolsOptions) {
  function readTool<T>(
    id: ToolName,
    description: string,
    outputSchema: z.ZodType<T>,
    read: (scope: CommissionScope, referenceTime: Date) => NoInfer<T> | Promise<NoInfer<T>>,
  ) {
    const tool = createTool({
      id,
      description,
      inputSchema: EMPTY_STRICT_INPUT,
      outputSchema,
      requestContextSchema: commissionRequestContextSchema,
      execute: async (_, { requestContext }) => {
        const { scope, referenceTime } = readCommissionRequestContext(requestContext)
        return read(scope, referenceTime)
      },
    })
    // Wrap the SDK's execute, not the repository callback, to record output validation failures.
    const execute = tool.execute!
    tool.execute = (input, context) => observeToolCall(id, () => execute(input, context))
    return tool
  }

  return {
    ReadBrief: readTool(
      'ReadBrief',
      'Read the scoped Commission Brief and text-only attachment metadata.',
      scopedBriefOutputSchema,
      scope => createRepository(scope).readBrief(),
    ),
    ReadClarificationReply: readTool(
      'ReadClarificationReply',
      'Read the exact Answered Client reply bound to this run, if one was selected.',
      scopedClarificationReplyOutputSchema,
      async scope => {
        const { clarificationId, replyRevision } = scope
        if (clarificationId === undefined || replyRevision === undefined) return null

        const snapshot = draftReads.getStore()
        const reply =
          snapshot?.runId === scope.runId
            ? snapshot.reply
            : await createRepository(scope).readClarificationReply()
        return reply?.status === 'Answered' &&
          reply.clarificationId === clarificationId &&
          reply.replyRevision === replyRevision &&
          reply.answers !== null
          ? reply
          : null
      },
    ),
    ReadServicePolicy: readTool(
      'ReadServicePolicy',
      'Read Service Policy and default Milestone labels. Policy text is never a pricing rule.',
      scopedServicePolicyOutputSchema,
      scope => createRepository(scope).readServicePolicy(),
    ),
    ReadStructuredPricing: readTool(
      'ReadStructuredPricing',
      'Read Designer-set structured pricing, Add-on catalog IDs and labels, and turnaround days.',
      scopedStructuredPricingOutputSchema,
      scope => {
        const snapshot = draftReads.getStore()
        return snapshot?.runId === scope.runId
          ? snapshot.pricing
          : createRepository(scope).readStructuredPricing()
      },
    ),
    ReadWorkingHours: readTool(
      'ReadWorkingHours',
      'Read the Workspace time zone, Working Hours, Calendar Exceptions, and Capacity soft limit.',
      scopedWorkingHoursOutputSchema,
      scope => createRepository(scope).readWorkingHours(),
    ),
    ReadWorkload: readTool(
      'ReadWorkload',
      'Read active Projects and Holds in the scoped Workspace, excluding this Commission.',
      activeCommitmentsOutputSchema,
      (scope, referenceTime) => createRepository(scope).readWorkload(referenceTime),
    ),
  }
}

export type CommissionTools = ReturnType<typeof createCommissionTools>
