import type { AnalysisResult, Quote, Schedule, UnknownItem } from '../../contracts/messages.ts'
import type { ScopedBrief, ScopedStructuredPricing } from '../../db/scoped-repository.ts'
import type { BriefLanguage } from '../../lib/language.ts'
import type { CommissionRequestContext } from '../request-context.ts'
import type { CommissionModelAdapter } from './model-adapter.ts'

import { z } from 'zod'

import { validateAnalysisResult } from '../../contracts/messages.ts'
import { InvalidRecommendationError } from '../../errors.ts'
import {
  formatUnknownUsageRightsDescription,
  formatUsageRightsTerms,
  getDefaultMilestoneLabels,
} from '../../lib/language.ts'
import { runWithToolCallObserver } from '../tools/tool-call-recorder.ts'
import {
  buildDeterministicWarnings,
  executeToolOrThrow,
  loadAnalysisInputs,
} from './model-adapter.ts'

const briefGapTopicSchema = z.enum([
  'UsageRights',
  'Scope',
  'Deadline',
  'Deliverables',
  'Budget',
  'Other',
])

export const claudeDraftOutputSchema = z.object({
  milestoneLabels: z.array(z.string().min(1)),
  selectedAddOnIds: z.array(z.uuid()).default([]),
  summary: z.string().min(1),
  scope: z.object({
    deliverables: z.array(z.string().min(1)),
    description: z.string().min(1),
    exclusions: z.array(z.string().min(1)),
  }),
  unknowns: z
    .array(
      z.object({
        description: z.string().min(1),
        topic: briefGapTopicSchema,
      }),
    )
    .default([]),
  usageRights: z.object({
    kind: z.enum(['Personal', 'Commercial', 'Unknown']),
    terms: z.string().min(1).optional(),
  }),
})

export type ClaudeDraftOutput = z.infer<typeof claudeDraftOutputSchema>

export interface CommissionAgentGenerateOptions {
  maxSteps: number
  requestContext: CommissionRequestContext
  runId: string
  structuredOutput: {
    jsonPromptInjection: 'auto'
    schema: typeof claudeDraftOutputSchema
  }
}

export interface CommissionAgentLike {
  generate: (
    messages: string,
    options: CommissionAgentGenerateOptions,
  ) => Promise<{ object: unknown }>
}

export interface ClaudeModelAdapterOptions {
  agent: CommissionAgentLike
  maxSteps?: number
}

interface CapturedQuoteCall {
  preferredDeadline: string | undefined
  result: Quote
  selectedAddOnIds: string[]
  usageRights: 'Personal' | 'Commercial' | 'Unknown'
}

interface CapturedScheduleCall {
  preferredDeadline: string | undefined
  proposedDeliveryDate: string | undefined
  proposedStartDate: string | undefined
  result: Schedule
}

interface CapturedDeterministicCalls {
  quotes: CapturedQuoteCall[]
  schedules: CapturedScheduleCall[]
}

const DEFAULT_MAX_STEPS = 8

function normalizeIdList(ids: string[]): string[] {
  return [...new Set(ids)].toSorted()
}

function sameIdSet(a: string[], b: string[]): boolean {
  const left = normalizeIdList(a)
  const right = normalizeIdList(b)
  return left.length === right.length && left.every((id, idx) => id === right[idx])
}

/**
 * Builds a strictly text-only prompt containing Brief text, custom question answers, and attachment
 * metadata (never image/vision content blocks).
 */
export function buildCommissionAnalysisPrompt(brief: ScopedBrief, language: BriefLanguage): string {
  const languageDirective =
    language === 'en'
      ? 'Write narrative fields in English (matching the Brief).'
      : 'Write narrative fields in the same language as the Brief (defaulting to Bahasa Indonesia if unclear).'
  const answerLines =
    brief.answers.length === 0 ? ['- (none)'] : brief.answers.map(a => `- ${a.prompt}: ${a.value}`)
  const attachmentLines =
    brief.attachments.length === 0
      ? ['- (none)']
      : brief.attachments.map(a => `- ${a.fileName} (${a.contentType}, ${a.sizeBytes} bytes)`)

  return [
    `Analyze this Commission Request and produce a structured private Draft recommendation. ${languageDirective}`,
    'Call the scoped read-only tools as needed to verify Service Policy, structured pricing, Working Hours, and workload.',
    'Always call CalculateQuote and CheckCapacity for prices and schedules. Never infer charges from free-text Service Policy prose.',
    'Do not perform visual or image analysis on attachments. Use only text and the metadata listed below.',
    'Do not expose hidden reasoning, negotiate, or promise binding terms.',
    '',
    `Service: ${brief.serviceTitle}`,
    `Preferred deadline: ${brief.preferredDeadline ?? 'none'}`,
    `Client budget: ${brief.budgetAmount !== null && brief.budgetCurrency ? `${brief.budgetAmount} ${brief.budgetCurrency}` : 'not provided'}`,
    '',
    'Brief description:',
    brief.description,
    '',
    'Custom question answers:',
    ...answerLines,
    '',
    `Attachments (count: ${brief.attachments.length}, metadata only):`,
    ...attachmentLines,
  ].join('\n')
}

