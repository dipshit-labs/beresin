import type { Agent } from '@mastra/core/agent'

import type { RunRetryBudget } from '../queue/retry-budget/types.ts'
import type { ReadBriefEvidenceTool } from './brief-evidence-tool.ts'
import type { CalculateRunQuoteTool, CalculateRunScheduleTool } from './calculation-tools.ts'
import type { V2AnalysisResult, V2ClarificationQuestion } from './events.ts'
import type { V2CommissionRequestContext } from './request-context.ts'
import type { TrustedV2Invocation } from './types.ts'

import { randomUUID } from 'node:crypto'
import { z } from 'zod'

import { BRIEF_GAP_TOPICS } from '../contracts/messages.ts'
import { InvalidRecommendationError } from '../errors/stage-errors.ts'
import { UUID_PATTERN } from '../lib/clarification.ts'
import { generateStructuredObject } from '../mastra/agents/model-adapter/budgeted-generation.ts'
import { v2CitationSchema } from './calculation-schemas.ts'
import { validateV2AnalysisResult } from './events.ts'
import { readV2CommissionRequestContext } from './request-context.ts'
import {
  abortOnV2ToolDenial,
  CALCULATE_RUN_QUOTE_TOOL_ID,
  CALCULATE_RUN_SCHEDULE_TOOL_ID,
  READ_BRIEF_EVIDENCE_TOOL_ID,
} from './tool-runtime.ts'

export type V2BriefEvidenceTool = ReadBriefEvidenceTool
export type V2QuoteCalculationTool = CalculateRunQuoteTool
export type V2ScheduleCalculationTool = CalculateRunScheduleTool

export interface V2WorkerTools {
  calculateRunQuote?: V2QuoteCalculationTool
  calculateRunSchedule?: V2ScheduleCalculationTool
  readBriefEvidence?: V2BriefEvidenceTool
}

export type V2CommissionAnalysisOutcome =
  | { kind: 'Completed'; result: V2AnalysisResult }
  | {
      clarificationId: string
      kind: 'ClarificationNeeded'
      questions: V2ClarificationQuestion[]
    }

export interface AnalyzeV2CommissionContext {
  abortSignal?: AbortSignal
  invocation: TrustedV2Invocation
  referenceTime: Date
  requestContext: V2CommissionRequestContext
  retryBaseDelayMs?: number
  retryBudget?: RunRetryBudget
  tools?: V2WorkerTools
}

export interface V2CommissionModelAdapter {
  analyze: (context: AnalyzeV2CommissionContext) => Promise<V2CommissionAnalysisOutcome>
  readonly managesRetryBudget?: boolean
}

const nonEmptyText = z.string().min(1)

const v2FindingSchema = z
  .object({
    citations: z.array(v2CitationSchema),
    kind: z.enum(['Fact', 'Calculation', 'Suggestion']),
    text: nonEmptyText,
  })
  .strict()

const v2UnknownSchema = z
  .object({
    description: nonEmptyText,
    topic: z.enum(BRIEF_GAP_TOPICS),
  })
  .strict()

const v2ClarificationQuestionSchema = z
  .object({
    questionId: z.uuid(),
    text: nonEmptyText,
  })
  .strict()

const v2ChangeGroupSchema = z
  .object({
    changeGroupId: z.uuid(),
    dependsOn: z.array(z.uuid()),
    terms: z
      .object({
        summary: nonEmptyText.optional(),
        scope: z
          .object({
            deliverables: z.array(nonEmptyText),
            description: nonEmptyText,
            exclusions: z.array(nonEmptyText),
          })
          .strict()
          .optional(),
        usageRights: z
          .object({
            kind: z.enum(['Personal', 'Commercial', 'Unknown']),
            terms: nonEmptyText.optional(),
          })
          .strict()
          .optional(),
      })
      .strict(),
  })
  .strict()

const v2AnalysisResultSchema = z
  .object({
    changeGroups: z.array(v2ChangeGroupSchema),
    findings: z.array(v2FindingSchema),
    suggestedQuestions: z.array(v2ClarificationQuestionSchema),
    unknowns: z.array(v2UnknownSchema),
    quoteRef: z
      .object({
        id: z.uuid(),
        kind: z.literal('QuoteCalculation'),
      })
      .strict()
      .optional(),
    scheduleRef: z
      .object({
        id: z.uuid(),
        kind: z.literal('ScheduleCalculation'),
      })
      .strict()
      .optional(),
  })
  .strict()

export const v2ModelDecisionSchema = z
  .object({
    clarificationId: z.uuid().optional(),
    decision: z.enum(['Completed', 'ClarificationNeeded']),
    questions: z.array(v2ClarificationQuestionSchema).optional(),
    result: v2AnalysisResultSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.decision === 'Completed') {
      if (value.result === undefined) {
        ctx.addIssue({ code: 'custom', message: 'Completed decision requires result payload' })
      } else {
        try {
          validateV2AnalysisResult(value.result)
        } catch {
          ctx.addIssue({
            code: 'custom',
            message: 'Completed decision result failed canonical v2 analysis-result schema',
          })
        }
      }
      if (value.questions !== undefined && value.questions.length > 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'Completed decision must not include clarification questions',
        })
      }
      if (value.clarificationId !== undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'Completed decision must not include clarificationId',
        })
      }
      return
    }
    if (value.result !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'ClarificationNeeded decision must not include result payload',
      })
    }
    if (!value.questions || value.questions.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'ClarificationNeeded decision requires at least one question',
      })
    }
  })

