'use client'

import type {
  BuilderFieldVariant,
  RequestFormRawInputs,
  RevisionImpactSummary,
} from './request-form-model'
import type { ValidationIssue } from '@/features/service-authoring/service-authoring-model'
import type {
  AuthorizedAddOnGroup,
  AuthorizedAddOnOption,
  DateRequestFormField,
  FilesRequestFormField,
  MultipleChoiceRequestFormField,
  NumberRequestFormField,
  RequestFormAttachmentContentType,
  RequestFormChoiceOption,
  RequestFormField,
  ServiceRequestFormAuthoringConfig,
  SingleChoiceRequestFormField,
  TextRequestFormField,
} from '@/lib/api/service-authoring-v2'

import { cn } from 'cn'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  History,
  Link2,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { Alert, Button, Card, Checkbox, ConfirmDialog, Textarea, TextInput } from '@/components/ui'
import { formatUiMoney } from '@/features/service-authoring/iso-4217'
import { createBlockUuid } from '@/features/service-authoring/lexical-terms'
import { resolveUnitAmountBigInt } from '@/features/service-authoring/service-authoring-model'

import {
  ALLOWED_ATTACHMENT_CONTENT_TYPES,
  ATTACHMENT_TYPE_LABELS,
  BUILDER_FIELD_VARIANTS,
  computeFileUploadBudget,
  CORE_SYSTEM_BRIEF_FIELDS,
  createDefaultRequestFormField,
  evaluateRequestFormRevisionImpact,
  getFieldVariant,
  inspectChoiceOptionLinkStatus,
  isValidCalendarDate,
  linkChoiceOptionToAddOn,
  makeRawInputKey,
  MAX_CHOICE_SELECTIONS,
  MAX_FILE_SIZE_BYTES,
  MAX_TEXT_CONSTRAINT_LENGTH,
  MAX_TOTAL_BRIEF_FILES,
  parseStrictFiniteNumber,
  parseStrictPositiveInt,
  removeChoiceOptionWithLinkCleanup,
  removeFieldWithLinkCleanup,
  reorderRequestFormFields,
} from './request-form-model'

const FIELD_TYPE_LABELS: Readonly<Record<BuilderFieldVariant, string>> = {
  date: 'Tanggal',
  files: 'Upload file',
  long_text: 'Teks panjang',
  multiple_choice: 'Pilihan ganda',
  number: 'Angka',
  short_text: 'Teks singkat',
  single_choice: 'Pilihan tunggal',
}

export interface RequestFormBuilderPanelProps {
  readonly addOnGroups: readonly AuthorizedAddOnGroup[]
  readonly basePriceAmount: number
  readonly baselineFields: readonly RequestFormField[]
  readonly currency: string
  readonly disabled?: boolean
  readonly issues: readonly ValidationIssue[]
  readonly onAnnounce: (message: string) => void
  readonly onChangeRawInput: (key: string, raw: string | null) => void
  readonly onClearFieldRawInputs: (fieldId: string) => void
  readonly onRestoreFieldRawInputs: (entries: Readonly<Record<string, string>>) => void
  readonly onRightPaneViewChange?: (view: 'inspector' | 'changes') => void
  readonly onSelectField: (fieldId: string | null) => void
  readonly onUpdateFormAndAddOns: (next: {
    readonly addOnGroups: readonly AuthorizedAddOnGroup[]
    readonly requestFormConfig: ServiceRequestFormAuthoringConfig
  }) => void
  readonly persistedRevision: number | null
  readonly rawInputs: RequestFormRawInputs
  readonly requestFormConfig: ServiceRequestFormAuthoringConfig
  readonly rightPaneView?: 'inspector' | 'changes'
  readonly selectedFieldId: string | null
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly undoScopeKey?: string
}

interface RestorableAddOnLink {
  readonly addOnId: string
  readonly groupId: string
  readonly linkedFormChoice: {
    readonly fieldId: string
    readonly optionId: string
  }
}

interface DeletedFieldUndoSnapshot {
  readonly deletedField: RequestFormField
  readonly deletedIndex: number
  readonly deletedRawInputs: Readonly<Record<string, string>>
  readonly restoredLinks: readonly RestorableAddOnLink[]
  readonly scopeKey: string
}

function captureFieldRawInputs(
  rawInputs: RequestFormRawInputs,
  fieldId: string,
): Record<string, string> {
  const prefix = `${fieldId}:`
  const captured: Record<string, string> = {}
  for (const [key, value] of Object.entries(rawInputs)) {
    if (key.startsWith(prefix)) captured[key] = value
  }
  return captured
}

function captureFieldAddOnLinks(
  addOnGroups: readonly AuthorizedAddOnGroup[],
  fieldId: string,
): readonly RestorableAddOnLink[] {
  const links: RestorableAddOnLink[] = []
  for (const group of addOnGroups) {
    for (const option of group.options) {
      if (option.linkedFormChoice?.fieldId === fieldId) {
        links.push({
          addOnId: option.addOnId,
          groupId: group.groupId,
          linkedFormChoice: { ...option.linkedFormChoice },
        })
      }
    }
  }
  return links
}

function restoreDeletedFieldIntoDraft(
  currentAddOnGroups: readonly AuthorizedAddOnGroup[],
  currentConfig: ServiceRequestFormAuthoringConfig,
  snapshot: DeletedFieldUndoSnapshot,
): {
  readonly addOnGroups: readonly AuthorizedAddOnGroup[]
  readonly requestFormConfig: ServiceRequestFormAuthoringConfig
} {
  if (currentConfig.fields.some(f => f.fieldId === snapshot.deletedField.fieldId)) {
    return { addOnGroups: currentAddOnGroups, requestFormConfig: currentConfig }
  }

  // Only re-attach links whose target Add-on still exists, stays public, and is not claimed by another field
  const restorableByAddOn = new Map<string, RestorableAddOnLink>()
  for (const link of snapshot.restoredLinks) {
    const group = currentAddOnGroups.find(g => g.groupId === link.groupId)
    const option = group?.options.find(o => o.addOnId === link.addOnId)
    if (option && option.visibility === 'client_selectable' && !option.linkedFormChoice) {
      restorableByAddOn.set(link.addOnId, link)
    }
  }

  const clonedField = structuredClone(snapshot.deletedField)
  const restoredField: RequestFormField =
    clonedField.answerType === 'choice'
      ? {
          ...clonedField,
          options: clonedField.options.map(opt => {
            if (!opt.linkedAddOnId) return opt
            const matched = restorableByAddOn.get(opt.linkedAddOnId)
            if (matched && matched.linkedFormChoice.optionId === opt.optionId) {
              return opt
            }
            const { linkedAddOnId: _stale, ...rest } = opt
            return rest
          }),
        }
      : clonedField

  const insertAt = Math.min(Math.max(0, snapshot.deletedIndex), currentConfig.fields.length)
  const nextFields = [
    ...currentConfig.fields.slice(0, insertAt),
    restoredField,
    ...currentConfig.fields.slice(insertAt),
  ]

  const nextAddOnGroups =
    restorableByAddOn.size === 0
      ? currentAddOnGroups
      : currentAddOnGroups.map(group => ({
          ...group,
          options: group.options.map(option => {
            const link = restorableByAddOn.get(option.addOnId)
            if (!link || link.groupId !== group.groupId) return option
            return {
              ...option,
              linkedFormChoice: { ...link.linkedFormChoice },
            }
          }),
        }))

  return {
    addOnGroups: nextAddOnGroups,
    requestFormConfig: {
      fields: nextFields,
      schemaVersion: 2,
    },
  }
}

function findValidationMessage(
  issues: readonly ValidationIssue[],
  serverFieldErrors: Readonly<Record<string, string>>,
  fieldId: string,
  pointer?: string,
): string | undefined {
  const local = issues.find(issue => issue.fieldId === fieldId)
  if (local) return local.message
  if (pointer && serverFieldErrors[pointer]) return serverFieldErrors[pointer]
  return undefined
}

function formatAddOnOptionPriceSummary(
  basePriceAmount: number,
  currency: string,
  option: AuthorizedAddOnOption,
): string {
  const unit = resolveUnitAmountBigInt(basePriceAmount, option)
  const priceText = !unit.ok
    ? 'Harga perlu diperiksa'
    : unit.unitAmount === 0
      ? `Termasuk (${formatUiMoney({ amount: 0, currency })})`
      : `+${formatUiMoney({ amount: unit.unitAmount, currency })}`
  const daysText = option.additionalTurnaround.enabled
    ? `, +${option.additionalTurnaround.workingDaysPerUnit} hari kerja`
    : ''
  return `${priceText}${daysText}`
}

function omitOptionalKey<T extends object, K extends keyof T>(obj: T, key: K): Omit<T, K> {
  const { [key]: _removed, ...rest } = obj
  return rest
}

function hasAnyDefinedValue(obj: object | undefined): boolean {
  if (!obj) return false
  return Object.values(obj).some(val => val !== undefined)
}

