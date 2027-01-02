import type { HttpV2Transport } from './http-v2-transport'

import { DYNAMIC_FIELD_KEYS } from '@/features/service-authoring/lexical-terms'

import { createHttpV2Transport } from './http-v2-transport'
import { ApiError } from './problem'
import {
  isValidAuthorizedServiceAuthoringRecord,
  isValidAuthorizedServiceRevisionSnapshot,
  isValidPublicServiceDetail,
  isValidWorkspaceDefaultPolicy,
  isValidWorkspaceDefaultPolicyUpdateResult,
  isValidWorkspaceServiceListResponse,
} from './service-authoring-validators'
import { classifyHttpV2Problem, isSessionExpiredError } from './v2-problem'

export { DYNAMIC_FIELD_KEYS }

export type DynamicFieldKey = (typeof DYNAMIC_FIELD_KEYS)[number]

export type TextFormatBitmask = 0 | 1 | 2 | 3 | 8 | 9 | 10 | 11
export type TextDirection = 'ltr' | 'rtl' | null
export type BlockElementFormat = '' | 'left' | 'start' | 'center' | 'right' | 'end' | 'justify'
export type HeadingTag = 'h2' | 'h3' | 'h4'
export type PolicyFieldSource = 'workspace_default' | 'service_override'
export type AddOnVisibility = 'client_selectable' | 'quote_only'
export type AddOnSelectionMode = 'single' | 'multiple'

export interface Money {
  readonly amount: number
  readonly currency: string
}

export interface ServicePolicySourceRef {
  readonly id: string
  readonly kind: 'ServicePolicy'
  readonly revision: number
}

export interface LexicalTextNode {
  readonly detail: 0
  readonly format: TextFormatBitmask
  readonly mode: 'normal'
  readonly style: ''
  readonly text: string
  readonly type: 'text'
  readonly version: 1
}

export interface LexicalLinebreakNode {
  readonly type: 'linebreak'
  readonly version: 1
}

export interface LexicalDynamicFieldNode {
  readonly field: DynamicFieldKey
  readonly type: 'dynamic-field'
  readonly version: 1
}

export interface ResolvedDynamicFieldNode {
  readonly field: DynamicFieldKey
  readonly renderedText: string
  readonly type: 'resolved-dynamic-field'
  readonly version: 1
}

export interface LexicalLinkNode {
  readonly children: readonly (LexicalTextNode | LexicalDynamicFieldNode)[]
  readonly rel: 'noopener noreferrer' | 'noreferrer'
  readonly target: '_blank' | null
  readonly title?: string | null
  readonly type: 'link'
  readonly url: string
  readonly version: 1
}

export interface ResolvedLexicalLinkNode {
  readonly children: readonly (LexicalTextNode | ResolvedDynamicFieldNode)[]
  readonly rel: 'noopener noreferrer' | 'noreferrer'
  readonly target: '_blank' | null
  readonly title?: string | null
  readonly type: 'link'
  readonly url: string
  readonly version: 1
}

export type LexicalInlineNode =
  | LexicalTextNode
  | LexicalLinebreakNode
  | LexicalDynamicFieldNode
  | LexicalLinkNode

export type ResolvedLexicalInlineNode =
  | LexicalTextNode
  | LexicalLinebreakNode
  | ResolvedDynamicFieldNode
  | ResolvedLexicalLinkNode

export interface LexicalParagraphNode {
  readonly blockId: string
  readonly children: readonly LexicalInlineNode[]
  readonly direction: TextDirection
  readonly format: BlockElementFormat
  readonly indent: number
  readonly type: 'paragraph'
  readonly version: 1
}

export interface ResolvedLexicalParagraphNode {
  readonly blockId: string
  readonly children: readonly ResolvedLexicalInlineNode[]
  readonly direction: TextDirection
  readonly format: BlockElementFormat
  readonly indent: number
  readonly type: 'paragraph'
  readonly version: 1
}

export interface LexicalHeadingNode {
  readonly blockId: string
  readonly children: readonly LexicalInlineNode[]
  readonly direction: TextDirection
  readonly format: BlockElementFormat
  readonly indent: number
  readonly tag: HeadingTag
  readonly type: 'heading'
  readonly version: 1
}

