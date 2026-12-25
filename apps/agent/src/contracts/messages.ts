import type { ValidateFunction } from 'ajv'

import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type BriefGapTopic =
  | 'UsageRights'
  | 'Scope'
  | 'Deadline'
  | 'Deliverables'
  | 'Budget'
  | 'Other'

export type WarningCode = 'CapacityExceeded' | 'RushDeadline' | 'BudgetExceeded' | 'BriefGap'

export type UsageRightsKind = 'Personal' | 'Commercial' | 'Unknown'

export type ToolName =
  | 'ReadBrief'
  | 'ReadClarificationReply'
  | 'ReadServicePolicy'
  | 'ReadStructuredPricing'
  | 'ReadWorkingHours'
  | 'ReadWorkload'
  | 'CalculateQuote'
  | 'CheckCapacity'

export type CommandType = 'AnalyzeCommission' | 'ResumeCommissionAnalysis'

export type EventType =
  | 'CommissionAnalysisStarted'
  | 'CommissionToolCallRecorded'
  | 'CommissionClarificationNeeded'
  | 'CommissionAnalysisCompleted'
  | 'CommissionAnalysisFailed'

export type FailureCode =
  | 'InputUnavailable'
  | 'DataUnavailable'
  | 'ModelUnavailable'
  | 'ToolFailed'
  | 'InvalidRecommendation'
  | 'WorkflowFailed'

export type FailureStage = 'Input' | 'ReadData' | 'Model' | 'Tool' | 'Recommendation' | 'Workflow'

export type FeeRule =
  | { type: 'fixed'; amount: number }
  | { type: 'percentage'; basisPoints: number }

export interface Scope {
  description: string
  deliverables: string[]
  exclusions: string[]
}

export interface RecommendedTerms {
  summary: string
  scope: Scope
  usageRights: {
    kind: UsageRightsKind
    terms?: string
  }
  revisions: {
    extraRevisionPrice?: number
    includedRevisions: number
  }
  milestoneLabels: string[]
  servicePolicyTerms?: string
}

export interface QuotedAddOn {
  id: string
  label: string
  amount: number
}

export interface Quote {
  currency: string
  baseAmount: number
  addOns: QuotedAddOn[]
  usageRightsAmount: number | null
  rushFeeAmount: number
  totalAmount: number | null
}

export interface OverlappingCommitment {
  kind: 'Project' | 'Hold'
  startDate: string
  endDate: string
}

export interface CapacitySummary {
  overlappingCommitments: OverlappingCommitment[]
  softLimit: number | null
  exceedsSoftLimit: boolean
}

export interface Schedule {
  referenceDate: string
  preferredDeadline?: string
  turnaroundWorkingDays: number
  projectedDeliveryDate: string
  earliestFeasibleDeliveryDate: string
  proposedStartDate: string
  proposedDeliveryDate: string
  capacity: CapacitySummary
}

export interface UnknownItem {
  topic: BriefGapTopic
  description: string
}

export interface WarningItem {
  code: WarningCode
  message: string
}

export interface AnalysisResult {
  recommendation: RecommendedTerms
  quote: Quote
  schedule: Schedule
  unknowns: UnknownItem[]
  warnings: WarningItem[]
}

export interface CommandScope {
  schemaVersion: 1
  runId: string
  commissionId: string
  workspaceId: string
}

export interface AnalyzeCommissionCommand extends CommandScope {
  type: 'AnalyzeCommission'
  commandId: string
  briefVersion: number
  clarificationId?: string
  replyRevision?: number
}

export interface ResumeCommissionAnalysisCommand extends CommandScope {
  type: 'ResumeCommissionAnalysis'
  commandId: string
  clarificationId: string
  replyRevision: number
}

export interface ClarificationQuestion {
  question: string
  questionId: string
  topic: BriefGapTopic
}

interface BaseEvent extends CommandScope {
  eventId: string
  commandId: string
  commandType: CommandType
  briefVersion: number
  clarificationId?: string
  replyRevision?: number
  occurredAt: string
}

export interface CommissionAnalysisStartedEvent extends BaseEvent {
  type: 'CommissionAnalysisStarted'
}

