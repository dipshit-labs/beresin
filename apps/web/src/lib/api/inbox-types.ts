/**
 * Manual 1:1 TypeScript types for D3 Designer Inbox, Commission Agent runs, Drafts, Holds, and
 * Proposal Version approval endpoints from `contracts/http/v1/`.
 *
 * Schema pointers are documented on each type so changes can be audited directly against
 * `contracts/http/v1/schemas/commissions.yaml`,
 * `contracts/messaging/v1/schemas/analysis-result.schema.json`,
 * `contracts/messaging/v1/schemas/CommissionToolCallRecorded.schema.json`, and
 * `contracts/messaging/v1/schemas/common.schema.json`.
 */

import type {
  Agreement,
  Brief,
  BriefGapTopic,
  Clarification,
  Currency,
  DateString,
  Id,
  MoneyAmount,
  ProposalDecline,
  ProposalVersion,
  Timestamp,
  UsageRights,
} from './types'
import type { AgentRunStatus, CommissionStatus } from '@/lib/status'

export type { AgentRunStatus }

/**
 * @see contracts/messaging/v1/schemas/common.schema.json#/$defs/WarningCode
 */
export type WarningCode = 'CapacityExceeded' | 'RushDeadline' | 'BudgetExceeded' | 'BriefGap'

/**
 * @see contracts/messaging/v1/schemas/CommissionToolCallRecorded.schema.json#/$defs/ToolCallFields/properties/toolName
 */
export type ToolName =
  | 'ReadBrief'
  | 'ReadClarificationReply'
  | 'ReadServicePolicy'
  | 'ReadStructuredPricing'
  | 'ReadWorkingHours'
  | 'ReadWorkload'
  | 'CalculateQuote'
  | 'CheckCapacity'

/**
 * @see contracts/messaging/v1/schemas/CommissionToolCallRecorded.schema.json#/$defs/ToolCallFields/properties/status
 */
export type ToolCallStatus = 'Succeeded' | 'Failed'

/**
 * @see contracts/messaging/v1/schemas/CommissionToolCallRecorded.schema.json#/$defs/ToolCallFields/properties/inputSummary/properties/kind
 */
export type ToolCallInputKind =
  | 'BriefRevision'
  | 'ClarificationRevision'
  | 'ServiceRules'
  | 'ScheduleWindow'
  | 'QuoteInputs'

/**
 * @see contracts/messaging/v1/schemas/CommissionToolCallRecorded.schema.json#/$defs/ToolCallFields/properties/inputSummary
 */
export interface ToolCallInputSummary {
  readonly kind: ToolCallInputKind
}

/**
 * @see contracts/messaging/v1/schemas/CommissionToolCallRecorded.schema.json#/$defs/ToolCallFields/properties/outputSummary/properties/kind
 */
export type ToolCallOutputKind =
  | 'BriefMetadata'
  | 'ReplyMetadata'
  | 'PolicyMetadata'
  | 'PricingRules'
  | 'WorkingHours'
  | 'ActiveCommitments'
  | 'QuoteBreakdown'
  | 'OverlappingCommitments'
  | 'NoResult'

/**
 * @see contracts/messaging/v1/schemas/CommissionToolCallRecorded.schema.json#/$defs/ToolCallFields/properties/outputSummary
 */
