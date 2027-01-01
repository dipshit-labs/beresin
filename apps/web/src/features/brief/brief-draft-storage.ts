import type { BriefFormValues } from './brief-form-helpers'
import type { BriefAttachmentClaim, BriefQuestion } from '@/lib/api'

import { MAX_ATTACHMENT_SIZE_BYTES, resolveAttachmentContentType } from '@/lib/file-validation'

import { createInitialBriefFormValues } from './brief-form-helpers'

const DRAFT_STORAGE_PREFIX = 'beresin.brief-draft.v1:'
const RETURN_MARKER_PREFIX = 'beresin.brief-return.v1:'

/**
 * Buffer before claim expiration to treat a claim as needing replacement.
 */
export const ATTACHMENT_CLAIM_EXPIRY_BUFFER_MS = 15_000

export interface SavedBriefAttachmentClaim {
  readonly claimExpiresAt: string
  readonly claimToken: string
  readonly contentType: string
  readonly fileId: string
  readonly fileName: string
  readonly sizeBytes: number
}

export interface BriefDraftRevision {
  readonly contentRevision: number
  readonly draftInstanceId: string
}

export interface SavedBriefDraft {
  readonly attachments: readonly SavedBriefAttachmentClaim[]
  readonly contentRevision?: number
  readonly draftInstanceId?: string
  readonly updatedAt: string
  readonly values: BriefFormValues
}

let draftInstanceCounter = 0

export function createDraftInstanceId(): string {
  draftInstanceCounter += 1
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  return `draft-${Date.now()}-${draftInstanceCounter}`
}

export interface BriefDraftSummary {
  readonly expiredAttachmentCount: number
  readonly hasContent: boolean
  readonly totalAttachmentCount: number
  readonly validAttachmentCount: number
}

function getStorage(): Storage | null {
  if (typeof globalThis.window === 'undefined') {
    return null
  }
  try {
    return globalThis.window.sessionStorage
  } catch {
    return null
  }
}

function draftKey(designerSlug: string, serviceSlug: string): string {
  return `${DRAFT_STORAGE_PREFIX}${designerSlug}/${serviceSlug}`
}

function returnMarkerKey(designerSlug: string, serviceSlug: string): string {
  return `${RETURN_MARKER_PREFIX}${designerSlug}/${serviceSlug}`
}

export function isAttachmentClaimStillValid(
  claim: Pick<SavedBriefAttachmentClaim, 'claimExpiresAt'>,
  nowMs: number = Date.now(),
): boolean {
  const expiresAtMs = Date.parse(claim.claimExpiresAt)
  if (Number.isNaN(expiresAtMs)) {
    return false
  }
  return expiresAtMs - ATTACHMENT_CLAIM_EXPIRY_BUFFER_MS > nowMs
}

export function partitionAttachmentClaims(
  claims: readonly SavedBriefAttachmentClaim[],
  nowMs: number = Date.now(),
): {
  readonly expired: readonly SavedBriefAttachmentClaim[]
  readonly valid: readonly SavedBriefAttachmentClaim[]
} {
  const valid: SavedBriefAttachmentClaim[] = []
  const expired: SavedBriefAttachmentClaim[] = []
  for (const item of claims) {
    if (isAttachmentClaimStillValid(item, nowMs)) {
      valid.push(item)
    } else {
      expired.push(item)
    }
  }
  return { expired, valid }
}