export interface ResolvedLexicalHeadingNode {
  readonly blockId: string
  readonly children: readonly ResolvedLexicalInlineNode[]
  readonly direction: TextDirection
  readonly format: BlockElementFormat
  readonly indent: number
  readonly tag: HeadingTag
  readonly type: 'heading'
  readonly version: 1
}

export interface LexicalListItemNode {
  readonly blockId: string
  readonly children: readonly LexicalInlineNode[]
  readonly direction: TextDirection
  readonly format: BlockElementFormat
  readonly indent: number
  readonly type: 'listitem'
  readonly value: number
  readonly version: 1
}

export interface ResolvedLexicalListItemNode {
  readonly blockId: string
  readonly children: readonly ResolvedLexicalInlineNode[]
  readonly direction: TextDirection
  readonly format: BlockElementFormat
  readonly indent: number
  readonly type: 'listitem'
  readonly value: number
  readonly version: 1
}

export interface LexicalBulletListNode {
  readonly children: readonly LexicalListItemNode[]
  readonly direction: TextDirection
  readonly format: BlockElementFormat
  readonly indent: number
  readonly listType: 'bullet'
  readonly start: 1
  readonly tag: 'ul'
  readonly type: 'list'
  readonly version: 1
}

export interface ResolvedLexicalBulletListNode {
  readonly children: readonly ResolvedLexicalListItemNode[]
  readonly direction: TextDirection
  readonly format: BlockElementFormat
  readonly indent: number
  readonly listType: 'bullet'
  readonly start: 1
  readonly tag: 'ul'
  readonly type: 'list'
  readonly version: 1
}

export interface LexicalNumberListNode {
  readonly children: readonly LexicalListItemNode[]
  readonly direction: TextDirection
  readonly format: BlockElementFormat
  readonly indent: number
  readonly listType: 'number'
  readonly start: number
  readonly tag: 'ol'
  readonly type: 'list'
  readonly version: 1
}

export interface ResolvedLexicalNumberListNode {
  readonly children: readonly ResolvedLexicalListItemNode[]
  readonly direction: TextDirection
  readonly format: BlockElementFormat
  readonly indent: number
  readonly listType: 'number'
  readonly start: number
  readonly tag: 'ol'
  readonly type: 'list'
  readonly version: 1
}

export type LexicalBlockNode =
  | LexicalParagraphNode
  | LexicalHeadingNode
  | LexicalBulletListNode
  | LexicalNumberListNode

export type ResolvedLexicalBlockNode =
  | ResolvedLexicalParagraphNode
  | ResolvedLexicalHeadingNode
  | ResolvedLexicalBulletListNode
  | ResolvedLexicalNumberListNode

export interface LexicalRootNode {
  readonly children: readonly LexicalBlockNode[]
  readonly direction: TextDirection
  readonly format: ''
  readonly indent: 0
  readonly type: 'root'
  readonly version: 1
}

export interface ResolvedLexicalRootNode {
  readonly children: readonly ResolvedLexicalBlockNode[]
  readonly direction: TextDirection
  readonly format: ''
  readonly indent: 0
  readonly type: 'root'
  readonly version: 1
}

export interface LexicalTermsDocument {
  readonly editor: 'lexical'
  readonly root: LexicalRootNode
  readonly schemaVersion: 1
}

export interface ResolvedFieldValues {
  readonly basePrice: string
  readonly estimatedTurnaroundWorkingDays: string
  readonly includedRevisionCount: string
  readonly publicDesignerName: string
  readonly serviceName: string
}

export interface ResolvedLexicalTermsDocument {
  readonly editor: 'lexical'
  readonly renderedPlainText: string
  readonly resolvedFieldValues: ResolvedFieldValues
  readonly root: ResolvedLexicalRootNode
  readonly schemaVersion: 1
  readonly serviceRevision: number
  readonly sourcePolicyRef: ServicePolicySourceRef
}

export interface PublicResolvedLexicalTermsDocument {
  readonly editor: 'lexical'
  readonly renderedPlainText: string
  readonly resolvedFieldValues: ResolvedFieldValues
  readonly root: ResolvedLexicalRootNode
  readonly schemaVersion: 1
  readonly serviceRevision: number
}