export interface ToolCallOutputSummary {
  readonly kind: ToolCallOutputKind
  readonly recordCount?: number
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/ToolCall
 * @see contracts/messaging/v1/schemas/CommissionToolCallRecorded.schema.json#/$defs/ToolCallFields
 */
export interface ToolCall {
  readonly durationMs: number
  readonly inputSummary: ToolCallInputSummary
  readonly outputSummary: ToolCallOutputSummary
  readonly status: ToolCallStatus
  readonly toolCallId: Id
  readonly toolName: ToolName
  readonly warningCodes: readonly WarningCode[]
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/AgentFailure
 */
export interface AgentFailure {
  readonly code: string
  readonly message: string
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/AgentRunSummary
 */
export interface AgentRunSummary {
  readonly id: Id
  readonly invalidated: boolean
  readonly status: AgentRunStatus
}

/**
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/Scope
 */
export interface RecommendedScope {
  readonly deliverables: readonly string[]
  readonly description: string
  readonly exclusions: readonly string[]
}

/**
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/RecommendedTerms/properties/usageRights
 */
export interface RecommendedUsageRights {
  readonly kind: UsageRights | 'Unknown'
  readonly terms?: string
}

/**
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/RecommendedTerms/properties/revisions
 */
export interface RecommendedRevisions {
  readonly extraRevisionPrice?: MoneyAmount
  readonly includedRevisions: number
}

/**
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/RecommendedTerms
 */
export interface RecommendedTerms {
  readonly milestoneLabels: readonly string[]
  readonly revisions: RecommendedRevisions
  readonly scope: RecommendedScope
  readonly servicePolicyTerms?: string
  readonly summary: string
  readonly usageRights: RecommendedUsageRights
}

/**
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/QuotedAddOn
 */
export interface QuotedAddOn {
  readonly amount: MoneyAmount
  readonly id: Id
  readonly label: string
}

/**
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/Quote
 */
export interface Quote {
  readonly addOns: readonly QuotedAddOn[]
  readonly baseAmount: MoneyAmount
  readonly currency: Currency
  readonly rushFeeAmount: MoneyAmount
  readonly totalAmount: MoneyAmount | null
  readonly usageRightsAmount: MoneyAmount | null
}

/**
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/Capacity/properties/overlappingCommitments/items
 */
export interface CapacityCommitment {
  readonly endDate: DateString
  readonly kind: 'Project' | 'Hold'
  readonly startDate: DateString
}

/**
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/Capacity
 */
export interface ScheduleCapacity {
  readonly exceedsSoftLimit: boolean
  readonly overlappingCommitments: readonly CapacityCommitment[]
  readonly softLimit: number | null
}

/**
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/Schedule
 */
export interface Schedule {
  readonly capacity: ScheduleCapacity
  readonly earliestFeasibleDeliveryDate: DateString
  readonly preferredDeadline?: DateString
  readonly projectedDeliveryDate: DateString
  readonly proposedDeliveryDate: DateString
  readonly proposedStartDate: DateString
  readonly referenceDate: DateString
  readonly turnaroundWorkingDays: number
}

/**
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/Unknown
 */
export interface AnalysisUnknown {
  readonly description: string
  readonly topic: BriefGapTopic
}

/**
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/Warning
 */
export interface AnalysisWarning {
  readonly code: WarningCode
  readonly message: string
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/Recommendation
 * @see contracts/messaging/v1/schemas/analysis-result.schema.json#/$defs/AnalysisResult
 */
export interface Recommendation {
  readonly quote: Quote
  readonly recommendation: RecommendedTerms
  readonly runId: Id
  readonly schedule: Schedule
  readonly unknowns: readonly AnalysisUnknown[]
  readonly warnings: readonly AnalysisWarning[]
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/AgentRun
 */
export interface AgentRun extends AgentRunSummary {
  readonly candidate?: Recommendation
  readonly failure?: AgentFailure
  readonly toolCalls: readonly ToolCall[]
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/DraftTerms
 */
export interface DraftTerms {
  readonly amount?: MoneyAmount
  readonly currency: Currency
  readonly deliverables?: readonly string[]
  readonly deliveryDate?: DateString
  readonly extraRevisionPrice?: MoneyAmount
  readonly includedRevisions?: number
  readonly milestoneLabels?: readonly string[]
  readonly scope?: string
  readonly startDate?: DateString
  readonly terms?: string
  readonly usageRights?: UsageRights
  readonly usageRightsTerms?: string
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/Draft
 */
export interface Draft {
  readonly aiSnapshot?: Recommendation
  readonly revision: number
  readonly terms: DraftTerms
  readonly validityHours: number
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/DraftWrite
 */
export interface DraftWrite {
  readonly draftRevision: number
  readonly terms: DraftTerms
  readonly validityHours?: number
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/ApplyRecommendation
 */
export interface ApplyRecommendation {
  readonly draftRevision: number
  readonly runId: Id
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/SendProposalVersion
 */
export interface SendProposalVersion {
  readonly confirmOverCapacity?: boolean
  readonly draftRevision: number
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/Hold/properties/status
 */
export type HoldStatus = 'Active' | 'Locked' | 'Released'

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/Hold
 */
export interface Hold {
  readonly deliveryDate: DateString
  readonly expiresAt: Timestamp
  readonly id: Id
  readonly proposalVersionId: Id
  readonly startDate: DateString
  readonly status: HoldStatus
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/ProposalDeclineSummary
 */
export interface ProposalDeclineSummary {
  readonly decline: ProposalDecline
  readonly proposalVersionId: Id
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/InboxItem
 */
export interface InboxItem {
  readonly analysis: AgentRunSummary
  readonly clientName: string
  readonly id: Id
  readonly latestProposalDecline?: ProposalDeclineSummary
  readonly serviceId: Id
  readonly serviceTitle: string
  readonly status: CommissionStatus
  readonly submittedAt: Timestamp
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/Inbox
 */
export interface Inbox {
  readonly items: readonly InboxItem[]
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/DesignerCommission
 */
export interface DesignerCommission {
  readonly agreement?: Agreement
  readonly analysis: AgentRunSummary
  readonly brief: Brief
  readonly clarification?: Clarification
  readonly draft?: Draft
  readonly hold?: Hold
  readonly id: Id
  readonly projectId?: Id
  readonly proposalVersions: readonly ProposalVersion[]
  readonly serviceId: Id
  readonly serviceTitle: string
  readonly status: CommissionStatus
}
