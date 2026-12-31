import type { BriefEvidenceClient } from './brief-evidence-client.ts'
import type { V2RecordedToolCall, V2ToolCallOrigin } from './tool-runtime.ts'

import { z } from 'zod'

import {
  briefEvidenceReadLocatorSchema,
  briefEvidenceReadResponseSchema,
} from './brief-evidence-client.ts'
import { createScopedV2Tool, READ_BRIEF_EVIDENCE_TOOL_ID } from './tool-runtime.ts'
import { V2AuthorizationDeniedError, V2StaleInputError } from './types.ts'

export {
  abortOnV2ToolDenial as abortOnV2EvidenceDenial,
  createV2ToolCallCollector,
  READ_BRIEF_EVIDENCE_TOOL_ID,
  runWithV2ToolCallObserver,
  toV2AnalysisFailedEvent,
  toV2ToolCallRecordedEvent,
  type V2CommissionAnalysisFailedEvent,
  type V2CommissionToolCallRecordedEvent,
  type V2RecordedToolCall,
  type V2ToolCallCollector,
  type V2ToolCallObserver,
  type V2ToolCallOrigin,
  type V2ToolCallRecordedPayload,
  type V2ToolCallSummary,
  type V2WarningCode,
} from './tool-runtime.ts'

export const readBriefEvidenceInputSchema = z
  .object({
    locator: briefEvidenceReadLocatorSchema,
  })
  .strict()

export const readBriefEvidenceOutputSchema = briefEvidenceReadResponseSchema

export interface CreateReadBriefEvidenceToolOptions {
  readonly client: BriefEvidenceClient
  readonly onToolCall?: (record: V2RecordedToolCall) => void
  readonly origin?: V2ToolCallOrigin
}

export function createReadBriefEvidenceTool(options: CreateReadBriefEvidenceToolOptions) {
  return createScopedV2Tool({
    id: READ_BRIEF_EVIDENCE_TOOL_ID,
    inputSchema: readBriefEvidenceInputSchema,
    invalidInputMessage: 'Invalid readBriefEvidence locator input.',
    origin: options.origin,
    outputSchema: readBriefEvidenceOutputSchema,
    description:
      'Read one permitted Brief field value or passage from the exact Brief revision bound to the active CommissionAgent Analysis Run.',
    onToolCall: options.onToolCall,
    execute: (trustedContext, inputData, signal) =>
      options.client.readBriefEvidence(trustedContext, inputData.locator, { signal }),
    shouldAbortRun: error =>
      error instanceof V2AuthorizationDeniedError || error instanceof V2StaleInputError,
    summarizeSuccess: () => ({
      summary: { kind: 'SourceRead', recordCount: 1 },
      warnings: [],
    }),
  })
}

export type ReadBriefEvidenceTool = ReturnType<typeof createReadBriefEvidenceTool>
