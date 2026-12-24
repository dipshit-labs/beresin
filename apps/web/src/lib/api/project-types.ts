/**
 * Manual 1:1 TypeScript types for D4 Project Tracker, Milestones, Work Versions, Comments, Formal
 * Reviews, Change Offers, and Final Delivery endpoints from `contracts/http/v1/`.
 *
 * Schema pointers are documented on each type so changes can be audited directly against
 * `contracts/http/v1/schemas/projects.yaml` and `contracts/http/v1/schemas/common.yaml`.
 */

import type { DateString, Id, MoneyAmount, OfferTerms, PrivateFile, Timestamp } from './types'
import type { ProjectStatus } from '@/lib/status'

/**
 * Project statuses that the Designer can set manually via `PATCH /designer/projects/{projectId}`.
 * `Completed` can only be set by explicit Client acceptance of the final delivery.
 *
 * @see contracts/http/v1/schemas/projects.yaml#/UpdateProjectStatus
 */
export type EditableProjectStatus = 'To Do' | 'In Progress' | 'In Review'

/**
 * @see contracts/http/v1/schemas/projects.yaml#/ProjectTrackerEntry
 */
export interface ProjectTrackerEntry {
  readonly clientName: string
  readonly commissionId: Id
  readonly deliveryDate?: DateString
  readonly id: Id
  readonly serviceTitle: string
  readonly status: ProjectStatus
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/ProjectTracker
 */
export interface ProjectTracker {
  readonly projects: readonly ProjectTrackerEntry[]
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/UpdateProjectStatus
 */
export interface UpdateProjectStatus {
  readonly status: EditableProjectStatus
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
 * @see contracts/http/v1/schemas/projects.yaml#/UpdateMilestoneStatus
 */
export interface UpdateMilestoneStatus {
  readonly status: MilestoneStatus
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/CreateWorkVersion
 */
export type CreateWorkVersion =
  | {
      readonly fileIds?: readonly Id[]
      readonly note: string
    }
  | {
      readonly fileIds: readonly Id[]
      readonly note?: string
    }

/**
 * @see contracts/http/v1/schemas/projects.yaml#/WorkVersionComment/properties/authorRole
 */
export type WorkVersionCommentAuthorRole = 'designer' | 'client'

/**
 * @see contracts/http/v1/schemas/projects.yaml#/CreateWorkVersionComment
 */
export interface CreateWorkVersionComment {
  readonly body: string
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/WorkVersionComment
 */
export interface WorkVersionComment {
  readonly authorRole: WorkVersionCommentAuthorRole
  readonly body: string
  readonly createdAt: Timestamp
  readonly id: Id
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/Review/properties/status
 */
export type ReviewStatus = 'Pending' | 'Approved' | 'Changes Requested'

/**
 * @see contracts/http/v1/schemas/projects.yaml#/Review
 */
export interface Review {
  readonly decidedAt?: Timestamp
  readonly decisionNote?: string
  readonly id: Id
  readonly requestedAt: Timestamp
  readonly status: ReviewStatus
  readonly workVersionId: Id
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/DecideReview/properties/decision
 */
export type ReviewDecision = 'approve' | 'requestChanges'

/**
 * @see contracts/http/v1/schemas/projects.yaml#/DecideReview
 */
export interface DecideReview {
  readonly decision: ReviewDecision
  readonly note: string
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
 * @see contracts/http/v1/schemas/projects.yaml#/ChangeOffer/properties/status
 */
export type ChangeOfferStatus = 'Pending' | 'Accepted' | 'Declined'

/**
 * @see contracts/http/v1/schemas/projects.yaml#/ChangeOffer
 */
export interface ChangeOffer {
  readonly decidedAt?: Timestamp
  readonly id: Id
  readonly proposedTerms: ChangeOfferTerms
  readonly sentAt: Timestamp
  readonly status: ChangeOfferStatus
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/DecideChangeOffer/properties/decision
 */
export type ChangeOfferDecision = 'accept' | 'decline'

/**
 * @see contracts/http/v1/schemas/projects.yaml#/DecideChangeOffer
 */
export interface DecideChangeOffer {
  readonly decision: ChangeOfferDecision
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/SubmitFinalDelivery
 */
export interface SubmitFinalDelivery {
  readonly fileIds: readonly Id[]
  readonly note?: string
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/FinalDelivery/properties/status
 */
export type FinalDeliveryStatus = 'Pending' | 'Accepted'

/**
 * @see contracts/http/v1/schemas/projects.yaml#/FinalDelivery
 */
export interface FinalDelivery {
  readonly acceptedAt?: Timestamp
  readonly files: readonly PrivateFile[]
  readonly id: Id
  readonly note?: string
  readonly status: FinalDeliveryStatus
  readonly submittedAt: Timestamp
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/AcceptFinalDelivery
 */
export interface AcceptFinalDelivery {
  readonly deliveryId: Id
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
 * @see contracts/http/v1/schemas/projects.yaml#/CompletedProject
 */
export interface CompletedProject extends Project {
  readonly finalDelivery: FinalDelivery & {
    readonly acceptedAt: Timestamp
    readonly status: 'Accepted'
  }
  readonly status: 'Completed'
}

/**
 * @see contracts/http/v1/schemas/projects.yaml#/FinalDeliveryAcceptance
 */
export interface FinalDeliveryAcceptance {
  readonly commissionStatus: 'Completed'
  readonly project: CompletedProject
}