export interface CommissionToolCallRecordedEvent extends BaseEvent {
  type: 'CommissionToolCallRecorded'
  toolCallId: string
  toolName: ToolName
  status: 'Succeeded' | 'Failed'
  durationMs: number
  inputSummary: {
    kind:
      | 'BriefRevision'
      | 'ClarificationRevision'
      | 'ServiceRules'
      | 'ScheduleWindow'
      | 'QuoteInputs'
  }
  outputSummary: {
    recordCount?: number
    kind:
      | 'BriefMetadata'
      | 'ReplyMetadata'
      | 'PolicyMetadata'
      | 'PricingRules'
      | 'WorkingHours'
      | 'ActiveCommitments'
      | 'QuoteBreakdown'
      | 'OverlappingCommitments'
      | 'NoResult'
  }
  warningCodes: WarningCode[]
}

export interface CommissionClarificationNeededEvent extends Omit<
  BaseEvent,
  'commandType' | 'clarificationId' | 'replyRevision'
> {
  type: 'CommissionClarificationNeeded'
  commandType: 'AnalyzeCommission'
  clarificationId: string
  questions: ClarificationQuestion[]
}

export interface CommissionAnalysisCompletedEvent extends AnalysisResult, BaseEvent {
  type: 'CommissionAnalysisCompleted'
}

export interface CommissionAnalysisFailedEvent extends BaseEvent {
  type: 'CommissionAnalysisFailed'
  failure: {
    attempts: number
    code: FailureCode
    stage: FailureStage
  }
}

export type AgentEvent =
  | CommissionAnalysisStartedEvent
  | CommissionToolCallRecordedEvent
  | CommissionClarificationNeededEvent
  | CommissionAnalysisCompletedEvent
  | CommissionAnalysisFailedEvent

export class ContractValidationError extends Error {
  readonly schemaName: string
  readonly details: string

  constructor(schemaName: string, details: string) {
    super(`Schema validation failed for ${schemaName}: ${details}`)
    this.name = 'ContractValidationError'
    this.schemaName = schemaName
    this.details = details
  }
}

const schemaDir = fileURLToPath(
  new URL('../../../../contracts/messaging/v1/schemas/', import.meta.url),
)

const eventTypes = new Set<string>([
  'CommissionAnalysisStarted',
  'CommissionToolCallRecorded',
  'CommissionClarificationNeeded',
  'CommissionAnalysisCompleted',
  'CommissionAnalysisFailed',
])

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)

const schemaFiles = globSync('*.schema.json', { cwd: schemaDir })
for (const file of schemaFiles) {
  const schema = JSON.parse(readFileSync(join(schemaDir, file), 'utf8')) as Record<string, unknown>
  ajv.addSchema(schema, file)
}

function getValidator(schemaName: string): ValidateFunction {
  const validate = ajv.getSchema(schemaName)
  if (!validate) {
    throw new Error(`Missing messaging schema: ${schemaName}`)
  }
  return validate
}

function assertValid(schemaName: string, payload: unknown): void {
  const validate = getValidator(schemaName)
  if (!validate(payload)) {
    throw new ContractValidationError(schemaName, ajv.errorsText(validate.errors))
  }
}

export function validateAnalyzeCommission(payload: unknown): AnalyzeCommissionCommand {
  assertValid('AnalyzeCommission.schema.json', payload)
  return payload as AnalyzeCommissionCommand
}

export function validateResumeCommissionAnalysis(
  payload: unknown,
): ResumeCommissionAnalysisCommand {
  assertValid('ResumeCommissionAnalysis.schema.json', payload)
  return payload as ResumeCommissionAnalysisCommand
}

export function validateAnalysisResult(payload: unknown): AnalysisResult {
  assertValid('analysis-result.schema.json', payload)
  return payload as AnalysisResult
}

export function validateEvent(event: unknown): AgentEvent {
  if (typeof event !== 'object' || event === null || !('type' in event)) {
    throw new ContractValidationError('Event', 'Expected object with string type property')
  }
  const typeValue = (event as { type?: unknown }).type
  if (typeof typeValue !== 'string' || !eventTypes.has(typeValue)) {
    throw new ContractValidationError('Event', `Unknown event type: ${String(typeValue)}`)
  }
  assertValid(`${typeValue}.schema.json`, event)
  return event as AgentEvent
}
