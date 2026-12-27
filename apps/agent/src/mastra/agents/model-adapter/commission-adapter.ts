import type { ValidationError } from '@mastra/core/tools'

import type {
  ClarificationQuestion,
  Quote,
  Schedule,
  UnknownItem,
  WarningItem,
} from '../../../contracts/messages.ts'
import type { ScopedBrief } from '../../../db/scoped-repository.ts'
import type { BriefLanguage } from '../../../lib/language.ts'
import type {
  AnalyzeCommissionContext,
  CommissionAnalysisOutcome,
  CommissionModelAdapter,
  DraftSource,
  DraftSuggestion,
} from './types.ts'

import { isValidationError } from '@mastra/core/tools'
import { randomUUID } from 'node:crypto'

import { calculateCapacity } from '../../../calculators/capacity.ts'
import { calculateQuote } from '../../../calculators/quote.ts'
import {
  DataUnavailableError,
  InputUnavailableError,
  InvalidRecommendationError,
  ToolExecutionError,
} from '../../../errors/stage-errors.ts'
import {
  detectBriefClarificationGaps,
  findUnansweredQuestions,
  renderCanonicalGapQuestion,
  validateClarificationQuestions,
} from '../../../lib/clarification.ts'
import { getLocalDateInTimeZone } from '../../../lib/date.ts'
import {
  detectBriefLanguage,
  formatDeterministicWarning,
  formatUnansweredClarificationUnknown,
  formatUnknownUsageRightsDescription,
  formatUsageRightsTerms,
  getDefaultMilestoneLabels,
} from '../../../lib/language.ts'
import { runWithCommissionDraftReads } from '../../tools/commission-tools.ts'
import { isRushDeadline, observeToolCall } from '../../tools/tool-call-recorder.ts'

async function readTool<T>(
  name: string,
  call: Promise<T>,
): Promise<Exclude<T, ValidationError | void>> {
  const result = await call
  if (isValidationError(result)) throw new ToolExecutionError(`Tool ${name} validation failed`)
  return result as Exclude<T, ValidationError | void>
}

function requireData<T>(value: T | null, name: string): T {
  if (value === null) throw new DataUnavailableError(`${name} unavailable for scoped Commission`)
  return value
}

function normalizeQuestionText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

function buildUnknowns(
  suggestedUnknowns: DraftSuggestion['unknowns'],
  usageRightsKind: DraftSuggestion['usageRights']['kind'],
  unansweredQuestions: readonly ClarificationQuestion[],
  language: BriefLanguage,
) {
  const base = suggestedUnknowns ?? []
  const unknowns = [...base]
  if (usageRightsKind === 'Unknown' && !base.some(u => u.topic === 'UsageRights')) {
    unknowns.push({
      description: formatUnknownUsageRightsDescription(language),
      topic: 'UsageRights',
    })
  }
  const seenDescriptions = new Set(unknowns.map(u => normalizeQuestionText(u.description)))
  for (const question of unansweredQuestions) {
    const normalizedQuestion = normalizeQuestionText(question.question)
    const alreadyCovered = [...seenDescriptions].some(desc => desc.includes(normalizedQuestion))
    if (!alreadyCovered) {
      const description = formatUnansweredClarificationUnknown(language, question.question)
      seenDescriptions.add(normalizeQuestionText(description))
      unknowns.push({
        description,
        topic: question.topic,
      })
    }
  }
  return unknowns
}

function resolveMilestoneLabels(
  draftLabels: string[],
  policyLabels: string[],
  language: BriefLanguage,
): string[] {
  if (draftLabels.length > 0) return draftLabels
  if (policyLabels.length > 0) return policyLabels
  return getDefaultMilestoneLabels(language)
}

function computeAllowClarification(
  context: AnalyzeCommissionContext,
  hasBoundReply: boolean,
): boolean {
  return (
    (context.allowClarification ?? !hasBoundReply) &&
    !hasBoundReply &&
    context.priorClarification === undefined
  )
}

function resolveClarificationOutcome(params: {
  allowClarification: boolean
  brief: ScopedBrief
  decision: Awaited<ReturnType<DraftSource>>
  language: BriefLanguage
}): Extract<CommissionAnalysisOutcome, { kind: 'ClarificationNeeded' }> | null {
  const { allowClarification, brief, decision, language } = params
  if (decision.kind === 'ClarificationNeeded') {
    if (!allowClarification) {
      throw new InvalidRecommendationError('Clarification is not allowed for this run')
    }
    const validated = validateClarificationQuestions(decision.questions, { brief, language })
    return {
      clarificationId: randomUUID(),
      kind: 'ClarificationNeeded',
      language,
      questions: validated.map(item =>
        item.topic === 'UsageRights' || item.topic === 'Deadline'
          ? { ...item, question: renderCanonicalGapQuestion(item.topic, language) }
          : item,
      ),
    }
  }
  if (!allowClarification) return null
  const gaps = detectBriefClarificationGaps(brief, language)
  if (gaps.length === 0) return null
  return {
    clarificationId: randomUUID(),
    kind: 'ClarificationNeeded',
    language,
    questions: validateClarificationQuestions(gaps, { brief, language }),
  }
}