function CoreSystemFieldsCard() {
  const [expanded, setExpanded] = useState(false)

  return (
    <Card className="bg-surface-work space-y-2.5" padding="sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-ink-primary text-sm font-bold">
            Field inti brief (di luar builder)
          </h2>
          <p className="text-ink-muted text-xs text-pretty">
            5 field sistem otomatis tampil pada setiap brief klien dan tidak dikelola di builder.
          </p>
        </div>
        <Button
          aria-expanded={expanded}
          size="sm"
          variant="outline"
          onClick={() => setExpanded(prev => !prev)}
          rightIcon={
            expanded ? (
              <ChevronUp aria-hidden="true" className="size-3.5" />
            ) : (
              <ChevronDown aria-hidden="true" className="size-3.5" />
            )
          }
        >
          {expanded ? 'Sembunyikan' : 'Lihat 5 field inti'}
        </Button>
      </div>

      {expanded ? (
        <ul className="border-border-subtle space-y-1.5 border-t pt-2.5 text-xs">
          {CORE_SYSTEM_BRIEF_FIELDS.map(item => (
            <li
              key={item.id}
              className="border-border-subtle bg-surface-card rounded-lg border px-3 py-2"
            >
              <p className="text-ink-primary font-semibold">{item.label}</p>
              <p className="text-ink-muted mt-0.5 text-pretty">{item.hint}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  )
}

function FileQuotaSummaryCard({ fields }: { readonly fields: readonly RequestFormField[] }) {
  const budget = computeFileUploadBudget(fields)

  return (
    <Card
      padding="sm"
      className={cn(
        'space-y-2 text-xs',
        budget.hasExcessRequiredFields
          ? 'border-feedback-danger-border bg-feedback-danger-bg'
          : budget.isOverConfiguredSlots
            ? 'border-feedback-warning-border bg-feedback-warning-bg'
            : 'border-brand-primary-border bg-brand-primary-soft',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Upload aria-hidden="true" className="text-brand-primary size-3.5 shrink-0" />
          <p className="text-ink-primary font-semibold">Kuota gabungan 5 file per brief</p>
        </div>
        <span className="text-ink-primary font-semibold tabular-nums">
          {budget.configuredSlots}/{MAX_TOTAL_BRIEF_FILES} slot
        </span>
      </div>

      <p className="text-ink-secondary tabular-nums">
        {budget.fileFieldCount} pertanyaan upload ({budget.requiredFileFieldCount} wajib), sisa{' '}
        {budget.generalRemaining} slot lampiran umum jika semua pertanyaan upload diisi penuh.
      </p>

      {budget.hasExcessRequiredFields ? (
        <p className="text-feedback-danger-fg font-medium text-pretty">
          Jumlah pertanyaan upload wajib ({budget.requiredFileFieldCount}/5) melebihi batas maksimal
          5 file per brief. Ubah sebagian menjadi opsional atau hapus pertanyaan upload.
        </p>
      ) : budget.isOverConfiguredSlots ? (
        <p className="text-feedback-warning-fg text-pretty">
          Total slot maksimal ({budget.configuredSlots} file) melebihi kuota gabungan 5 file.
          Konfigurasi tetap valid selama pertanyaan upload wajib maksimal 5, namun klien tetap
          dibatasi maksimal 5 file total saat mengirim brief.
        </p>
      ) : null}
    </Card>
  )
}

function RevisionImpactPanel({
  impact,
  persistedRevision,
}: {
  readonly impact: RevisionImpactSummary
  readonly persistedRevision: number | null
}) {
  if (persistedRevision === null) {
    return (
      <Card className="space-y-2 text-xs" padding="md">
        <h3 className="font-display text-ink-primary text-sm font-bold">
          Cek dampak perubahan revisi
        </h3>
        <p className="text-ink-secondary text-pretty">
          Layanan ini belum pernah disimpan ke server. Semua pertanyaan akan direkam sebagai revisi
          1 saat pertama kali disimpan.
        </p>
      </Card>
    )
  }

  return (
    <Card className="space-y-3 text-xs" padding="md">
      <div>
        <h3 className="font-display text-ink-primary text-sm font-bold">
          Cek dampak perubahan revisi (terhadap Revisi {persistedRevision})
        </h3>
        <p className="text-ink-muted mt-0.5 text-pretty">
          Urutan dan label tetap mempertahankan identitas stabil pertanyaan sehingga jawaban klien
          pada draf lama tetap aman selama batasan dan tipe tidak berubah.
        </p>
      </div>

      {!impact.hasChanges ? (
        <p className="border-border-subtle bg-surface-work text-ink-secondary rounded-lg border px-3 py-2.5">
          Belum ada perubahan pada form brief dibandingkan revisi tersimpan saat ini.
        </p>
      ) : (
        <div className="space-y-3">
          {impact.breaking.length > 0 ? (
            <div className="border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg space-y-1.5 rounded-xl border p-3">
              <p className="font-semibold">
                Perubahan berdampak pada draf brief berjalan ({impact.breaking.length})
              </p>
              <ul className="list-disc space-y-1 pl-4">
                {impact.breaking.map(item => (
                  <li key={`brk-${item.kind}-${item.message}`} className="text-pretty">
                    {item.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {impact.compatible.length > 0 ? (
            <div className="border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg space-y-1.5 rounded-xl border p-3">
              <p className="font-semibold">
                Perubahan kompatibel dengan draf berjalan ({impact.compatible.length})
              </p>
              <ul className="list-disc space-y-1 pl-4">
                {impact.compatible.map(item => (
                  <li key={`cmp-${item.kind}-${item.message}`} className="text-pretty">
                    {item.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </Card>
  )
}

function TextFieldConstraintsEditor({
  disabled,
  field,
  issues,
  onChangeRawInput,
  onUpdateField,
  rawInputs,
  serverFieldErrors,
}: {
  readonly disabled: boolean
  readonly field: TextRequestFormField
  readonly issues: readonly ValidationIssue[]
  readonly rawInputs: RequestFormRawInputs
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly onChangeRawInput: (key: string, raw: string | null) => void
  readonly onUpdateField: (next: TextRequestFormField) => void
}) {
  const minKey = makeRawInputKey(field.fieldId, 'minLength')
  const maxKey = makeRawInputKey(field.fieldId, 'maxLength')
  const minValue =
    rawInputs[minKey] !== undefined
      ? rawInputs[minKey]
      : field.constraints?.minLength !== undefined
        ? String(field.constraints.minLength)
        : ''
  const maxValue =
    rawInputs[maxKey] !== undefined
      ? rawInputs[maxKey]
      : field.constraints?.maxLength !== undefined
        ? String(field.constraints.maxLength)
        : ''

  function updateTextBound(prop: 'minLength' | 'maxLength', raw: string) {
    const key = makeRawInputKey(field.fieldId, prop)
    if (raw.trim() === '') {
      onChangeRawInput(key, null)
      const nextConstraints = field.constraints
        ? omitOptionalKey(field.constraints, prop)
        : undefined
      const base = omitOptionalKey(field, 'constraints')
      onUpdateField(
        hasAnyDefinedValue(nextConstraints) ? { ...base, constraints: nextConstraints } : base,
      )
      return
    }

    const parsed = parseStrictPositiveInt(raw)
    if (!parsed.ok || parsed.value > MAX_TEXT_CONSTRAINT_LENGTH) {
      onChangeRawInput(key, raw)
      return
    }

    onChangeRawInput(key, null)
    onUpdateField({
      ...field,
      constraints: {
        ...field.constraints,
        [prop]: parsed.value,
      },
    })
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <label
          className="text-ink-primary block text-sm font-medium"
          htmlFor={`rf-style-${field.fieldId}`}
        >
          Tampilan kolom teks
        </label>
        <select
          className="border-border-input bg-surface-card text-ink-primary focus-visible:outline-ring-focus min-h-10 w-full rounded-lg border px-3 text-sm focus-visible:outline-3 focus-visible:outline-offset-2 disabled:opacity-60"
          disabled={disabled}
          id={`rf-style-${field.fieldId}`}
          value={field.presentation.textStyle}
          onChange={event => {
            const nextStyle = event.target.value === 'long_text' ? 'long_text' : 'short_text'
            onUpdateField({
              ...field,
              presentation: {
                ...field.presentation,
                textStyle: nextStyle,
              },
            })
          }}
        >
          <option value="short_text">Teks singkat (1 baris)</option>
          <option value="long_text">Teks panjang (beberapa baris)</option>
        </select>
      </div>

      <TextInput
        disabled={disabled}
        error={findValidationMessage(issues, serverFieldErrors, `rf-placeholder-${field.fieldId}`)}
        id={`rf-placeholder-${field.fieldId}`}
        label="Contoh isian / placeholder (opsional)"
        value={field.presentation.placeholder ?? ''}
        onChange={event => {
          const val = event.target.value
          if (val === '') {
            onUpdateField({
              ...field,
              presentation: { textStyle: field.presentation.textStyle },
            })
            return
          }
          onUpdateField({
            ...field,
            presentation: { ...field.presentation, placeholder: val },
          })
        }}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={findValidationMessage(issues, serverFieldErrors, `rf-minlen-${field.fieldId}`)}
          id={`rf-minlen-${field.fieldId}`}
          inputMode="numeric"
          label="Panjang minimal karakter (opsional)"
          placeholder="1"
          type="text"
          value={minValue}
          onChange={event => updateTextBound('minLength', event.target.value)}
        />
        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={findValidationMessage(issues, serverFieldErrors, `rf-maxlen-${field.fieldId}`)}
          id={`rf-maxlen-${field.fieldId}`}
          inputMode="numeric"
          label="Panjang maksimal karakter (opsional)"
          placeholder="10000"
          type="text"
          value={maxValue}
          onChange={event => updateTextBound('maxLength', event.target.value)}
        />
      </div>
    </div>
  )
}

function NumberFieldConstraintsEditor({
  disabled,
  field,
  issues,
  onChangeRawInput,
  onUpdateField,
  rawInputs,
  serverFieldErrors,
}: {
  readonly disabled: boolean
  readonly field: NumberRequestFormField
  readonly issues: readonly ValidationIssue[]
  readonly rawInputs: RequestFormRawInputs
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly onChangeRawInput: (key: string, raw: string | null) => void
  readonly onUpdateField: (next: NumberRequestFormField) => void
}) {
  const minKey = makeRawInputKey(field.fieldId, 'min')
  const maxKey = makeRawInputKey(field.fieldId, 'max')
  const minValue =
    rawInputs[minKey] !== undefined
      ? rawInputs[minKey]
      : field.constraints?.min !== undefined
        ? String(field.constraints.min)
        : ''
  const maxValue =
    rawInputs[maxKey] !== undefined
      ? rawInputs[maxKey]
      : field.constraints?.max !== undefined
        ? String(field.constraints.max)
        : ''

  function updatePresentation(prop: 'placeholder' | 'unitLabel', val: string) {
    const current = field.presentation ?? {}
    const nextPres = val === '' ? omitOptionalKey(current, prop) : { ...current, [prop]: val }
    const base = omitOptionalKey(field, 'presentation')
    onUpdateField(hasAnyDefinedValue(nextPres) ? { ...base, presentation: nextPres } : base)
  }

  function updateBound(prop: 'min' | 'max', raw: string) {
    const key = makeRawInputKey(field.fieldId, prop)
    if (raw.trim() === '') {
      onChangeRawInput(key, null)
      const current = field.constraints ?? {}
      const nextC = omitOptionalKey(current, prop)
      const base = omitOptionalKey(field, 'constraints')
      onUpdateField(hasAnyDefinedValue(nextC) ? { ...base, constraints: nextC } : base)
      return
    }

    const parsed = parseStrictFiniteNumber(raw)
    if (!parsed.ok) {
      onChangeRawInput(key, raw)
      return
    }

    onChangeRawInput(key, String(parsed.value) === raw ? null : raw)
    onUpdateField({
      ...field,
      constraints: {
        ...field.constraints,
        [prop]: parsed.value,
      },
    })
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextInput
          disabled={disabled}
          id={`rf-placeholder-${field.fieldId}`}
          label="Contoh angka / placeholder (opsional)"
          value={field.presentation?.placeholder ?? ''}
          onChange={event => updatePresentation('placeholder', event.target.value)}
          error={findValidationMessage(
            issues,
            serverFieldErrors,
            `rf-placeholder-${field.fieldId}`,
          )}
        />
        <TextInput
          disabled={disabled}
          error={findValidationMessage(issues, serverFieldErrors, `rf-unit-${field.fieldId}`)}
          id={`rf-unit-${field.fieldId}`}
          label="Satuan angka (opsional)"
          placeholder="Contoh: lembar, halaman, poster"
          value={field.presentation?.unitLabel ?? ''}
          onChange={event => updatePresentation('unitLabel', event.target.value)}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={findValidationMessage(issues, serverFieldErrors, `rf-num-min-${field.fieldId}`)}
          id={`rf-num-min-${field.fieldId}`}
          inputMode="decimal"
          label="Nilai minimal (opsional)"
          type="text"
          value={minValue}
          onChange={event => updateBound('min', event.target.value)}
        />
        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={findValidationMessage(issues, serverFieldErrors, `rf-num-max-${field.fieldId}`)}
          id={`rf-num-max-${field.fieldId}`}
          inputMode="decimal"
          label="Nilai maksimal (opsional)"
          type="text"
          value={maxValue}
          onChange={event => updateBound('max', event.target.value)}
        />
      </div>

      <Checkbox
        checked={field.constraints?.integerOnly === true}
        disabled={disabled}
        id={`rf-num-int-${field.fieldId}`}
        label="Hanya terima bilangan bulat"
        onCheckedChange={checked =>
          onUpdateField({
            ...field,
            constraints: {
              ...field.constraints,
              integerOnly: Boolean(checked),
            },
          })
        }
      />
    </div>
  )
}

function DateFieldConstraintsEditor({
  disabled,
  field,
  issues,
  onChangeRawInput,
  onUpdateField,
  rawInputs,
  serverFieldErrors,
}: {
  readonly disabled: boolean
  readonly field: DateRequestFormField
  readonly issues: readonly ValidationIssue[]
  readonly rawInputs: RequestFormRawInputs
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly onChangeRawInput: (key: string, raw: string | null) => void
  readonly onUpdateField: (next: DateRequestFormField) => void
}) {
  const minKey = makeRawInputKey(field.fieldId, 'minDate')
  const maxKey = makeRawInputKey(field.fieldId, 'maxDate')
  const minValue =
    rawInputs[minKey] !== undefined ? rawInputs[minKey] : (field.constraints?.minDate ?? '')
  const maxValue =
    rawInputs[maxKey] !== undefined ? rawInputs[maxKey] : (field.constraints?.maxDate ?? '')

  function updateDateBound(prop: 'minDate' | 'maxDate', raw: string) {
    const key = makeRawInputKey(field.fieldId, prop)
    const trimmed = raw.trim()
    if (trimmed === '') {
      onChangeRawInput(key, null)
      const current = field.constraints ?? {}
      const nextC = omitOptionalKey(current, prop)
      const base = omitOptionalKey(field, 'constraints')
      onUpdateField(hasAnyDefinedValue(nextC) ? { ...base, constraints: nextC } : base)
      return
    }
    if (!isValidCalendarDate(trimmed)) {
      onChangeRawInput(key, raw)
      return
    }
    onChangeRawInput(key, null)
    onUpdateField({
      ...field,
      constraints: {
        ...field.constraints,
        [prop]: trimmed,
      },
    })
  }

  return (
    <div className="space-y-3">
      <TextInput
        disabled={disabled}
        error={findValidationMessage(issues, serverFieldErrors, `rf-placeholder-${field.fieldId}`)}
        id={`rf-placeholder-${field.fieldId}`}
        label="Contoh format / placeholder (opsional)"
        value={field.presentation?.placeholder ?? ''}
        onChange={event => {
          const val = event.target.value
          const base = omitOptionalKey(field, 'presentation')
          onUpdateField(val === '' ? base : { ...base, presentation: { placeholder: val } })
        }}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={findValidationMessage(issues, serverFieldErrors, `rf-date-min-${field.fieldId}`)}
          id={`rf-date-min-${field.fieldId}`}
          label="Tanggal paling awal (opsional)"
          placeholder="YYYY-MM-DD"
          type="text"
          value={minValue}
          onChange={event => updateDateBound('minDate', event.target.value)}
        />
        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={findValidationMessage(issues, serverFieldErrors, `rf-date-max-${field.fieldId}`)}
          id={`rf-date-max-${field.fieldId}`}
          label="Tanggal paling akhir (opsional)"
          placeholder="YYYY-MM-DD"
          type="text"
          value={maxValue}
          onChange={event => updateDateBound('maxDate', event.target.value)}
        />
      </div>
    </div>
  )
}

function FilesFieldConstraintsEditor({
  disabled,
  field,
  issues,
  onChangeRawInput,
  onUpdateField,
  rawInputs,
  serverFieldErrors,
}: {
  readonly disabled: boolean
  readonly field: FilesRequestFormField
  readonly issues: readonly ValidationIssue[]
  readonly rawInputs: RequestFormRawInputs
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly onChangeRawInput: (key: string, raw: string | null) => void
  readonly onUpdateField: (next: FilesRequestFormField) => void
}) {
  const maxFilesKey = makeRawInputKey(field.fieldId, 'maxFiles')
  const maxSizeKey = makeRawInputKey(field.fieldId, 'maxSizeBytes')
  const maxFilesValue =
    rawInputs[maxFilesKey] !== undefined
      ? rawInputs[maxFilesKey]
      : String(field.constraints.maxFiles)
  const maxSizeValue =
    rawInputs[maxSizeKey] !== undefined
      ? rawInputs[maxSizeKey]
      : String(field.constraints.maxSizeBytes)
  const mimeError = findValidationMessage(
    issues,
    serverFieldErrors,
    `rf-files-mime-${field.fieldId}`,
  )

  function handleMaxFilesChange(raw: string) {
    const parsed = parseStrictPositiveInt(raw)
    if (!parsed.ok || parsed.value > MAX_TOTAL_BRIEF_FILES) {
      onChangeRawInput(maxFilesKey, raw)
      return
    }
    onChangeRawInput(maxFilesKey, null)
    onUpdateField({
      ...field,
      constraints: {
        ...field.constraints,
        maxFiles: parsed.value,
      },
    })
  }

  function handleMaxSizeChange(raw: string) {
    const parsed = parseStrictPositiveInt(raw)
    if (!parsed.ok || parsed.value > MAX_FILE_SIZE_BYTES) {
      onChangeRawInput(maxSizeKey, raw)
      return
    }
    onChangeRawInput(maxSizeKey, null)
    onUpdateField({
      ...field,
      constraints: {
        ...field.constraints,
        maxSizeBytes: parsed.value,
      },
    })
  }

  function handleToggleMime(mime: RequestFormAttachmentContentType, checked: boolean) {
    const current = field.constraints.allowedContentTypes
    const next = checked
      ? ALLOWED_ATTACHMENT_CONTENT_TYPES.filter(item => item === mime || current.includes(item))
      : current.filter(item => item !== mime)
    onUpdateField({
      ...field,
      constraints: {
        ...field.constraints,
        allowedContentTypes: next,
      },
    })
  }

  return (
    <div className="space-y-3">
      <TextInput
        disabled={disabled}
        error={findValidationMessage(issues, serverFieldErrors, `rf-helptext-${field.fieldId}`)}
        id={`rf-helptext-${field.fieldId}`}
        label="Teks petunjuk upload (opsional)"
        value={field.presentation?.helpText ?? ''}
        onChange={event => {
          const val = event.target.value
          const base = omitOptionalKey(field, 'presentation')
          onUpdateField(val === '' ? base : { ...base, presentation: { helpText: val } })
        }}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={findValidationMessage(issues, serverFieldErrors, `rf-files-max-${field.fieldId}`)}
          id={`rf-files-max-${field.fieldId}`}
          inputMode="numeric"
          label="Maksimal jumlah file (1 sampai 5)"
          type="text"
          value={maxFilesValue}
          onChange={event => handleMaxFilesChange(event.target.value)}
        />
        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={findValidationMessage(issues, serverFieldErrors, `rf-files-size-${field.fieldId}`)}
          hint="Batas maksimal sistem: 10.000.000 byte (10 MB)."
          id={`rf-files-size-${field.fieldId}`}
          inputMode="numeric"
          label="Ukuran maksimal per file (byte)"
          type="text"
          value={maxSizeValue}
          onChange={event => handleMaxSizeChange(event.target.value)}
        />
      </div>

      <fieldset
        aria-describedby={mimeError ? `rf-files-mime-err-${field.fieldId}` : undefined}
        className="space-y-2"
        id={`rf-files-mime-${field.fieldId}`}
        tabIndex={-1}
      >
        <legend className="text-ink-primary text-sm font-medium">Format file yang diizinkan</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {ALLOWED_ATTACHMENT_CONTENT_TYPES.map(mime => (
            <Checkbox
              key={mime}
              checked={field.constraints.allowedContentTypes.includes(mime)}
              disabled={disabled}
              id={`rf-mime-${field.fieldId}-${mime.replace('/', '-')}`}
              label={ATTACHMENT_TYPE_LABELS[mime]}
              onCheckedChange={checked => handleToggleMime(mime, Boolean(checked))}
            />
          ))}
        </div>
        {mimeError ? (
          <p
            className="text-feedback-danger-fg text-xs font-medium"
            id={`rf-files-mime-err-${field.fieldId}`}
            role="alert"
          >
            {mimeError}
          </p>
        ) : null}
      </fieldset>
    </div>
  )
}

function ChoiceOptionLinkFeedback({
  basePriceAmount,
  currency,
  disabled,
  linkError,
  linkStatus,
  onLinkAddOn,
  option,
  fieldId,
}: {
  readonly basePriceAmount: number
  readonly currency: string
  readonly disabled: boolean
  readonly fieldId: string
  readonly linkError: string | undefined
  readonly linkStatus: ReturnType<typeof inspectChoiceOptionLinkStatus>
  readonly option: RequestFormChoiceOption
  readonly onLinkAddOn: (optionId: string, addOnId: string | null, move?: boolean) => void
}) {
  if (linkStatus.status === 'valid' && linkStatus.targetOption) {
    return (
      <p className="text-brand-primary text-xs font-medium tabular-nums">
        Terhubung ke add-on publik: {linkStatus.targetOption.label} (
        {formatAddOnOptionPriceSummary(basePriceAmount, currency, linkStatus.targetOption)}). Akan
        dihitung tepat 1 kali di pratinjau klien.
      </p>
    )
  }

  if (linkStatus.status === 'stale_or_private') {
    return (
      <div className="text-feedback-danger-fg space-y-1.5 text-xs">
        <p className="font-medium">
          Tautan add-on ini sudah tidak tersedia atau berstatus khusus Quote. Lepas tautan sebelum
          menyimpan.
        </p>
        <Button
          disabled={disabled}
          size="sm"
          variant="outline"
          onClick={() => onLinkAddOn(option.optionId, null)}
        >
          Lepas tautan
        </Button>
      </div>
    )
  }

  if (linkStatus.status === 'duplicate') {
    return (
      <div className="text-feedback-danger-fg space-y-1.5 text-xs">
        <p className="font-medium">
          Add-on ini bentrok karena juga terhubung ke pilihan lain (
          {linkStatus.duplicateWith?.fieldLabel}, {linkStatus.duplicateWith?.optionLabel}).
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={disabled}
            size="sm"
            variant="outline"
            onClick={() => onLinkAddOn(option.optionId, null)}
          >
            Lepas di pilihan ini
          </Button>
          {option.linkedAddOnId && linkStatus.targetOption?.visibility === 'client_selectable' ? (
            <Button
              disabled={disabled}
              size="sm"
              variant="outline"
              onClick={() => onLinkAddOn(option.optionId, option.linkedAddOnId!, true)}
            >
              Pindahkan tautan ke pilihan ini
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  if (linkStatus.status === 'mismatched') {
    return (
      <div className="text-feedback-danger-fg space-y-1.5 text-xs">
        <p className="font-medium">Tautan dua arah dengan pengaturan add-on belum sinkron.</p>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={disabled}
            size="sm"
            variant="outline"
            onClick={() => onLinkAddOn(option.optionId, null)}
          >
            Lepas tautan
          </Button>
          {option.linkedAddOnId ? (
            <Button
              disabled={disabled}
              size="sm"
              variant="outline"
              onClick={() => onLinkAddOn(option.optionId, option.linkedAddOnId!, true)}
            >
              Sinkronkan ke pilihan ini
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  if (linkError) {
    return (
      <p
        className="text-feedback-danger-fg text-xs font-medium"
        id={`rf-opt-link-err-${fieldId}-${option.optionId}`}
        role="alert"
      >
        {linkError}
      </p>
    )
  }

  return null
}

function ChoiceOptionEditorRow({
  addOnGroups,
  allFields,
  basePriceAmount,
  canDelete,
  currency,
  disabled,
  fieldId,
  issues,
  linkedUsageByAddOnId,
  onLinkAddOn,
  onRemoveOption,
  onUpdateOption,
  opt,
  optIndex,
  publicAddOnChoices,
  serverFieldErrors,
}: {
  readonly addOnGroups: readonly AuthorizedAddOnGroup[]
  readonly allFields: readonly RequestFormField[]
  readonly basePriceAmount: number
  readonly canDelete: boolean
  readonly currency: string
  readonly disabled: boolean
  readonly fieldId: string
  readonly issues: readonly ValidationIssue[]
  readonly opt: RequestFormChoiceOption
  readonly optIndex: number
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly onLinkAddOn: (
    optionId: string,
    addOnId: string | null,
    moveFromExisting?: boolean,
  ) => void
  readonly onRemoveOption: (optionId: string) => void
  readonly onUpdateOption: (
    optionId: string,
    updater: (opt: RequestFormChoiceOption) => RequestFormChoiceOption,
  ) => void
  readonly linkedUsageByAddOnId: ReadonlyMap<
    string,
    {
      readonly fieldId: string
      readonly fieldLabel: string
      readonly optionId: string
      readonly optionLabel: string
    }
  >
  readonly publicAddOnChoices: readonly {
    readonly addOnId: string
    readonly groupLabel: string
    readonly option: AuthorizedAddOnOption
  }[]
}) {
  const linkStatus = inspectChoiceOptionLinkStatus(addOnGroups, allFields, fieldId, opt)
  const linkError = findValidationMessage(
    issues,
    serverFieldErrors,
    `rf-opt-link-${fieldId}-${opt.optionId}`,
  )
  const hasBrokenLink =
    linkStatus.status === 'stale_or_private' ||
    linkStatus.status === 'duplicate' ||
    linkStatus.status === 'mismatched'

  return (
    <div
      className={cn(
        'space-y-2.5 rounded-xl border p-3',
        hasBrokenLink
          ? 'border-feedback-danger-border bg-feedback-danger-bg'
          : 'border-border-subtle bg-surface-work',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-2">
          <TextInput
            disabled={disabled}
            id={`rf-opt-label-${fieldId}-${opt.optionId}`}
            label={`Label pilihan ${optIndex + 1}`}
            value={opt.label}
            onChange={event =>
              onUpdateOption(opt.optionId, cur => ({ ...cur, label: event.target.value }))
            }
            error={findValidationMessage(
              issues,
              serverFieldErrors,
              `rf-opt-label-${fieldId}-${opt.optionId}`,
            )}
          />
          <TextInput
            disabled={disabled}
            id={`rf-opt-desc-${fieldId}-${opt.optionId}`}
            label={`Keterangan pilihan ${optIndex + 1} (opsional)`}
            value={opt.description ?? ''}
            onChange={event => {
              const val = event.target.value
              onUpdateOption(opt.optionId, cur =>
                val === '' ? omitOptionalKey(cur, 'description') : { ...cur, description: val },
              )
            }}
            error={findValidationMessage(
              issues,
              serverFieldErrors,
              `rf-opt-desc-${fieldId}-${opt.optionId}`,
            )}
          />
        </div>
        <Button
          aria-label={`Hapus pilihan ${opt.label || `ke-${optIndex + 1}`}`}
          className="mt-6 min-h-9 min-w-9 px-2"
          disabled={disabled || !canDelete}
          size="sm"
          variant="outline"
          onClick={() => onRemoveOption(opt.optionId)}
        >
          <Trash2 aria-hidden="true" className="size-4" />
        </Button>
      </div>

      <div className="space-y-1.5">
        <label
          className="text-ink-primary flex items-center gap-1.5 text-xs font-medium"
          htmlFor={`rf-opt-link-${fieldId}-${opt.optionId}`}
        >
          <Link2 aria-hidden="true" className="text-brand-primary size-3.5 shrink-0" />
          <span>Tautkan ke add-on publik (opsional)</span>
        </label>
        <select
          aria-describedby={linkError ? `rf-opt-link-err-${fieldId}-${opt.optionId}` : undefined}
          aria-invalid={Boolean(linkError) || hasBrokenLink}
          disabled={disabled}
          id={`rf-opt-link-${fieldId}-${opt.optionId}`}
          value={opt.linkedAddOnId ?? ''}
          onChange={event => {
            const nextAddOnId = event.target.value || null
            if (!nextAddOnId) {
              onLinkAddOn(opt.optionId, null)
              return
            }
            const usedBy = linkedUsageByAddOnId.get(nextAddOnId)
            const usedElsewhere =
              usedBy && (usedBy.fieldId !== fieldId || usedBy.optionId !== opt.optionId)
            onLinkAddOn(opt.optionId, nextAddOnId, Boolean(usedElsewhere))
          }}
          className={cn(
            'bg-surface-card text-ink-primary focus-visible:outline-ring-focus min-h-9 w-full rounded-lg border px-2.5 text-xs focus-visible:outline-3 focus-visible:outline-offset-2 disabled:opacity-60',
            linkError || hasBrokenLink ? 'border-feedback-danger-border' : 'border-border-input',
          )}
        >
          <option value="">Tidak ditautkan ke add-on</option>
          {hasBrokenLink && opt.linkedAddOnId ? (
            <option value={opt.linkedAddOnId}>
              Tautan tidak tersedia atau khusus Quote (perlu diperbaiki)
            </option>
          ) : null}
          {publicAddOnChoices.map(entry => {
            const usedBy = linkedUsageByAddOnId.get(entry.addOnId)
            const usedElsewhere =
              usedBy && (usedBy.fieldId !== fieldId || usedBy.optionId !== opt.optionId)
            const summary = formatAddOnOptionPriceSummary(basePriceAmount, currency, entry.option)
            return (
              <option key={entry.addOnId} value={entry.addOnId}>
                {entry.groupLabel}: {entry.option.label} ({summary})
                {usedElsewhere
                  ? ` (pindahkan dari ${usedBy.fieldLabel}, ${usedBy.optionLabel})`
                  : ''}
              </option>
            )
          })}
        </select>

        <ChoiceOptionLinkFeedback
          basePriceAmount={basePriceAmount}
          currency={currency}
          disabled={disabled}
          fieldId={fieldId}
          linkError={linkError}
          linkStatus={linkStatus}
          option={opt}
          onLinkAddOn={onLinkAddOn}
        />
      </div>
    </div>
  )
}

function ChoiceFieldEditor({
  addOnGroups,
  allFields,
  basePriceAmount,
  currency,
  disabled,
  field,
  issues,
  onChangeRawInput,
  onLinkAddOn,
  onRemoveOption,
  onUpdateField,
  rawInputs,
  serverFieldErrors,
}: {
  readonly addOnGroups: readonly AuthorizedAddOnGroup[]
  readonly allFields: readonly RequestFormField[]
  readonly basePriceAmount: number
  readonly currency: string
  readonly disabled: boolean
  readonly field: SingleChoiceRequestFormField | MultipleChoiceRequestFormField
  readonly issues: readonly ValidationIssue[]
  readonly rawInputs: RequestFormRawInputs
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly onChangeRawInput: (key: string, raw: string | null) => void
  readonly onLinkAddOn: (
    optionId: string,
    addOnId: string | null,
    moveFromExisting?: boolean,
  ) => void
  readonly onRemoveOption: (optionId: string) => void
  readonly onUpdateField: (
    next: SingleChoiceRequestFormField | MultipleChoiceRequestFormField,
  ) => void
}) {
  // Collect public client_selectable Add-ons only (quote_only is strictly excluded as link target)
  const publicAddOnChoices = useMemo(() => {
    const items: Array<{
      readonly addOnId: string
      readonly groupLabel: string
      readonly option: AuthorizedAddOnOption
    }> = []
    for (const group of addOnGroups) {
      for (const opt of group.options) {
        if (opt.visibility === 'client_selectable') {
          items.push({ addOnId: opt.addOnId, groupLabel: group.label, option: opt })
        }
      }
    }
    return items
  }, [addOnGroups])

  const linkedUsageByAddOnId = useMemo(() => {
    const map = new Map<
      string,
      {
        readonly fieldId: string
        readonly fieldLabel: string
        readonly optionId: string
        readonly optionLabel: string
      }
    >()
    for (const f of allFields) {
      if (f.answerType !== 'choice') continue
      for (const opt of f.options) {
        if (opt.linkedAddOnId && !map.has(opt.linkedAddOnId)) {
          map.set(opt.linkedAddOnId, {
            fieldId: f.fieldId,
            fieldLabel: f.label,
            optionId: opt.optionId,
            optionLabel: opt.label,
          })
        }
      }
    }
    return map
  }, [allFields])

  function updateOption(
    optionId: string,
    updater: (opt: RequestFormChoiceOption) => RequestFormChoiceOption,
  ) {
    onUpdateField({
      ...field,
      options: field.options.map(opt => (opt.optionId === optionId ? updater(opt) : opt)),
    })
  }

  function handleAddOption() {
    onUpdateField({
      ...field,
      options: [
        ...field.options,
        {
          label: `Pilihan ${field.options.length + 1}`,
          optionId: createBlockUuid(),
        },
      ],
    })
  }

  function handleSwitchSelectionMode(nextMode: 'single' | 'multiple') {
    if (nextMode === field.selectionMode) return
    onChangeRawInput(makeRawInputKey(field.fieldId, 'minSelections'), null)
    onChangeRawInput(makeRawInputKey(field.fieldId, 'maxSelections'), null)
    const shared = {
      answerType: 'choice' as const,
      fieldId: field.fieldId,
      label: field.label,
      options: field.options,
      required: field.required,
      ...(field.description !== undefined ? { description: field.description } : {}),
      ...(field.presentation?.helpText !== undefined
        ? { presentation: { helpText: field.presentation.helpText } }
        : {}),
    }
    const next: SingleChoiceRequestFormField | MultipleChoiceRequestFormField =
      nextMode === 'single'
        ? { ...shared, selectionMode: 'single' }
        : { ...shared, selectionMode: 'multiple' }
    onUpdateField(next)
  }

  function updateMultiSelectionBound(prop: 'minSelections' | 'maxSelections', raw: string) {
    if (field.selectionMode !== 'multiple') return
    const key = makeRawInputKey(field.fieldId, prop)
    if (raw.trim() === '') {
      onChangeRawInput(key, null)
      const current = field.constraints ?? {}
      const nextC = omitOptionalKey(current, prop)
      const base = omitOptionalKey(field, 'constraints')
      onUpdateField(hasAnyDefinedValue(nextC) ? { ...base, constraints: nextC } : base)
      return
    }
    const parsed = parseStrictPositiveInt(raw)
    if (!parsed.ok || parsed.value > MAX_CHOICE_SELECTIONS) {
      onChangeRawInput(key, raw)
      return
    }
    onChangeRawInput(key, null)
    onUpdateField({
      ...field,
      constraints: {
        ...field.constraints,
        [prop]: parsed.value,
      },
    })
  }

  const minSelKey = makeRawInputKey(field.fieldId, 'minSelections')
  const maxSelKey = makeRawInputKey(field.fieldId, 'maxSelections')
  const minSelVal =
    field.selectionMode === 'multiple'
      ? rawInputs[minSelKey] !== undefined
        ? rawInputs[minSelKey]
        : field.constraints?.minSelections !== undefined
          ? String(field.constraints.minSelections)
          : ''
      : ''
  const maxSelVal =
    field.selectionMode === 'multiple'
      ? rawInputs[maxSelKey] !== undefined
        ? rawInputs[maxSelKey]
        : field.constraints?.maxSelections !== undefined
          ? String(field.constraints.maxSelections)
          : ''
      : ''

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            className="text-ink-primary block text-sm font-medium"
            htmlFor={`rf-selmode-${field.fieldId}`}
          >
            Mode pilihan
          </label>
          <select
            className="border-border-input bg-surface-card text-ink-primary focus-visible:outline-ring-focus min-h-10 w-full rounded-lg border px-3 text-sm focus-visible:outline-3 focus-visible:outline-offset-2 disabled:opacity-60"
            disabled={disabled}
            id={`rf-selmode-${field.fieldId}`}
            value={field.selectionMode}
            onChange={event =>
              handleSwitchSelectionMode(event.target.value === 'multiple' ? 'multiple' : 'single')
            }
          >
            <option value="single">Pilihan tunggal (pilih 1)</option>
            <option value="multiple">Pilihan ganda (boleh lebih dari 1)</option>
          </select>
        </div>

        <TextInput
          disabled={disabled}
          error={findValidationMessage(issues, serverFieldErrors, `rf-helptext-${field.fieldId}`)}
          id={`rf-helptext-${field.fieldId}`}
          label="Petunjuk singkat pilihan (opsional)"
          value={field.presentation?.helpText ?? ''}
          onChange={event => {
            const val = event.target.value
            if (field.selectionMode === 'single') {
              const cur = field.presentation ?? {}
              const nextPres =
                val === '' ? omitOptionalKey(cur, 'helpText') : { ...cur, helpText: val }
              const base = omitOptionalKey(field, 'presentation')
              onUpdateField(
                hasAnyDefinedValue(nextPres) ? { ...base, presentation: nextPres } : base,
              )
            } else {
              const base = omitOptionalKey(field, 'presentation')
              onUpdateField(val === '' ? base : { ...base, presentation: { helpText: val } })
            }
          }}
        />
      </div>

      {field.selectionMode === 'single' ? (
        <TextInput
          disabled={disabled}
          id={`rf-placeholder-${field.fieldId}`}
          label="Placeholder daftar pilih (opsional)"
          value={field.presentation?.placeholder ?? ''}
          onChange={event => {
            const val = event.target.value
            const cur = field.presentation ?? {}
            const nextPres =
              val === '' ? omitOptionalKey(cur, 'placeholder') : { ...cur, placeholder: val }
            const base = omitOptionalKey(field, 'presentation')
            onUpdateField(hasAnyDefinedValue(nextPres) ? { ...base, presentation: nextPres } : base)
          }}
          error={findValidationMessage(
            issues,
            serverFieldErrors,
            `rf-placeholder-${field.fieldId}`,
          )}
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextInput
            className="tabular-nums"
            disabled={disabled}
            error={findValidationMessage(issues, serverFieldErrors, `rf-minsel-${field.fieldId}`)}
            id={`rf-minsel-${field.fieldId}`}
            inputMode="numeric"
            label="Minimal pilihan (opsional)"
            placeholder="1"
            type="text"
            value={minSelVal}
            onChange={event => updateMultiSelectionBound('minSelections', event.target.value)}
          />
          <TextInput
            className="tabular-nums"
            disabled={disabled}
            error={findValidationMessage(issues, serverFieldErrors, `rf-maxsel-${field.fieldId}`)}
            id={`rf-maxsel-${field.fieldId}`}
            inputMode="numeric"
            label="Maksimal pilihan (opsional)"
            placeholder={String(field.options.length)}
            type="text"
            value={maxSelVal}
            onChange={event => updateMultiSelectionBound('maxSelections', event.target.value)}
          />
        </div>
      )}

      <div className="border-border-subtle space-y-3 border-t pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-ink-primary text-sm font-semibold">
              Daftar pilihan ({field.options.length})
            </h4>
            <p className="text-ink-muted text-xs text-pretty">
              Tautkan pilihan ke add-on publik lewat identitas stabil tanpa menyalin harga.
            </p>
          </div>
          <Button
            disabled={disabled}
            leftIcon={<Plus aria-hidden="true" className="size-3.5" />}
            size="sm"
            variant="outline"
            onClick={handleAddOption}
          >
            Tambah pilihan
          </Button>
        </div>

        <div className="space-y-3">
          {field.options.map((opt, optIndex) => (
            <ChoiceOptionEditorRow
              key={opt.optionId}
              addOnGroups={addOnGroups}
              allFields={allFields}
              basePriceAmount={basePriceAmount}
              canDelete={field.options.length > 1}
              currency={currency}
              disabled={disabled}
              fieldId={field.fieldId}
              issues={issues}
              linkedUsageByAddOnId={linkedUsageByAddOnId}
              opt={opt}
              optIndex={optIndex}
              publicAddOnChoices={publicAddOnChoices}
              serverFieldErrors={serverFieldErrors}
              onLinkAddOn={onLinkAddOn}
              onRemoveOption={onRemoveOption}
              onUpdateOption={updateOption}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

function FieldListItem({
  disabled,
  field,
  hasError,
  index,
  isSelected,
  onDelete,
  onMove,
  onSelect,
  totalFields,
}: {
  readonly disabled: boolean
  readonly field: RequestFormField
  readonly hasError: boolean
  readonly index: number
  readonly isSelected: boolean
  readonly totalFields: number
  readonly onDelete: (field: RequestFormField) => void
  readonly onMove: (fromIndex: number, toIndex: number, direction: 'up' | 'down') => void
  readonly onSelect: (fieldId: string) => void
}) {
  const variant = getFieldVariant(field)
  const linkedCount =
    field.answerType === 'choice' ? field.options.filter(o => Boolean(o.linkedAddOnId)).length : 0

  return (
    <li
      className={cn(
        'rounded-xl border p-2.5 transition-colors duration-150',
        hasError
          ? 'border-feedback-danger-border bg-feedback-danger-bg'
          : isSelected
            ? 'border-brand-primary bg-brand-primary-soft'
            : 'border-border-subtle bg-surface-card hover:bg-surface-hover',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <button
          aria-current={isSelected ? 'true' : undefined}
          className="focus-visible:outline-ring-focus min-w-0 flex-1 cursor-pointer rounded-md text-left focus-visible:outline-3 focus-visible:outline-offset-2"
          type="button"
          onClick={() => onSelect(field.fieldId)}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-ink-muted text-[11px] font-semibold tabular-nums">
              {String(index + 1).padStart(2, '0')}
            </span>{' '}
            <span className="text-ink-primary truncate text-sm font-semibold">
              {field.label.trim() || 'Pertanyaan tanpa label'}
            </span>
          </div>
          <div className="text-ink-secondary mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="border-border-subtle bg-surface-card rounded-full border px-2 py-0.5 font-medium">
              {FIELD_TYPE_LABELS[variant]}
            </span>
            <span>{field.required ? 'Wajib' : 'Opsional'}</span>
            {linkedCount > 0 ? (
              <span className="text-brand-primary font-medium">{linkedCount} tautan add-on</span>
            ) : null}
            {hasError ? (
              <span className="text-feedback-danger-fg inline-flex items-center gap-0.5 font-semibold">
                <AlertTriangle aria-hidden="true" className="size-3" />
                Perlu diperbaiki
              </span>
            ) : null}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            aria-label={`Naikkan urutan ${field.label || `pertanyaan ${index + 1}`}`}
            className="min-h-8 min-w-8 px-1.5"
            disabled={disabled || index === 0}
            id={`rf-move-up-${field.fieldId}`}
            size="sm"
            variant="outline"
            onClick={() => onMove(index, index - 1, 'up')}
          >
            <ArrowUp aria-hidden="true" className="size-3.5" />
          </Button>
          <Button
            aria-label={`Turunkan urutan ${field.label || `pertanyaan ${index + 1}`}`}
            className="min-h-8 min-w-8 px-1.5"
            disabled={disabled || index === totalFields - 1}
            id={`rf-move-down-${field.fieldId}`}
            size="sm"
            variant="outline"
            onClick={() => onMove(index, index + 1, 'down')}
          >
            <ArrowDown aria-hidden="true" className="size-3.5" />
          </Button>
          <Button
            aria-label={`Hapus ${field.label || `pertanyaan ${index + 1}`}`}
            className="min-h-8 min-w-8 px-1.5"
            disabled={disabled}
            size="sm"
            variant="outline"
            onClick={() => onDelete(field)}
          >
            <Trash2 aria-hidden="true" className="size-3.5" />
          </Button>
        </div>
      </div>
    </li>
  )
}

function SelectedFieldInspectorCard({
  activeField,
  activeFieldIndex,
  addOnGroups,
  allFields,
  basePriceAmount,
  currency,
  disabled,
  issues,
  onChangeRawInput,
  onLinkAddOn,
  onRemoveOption,
  onUpdateField,
  rawInputs,
  serverFieldErrors,
}: {
  readonly activeField: RequestFormField
  readonly activeFieldIndex: number
  readonly addOnGroups: readonly AuthorizedAddOnGroup[]
  readonly allFields: readonly RequestFormField[]
  readonly basePriceAmount: number
  readonly currency: string
  readonly disabled: boolean
  readonly issues: readonly ValidationIssue[]
  readonly rawInputs: RequestFormRawInputs
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly onChangeRawInput: (key: string, raw: string | null) => void
  readonly onLinkAddOn: (
    fieldId: string,
    optionId: string,
    addOnId: string | null,
    move?: boolean,
  ) => void
  readonly onRemoveOption: (fieldId: string, optionId: string) => void
  readonly onUpdateField: (next: RequestFormField) => void
}) {
  const requiredError = findValidationMessage(
    issues,
    serverFieldErrors,
    `rf-required-${activeField.fieldId}`,
  )

  return (
    <Card className="space-y-4" padding="md">
      <div className="border-border-subtle flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div className="min-w-0">
          <p className="text-ink-muted text-xs font-medium tabular-nums">
            Pertanyaan {String(activeFieldIndex + 1).padStart(2, '0')} (
            {FIELD_TYPE_LABELS[getFieldVariant(activeField)]})
          </p>
          <h3 className="font-display text-ink-primary truncate text-base font-bold">
            {activeField.label.trim() || 'Pertanyaan tanpa label'}
          </h3>
        </div>
        <span className="border-border-subtle bg-surface-subtle text-ink-secondary inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium">
          {activeField.required ? 'Wajib diisi' : 'Opsional'}
        </span>
      </div>

      <div className="space-y-3">
        <TextInput
          disabled={disabled}
          id={`rf-label-${activeField.fieldId}`}
          label="Label pertanyaan"
          value={activeField.label}
          onChange={event =>
            onUpdateField({
              ...activeField,
              label: event.target.value,
            })
          }
          error={findValidationMessage(
            issues,
            serverFieldErrors,
            `rf-label-${activeField.fieldId}`,
          )}
        />

        <Textarea
          disabled={disabled}
          error={findValidationMessage(issues, serverFieldErrors, `rf-desc-${activeField.fieldId}`)}
          id={`rf-desc-${activeField.fieldId}`}
          label="Keterangan bantuan (opsional)"
          rows={2}
          value={activeField.description ?? ''}
          onChange={event => {
            const val = event.target.value
            const base = omitOptionalKey(activeField, 'description')
            onUpdateField(
              val === ''
                ? (base as RequestFormField)
                : ({ ...base, description: val } as RequestFormField),
            )
          }}
        />

        <div className="space-y-1">
          <Checkbox
            checked={activeField.required}
            disabled={disabled}
            id={`rf-required-${activeField.fieldId}`}
            label="Wajib diisi klien sebelum mengirim brief"
            onCheckedChange={checked =>
              onUpdateField({
                ...activeField,
                required: Boolean(checked),
              })
            }
          />
          {requiredError ? (
            <p className="text-feedback-danger-fg text-xs font-medium" role="alert">
              {requiredError}
            </p>
          ) : null}
        </div>
      </div>

      <div className="border-border-subtle border-t pt-4">
        {activeField.answerType === 'text' ? (
          <TextFieldConstraintsEditor
            disabled={disabled}
            field={activeField}
            issues={issues}
            rawInputs={rawInputs}
            serverFieldErrors={serverFieldErrors}
            onChangeRawInput={onChangeRawInput}
            onUpdateField={onUpdateField}
          />
        ) : null}

        {activeField.answerType === 'choice' ? (
          <ChoiceFieldEditor
            addOnGroups={addOnGroups}
            allFields={allFields}
            basePriceAmount={basePriceAmount}
            currency={currency}
            disabled={disabled}
            field={activeField}
            issues={issues}
            rawInputs={rawInputs}
            serverFieldErrors={serverFieldErrors}
            onChangeRawInput={onChangeRawInput}
            onLinkAddOn={(optionId, addOnId, move) =>
              onLinkAddOn(activeField.fieldId, optionId, addOnId, move)
            }
            onRemoveOption={optionId => onRemoveOption(activeField.fieldId, optionId)}
            onUpdateField={onUpdateField}
          />
        ) : null}

        {activeField.answerType === 'number' ? (
          <NumberFieldConstraintsEditor
            disabled={disabled}
            field={activeField}
            issues={issues}
            rawInputs={rawInputs}
            serverFieldErrors={serverFieldErrors}
            onChangeRawInput={onChangeRawInput}
            onUpdateField={onUpdateField}
          />
        ) : null}

        {activeField.answerType === 'date' ? (
          <DateFieldConstraintsEditor
            disabled={disabled}
            field={activeField}
            issues={issues}
            rawInputs={rawInputs}
            serverFieldErrors={serverFieldErrors}
            onChangeRawInput={onChangeRawInput}
            onUpdateField={onUpdateField}
          />
        ) : null}

        {activeField.answerType === 'files' ? (
          <FilesFieldConstraintsEditor
            disabled={disabled}
            field={activeField}
            issues={issues}
            rawInputs={rawInputs}
            serverFieldErrors={serverFieldErrors}
            onChangeRawInput={onChangeRawInput}
            onUpdateField={onUpdateField}
          />
        ) : null}
      </div>
    </Card>
  )
}

export function RequestFormBuilderPanel({
  addOnGroups,
  basePriceAmount,
  baselineFields,
  currency,
  disabled = false,
  issues,
  onAnnounce,
  onChangeRawInput,
  onClearFieldRawInputs,
  onRestoreFieldRawInputs,
  onRightPaneViewChange,
  onSelectField,
  onUpdateFormAndAddOns,
  persistedRevision,
  rawInputs,
  requestFormConfig,
  rightPaneView: controlledRightPaneView,
  selectedFieldId,
  serverFieldErrors,
  undoScopeKey = '',
}: RequestFormBuilderPanelProps) {
  const [localRightPaneView, setLocalRightPaneView] = useState<'inspector' | 'changes'>('inspector')
  const rightPaneView = controlledRightPaneView ?? localRightPaneView
  const setRightPaneView = onRightPaneViewChange ?? setLocalRightPaneView
  const [fieldToDelete, setFieldToDelete] = useState<RequestFormField | null>(null)
  const [undoSnapshot, setUndoSnapshot] = useState<DeletedFieldUndoSnapshot | null>(null)
  const pendingFocusRef = useRef<string | null>(null)
  const activeUndoSnapshot =
    undoSnapshot && undoSnapshot.scopeKey === undoScopeKey ? undoSnapshot : null

  const fields = requestFormConfig.fields
  const activeField =
    (selectedFieldId ? fields.find(f => f.fieldId === selectedFieldId) : null) ?? fields[0] ?? null
  const activeFieldIndex = activeField
    ? fields.findIndex(f => f.fieldId === activeField.fieldId)
    : -1

  const revisionImpact = useMemo(
    () => evaluateRequestFormRevisionImpact(baselineFields, fields),
    [baselineFields, fields],
  )

  const fieldIdsWithIssues = useMemo(() => {
    const ids = new Set<string>()
    for (const issue of issues) {
      const match = /^\/requestFormConfig\/fields\/(\d+)/.exec(issue.pointer)
      if (match) {
        const idx = Number(match[1])
        const f = fields[idx]
        if (f) ids.add(f.fieldId)
      }
    }
    return ids
  }, [fields, issues])

  useEffect(() => {
    const focusId = pendingFocusRef.current
    if (!focusId) return
    pendingFocusRef.current = null
    document.getElementById(focusId)?.focus()
  }, [fields])

  function handleAddField(variant: BuilderFieldVariant) {
    const created = createDefaultRequestFormField(variant)
    onUpdateFormAndAddOns({
      addOnGroups,
      requestFormConfig: {
        fields: [...fields, created],
        schemaVersion: 2,
      },
    })
    onSelectField(created.fieldId)
    setRightPaneView('inspector')
    onAnnounce(`Pertanyaan ${FIELD_TYPE_LABELS[variant]} ditambahkan.`)
  }

  function handleReorder(fromIndex: number, toIndex: number, direction: 'up' | 'down') {
    if (
      fields.length <= 1 ||
      fromIndex < 0 ||
      fromIndex >= fields.length ||
      toIndex < 0 ||
      toIndex >= fields.length ||
      fromIndex === toIndex
    ) {
      return
    }
    const movedField = fields[fromIndex]
    if (!movedField) return
    const nextFields = reorderRequestFormFields(fields, fromIndex, toIndex)
    onUpdateFormAndAddOns({
      addOnGroups,
      requestFormConfig: {
        fields: nextFields,
        schemaVersion: 2,
      },
    })
    const focusDirection = toIndex === 0 ? 'down' : toIndex === fields.length - 1 ? 'up' : direction
    pendingFocusRef.current = `rf-move-${focusDirection}-${movedField.fieldId}`
    onAnnounce(`Urutan pertanyaan "${movedField.label}" dipindahkan ke posisi ${toIndex + 1}.`)
  }

  function handleUpdateSelectedField(nextField: RequestFormField) {
    onUpdateFormAndAddOns({
      addOnGroups,
      requestFormConfig: {
        fields: fields.map(f => (f.fieldId === nextField.fieldId ? nextField : f)),
        schemaVersion: 2,
      },
    })
  }

  function handleConfirmDeleteField() {
    if (!fieldToDelete) return
    const deleted = fieldToDelete
    const deletedIndex = fields.findIndex(f => f.fieldId === deleted.fieldId)
    setUndoSnapshot({
      deletedField: structuredClone(deleted),
      deletedIndex: deletedIndex >= 0 ? deletedIndex : fields.length,
      deletedRawInputs: captureFieldRawInputs(rawInputs, deleted.fieldId),
      restoredLinks: captureFieldAddOnLinks(addOnGroups, deleted.fieldId),
      scopeKey: undoScopeKey,
    })
    const next = removeFieldWithLinkCleanup(addOnGroups, requestFormConfig, deleted.fieldId)
    onClearFieldRawInputs(deleted.fieldId)
    onUpdateFormAndAddOns(next)
    const nextSelected = next.requestFormConfig.fields[0]?.fieldId ?? null
    onSelectField(nextSelected)
    setFieldToDelete(null)
    onAnnounce(`Pertanyaan "${deleted.label}" dihapus. Kamu dapat mengurungkannya.`)
  }

  function handleUndoDelete() {
    if (!activeUndoSnapshot) return
    if (Object.keys(activeUndoSnapshot.deletedRawInputs).length > 0) {
      onRestoreFieldRawInputs(activeUndoSnapshot.deletedRawInputs)
    }
    const next = restoreDeletedFieldIntoDraft(addOnGroups, requestFormConfig, activeUndoSnapshot)
    onUpdateFormAndAddOns(next)
    onSelectField(activeUndoSnapshot.deletedField.fieldId)
    setUndoSnapshot(null)
    onAnnounce(`Pertanyaan "${activeUndoSnapshot.deletedField.label}" dikembalikan.`)
  }

  function handleLinkChoiceAddOn(
    fieldId: string,
    optionId: string,
    addOnId: string | null,
    moveFromExisting = false,
  ) {
    const next = linkChoiceOptionToAddOn(addOnGroups, requestFormConfig, {
      addOnId,
      fieldId,
      moveFromExisting,
      optionId,
    })
    onUpdateFormAndAddOns(next)
    onAnnounce(
      addOnId ? 'Tautan add-on publik diperbarui.' : 'Tautan add-on publik dilepas dari pilihan.',
    )
  }

  function handleRemoveChoiceOption(fieldId: string, optionId: string) {
    const next = removeChoiceOptionWithLinkCleanup(
      addOnGroups,
      requestFormConfig,
      fieldId,
      optionId,
    )
    onUpdateFormAndAddOns(next)
    onAnnounce('Pilihan dihapus dari pertanyaan.')
  }

  const fieldToDeleteHasLinked =
    fieldToDelete?.answerType === 'choice' &&
    fieldToDelete.options.some(opt => Boolean(opt.linkedAddOnId))

  return (
    <div className="space-y-4">
      {activeUndoSnapshot ? (
        <Alert
          description={`Pertanyaan "${activeUndoSnapshot.deletedField.label}" dihapus dari draf form.`}
          variant="info"
          action={
            <Button
              disabled={disabled}
              leftIcon={<RotateCcw aria-hidden="true" className="size-3.5" />}
              size="sm"
              variant="outline"
              onClick={handleUndoDelete}
            >
              Urungkan
            </Button>
          }
        />
      ) : null}

      {/* Master-Detail Split matching approved #144 Option A */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,0.43fr)_minmax(0,0.57fr)] lg:items-start">
        {/* Left column (Master): Ordered field list, 7-type add buttons, Core fields & File budget */}
        <div className="min-w-0 space-y-4">
          <Card className="space-y-3" padding="md">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-ink-primary text-base font-bold tracking-[-0.02em]">
                Daftar pertanyaan ({fields.length})
              </h2>
            </div>

            {fields.length === 0 ? (
              <div className="border-border-subtle bg-surface-work space-y-1.5 rounded-xl border p-4 text-xs">
                <p className="text-ink-primary font-semibold">Belum ada pertanyaan tambahan</p>
                <p className="text-ink-secondary text-pretty">
                  Form brief tanpa pertanyaan tambahan tetap valid. Klien tetap mengisi 5 field inti
                  brief. Tambahkan tipe pertanyaan di bawah jika diperlukan.
                </p>
              </div>
            ) : (
              <ol className="space-y-2">
                {fields.map((field, index) => (
                  <FieldListItem
                    key={field.fieldId}
                    disabled={disabled}
                    field={field}
                    hasError={fieldIdsWithIssues.has(field.fieldId)}
                    index={index}
                    isSelected={activeField?.fieldId === field.fieldId}
                    totalFields={fields.length}
                    onDelete={setFieldToDelete}
                    onMove={handleReorder}
                    onSelect={fieldId => {
                      onSelectField(fieldId)
                      setRightPaneView('inspector')
                    }}
                  />
                ))}
              </ol>
            )}

            <div className="border-border-subtle space-y-2 border-t pt-3">
              <p className="text-ink-primary text-xs font-semibold">Tambah pertanyaan baru</p>
              <div className="flex flex-wrap gap-1.5">
                {BUILDER_FIELD_VARIANTS.map(variant => (
                  <Button
                    key={variant}
                    disabled={disabled}
                    leftIcon={<Plus aria-hidden="true" className="size-3.5" />}
                    size="sm"
                    variant="outline"
                    onClick={() => handleAddField(variant)}
                  >
                    {FIELD_TYPE_LABELS[variant]}
                  </Button>
                ))}
              </div>
            </div>
          </Card>

          <FileQuotaSummaryCard fields={fields} />

          <CoreSystemFieldsCard />
        </div>

        {/* Right column (Detail): Inspector & Revision impact */}
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              aria-label="Panel detail builder"
              className="inline-flex flex-wrap gap-1.5"
              role="group"
            >
              <Button
                aria-pressed={rightPaneView === 'inspector'}
                leftIcon={<SlidersHorizontal aria-hidden="true" className="size-3.5" />}
                size="sm"
                variant={rightPaneView === 'inspector' ? 'primary' : 'outline'}
                onClick={() => setRightPaneView('inspector')}
              >
                Atur pertanyaan
              </Button>
              <Button
                aria-pressed={rightPaneView === 'changes'}
                leftIcon={<History aria-hidden="true" className="size-3.5" />}
                size="sm"
                variant={rightPaneView === 'changes' ? 'primary' : 'outline'}
                onClick={() => setRightPaneView('changes')}
              >
                Cek perubahan revisi
                {revisionImpact.hasChanges
                  ? ` (${revisionImpact.breaking.length + revisionImpact.compatible.length})`
                  : ''}
              </Button>
            </div>
          </div>

          {rightPaneView === 'changes' ? (
            <RevisionImpactPanel impact={revisionImpact} persistedRevision={persistedRevision} />
          ) : activeField ? (
            <SelectedFieldInspectorCard
              activeField={activeField}
              activeFieldIndex={activeFieldIndex}
              addOnGroups={addOnGroups}
              allFields={fields}
              basePriceAmount={basePriceAmount}
              currency={currency}
              disabled={disabled}
              issues={issues}
              rawInputs={rawInputs}
              serverFieldErrors={serverFieldErrors}
              onChangeRawInput={onChangeRawInput}
              onLinkAddOn={handleLinkChoiceAddOn}
              onRemoveOption={handleRemoveChoiceOption}
              onUpdateField={handleUpdateSelectedField}
            />
          ) : (
            <Card className="space-y-2 text-sm" padding="md">
              <h3 className="font-display text-ink-primary font-bold">Atur pertanyaan</h3>
              <p className="text-ink-secondary text-pretty">
                Tambahkan pertanyaan dari daftar di sebelah kiri untuk mengatur label, batasan
                isian, atau tautan add-on publik.
              </p>
            </Card>
          )}
        </div>
      </div>

      <ConfirmDialog
        confirmLabel="Hapus pertanyaan"
        confirmVariant="danger"
        open={fieldToDelete !== null}
        title={`Hapus pertanyaan "${fieldToDelete?.label || 'ini'}"?`}
        onClose={() => setFieldToDelete(null)}
        onConfirm={handleConfirmDeleteField}
        description={
          fieldToDeleteHasLinked
            ? 'Pertanyaan ini memiliki pilihan yang terhubung ke add-on publik. Menghapusnya juga akan melepas tautan add-on tersebut pada revisi baru. Kamu masih dapat mengurungkan sebelum menyimpan.'
            : 'Pertanyaan ini akan dihapus dari draf form brief. Jawaban pada komisi lama tetap tersimpan di revisi sebelumnya.'
        }
      />
    </div>
  )
}
