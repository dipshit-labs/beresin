import type { ValidationIssue } from '@/features/service-authoring/service-authoring-model'
import type {
  AuthorizedAddOnGroup,
  AuthorizedAddOnOption,
  DateRequestFormField,
  FilesRequestFormField,
  LinkedFormChoiceRef,
  Money,
  MultipleChoiceRequestFormField,
  NumberRequestFormField,
  PublicAddOnGroup,
  PublicAddOnOption,
  PublicServicePricingBasis,
  RequestFormAttachmentContentType,
  RequestFormChoiceOption,
  RequestFormField,
  ServiceRequestFormAuthoringConfig,
  SingleChoiceRequestFormField,
  TextRequestFormField,
} from '@/lib/api/service-authoring-v2'

import { createBlockUuid, exceedsCodePointLimit } from '@/features/service-authoring/lexical-terms'

export const MAX_TOTAL_BRIEF_FILES = 5
export const MAX_FILE_SIZE_BYTES = 10_000_000
export const MAX_TEXT_CONSTRAINT_LENGTH = 10_000
export const MAX_CHOICE_SELECTIONS = 100
export const MAX_FORM_LABEL_CODE_POINTS = 200
export const MAX_FORM_DESCRIPTION_CODE_POINTS = 1000
export const MAX_FORM_HINT_CODE_POINTS = 200

export const ALLOWED_ATTACHMENT_CONTENT_TYPES: readonly RequestFormAttachmentContentType[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
] as const

const ALLOWED_CONTENT_TYPE_SET = new Set<string>(ALLOWED_ATTACHMENT_CONTENT_TYPES)

export const ATTACHMENT_TYPE_LABELS: Readonly<Record<RequestFormAttachmentContentType, string>> = {
  'application/pdf': 'PDF',
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
}

export type BuilderFieldVariant =
  | 'short_text'
  | 'long_text'
  | 'single_choice'
  | 'multiple_choice'
  | 'number'
  | 'date'
  | 'files'

export const BUILDER_FIELD_VARIANTS: readonly BuilderFieldVariant[] = [
  'short_text',
  'long_text',
  'single_choice',
  'multiple_choice',
  'number',
  'date',
  'files',
] as const

export interface CoreSystemFieldDescriptor {
  readonly hint: string
  readonly id: string
  readonly label: string
}

export const CORE_SYSTEM_BRIEF_FIELDS: readonly CoreSystemFieldDescriptor[] = [
  {
    id: 'description',
    hint: 'Ringkasan kebutuhan utama proyek yang wajib diisi klien.',
    label: 'Deskripsi proyek',
  },
  {
    id: 'preferredDeadline',
    hint: 'Tanggal harapan selesai dari klien (opsional, bukan komitmen jadwal).',
    label: 'Target tanggal selesai',
  },
  {
    id: 'budget',
    hint: 'Kisaran anggaran klien dalam mata uang ruang kerja (opsional).',
    label: 'Perkiraan anggaran',
  },
  {
    id: 'attachments',
    hint: 'Berbagi kuota gabungan 5 file per brief dengan pertanyaan upload kontekstual.',
    label: 'Lampiran umum brief',
  },
  {
    id: 'accountAndRevision',
    hint: 'Diisi otomatis dari akun klien yang terverifikasi dan revisi layanan aktif.',
    label: 'Identitas akun dan revisi layanan',
  },
] as const

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NIL_UUID = '00000000-0000-0000-0000-000000000000'
const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const STRICT_INTEGER_PATTERN = /^-?\d+$/
const STRICT_DECIMAL_PATTERN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i

const CHOICE_OPTION_ALLOWED_KEYS = new Set(['optionId', 'label', 'description', 'linkedAddOnId'])
const TEXT_FIELD_ALLOWED_KEYS = new Set([
  'fieldId',
  'answerType',
  'label',
  'description',
  'required',
  'presentation',
  'constraints',
])
const SINGLE_CHOICE_ALLOWED_KEYS = new Set([
  'fieldId',
  'answerType',
  'selectionMode',
  'label',
  'description',
  'required',
  'options',
  'presentation',
])
const MULTIPLE_CHOICE_ALLOWED_KEYS = new Set([
  'fieldId',
  'answerType',
  'selectionMode',
  'label',
  'description',
  'required',
  'options',
  'presentation',
  'constraints',
])
const NUMBER_FIELD_ALLOWED_KEYS = new Set([
  'fieldId',
  'answerType',
  'label',
  'description',
  'required',
  'presentation',
  'constraints',
])
const DATE_FIELD_ALLOWED_KEYS = new Set([
  'fieldId',
  'answerType',
  'label',
  'description',
  'required',
  'presentation',
  'constraints',
])
const FILES_FIELD_ALLOWED_KEYS = new Set([
  'fieldId',
  'answerType',
  'label',
  'description',
  'required',
  'presentation',
  'constraints',
])

export type RequestFormRawInputs = Readonly<Record<string, string>>

export function makeRawInputKey(fieldId: string, prop: string): string {
  return `${fieldId}:${prop}`
}

export function isValidUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === 36 &&
    UUID_PATTERN.test(value) &&
    value !== NIL_UUID
  )
}

export function isValidCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = CALENDAR_DATE_PATTERN.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year === 0 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const probe = new Date(0)
  probe.setUTCFullYear(year, month - 1, day)
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  )
}

export function parseStrictPositiveInt(
  raw: string,
): { readonly ok: true; readonly value: number } | { readonly ok: false } {
  const trimmed = raw.trim()
  if (!STRICT_INTEGER_PATTERN.test(trimmed)) return { ok: false }
  const parsed = Number(trimmed)
  if (!Number.isSafeInteger(parsed) || parsed < 1) return { ok: false }
  return { ok: true, value: parsed }
}

export function parseStrictFiniteNumber(
  raw: string,
): { readonly ok: true; readonly value: number } | { readonly ok: false } {
  const trimmed = raw.trim()
  if (!STRICT_DECIMAL_PATTERN.test(trimmed)) return { ok: false }
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed)) return { ok: false }
  return { ok: true, value: parsed }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOnlyAllowedKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  return Object.keys(obj).every(key => allowed.has(key))
}

function isNonBlankBoundedString(value: unknown, maxCodePoints: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    !exceedsCodePointLimit(value, maxCodePoints)
  )
}

function isValidOptionalHint(obj: Record<string, unknown>, key: string): boolean {
  if (!(key in obj) || obj[key] === undefined) return true
  return isNonBlankBoundedString(obj[key], MAX_FORM_HINT_CODE_POINTS)
}

function isSafeIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function isValidTextConstraints(constraints: unknown): boolean {
  if (!isRecord(constraints)) return false
  if (!hasOnlyAllowedKeys(constraints, new Set(['minLength', 'maxLength']))) return false
  const { maxLength, minLength } = constraints
  if (minLength !== undefined && !isSafeIntInRange(minLength, 1, MAX_TEXT_CONSTRAINT_LENGTH)) {
    return false
  }
  if (maxLength !== undefined && !isSafeIntInRange(maxLength, 1, MAX_TEXT_CONSTRAINT_LENGTH)) {
    return false
  }
  return !(typeof minLength === 'number' && typeof maxLength === 'number' && minLength > maxLength)
}

function isValidTextFieldShape(field: Record<string, unknown>): boolean {
  if (!hasOnlyAllowedKeys(field, TEXT_FIELD_ALLOWED_KEYS)) return false
  if (!isRecord(field.presentation)) return false
  if (!hasOnlyAllowedKeys(field.presentation, new Set(['textStyle', 'placeholder']))) return false
  if (
    field.presentation.textStyle !== 'short_text' &&
    field.presentation.textStyle !== 'long_text'
  ) {
    return false
  }
  if (!isValidOptionalHint(field.presentation, 'placeholder')) return false
  return field.constraints === undefined || isValidTextConstraints(field.constraints)
}

function isValidChoiceOptionShape(option: unknown): option is RequestFormChoiceOption {
  if (!isRecord(option)) return false
  if (!hasOnlyAllowedKeys(option, CHOICE_OPTION_ALLOWED_KEYS)) return false
  if (!isValidUuid(option.optionId)) return false
  if (!isNonBlankBoundedString(option.label, MAX_FORM_LABEL_CODE_POINTS)) return false
  if (
    option.description !== undefined &&
    !isNonBlankBoundedString(option.description, MAX_FORM_DESCRIPTION_CODE_POINTS)
  ) {
    return false
  }
  return option.linkedAddOnId === undefined || isValidUuid(option.linkedAddOnId)
}

function isValidChoicePresentation(mode: 'single' | 'multiple', presentation: unknown): boolean {
  if (presentation === undefined) return true
  if (!isRecord(presentation)) return false
  if (mode === 'single') {
    return (
      hasOnlyAllowedKeys(presentation, new Set(['placeholder', 'helpText'])) &&
      isValidOptionalHint(presentation, 'placeholder') &&
      isValidOptionalHint(presentation, 'helpText')
    )
  }
  return (
    hasOnlyAllowedKeys(presentation, new Set(['helpText'])) &&
    isValidOptionalHint(presentation, 'helpText')
  )
}