function buildWarnings(
  brief: ScopedBrief,
  quote: Quote,
  schedule: Schedule,
  unknowns: UnknownItem[],
  language: BriefLanguage,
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
  if (schedule.preferredDeadline !== undefined && isRushDeadline(schedule)) {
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
  if (unknowns.length) {
    warnings.push(
      formatDeterministicWarning(language, { code: 'BriefGap', unknownCount: unknowns.length }),
    )
  }
  return warnings
}

export function createCommissionModelAdapter(suggestDraft: DraftSource): CommissionModelAdapter {
  return {
    ...(suggestDraft.managesRetryBudget ? { managesRetryBudget: true } : {}),
    async analyze(context) {
      const { requestContext, referenceTime, scope, tools } = context
      const args = { requestContext }
      const hasBoundReply = scope.clarificationId !== undefined && scope.replyRevision !== undefined
      const allowClarification = computeAllowClarification(context, hasBoundReply)
      const [scopedBrief, scopedPolicy, scopedPricing, reply] = await Promise.all([
        readTool('ReadBrief', tools.ReadBrief.execute!({}, args)),
        readTool('ReadServicePolicy', tools.ReadServicePolicy.execute!({}, args)),
        readTool('ReadStructuredPricing', tools.ReadStructuredPricing.execute!({}, args)),
        hasBoundReply
          ? readTool('ReadClarificationReply', tools.ReadClarificationReply.execute!({}, args))
          : null,
      ])
      if (hasBoundReply && reply === null) {
        throw new InputUnavailableError('Bound Clarification reply is no longer available')
      }
      const brief = requireData(scopedBrief, 'Brief')
      const policy = requireData(scopedPolicy, 'Service Policy')
      const pricing = requireData(scopedPricing, 'Structured pricing')
      const language =
        context.priorClarification?.language ??
        detectBriefLanguage(
          brief.description,
          brief.answers.map(a => a.value),
        )
      const priorQuestions =
        context.priorClarification?.questions ??
        (reply?.questions as ClarificationQuestion[] | undefined) ??
        []
      const unansweredQuestions = reply
        ? findUnansweredQuestions(priorQuestions, reply.answers)
        : []
      const decision = await runWithCommissionDraftReads(
        { pricing, reply, runId: scope.runId },
        () =>
          suggestDraft({
            ...context,
            allowClarification,
            brief,
            language,
            reply,
            unansweredQuestions,
          }),
      )
      const clarificationOutcome = resolveClarificationOutcome({
        allowClarification,
        brief,
        decision,
        language,
      })
      if (clarificationOutcome) return clarificationOutcome
      if (decision.kind !== 'Draft') {
        throw new InvalidRecommendationError('Clarification is not allowed for this run')
      }
      const {
        selectedAddOnIds = [],
        unknowns: suggestedUnknowns,
        usageRights,
        ...draft
      } = decision.draft
      if (selectedAddOnIds.some(id => !pricing.addOns.some(addOn => addOn.id === id))) {
        throw new InvalidRecommendationError(
          'Selected Add-on does not belong to the Service catalog',
        )
      }

      const [hours, commitments] = await Promise.all([
        readTool('ReadWorkingHours', tools.ReadWorkingHours.execute!({}, args)),
        readTool('ReadWorkload', tools.ReadWorkload.execute!({}, args)),
      ])
      const workingSchedule = requireData(hours, 'Working hours')
      const preferredDeadline = brief.preferredDeadline ?? undefined
      const schedule = await observeToolCall('CheckCapacity', () =>
        calculateCapacity({
          commitments,
          currentCommissionId: scope.commissionId,
          preferredDeadline,
          ...(context.proposedStartDate ? { proposedStartDate: context.proposedStartDate } : {}),
          referenceDate: getLocalDateInTimeZone(referenceTime, workingSchedule.timeZone),
          softLimit: workingSchedule.capacitySoftLimit,
          turnaroundWorkingDays: pricing.estimatedTurnaroundDays,
          workingSchedule,
        }),
      )
      const quote = await observeToolCall('CalculateQuote', () =>
        calculateQuote({
          availableAddOns: pricing.addOns,
          basePrice: pricing.basePrice,
          commercialUsageFee: pricing.commercialUsageFee,
          currency: pricing.currency,
          preferredDeadline,
          projectedDeliveryDate: schedule.projectedDeliveryDate,
          rushFee: pricing.rushFee,
          selectedAddOnIds,
          usageRights: usageRights.kind,
        }),
      )
      const unknowns = buildUnknowns(
        suggestedUnknowns,
        usageRights.kind,
        unansweredQuestions,
        language,
      )
      return {
        kind: 'Completed',
        result: {
          quote,
          schedule,
          unknowns,
          warnings: buildWarnings(brief, quote, schedule, unknowns, language),
          recommendation: {
            scope: draft.scope,
            summary: draft.summary,
            milestoneLabels: resolveMilestoneLabels(
              draft.milestoneLabels,
              policy.defaultMilestoneLabels,
              language,
            ),
            revisions: {
              includedRevisions: policy.includedRevisions,
              ...(policy.extraRevisionPrice !== null
                ? { extraRevisionPrice: policy.extraRevisionPrice }
                : {}),
            },
            usageRights: {
              kind: usageRights.kind,
              terms: usageRights.terms ?? formatUsageRightsTerms(language, usageRights.kind),
            },
            ...(policy.terms ? { servicePolicyTerms: policy.terms } : {}),
          },
        },
      }
    },
  }
}
