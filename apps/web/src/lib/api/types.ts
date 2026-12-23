/**
 * Manual 1:1 TypeScript types for D1 endpoints from `contracts/http/v1/`.
 *
 * Schema pointers are documented on each type so changes can be audited directly against
 * `contracts/http/v1/schemas/common.yaml` and `catalog.yaml`.
 */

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
