/**
 * Manual 1:1 TypeScript types for D1 & D2 endpoints from `contracts/http/v1/`.
 *
 * Schema pointers are documented on each type so changes can be audited directly against
 * `contracts/http/v1/schemas/common.yaml`, `catalog.yaml`, `commissions.yaml`, `projects.yaml`, and
 * `paths/demo.yaml`.
 */

import type { CommissionStatus, ProjectStatus, ProposalStatus } from '@/lib/status'

export type { CommissionStatus, ProjectStatus, ProposalStatus }

/**
 * @see contracts/http/v1/schemas/common.yaml#/Id
 */
export type Id = string

/**
 * @see contracts/http/v1/schemas/common.yaml#/Slug
 */
export type Slug = string

/**
 * @see contracts/http/v1/schemas/common.yaml#/Date
 */
export type DateString = string

/**
 * @see contracts/http/v1/schemas/common.yaml#/Timestamp
 */
export type Timestamp = string

/**
 * Non-negative integer wire amount:
 *
 * - IDR uses whole rupiah.
 * - Other currencies use ISO 4217 minor units (whole units for zero-decimal currencies).
 *
 * @see contracts/http/v1/schemas/common.yaml#/MoneyAmount
 * @see contracts/messaging/v1/schemas/common.schema.json#/$defs/PricingAmount
 */
export type MoneyAmount = number

/**
 * @see contracts/http/v1/schemas/common.yaml#/Currency
 */
export type Currency = string

/**
 * @see contracts/http/v1/schemas/common.yaml#/UploadSizeBytes
 */
export type UploadSizeBytes = number

/**
 * @see contracts/http/v1/schemas/common.yaml#/PresignedUpload
 */
export interface PresignedUpload {
  readonly expiresAt: Timestamp
  readonly fileId: Id
  readonly headers: Readonly<Record<string, string>>
  readonly url: string
}

/**
 * @see contracts/http/v1/schemas/common.yaml#/Problem/properties/errors/items
 */
export interface ProblemFieldError {
  readonly message: string
  readonly pointer: string
}

/**
 * @see contracts/http/v1/schemas/common.yaml#/Problem/properties/capacity
 */
export interface ProblemCapacity {
  readonly overlappingHolds: number
  readonly overlappingProjects: number
  readonly softLimit: number
}

/**
 * @see contracts/http/v1/schemas/common.yaml#/Problem
 */