export type PolicyRule<T> =
  | { readonly mode: 'inherit' }
  | { readonly mode: 'override'; readonly value: T }

export interface ServicePolicyConfiguration {
  readonly includedRevisionCount: PolicyRule<number>
  readonly offeredUsageRights: PolicyRule<string>
  readonly privatePolicyGuidance: PolicyRule<string | null>
  readonly termsDocument: PolicyRule<LexicalTermsDocument>
}

export interface EffectivePolicyFieldProvenance {
  readonly includedRevisionCount: PolicyFieldSource
  readonly offeredUsageRights: PolicyFieldSource
  readonly privatePolicyGuidance: PolicyFieldSource
  readonly termsDocument: PolicyFieldSource
}

export interface WorkspaceDefaultPolicy {
  readonly currency: string
  readonly includedRevisionCount: number
  readonly offeredUsageRights: string
  readonly policyId: string
  readonly policyRevision: number
  readonly privatePolicyGuidance: string | null
  readonly publicDesignerName: string
  readonly termsDocument: LexicalTermsDocument
  readonly updatedAt: string
  readonly workspaceId: string
}

export interface WorkspaceDefaultPolicyPatch {
  readonly expectedPolicyRevision?: number
  readonly includedRevisionCount?: number
  readonly offeredUsageRights?: string
  readonly privatePolicyGuidance?: string | null
  readonly publicDesignerName?: string
  readonly termsDocument?: LexicalTermsDocument
}

export interface WorkspaceDefaultPolicyUpdateResult {
  readonly advancedInheritingServiceIds: readonly string[]
  readonly workspaceDefaultPolicy: WorkspaceDefaultPolicy
}

export interface AuthorizedEffectivePolicy {
  readonly effectivePolicyRef: ServicePolicySourceRef
  readonly fieldSources: EffectivePolicyFieldProvenance
  readonly includedRevisionCount: number
  readonly offeredUsageRights: string
  readonly privatePolicyGuidance: string | null
  readonly resolvedTerms: ResolvedLexicalTermsDocument
  readonly serviceOverridePolicyRevision: number | null
  readonly termsDocument: LexicalTermsDocument
  readonly workspaceDefaultPolicyRef: ServicePolicySourceRef
}

export interface PublicEffectivePolicy {
  readonly includedRevisionCount: number
  readonly offeredUsageRights: string
  readonly resolvedTerms: PublicResolvedLexicalTermsDocument
}

export interface LinkedFormChoiceRef {
  readonly fieldId: string
  readonly optionId: string
}

export type PricingUnitRule =
  | { readonly kind: 'fixed'; readonly unitAmount: Money }
  | { readonly basisPoints: number; readonly kind: 'percentage' }

export type AdditionalTurnaroundRule =
  | { readonly enabled: false }
  | { readonly enabled: true; readonly workingDaysPerUnit: number }

export interface AuthorizedAddOnOption {
  readonly addOnId: string
  readonly additionalTurnaround: AdditionalTurnaroundRule
  readonly agentGuidance?: string
  readonly defaultQuantity: 1
  readonly description?: string
  readonly label: string
  readonly linkedFormChoice?: LinkedFormChoiceRef
  readonly maxQuantity: number
  readonly unitRule: PricingUnitRule
  readonly visibility: AddOnVisibility
}

export interface PublicAddOnOption {
  readonly addOnId: string
  readonly additionalTurnaround: AdditionalTurnaroundRule
  readonly defaultQuantity: 1
  readonly description?: string
  readonly label: string
  readonly linkedFormChoice?: LinkedFormChoiceRef
  readonly maxQuantity: number
  readonly unitRule: PricingUnitRule
  readonly visibility: 'client_selectable'
}

export interface AuthorizedAddOnGroup {
  readonly groupId: string
  readonly label: string
  readonly options: readonly AuthorizedAddOnOption[]
  readonly required: boolean
  readonly selectionMode: AddOnSelectionMode
}

