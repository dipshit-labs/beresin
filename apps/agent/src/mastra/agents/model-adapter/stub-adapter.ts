import type { ClarificationQuestion } from '../../../contracts/messages.ts'
import type { ScopedBrief, ScopedClarificationReply } from '../../../db/scoped-repository.ts'
import type { BriefLanguage } from '../../../lib/language.ts'
import type {
  CommissionModelAdapter,
  DraftSuggestion,
  StubModelAdapterOptions,
  StubModelOverrides,
} from './types.ts'

import { randomUUID } from 'node:crypto'

import {
  detectBriefClarificationGaps,
  inferUsageRights,
  statedUsageRights,
} from '../../../lib/clarification.ts'
import { getDefaultExclusions } from '../../../lib/language.ts'
import { createCommissionModelAdapter } from './commission-adapter.ts'

function resolveStubClarification(
  override: StubModelOverrides | undefined,
  brief: ScopedBrief,
  language: BriefLanguage,
): ClarificationQuestion[] | null {
  if (override?.clarificationQuestions) {
    return override.clarificationQuestions.map(item => ({
      question: item.question,
      questionId: item.questionId ?? randomUUID(),
      topic: item.topic,
    }))
  }
  if (!override?.usageRights) {
    const gaps = detectBriefClarificationGaps(brief, language)
    if (gaps.length > 0) return gaps
  }
  return null
}

function resolveStubUsageRights(
  overrideUsageRights: DraftSuggestion['usageRights']['kind'] | undefined,
  brief: ScopedBrief,
  reply: ScopedClarificationReply | null,
): DraftSuggestion['usageRights']['kind'] {
  if (overrideUsageRights) return overrideUsageRights
  if (reply) {
    const question = reply.questions.find(q => q.topic === 'UsageRights')
    const answer = reply.answers?.find(a => a.questionId === question?.questionId)
    const stated = answer ? statedUsageRights(answer.answer) : undefined
    if (stated) return stated
  }
  return inferUsageRights(brief)
}

function formatStubAttachmentNote(brief: ScopedBrief, english: boolean): string {
  if (brief.attachments.length === 0) return ''
  const types = [...new Set(brief.attachments.map(a => a.contentType))].join(', ')
  return english
    ? ` (${brief.attachments.length} attachment metadata recorded: ${types}; visual inspection excluded for MVP.)`
    : ` (${brief.attachments.length} metadata lampiran tercatat: ${types}; analisis visual dikecualikan untuk MVP.)`
}

export function createStubCommissionModelAdapter(
  options: StubModelAdapterOptions = {},
): CommissionModelAdapter {
  return createCommissionModelAdapter(({ allowClarification, brief, language, reply, scope }) => {
    const override = options.overridesByCommissionId?.[scope.commissionId]
    if (allowClarification) {
      const questions = resolveStubClarification(override, brief, language)
      if (questions) return { kind: 'ClarificationNeeded', questions }
    }
    const english = language === 'en'
    return {
      kind: 'Draft',
      draft: {
        milestoneLabels: [],
        selectedAddOnIds: override?.selectedAddOnIds ?? [],
        unknowns: override?.unknowns ?? [],
        usageRights: { kind: resolveStubUsageRights(override?.usageRights, brief, reply) },
        scope: {
          description: `${brief.description}${formatStubAttachmentNote(brief, english)}`,
          exclusions: override?.exclusions ?? getDefaultExclusions(language),
          deliverables: [
            english
              ? `Primary deliverable for ${brief.serviceTitle}`
              : `Hasil utama sesuai layanan ${brief.serviceTitle}`,
          ],
        },
        summary: english
          ? `Draft recommendation for ${brief.serviceTitle} based on client Brief and structured service rules.`
          : `Rekomendasi draf untuk ${brief.serviceTitle} berdasarkan Brief klien dan aturan layanan terstruktur.`,
      },
    }
  })
}
