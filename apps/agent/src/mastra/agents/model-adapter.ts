import type { ValidationError } from '@mastra/core/tools'

import type {
  AnalysisResult,
  Quote,
  Schedule,
  UnknownItem,
  UsageRightsKind,
  WarningItem,
} from '../../contracts/messages.ts'
import type {
  CommissionScope,
  ScopedBrief,
  ScopedServicePolicy,
  ScopedStructuredPricing,
} from '../../db/scoped-repository.ts'
import type { BriefLanguage } from '../../lib/language.ts'
import type { CommissionRequestContext } from '../request-context.ts'
import type { CommissionTools } from '../tools/commission-tools.ts'

import { isValidationError } from '@mastra/core/tools'

import { validateAnalysisResult } from '../../contracts/messages.ts'
import { DataUnavailableError, ToolExecutionError } from '../../errors.ts'
import {
  detectBriefLanguage,
  formatDeterministicWarning,
  formatUnknownUsageRightsDescription,
  formatUsageRightsTerms,
  getDefaultExclusions,
  getDefaultMilestoneLabels,
} from '../../lib/language.ts'
import { isRushDeadline } from '../tools/tool-call-recorder.ts'

export interface AnalyzeCommissionContext {
  scope: CommissionScope
  tools: CommissionTools
  requestContext: CommissionRequestContext
  referenceTime: Date
}

export interface CommissionModelAdapter {
  analyze: (ctx: AnalyzeCommissionContext) => Promise<AnalysisResult>
}

export interface StubModelOverrides {
  usageRights?: UsageRightsKind
  selectedAddOnIds?: string[]
  unknowns?: UnknownItem[]
  exclusions?: string[]
}

export interface StubModelAdapterOptions {
  overridesByCommissionId?: Record<string, StubModelOverrides>
}

export async function executeToolOrThrow<T>(
  toolName: string,
  promise: Promise<T | ValidationError<unknown> | void>,
): Promise<Exclude<T, ValidationError<unknown> | void>> {
  const result = await promise
  if (isValidationError(result)) {
    throw new ToolExecutionError(`Tool ${toolName} validation failed: ${result.message}`)
  }
  return result as Exclude<T, ValidationError<unknown> | void>
}

function inferUsageRights(brief: ScopedBrief): UsageRightsKind {
  for (const answer of brief.answers) {
    const normalized = answer.value.toLowerCase()
    if (normalized.includes('komersial') || normalized.includes('commercial')) {
      return 'Commercial'
    }
    if (normalized.includes('pribadi') || normalized.includes('personal')) {
      return 'Personal'
    }
  }

  const description = brief.description.toLowerCase()
  if (description.includes('belum pasti') || description.includes('belum jelas')) {
    return 'Unknown'
  }
  if (
    description.includes('komersial') ||
    description.includes('commercial') ||
    description.includes('brand') ||
    description.includes('promosi') ||
    description.includes('iklan')
  ) {
    return 'Commercial'
  }
  if (description.includes('pribadi') || description.includes('personal')) {
    return 'Personal'
  }
  return 'Unknown'
}

export async function loadAnalysisInputs(
  tools: CommissionTools,
  requestContext: CommissionRequestContext,
  scope: CommissionScope,
): Promise<{
  brief: ScopedBrief
  language: BriefLanguage
  policy: ScopedServicePolicy
  pricing: ScopedStructuredPricing
}> {
  const [brief, policy, pricing] = await Promise.all([
    executeToolOrThrow('ReadBrief', tools.ReadBrief.execute!({}, { requestContext })),
    executeToolOrThrow(
      'ReadServicePolicy',
      tools.ReadServicePolicy.execute!({}, { requestContext }),
    ),
    executeToolOrThrow(
      'ReadStructuredPricing',
      tools.ReadStructuredPricing.execute!({}, { requestContext }),
    ),
  ])

  if (!brief) {
    throw new DataUnavailableError(`Brief not found for scoped Commission ${scope.commissionId}`)
  }
  if (!policy) {
    throw new DataUnavailableError(
      `Service Policy not found for scoped Commission ${scope.commissionId}`,
    )
  }
  if (!pricing) {
    throw new DataUnavailableError(
      `Structured pricing not found for scoped Commission ${scope.commissionId}`,
    )
  }

  const language = detectBriefLanguage(
    brief.description,
    brief.answers.map(a => a.value),
  )

  return { brief, language, policy, pricing }
}

