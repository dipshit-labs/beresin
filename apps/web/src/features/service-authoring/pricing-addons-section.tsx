'use client'

import type { ServiceAuthoringDraft, ValidationIssue } from './service-authoring-model'
import type {
  AddOnSelectionMode,
  AddOnVisibility,
  AuthorizedAddOnGroup,
  AuthorizedAddOnOption,
} from '@/lib/api/service-authoring-v2'

import { cn } from 'cn'
import { ArrowDown, ArrowUp, Link2, Lock, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

import {
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Select,
  Textarea,
  TextInput,
  Toggle,
} from '@/components/ui'

import { formatIdrDigitsInput, formatUiMoney, parseDigitsInput } from './iso-4217'
import { createBlockUuid } from './lexical-terms'
import { resolveUnitAmountBigInt, slugifyServiceName } from './service-authoring-model'

export interface PricingAddOnsSectionProps {
  readonly basePriceRawInput: string | null
  readonly currency: string
  readonly disabled?: boolean
  readonly draft: ServiceAuthoringDraft
  readonly fixedAddOnRawInputs: Readonly<Record<string, string>>
  readonly isNewService: boolean
  readonly issues: readonly ValidationIssue[]
  readonly onBasePriceRawChange: (raw: string | null) => void
  readonly onClearFixedAddOnRaw: (addOnIds: readonly string[]) => void
  readonly onFixedAddOnRawChange: (addOnId: string, raw: string | null) => void
  readonly onOpenFormBuilder?: () => void
  readonly onTouchSlug?: () => void
  readonly onUpdateField: <K extends keyof ServiceAuthoringDraft>(
    field: K,
    value: ServiceAuthoringDraft[K],
  ) => void
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly slugTouched?: boolean
}

const SELECTION_MODE_OPTIONS = [
  { label: 'Pilih satu', value: 'single' },
  { label: 'Boleh banyak', value: 'multiple' },
] as const

function findFieldError(
  issues: readonly ValidationIssue[],
  serverFieldErrors: Readonly<Record<string, string>>,
  fieldId: string,
  pointerKeys?: string | readonly string[],
): string | undefined {
  const local = issues.find(issue => issue.fieldId === fieldId)
  if (local) return local.message
  if (!pointerKeys) return undefined
  const keys = typeof pointerKeys === 'string' ? [pointerKeys] : pointerKeys
  for (const key of keys) {
    if (serverFieldErrors[key]) return serverFieldErrors[key]
  }
  return undefined
}

function formatOptionResolvedSummary(
  basePriceAmount: number,
  currency: string,
  option: AuthorizedAddOnOption,
): string {
  const resolved = resolveUnitAmountBigInt(basePriceAmount, option)
  if (!resolved.ok) return resolved.reason
  const priceText =
    resolved.unitAmount === 0
      ? `Termasuk (${formatUiMoney({ amount: 0, currency })})`
      : `+${formatUiMoney({ amount: resolved.unitAmount, currency })}/unit`
  const daysText = option.additionalTurnaround.enabled
    ? `, +${option.additionalTurnaround.workingDaysPerUnit} hari kerja/unit`
    : ''
  return `${priceText}${daysText}`
}

function OptionUnitValueField({
  basePriceAmount,
  currency,
  disabled,
  fixedRawInput,
  onFixedRawChange,
  onUpdate,
  optValError,
  option,
}: {
  readonly basePriceAmount: number
  readonly currency: string
  readonly disabled: boolean
  readonly fixedRawInput: string | undefined
  readonly option: AuthorizedAddOnOption
  readonly optValError: string | undefined
  readonly onFixedRawChange: (raw: string | null) => void
  readonly onUpdate: (updater: (opt: AuthorizedAddOnOption) => AuthorizedAddOnOption) => void
}) {
  const summaryHint =
    option.unitRule.kind === 'percentage'
      ? `${(option.unitRule.basisPoints / 100).toFixed(2)}% dari harga dasar, ${formatOptionResolvedSummary(basePriceAmount, currency, option)}`
      : formatOptionResolvedSummary(basePriceAmount, currency, option)

  if (option.unitRule.kind === 'fixed') {
    const fixedLabel =
      currency === 'IDR' ? `Nominal per unit (${currency})` : `Unit terkecil per unit (${currency})`
    const fixedAmount = option.unitRule.unitAmount.amount
    const fixedValue =
      !Number.isSafeInteger(fixedAmount) && fixedRawInput !== undefined
        ? fixedRawInput
        : currency === 'IDR'
          ? formatIdrDigitsInput(fixedAmount)
          : String(fixedAmount)

    return (
      <div className="space-y-1">
        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={optValError}
          id={`opt-val-${option.addOnId}`}
          inputMode="numeric"
          label={fixedLabel}
          type="text"
          value={fixedValue}
          onChange={event => {
            const raw = event.target.value
            const parsed = parseDigitsInput(raw)
            onFixedRawChange(Number.isSafeInteger(parsed) ? null : raw.replace(/\D/g, ''))
            onUpdate(cur => ({
              ...cur,
              unitRule: {
                kind: 'fixed',
                unitAmount: { amount: parsed, currency },
              },
            }))
          }}
        />
        <p className="text-ink-muted text-xs leading-relaxed tabular-nums">{summaryHint}</p>
      </div>
    )
  }

  return (
    <div className="space-y-1">
      <TextInput
        className="tabular-nums"
        disabled={disabled}
        error={optValError}
        id={`opt-val-${option.addOnId}`}
        inputMode="numeric"
        label="Basis points (100 bps = 1%)"
        min={0}
        step={50}
        suffix={<span className="text-xs font-medium">bps</span>}
        type="number"
        value={option.unitRule.basisPoints}
        onChange={event => {
          const parsed = Number.parseInt(event.target.value, 10)
          onUpdate(cur => ({
            ...cur,
            unitRule: {
              basisPoints: Number.isFinite(parsed) ? parsed : 0,
              kind: 'percentage',
            },
          }))
        }}
      />
      <p className="text-ink-muted text-xs leading-relaxed tabular-nums">{summaryHint}</p>
    </div>
  )
}

function OptionTurnaroundRow({
  disabled,
  onUpdate,
  optDaysError,
  option,
}: {
  readonly disabled: boolean
  readonly optDaysError: string | undefined
  readonly option: AuthorizedAddOnOption
  readonly onUpdate: (updater: (opt: AuthorizedAddOnOption) => AuthorizedAddOnOption) => void
}) {
  return (
    <div className="border-border-subtle mt-3 space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Checkbox
          checked={option.additionalTurnaround.enabled}
          disabled={disabled}
          label="Tambah estimasi hari kerja per unit"
          onCheckedChange={checked =>
            onUpdate(cur => ({
              ...cur,
              additionalTurnaround: checked
                ? { enabled: true, workingDaysPerUnit: 1 }
                : { enabled: false },
            }))
          }
        />

        {option.additionalTurnaround.enabled ? (
          <div className="w-40">
            <TextInput
              className="min-h-8 py-1 text-sm tabular-nums"
              disabled={disabled}
              error={optDaysError}
              id={`opt-days-${option.addOnId}`}
              inputMode="numeric"
              label="Hari kerja per unit"
              min={1}
              type="number"
              value={option.additionalTurnaround.workingDaysPerUnit}
              onChange={event => {
                const parsed = Number.parseInt(event.target.value, 10)
                onUpdate(cur => ({
                  ...cur,
                  additionalTurnaround: {
                    enabled: true,
                    workingDaysPerUnit: Number.isFinite(parsed) ? parsed : 0,
                  },
                }))
              }}
            />
          </div>
        ) : (
          <span className="text-ink-muted text-xs">Menambah 0 hari kerja</span>
        )}
      </div>
    </div>
  )
}

function AddOnOptionEditorCard({
  basePriceAmount,
  currency,
  disabled,
  fixedRawInput,
  groupIndex,
  issues,
  onFixedRawChange,
  onMove,
  onRemove,
  onUpdate,
  option,
  optionIndex,
  serverFieldErrors,
  totalOptions,
}: {
  readonly basePriceAmount: number
  readonly currency: string
  readonly disabled: boolean
  readonly fixedRawInput: string | undefined
  readonly groupIndex: number
  readonly issues: readonly ValidationIssue[]
  readonly option: AuthorizedAddOnOption
  readonly optionIndex: number
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly totalOptions: number
  readonly onFixedRawChange: (raw: string | null) => void
  readonly onMove: (delta: -1 | 1) => void
  readonly onRemove: () => void
  readonly onUpdate: (updater: (opt: AuthorizedAddOnOption) => AuthorizedAddOnOption) => void
}) {
  const ptrBase = `addOnGroups.${groupIndex}.options.${optionIndex}`
  const optLabelError = findFieldError(
    issues,
    serverFieldErrors,
    `opt-label-${option.addOnId}`,
    `${ptrBase}.label`,
  )
  const optValError = findFieldError(issues, serverFieldErrors, `opt-val-${option.addOnId}`, [
    `${ptrBase}.unitRule`,
    `${ptrBase}.unitRule.unitAmount.amount`,
    `${ptrBase}.unitRule.unitAmount.currency`,
    `${ptrBase}.unitRule.basisPoints`,
  ])
  const optMaxQtyError = findFieldError(
    issues,
    serverFieldErrors,
    `opt-maxqty-${option.addOnId}`,
    `${ptrBase}.maxQuantity`,
  )
  const optDaysError = findFieldError(
    issues,
    serverFieldErrors,
    `opt-days-${option.addOnId}`,
    `${ptrBase}.additionalTurnaround.workingDaysPerUnit`,
  )
  const optVisError = findFieldError(
    issues,
    serverFieldErrors,
    `opt-vis-${option.addOnId}`,
    `${ptrBase}.linkedFormChoice`,
  )
  const isQuoteOnly = option.visibility === 'quote_only'
  const hasLinkedForm = Boolean(option.linkedFormChoice)

  const visibilityOptions = [
    { label: 'Bisa dipilih klien', value: 'client_selectable' },
    { disabled: hasLinkedForm, label: 'Khusus Quote (privat)', value: 'quote_only' },
  ]

  const unitKindOptions = [
    { label: `Nominal tetap (${currency})`, value: 'fixed' },
    { label: 'Persentase (bps harga dasar)', value: 'percentage' },
  ]

  const visibilityHint = hasLinkedForm
    ? 'Opsi yang terhubung ke form brief harus tetap bisa dipilih klien.'
    : undefined

  return (
    <div
      className={cn(
        'rounded-xl border p-4',
        isQuoteOnly
          ? 'border-border-strong bg-surface-private'
          : 'border-border-subtle bg-surface-card',
      )}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium',
              isQuoteOnly
                ? 'border-border-strong bg-surface-card text-ink-secondary'
                : 'border-brand-primary-border bg-brand-primary-soft text-brand-primary',
            )}
          >
            {isQuoteOnly ? (
              <>
                <Lock aria-hidden="true" className="size-3" />
                <span>Khusus Quote (privat)</span>
              </>
            ) : (
              <span>Bisa dipilih klien</span>
            )}
          </span>
          {hasLinkedForm ? (
            <span className="border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium">
              <Link2 aria-hidden="true" className="size-3" />
              <span>Terhubung ke form brief</span>
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1">
          <Button
            aria-label={`Pindahkan opsi ${option.label || optionIndex + 1} ke atas`}
            className="min-h-8 min-w-8 px-2"
            disabled={disabled || optionIndex === 0}
            size="sm"
            variant="outline"
            onClick={() => onMove(-1)}
          >
            <ArrowUp aria-hidden="true" className="size-3.5" />
          </Button>
          <Button
            aria-label={`Pindahkan opsi ${option.label || optionIndex + 1} ke bawah`}
            className="min-h-8 min-w-8 px-2"
            disabled={disabled || optionIndex === totalOptions - 1}
            size="sm"
            variant="outline"
            onClick={() => onMove(1)}
          >
            <ArrowDown aria-hidden="true" className="size-3.5" />
          </Button>
          <Button
            aria-label={`Hapus opsi ${option.label || optionIndex + 1}`}
            className="text-feedback-danger-fg min-h-8 min-w-8 px-2"
            disabled={disabled || totalOptions <= 1}
            size="sm"
            variant="outline"
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <TextInput
            disabled={disabled}
            error={optLabelError}
            id={`opt-label-${option.addOnId}`}
            label="Nama opsi"
            placeholder="Contoh: File sumber PSD/AI"
            type="text"
            value={option.label}
            onChange={event => onUpdate(cur => ({ ...cur, label: event.target.value }))}
          />
        </div>

        <div>
          <Select
            disabled={disabled}
            error={optVisError}
            hint={visibilityHint}
            id={`opt-vis-${option.addOnId}`}
            label="Visibilitas"
            options={visibilityOptions}
            value={option.visibility}
            onValueChange={val => {
              if (!val) return
              onUpdate(cur => ({ ...cur, visibility: val as AddOnVisibility }))
            }}
          />
        </div>

        <div className="sm:col-span-3">
          <TextInput
            disabled={disabled}
            id={`opt-desc-${option.addOnId}`}
            label="Deskripsi singkat opsi (opsional)"
            placeholder="Jelaskan apa yang klien dapatkan bila memilih opsi ini."
            type="text"
            value={option.description ?? ''}
            onChange={event => {
              const val = event.target.value
              onUpdate(cur => {
                if (!val.trim()) {
                  const { description: _omitted, ...rest } = cur
                  return rest
                }
                return { ...cur, description: val }
              })
            }}
          />
        </div>

        <div>
          <Select
            disabled={disabled}
            id={`opt-kind-${option.addOnId}`}
            label="Jenis harga satuan"
            options={unitKindOptions}
            value={option.unitRule.kind}
            onValueChange={val => {
              if (!val) return
              const nextKind = val as 'fixed' | 'percentage'
              onUpdate(cur => ({
                ...cur,
                unitRule:
                  nextKind === 'fixed'
                    ? { kind: 'fixed', unitAmount: { amount: 50_000, currency } }
                    : { basisPoints: 1000, kind: 'percentage' },
              }))
            }}
          />
        </div>

        <OptionUnitValueField
          basePriceAmount={basePriceAmount}
          currency={currency}
          disabled={disabled}
          fixedRawInput={fixedRawInput}
          option={option}
          optValError={optValError}
          onFixedRawChange={onFixedRawChange}
          onUpdate={onUpdate}
        />

        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={optMaxQtyError}
          hint="Jumlah awal selalu 1."
          id={`opt-maxqty-${option.addOnId}`}
          inputMode="numeric"
          label="Batas maks. jumlah"
          min={1}
          type="number"
          value={option.maxQuantity}
          onChange={event => {
            const parsed = Number.parseInt(event.target.value, 10)
            onUpdate(cur => ({ ...cur, maxQuantity: Number.isFinite(parsed) ? parsed : 0 }))
          }}
        />
      </div>

      <OptionTurnaroundRow
        disabled={disabled}
        optDaysError={optDaysError}
        option={option}
        onUpdate={onUpdate}
      />

      <div className="border-border-subtle mt-3 border-t pt-3">
        <div className="text-ink-secondary mb-1.5 flex items-center gap-1.5 text-xs font-semibold">
          <Lock aria-hidden="true" className="size-3.5 shrink-0" />
          <label htmlFor={`opt-guidance-${option.addOnId}`}>
            Panduan privat Commission Agent untuk opsi ini (opsional)
          </label>
        </div>
        <TextInput
          disabled={disabled}
          id={`opt-guidance-${option.addOnId}`}
          placeholder="Tidak pernah tampil ke klien. Contoh: Sarankan opsi ini jika klien meminta file editable."
          type="text"
          value={option.agentGuidance ?? ''}
          onChange={event => {
            const val = event.target.value
            onUpdate(cur => {
              if (!val.trim()) {
                const { agentGuidance: _omitted, ...rest } = cur
                return rest
              }
              return { ...cur, agentGuidance: val }
            })
          }}
        />
      </div>
    </div>
  )
}

function BasicServiceCard({
  basePriceRawInput,
  currency,
  disabled,
  draft,
  issues,
  onBasePriceRawChange,
  onTouchSlug,
  onUpdateField,
  serverFieldErrors,
  slugTouched,
}: {
  readonly basePriceRawInput: string | null
  readonly currency: string
  readonly disabled: boolean
  readonly draft: ServiceAuthoringDraft
  readonly issues: readonly ValidationIssue[]
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly slugTouched: boolean
  readonly onBasePriceRawChange: (raw: string | null) => void
  readonly onTouchSlug: () => void
  readonly onUpdateField: <K extends keyof ServiceAuthoringDraft>(
    field: K,
    value: ServiceAuthoringDraft[K],
  ) => void
}) {
  const nameError = findFieldError(issues, serverFieldErrors, 'field-service-name', 'name')
  const slugError = findFieldError(issues, serverFieldErrors, 'field-service-slug', 'slug')
  const summaryError = findFieldError(issues, serverFieldErrors, 'field-service-summary', 'summary')
  const basePriceError = findFieldError(issues, serverFieldErrors, 'field-base-price', [
    'basePrice',
    'basePrice.amount',
    'basePrice.currency',
  ])
  const turnaroundError = findFieldError(
    issues,
    serverFieldErrors,
    'field-base-turnaround',
    'baseEstimatedTurnaroundWorkingDays',
  )

  const basePriceLabel =
    currency === 'IDR'
      ? `Harga dasar (${currency})`
      : `Harga dasar dalam unit terkecil (${currency})`
  const basePriceValue =
    !Number.isSafeInteger(draft.basePrice.amount) && basePriceRawInput !== null
      ? basePriceRawInput
      : currency === 'IDR'
        ? formatIdrDigitsInput(draft.basePrice.amount)
        : String(draft.basePrice.amount)

  return (
    <Card aria-labelledby="sec-dasar-title" id="sec-dasar">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2
            className="font-display text-ink-primary text-base font-bold tracking-[-0.02em]"
            id="sec-dasar-title"
          >
            Harga dasar dan estimasi pengerjaan
          </h2>
          <p className="text-ink-secondary mt-1 text-sm text-pretty">
            Atur identitas layanan, harga dasar dalam {currency}, dan estimasi pengerjaan awal dalam
            hari kerja.
          </p>
        </div>
        <span className="border-brand-primary-border bg-brand-primary-soft text-brand-primary inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium">
          Terlihat di halaman klien
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <TextInput
            disabled={disabled}
            error={nameError}
            id="field-service-name"
            label="Nama layanan"
            placeholder="Poster Konser A3, 300 DPI"
            type="text"
            value={draft.name}
            onChange={event => {
              const nextName = event.target.value
              onUpdateField('name', nextName)
              if (!slugTouched) {
                onUpdateField('slug', slugifyServiceName(nextName))
              }
            }}
          />
        </div>

        <div className="sm:col-span-2">
          <TextInput
            className="font-mono text-sm"
            disabled={disabled}
            error={slugError}
            hint="Gunakan huruf kecil, angka, dan tanda hubung. Harus unik di ruang kerja ini."
            id="field-service-slug"
            label="Slug tautan layanan"
            maxLength={80}
            placeholder="poster-konser-a3-300-dpi"
            type="text"
            value={draft.slug}
            onChange={event => {
              onTouchSlug()
              onUpdateField('slug', event.target.value.toLowerCase())
            }}
          />
        </div>

        <div className="sm:col-span-2">
          <Textarea
            className="min-h-20 resize-y"
            disabled={disabled}
            error={summaryError}
            id="field-service-summary"
            label="Ringkasan singkat layanan"
            placeholder="Ilustrasi utama dan tata letak tipografi poster siap cetak A3 300 DPI."
            rows={2}
            value={draft.summary}
            onChange={event => onUpdateField('summary', event.target.value)}
          />
        </div>

        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={basePriceError}
          hint="Persen add-on dihitung dari harga dasar saja tanpa ditumpuk. Pembulatan setengah ke atas per unit."
          id="field-base-price"
          inputMode="numeric"
          label={basePriceLabel}
          placeholder="500.000"
          prefix={<span className="font-semibold">{currency === 'IDR' ? 'Rp' : currency}</span>}
          type="text"
          value={basePriceValue}
          onChange={event => {
            const raw = event.target.value
            const parsed = parseDigitsInput(raw)
            onBasePriceRawChange(Number.isSafeInteger(parsed) ? null : raw.replace(/\D/g, ''))
            onUpdateField('basePrice', {
              amount: parsed,
              currency: draft.basePrice.currency,
            })
          }}
        />

        <TextInput
          className="tabular-nums"
          disabled={disabled}
          error={turnaroundError}
          hint="Dihitung dari tanggal mulai yang disepakati, bukan tanggal brief masuk."
          id="field-base-turnaround"
          inputMode="numeric"
          label="Estimasi pengerjaan awal"
          min={1}
          suffix={<span className="text-xs font-medium">hari kerja</span>}
          type="number"
          value={draft.baseEstimatedTurnaroundWorkingDays}
          onChange={event => {
            const parsed = Number.parseInt(event.target.value, 10)
            onUpdateField(
              'baseEstimatedTurnaroundWorkingDays',
              Number.isFinite(parsed) ? parsed : 0,
            )
          }}
        />
      </div>

      <div className="border-border-subtle bg-surface-work mt-4 rounded-xl border px-4 py-3">
        <Toggle
          checked={draft.serviceIntakeOpen}
          description="Menutup penerimaan layanan tidak mengganggu proyek yang sedang berjalan."
          disabled={disabled}
          id="field-service-intake"
          label="Terima brief baru untuk layanan ini"
          onCheckedChange={checked => onUpdateField('serviceIntakeOpen', checked)}
        />
      </div>
    </Card>
  )
}

export function PricingAddOnsSection({
  basePriceRawInput,
  currency,
  disabled = false,
  draft,
  fixedAddOnRawInputs,
  isNewService,
  issues,
  onBasePriceRawChange,
  onClearFixedAddOnRaw,
  onFixedAddOnRawChange,
  onOpenFormBuilder,
  onTouchSlug,
  onUpdateField,
  serverFieldErrors,
  slugTouched: controlledSlugTouched,
}: PricingAddOnsSectionProps) {
  const [groupToDelete, setGroupToDelete] = useState<AuthorizedAddOnGroup | null>(null)
  const [linkedOptionToDelete, setLinkedOptionToDelete] = useState<{
    readonly groupIndex: number
    readonly optionIndex: number
    readonly optionLabel: string
  } | null>(null)
  const [localSlugTouched, setLocalSlugTouched] = useState(!isNewService)
  const slugTouched = controlledSlugTouched ?? localSlugTouched
  const handleTouchSlug = onTouchSlug ?? (() => setLocalSlugTouched(true))

  const linkedCount = draft.addOnGroups.reduce(
    (sum, group) => sum + group.options.filter(opt => Boolean(opt.linkedFormChoice)).length,
    0,
  )

  function updateGroup(
    groupIndex: number,
    updater: (group: AuthorizedAddOnGroup) => AuthorizedAddOnGroup,
  ) {
    onUpdateField(
      'addOnGroups',
      draft.addOnGroups.map((group, idx) => (idx === groupIndex ? updater(group) : group)),
    )
  }

  function addGroup() {
    onUpdateField('addOnGroups', [
      ...draft.addOnGroups,
      {
        groupId: createBlockUuid(),
        label: 'Grup pilihan baru',
        required: false,
        selectionMode: 'multiple',
        options: [
          {
            additionalTurnaround: { enabled: false },
            addOnId: createBlockUuid(),
            defaultQuantity: 1,
            label: 'Opsi tambahan baru',
            maxQuantity: 1,
            unitRule: { kind: 'fixed', unitAmount: { amount: 50_000, currency } },
            visibility: 'client_selectable',
          },
        ],
      },
    ])
  }

  function moveGroup(groupIndex: number, delta: -1 | 1) {
    const target = groupIndex + delta
    if (target < 0 || target >= draft.addOnGroups.length) return
    const nextGroups = [...draft.addOnGroups]
    const [moved] = nextGroups.splice(groupIndex, 1)
    if (!moved) return
    nextGroups.splice(target, 0, moved)
    onUpdateField('addOnGroups', nextGroups)
  }

  function unlinkDeletedAddOns(deletedIds: ReadonlySet<string>) {
    return draft.requestFormConfig.fields.map(field => {
      if (field.answerType !== 'choice') return field
      return {
        ...field,
        options: field.options.map(choiceOpt => {
          if (choiceOpt.linkedAddOnId && deletedIds.has(choiceOpt.linkedAddOnId)) {
            const { linkedAddOnId: _removed, ...rest } = choiceOpt
            return rest
          }
          return choiceOpt
        }),
      }
    })
  }

  function confirmDeleteGroup() {
    if (!groupToDelete) return
    const deletedList = groupToDelete.options.map(opt => opt.addOnId)
    const deletedIds = new Set(deletedList)
    onClearFixedAddOnRaw(deletedList)
    onUpdateField(
      'addOnGroups',
      draft.addOnGroups.filter(g => g.groupId !== groupToDelete.groupId),
    )
    onUpdateField('requestFormConfig', {
      fields: unlinkDeletedAddOns(deletedIds),
      schemaVersion: 2,
    })
    setGroupToDelete(null)
  }

  function addOption(groupIndex: number) {
    updateGroup(groupIndex, group => ({
      ...group,
      options: [
        ...group.options,
        {
          additionalTurnaround: { enabled: false },
          addOnId: createBlockUuid(),
          defaultQuantity: 1,
          label: 'Opsi baru',
          maxQuantity: 1,
          unitRule: { kind: 'fixed', unitAmount: { amount: 50_000, currency } },
          visibility: 'client_selectable',
        },
      ],
    }))
  }

  function moveOption(groupIndex: number, optionIndex: number, delta: -1 | 1) {
    updateGroup(groupIndex, group => {
      const target = optionIndex + delta
      if (target < 0 || target >= group.options.length) return group
      const nextOptions = [...group.options]
      const [moved] = nextOptions.splice(optionIndex, 1)
      if (!moved) return group
      nextOptions.splice(target, 0, moved)
      return { ...group, options: nextOptions }
    })
  }

  function executeRemoveOption(groupIndex: number, optionIndex: number) {
    const group = draft.addOnGroups[groupIndex]
    const targetOpt = group?.options[optionIndex]
    if (!group || !targetOpt || group.options.length <= 1) return
    onClearFixedAddOnRaw([targetOpt.addOnId])
    onUpdateField(
      'addOnGroups',
      draft.addOnGroups.map((g, idx) =>
        idx === groupIndex
          ? { ...g, options: g.options.filter((_, oIdx) => oIdx !== optionIndex) }
          : g,
      ),
    )
    onUpdateField('requestFormConfig', {
      fields: unlinkDeletedAddOns(new Set([targetOpt.addOnId])),
      schemaVersion: 2,
    })
  }

  function removeOption(groupIndex: number, optionIndex: number) {
    const group = draft.addOnGroups[groupIndex]
    const targetOpt = group?.options[optionIndex]
    if (!group || !targetOpt || group.options.length <= 1) return
    if (targetOpt.linkedFormChoice) {
      setLinkedOptionToDelete({
        groupIndex,
        optionIndex,
        optionLabel: targetOpt.label || `opsi ${optionIndex + 1}`,
      })
      return
    }
    executeRemoveOption(groupIndex, optionIndex)
  }

  const linkedInGroupToDelete =
    groupToDelete?.options.filter(opt => Boolean(opt.linkedFormChoice)).length ?? 0
  const deleteGroupDescription = `Seluruh ${groupToDelete?.options.length ?? 0} opsi di dalam grup ini akan dihapus dari draf layanan.${
    linkedInGroupToDelete > 0
      ? ` ${linkedInGroupToDelete} tautan pilihan pada form brief juga akan diputus.`
      : ''
  } Komisi yang sudah masuk sebelumnya tetap menyimpan revisi lamanya.`

  return (
    <>
      <BasicServiceCard
        basePriceRawInput={basePriceRawInput}
        currency={currency}
        disabled={disabled}
        draft={draft}
        issues={issues}
        serverFieldErrors={serverFieldErrors}
        slugTouched={slugTouched}
        onBasePriceRawChange={onBasePriceRawChange}
        onTouchSlug={handleTouchSlug}
        onUpdateField={onUpdateField}
      />

      <Card aria-labelledby="sec-addons-title" id="sec-addons" tabIndex={-1}>
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              className="font-display text-ink-primary text-base font-bold tracking-[-0.02em]"
              id="sec-addons-title"
            >
              Grup pilihan dan add-on layanan
            </h2>
            <p className="text-ink-secondary mt-1 text-sm text-pretty">
              Susun pilihan wajib, add-on opsional untuk klien, dan opsi khusus Quote yang hanya
              terlihat saat menyusun penawaran.
            </p>
          </div>
          <Button
            disabled={disabled}
            leftIcon={<Plus aria-hidden="true" className="size-4" />}
            size="sm"
            variant="outline"
            onClick={addGroup}
          >
            Tambah grup pilihan
          </Button>
        </div>

        {linkedCount > 0 ? (
          <div
            className="border-brand-primary-border bg-brand-primary-soft text-ink-primary mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs"
            role="note"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <Link2 aria-hidden="true" className="text-brand-primary mt-0.5 size-4 shrink-0" />
              <p className="text-pretty">
                <strong>{linkedCount} opsi terhubung ke form brief.</strong> Referensi pilihan form
                brief yang ada dijaga tetap utuh saat kamu mengubah harga atau aturan. Form brief
                diatur terpisah.
              </p>
            </div>
            {onOpenFormBuilder ? (
              <Button size="sm" variant="outline" onClick={onOpenFormBuilder}>
                Buka Form brief
              </Button>
            ) : null}
          </div>
        ) : null}

        {draft.addOnGroups.length === 0 ? (
          <div className="border-border-strong bg-surface-work rounded-xl border border-dashed px-4 py-6 text-center">
            <p className="text-ink-primary text-sm font-medium">Belum ada grup pilihan add-on</p>
            <p className="text-ink-muted mt-1 text-xs text-pretty">
              Tambahkan grup jika klien boleh memilih paket ukuran, jumlah karakter, atau tambahan
              file sumber.
            </p>
            <Button
              className="mt-3"
              disabled={disabled}
              leftIcon={<Plus aria-hidden="true" className="size-4" />}
              size="sm"
              variant="outline"
              onClick={addGroup}
            >
              Buat grup pertama
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {draft.addOnGroups.map((group, groupIndex) => {
              const groupLabelError = findFieldError(
                issues,
                serverFieldErrors,
                `grp-label-${group.groupId}`,
                `addOnGroups.${groupIndex}.label`,
              )

              return (
                <div
                  key={group.groupId}
                  className="border-border-subtle bg-surface-work rounded-xl border p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-3">
                      <TextInput
                        disabled={disabled}
                        error={groupLabelError}
                        id={`grp-label-${group.groupId}`}
                        label={`Nama grup pilihan ${groupIndex + 1}`}
                        placeholder="Contoh: Format dan ukuran cetak"
                        type="text"
                        value={group.label}
                        onChange={event =>
                          updateGroup(groupIndex, cur => ({ ...cur, label: event.target.value }))
                        }
                      />

                      <div className="flex flex-wrap items-end gap-4">
                        <div className="w-44">
                          <Select
                            className="min-h-9 py-1 text-xs"
                            disabled={disabled}
                            id={`grp-mode-${group.groupId}`}
                            label="Mode pilih"
                            options={SELECTION_MODE_OPTIONS}
                            value={group.selectionMode}
                            onValueChange={val => {
                              if (!val) return
                              updateGroup(groupIndex, cur => ({
                                ...cur,
                                selectionMode: val as AddOnSelectionMode,
                              }))
                            }}
                          />
                        </div>

                        <div className="pb-1.5">
                          <Checkbox
                            checked={group.required}
                            disabled={disabled}
                            id={`grp-req-${group.groupId}`}
                            label="Wajib dipilih"
                            onCheckedChange={checked =>
                              updateGroup(groupIndex, cur => ({ ...cur, required: checked }))
                            }
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <Button
                        aria-label={`Pindahkan grup ${group.label || groupIndex + 1} ke atas`}
                        className="min-h-8 min-w-8 px-2"
                        disabled={disabled || groupIndex === 0}
                        size="sm"
                        variant="outline"
                        onClick={() => moveGroup(groupIndex, -1)}
                      >
                        <ArrowUp aria-hidden="true" className="size-3.5" />
                      </Button>
                      <Button
                        aria-label={`Pindahkan grup ${group.label || groupIndex + 1} ke bawah`}
                        className="min-h-8 min-w-8 px-2"
                        disabled={disabled || groupIndex === draft.addOnGroups.length - 1}
                        size="sm"
                        variant="outline"
                        onClick={() => moveGroup(groupIndex, 1)}
                      >
                        <ArrowDown aria-hidden="true" className="size-3.5" />
                      </Button>
                      <Button
                        aria-label={`Hapus grup ${group.label || groupIndex + 1}`}
                        className="text-feedback-danger-fg min-h-8 min-w-8 px-2"
                        disabled={disabled}
                        size="sm"
                        variant="outline"
                        onClick={() => setGroupToDelete(group)}
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div className="mt-3.5 space-y-3">
                    {group.options.map((option, optionIndex) => (
                      <AddOnOptionEditorCard
                        key={option.addOnId}
                        basePriceAmount={draft.basePrice.amount}
                        currency={currency}
                        disabled={disabled}
                        fixedRawInput={fixedAddOnRawInputs[option.addOnId]}
                        groupIndex={groupIndex}
                        issues={issues}
                        option={option}
                        optionIndex={optionIndex}
                        serverFieldErrors={serverFieldErrors}
                        totalOptions={group.options.length}
                        onFixedRawChange={raw => onFixedAddOnRawChange(option.addOnId, raw)}
                        onMove={delta => moveOption(groupIndex, optionIndex, delta)}
                        onRemove={() => removeOption(groupIndex, optionIndex)}
                        onUpdate={updater =>
                          updateGroup(groupIndex, cur => ({
                            ...cur,
                            options: cur.options.map((o, idx) =>
                              idx === optionIndex ? updater(o) : o,
                            ),
                          }))
                        }
                      />
                    ))}

                    <Button
                      disabled={disabled}
                      leftIcon={<Plus aria-hidden="true" className="size-3.5" />}
                      size="sm"
                      variant="outline"
                      onClick={() => addOption(groupIndex)}
                    >
                      Tambah opsi di grup ini
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      <Card
        aria-labelledby="sec-agent-guidance-title"
        className="border-border-strong bg-surface-private"
        id="sec-agent-guidance"
      >
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2
              className="font-display text-ink-primary flex items-center gap-2 text-base font-bold tracking-[-0.02em]"
              id="sec-agent-guidance-title"
            >
              <Lock aria-hidden="true" className="text-ink-secondary size-4 shrink-0" />
              <span>Panduan privat untuk Commission Agent</span>
            </h2>
            <p className="text-ink-secondary mt-1 text-sm text-pretty">
              Catatan internal saat asisten meninjau brief masuk. Bagian ini tidak pernah tampil di
              halaman klien maupun pratinjau klien.
            </p>
          </div>
          <span className="border-border-strong bg-surface-card text-ink-secondary inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium">
            Privat, tidak tampil ke klien
          </span>
        </div>

        <label className="sr-only" htmlFor="field-service-agent-guidance">
          Panduan privat Commission Agent untuk layanan ini
        </label>
        <Textarea
          className="bg-surface-card min-h-20 resize-y"
          disabled={disabled}
          hint="Asisten hanya boleh menandai saran berdasarkan ketentuan. Biaya baru masuk ke Quote hanya setelah kamu konfirmasi sendiri untuk proyek tersebut."
          id="field-service-agent-guidance"
          placeholder="Contoh: Pastikan spesifikasi cetak dan tenggat cetak dikonfirmasi sebelum menyusun Quote."
          rows={3}
          value={draft.serviceAgentGuidance ?? ''}
          onChange={event => {
            const raw = event.target.value
            onUpdateField('serviceAgentGuidance', raw.length > 0 ? raw : null)
          }}
        />
      </Card>

      <ConfirmDialog
        cancelLabel="Batal"
        confirmLabel="Hapus grup"
        confirmVariant="danger"
        description={deleteGroupDescription}
        open={groupToDelete !== null}
        title={`Hapus grup "${groupToDelete?.label ?? 'pilihan'}"?`}
        onClose={() => setGroupToDelete(null)}
        onConfirm={confirmDeleteGroup}
      />

      <ConfirmDialog
        cancelLabel="Batal"
        confirmLabel="Hapus dan putus tautan"
        confirmVariant="danger"
        description="Opsi ini sedang terhubung ke pilihan pada form brief. Menghapusnya akan memutus tautan tersebut dari form brief pada revisi baru, sedangkan komisi lama tetap aman."
        open={linkedOptionToDelete !== null}
        title={`Hapus opsi "${linkedOptionToDelete?.optionLabel ?? 'terhubung'}"?`}
        onClose={() => setLinkedOptionToDelete(null)}
        onConfirm={() => {
          if (!linkedOptionToDelete) return
          executeRemoveOption(linkedOptionToDelete.groupIndex, linkedOptionToDelete.optionIndex)
          setLinkedOptionToDelete(null)
        }}
      />
    </>
  )
}