function isValidChoiceOptionsList(options: unknown): options is readonly RequestFormChoiceOption[] {
  if (!Array.isArray(options) || options.length === 0) return false
  const seenOptIds = new Set<string>()
  for (const option of options) {
    if (!isValidChoiceOptionShape(option) || seenOptIds.has(option.optionId)) return false
    seenOptIds.add(option.optionId)
  }
  return true
}

function isValidMultipleChoiceConstraints(constraints: unknown, optionCount: number): boolean {
  if (constraints === undefined) return true
  if (!isRecord(constraints)) return false
  if (!hasOnlyAllowedKeys(constraints, new Set(['minSelections', 'maxSelections']))) return false
  const { maxSelections, minSelections } = constraints
  const maxBound = Math.min(MAX_CHOICE_SELECTIONS, optionCount)
  if (minSelections !== undefined && !isSafeIntInRange(minSelections, 1, maxBound)) return false
  if (maxSelections !== undefined && !isSafeIntInRange(maxSelections, 1, maxBound)) return false
  return !(
    typeof minSelections === 'number' &&
    typeof maxSelections === 'number' &&
    minSelections > maxSelections
  )
}

function isValidChoiceFieldShape(field: Record<string, unknown>): boolean {
  const mode = field.selectionMode
  if (mode !== 'single' && mode !== 'multiple') return false
  const allowed = mode === 'single' ? SINGLE_CHOICE_ALLOWED_KEYS : MULTIPLE_CHOICE_ALLOWED_KEYS
  if (!hasOnlyAllowedKeys(field, allowed)) return false
  if (!isValidChoicePresentation(mode, field.presentation)) return false
  if (!isValidChoiceOptionsList(field.options)) return false
  return (
    mode === 'single' || isValidMultipleChoiceConstraints(field.constraints, field.options.length)
  )
}

function isOptionalFiniteNumber(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value))
}

function isValidNumberConstraints(constraints: unknown): boolean {
  if (constraints === undefined) return true
  if (!isRecord(constraints)) return false
  if (!hasOnlyAllowedKeys(constraints, new Set(['min', 'max', 'integerOnly']))) return false
  const { integerOnly, max, min } = constraints
  if (!isOptionalFiniteNumber(min) || !isOptionalFiniteNumber(max)) return false
  if (integerOnly !== undefined && typeof integerOnly !== 'boolean') return false
  if (typeof min === 'number' && typeof max === 'number') {
    return min <= max && !(integerOnly === true && Math.ceil(min) > Math.floor(max))
  }
  return true
}

function isValidNumberFieldShape(field: Record<string, unknown>): boolean {
  if (!hasOnlyAllowedKeys(field, NUMBER_FIELD_ALLOWED_KEYS)) return false
  if (field.presentation !== undefined) {
    if (!isRecord(field.presentation)) return false
    if (!hasOnlyAllowedKeys(field.presentation, new Set(['placeholder', 'unitLabel']))) return false
    if (
      !isValidOptionalHint(field.presentation, 'placeholder') ||
      !isValidOptionalHint(field.presentation, 'unitLabel')
    ) {
      return false
    }
  }
  return isValidNumberConstraints(field.constraints)
}

function isValidDateConstraints(constraints: unknown): boolean {
  if (constraints === undefined) return true
  if (!isRecord(constraints)) return false
  if (!hasOnlyAllowedKeys(constraints, new Set(['minDate', 'maxDate']))) return false
  const { maxDate, minDate } = constraints
  if (minDate !== undefined && !isValidCalendarDate(minDate)) return false
  if (maxDate !== undefined && !isValidCalendarDate(maxDate)) return false
  return !(typeof minDate === 'string' && typeof maxDate === 'string' && minDate > maxDate)
}

function isValidDateFieldShape(field: Record<string, unknown>): boolean {
  if (!hasOnlyAllowedKeys(field, DATE_FIELD_ALLOWED_KEYS)) return false
  if (field.presentation !== undefined) {
    if (!isRecord(field.presentation)) return false
    if (!hasOnlyAllowedKeys(field.presentation, new Set(['placeholder']))) return false
    if (!isValidOptionalHint(field.presentation, 'placeholder')) return false
  }
  return isValidDateConstraints(field.constraints)
}

function isValidAllowedMimeArray(value: unknown): boolean {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > ALLOWED_ATTACHMENT_CONTENT_TYPES.length
  ) {
    return false
  }
  const seen = new Set<string>()
  for (const mime of value) {
    if (typeof mime !== 'string' || !ALLOWED_CONTENT_TYPE_SET.has(mime) || seen.has(mime)) {
      return false
    }
    seen.add(mime)
  }
  return true
}

function isValidFilesFieldShape(field: Record<string, unknown>): boolean {
  if (!hasOnlyAllowedKeys(field, FILES_FIELD_ALLOWED_KEYS)) return false
  if (field.presentation !== undefined) {
    if (!isRecord(field.presentation)) return false
    if (!hasOnlyAllowedKeys(field.presentation, new Set(['helpText']))) return false
    if (!isValidOptionalHint(field.presentation, 'helpText')) return false
  }
  if (!isRecord(field.constraints)) return false
  if (
    !hasOnlyAllowedKeys(
      field.constraints,
      new Set(['maxFiles', 'allowedContentTypes', 'maxSizeBytes']),
    )
  ) {
    return false
  }
  const { allowedContentTypes, maxFiles, maxSizeBytes } = field.constraints
  return (
    isSafeIntInRange(maxFiles, 1, MAX_TOTAL_BRIEF_FILES) &&
    isSafeIntInRange(maxSizeBytes, 1, MAX_FILE_SIZE_BYTES) &&
    isValidAllowedMimeArray(allowedContentTypes)
  )
}

/**
 * Strict structural and bounds validator matching
 * `contracts/request-form/v2/schemas/request-form.schema.json`, `configuration-rules.mjs`, and Go
 * `apps/api/internal/serviceauthoring/validate.go`.
 */
export function isValidRequestFormField(value: unknown): value is RequestFormField {
  if (!isRecord(value)) return false
  if (!isValidUuid(value.fieldId)) return false
  if (!isNonBlankBoundedString(value.label, MAX_FORM_LABEL_CODE_POINTS)) return false
  if (
    value.description !== undefined &&
    !isNonBlankBoundedString(value.description, MAX_FORM_DESCRIPTION_CODE_POINTS)
  ) {
    return false
  }
  if (typeof value.required !== 'boolean') return false

  switch (value.answerType) {
    case 'text':
      return isValidTextFieldShape(value)
    case 'choice':
      return isValidChoiceFieldShape(value)
    case 'number':
      return isValidNumberFieldShape(value)
    case 'date':
      return isValidDateFieldShape(value)
    case 'files':
      return isValidFilesFieldShape(value)
    default:
      return false
  }
}

function hasNoDuplicateChoiceLinks(
  field: RequestFormField,
  seenLinkedAddOnIds: Set<string>,
): boolean {
  if (field.answerType !== 'choice') return true
  for (const opt of field.options) {
    if (!opt.linkedAddOnId) continue
    if (seenLinkedAddOnIds.has(opt.linkedAddOnId)) return false
    seenLinkedAddOnIds.add(opt.linkedAddOnId)
  }
  return true
}

function hasUniqueValidCanonicalFields(rawFields: readonly unknown[]): boolean {
  const seenFieldIds = new Set<string>()
  const seenLinkedAddOnIds = new Set<string>()
  let requiredFileFields = 0

  for (const rawField of rawFields) {
    if (!isValidRequestFormField(rawField) || seenFieldIds.has(rawField.fieldId)) return false
    seenFieldIds.add(rawField.fieldId)
    if (rawField.answerType === 'files' && rawField.required) {
      requiredFileFields += 1
      if (requiredFileFields > MAX_TOTAL_BRIEF_FILES) return false
    }
    if (!hasNoDuplicateChoiceLinks(rawField, seenLinkedAddOnIds)) return false
  }
  return true
}

export function isValidCanonicalRequestFormConfiguration(
  value: unknown,
  pricingBasis?: {
    readonly addOnGroups: readonly AuthorizedAddOnGroup[] | readonly PublicAddOnGroup[]
  },
): boolean {
  if (!isRecord(value)) return false
  if (
    !hasOnlyAllowedKeys(value, new Set(['schemaVersion', 'serviceId', 'serviceRevision', 'fields']))
  ) {
    return false
  }
  if (
    value.schemaVersion !== 2 ||
    !isValidUuid(value.serviceId) ||
    !isSafeIntInRange(value.serviceRevision, 1, Number.MAX_SAFE_INTEGER) ||
    !Array.isArray(value.fields)
  ) {
    return false
  }
  if (!hasUniqueValidCanonicalFields(value.fields)) return false
  if (!pricingBasis) return true

  const issues: ValidationIssue[] = []
  validateRequestFormDraft(
    pricingBasis.addOnGroups as readonly AuthorizedAddOnGroup[],
    { fields: value.fields as readonly RequestFormField[], schemaVersion: 2 },
    issues,
  )
  return issues.length === 0
}

