import type {
  ApiTransport,
  ChangeOffer,
  ChangeOfferStatus,
  ChangeOfferTerms,
  EditableProjectStatus,
  FinalDeliveryStatus,
  MilestoneStatus,
  OfferTerms,
  Project,
  ProjectStatus,
  ReviewStatus,
  WorkVersion,
} from '@/lib/api'

import { ApiError, isApiError } from '@/lib/api'
import { parseInputToMoneyAmount } from '@/lib/catalog-helpers'
import { resolveAttachmentContentType } from '@/lib/file-validation'
import { formatDateId } from '@/lib/format'
import { PROJECT_STATUS_META } from '@/lib/status'

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
export const PROJECT_UPLOAD_EXPIRY_BUFFER_MS = 15_000
const MAX_UPLOAD_REFRESH_PASSES = 3

export interface ProjectBoardColumn {
  readonly description: string
  readonly label: string
  readonly status: ProjectStatus
}

export const PROJECT_BOARD_COLUMNS: readonly ProjectBoardColumn[] = [
  {
    description: PROJECT_STATUS_META['To Do'].description,
    label: PROJECT_STATUS_META['To Do'].label,
    status: 'To Do',
  },
  {
    description: PROJECT_STATUS_META['In Progress'].description,
    label: PROJECT_STATUS_META['In Progress'].label,
    status: 'In Progress',
  },
  {
    description: PROJECT_STATUS_META['In Review'].description,
    label: PROJECT_STATUS_META['In Review'].label,
    status: 'In Review',
  },
  {
    description: PROJECT_STATUS_META.Completed.description,
    label: PROJECT_STATUS_META.Completed.label,
    status: 'Completed',
  },
]

export const EDITABLE_PROJECT_STATUS_OPTIONS: readonly {
  readonly label: string
  readonly value: EditableProjectStatus
}[] = [
  { label: 'Belum dimulai (To Do)', value: 'To Do' },
  { label: 'Sedang dikerjakan (In Progress)', value: 'In Progress' },
  { label: 'Dalam peninjauan (In Review)', value: 'In Review' },
]

export const MILESTONE_STATUS_OPTIONS: readonly {
  readonly label: string
  readonly value: MilestoneStatus
}[] = [
  { label: 'Belum dimulai', value: 'Pending' },
  { label: 'Sedang dikerjakan', value: 'In Progress' },
  { label: 'Selesai', value: 'Done' },
]

export const REVIEW_STATUS_LABELS: Readonly<Record<ReviewStatus, string>> = {
  Approved: 'Disetujui klien',
  'Changes Requested': 'Perlu revisi',
  Pending: 'Menunggu tinjauan klien',
}

export const CHANGE_OFFER_STATUS_LABELS: Readonly<Record<ChangeOfferStatus, string>> = {
  Accepted: 'Diterima klien',
  Declined: 'Ditolak klien',
  Pending: 'Menunggu keputusan klien',
}

export const FINAL_DELIVERY_STATUS_LABELS: Readonly<Record<FinalDeliveryStatus, string>> = {
  Accepted: 'Diterima klien',
  Pending: 'Menunggu penerimaan akhir klien',
}

export function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

export function getMilestoneProgress(project: Project): {
  readonly done: number
  readonly total: number
} {
  const done = project.milestones.filter(milestone => milestone.status === 'Done').length
  return { done, total: project.milestones.length }
}

export function getPendingReviewsCount(project: Project): number {
  let count = 0
  for (const version of project.workVersions) {
    for (const review of version.reviews) {
      if (review.status === 'Pending') {
        count += 1
      }
    }
  }
  return count
}

export function getPendingChangeOffer(project: Project): ChangeOffer | undefined {
  return project.changeOffers.find(offer => offer.status === 'Pending')
}

export function hasPendingFinalDelivery(project: Project): boolean {
  return project.finalDelivery?.status === 'Pending'
}

export function isSafeDownloadUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) {
    return false
  }
  if (trimmed.startsWith('data:image/')) {
    return true
  }
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

export function triggerSafeFileDownload(url: string, fileName: string): void {
  if (!isSafeDownloadUrl(url)) {
    return
  }
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.rel = 'noopener noreferrer'
  link.referrerPolicy = 'no-referrer'
  link.target = '_blank'
  document.body.append(link)
  link.click()
  link.remove()
}

export interface ChangeOfferFormValues {
  readonly amountInput: string
  readonly deliveryDateInput: string
  readonly scopeInput: string
}

export interface ValidatedChangeOfferResult {
  readonly errors: Readonly<Record<string, string>>
  readonly payload?: ChangeOfferTerms
}

