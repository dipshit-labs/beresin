import type {
  AnalysisResult,
  BriefGapTopic,
  ClarificationQuestion,
  UnknownItem,
  UsageRightsKind,
} from '../../../contracts/messages.ts'
import type {
  CommissionScope,
  ScopedBrief,
  ScopedClarificationReply,
} from '../../../db/scoped-repository.ts'
import type { BriefLanguage } from '../../../lib/language.ts'
import type { RunRetryBudget } from '../../../queue/retry-budget/types.ts'
import type { CommissionRequestContext } from '../../request-context.ts'
import type { CommissionTools } from '../../tools/commission-tools.ts'

import { z } from 'zod'

import { BRIEF_GAP_TOPICS } from '../../../contracts/messages.ts'

export type CommissionAnalysisOutcome =
  | { kind: 'Completed'; result: AnalysisResult }
  | {
      clarificationId: string
      kind: 'ClarificationNeeded'
      language: BriefLanguage
      questions: ClarificationQuestion[]
    }

export interface PriorClarificationContext {
  clarificationId: string
  language?: BriefLanguage
  questions: ClarificationQuestion[]
}

export interface AnalyzeCommissionContext {
  scope: CommissionScope
  tools: CommissionTools
  requestContext: CommissionRequestContext
  referenceTime: Date
  abortSignal?: AbortSignal
  allowClarification?: boolean
  priorClarification?: PriorClarificationContext
  proposedStartDate?: string
  retryBudget?: RunRetryBudget
  retryBaseDelayMs?: number
}

export interface CommissionModelAdapter {
  analyze: (ctx: AnalyzeCommissionContext) => Promise<CommissionAnalysisOutcome>
  readonly managesRetryBudget?: boolean
}

export interface StubModelOverrides {
  usageRights?: UsageRightsKind
  selectedAddOnIds?: string[]
  unknowns?: UnknownItem[]
  exclusions?: string[]
  clarificationQuestions?: Array<{
    question: string
    questionId?: string
    topic: BriefGapTopic
  }>
}

export interface StubModelAdapterOptions {
  overridesByCommissionId?: Record<string, StubModelOverrides>
}

const text = z.string().min(1)

export const draftSuggestionSchema = z.object({
  milestoneLabels: z.array(text),
  scope: z.object({ deliverables: z.array(text), description: text, exclusions: z.array(text) }),
  selectedAddOnIds: z.array(z.uuid()).optional(),
  summary: text,
  unknowns: z
    .array(
      z.object({
        description: text,
        topic: z.enum(BRIEF_GAP_TOPICS),
      }),
    )
    .optional(),
  usageRights: z.object({
    kind: z.enum(['Personal', 'Commercial', 'Unknown']),
    terms: text.optional(),
  }),
})

export const clarificationQuestionDraftSchema = z.object({
  question: text,
  topic: z.enum(BRIEF_GAP_TOPICS),
})

export const analysisDecisionSchema = z
  .object({
    decision: z.enum(['Draft', 'ClarificationNeeded']),
    draft: draftSuggestionSchema.optional(),
    questions: z.array(clarificationQuestionDraftSchema).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.decision === 'Draft') {
      if (value.draft === undefined) {
        ctx.addIssue({ code: 'custom', message: 'Draft decision requires draft payload' })
      }
      if ((value.questions?.length ?? 0) > 0) {
        ctx.addIssue({ code: 'custom', message: 'Draft decision must not include questions' })
      }
      return
    }
    if ((value.questions?.length ?? 0) === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'ClarificationNeeded decision requires at least one question',
      })
    }
    if (value.draft !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'ClarificationNeeded decision must not include draft payload',
      })
    }
  })

export type ModelDecision =
  | { draft: DraftSuggestion; kind: 'Draft' }
  | { kind: 'ClarificationNeeded'; questions: ClarificationQuestion[] }

export type DraftSuggestion = z.infer<typeof draftSuggestionSchema>

export type DraftSource = ((
  context: AnalyzeCommissionContext & {
    allowClarification: boolean
    brief: ScopedBrief
    language: BriefLanguage
    reply: ScopedClarificationReply | null
    unansweredQuestions: ClarificationQuestion[]
  },
) => ModelDecision | Promise<ModelDecision>) & {
  readonly managesRetryBudget?: boolean
}