export interface Problem {
  readonly capacity?: ProblemCapacity
  readonly code: string
  readonly detail?: string
  readonly errors?: readonly ProblemFieldError[]
  readonly status: number
  readonly title: string
  readonly type: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/DesignerCredentials
 */
export interface DesignerCredentials {
  readonly email: string
  readonly password: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/DesignerSession
 */
export interface DesignerSession {
  readonly designerId: Id
  readonly email: string
  readonly workspaceId: Id
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/WorkingPeriod/properties/dayOfWeek
 */
export const DAYS_OF_WEEK = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const

export type DayOfWeek = (typeof DAYS_OF_WEEK)[number]

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/WorkingPeriod
 */
export interface WorkingPeriod {
  readonly dayOfWeek: DayOfWeek
  readonly endTime: string
  readonly startTime: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/CalendarException
 */
export interface CalendarException {
  readonly endsAt: Timestamp
  readonly startsAt: Timestamp
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/ServicePolicy
 */
export interface ServicePolicy {
  readonly extraRevisionPrice?: MoneyAmount
  readonly includedRevisions: number
  readonly terms: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/WorkspaceSettingsFields
 */
export interface WorkspaceSettingsFields {
  readonly calendarExceptions?: readonly CalendarException[]
  readonly capacitySoftLimit?: number | null
  readonly currency?: Currency
  readonly defaultServicePolicy?: ServicePolicy
  readonly intakeOpen?: boolean
  readonly timeZone?: string
  readonly workingHours?: readonly WorkingPeriod[]
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/Workspace
 */
export interface Workspace {
  readonly calendarExceptions: readonly CalendarException[]
  readonly capacitySoftLimit: number | null
  readonly currency: Currency
  readonly defaultServicePolicy: ServicePolicy
  readonly designerSlug: Slug
  readonly id: Id
  readonly intakeOpen: boolean
  readonly timeZone: string
  readonly workingHours: readonly WorkingPeriod[]
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/WorkspacePatch
 */
export type WorkspacePatch = WorkspaceSettingsFields

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/Fee
 */
export interface FixedFee {
  readonly amount: MoneyAmount
  readonly type: 'fixed'
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/Fee
 */
export interface PercentageFee {
  readonly basisPoints: number
  readonly type: 'percentage'
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/Fee
 */
export type Fee = FixedFee | PercentageFee

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/AddOn
 */
export interface AddOn {
  readonly key: Slug
  readonly label: string
  readonly price: MoneyAmount
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/PolicySelection
 */
export type PolicySelection =
  | {
      readonly source: 'workspaceDefault'
    }
  | {
      readonly policy: ServicePolicy
      readonly source: 'serviceSpecific'
    }

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/BriefQuestionFields
 */
export interface BriefQuestionFields {
  readonly key: Slug
  readonly prompt: string
  readonly required: boolean
}

export type BriefQuestionType = 'short_text' | 'long_text' | 'single_choice'

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/BriefQuestion
 */
export interface TextBriefQuestion extends BriefQuestionFields {
  readonly type: 'short_text' | 'long_text'
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/BriefQuestion
 */
export interface SingleChoiceBriefQuestion extends BriefQuestionFields {
  readonly options: readonly string[]
  readonly type: 'single_choice'
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/BriefQuestion
 */
export type BriefQuestion = TextBriefQuestion | SingleChoiceBriefQuestion

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/ServiceFields
 */
export interface ServiceFields {
  readonly addOns?: readonly AddOn[]
  readonly basePrice?: MoneyAmount
  readonly briefQuestions?: readonly BriefQuestion[]
  readonly commercialUsageFee?: Fee
  readonly defaultMilestoneLabels?: readonly string[]
  readonly description?: string
  readonly estimatedTurnaroundDays?: number
  readonly intakeOpen?: boolean
  readonly policySelection?: PolicySelection
  readonly rushFee?: Fee | null
  readonly slug?: Slug
  readonly title?: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/ServiceCreate
 */
export interface ServiceCreate {
  readonly addOns?: readonly AddOn[]
  readonly basePrice: MoneyAmount
  readonly briefQuestions?: readonly BriefQuestion[]
  readonly commercialUsageFee: Fee
  readonly defaultMilestoneLabels?: readonly string[]
  readonly description: string
  readonly estimatedTurnaroundDays: number
  readonly intakeOpen: boolean
  readonly policySelection: PolicySelection
  readonly rushFee?: Fee | null
  readonly slug: Slug
  readonly title: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/ServicePatch
 */
export interface ServicePatch extends ServiceFields {
  readonly sampleFileIds?: readonly Id[]
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/ServiceSampleContentType
 */
export type ServiceSampleContentType = 'image/png' | 'image/jpeg' | 'image/webp'

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/ServiceSampleUpload
 */
export interface ServiceSampleUpload {
  readonly contentType: ServiceSampleContentType
  readonly fileName: string
  readonly sizeBytes: UploadSizeBytes
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/ServiceSample
 */
export interface ServiceSample {
  readonly contentType: ServiceSampleContentType
  readonly fileName: string
  readonly id: Id
  readonly sizeBytes: UploadSizeBytes
  readonly url: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/Service
 */
export interface Service {
  readonly addOns: readonly AddOn[]
  readonly archivedAt: Timestamp | null
  readonly basePrice: MoneyAmount
  readonly briefQuestions: readonly BriefQuestion[]
  readonly commercialUsageFee: Fee
  readonly currency: Currency
  readonly defaultMilestoneLabels: readonly string[]
  readonly description: string
  readonly estimatedTurnaroundDays: number
  readonly id: Id
  readonly intakeOpen: boolean
  readonly policySelection: PolicySelection
  readonly rushFee: Fee | null
  readonly samples: readonly ServiceSample[]
  readonly slug: Slug
  readonly title: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/ServiceList
 */
export interface ServiceList {
  readonly services: readonly Service[]
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/PricedAmount
 */
export interface PricedAmount {
  readonly amount: MoneyAmount
  readonly currency: Currency
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/PublicServiceSummary
 */
export interface PublicServiceSummary {
  readonly description: string
  readonly estimatedTurnaroundDays: number
  readonly sampleUrls: readonly string[]
  readonly serviceIntakeOpen: boolean
  readonly slug: Slug
  readonly startingPrice: PricedAmount
  readonly title: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/PublicServiceList
 */
export interface PublicServiceList {
  readonly services: readonly PublicServiceSummary[]
  readonly workspaceIntakeOpen: boolean
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/PublicService
 */
export interface PublicService extends PublicServiceSummary {
  readonly briefQuestions: readonly BriefQuestion[]
  readonly policySummary: ServicePolicy
  readonly workspaceIntakeOpen: boolean
}

/**
 * @see contracts/http/v1/schemas/common.yaml#/AttachmentContentType
 */
export type AttachmentContentType = 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf'

/**
 * @see contracts/http/v1/schemas/common.yaml#/UploadFile
 */
export interface UploadFile {
  readonly contentType: AttachmentContentType
  readonly fileName: string
  readonly sizeBytes: UploadSizeBytes
}

/**
 * @see contracts/http/v1/schemas/common.yaml#/File
 */
export interface PrivateFile {
  readonly contentType: AttachmentContentType
  readonly fileName: string
  readonly id: Id
  readonly sizeBytes: UploadSizeBytes
}

/**
 * @see contracts/http/v1/schemas/common.yaml#/PresignedDownload
 */
export interface PresignedDownload {
  readonly expiresAt: Timestamp
  readonly url: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/BriefUploadReservation
 */
export interface BriefUploadReservation {
  readonly claimExpiresAt: Timestamp
  readonly claimToken: string
  readonly upload: PresignedUpload
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/BriefAttachmentClaim
 */
export interface BriefAttachmentClaim {
  readonly claimToken: string
  readonly fileId: Id
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/BriefAnswerInput
 */
export interface BriefAnswerInput {
  readonly questionKey: Slug
  readonly value: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/BriefFields
 */
export interface BriefFields {
  readonly budget?: PricedAmount
  readonly clientEmail: string
  readonly clientName: string
  readonly description: string
  readonly preferredDeadline?: DateString
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/BriefSubmission
 */
export interface BriefSubmission extends BriefFields {
  readonly answers?: readonly BriefAnswerInput[]
  readonly attachments?: readonly BriefAttachmentClaim[]
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/BriefAnswer
 */
export interface BriefAnswer {
  readonly prompt: string
  readonly questionKey: Slug
  readonly type: BriefQuestionType
  readonly value: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/Brief
 */
export interface Brief extends BriefFields {
  readonly answers: readonly BriefAnswer[]
  readonly attachments: readonly PrivateFile[]
  readonly submittedAt: Timestamp
  readonly version: number
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/BriefReceipt
 */
export interface BriefReceipt {
  readonly commissionId: Id
  readonly commissionUrl: string
  readonly demoVerificationUrl?: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/GuestVerification
 */
export interface GuestVerification {
  readonly token: string
}

/**
 * @see contracts/http/v1/schemas/catalog.yaml#/GuestVerificationResendReceipt
 */
export interface GuestVerificationResendReceipt {
  readonly demoVerificationUrl?: string
}

/**
 * @see contracts/messaging/v1/schemas/common.schema.json#/$defs/BriefGapTopic
 */
export type BriefGapTopic =
  | 'UsageRights'
  | 'Scope'
  | 'Deadline'
  | 'Deliverables'
  | 'Budget'
  | 'Other'

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/Clarification/properties/status
 */
export type ClarificationStatus = 'Pending' | 'Answered' | 'Bypassed'

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/ClarificationQuestion
 */
export interface ClarificationQuestion {
  readonly question: string
  readonly questionId: Id
  readonly topic: BriefGapTopic
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/ClarificationAnswer
 */
export interface ClarificationAnswer {
  readonly answer: string
  readonly questionId: Id
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/Clarification
 */
export interface Clarification {
  readonly answeredAt?: Timestamp
  readonly answers?: readonly ClarificationAnswer[]
  readonly askedAt: Timestamp
  readonly id: Id
  readonly questions: readonly ClarificationQuestion[]
  readonly status: ClarificationStatus
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/ClarificationReply
 */
export interface ClarificationReply {
  readonly answers: readonly ClarificationAnswer[]
  readonly clarificationId: Id
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/DraftTerms/properties/usageRights
 */
export type UsageRights = 'Personal' | 'Commercial'

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/OfferTerms
 */
export interface OfferTerms {
  readonly amount: MoneyAmount
  readonly currency: Currency
  readonly deliverables: readonly string[]
  readonly deliveryDate?: DateString
  readonly extraRevisionPrice?: MoneyAmount
  readonly includedRevisions: number
  readonly milestoneLabels: readonly string[]
  readonly scope: string
  readonly startDate?: DateString
  readonly terms: string
  readonly usageRights: UsageRights
  readonly usageRightsTerms?: string
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/SentOfferTerms
 */
export type SentOfferTerms = OfferTerms

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/ProposalDeclineFields/properties/decision
 */
export type ProposalDeclineDecision = 'Decline' | 'RequestChanges'

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/DeclineProposalVersion
 */
export type DeclineProposalVersion =
  | {
      readonly decision: 'Decline'
      readonly note?: string
    }
  | {
      readonly decision: 'RequestChanges'
      readonly note: string
    }

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/ProposalDecline
 */
export type ProposalDecline = DeclineProposalVersion & {
  readonly declinedAt: Timestamp
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/ProposalVersion
 */
export interface ProposalVersion {
  readonly decline?: ProposalDecline
  readonly expiresAt: Timestamp
  readonly id: Id
  readonly sentAt: Timestamp
  readonly status: ProposalStatus
  readonly terms: SentOfferTerms
  readonly version: number
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/GuestCommission/properties/activeProposalVersion
 */
export interface ActiveProposalVersion extends ProposalVersion {
  readonly status: 'Valid'
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/Agreement
 */
export interface Agreement {
  readonly acceptedAt: Timestamp
  readonly commissionId: Id
  readonly id: Id
  readonly proposalVersionId: Id
  readonly terms: SentOfferTerms
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/MilestoneStatus
 */
export type MilestoneStatus = 'Pending' | 'In Progress' | 'Done'

/**
 * @see contracts/http/v1/schemas/projects.yaml#/Milestone
 */
export interface Milestone {
  readonly id: Id
  readonly label: string
  readonly status: MilestoneStatus
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/WorkVersionComment
 */
export interface WorkVersionComment {
  readonly authorRole: 'designer' | 'client'
  readonly body: string
  readonly createdAt: Timestamp
  readonly id: Id
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/Review
 */
export interface Review {
  readonly decidedAt?: Timestamp
  readonly decisionNote?: string
  readonly id: Id
  readonly requestedAt: Timestamp
  readonly status: 'Pending' | 'Approved' | 'Changes Requested'
  readonly workVersionId: Id
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/WorkVersion
 */
export interface WorkVersion {
  readonly comments: readonly WorkVersionComment[]
  readonly createdAt: Timestamp
  readonly files: readonly PrivateFile[]
  readonly id: Id
  readonly note?: string
  readonly reviews: readonly Review[]
  readonly versionNumber: number
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/ChangeOfferTerms
 */
export interface ChangeOfferTerms {
  readonly amount?: MoneyAmount
  readonly deliveryDate?: DateString
  readonly scope?: string
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/ChangeOffer
 */
export interface ChangeOffer {
  readonly decidedAt?: Timestamp
  readonly id: Id
  readonly proposedTerms: ChangeOfferTerms
  readonly sentAt: Timestamp
  readonly status: 'Pending' | 'Accepted' | 'Declined'
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/FinalDelivery
 */
export interface FinalDelivery {
  readonly acceptedAt?: Timestamp
  readonly files: readonly PrivateFile[]
  readonly id: Id
  readonly note?: string
  readonly status: 'Pending' | 'Accepted'
  readonly submittedAt: Timestamp
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/Project
 */
export interface Project {
  readonly changeOffers: readonly ChangeOffer[]
  readonly commissionId: Id
  readonly currentTerms: OfferTerms
  readonly finalDelivery?: FinalDelivery
  readonly id: Id
  readonly milestones: readonly Milestone[]
  readonly revisionLimitReached: boolean
  readonly status: ProjectStatus
  readonly usedRevisions: number
  readonly workVersions: readonly WorkVersion[]
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/ProposalAcceptance
 */
export interface ProposalAcceptance {
  readonly agreement: Agreement
  readonly project: Project
}

/**
 * @see contracts/http/v1/schemas/commissions.yaml#/GuestCommission
 */
export interface GuestCommission {
  readonly activeProposalVersion?: ActiveProposalVersion
  readonly agreement?: Agreement
  readonly brief: Brief
  readonly clarification?: Clarification
  readonly id: Id
  readonly project?: Project
  readonly serviceTitle: string
  readonly status: CommissionStatus
}

/**
 * @see contracts/http/v1/paths/demo.yaml#/launcher
 */
export interface DemoLauncher {
  readonly clientUrl: string
  readonly designerUrl: string
  readonly nextResetAt: Timestamp
}

export type {
  AgentFailure,
  AgentRun,
  AgentRunStatus,
  AgentRunSummary,
  AnalysisUnknown,
  AnalysisWarning,
  ApplyRecommendation,
  CapacityCommitment,
  DesignerCommission,
  Draft,
  DraftTerms,
  DraftWrite,
  Hold,
  HoldStatus,
  Inbox,
  InboxItem,
  ProposalDeclineSummary,
  Quote,
  QuotedAddOn,
  Recommendation,
  RecommendedRevisions,
  RecommendedScope,
  RecommendedTerms,
  RecommendedUsageRights,
  Schedule,
  ScheduleCapacity,
  SendProposalVersion,
  ToolCall,
  ToolCallInputKind,
  ToolCallInputSummary,
  ToolCallOutputKind,
  ToolCallOutputSummary,
  ToolCallStatus,
  ToolName,
  WarningCode,
} from './inbox-types'