function parseOptionalChangeOfferAmount(
  rawAmount: string,
  currency: string,
  errors: Record<string, string>,
): number | undefined {
  const trimmed = rawAmount.trim()
  if (!trimmed) {
    return undefined
  }
  const amount = parseInputToMoneyAmount(trimmed, currency)
  if (amount === null) {
    errors.amount =
      currency === 'IDR'
        ? 'Masukkan nominal rupiah bulat >= 0 tanpa desimal (mis. 500000).'
        : `Masukkan nominal valid dalam ${currency} sesuai jumlah desimal mata uang.`
    return undefined
  }
  return amount
}

function parseOptionalChangeOfferDate(
  rawDate: string,
  startDate: string | undefined,
  errors: Record<string, string>,
): string | undefined {
  const trimmed = rawDate.trim()
  if (!trimmed) {
    return undefined
  }
  if (!DATE_ONLY_PATTERN.test(trimmed)) {
    errors.deliveryDate = 'Format tanggal pengiriman harus YYYY-MM-DD.'
    return undefined
  }
  if (startDate && trimmed < startDate) {
    errors.deliveryDate = `Tanggal pengiriman tidak boleh lebih awal dari tanggal mulai proyek (${formatDateId(startDate)}).`
    return undefined
  }
  return trimmed
}

/**
 * Validate manual Change Offer form inputs and build a contract-compliant `ChangeOfferTerms`
 * payload using exact string-based `MoneyAmount` scaling (no floating-point multiplication).
 */
export function validateChangeOfferForm(
  values: ChangeOfferFormValues,
  currentTerms: OfferTerms,
): ValidatedChangeOfferResult {
  const errors: Record<string, string> = {}
  const parsedAmount = parseOptionalChangeOfferAmount(
    values.amountInput,
    currentTerms.currency,
    errors,
  )
  const parsedDate = parseOptionalChangeOfferDate(
    values.deliveryDateInput,
    currentTerms.startDate,
    errors,
  )
  const trimmedScope = values.scopeInput.trim()
  const parsedScope = trimmedScope.length > 0 ? trimmedScope : undefined

  const hasAnyField =
    parsedAmount !== undefined || parsedScope !== undefined || parsedDate !== undefined
  if (Object.keys(errors).length === 0 && !hasAnyField) {
    errors.form =
      'Isi minimal satu perubahan (harga total baru, catatan ruang lingkup, atau tanggal pengiriman baru).'
  }

  if (Object.keys(errors).length > 0) {
    return { errors }
  }

  return {
    errors,
    payload: {
      ...(parsedAmount !== undefined ? { amount: parsedAmount } : {}),
      ...(parsedScope !== undefined ? { scope: parsedScope } : {}),
      ...(parsedDate !== undefined ? { deliveryDate: parsedDate } : {}),
    },
  }
}

export interface CachedProjectUploadEntry {
  readonly expiresAtMs: number
  readonly fileId: string
}

export interface UploadProjectFilesOptions {
  readonly api: ApiTransport
  readonly cache: WeakMap<File, CachedProjectUploadEntry>
  readonly files: readonly File[]
  readonly now?: () => number
  readonly onProgress?: (label: string) => void
  readonly projectId: string
}

/**
 * Reserve and upload private Project files with all D1/D2/D4 guardrails:
 *
 * - Resolves canonical MIME (`image/png`, `image/jpeg`, `image/webp`, `application/pdf`).
 * - Wraps body with `file.slice(0, file.size, contentType)` when browser `file.type` differs (e.g.
 *   `application/octet-stream` for `.pdf`).
 * - Checks `now()` per file against expiry buffer and re-verifies every cached reservation before
 *   returning `fileIds` so earlier files cannot expire while later files are uploading.
 */