type V2ModelDecision = z.infer<typeof v2ModelDecisionSchema>

function canRequestAutonomousClarification(invocation: TrustedV2Invocation): boolean {
  return invocation.input.autonomousRoundAvailable && invocation.input.replies.length === 0
}

function buildV2AnalysisPrompt(invocation: TrustedV2Invocation, referenceTime: Date): string {
  const allowClarification = canRequestAutonomousClarification(invocation)
  return [
    allowClarification
      ? 'Analyze the bound Commission Brief and return either decision="ClarificationNeeded" with concise fact-gathering questions or decision="Completed" with a cited private analysis result.'
      : 'Analyze the bound Commission Brief and return decision="Completed" with a cited private analysis result. Do not request Clarification.',
    'Use readBriefEvidence with a typed Field or Block locator to read permitted evidence from the exact bound Brief revision.',
    'Use calculateRunQuote and calculateRunSchedule when available for deterministic Go pricing and scheduling calculations.',
    'Never guess prices, dates, or access URLs, never supply custom charges, workload settings, or send confirmations, and never override or restate run identity fields.',
    `Reference timestamp: ${referenceTime.toISOString()}`,
    `Bound Brief revision: ${invocation.input.briefVersion}`,
    `Prior Clarification replies: ${invocation.input.replies.length}`,
  ].join('\n')
}

export function validateV2ClarificationQuestions(
  questions: readonly V2ClarificationQuestion[],
): V2ClarificationQuestion[] {
  if (questions.length === 0) {
    throw new InvalidRecommendationError('Clarification requires at least one question')
  }
  const seenIds = new Set<string>()
  return questions.map(item => {
    const questionId = item.questionId.trim()
    const text = item.text.trim()
    if (!UUID_PATTERN.test(questionId)) {
      throw new InvalidRecommendationError('Clarification questionId must be a valid UUID')
    }
    if (seenIds.has(questionId)) {
      throw new InvalidRecommendationError('Clarification questionId values must be unique')
    }
    if (text.length === 0) {
      throw new InvalidRecommendationError('Clarification question text must not be blank')
    }
    seenIds.add(questionId)
    return { questionId, text }
  })
}

function parseV2Decision(
  decision: V2ModelDecision,
  invocation: TrustedV2Invocation,
): V2CommissionAnalysisOutcome {
  if (decision.decision === 'ClarificationNeeded') {
    if (!canRequestAutonomousClarification(invocation)) {
      throw new InvalidRecommendationError('Clarification is not allowed for this Analysis Run')
    }
    if (!decision.questions || decision.questions.length === 0 || decision.result !== undefined) {
      throw new InvalidRecommendationError(
        'Model did not return a valid ClarificationNeeded decision',
      )
    }
    const questions = validateV2ClarificationQuestions(decision.questions)
    return {
      clarificationId: decision.clarificationId ?? randomUUID(),
      kind: 'ClarificationNeeded',
      questions,
    }
  }

  if (decision.result === undefined) {
    throw new InvalidRecommendationError('Model did not return a valid Completed result')
  }
  const result = validateV2AnalysisResult(decision.result)
  return {
    kind: 'Completed',
    result,
  }
}

export function createV2MastraModelAdapter(
  agent: Pick<Agent, 'generate'>,
): V2CommissionModelAdapter {
  return {
    managesRetryBudget: true,
    async analyze(context: AnalyzeV2CommissionContext): Promise<V2CommissionAnalysisOutcome> {
      readV2CommissionRequestContext(context.requestContext)
      const prompt = buildV2AnalysisPrompt(context.invocation, context.referenceTime)
      const readBriefEvidence = context.tools?.readBriefEvidence
      const calculateRunQuote = context.tools?.calculateRunQuote
      const calculateRunSchedule = context.tools?.calculateRunSchedule
      const v2Tools = {
        ...(readBriefEvidence ? { [READ_BRIEF_EVIDENCE_TOOL_ID]: readBriefEvidence } : {}),
        ...(calculateRunQuote ? { [CALCULATE_RUN_QUOTE_TOOL_ID]: calculateRunQuote } : {}),
        ...(calculateRunSchedule ? { [CALCULATE_RUN_SCHEDULE_TOOL_ID]: calculateRunSchedule } : {}),
      }
      const hasV2Tools = Object.keys(v2Tools).length > 0
      const decision = await abortOnV2ToolDenial(context.abortSignal, abortSignal =>
        generateStructuredObject(agent, prompt, v2ModelDecisionSchema, {
          abortSignal,
          requestContext: context.requestContext,
          retryBaseDelayMs: context.retryBaseDelayMs,
          retryBudget: context.retryBudget,
          runId: context.invocation.input.runId,
          ...(hasV2Tools
            ? {
                toolsets: { v2WorkerTools: v2Tools },
              }
            : {}),
        }),
      )
      return parseV2Decision(decision, context.invocation)
    },
  }
}
