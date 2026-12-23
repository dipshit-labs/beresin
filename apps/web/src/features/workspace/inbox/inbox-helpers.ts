import type {
  AgentRun,
  DesignerCommission,
  Draft,
  DraftTerms,
  DraftWrite,
  HoldStatus,
  ProblemCapacity,
  ProposalDeclineDecision,
  ToolCallInputKind,
  ToolCallInputSummary,
  ToolCallOutputKind,
  ToolCallOutputSummary,
  UsageRights,
  WarningCode,
} from '@/lib/api'

import {
  moneyAmountToInputString,
  parseInputToMoneyAmount,
  parseNonNegativeIntegerInput,
} from '@/lib/catalog-helpers'

export const DEFAULT_VALIDITY_HOURS = 72
export const POLLING_INTERVAL_MS = 2000

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export const TOOL_INPUT_LABELS: Readonly<Record<ToolCallInputKind, string>> = {
  BriefRevision: 'Revisi brief asli',
  ClarificationRevision: 'Revisi balasan klarifikasi',
  QuoteInputs: 'Parameter perhitungan harga',
  ScheduleWindow: 'Rentang tanggal pengerjaan',
  ServiceRules: 'Aturan layanan & harga',
}

export const TOOL_OUTPUT_LABELS: Readonly<Record<ToolCallOutputKind, string>> = {
  ActiveCommitments: 'Komitmen aktif tercatat',
  BriefMetadata: 'Metadata brief',
  NoResult: 'Tidak ada hasil',
  OverlappingCommitments: 'Komitmen tumpang tindih',
  PolicyMetadata: 'Kebijakan layanan',
  PricingRules: 'Aturan harga terstruktur',
  QuoteBreakdown: 'Rincian kalkulasi harga',
  ReplyMetadata: 'Metadata balasan klarifikasi',
  WorkingHours: 'Jadwal jam kerja',
}

export const WARNING_CODE_LABELS: Readonly<Record<WarningCode, string>> = {
  BriefGap: 'Detail brief belum lengkap',
  BudgetExceeded: 'Melebihi anggaran klien',
  CapacityExceeded: 'Melebihi batas kapasitas',
  RushDeadline: 'Tenggat waktu cepat',
}

export const HOLD_STATUS_LABELS: Readonly<Record<HoldStatus, string>> = {
  Active: 'Slot ditahan sementara',
  Locked: 'Slot terkunci untuk Proyek',
  Released: 'Slot dilepas',
}

export const DECLINE_DECISION_LABELS: Readonly<Record<ProposalDeclineDecision, string>> = {
  Decline: 'Klien menolak Proposal',
  RequestChanges: 'Klien meminta perubahan',
}

export function formatToolInputSummary(summary: ToolCallInputSummary): string {
  return TOOL_INPUT_LABELS[summary.kind]
}

export function formatToolOutputSummary(summary: ToolCallOutputSummary): string {
  const base = TOOL_OUTPUT_LABELS[summary.kind]
  if (typeof summary.recordCount === 'number') {
    return `${base} (${summary.recordCount} data)`
  }
  return base
}