export function getFieldVariant(field: RequestFormField): BuilderFieldVariant {
  switch (field.answerType) {
    case 'text':
      return field.presentation.textStyle
    case 'choice':
      return field.selectionMode === 'single' ? 'single_choice' : 'multiple_choice'
    case 'number':
      return 'number'
    case 'date':
      return 'date'
    case 'files':
      return 'files'
  }
}

export function createDefaultRequestFormField(
  variant: 'short_text' | 'long_text',
): TextRequestFormField
export function createDefaultRequestFormField(
  variant: 'single_choice',
): SingleChoiceRequestFormField
export function createDefaultRequestFormField(
  variant: 'multiple_choice',
): MultipleChoiceRequestFormField
export function createDefaultRequestFormField(variant: 'number'): NumberRequestFormField
export function createDefaultRequestFormField(variant: 'date'): DateRequestFormField
export function createDefaultRequestFormField(variant: 'files'): FilesRequestFormField
export function createDefaultRequestFormField(variant: BuilderFieldVariant): RequestFormField
export function createDefaultRequestFormField(variant: BuilderFieldVariant): RequestFormField {
  const fieldId = createBlockUuid()
  switch (variant) {
    case 'short_text':
      return {
        answerType: 'text',
        fieldId,
        label: 'Judul proyek',
        presentation: { placeholder: 'Contoh: Poster Konser Akustik', textStyle: 'short_text' },
        required: false,
      }
    case 'long_text':
      return {
        answerType: 'text',
        fieldId,
        label: 'Catatan nuansa dan arahan visual',
        required: false,
        presentation: {
          placeholder: 'Ceritakan suasana warna, referensi gaya, atau elemen wajib',
          textStyle: 'long_text',
        },
      }
    case 'single_choice':
      return {
        answerType: 'choice',
        fieldId,
        label: 'Pilihan paket atau penggunaan',
        required: false,
        selectionMode: 'single',
        options: [
          { label: 'Pilihan 1', optionId: createBlockUuid() },
          { label: 'Pilihan 2', optionId: createBlockUuid() },
        ],
      }
    case 'multiple_choice':
      return {
        answerType: 'choice',
        fieldId,
        label: 'Kebutuhan format tambahan',
        required: false,
        selectionMode: 'multiple',
        options: [
          { label: 'Pilihan 1', optionId: createBlockUuid() },
          { label: 'Pilihan 2', optionId: createBlockUuid() },
        ],
      }
    case 'number':
      return {
        answerType: 'number',
        fieldId,
        label: 'Jumlah aset yang dibutuhkan',
        presentation: { placeholder: '1', unitLabel: 'buah' },
        required: false,
      }
    case 'date':
      return {
        answerType: 'date',
        fieldId,
        label: 'Tanggal rilis atau acara',
        presentation: { placeholder: 'YYYY-MM-DD' },
        required: false,
      }
    case 'files':
      return {
        answerType: 'files',
        fieldId,
        label: 'Referensi visual',
        presentation: { helpText: 'Berbagi kuota gabungan 5 file per brief.' },
        required: false,
        constraints: {
          allowedContentTypes: ['image/png', 'image/jpeg', 'application/pdf'],
          maxFiles: 1,
          maxSizeBytes: 5_000_000,
        },
      }
  }
}

export interface FileUploadBudgetSummary {
  readonly configuredSlots: number
  readonly fileFieldCount: number
  readonly generalRemaining: number
  readonly hasExcessRequiredFields: boolean
  readonly isOverConfiguredSlots: boolean
  readonly requiredFileFieldCount: number
}

export function computeFileUploadBudget(
  fields: readonly RequestFormField[],
): FileUploadBudgetSummary {
  let configuredSlots = 0
  let fileFieldCount = 0
  let requiredFileFieldCount = 0

  for (const field of fields) {
    if (field.answerType === 'files') {
      fileFieldCount += 1
      if (field.required) requiredFileFieldCount += 1
      const maxFiles = Number.isSafeInteger(field.constraints.maxFiles)
        ? Math.max(0, field.constraints.maxFiles)
        : 0
      configuredSlots += maxFiles
    }
  }

  return {
    configuredSlots,
    fileFieldCount,
    generalRemaining: Math.max(0, MAX_TOTAL_BRIEF_FILES - configuredSlots),
    hasExcessRequiredFields: requiredFileFieldCount > MAX_TOTAL_BRIEF_FILES,
    isOverConfiguredSlots: configuredSlots > MAX_TOTAL_BRIEF_FILES,
    requiredFileFieldCount,
  }
}

export function reorderRequestFormFields(
  fields: readonly RequestFormField[],
  fromIndex: number,
  toIndex: number,
): RequestFormField[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= fields.length ||
    toIndex >= fields.length ||
    fromIndex === toIndex
  ) {
    return [...fields]
  }
  const next = [...fields]
  const [moved] = next.splice(fromIndex, 1)
  if (!moved) return [...fields]
  next.splice(toIndex, 0, moved)
  return next
}

export interface BidirectionalFormUpdate {
  readonly addOnGroups: readonly AuthorizedAddOnGroup[]
  readonly requestFormConfig: ServiceRequestFormAuthoringConfig
}

function clearAddOnLinkedChoice(
  groups: readonly AuthorizedAddOnGroup[],
  predicate: (ref: LinkedFormChoiceRef, opt: AuthorizedAddOnOption) => boolean,
): AuthorizedAddOnGroup[] {
  return groups.map(group => ({
    ...group,
    options: group.options.map(opt => {
      if (!opt.linkedFormChoice || !predicate(opt.linkedFormChoice, opt)) return opt
      const { linkedFormChoice: _removed, ...rest } = opt
      return rest
    }),
  }))
}

/**
 * Atomically links a Request Form choice option to a `client_selectable` public Add-on, keeping
 * `requestFormConfig` (`linkedAddOnId`) and `addOnGroups` (`linkedFormChoice`) in strict
 * bidirectional parity. If `moveFromExisting` is true, detaches any prior choice option that
 * pointed to `addOnId`.
 */
export function linkChoiceOptionToAddOn(
  addOnGroups: readonly AuthorizedAddOnGroup[],
  requestFormConfig: ServiceRequestFormAuthoringConfig,
  params: {
    readonly addOnId: string | null
    readonly fieldId: string
    readonly moveFromExisting?: boolean
    readonly optionId: string
  },
): BidirectionalFormUpdate {
  const { addOnId, fieldId, moveFromExisting = false, optionId } = params

  // 1. Validate target add-on when linking (never allow linking quote_only or missing)
  if (addOnId !== null) {
    let target: AuthorizedAddOnOption | null = null
    for (const group of addOnGroups) {
      const found = group.options.find(opt => opt.addOnId === addOnId)
      if (found) {
        target = found
        break
      }
    }
    if (!target || target.visibility !== 'client_selectable') {
      return { addOnGroups, requestFormConfig }
    }
  }

  // 2. Update requestFormConfig fields
  const nextFields: RequestFormField[] = requestFormConfig.fields.map(field => {
    if (field.answerType !== 'choice') return field
    const nextOptions: RequestFormChoiceOption[] = field.options.map(opt => {
      const isTargetChoice = field.fieldId === fieldId && opt.optionId === optionId
      if (isTargetChoice) {
        if (addOnId === null) {
          const { linkedAddOnId: _removed, ...rest } = opt
          return rest
        }
        return { ...opt, linkedAddOnId: addOnId }
      }
      if (addOnId !== null && moveFromExisting && opt.linkedAddOnId === addOnId) {
        const { linkedAddOnId: _removed, ...rest } = opt
        return rest
      }
      return opt
    })
    return { ...field, options: nextOptions }
  })

  // 3. Synchronize addOnGroups.linkedFormChoice bidirectionally
  const cleanedGroups = clearAddOnLinkedChoice(
    addOnGroups,
    (ref, opt) =>
      (ref.fieldId === fieldId && ref.optionId === optionId) ||
      (addOnId !== null && opt.addOnId === addOnId),
  )

  const nextGroups =
    addOnId === null
      ? cleanedGroups
      : cleanedGroups.map(group => ({
          ...group,
          options: group.options.map(opt =>
            opt.addOnId === addOnId ? { ...opt, linkedFormChoice: { fieldId, optionId } } : opt,
          ),
        }))

  return {
    addOnGroups: nextGroups,
    requestFormConfig: { fields: nextFields, schemaVersion: 2 },
  }
}

export function removeFieldWithLinkCleanup(
  addOnGroups: readonly AuthorizedAddOnGroup[],
  requestFormConfig: ServiceRequestFormAuthoringConfig,
  fieldId: string,
): BidirectionalFormUpdate {
  const nextFields = requestFormConfig.fields.filter(field => field.fieldId !== fieldId)
  const nextGroups = clearAddOnLinkedChoice(addOnGroups, ref => ref.fieldId === fieldId)
  return {
    addOnGroups: nextGroups,
    requestFormConfig: { fields: nextFields, schemaVersion: 2 },
  }
}