export interface PublicAddOnGroup {
  readonly groupId: string
  readonly label: string
  readonly options: readonly PublicAddOnOption[]
  readonly required: boolean
  readonly selectionMode: AddOnSelectionMode
}

export interface AuthorizedServicePricingBasis {
  readonly addOnGroups: readonly AuthorizedAddOnGroup[]
  readonly agentGuidance?: string
  readonly baseEstimatedTurnaroundWorkingDays: number
  readonly basePrice: Money
  readonly effectivePolicyRef?: ServicePolicySourceRef
  readonly serviceId: string
  readonly serviceRevision: number
}

export interface PublicServicePricingBasis {
  readonly addOnGroups: readonly PublicAddOnGroup[]
  readonly baseEstimatedTurnaroundWorkingDays: number
  readonly basePrice: Money
  readonly serviceId: string
  readonly serviceRevision: number
}

export type RequestFormAttachmentContentType =
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp'
  | 'application/pdf'

export interface RequestFormChoiceOption {
  readonly description?: string
  readonly label: string
  readonly linkedAddOnId?: string
  readonly optionId: string
}

export interface TextRequestFormField {
  readonly answerType: 'text'
  readonly constraints?: {
    readonly maxLength?: number
    readonly minLength?: number
  }
  readonly description?: string
  readonly fieldId: string
  readonly label: string
  readonly presentation: {
    readonly placeholder?: string
    readonly textStyle: 'short_text' | 'long_text'
  }
  readonly required: boolean
}

export interface SingleChoiceRequestFormField {
  readonly answerType: 'choice'
  readonly description?: string
  readonly fieldId: string
  readonly label: string
  readonly options: readonly RequestFormChoiceOption[]
  readonly presentation?: {
    readonly helpText?: string
    readonly placeholder?: string
  }
  readonly required: boolean
  readonly selectionMode: 'single'
}

export interface MultipleChoiceRequestFormField {
  readonly answerType: 'choice'
  readonly constraints?: {
    readonly maxSelections?: number
    readonly minSelections?: number
  }
  readonly description?: string
  readonly fieldId: string
  readonly label: string
  readonly options: readonly RequestFormChoiceOption[]
  readonly presentation?: {
    readonly helpText?: string
  }
  readonly required: boolean
  readonly selectionMode: 'multiple'
}

export interface NumberRequestFormField {
  readonly answerType: 'number'
  readonly constraints?: {
    readonly integerOnly?: boolean
    readonly max?: number
    readonly min?: number
  }
  readonly description?: string
  readonly fieldId: string
  readonly label: string
  readonly presentation?: {
    readonly placeholder?: string
    readonly unitLabel?: string
  }
  readonly required: boolean
}

export interface DateRequestFormField {
  readonly answerType: 'date'
  readonly constraints?: {
    readonly maxDate?: string
    readonly minDate?: string
  }
  readonly description?: string
  readonly fieldId: string
  readonly label: string
  readonly presentation?: {
    readonly placeholder?: string
  }
  readonly required: boolean
}

export interface FilesRequestFormField {
  readonly answerType: 'files'
  readonly constraints: {
    readonly allowedContentTypes: readonly RequestFormAttachmentContentType[]
    readonly maxFiles: number
    readonly maxSizeBytes: number
  }
  readonly description?: string
  readonly fieldId: string
  readonly label: string
  readonly presentation?: {
    readonly helpText?: string
  }
  readonly required: boolean
}

export type RequestFormField =
  | TextRequestFormField
  | SingleChoiceRequestFormField
  | MultipleChoiceRequestFormField
  | NumberRequestFormField
  | DateRequestFormField
  | FilesRequestFormField

export interface ServiceRequestFormAuthoringConfig {
  readonly fields: readonly RequestFormField[]
  readonly schemaVersion: 2
}

export interface PublicRequestFormConfiguration {
  readonly fields: readonly RequestFormField[]
  readonly schemaVersion: 2
  readonly serviceId: string
  readonly serviceRevision: number
}