export async function uploadProjectFilesWithCache({
  api,
  cache,
  files,
  now = () => Date.now(),
  onProgress,
  projectId,
}: UploadProjectFilesOptions): Promise<string[]> {
  async function uploadSingle(file: File, index: number): Promise<CachedProjectUploadEntry> {
    const contentType = resolveAttachmentContentType(file)
    if (!contentType) {
      throw new Error(`Format berkas "${file.name}" tidak didukung.`)
    }

    onProgress?.(`Mengunggah berkas ${index + 1} dari ${files.length}…`)

    const presigned = await api.createProjectUpload(projectId, {
      contentType,
      fileName: file.name,
      sizeBytes: file.size,
    })

    const normalizedFileType = file.type.trim().toLowerCase()
    const uploadBody =
      normalizedFileType === contentType ? file : file.slice(0, file.size, contentType)

    await api.uploadFileToPresignedUrl(presigned, uploadBody)

    const parsedExpiry = Date.parse(presigned.expiresAt)
    const entry: CachedProjectUploadEntry = {
      expiresAtMs: Number.isNaN(parsedExpiry) ? now() + 10 * 60 * 1000 : parsedExpiry,
      fileId: presigned.fileId,
    }
    cache.set(file, entry)
    return entry
  }

  const collected: {
    entry: CachedProjectUploadEntry
    readonly file: File
    readonly index: number
  }[] = []

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]
    if (!file) {
      continue
    }
    const cached = cache.get(file)
    if (cached && cached.expiresAtMs - PROJECT_UPLOAD_EXPIRY_BUFFER_MS > now()) {
      collected.push({ entry: cached, file, index })
      continue
    }
    const fresh = await uploadSingle(file, index)
    collected.push({ entry: fresh, file, index })
  }

  // Synchronously validate the full batch after each refresh pass so slow later refreshes cannot
  // leave earlier reservations expired.
  for (let pass = 0; pass < MAX_UPLOAD_REFRESH_PASSES; pass += 1) {
    const checkTimeMs = now()
    const expiredItems = collected.filter(
      item => item.entry.expiresAtMs - PROJECT_UPLOAD_EXPIRY_BUFFER_MS <= checkTimeMs,
    )
    if (expiredItems.length === 0) {
      return collected.map(item => item.entry.fileId)
    }

    for (const item of expiredItems) {
      item.entry = await uploadSingle(item.file, item.index)
    }
  }

  const finalCheckTimeMs = now()
  const stillExpired = collected.some(
    item => item.entry.expiresAtMs - PROJECT_UPLOAD_EXPIRY_BUFFER_MS <= finalCheckTimeMs,
  )
  if (stillExpired) {
    throw new ApiError({
      code: 'upload_incomplete',
      status: 422,
      title: 'Unprocessable Entity',
      detail:
        'Reservasi unggahan berkas kedaluwarsa saat mengunggah berkas lain. Coba kirim ulang.',
    })
  }

  return collected.map(item => item.entry.fileId)
}

export function invalidateProjectUploadCache(
  cache: WeakMap<File, CachedProjectUploadEntry>,
  files: readonly File[],
): void {
  for (const file of files) {
    cache.delete(file)
  }
}

export function isUncertainSubmissionError(error: unknown): boolean {
  if (!isApiError(error)) {
    return true
  }
  return (
    error.isNetworkError ||
    error.status >= 500 ||
    error.code === 'upload_incomplete' ||
    error.code === 'validation_failed'
  )
}

export type ReconciledSubmissionResult =
  | { readonly kind: 'not_committed' }
  | {
      readonly kind: 'committed'
      readonly project: Project
      readonly workVersion?: WorkVersion
    }

/**
 * When a work-version or Final Delivery POST fails with an uncertain or claim error after uploading
 * files, check the authoritative Project state so a silently committed submission is recovered
 * instead of failing forever on already-Claimed cached file IDs. Always invalidates the cached
 * entries for the submitted files so any subsequent retry reserves fresh unconsumed file IDs.
 */
export async function reconcileUncertainProjectSubmission(options: {
  readonly api: ApiTransport
  readonly cache: WeakMap<File, CachedProjectUploadEntry>
  readonly existingWorkVersionIds?: ReadonlySet<string>
  readonly fileIds: readonly string[]
  readonly files: readonly File[]
  readonly kind: 'final_delivery' | 'work_version'
  readonly previousFinalDeliveryId?: string
  readonly projectId: string
}): Promise<ReconciledSubmissionResult> {
  const {
    api,
    cache,
    existingWorkVersionIds,
    fileIds,
    files,
    kind,
    previousFinalDeliveryId,
    projectId,
  } = options
  invalidateProjectUploadCache(cache, files)

  if (fileIds.length === 0) {
    return { kind: 'not_committed' }
  }

  const submittedIdSet = new Set(fileIds)
  try {
    const refreshed = await api.getDesignerProject(projectId)
    if (kind === 'final_delivery') {
      const delivery = refreshed.finalDelivery
      if (
        delivery &&
        delivery.id !== previousFinalDeliveryId &&
        delivery.files.some(file => submittedIdSet.has(file.id))
      ) {
        return { kind: 'committed', project: refreshed }
      }
      return { kind: 'not_committed' }
    }

    const matchedVersion = [...refreshed.workVersions]
      .reverse()
      .find(
        version =>
          !existingWorkVersionIds?.has(version.id) &&
          version.files.some(file => submittedIdSet.has(file.id)),
      )
    if (matchedVersion) {
      return { kind: 'committed', project: refreshed, workVersion: matchedVersion }
    }
    return { kind: 'not_committed' }
  } catch {
    return { kind: 'not_committed' }
  }
}