export function removeChoiceOptionWithLinkCleanup(
  addOnGroups: readonly AuthorizedAddOnGroup[],
  requestFormConfig: ServiceRequestFormAuthoringConfig,
  fieldId: string,
  optionId: string,
): BidirectionalFormUpdate {
  const nextFields = requestFormConfig.fields.map(field => {
    if (field.fieldId !== fieldId || field.answerType !== 'choice') return field
    if (field.options.length <= 1) return field
    return {
      ...field,
      options: field.options.filter(opt => opt.optionId !== optionId),
    }
  })
  const nextGroups = clearAddOnLinkedChoice(
    addOnGroups,
    ref => ref.fieldId === fieldId && ref.optionId === optionId,
  )
  return {
    addOnGroups: nextGroups,
    requestFormConfig: { fields: nextFields, schemaVersion: 2 },
  }
}

export interface AddOnOptionLinkStatus {
  readonly duplicateWith?: { readonly fieldLabel: string; readonly optionLabel: string }
  readonly status: 'none' | 'valid' | 'stale_or_private' | 'duplicate' | 'mismatched'
  readonly targetOption?: AuthorizedAddOnOption
}

function findDuplicateLinkedOption(
  fields: readonly RequestFormField[],
  fieldId: string,
  optionId: string,
  linkedAddOnId: string,
): { readonly fieldLabel: string; readonly optionLabel: string } | null {
  for (const otherField of fields) {
    if (otherField.answerType !== 'choice') continue
    for (const otherOpt of otherField.options) {
      const isSelf = otherField.fieldId === fieldId && otherOpt.optionId === optionId
      if (!isSelf && otherOpt.linkedAddOnId === linkedAddOnId) {
        return { fieldLabel: otherField.label, optionLabel: otherOpt.label }
      }
    }
  }
  return null
}

function findAddOnById(
  addOnGroups: readonly AuthorizedAddOnGroup[],
  addOnId: string,
): AuthorizedAddOnOption | undefined {
  for (const group of addOnGroups) {
    const match = group.options.find(opt => opt.addOnId === addOnId)
    if (match) return match
  }
  return undefined
}

export function inspectChoiceOptionLinkStatus(
  addOnGroups: readonly AuthorizedAddOnGroup[],
  fields: readonly RequestFormField[],
  fieldId: string,
  option: RequestFormChoiceOption,
): AddOnOptionLinkStatus {
  if (!option.linkedAddOnId) return { status: 'none' }

  const targetOption = findAddOnById(addOnGroups, option.linkedAddOnId)
  const duplicateWith = findDuplicateLinkedOption(
    fields,
    fieldId,
    option.optionId,
    option.linkedAddOnId,
  )
  if (duplicateWith) {
    return { duplicateWith, status: 'duplicate', targetOption }
  }
  if (!targetOption || targetOption.visibility !== 'client_selectable') {
    return { status: 'stale_or_private', targetOption }
  }
  if (
    targetOption.linkedFormChoice?.fieldId !== fieldId ||
    targetOption.linkedFormChoice?.optionId !== option.optionId
  ) {
    return { status: 'mismatched', targetOption }
  }
  return { status: 'valid', targetOption }
}

function validateOptionalRawText(
  value: string | undefined,
  maxCodePoints: number,
  fieldId: string,
  pointer: string,
  label: string,
  issues: ValidationIssue[],
): void {
  if (value === undefined) return
  if (value.trim().length === 0) {
    issues.push({
      code: 'invalid_request',
      fieldId,
      message: `${label} tidak boleh hanya berisi spasi. Isi teks atau kosongkan kolom ini.`,
      pointer,
    })
    return
  }
  if (exceedsCodePointLimit(value, maxCodePoints)) {
    issues.push({
      code: 'invalid_request',
      fieldId,
      message: `${label} maksimal ${maxCodePoints} karakter.`,
      pointer,
    })
  }
}

function validateTextFieldConstraints(
  field: TextRequestFormField,
  fIdx: number,
  rawInputs: RequestFormRawInputs,
  issues: ValidationIssue[],
): void {
  const ptr = `/requestFormConfig/fields/${fIdx}`
  validateOptionalRawText(
    field.presentation.placeholder,
    MAX_FORM_HINT_CODE_POINTS,
    `rf-placeholder-${field.fieldId}`,
    `${ptr}/presentation/placeholder`,
    `Placeholder "${field.label || 'pertanyaan'}"`,
    issues,
  )

  const rawMin = rawInputs[makeRawInputKey(field.fieldId, 'minLength')]
  const rawMax = rawInputs[makeRawInputKey(field.fieldId, 'maxLength')]
  const minVal = field.constraints?.minLength
  const maxVal = field.constraints?.maxLength

  if (rawMin !== undefined) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-minlen-${field.fieldId}`,
      message: `Panjang minimal "${field.label || 'pertanyaan'}" harus bilangan bulat 1 sampai 10.000.`,
      pointer: `${ptr}/constraints/minLength`,
    })
  } else if (
    minVal !== undefined &&
    (!Number.isSafeInteger(minVal) || minVal < 1 || minVal > MAX_TEXT_CONSTRAINT_LENGTH)
  ) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-minlen-${field.fieldId}`,
      message: `Panjang minimal "${field.label || 'pertanyaan'}" harus antara 1 sampai 10.000 karakter.`,
      pointer: `${ptr}/constraints/minLength`,
    })
  }

  if (rawMax !== undefined) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-maxlen-${field.fieldId}`,
      message: `Panjang maksimal "${field.label || 'pertanyaan'}" harus bilangan bulat 1 sampai 10.000.`,
      pointer: `${ptr}/constraints/maxLength`,
    })
  } else if (
    maxVal !== undefined &&
    (!Number.isSafeInteger(maxVal) || maxVal < 1 || maxVal > MAX_TEXT_CONSTRAINT_LENGTH)
  ) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-maxlen-${field.fieldId}`,
      message: `Panjang maksimal "${field.label || 'pertanyaan'}" harus antara 1 sampai 10.000 karakter.`,
      pointer: `${ptr}/constraints/maxLength`,
    })
  }

  if (
    rawMin === undefined &&
    rawMax === undefined &&
    minVal !== undefined &&
    maxVal !== undefined &&
    minVal > maxVal
  ) {
    issues.push({
      code: 'invalid_linked_form_choice',
      fieldId: `rf-minlen-${field.fieldId}`,
      message: `Panjang minimal "${field.label || 'pertanyaan'}" tidak boleh melebihi panjang maksimal.`,
      pointer: `${ptr}/constraints`,
    })
  }
}

function validateNumberFieldConstraints(
  field: NumberRequestFormField,
  fIdx: number,
  rawInputs: RequestFormRawInputs,
  issues: ValidationIssue[],
): void {
  const ptr = `/requestFormConfig/fields/${fIdx}`
  validateOptionalRawText(
    field.presentation?.placeholder,
    MAX_FORM_HINT_CODE_POINTS,
    `rf-placeholder-${field.fieldId}`,
    `${ptr}/presentation/placeholder`,
    `Placeholder "${field.label || 'pertanyaan'}"`,
    issues,
  )
  validateOptionalRawText(
    field.presentation?.unitLabel,
    MAX_FORM_HINT_CODE_POINTS,
    `rf-unit-${field.fieldId}`,
    `${ptr}/presentation/unitLabel`,
    `Satuan "${field.label || 'pertanyaan'}"`,
    issues,
  )

  const rawMin = rawInputs[makeRawInputKey(field.fieldId, 'min')]
  const rawMax = rawInputs[makeRawInputKey(field.fieldId, 'max')]
  const rawMinInvalid = rawMin !== undefined && !parseStrictFiniteNumber(rawMin).ok
  const rawMaxInvalid = rawMax !== undefined && !parseStrictFiniteNumber(rawMax).ok
  const minVal = field.constraints?.min
  const maxVal = field.constraints?.max
  const integerOnly = field.constraints?.integerOnly === true

  if (rawMinInvalid) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-num-min-${field.fieldId}`,
      message: `Nilai minimal "${field.label || 'pertanyaan'}" harus berupa angka valid.`,
      pointer: `${ptr}/constraints/min`,
    })
  } else if (minVal !== undefined && !Number.isFinite(minVal)) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-num-min-${field.fieldId}`,
      message: `Nilai minimal "${field.label || 'pertanyaan'}" harus berupa angka terbatas yang valid.`,
      pointer: `${ptr}/constraints/min`,
    })
  }

  if (rawMaxInvalid) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-num-max-${field.fieldId}`,
      message: `Nilai maksimal "${field.label || 'pertanyaan'}" harus berupa angka valid.`,
      pointer: `${ptr}/constraints/max`,
    })
  } else if (maxVal !== undefined && !Number.isFinite(maxVal)) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-num-max-${field.fieldId}`,
      message: `Nilai maksimal "${field.label || 'pertanyaan'}" harus berupa angka terbatas yang valid.`,
      pointer: `${ptr}/constraints/max`,
    })
  }

  if (
    !rawMinInvalid &&
    !rawMaxInvalid &&
    minVal !== undefined &&
    maxVal !== undefined &&
    Number.isFinite(minVal) &&
    Number.isFinite(maxVal)
  ) {
    if (minVal > maxVal) {
      issues.push({
        code: 'invalid_linked_form_choice',
        fieldId: `rf-num-min-${field.fieldId}`,
        message: `Nilai minimal "${field.label || 'pertanyaan'}" tidak boleh lebih besar dari nilai maksimal.`,
        pointer: `${ptr}/constraints`,
      })
    } else if (integerOnly && Math.ceil(minVal) > Math.floor(maxVal)) {
      issues.push({
        code: 'invalid_linked_form_choice',
        fieldId: `rf-num-min-${field.fieldId}`,
        message: `Rentang angka "${field.label || 'pertanyaan'}" tidak memiliki bilangan bulat di antaranya saat mode bilangan bulat aktif.`,
        pointer: `${ptr}/constraints`,
      })
    }
  }
}