export function toBriefAttachmentClaims(
  claims: readonly SavedBriefAttachmentClaim[],
): BriefAttachmentClaim[] {
  return claims.map(item => ({
    claimToken: item.claimToken,
    fileId: item.fileId,
  }))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseSavedAttachment(raw: unknown): SavedBriefAttachmentClaim | null {
  if (!isRecord(raw)) {
    return null
  }
  if (
    typeof raw.fileId !== 'string' ||
    typeof raw.fileName !== 'string' ||
    typeof raw.contentType !== 'string' ||
    typeof raw.sizeBytes !== 'number' ||
    typeof raw.claimToken !== 'string' ||
    typeof raw.claimExpiresAt !== 'string' ||
    !raw.fileId ||
    !raw.fileName ||
    !raw.claimToken
  ) {
    return null
  }
  return {
    claimExpiresAt: raw.claimExpiresAt,
    claimToken: raw.claimToken,
    contentType: raw.contentType,
    fileId: raw.fileId,
    fileName: raw.fileName,
    sizeBytes: raw.sizeBytes,
  }
}

function parseSavedValues(raw: unknown): BriefFormValues | null {
  if (!isRecord(raw)) {
    return null
  }
  const answers: Record<string, string> = {}
  if (isRecord(raw.answers)) {
    for (const [key, value] of Object.entries(raw.answers)) {
      if (typeof value === 'string') {
        answers[key] = value
      }
    }
  }
  return {
    answers,
    budgetInput: typeof raw.budgetInput === 'string' ? raw.budgetInput : '',
    clientEmail: typeof raw.clientEmail === 'string' ? raw.clientEmail : '',
    clientName: typeof raw.clientName === 'string' ? raw.clientName : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    preferredDeadline: typeof raw.preferredDeadline === 'string' ? raw.preferredDeadline : '',
  }
}

export function hasRecoverableBriefContent(
  values: BriefFormValues,
  attachments: readonly SavedBriefAttachmentClaim[],
): boolean {
  if (attachments.length > 0) {
    return true
  }
  if (
    values.clientName.trim() ||
    values.clientEmail.trim() ||
    values.description.trim() ||
    values.preferredDeadline.trim() ||
    values.budgetInput.trim()
  ) {
    return true
  }
  return Object.values(values.answers).some(answer => answer.trim().length > 0)
}

function parseDraftRevisionMeta(parsed: Record<string, unknown>): Partial<BriefDraftRevision> {
  const draftInstanceId =
    typeof parsed.draftInstanceId === 'string' && parsed.draftInstanceId.length > 0
      ? parsed.draftInstanceId
      : undefined
  const contentRevision =
    typeof parsed.contentRevision === 'number' &&
    Number.isInteger(parsed.contentRevision) &&
    parsed.contentRevision >= 0
      ? parsed.contentRevision
      : undefined
  return {
    ...(contentRevision === undefined ? {} : { contentRevision }),
    ...(draftInstanceId ? { draftInstanceId } : {}),
  }
}

export function loadBriefDraft(designerSlug: string, serviceSlug: string): SavedBriefDraft | null {
  const storage = getStorage()
  if (!storage) {
    return null
  }
  try {
    const rawText = storage.getItem(draftKey(designerSlug, serviceSlug))
    if (!rawText) {
      return null
    }
    const parsed: unknown = JSON.parse(rawText)
    if (!isRecord(parsed)) {
      return null
    }
    const values = parseSavedValues(parsed.values)
    if (!values) {
      return null
    }
    const rawAttachments = Array.isArray(parsed.attachments) ? parsed.attachments : []
    const attachments: SavedBriefAttachmentClaim[] = []
    for (const item of rawAttachments) {
      const validItem = parseSavedAttachment(item)
      if (validItem) {
        attachments.push(validItem)
      }
    }
    return {
      attachments,
      ...parseDraftRevisionMeta(parsed),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      values,
    }
  } catch {
    return null
  }
}

export function saveBriefDraft(
  designerSlug: string,
  serviceSlug: string,
  values: BriefFormValues,
  attachments: readonly SavedBriefAttachmentClaim[],
  revision?: BriefDraftRevision,
): void {
  const storage = getStorage()
  if (!storage) {
    return
  }
  try {
    if (!hasRecoverableBriefContent(values, attachments)) {
      storage.removeItem(draftKey(designerSlug, serviceSlug))
      return
    }
    const payload: SavedBriefDraft = {
      attachments,
      ...(revision
        ? {
            contentRevision: revision.contentRevision,
            draftInstanceId: revision.draftInstanceId,
          }
        : {}),
      updatedAt: new Date().toISOString(),
      values,
    }
    storage.setItem(draftKey(designerSlug, serviceSlug), JSON.stringify(payload))
  } catch {
    // Ignore storage quota or access restrictions without blocking form entry.
  }
}

function matchesDraftRevision(draft: SavedBriefDraft, expected: BriefDraftRevision): boolean {
  return (
    draft.draftInstanceId === expected.draftInstanceId &&
    draft.contentRevision === expected.contentRevision
  )
}

export interface BriefAttachmentCheckpointEvent {
  readonly claim: SavedBriefAttachmentClaim
  readonly replacedFileId?: string
  readonly revision: BriefDraftRevision
  readonly sourceId?: string
}

type BriefAttachmentCheckpointListener = (event: BriefAttachmentCheckpointEvent) => void

const checkpointListeners = new Map<string, Set<BriefAttachmentCheckpointListener>>()

/**
 * Subscribes to accepted attachment checkpoints written for a specific Brief draft key.
 */
export function subscribeBriefAttachmentCheckpoints(
  designerSlug: string,
  serviceSlug: string,
  listener: BriefAttachmentCheckpointListener,
): () => void {
  const key = draftKey(designerSlug, serviceSlug)
  let listeners = checkpointListeners.get(key)
  if (!listeners) {
    listeners = new Set()
    checkpointListeners.set(key, listeners)
  }
  listeners.add(listener)
  return () => {
    const current = checkpointListeners.get(key)
    if (!current) {
      return
    }
    current.delete(listener)
    if (current.size === 0) {
      checkpointListeners.delete(key)
    }
  }
}

/**
 * Merges a freshly checkpointed attachment claim into an existing list, replacing `replacedFileId`
 * in place when refreshing an expired claim and deduplicating by `fileId`.
 */
export function applyAttachmentCheckpoint(
  existing: readonly SavedBriefAttachmentClaim[],
  claim: SavedBriefAttachmentClaim,
  replacedFileId?: string,
): SavedBriefAttachmentClaim[] {
  const normalizedReplacedId =
    replacedFileId && replacedFileId !== claim.fileId ? replacedFileId : undefined
  let inserted = false
  const next: SavedBriefAttachmentClaim[] = []
  for (const item of existing) {
    if (item.fileId === claim.fileId) {
      if (!inserted) {
        next.push(claim)
        inserted = true
      }
      continue
    }
    if (normalizedReplacedId && item.fileId === normalizedReplacedId) {
      if (!inserted) {
        next.push(claim)
        inserted = true
      }
      continue
    }
    next.push(item)
  }
  if (!inserted) {
    next.push(claim)
  }
  return next
}

/**
 * Merges a completed attachment claim into an existing draft in `sessionStorage` without altering
 * `values`, `draftInstanceId`, or `contentRevision`. Returns `false` if the draft was already
 * cleared or superseded by a newer edit so late uploads never resurrect a submitted draft.
 */
export function checkpointBriefAttachmentClaim(
  designerSlug: string,
  serviceSlug: string,
  claim: SavedBriefAttachmentClaim,
  expectedRevision: BriefDraftRevision,
  options?: { readonly replacedFileId?: string; readonly sourceId?: string },
): boolean {
  const storage = getStorage()
  if (!storage) {
    return false
  }
  const current = loadBriefDraft(designerSlug, serviceSlug)
  if (!current || !matchesDraftRevision(current, expectedRevision)) {
    return false
  }
  const nextAttachments = applyAttachmentCheckpoint(
    current.attachments,
    claim,
    options?.replacedFileId,
  )
  const nextDraft: SavedBriefDraft = {
    ...current,
    attachments: nextAttachments,
    updatedAt: new Date().toISOString(),
  }
  const key = draftKey(designerSlug, serviceSlug)
  try {
    storage.setItem(key, JSON.stringify(nextDraft))
  } catch {
    return false
  }
  const listeners = checkpointListeners.get(key)
  if (listeners) {
    const event: BriefAttachmentCheckpointEvent = {
      claim,
      ...(options?.replacedFileId ? { replacedFileId: options.replacedFileId } : {}),
      revision: expectedRevision,
      ...(options?.sourceId ? { sourceId: options.sourceId } : {}),
    }
    for (const listener of listeners) {
      listener(event)
    }
  }
  return true
}

/**
 * Clears the stored draft only when its `draftInstanceId` and `contentRevision` still match the
 * submitted revision, preserving newer edits made after navigation or remount.
 */
export function clearBriefDraftIfRevisionMatches(
  designerSlug: string,
  serviceSlug: string,
  expectedRevision: BriefDraftRevision,
): boolean {
  const storage = getStorage()
  if (!storage) {
    return false
  }
  const current = loadBriefDraft(designerSlug, serviceSlug)
  if (!current) {
    try {
      storage.removeItem(returnMarkerKey(designerSlug, serviceSlug))
    } catch {
      // Ignore storage access errors.
    }
    return true
  }
  if (!matchesDraftRevision(current, expectedRevision)) {
    return false
  }
  clearBriefDraft(designerSlug, serviceSlug)
  return true
}

export function clearBriefDraft(designerSlug: string, serviceSlug: string): void {
  const storage = getStorage()
  if (!storage) {
    return
  }
  try {
    storage.removeItem(draftKey(designerSlug, serviceSlug))
    storage.removeItem(returnMarkerKey(designerSlug, serviceSlug))
  } catch {
    // Ignore storage access errors.
  }
}

export function summarizeBriefDraft(
  designerSlug: string,
  serviceSlug: string,
  nowMs: number = Date.now(),
): BriefDraftSummary {
  const draft = loadBriefDraft(designerSlug, serviceSlug)
  if (!draft) {
    return {
      expiredAttachmentCount: 0,
      hasContent: false,
      totalAttachmentCount: 0,
      validAttachmentCount: 0,
    }
  }
  const { expired, valid } = partitionAttachmentClaims(draft.attachments, nowMs)
  return {
    expiredAttachmentCount: expired.length,
    hasContent: hasRecoverableBriefContent(draft.values, draft.attachments),
    totalAttachmentCount: draft.attachments.length,
    validAttachmentCount: valid.length,
  }
}

export function markReturnedFromAuth(designerSlug: string, serviceSlug: string): void {
  const storage = getStorage()
  if (!storage) {
    return
  }
  try {
    storage.setItem(returnMarkerKey(designerSlug, serviceSlug), new Date().toISOString())
  } catch {
    // Ignore storage access errors.
  }
}

export function consumeReturnedFromAuth(designerSlug: string, serviceSlug: string): boolean {
  const storage = getStorage()
  if (!storage) {
    return false
  }
  try {
    const key = returnMarkerKey(designerSlug, serviceSlug)
    const value = storage.getItem(key)
    if (!value) {
      return false
    }
    storage.removeItem(key)
    return true
  } catch {
    return false
  }
}

/**
 * Replaces a single saved attachment claim by `fileId`, leaving every unaffected attachment intact.
 */
export function replaceAttachmentClaim(
  existing: readonly SavedBriefAttachmentClaim[],
  targetFileId: string,
  replacement: SavedBriefAttachmentClaim,
): SavedBriefAttachmentClaim[] {
  return existing.map(item => (item.fileId === targetFileId ? replacement : item))
}

export function mergeRestoredBriefValues(
  questions: readonly BriefQuestion[],
  restored: BriefFormValues | null,
): BriefFormValues {
  const initialValues = createInitialBriefFormValues(questions)
  if (!restored) {
    return initialValues
  }
  const mergedAnswers: Record<string, string> = { ...initialValues.answers }
  for (const question of questions) {
    const savedAnswer = restored.answers[question.key]
    if (typeof savedAnswer === 'string') {
      mergedAnswers[question.key] = savedAnswer
    }
  }
  return {
    ...initialValues,
    ...restored,
    answers: mergedAnswers,
  }
}

export function validateReplacementFile(file: File): {
  readonly contentType?: ReturnType<typeof resolveAttachmentContentType>
  readonly error?: string
} {
  const contentType = resolveAttachmentContentType(file)
  if (!contentType) {
    return {
      error: `Format lampiran "${file.name}" tidak didukung. Gunakan PNG, JPG, WebP, atau PDF.`,
    }
  }
  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return { error: `Ukuran lampiran "${file.name}" melebihi batas maksimal 10 MB.` }
  }
  return { contentType }
}