export interface CreateWorkspaceServiceRequest {
  readonly addOnGroups: readonly AuthorizedAddOnGroup[]
  readonly baseEstimatedTurnaroundWorkingDays: number
  readonly basePrice: Money
  readonly name: string
  readonly policyConfiguration: ServicePolicyConfiguration
  readonly requestFormConfig: ServiceRequestFormAuthoringConfig
  readonly serviceAgentGuidance: string | null
  readonly serviceIntakeOpen: boolean
  readonly slug: string
  readonly summary: string
}

export interface UpdateWorkspaceServiceRequest {
  readonly addOnGroups?: readonly AuthorizedAddOnGroup[]
  readonly baseEstimatedTurnaroundWorkingDays?: number
  readonly basePrice?: Money
  readonly expectedServiceRevision?: number
  readonly name?: string
  readonly policyConfiguration?: ServicePolicyConfiguration
  readonly requestFormConfig?: ServiceRequestFormAuthoringConfig
  readonly serviceAgentGuidance?: string | null
  readonly serviceIntakeOpen?: boolean
  readonly slug?: string
  readonly summary?: string
}

export interface AuthorizedServiceAuthoringRecord {
  readonly archivedAt: string | null
  readonly createdAt: string
  readonly effectivePolicy: AuthorizedEffectivePolicy
  readonly name: string
  readonly policyConfiguration: ServicePolicyConfiguration
  readonly pricingBasis: AuthorizedServicePricingBasis
  readonly requestForm: PublicRequestFormConfiguration
  readonly serviceAgentGuidance: string | null
  readonly serviceId: string
  readonly serviceIntakeOpen: boolean
  readonly serviceRevision: number
  readonly slug: string
  readonly summary: string
  readonly updatedAt: string
  readonly workspaceId: string
  readonly workspaceIntakeOpen: boolean
}

export interface AuthorizedServiceRevisionSnapshot {
  readonly effectivePolicy: AuthorizedEffectivePolicy
  readonly isLatestRevision: boolean
  readonly latestServiceRevision: number
  readonly name: string
  readonly policyConfiguration: ServicePolicyConfiguration
  readonly pricingBasis: AuthorizedServicePricingBasis
  readonly recordedAt: string
  readonly requestForm: PublicRequestFormConfiguration
  readonly serviceAgentGuidance: string | null
  readonly serviceId: string
  readonly serviceIntakeOpen: boolean
  readonly serviceRevision: number
  readonly slug: string
  readonly summary: string
  readonly workspaceId: string
}

export interface WorkspaceServiceListResponse {
  readonly items: readonly AuthorizedServiceAuthoringRecord[]
}

export interface PublicServiceDetail {
  readonly designerSlug: string
  readonly effectivePolicy: PublicEffectivePolicy
  readonly name: string
  readonly pricingBasis: PublicServicePricingBasis
  readonly publicDesignerName: string
  readonly requestForm: PublicRequestFormConfiguration
  readonly serviceId: string
  readonly serviceIntakeOpen: boolean
  readonly serviceRevision: number
  readonly serviceSlug: string
  readonly summary: string
  readonly workspaceIntakeOpen: boolean
}

export interface ServiceAuthoringMutationOptions {
  readonly idempotencyKey?: string
  readonly signal?: AbortSignal
}