function validateDateFieldConstraints(
  field: DateRequestFormField,
  fIdx: number,
  rawInputs: RequestFormRawInputs,
  issues: ValidationIssue[],
): void {
  const ptr = `/requestFormConfig/fields/${fIdx}`
  validateOptionalRawText(
    field.presentation?.placeholder,
    MAX_FORM_HINT_CODE_POINTS,
    `rf-placeholder-${field.fieldId}`,
    `${ptr}/presentation/placeholder`,
    `Placeholder "${field.label || 'pertanyaan'}"`,
    issues,
  )

  const rawMin = rawInputs[makeRawInputKey(field.fieldId, 'minDate')]
  const rawMax = rawInputs[makeRawInputKey(field.fieldId, 'maxDate')]
  const minDate = field.constraints?.minDate
  const maxDate = field.constraints?.maxDate

  if (rawMin !== undefined || (minDate !== undefined && !isValidCalendarDate(minDate))) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-date-min-${field.fieldId}`,
      message: `Tanggal paling awal "${field.label || 'pertanyaan'}" harus berformat YYYY-MM-DD yang valid.`,
      pointer: `${ptr}/constraints/minDate`,
    })
  }
  if (rawMax !== undefined || (maxDate !== undefined && !isValidCalendarDate(maxDate))) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-date-max-${field.fieldId}`,
      message: `Tanggal paling akhir "${field.label || 'pertanyaan'}" harus berformat YYYY-MM-DD yang valid.`,
      pointer: `${ptr}/constraints/maxDate`,
    })
  }
  if (
    rawMin === undefined &&
    rawMax === undefined &&
    minDate !== undefined &&
    maxDate !== undefined &&
    isValidCalendarDate(minDate) &&
    isValidCalendarDate(maxDate) &&
    minDate > maxDate
  ) {
    issues.push({
      code: 'invalid_linked_form_choice',
      fieldId: `rf-date-min-${field.fieldId}`,
      message: `Tanggal paling awal "${field.label || 'pertanyaan'}" tidak boleh melewati tanggal paling akhir.`,
      pointer: `${ptr}/constraints`,
    })
  }
}