function assertKnownAddOns(selectedAddOnIds: string[], pricing: ScopedStructuredPricing): void {
  const knownIds = new Set(pricing.addOns.map(a => a.id))
  for (const id of selectedAddOnIds) {
    if (!knownIds.has(id)) {
      throw new InvalidRecommendationError(`Unknown Add-on ID ${id} not in Service catalog`)
    }
  }
}

export function createClaudeCommissionModelAdapter(
  options: ClaudeModelAdapterOptions,
): CommissionModelAdapter {
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS

  return {
    async analyze({ requestContext, scope, tools }) {
      const { brief, language, policy, pricing } = await loadAnalysisInputs(
        tools,
        requestContext,
        scope,
      )
      const prompt = buildCommissionAnalysisPrompt(brief, language)
      const preferredDeadline = brief.preferredDeadline ?? undefined
      const captured: CapturedDeterministicCalls = { quotes: [], schedules: [] }

      const response = await runWithToolCallObserver(
        {
          onToolResult: (toolName, input, result) => {
            if (
              toolName === 'CalculateQuote' &&
              result &&
              typeof input === 'object' &&
              input !== null
            ) {
              const args = input as {
                preferredDeadline?: string
                selectedAddOnIds?: string[]
                usageRights: 'Personal' | 'Commercial' | 'Unknown'
              }
              captured.quotes.push({
                preferredDeadline: args.preferredDeadline,
                result: result as Quote,
                selectedAddOnIds: args.selectedAddOnIds ?? [],
                usageRights: args.usageRights,
              })
            }
            if (
              toolName === 'CheckCapacity' &&
              result &&
              typeof input === 'object' &&
              input !== null
            ) {
              const args = input as {
                preferredDeadline?: string
                proposedDeliveryDate?: string
                proposedStartDate?: string
              }
              captured.schedules.push({
                preferredDeadline: args.preferredDeadline,
                proposedDeliveryDate: args.proposedDeliveryDate,
                proposedStartDate: args.proposedStartDate,
                result: result as Schedule,
              })
            }
          },
        },
        () =>
          options.agent.generate(prompt, {
            maxSteps,
            requestContext,
            runId: scope.runId,
            structuredOutput: {
              jsonPromptInjection: 'auto',
              schema: claudeDraftOutputSchema,
            },
          }),
      )

      const parsed = claudeDraftOutputSchema.safeParse(response.object)
      if (!parsed.success) {
        const issueSummary = parsed.error.issues
          .map(issue => `${issue.path.join('.') || 'root'}: ${issue.message}`)
          .join('; ')
        throw new InvalidRecommendationError(
          `Claude structured output failed validation: ${issueSummary}`,
        )
      }

      const draft = parsed.data
      const selectedAddOnIds = normalizeIdList(draft.selectedAddOnIds)
      assertKnownAddOns(selectedAddOnIds, pricing)

      const matchedQuote = captured.quotes.find(
        q =>
          q.usageRights === draft.usageRights.kind &&
          q.preferredDeadline === preferredDeadline &&
          sameIdSet(q.selectedAddOnIds, selectedAddOnIds),
      )

      const matchedSchedule = captured.schedules.find(
        s =>
          s.preferredDeadline === preferredDeadline &&
          s.proposedStartDate === undefined &&
          s.proposedDeliveryDate === undefined,
      )

      const [quote, schedule] = await Promise.all([
        matchedQuote
          ? Promise.resolve(matchedQuote.result)
          : executeToolOrThrow(
              'CalculateQuote',
              tools.CalculateQuote.execute!(
                {
                  preferredDeadline,
                  selectedAddOnIds,
                  usageRights: draft.usageRights.kind,
                },
                { requestContext },
              ),
            ),
        matchedSchedule
          ? Promise.resolve(matchedSchedule.result)
          : executeToolOrThrow(
              'CheckCapacity',
              tools.CheckCapacity.execute!(
                {
                  preferredDeadline,
                },
                { requestContext },
              ),
            ),
      ])

      const unknowns: UnknownItem[] = [...draft.unknowns]
      if (draft.usageRights.kind === 'Unknown' && !unknowns.some(u => u.topic === 'UsageRights')) {
        unknowns.push({
          description: formatUnknownUsageRightsDescription(language),
          topic: 'UsageRights',
        })
      }

      const warnings = buildDeterministicWarnings(brief, quote, schedule, unknowns, language)
      const revisions: AnalysisResult['recommendation']['revisions'] = {
        includedRevisions: policy.includedRevisions,
      }
      if (policy.extraRevisionPrice !== null) {
        revisions.extraRevisionPrice = policy.extraRevisionPrice
      }

      const milestoneLabels =
        draft.milestoneLabels.length > 0
          ? draft.milestoneLabels
          : policy.defaultMilestoneLabels.length > 0
            ? policy.defaultMilestoneLabels
            : getDefaultMilestoneLabels(language)

      return validateAnalysisResult({
        quote,
        schedule,
        unknowns,
        warnings,
        recommendation: {
          milestoneLabels,
          revisions,
          scope: draft.scope,
          summary: draft.summary,
          usageRights: {
            kind: draft.usageRights.kind,
            terms:
              draft.usageRights.terms ?? formatUsageRightsTerms(language, draft.usageRights.kind),
          },
          ...(policy.terms ? { servicePolicyTerms: policy.terms } : {}),
        },
      })
    },
  }
}