export interface ServiceAuthoringApiClient {
  readonly createWorkspaceService: (
    payload: CreateWorkspaceServiceRequest,
    options?: ServiceAuthoringMutationOptions,
  ) => Promise<AuthorizedServiceAuthoringRecord>
  readonly getPublicServiceDetail: (
    designerSlug: string,
    serviceSlug: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<PublicServiceDetail>
  readonly getWorkspaceDefaultPolicy: (options?: {
    readonly signal?: AbortSignal
  }) => Promise<WorkspaceDefaultPolicy>
  readonly getWorkspaceService: (
    serviceId: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<AuthorizedServiceAuthoringRecord>
  readonly getWorkspaceServiceRevision: (
    serviceId: string,
    serviceRevision: number,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<AuthorizedServiceRevisionSnapshot>
  readonly listWorkspaceServices: (options?: {
    readonly signal?: AbortSignal
  }) => Promise<WorkspaceServiceListResponse>
  readonly updateWorkspaceDefaultPolicy: (
    patch: WorkspaceDefaultPolicyPatch,
    options?: ServiceAuthoringMutationOptions,
  ) => Promise<WorkspaceDefaultPolicyUpdateResult>
  readonly updateWorkspaceService: (
    serviceId: string,
    patch: UpdateWorkspaceServiceRequest,
    options?: ServiceAuthoringMutationOptions,
  ) => Promise<AuthorizedServiceAuthoringRecord>
}

export interface ServiceAuthoringApiClientOptions {
  readonly baseUrl?: string
  readonly fetchImpl?: typeof fetch
  readonly transport?: HttpV2Transport
}

function makeResponseParser<T>(validate: (payload: unknown) => payload is T) {
  return (payload: unknown): T => {
    if (!validate(payload)) {
      throw new ApiError({
        code: 'invalid_response',
        detail: 'Format respons server tidak sesuai kontrak layanan.',
        status: 502,
        title: 'Respons server tidak valid',
      })
    }
    return payload
  }
}

const parseWorkspaceDefaultPolicy = makeResponseParser(isValidWorkspaceDefaultPolicy)
const parseWorkspaceDefaultPolicyUpdateResult = makeResponseParser(
  isValidWorkspaceDefaultPolicyUpdateResult,
)
const parseWorkspaceServiceList = makeResponseParser(isValidWorkspaceServiceListResponse)
const parseAuthorizedServiceRecord = makeResponseParser(isValidAuthorizedServiceAuthoringRecord)
const parseAuthorizedServiceRevision = makeResponseParser(isValidAuthorizedServiceRevisionSnapshot)
const parsePublicServiceDetail = makeResponseParser(isValidPublicServiceDetail)

export function createServiceAuthoringApiClient(
  options: ServiceAuthoringApiClientOptions = {},
): ServiceAuthoringApiClient {
  const transport =
    options.transport ??
    createHttpV2Transport({
      baseUrl: options.baseUrl,
      fetchImpl: options.fetchImpl,
    })

  return {
    getWorkspaceDefaultPolicy(reqOptions): Promise<WorkspaceDefaultPolicy> {
      return transport.get('/workspace/default-policy', {
        parse: parseWorkspaceDefaultPolicy,
        signal: reqOptions?.signal,
      })
    },

    updateWorkspaceDefaultPolicy(
      patch: WorkspaceDefaultPolicyPatch,
      reqOptions,
    ): Promise<WorkspaceDefaultPolicyUpdateResult> {
      return transport.patch('/workspace/default-policy', patch, {
        idempotencyKey: reqOptions?.idempotencyKey,
        parse: parseWorkspaceDefaultPolicyUpdateResult,
        signal: reqOptions?.signal,
      })
    },

    listWorkspaceServices(reqOptions): Promise<WorkspaceServiceListResponse> {
      return transport.get('/workspace/services', {
        parse: parseWorkspaceServiceList,
        signal: reqOptions?.signal,
      })
    },

    createWorkspaceService(
      payload: CreateWorkspaceServiceRequest,
      reqOptions,
    ): Promise<AuthorizedServiceAuthoringRecord> {
      return transport.post('/workspace/services', payload, {
        idempotencyKey: reqOptions?.idempotencyKey,
        parse: parseAuthorizedServiceRecord,
        signal: reqOptions?.signal,
      })
    },

    getWorkspaceService(serviceId: string, reqOptions): Promise<AuthorizedServiceAuthoringRecord> {
      return transport.get(`/workspace/services/${encodeURIComponent(serviceId)}`, {
        parse: parseAuthorizedServiceRecord,
        signal: reqOptions?.signal,
      })
    },

    updateWorkspaceService(
      serviceId: string,
      patch: UpdateWorkspaceServiceRequest,
      reqOptions,
    ): Promise<AuthorizedServiceAuthoringRecord> {
      return transport.patch(`/workspace/services/${encodeURIComponent(serviceId)}`, patch, {
        idempotencyKey: reqOptions?.idempotencyKey,
        parse: parseAuthorizedServiceRecord,
        signal: reqOptions?.signal,
      })
    },

    getWorkspaceServiceRevision(
      serviceId: string,
      serviceRevision: number,
      reqOptions,
    ): Promise<AuthorizedServiceRevisionSnapshot> {
      return transport.get(
        `/workspace/services/${encodeURIComponent(serviceId)}/revisions/${encodeURIComponent(String(serviceRevision))}`,
        {
          parse: parseAuthorizedServiceRevision,
          signal: reqOptions?.signal,
        },
      )
    },

    getPublicServiceDetail(
      designerSlug: string,
      serviceSlug: string,
      reqOptions,
    ): Promise<PublicServiceDetail> {
      return transport.get(
        `/public/designers/${encodeURIComponent(designerSlug)}/services/${encodeURIComponent(serviceSlug)}`,
        {
          parse: parsePublicServiceDetail,
          signal: reqOptions?.signal,
          suppressSessionExpiryNotification: true,
        },
      )
    },
  }
}

export interface NormalizedAuthoringError {
  readonly code: string
  readonly fieldErrors: Record<string, string>
  readonly isConflict: boolean
  readonly isSessionExpired: boolean
  readonly isSlugConflict: boolean
  readonly message: string
  readonly status: number
  readonly title: string
}

const AUTHORING_PROBLEM_MESSAGES: Readonly<Record<string, { message: string; title: string }>> = {
  currency_mismatch: {
    title: 'Mata uang tidak cocok',
    message:
      'Mata uang pada harga dasar atau add-on harus sama dengan mata uang ruang kerja aktif. Samakan mata uang lalu coba simpan lagi.',
  },
  forbidden: {
    title: 'Akses tidak diizinkan',
    message:
      'Akun kamu tidak memiliki izin mengelola layanan di ruang kerja ini. Pastikan kamu masuk dengan akun desainer yang sesuai.',
  },
  invalid_linked_form_choice: {
    title: 'Tautan form brief tidak valid',
    message:
      'Tautan antara pilihan add-on dan pertanyaan brief tidak cocok atau duplikat. Periksa add-on yang terhubung dengan form brief lalu coba simpan lagi.',
  },
  invalid_policy_configuration: {
    title: 'Pengaturan aturan belum valid',
    message:
      'Pengaturan aturan layanan belum sesuai. Periksa jumlah revisi, hak pakai, atau pilihan pewarisan lalu coba simpan lagi.',
  },
  invalid_request: {
    title: 'Permintaan tidak valid',
    message:
      'Perubahan yang dikirim belum lengkap atau berisi isian yang tidak dikenali. Periksa kembali kolom editor lalu coba simpan lagi.',
  },
  invalid_terms_document: {
    title: 'Dokumen ketentuan belum valid',
    message:
      'Dokumen ketentuan layanan berisi teks ekspresi terlarang, tautan tidak aman, atau format yang belum didukung. Perbaiki bagian ketentuan lalu coba simpan lagi.',
  },
  not_found: {
    title: 'Layanan tidak ditemukan',
    message:
      'Layanan atau revisi yang dicari tidak ditemukan di ruang kerja ini. Muat ulang daftar layanan untuk melihat data terbaru.',
  },
  policy_revision_conflict: {
    title: 'Revisi aturan bawaan ruang kerja sudah berubah',
    message:
      'Aturan bawaan ruang kerja sudah diperbarui ke revisi lebih baru. Draf kamu tetap aman. Muat revisi terbaru untuk meninjau perbedaannya sebelum menyimpan lagi.',
  },
  service_archived: {
    title: 'Layanan sudah diarsipkan',
    message:
      'Layanan ini sudah diarsipkan sehingga tidak dapat diubah lagi. Buat layanan baru jika ingin menawarkan paket serupa.',
  },
  service_revision_conflict: {
    title: 'Revisi layanan sudah berubah',
    message:
      'Layanan ini sudah diperbarui ke revisi lebih baru. Semua perubahanmu di editor tetap aman dan tidak hilang. Muat revisi terbaru untuk membandingkan sebelum menyimpan lagi.',
  },
  service_slug_conflict: {
    message: 'Slug layanan sudah dipakai layanan lain di ruang kerja ini. Gunakan slug yang unik.',
    title: 'Slug layanan sudah dipakai',
  },
  service_slug_taken: {
    message: 'Slug layanan sudah dipakai layanan lain di ruang kerja ini. Gunakan slug yang unik.',
    title: 'Slug layanan sudah dipakai',
  },
  slug_conflict: {
    message: 'Slug layanan sudah dipakai layanan lain di ruang kerja ini. Gunakan slug yang unik.',
    title: 'Slug layanan sudah dipakai',
  },
  unauthorized: {
    title: 'Perlu masuk kembali',
    message:
      'Sesi akunmu belum aktif atau sudah berakhir. Perubahan di layar tetap aman sampai kamu masuk kembali.',
  },
  unsupported_dynamic_field: {
    title: 'Field dinamis tidak didukung',
    message:
      'Ketentuan memakai field dinamis yang belum didukung. Gunakan hanya 5 field resmi yang tersedia di bilah alat ketentuan.',
  },
  unsupported_lexical_node: {
    title: 'Elemen ketentuan tidak didukung',
    message:
      'Dokumen ketentuan memuat blok atau elemen yang tidak diizinkan (seperti gambar, tabel, atau kode). Hapus elemen tersebut lalu coba simpan lagi.',
  },
}

export function normalizeServiceAuthoringError(error: unknown): NormalizedAuthoringError {
  const summary = classifyHttpV2Problem(error)
  const fieldErrors: Record<string, string> = { ...summary.fieldErrors }
  const isConflict = summary.category === 'conflict' && summary.conflictKind === 'revision'
  const isSlugConflict =
    (summary.category === 'conflict' && summary.conflictKind === 'slug') ||
    summary.code === 'service_slug_taken'
  const isSessionExpired = isSessionExpiredError(error) || summary.isSessionExpired

  if (isSlugConflict && !fieldErrors.slug) {
    fieldErrors.slug = 'Slug ini sudah dipakai layanan lain. Pilih slug yang berbeda.'
  }

  const mapped = AUTHORING_PROBLEM_MESSAGES[summary.code]
  if (mapped) {
    return {
      code: summary.code,
      fieldErrors,
      isConflict,
      isSessionExpired,
      isSlugConflict,
      message: mapped.message,
      status: summary.status,
      title: mapped.title,
    }
  }

  if (summary.category === 'session_expired') {
    return {
      code: summary.code,
      fieldErrors,
      isConflict: false,
      isSessionExpired: true,
      isSlugConflict: false,
      message: AUTHORING_PROBLEM_MESSAGES.unauthorized.message,
      status: 401,
      title: AUTHORING_PROBLEM_MESSAGES.unauthorized.title,
    }
  }

  if (summary.category === 'forbidden') {
    return {
      code: summary.code,
      fieldErrors,
      isConflict: false,
      isSessionExpired: false,
      isSlugConflict: false,
      message: AUTHORING_PROBLEM_MESSAGES.forbidden.message,
      status: 403,
      title: AUTHORING_PROBLEM_MESSAGES.forbidden.title,
    }
  }

  if (summary.category === 'network' || summary.category === 'unavailable') {
    return {
      code: summary.code,
      fieldErrors,
      isConflict: false,
      isSessionExpired: false,
      isSlugConflict: false,
      status: summary.status || 503,
      title: 'Koneksi ke server terganggu',
      message:
        'Server Beresin tidak dapat dijangkau. Semua perubahanmu tetap aman di editor. Periksa koneksimu lalu coba simpan lagi.',
    }
  }

  if (summary.category === 'validation') {
    return {
      code: summary.code,
      fieldErrors,
      isConflict: false,
      isSessionExpired: false,
      isSlugConflict: false,
      status: summary.status,
      title: 'Periksa isian editor',
      message:
        'Sebagian isian belum sesuai aturan layanan. Semua perubahanmu tetap aman di editor. Periksa bagian yang ditandai lalu coba simpan lagi.',
    }
  }

  return {
    code: summary.code,
    fieldErrors,
    isConflict,
    isSessionExpired,
    isSlugConflict,
    status: summary.status,
    title: 'Penyimpanan gagal',
    message:
      'Perubahan belum bisa disimpan saat ini. Draf kamu tetap aman di editor. Periksa isian atau koneksimu lalu coba lagi.',
  }
}