export function formatDurationMs(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return '0 ms'
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)} ms`
  }
  const seconds = durationMs / 1000
  const formatted = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 1,
  }).format(seconds)
  return `${formatted} dtk`
}

export function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
}

export interface DraftListItem {
  readonly id: string
  readonly value: string
}

export interface DraftFormState {
  readonly amount: string
  readonly currency: string
  readonly deliverables: readonly DraftListItem[]
  readonly deliveryDate: string
  readonly extraRevisionPrice: string
  readonly includedRevisions: string
  readonly milestoneLabels: readonly DraftListItem[]
  readonly scope: string
  readonly startDate: string
  readonly terms: string
  readonly usageRights: '' | UsageRights
  readonly usageRightsTerms: string
  readonly validityHours: string
}

function toListItems(values: readonly string[] | undefined, prefix: string): DraftListItem[] {
  return (values ?? []).map((value, index) => ({
    id: `${prefix}-${index}`,
    value,
  }))
}

export function createEmptyDraftForm(currency: string): DraftFormState {
  return {
    amount: '',
    currency,
    deliverables: [],
    deliveryDate: '',
    extraRevisionPrice: '',
    includedRevisions: '2',
    milestoneLabels: [],
    scope: '',
    startDate: '',
    terms: '',
    usageRights: '',
    usageRightsTerms: '',
    validityHours: String(DEFAULT_VALIDITY_HOURS),
  }
}

export function draftToFormState(
  draft: Draft | undefined,
  workspaceCurrency: string,
): DraftFormState {
  if (!draft) {
    return createEmptyDraftForm(workspaceCurrency)
  }

  const { terms } = draft
  return {
    currency: terms.currency,
    deliverables: toListItems(terms.deliverables, 'deliv'),
    deliveryDate: terms.deliveryDate ?? '',
    includedRevisions: terms.includedRevisions !== undefined ? String(terms.includedRevisions) : '',
    milestoneLabels: toListItems(terms.milestoneLabels, 'ms'),
    scope: terms.scope ?? '',
    startDate: terms.startDate ?? '',
    terms: terms.terms ?? '',
    usageRights: terms.usageRights ?? '',
    usageRightsTerms: terms.usageRightsTerms ?? '',
    validityHours: String(draft.validityHours || DEFAULT_VALIDITY_HOURS),
    amount:
      terms.amount !== undefined ? moneyAmountToInputString(terms.amount, terms.currency) : '',
    extraRevisionPrice:
      terms.extraRevisionPrice !== undefined
        ? moneyAmountToInputString(terms.extraRevisionPrice, terms.currency)
        : '',
  }
}

function areListItemsEqual(a: readonly DraftListItem[], b: readonly DraftListItem[]): boolean {
  if (a.length !== b.length) {
    return false
  }
  return a.every((item, index) => item.value === b[index]?.value)
}

export function isDraftFormDirty(current: DraftFormState, baseline: DraftFormState): boolean {
  return (
    current.amount !== baseline.amount ||
    current.currency !== baseline.currency ||
    current.deliveryDate !== baseline.deliveryDate ||
    current.extraRevisionPrice !== baseline.extraRevisionPrice ||
    current.includedRevisions !== baseline.includedRevisions ||
    current.scope !== baseline.scope ||
    current.startDate !== baseline.startDate ||
    current.terms !== baseline.terms ||
    current.usageRights !== baseline.usageRights ||
    current.usageRightsTerms !== baseline.usageRightsTerms ||
    current.validityHours !== baseline.validityHours ||
    !areListItemsEqual(current.deliverables, baseline.deliverables) ||
    !areListItemsEqual(current.milestoneLabels, baseline.milestoneLabels)
  )
}

export function hasManualEditsRelativeToSnapshot(
  draft: Draft | undefined,
  form: DraftFormState,
  baseline: DraftFormState,
): boolean {
  if (isDraftFormDirty(form, baseline)) {
    return true
  }
  if (!draft) {
    return false
  }
  if (!draft.aiSnapshot) {
    return true
  }
  return draft.revision > 1
}

export interface DraftValidationResult {
  readonly errors: Record<string, string>
  readonly payload: DraftWrite | null
}

function validateMonetaryField(
  raw: string,
  currency: string,
  errorKey: string,
  label: string,
  errors: Record<string, string>,
): number | undefined {
  const trimmed = raw.trim()
  if (!trimmed) {
    return undefined
  }
  const parsed = parseInputToMoneyAmount(trimmed, currency)
  if (parsed === null) {
    errors[errorKey] = `${label} harus berupa angka valid sesuai pecahan mata uang ${currency}.`
    return undefined
  }
  return parsed
}

function validateListItems(
  items: readonly DraftListItem[],
  prefix: string,
  emptyMessage: string,
  errors: Record<string, string>,
): string[] | undefined {
  if (items.length === 0) {
    return undefined
  }
  const values: string[] = []
  items.forEach((item, index) => {
    const trimmed = item.value.trim()
    if (!trimmed) {
      errors[`${prefix}.${index}`] = emptyMessage
      return
    }
    values.push(trimmed)
  })
  return values
}

function validateDates(
  startDate: string,
  deliveryDate: string,
  errors: Record<string, string>,
): { readonly deliveryDate?: string; readonly startDate?: string } {
  const cleanStart = startDate.trim()
  const cleanDelivery = deliveryDate.trim()

  if (cleanStart && !DATE_ONLY_PATTERN.test(cleanStart)) {
    errors['terms.startDate'] = 'Gunakan format tanggal YYYY-MM-DD.'
  }
  if (cleanDelivery && !DATE_ONLY_PATTERN.test(cleanDelivery)) {
    errors['terms.deliveryDate'] = 'Gunakan format tanggal YYYY-MM-DD.'
  }
  if (
    cleanStart &&
    cleanDelivery &&
    DATE_ONLY_PATTERN.test(cleanStart) &&
    DATE_ONLY_PATTERN.test(cleanDelivery) &&
    cleanDelivery < cleanStart
  ) {
    errors['terms.deliveryDate'] =
      'Tanggal pengiriman harus sama dengan atau setelah tanggal mulai.'
  }

  return {
    ...(cleanStart ? { startDate: cleanStart } : {}),
    ...(cleanDelivery ? { deliveryDate: cleanDelivery } : {}),
  }
}

function buildCleanDraftTerms(
  form: DraftFormState,
  currency: string,
  parsed: {
    readonly amount?: number
    readonly deliverables?: string[]
    readonly deliveryDate?: string
    readonly extraRevisionPrice?: number
    readonly includedRevisions?: number
    readonly milestoneLabels?: string[]
    readonly startDate?: string
  },
): DraftTerms {
  const trimmedScope = form.scope.trim()
  const trimmedUsageRightsTerms = form.usageRightsTerms.trim()
  const trimmedTerms = form.terms.trim()

  return {
    currency,
    ...(parsed.amount !== undefined ? { amount: parsed.amount } : {}),
    ...(trimmedScope ? { scope: trimmedScope } : {}),
    ...(form.usageRights ? { usageRights: form.usageRights } : {}),
    ...(trimmedUsageRightsTerms ? { usageRightsTerms: trimmedUsageRightsTerms } : {}),
    ...(parsed.includedRevisions !== undefined
      ? { includedRevisions: parsed.includedRevisions }
      : {}),
    ...(parsed.extraRevisionPrice !== undefined
      ? { extraRevisionPrice: parsed.extraRevisionPrice }
      : {}),
    ...(parsed.deliverables && parsed.deliverables.length > 0
      ? { deliverables: parsed.deliverables }
      : {}),
    ...(parsed.milestoneLabels && parsed.milestoneLabels.length > 0
      ? { milestoneLabels: parsed.milestoneLabels }
      : {}),
    ...(trimmedTerms ? { terms: trimmedTerms } : {}),
    ...(parsed.startDate ? { startDate: parsed.startDate } : {}),
    ...(parsed.deliveryDate ? { deliveryDate: parsed.deliveryDate } : {}),
  }
}

export function validateAndBuildDraftWrite(
  form: DraftFormState,
  draftRevision: number,
  workspaceCurrency: string,
): DraftValidationResult {
  const errors: Record<string, string> = {}
  const currency = form.currency.trim().toUpperCase() || workspaceCurrency

  if (currency !== workspaceCurrency) {
    errors['terms.currency'] = `Sesuaikan mata uang Draf ke ${workspaceCurrency} sebelum menyimpan.`
  }

  const amount = validateMonetaryField(
    form.amount,
    currency,
    'terms.amount',
    'Harga penawaran',
    errors,
  )
  const extraRevisionPrice = validateMonetaryField(
    form.extraRevisionPrice,
    currency,
    'terms.extraRevisionPrice',
    'Biaya revisi tambahan',
    errors,
  )

  let includedRevisions: number | undefined
  if (form.includedRevisions.trim().length > 0) {
    const parsedRevisions = parseNonNegativeIntegerInput(form.includedRevisions)
    if (parsedRevisions === null) {
      errors['terms.includedRevisions'] =
        'Jumlah revisi termasuk harus bilangan bulat 0 atau lebih.'
    } else {
      includedRevisions = parsedRevisions
    }
  }

  const parsedValidity = parseNonNegativeIntegerInput(form.validityHours)
  if (parsedValidity === null || parsedValidity < 1) {
    errors.validityHours = 'Masa berlaku Proposal harus bilangan bulat minimal 1 jam.'
  }

  const deliverables = validateListItems(
    form.deliverables,
    'terms.deliverables',
    'Isi deskripsi hasil akhir atau hapus baris yang kosong.',
    errors,
  )
  const milestoneLabels = validateListItems(
    form.milestoneLabels,
    'terms.milestoneLabels',
    'Isi label milestone atau hapus baris yang kosong.',
    errors,
  )

  const dates = validateDates(form.startDate, form.deliveryDate, errors)

  if (Object.keys(errors).length > 0) {
    return { errors, payload: null }
  }

  return {
    errors: {},
    payload: {
      draftRevision,
      validityHours: parsedValidity ?? DEFAULT_VALIDITY_HOURS,
      terms: buildCleanDraftTerms(form, currency, {
        amount,
        deliverables,
        deliveryDate: dates.deliveryDate,
        extraRevisionPrice,
        includedRevisions,
        milestoneLabels,
        startDate: dates.startDate,
      }),
    },
  }
}

export function validateDraftReadyToSend(
  draft: Draft | undefined,
  workspaceCurrency: string,
): string[] {
  if (!draft) {
    return ['Simpan Draf terlebih dahulu sebelum mengirim Proposal ke klien.']
  }

  const missing: string[] = []
  const { terms } = draft
  if (terms.currency !== workspaceCurrency) {
    missing.push(`Mata uang Draf (${terms.currency}) harus disesuaikan ke ${workspaceCurrency}.`)
  }
  if (terms.amount === undefined) {
    missing.push('Harga penawaran belum diisi.')
  }
  if (!terms.scope?.trim()) {
    missing.push('Ruang lingkup pekerjaan belum diisi.')
  }
  if (!terms.usageRights) {
    missing.push('Hak penggunaan (Pribadi atau Komersial) belum dipilih.')
  }
  if (terms.includedRevisions === undefined) {
    missing.push('Jumlah revisi termasuk belum diisi.')
  }
  if (!terms.deliverables || terms.deliverables.length === 0) {
    missing.push('Tambahkan minimal satu hasil akhir (deliverables).')
  }
  if (!terms.milestoneLabels || terms.milestoneLabels.length === 0) {
    missing.push('Tambahkan minimal satu tahapan proyek (milestones).')
  }
  if (terms.terms === undefined || terms.terms.trim().length === 0) {
    missing.push('Ketentuan layanan tambahan belum diisi.')
  }
  if ((terms.startDate && !terms.deliveryDate) || (!terms.startDate && terms.deliveryDate)) {
    missing.push('Lengkapi tanggal mulai dan tanggal pengiriman, atau kosongkan keduanya.')
  }

  return missing
}

/**
 * Remove and shift index-based field errors (`prefix.<index>`) when deleting an array item so stale
 * validation errors never leak onto surviving rows.
 */
export function remapArrayFieldErrors(
  errors: Readonly<Record<string, string>>,
  prefix: string,
  removedIndex: number,
): Record<string, string> {
  const next: Record<string, string> = {}
  const marker = `${prefix}.`
  for (const [key, value] of Object.entries(errors)) {
    if (key === prefix) {
      continue
    }
    if (!key.startsWith(marker)) {
      next[key] = value
      continue
    }
    const suffix = key.slice(marker.length)
    const [indexSegment, ...restSegments] = suffix.split('.')
    const parsedIndex = parseNonNegativeIntegerInput(indexSegment ?? '')
    if (parsedIndex === null) {
      next[key] = value
      continue
    }
    if (parsedIndex === removedIndex) {
      continue
    }
    const targetIndex = parsedIndex > removedIndex ? parsedIndex - 1 : parsedIndex
    const remappedKey =
      restSegments.length > 0
        ? `${marker}${targetIndex}.${restSegments.join('.')}`
        : `${marker}${targetIndex}`
    next[remappedKey] = value
  }
  return next
}

/**
 * Swap index-based field errors (`prefix.<index>`) when reordering two adjacent items.
 */
export function swapArrayFieldErrors(
  errors: Readonly<Record<string, string>>,
  prefix: string,
  indexA: number,
  indexB: number,
): Record<string, string> {
  const next: Record<string, string> = {}
  const marker = `${prefix}.`
  for (const [key, value] of Object.entries(errors)) {
    if (!key.startsWith(marker)) {
      next[key] = value
      continue
    }
    const suffix = key.slice(marker.length)
    const [indexSegment, ...restSegments] = suffix.split('.')
    const parsedIndex = parseNonNegativeIntegerInput(indexSegment ?? '')
    if (parsedIndex === null) {
      next[key] = value
      continue
    }
    let targetIndex = parsedIndex
    if (parsedIndex === indexA) {
      targetIndex = indexB
    } else if (parsedIndex === indexB) {
      targetIndex = indexA
    }
    const remappedKey =
      restSegments.length > 0
        ? `${marker}${targetIndex}.${restSegments.join('.')}`
        : `${marker}${targetIndex}`
    next[remappedKey] = value
  }
  return next
}

export interface ResolvedCapacityWarning {
  readonly overlappingHolds: number
  readonly overlappingProjects: number
  readonly softLimit: number
  readonly source: 'advisory' | 'server'
}

export function resolveCapacityWarning(
  commission: DesignerCommission,
  analysis: AgentRun | null,
  workspaceSoftLimit: number | null,
  serverCapacity: ProblemCapacity | null,
): ResolvedCapacityWarning | null {
  if (serverCapacity) {
    return {
      overlappingHolds: serverCapacity.overlappingHolds,
      overlappingProjects: serverCapacity.overlappingProjects,
      softLimit: serverCapacity.softLimit,
      source: 'server',
    }
  }

  if (workspaceSoftLimit === null) {
    return null
  }

  const draft = commission.draft
  if (!draft?.terms.startDate || !draft.terms.deliveryDate) {
    return null
  }

  const referenceSchedule = analysis?.candidate?.schedule ?? commission.draft?.aiSnapshot?.schedule
  if (!referenceSchedule) {
    return null
  }

  const sameDatesAsRecommendation =
    referenceSchedule.proposedStartDate === draft.terms.startDate &&
    referenceSchedule.proposedDeliveryDate === draft.terms.deliveryDate
  if (!sameDatesAsRecommendation) {
    return null
  }

  const overlappingProjects = referenceSchedule.capacity.overlappingCommitments.filter(
    item => item.kind === 'Project',
  ).length
  const overlappingHolds = referenceSchedule.capacity.overlappingCommitments.filter(
    item => item.kind === 'Hold',
  ).length
  const totalOverlap = overlappingProjects + overlappingHolds

  if (totalOverlap > workspaceSoftLimit) {
    return {
      overlappingHolds,
      overlappingProjects,
      softLimit: workspaceSoftLimit,
      source: 'advisory',
    }
  }

  return null
}