function validateFilesFieldConstraints(
  field: FilesRequestFormField,
  fIdx: number,
  rawInputs: RequestFormRawInputs,
  issues: ValidationIssue[],
): void {
  const ptr = `/requestFormConfig/fields/${fIdx}`
  validateOptionalRawText(
    field.presentation?.helpText,
    MAX_FORM_HINT_CODE_POINTS,
    `rf-helptext-${field.fieldId}`,
    `${ptr}/presentation/helpText`,
    `Petunjuk "${field.label || 'pertanyaan'}"`,
    issues,
  )

  const rawMaxFiles = rawInputs[makeRawInputKey(field.fieldId, 'maxFiles')]
  const rawMaxSize = rawInputs[makeRawInputKey(field.fieldId, 'maxSizeBytes')]

  if (
    rawMaxFiles !== undefined ||
    !Number.isSafeInteger(field.constraints.maxFiles) ||
    field.constraints.maxFiles < 1 ||
    field.constraints.maxFiles > MAX_TOTAL_BRIEF_FILES
  ) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-files-max-${field.fieldId}`,
      message: `Maksimal jumlah file "${field.label || 'pertanyaan'}" harus antara 1 sampai 5.`,
      pointer: `${ptr}/constraints/maxFiles`,
    })
  }

  if (
    rawMaxSize !== undefined ||
    !Number.isSafeInteger(field.constraints.maxSizeBytes) ||
    field.constraints.maxSizeBytes < 1 ||
    field.constraints.maxSizeBytes > MAX_FILE_SIZE_BYTES
  ) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-files-size-${field.fieldId}`,
      message: `Ukuran maksimal file "${field.label || 'pertanyaan'}" harus antara 1 sampai 10.000.000 byte (10 MB).`,
      pointer: `${ptr}/constraints/maxSizeBytes`,
    })
  }

  const seenMimes = new Set<string>()
  let hasInvalidMime = false
  for (const mime of field.constraints.allowedContentTypes) {
    if (!ALLOWED_CONTENT_TYPE_SET.has(mime) || seenMimes.has(mime)) {
      hasInvalidMime = true
    }
    seenMimes.add(mime)
  }
  if (field.constraints.allowedContentTypes.length === 0 || hasInvalidMime) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-files-mime-${field.fieldId}`,
      message: `Pilih minimal 1 format file yang diizinkan (PNG, JPEG, WebP, atau PDF) untuk "${field.label || 'pertanyaan'}".`,
      pointer: `${ptr}/constraints/allowedContentTypes`,
    })
  }
}

function validateChoiceOptionLink(
  field: SingleChoiceRequestFormField | MultipleChoiceRequestFormField,
  opt: RequestFormChoiceOption,
  oIdx: number,
  optPtr: string,
  selectableAddOns: ReadonlyMap<string, AuthorizedAddOnOption>,
  formLinkedAddOns: Map<string, LinkedFormChoiceRef>,
  issues: ValidationIssue[],
): void {
  if (!opt.linkedAddOnId) return
  if (!isValidUuid(opt.linkedAddOnId)) {
    issues.push({
      code: 'invalid_linked_form_choice',
      fieldId: `rf-opt-link-${field.fieldId}-${opt.optionId}`,
      message: 'Identitas add-on tertaut tidak valid.',
      pointer: `${optPtr}/linkedAddOnId`,
    })
    return
  }
  if (formLinkedAddOns.has(opt.linkedAddOnId)) {
    issues.push({
      code: 'invalid_linked_form_choice',
      fieldId: `rf-opt-link-${field.fieldId}-${opt.optionId}`,
      message: `Pilihan "${opt.label || `ke-${oIdx + 1}`}" menautkan add-on yang sudah dipakai pilihan lain.`,
      pointer: `${optPtr}/linkedAddOnId`,
    })
  } else {
    formLinkedAddOns.set(opt.linkedAddOnId, {
      fieldId: field.fieldId,
      optionId: opt.optionId,
    })
  }

  const matched = selectableAddOns.get(opt.linkedAddOnId)
  const linkMatches =
    matched?.linkedFormChoice?.fieldId === field.fieldId &&
    matched.linkedFormChoice.optionId === opt.optionId
  if (!linkMatches) {
    issues.push({
      code: 'invalid_linked_form_choice',
      fieldId: `rf-opt-link-${field.fieldId}-${opt.optionId}`,
      message: `Tautan add-on pada pilihan "${opt.label || `ke-${oIdx + 1}`}" tidak cocok dengan add-on publik aktif.`,
      pointer: `${optPtr}/linkedAddOnId`,
    })
  }
}

function validateSelectionBoundEntry(params: {
  readonly boundLabel: string
  readonly fieldDomId: string
  readonly fieldLabel: string
  readonly issues: ValidationIssue[]
  readonly optionCount: number
  readonly pointer: string
  readonly raw: string | undefined
  readonly value: number | undefined
}): void {
  const { boundLabel, fieldDomId, fieldLabel, issues, optionCount, pointer, raw, value } = params
  if (raw !== undefined) {
    issues.push({
      code: 'invalid_request',
      fieldId: fieldDomId,
      message: `${boundLabel} "${fieldLabel}" harus bilangan bulat 1 sampai 100.`,
      pointer,
    })
    return
  }
  if (value === undefined) return
  if (!isSafeIntInRange(value, 1, MAX_CHOICE_SELECTIONS)) {
    issues.push({
      code: 'invalid_request',
      fieldId: fieldDomId,
      message: `${boundLabel} "${fieldLabel}" harus antara 1 sampai 100.`,
      pointer,
    })
  } else if (value > optionCount) {
    issues.push({
      code: 'invalid_linked_form_choice',
      fieldId: fieldDomId,
      message: `${boundLabel} "${fieldLabel}" melebihi jumlah opsi tersedia (${optionCount}).`,
      pointer,
    })
  }
}

function validateMultipleChoiceSelectionBounds(
  field: MultipleChoiceRequestFormField,
  ptr: string,
  rawInputs: RequestFormRawInputs,
  issues: ValidationIssue[],
): void {
  const rawMin = rawInputs[makeRawInputKey(field.fieldId, 'minSelections')]
  const rawMax = rawInputs[makeRawInputKey(field.fieldId, 'maxSelections')]
  const minSel = field.constraints?.minSelections
  const maxSel = field.constraints?.maxSelections
  const label = field.label || 'pertanyaan'

  validateSelectionBoundEntry({
    boundLabel: 'Minimal pilihan',
    fieldDomId: `rf-minsel-${field.fieldId}`,
    fieldLabel: label,
    issues,
    optionCount: field.options.length,
    pointer: `${ptr}/constraints/minSelections`,
    raw: rawMin,
    value: minSel,
  })
  validateSelectionBoundEntry({
    boundLabel: 'Maksimal pilihan',
    fieldDomId: `rf-maxsel-${field.fieldId}`,
    fieldLabel: label,
    issues,
    optionCount: field.options.length,
    pointer: `${ptr}/constraints/maxSelections`,
    raw: rawMax,
    value: maxSel,
  })

  if (
    rawMin === undefined &&
    rawMax === undefined &&
    minSel !== undefined &&
    maxSel !== undefined &&
    minSel > maxSel
  ) {
    issues.push({
      code: 'invalid_linked_form_choice',
      fieldId: `rf-minsel-${field.fieldId}`,
      message: `Minimal pilihan "${label}" tidak boleh melebihi maksimal pilihan.`,
      pointer: `${ptr}/constraints/minSelections`,
    })
  }
}

function validateChoiceFieldDraft(
  field: SingleChoiceRequestFormField | MultipleChoiceRequestFormField,
  fIdx: number,
  selectableAddOns: ReadonlyMap<string, AuthorizedAddOnOption>,
  formLinkedAddOns: Map<string, LinkedFormChoiceRef>,
  rawInputs: RequestFormRawInputs,
  issues: ValidationIssue[],
): void {
  const ptr = `/requestFormConfig/fields/${fIdx}`
  if (field.selectionMode === 'single') {
    validateOptionalRawText(
      field.presentation?.placeholder,
      MAX_FORM_HINT_CODE_POINTS,
      `rf-placeholder-${field.fieldId}`,
      `${ptr}/presentation/placeholder`,
      `Placeholder "${field.label || 'pertanyaan'}"`,
      issues,
    )
  }
  validateOptionalRawText(
    field.presentation?.helpText,
    MAX_FORM_HINT_CODE_POINTS,
    `rf-helptext-${field.fieldId}`,
    `${ptr}/presentation/helpText`,
    `Petunjuk "${field.label || 'pertanyaan'}"`,
    issues,
  )

  if (field.options.length === 0) {
    issues.push({
      code: 'invalid_request',
      fieldId: `rf-label-${field.fieldId}`,
      message: `Pertanyaan "${field.label || 'pilihan'}" wajib memiliki minimal 1 opsi.`,
      pointer: `${ptr}/options`,
    })
  }

  const seenOptIds = new Set<string>()
  field.options.forEach((opt, oIdx) => {
    const optPtr = `${ptr}/options/${oIdx}`
    if (!isValidUuid(opt.optionId) || seenOptIds.has(opt.optionId)) {
      issues.push({
        code: 'invalid_linked_form_choice',
        fieldId: `rf-opt-label-${field.fieldId}-${opt.optionId}`,
        message: 'Identitas pilihan form brief harus berupa UUID unik.',
        pointer: `${optPtr}/optionId`,
      })
    }
    seenOptIds.add(opt.optionId)

    if (!opt.label.trim() || exceedsCodePointLimit(opt.label, MAX_FORM_LABEL_CODE_POINTS)) {
      issues.push({
        code: 'invalid_request',
        fieldId: `rf-opt-label-${field.fieldId}-${opt.optionId}`,
        message: `Isi label pilihan ke-${oIdx + 1} pada "${field.label || 'pertanyaan'}" (maksimal 200 karakter).`,
        pointer: `${optPtr}/label`,
      })
    }
    validateOptionalRawText(
      opt.description,
      MAX_FORM_DESCRIPTION_CODE_POINTS,
      `rf-opt-desc-${field.fieldId}-${opt.optionId}`,
      `${optPtr}/description`,
      `Keterangan pilihan "${opt.label || `ke-${oIdx + 1}`}"`,
      issues,
    )

    for (const key of Object.keys(opt)) {
      if (!CHOICE_OPTION_ALLOWED_KEYS.has(key)) {
        issues.push({
          code: 'invalid_linked_form_choice',
          fieldId: `rf-opt-label-${field.fieldId}-${opt.optionId}`,
          message: 'Pilihan form brief tidak boleh menyimpan salinan harga atau properti tambahan.',
          pointer: `${optPtr}/${key}`,
        })
      }
    }

    validateChoiceOptionLink(field, opt, oIdx, optPtr, selectableAddOns, formLinkedAddOns, issues)
  })

  if (field.selectionMode === 'multiple') {
    validateMultipleChoiceSelectionBounds(field, ptr, rawInputs, issues)
  }
}

/**
 * Validates the complete Request Form draft and bidirectional Add-on link parity against OpenAPI
 * v2, `contracts/request-form/v2`, and Go `apps/api/internal/serviceauthoring/validate.go`.
 */
export function validateRequestFormDraft(
  addOnGroups: readonly AuthorizedAddOnGroup[],
  requestFormConfig: ServiceRequestFormAuthoringConfig,
  issues: ValidationIssue[],
  rawInputs: RequestFormRawInputs = {},
): void {
  const allAddOns = new Map<string, AuthorizedAddOnOption>()
  const selectableAddOns = new Map<string, AuthorizedAddOnOption>()
  const seenPricingChoices = new Set<string>()

  addOnGroups.forEach((group, gIdx) => {
    group.options.forEach((opt, oIdx) => {
      allAddOns.set(opt.addOnId, opt)
      if (opt.visibility === 'client_selectable') selectableAddOns.set(opt.addOnId, opt)
      if (!opt.linkedFormChoice) return
      if (opt.visibility === 'quote_only') {
        issues.push({
          code: 'invalid_linked_form_choice',
          fieldId: `opt-vis-${opt.addOnId}`,
          message: `Opsi "${opt.label || 'tanpa nama'}" terhubung ke form brief sehingga tidak boleh berstatus khusus Quote.`,
          pointer: `/addOnGroups/${gIdx}/options/${oIdx}/linkedFormChoice`,
        })
      }
      const key = `${opt.linkedFormChoice.fieldId}:${opt.linkedFormChoice.optionId}`
      if (seenPricingChoices.has(key)) {
        issues.push({
          code: 'invalid_linked_form_choice',
          fieldId: `opt-label-${opt.addOnId}`,
          message: 'Pilihan form brief sudah ditautkan ke add-on lain.',
          pointer: `/addOnGroups/${gIdx}/options/${oIdx}/linkedFormChoice`,
        })
      }
      seenPricingChoices.add(key)
    })
  })

  const seenFieldIds = new Set<string>()
  const formLinkedAddOns = new Map<string, LinkedFormChoiceRef>()
  let requiredFileFieldCount = 0

  requestFormConfig.fields.forEach((field, fIdx) => {
    const ptr = `/requestFormConfig/fields/${fIdx}`
    if (!isValidUuid(field.fieldId) || seenFieldIds.has(field.fieldId)) {
      issues.push({
        code: 'invalid_linked_form_choice',
        fieldId: `rf-label-${field.fieldId}`,
        message: 'Identitas pertanyaan form brief harus berupa UUID unik.',
        pointer: `${ptr}/fieldId`,
      })
    }
    seenFieldIds.add(field.fieldId)

    if (!field.label.trim() || exceedsCodePointLimit(field.label, MAX_FORM_LABEL_CODE_POINTS)) {
      issues.push({
        code: 'invalid_request',
        fieldId: `rf-label-${field.fieldId}`,
        message: `Isi label pertanyaan ke-${fIdx + 1} (maksimal 200 karakter).`,
        pointer: `${ptr}/label`,
      })
    }
    validateOptionalRawText(
      field.description,
      MAX_FORM_DESCRIPTION_CODE_POINTS,
      `rf-desc-${field.fieldId}`,
      `${ptr}/description`,
      `Keterangan "${field.label || `pertanyaan ke-${fIdx + 1}`}"`,
      issues,
    )

    switch (field.answerType) {
      case 'text':
        validateTextFieldConstraints(field, fIdx, rawInputs, issues)
        break
      case 'choice':
        validateChoiceFieldDraft(field, fIdx, selectableAddOns, formLinkedAddOns, rawInputs, issues)
        break
      case 'number':
        validateNumberFieldConstraints(field, fIdx, rawInputs, issues)
        break
      case 'date':
        validateDateFieldConstraints(field, fIdx, rawInputs, issues)
        break
      case 'files':
        validateFilesFieldConstraints(field, fIdx, rawInputs, issues)
        if (field.required) {
          requiredFileFieldCount += 1
          if (requiredFileFieldCount > MAX_TOTAL_BRIEF_FILES) {
            issues.push({
              code: 'invalid_linked_form_choice',
              fieldId: `rf-required-${field.fieldId}`,
              pointer: `${ptr}/required`,
              message:
                'Maksimal 5 pertanyaan upload file wajib diperbolehkan agar klien tetap dapat memenuhi kuota gabungan 5 file per brief.',
            })
          }
        }
        break
    }
  })

  for (const [addOnId, opt] of allAddOns.entries()) {
    if (!opt.linkedFormChoice) continue
    const paired = formLinkedAddOns.get(addOnId)
    if (
      paired?.fieldId !== opt.linkedFormChoice.fieldId ||
      paired.optionId !== opt.linkedFormChoice.optionId
    ) {
      issues.push({
        code: 'invalid_linked_form_choice',
        fieldId: `opt-label-${addOnId}`,
        message: `Add-on "${opt.label || 'tanpa nama'}" merujuk pilihan form brief yang tidak ditemukan.`,
        pointer: '/addOnGroups',
      })
    }
  }
}

export interface RevisionImpactItem {
  readonly category: 'compatible' | 'breaking'
  readonly kind:
    | 'field_reordered'
    | 'field_label_or_description_changed'
    | 'field_presentation_changed'
    | 'field_required_relaxed'
    | 'text_style_changed'
    | 'field_added_optional'
    | 'choice_option_added'
    | 'choice_option_label_changed'
    | 'field_removed'
    | 'field_added_required'
    | 'field_required_tightened'
    | 'field_type_changed'
    | 'field_constraints_changed'
    | 'choice_option_removed'
    | 'linked_addon_changed'
  readonly message: string
}

export interface RevisionImpactSummary {
  readonly breaking: readonly RevisionImpactItem[]
  readonly compatible: readonly RevisionImpactItem[]
  readonly hasChanges: boolean
}

function deepStructuralEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, idx) => deepStructuralEqual(item, b[idx]))
  }
  const aRec = a as Record<string, unknown>
  const bRec = b as Record<string, unknown>
  const aKeys = Object.keys(aRec).filter(k => aRec[k] !== undefined)
  const bKeys = Object.keys(bRec).filter(k => bRec[k] !== undefined)
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every(key => Object.hasOwn(bRec, key) && deepStructuralEqual(aRec[key], bRec[key]))
}

function constraintsEqual(a: RequestFormField, b: RequestFormField): boolean {
  const cA = 'constraints' in a ? (a.constraints ?? null) : null
  const cB = 'constraints' in b ? (b.constraints ?? null) : null
  return deepStructuralEqual(cA, cB)
}

function getPresentationTextProps(field: RequestFormField): {
  readonly helpText: string
  readonly placeholder: string
  readonly unitLabel: string
} {
  switch (field.answerType) {
    case 'text': {
      return {
        helpText: '',
        placeholder: field.presentation.placeholder ?? '',
        unitLabel: '',
      }
    }
    case 'number': {
      return {
        helpText: '',
        placeholder: field.presentation?.placeholder ?? '',
        unitLabel: field.presentation?.unitLabel ?? '',
      }
    }
    case 'date': {
      return {
        helpText: '',
        placeholder: field.presentation?.placeholder ?? '',
        unitLabel: '',
      }
    }
    case 'choice': {
      return {
        helpText: field.presentation?.helpText ?? '',
        unitLabel: '',
        placeholder:
          field.selectionMode === 'single' ? (field.presentation?.placeholder ?? '') : '',
      }
    }
    case 'files': {
      return {
        helpText: field.presentation?.helpText ?? '',
        placeholder: '',
        unitLabel: '',
      }
    }
  }
}

function evaluateFieldPresentationImpact(
  prev: RequestFormField,
  curr: RequestFormField,
  compatible: RevisionImpactItem[],
): void {
  const prevPres = getPresentationTextProps(prev)
  const currPres = getPresentationTextProps(curr)
  if (
    prevPres.placeholder !== currPres.placeholder ||
    prevPres.helpText !== currPres.helpText ||
    prevPres.unitLabel !== currPres.unitLabel
  ) {
    compatible.push({
      category: 'compatible',
      kind: 'field_presentation_changed',
      message: `Teks bantuan atau placeholder "${curr.label}" diperbarui tanpa memengaruhi jawaban klien lama.`,
    })
  }
  if (
    prev.answerType === 'text' &&
    curr.answerType === 'text' &&
    prev.presentation.textStyle !== curr.presentation.textStyle
  ) {
    compatible.push({
      category: 'compatible',
      kind: 'text_style_changed',
      message: `Tampilan kolom teks "${curr.label}" diubah (${curr.presentation.textStyle === 'long_text' ? 'teks panjang' : 'teks singkat'}). Jawaban teks lama tetap kompatibel.`,
    })
  }
}

function evaluateChoiceOptionsImpact(
  prev: SingleChoiceRequestFormField | MultipleChoiceRequestFormField,
  curr: SingleChoiceRequestFormField | MultipleChoiceRequestFormField,
  compatible: RevisionImpactItem[],
  breaking: RevisionImpactItem[],
): void {
  const currOptMap = new Map(curr.options.map(opt => [opt.optionId, opt]))
  const prevOptMap = new Map(prev.options.map(opt => [opt.optionId, opt]))

  for (const prevOpt of prev.options) {
    const nextOpt = currOptMap.get(prevOpt.optionId)
    if (!nextOpt) {
      breaking.push({
        category: 'breaking',
        kind: 'choice_option_removed',
        message: `Pilihan "${prevOpt.label}" pada "${curr.label}" dihapus. Klien yang sebelumnya memilih opsi ini harus memilih ulang.`,
      })
      continue
    }
    if (
      prevOpt.label !== nextOpt.label ||
      (prevOpt.description ?? '') !== (nextOpt.description ?? '')
    ) {
      compatible.push({
        category: 'compatible',
        kind: 'choice_option_label_changed',
        message: `Label pilihan "${nextOpt.label}" pada "${curr.label}" diperbarui tanpa mengubah identitas pilihan.`,
      })
    }
    if ((prevOpt.linkedAddOnId ?? null) !== (nextOpt.linkedAddOnId ?? null)) {
      breaking.push({
        category: 'breaking',
        kind: 'linked_addon_changed',
        message: `Tautan add-on pada pilihan "${nextOpt.label}" (${curr.label}) berubah dan memengaruhi ringkasan estimasi.`,
      })
    }
  }

  for (const currOpt of curr.options) {
    if (prevOptMap.has(currOpt.optionId)) continue
    if (currOpt.linkedAddOnId) {
      breaking.push({
        category: 'breaking',
        kind: 'linked_addon_changed',
        message: `Pilihan baru "${currOpt.label}" pada "${curr.label}" menautkan add-on publik.`,
      })
    } else {
      compatible.push({
        category: 'compatible',
        kind: 'choice_option_added',
        message: `Pilihan baru "${currOpt.label}" ditambahkan pada "${curr.label}" tanpa memengaruhi jawaban draf lama.`,
      })
    }
  }
}

function evaluateExistingFieldImpact(
  prev: RequestFormField,
  prevIdx: number,
  curr: RequestFormField,
  currIdx: number,
  compatible: RevisionImpactItem[],
  breaking: RevisionImpactItem[],
): void {
  if (prevIdx !== currIdx) {
    compatible.push({
      category: 'compatible',
      kind: 'field_reordered',
      message: `Urutan pertanyaan "${curr.label}" dipindahkan dari posisi ${prevIdx + 1} ke ${currIdx + 1}. Identitas stabil dan jawaban lama tetap dipertahankan.`,
    })
  }
  if (!prev.required && curr.required) {
    breaking.push({
      category: 'breaking',
      kind: 'field_required_tightened',
      message: `Pertanyaan "${curr.label}" diubah menjadi wajib diisi.`,
    })
  } else if (prev.required && !curr.required) {
    compatible.push({
      category: 'compatible',
      kind: 'field_required_relaxed',
      message: `Pertanyaan "${curr.label}" diubah menjadi opsional. Jawaban klien lama tetap dipertahankan.`,
    })
  }

  const prevMode = prev.answerType === 'choice' ? prev.selectionMode : ''
  const currMode = curr.answerType === 'choice' ? curr.selectionMode : ''
  if (prev.answerType !== curr.answerType || prevMode !== currMode) {
    breaking.push({
      category: 'breaking',
      kind: 'field_type_changed',
      message: `Tipe pertanyaan "${curr.label}" berubah. Jawaban draf lama tidak lagi kompatibel dan akan dilepas.`,
    })
    return
  }

  if (prev.label !== curr.label || (prev.description ?? '') !== (curr.description ?? '')) {
    compatible.push({
      category: 'compatible',
      kind: 'field_label_or_description_changed',
      message: `Label atau keterangan "${curr.label}" diperbarui. Jawaban klien lama tetap dipertahankan sesuai identitas stabil.`,
    })
  }
  evaluateFieldPresentationImpact(prev, curr, compatible)
  if (!constraintsEqual(prev, curr)) {
    breaking.push({
      category: 'breaking',
      kind: 'field_constraints_changed',
      message: `Batasan isian "${curr.label}" berubah. Jawaban lama yang tidak memenuhi batas baru perlu diperbarui klien.`,
    })
  }
  if (prev.answerType === 'choice' && curr.answerType === 'choice') {
    evaluateChoiceOptionsImpact(prev, curr, compatible, breaking)
  }
}

/**
 * Evaluates compatibility impact between the persisted Request Form revision and the current
 * unsaved draft using stable `fieldId` and `optionId` matching (matching Go
 * `apps/api/internal/brief/revision.go`).
 */
export function evaluateRequestFormRevisionImpact(
  baselineFields: readonly RequestFormField[],
  currentFields: readonly RequestFormField[],
): RevisionImpactSummary {
  const compatible: RevisionImpactItem[] = []
  const breaking: RevisionImpactItem[] = []

  const baseMap = new Map(baselineFields.map((field, idx) => [field.fieldId, { field, idx }]))
  const currMap = new Map(currentFields.map((field, idx) => [field.fieldId, { field, idx }]))

  for (const base of baselineFields) {
    if (!currMap.has(base.fieldId)) {
      breaking.push({
        category: 'breaking',
        kind: 'field_removed',
        message: `Pertanyaan "${base.label}" dihapus. Jawaban klien pada draf lama untuk pertanyaan ini akan diabaikan.`,
      })
    }
  }

  currentFields.forEach((curr, currIdx) => {
    const prevEntry = baseMap.get(curr.fieldId)
    if (!prevEntry) {
      if (curr.required) {
        breaking.push({
          category: 'breaking',
          kind: 'field_added_required',
          message: `Pertanyaan wajib baru "${curr.label}" ditambahkan. Klien yang membuka revisi lama harus mengisinya sebelum mengirim ulang.`,
        })
      } else {
        compatible.push({
          category: 'compatible',
          kind: 'field_added_optional',
          message: `Pertanyaan opsional baru "${curr.label}" ditambahkan tanpa memutus jawaban draf lama.`,
        })
      }
      return
    }
    evaluateExistingFieldImpact(prevEntry.field, prevEntry.idx, curr, currIdx, compatible, breaking)
  })

  return {
    breaking,
    compatible,
    hasChanges: breaking.length > 0 || compatible.length > 0,
  }
}

export interface PreviewPublicChoiceOption {
  readonly description?: string
  readonly label: string
  readonly linkedAddOn: {
    readonly additionalTurnaround: PublicAddOnOption['additionalTurnaround']
    readonly addOnId: string
    readonly label: string
    readonly unitRule: PublicAddOnOption['unitRule']
  } | null
  readonly optionKey: string
}

export interface PreviewPublicField {
  readonly answerType: RequestFormField['answerType']
  readonly constraints?: RequestFormField extends infer F
    ? F extends { readonly constraints?: infer C }
      ? C
      : never
    : never
  readonly description?: string
  readonly fieldKey: string
  readonly helpText?: string
  readonly label: string
  readonly options?: readonly PreviewPublicChoiceOption[]
  readonly placeholder?: string
  readonly required: boolean
  readonly selectionMode?: 'single' | 'multiple'
  readonly textStyle?: 'short_text' | 'long_text'
  readonly unitLabel?: string
}

export interface RequestFormClientPreviewProjection {
  readonly baseEstimatedTurnaroundWorkingDays: number
  readonly basePrice: Money
  readonly fields: readonly PreviewPublicField[]
  readonly linkedAddOnIds: ReadonlySet<string>
  readonly pricingBasis: PublicServicePricingBasis
  readonly publicDesignerName: string
  readonly serviceIntakeOpen: boolean
  readonly serviceName: string
  readonly standaloneAddOnGroups: readonly PublicAddOnGroup[]
  readonly workspaceIntakeOpen: boolean
}

/**
 * Builds a strictly public, UUID-free Client preview projection for the Request Form Builder.
 *
 * - Excludes all `quote_only` options, `agentGuidance`, `privatePolicyGuidance`, and
 *   `serviceAgentGuidance`.
 * - Replaces all internal UUIDs with positional keys (`field-0`, `opt-0-1`) so zero internal IDs
 *   appear in DOM.
 * - Ensures every validly linked public Add-on appears **exactly once**: attached to its form choice
 *   and excluded from `standaloneAddOnGroups` so it cannot be presented or charged twice.
 */
export function projectRequestFormClientPreview(params: {
  readonly pricingBasis: PublicServicePricingBasis
  readonly publicDesignerName: string
  readonly requestFormFields: readonly RequestFormField[]
  readonly serviceIntakeOpen: boolean
  readonly serviceName: string
  readonly workspaceIntakeOpen: boolean
}): RequestFormClientPreviewProjection {
  const {
    pricingBasis,
    publicDesignerName,
    requestFormFields,
    serviceIntakeOpen,
    serviceName,
    workspaceIntakeOpen,
  } = params

  const publicAddOnById = new Map<string, PublicAddOnOption>()
  for (const group of pricingBasis.addOnGroups) {
    for (const opt of group.options) {
      publicAddOnById.set(opt.addOnId, opt)
    }
  }

  // Only valid, non-duplicate, bidirectionally matched public Add-ons are activated as linked choices.
  const claimedLinkedAddOnIds = new Set<string>()
  const fields: PreviewPublicField[] = requestFormFields.map((field, fIdx) => {
    const fieldKey = `field-${fIdx}`

    if (field.answerType === 'text') {
      return {
        answerType: 'text',
        constraints: field.constraints,
        description: field.description,
        fieldKey,
        label: field.label,
        placeholder: field.presentation.placeholder,
        required: field.required,
        textStyle: field.presentation.textStyle,
      }
    }

    if (field.answerType === 'choice') {
      const options: PreviewPublicChoiceOption[] = field.options.map((opt, oIdx) => {
        let linkedAddOn: PreviewPublicChoiceOption['linkedAddOn'] = null
        if (opt.linkedAddOnId && !claimedLinkedAddOnIds.has(opt.linkedAddOnId)) {
          const matched = publicAddOnById.get(opt.linkedAddOnId)
          if (
            matched &&
            matched.linkedFormChoice?.fieldId === field.fieldId &&
            matched.linkedFormChoice?.optionId === opt.optionId
          ) {
            claimedLinkedAddOnIds.add(opt.linkedAddOnId)
            linkedAddOn = {
              additionalTurnaround: matched.additionalTurnaround,
              addOnId: matched.addOnId,
              label: matched.label,
              unitRule: matched.unitRule,
            }
          }
        }
        return {
          description: opt.description,
          label: opt.label,
          linkedAddOn,
          optionKey: `opt-${fIdx}-${oIdx}`,
        }
      })

      return {
        answerType: 'choice',
        constraints: field.selectionMode === 'multiple' ? field.constraints : undefined,
        description: field.description,
        fieldKey,
        helpText: field.presentation?.helpText,
        label: field.label,
        options,
        placeholder: field.selectionMode === 'single' ? field.presentation?.placeholder : undefined,
        required: field.required,
        selectionMode: field.selectionMode,
      }
    }

    if (field.answerType === 'number') {
      return {
        answerType: 'number',
        constraints: field.constraints,
        description: field.description,
        fieldKey,
        label: field.label,
        placeholder: field.presentation?.placeholder,
        required: field.required,
        unitLabel: field.presentation?.unitLabel,
      }
    }

    if (field.answerType === 'date') {
      return {
        answerType: 'date',
        constraints: field.constraints,
        description: field.description,
        fieldKey,
        label: field.label,
        placeholder: field.presentation?.placeholder,
        required: field.required,
      }
    }

    return {
      answerType: 'files',
      constraints: field.constraints,
      description: field.description,
      fieldKey,
      helpText: field.presentation?.helpText,
      label: field.label,
      required: field.required,
    }
  })

  // Exclude Add-ons already linked to a Request Form choice from standaloneAddOnGroups
  // so every linked selection appears exactly once in Client preview.
  const standaloneAddOnGroups: PublicAddOnGroup[] = []
  for (const group of pricingBasis.addOnGroups) {
    const unlinkedOptions = group.options.filter(opt => !claimedLinkedAddOnIds.has(opt.addOnId))
    if (unlinkedOptions.length > 0) {
      standaloneAddOnGroups.push({
        ...group,
        options: unlinkedOptions,
      })
    }
  }

  return {
    baseEstimatedTurnaroundWorkingDays: pricingBasis.baseEstimatedTurnaroundWorkingDays,
    basePrice: pricingBasis.basePrice,
    fields,
    linkedAddOnIds: claimedLinkedAddOnIds,
    pricingBasis,
    publicDesignerName,
    serviceIntakeOpen,
    serviceName,
    standaloneAddOnGroups,
    workspaceIntakeOpen,
  }
}