export function buildDeterministicWarnings(
  brief: ScopedBrief,
  quote: Quote,
  schedule: Schedule,
  unknowns: UnknownItem[],
  language: BriefLanguage = 'id',
): WarningItem[] {
  const warnings: WarningItem[] = []
  if (schedule.capacity.exceedsSoftLimit) {
    warnings.push(
      formatDeterministicWarning(language, {
        code: 'CapacityExceeded',
        overlappingCount: schedule.capacity.overlappingCommitments.length,
        softLimit: schedule.capacity.softLimit,
      }),
    )
  }
  if (isRushDeadline(schedule) && schedule.preferredDeadline !== undefined) {
    warnings.push(
      formatDeterministicWarning(language, {
        code: 'RushDeadline',
        preferredDeadline: schedule.preferredDeadline,
        projectedDeliveryDate: schedule.projectedDeliveryDate,
      }),
    )
  }
  if (
    brief.budgetAmount !== null &&
    brief.budgetCurrency === quote.currency &&
    quote.totalAmount !== null &&
    quote.totalAmount > brief.budgetAmount
  ) {
    warnings.push(
      formatDeterministicWarning(language, {
        budgetAmount: brief.budgetAmount,
        code: 'BudgetExceeded',
        currency: quote.currency,
        totalAmount: quote.totalAmount,
      }),
    )
  }
  if (unknowns.length > 0) {
    warnings.push(
      formatDeterministicWarning(language, {
        code: 'BriefGap',
        unknownCount: unknowns.length,
      }),
    )
  }
  return warnings
}

function formatAttachmentScopeNote(brief: ScopedBrief, language: BriefLanguage): string {
  if (brief.attachments.length === 0) {
    return ''
  }
  const types = [...new Set(brief.attachments.map(a => a.contentType))].join(', ')
  return language === 'en'
    ? ` (${brief.attachments.length} attachment metadata recorded: ${types}; visual inspection excluded for MVP.)`
    : ` (${brief.attachments.length} metadata lampiran tercatat: ${types}; analisis visual dikecualikan untuk MVP.)`
}

/**
 * Deterministic stubbed Claude adapter for independent local development and tests. Executes the
 * real scoped Mastra tools via RequestContext without calling Anthropic.
 */
export function createStubCommissionModelAdapter(
  options: StubModelAdapterOptions = {},
): CommissionModelAdapter {
  return {
    async analyze({ requestContext, scope, tools }) {
      const { brief, language, policy } = await loadAnalysisInputs(tools, requestContext, scope)
      const override = options.overridesByCommissionId?.[scope.commissionId]
      const usageRights = override?.usageRights ?? inferUsageRights(brief)
      const selectedAddOnIds = override?.selectedAddOnIds ?? []
      const preferredDeadline = brief.preferredDeadline ?? undefined

      const [quote, schedule] = await Promise.all([
        executeToolOrThrow(
          'CalculateQuote',
          tools.CalculateQuote.execute!(
            {
              preferredDeadline,
              selectedAddOnIds,
              usageRights,
            },
            { requestContext },
          ),
        ),
        executeToolOrThrow(
          'CheckCapacity',
          tools.CheckCapacity.execute!(
            {
              preferredDeadline,
            },
            { requestContext },
          ),
        ),
      ])

      const unknowns: UnknownItem[] = override?.unknowns ? [...override.unknowns] : []
      if (usageRights === 'Unknown' && !unknowns.some(u => u.topic === 'UsageRights')) {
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

      const summary =
        language === 'en'
          ? `Draft recommendation for ${brief.serviceTitle} based on client Brief and structured service rules.`
          : `Rekomendasi draf untuk ${brief.serviceTitle} berdasarkan Brief klien dan aturan layanan terstruktur.`
      const deliverable =
        language === 'en'
          ? `Primary deliverable for ${brief.serviceTitle}`
          : `Hasil utama sesuai layanan ${brief.serviceTitle}`

      return validateAnalysisResult({
        quote,
        schedule,
        unknowns,
        warnings,
        recommendation: {
          revisions,
          summary,
          milestoneLabels:
            policy.defaultMilestoneLabels.length > 0
              ? policy.defaultMilestoneLabels
              : getDefaultMilestoneLabels(language),
          scope: {
            deliverables: [deliverable],
            description: `${brief.description}${formatAttachmentScopeNote(brief, language)}`,
            exclusions: override?.exclusions ?? getDefaultExclusions(language),
          },
          usageRights: {
            kind: usageRights,
            terms: formatUsageRightsTerms(language, usageRights),
          },
          ...(policy.terms ? { servicePolicyTerms: policy.terms } : {}),
        },
      })
    },
  }
}
