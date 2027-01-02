import type { BriefFormValues } from './brief-form-helpers'
import type { BriefAttachmentClaim, BriefQuestion, BriefReceipt, BriefSubmission } from '@/lib/api'

import { MAX_ATTACHMENT_SIZE_BYTES, resolveAttachmentContentType } from '@/lib/file-validation'

import { createInitialBriefFormValues } from './brief-form-helpers'

const DRAFT_STORAGE_PREFIX = 'beresin.brief-draft.v1:'
const IDEMPOTENCY_STORAGE_PREFIX = 'beresin.brief-idempotency.v1:'
const RETURN_MARKER_PREFIX = 'beresin.brief-return.v1:'

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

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

function idempotencyStorageKey(designerSlug: string, serviceSlug: string): string {
  return `${IDEMPOTENCY_STORAGE_PREFIX}${designerSlug}/${serviceSlug}`
}

function returnMarkerKey(designerSlug: string, serviceSlug: string): string {
  return `${RETURN_MARKER_PREFIX}${designerSlug}/${serviceSlug}`
}

function generateRandomUuidV4(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  // Set RFC 4122 version 4 and variant bits
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function createBriefSubmissionPayloadKey(
  designerSlug: string,
  serviceSlug: string,
  payload: BriefSubmission,
): string {
  const answers = (payload.answers ?? []).map(answer => ({
    questionKey: answer.questionKey,
    value: answer.value,
  }))
  const attachments = (payload.attachments ?? []).map(claim => ({
    claimToken: claim.claimToken,
    fileId: claim.fileId,
  }))
  const budget = payload.budget
    ? { amount: payload.budget.amount, currency: payload.budget.currency }
    : null
  return JSON.stringify({
    answers,
    attachments,
    budget,
    clientEmail: payload.clientEmail,
    clientName: payload.clientName,
    description: payload.description,
    designerSlug,
    preferredDeadline: payload.preferredDeadline ?? null,
    serviceSlug,
  })
}

export interface BriefSubmissionIdempotencyRecord {
  readonly idempotencyKey: string
  readonly payloadKey: string
}

/**
 * Returns the persisted RFC 4122 UUIDv4 `Idempotency-Key` when the exact Brief submission payload
 * (including Service slugs, answers, and attachment claims) matches the stored pending submission,
 * or generates and persists a fresh UUIDv4 key before the POST is sent.
 */
export function resolveBriefSubmissionIdempotencyKey(
  designerSlug: string,
  serviceSlug: string,
  payload: BriefSubmission,
): BriefSubmissionIdempotencyRecord {
  const payloadKey = createBriefSubmissionPayloadKey(designerSlug, serviceSlug, payload)
  const storage = getStorage()
  const key = idempotencyStorageKey(designerSlug, serviceSlug)
  if (storage) {
    try {
      const rawText = storage.getItem(key)
      if (rawText) {
        const parsed: unknown = JSON.parse(rawText)
        if (
          isRecord(parsed) &&
          typeof parsed.key === 'string' &&
          UUID_V4_PATTERN.test(parsed.key) &&
          parsed.payloadKey === payloadKey
        ) {
          return { idempotencyKey: parsed.key, payloadKey }
        }
      }
    } catch {
      // Fall through and generate a fresh key.
    }
  }
  const idempotencyKey = generateRandomUuidV4()
  if (storage) {
    try {
      storage.setItem(key, JSON.stringify({ key: idempotencyKey, payloadKey }))
    } catch {
      // Ignore storage quota or access restrictions without blocking submission.
    }
  }
  return { idempotencyKey, payloadKey }
}

/**
 * Removes the stored Brief submission `Idempotency-Key` only if it still matches `expectedKey` (and
 * optional `expectedPayloadKey`), preventing an older settled attempt from deleting a key issued
 * for a newer payload.
 */
export function clearBriefSubmissionIdempotencyKeyIfMatches(
  designerSlug: string,
  serviceSlug: string,
  expectedKey: string,
  expectedPayloadKey?: string,
): void {
  const storage = getStorage()
  if (!storage) {
    return
  }
  const key = idempotencyStorageKey(designerSlug, serviceSlug)
  try {
    const rawText = storage.getItem(key)
    if (!rawText) {
      return
    }
    const parsed: unknown = JSON.parse(rawText)
    if (!isRecord(parsed) || parsed.key !== expectedKey) {
      return
    }
    if (expectedPayloadKey !== undefined && parsed.payloadKey !== expectedPayloadKey) {
      return
    }
    storage.removeItem(key)
  } catch {
    // Ignore storage access errors.
  }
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

export interface BriefDraftCompletionEvent {
  readonly receipt: BriefReceipt
  readonly revision: BriefDraftRevision
  readonly sourceId?: string
}

type BriefDraftCompletionListener = (event: BriefDraftCompletionEvent) => void

const completionListeners = new Map<string, Set<BriefDraftCompletionListener>>()

/**
 * Subscribes to accepted Brief submission completions cleared for a specific Brief draft key so a
 * restored mount with a matching draft revision transitions directly to the receipt without
 * allowing further edits to resurrect the submitted draft.
 */
export function subscribeBriefDraftCompletions(
  designerSlug: string,
  serviceSlug: string,
  listener: BriefDraftCompletionListener,
): () => void {
  const key = draftKey(designerSlug, serviceSlug)
  let listeners = completionListeners.get(key)
  if (!listeners) {
    listeners = new Set()
    completionListeners.set(key, listeners)
  }
  listeners.add(listener)
  return () => {
    const current = completionListeners.get(key)
    if (!current) {
      return
    }
    current.delete(listener)
    if (current.size === 0) {
      completionListeners.delete(key)
    }
  }
}

export interface ClearBriefDraftOptions {
  readonly receipt?: BriefReceipt
  readonly sourceId?: string
}

function notifyBriefDraftCompletion(
  designerSlug: string,
  serviceSlug: string,
  revision: BriefDraftRevision,
  options?: ClearBriefDraftOptions,
): void {
  if (!options?.receipt) {
    return
  }
  const listeners = completionListeners.get(draftKey(designerSlug, serviceSlug))
  if (!listeners) {
    return
  }
  const event: BriefDraftCompletionEvent = {
    receipt: options.receipt,
    revision,
    ...(options.sourceId ? { sourceId: options.sourceId } : {}),
  }
  for (const listener of listeners) {
    listener(event)
  }
}

/**
 * Clears the stored draft only when its `draftInstanceId` and `contentRevision` still match the
 * submitted revision, preserving newer edits made after navigation or remount. When
 * `options.receipt` is provided and the revision matches, publishes a completion event to active
 * subscribers.
 */
export function clearBriefDraftIfRevisionMatches(
  designerSlug: string,
  serviceSlug: string,
  expectedRevision: BriefDraftRevision,
  options?: ClearBriefDraftOptions,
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
  } else {
    if (!matchesDraftRevision(current, expectedRevision)) {
      return false
    }
    clearBriefDraft(designerSlug, serviceSlug)
  }

  notifyBriefDraftCompletion(designerSlug, serviceSlug, expectedRevision, options)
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
