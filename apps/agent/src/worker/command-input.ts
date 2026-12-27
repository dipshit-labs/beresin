import type { ClarificationQuestion } from '../contracts/messages.ts'
import type { BriefLanguage } from '../lib/language.ts'
import type { CommissionAnalysisOutcome } from '../mastra/agents/model-adapter/types.ts'
import type { ClaimedCommandRow } from '../queue/command-queue.ts'
import type { EventFields } from './types.ts'

import {
  ContractValidationError,
  validateAnalysisResult,
  validateAnalyzeCommission,
  validateResumeCommissionAnalysis,
} from '../contracts/messages.ts'
import {
  isBriefGapTopic,
  UUID_PATTERN,
  validateClarificationQuestions,
} from '../lib/clarification.ts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isBriefLanguage(value: unknown): value is BriefLanguage {
  return value === 'en' || value === 'id'
}

function isClarificationQuestionCandidate(value: unknown): value is ClarificationQuestion {
  return (
    isRecord(value) &&
    typeof value.question === 'string' &&
    typeof value.questionId === 'string' &&
    isBriefGapTopic(value.topic)
  )
}

export function validateClaimedCommand(row: ClaimedCommandRow) {
  const envelope =
    row.command_type === 'ResumeCommissionAnalysis'
      ? validateResumeCommissionAnalysis(row.payload)
      : validateAnalyzeCommission(row.payload)
  if (
    envelope.commandId !== row.id ||
    envelope.type !== row.command_type ||
    envelope.schemaVersion !== row.schema_version ||
    envelope.runId !== row.run_id ||
    envelope.commissionId !== row.commission_id ||
    envelope.workspaceId !== row.workspace_id
  ) {
    throw new ContractValidationError(
      `${row.command_type}.schema.json`,
      'Command payload does not match queue row metadata',
    )
  }
  return envelope
}

function readBriefVersionHint(payload: ClaimedCommandRow['payload']): number {
  const value = payload?.briefVersion
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : 1
}

export function readReplyHint(
  payload: ClaimedCommandRow['payload'],
): { clarificationId: string; replyRevision: number } | undefined {
  const clarificationId = payload?.clarificationId
  const replyRevision = payload?.replyRevision
  if (
    typeof clarificationId === 'string' &&
    UUID_PATTERN.test(clarificationId) &&
    typeof replyRevision === 'number' &&
    Number.isSafeInteger(replyRevision) &&
    replyRevision >= 1
  ) {
    return { clarificationId, replyRevision }
  }
  return undefined
}

export function commandEventFields(row: ClaimedCommandRow): EventFields {
  const replyHint = readReplyHint(row.payload)
  return {
    briefVersion: readBriefVersionHint(row.payload),
    commandId: row.id,
    commandType: row.command_type,
    commissionId: row.commission_id,
    runId: row.run_id,
    workspaceId: row.workspace_id,
    ...(replyHint ?? {}),
  }
}

export function parseStoredAnalysisOutcome(value: unknown): CommissionAnalysisOutcome | null {
  if (!isRecord(value)) return null
  if (value.kind === 'Completed') {
    try {
      return { kind: 'Completed', result: validateAnalysisResult(value.result) }
    } catch {
      return null
    }
  }
  if (value.kind !== 'ClarificationNeeded') return null
  const { clarificationId, language, questions } = value
  if (
    typeof clarificationId !== 'string' ||
    !UUID_PATTERN.test(clarificationId) ||
    !isBriefLanguage(language) ||
    !Array.isArray(questions) ||
    !questions.every(isClarificationQuestionCandidate)
  ) {
    return null
  }
  try {
    return {
      clarificationId,
      kind: 'ClarificationNeeded',
      language,
      questions: validateClarificationQuestions(questions),
    }
  } catch {
    return null
  }
}
