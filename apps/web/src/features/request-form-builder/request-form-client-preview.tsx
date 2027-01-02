'use client'

import type { PreviewPublicField, RequestFormClientPreviewProjection } from './request-form-model'
import type {
  PublicAddOnGroup,
  RequestFormAttachmentContentType,
} from '@/lib/api/service-authoring-v2'

import { cn } from 'cn'
import { Link2, RotateCcw, Upload } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Button, Card, Checkbox, Textarea, TextInput } from '@/components/ui'
import { formatUiMoney } from '@/features/service-authoring/iso-4217'
import {
  computeProvisionalEstimate,
  resolveUnitAmountBigInt,
} from '@/features/service-authoring/service-authoring-model'

import {
  ATTACHMENT_TYPE_LABELS,
  CORE_SYSTEM_BRIEF_FIELDS,
  MAX_TOTAL_BRIEF_FILES,
} from './request-form-model'

export interface RequestFormClientPreviewProps {
  readonly preview: RequestFormClientPreviewProjection
}

function formatBytesHuman(bytes: number): string {
  if (bytes >= 1_000_000) {
    const mb = bytes / 1_000_000
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`
  }
  if (bytes >= 1_000) {
    return `${Math.round(bytes / 1_000)} KB`
  }
  return `${bytes} byte`
}

function formatAllowedMimeList(mimes: readonly RequestFormAttachmentContentType[]): string {
  return mimes.map(mime => ATTACHMENT_TYPE_LABELS[mime] ?? mime).join(', ')
}

function formatLinkedAddOnBadge(
  basePriceAmount: number,
  currency: string,
  linked: NonNullable<NonNullable<PreviewPublicField['options']>[number]['linkedAddOn']>,
): string {
  const unit = resolveUnitAmountBigInt(basePriceAmount, { unitRule: linked.unitRule })
  const priceText = !unit.ok
    ? 'Perlu diperiksa'
    : unit.unitAmount === 0
      ? `Termasuk (${formatUiMoney({ amount: 0, currency })})`
      : `+${formatUiMoney({ amount: unit.unitAmount, currency })}`
  const daysText = linked.additionalTurnaround.enabled
    ? `, +${linked.additionalTurnaround.workingDaysPerUnit} hari kerja`
    : ''
  return `${linked.label} (${priceText}${daysText})`
}

function getMultipleChoiceMaxSelections(field: PreviewPublicField): number | null {
  if (field.answerType !== 'choice' || field.selectionMode !== 'multiple') return null
  const maxSelections =
    field.constraints && 'maxSelections' in field.constraints
      ? field.constraints.maxSelections
      : undefined
  return typeof maxSelections === 'number' && Number.isInteger(maxSelections) && maxSelections > 0
    ? maxSelections
    : null
}

function PreviewChoiceCard({
  basePriceAmount,
  currency,
  field,
  index,
  onSelectSingle,
  onToggleMultiple,
  reqBadge,
  selectedKeys,
}: {
  readonly basePriceAmount: number
  readonly currency: string
  readonly field: PreviewPublicField
  readonly index: number
  readonly reqBadge: React.ReactNode
  readonly selectedKeys: readonly string[]
  readonly onSelectSingle: (fieldKey: string, optionKey: string) => void
  readonly onToggleMultiple: (fieldKey: string, optionKey: string) => void
}) {
  const maxSelections = getMultipleChoiceMaxSelections(field)

  return (
    <Card className="space-y-2.5" padding="md">
      <fieldset className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <legend className="text-ink-primary text-sm font-semibold">
            {index + 1}. {field.label}
          </legend>
          {reqBadge}
        </div>
        {field.description ? (
          <p className="text-ink-muted text-xs text-pretty">{field.description}</p>
        ) : null}
        {field.helpText ? (
          <p className="text-ink-secondary text-xs text-pretty">{field.helpText}</p>
        ) : null}
        {maxSelections !== null ? (
          <p className="text-ink-muted text-xs tabular-nums">Maksimal {maxSelections} pilihan.</p>
        ) : null}

        <div className="space-y-2">
          {(field.options ?? []).map(opt => {
            const optInputId = `rfp-${opt.optionKey}`
            const isChecked = selectedKeys.includes(opt.optionKey)
            return (
              <div
                key={opt.optionKey}
                className={cn(
                  'rounded-xl border p-3 transition-colors duration-150',
                  isChecked
                    ? 'border-brand-primary bg-brand-primary-soft'
                    : 'border-border-subtle bg-surface-card hover:bg-surface-hover',
                )}
              >
                {field.selectionMode === 'single' ? (
                  <label className="flex cursor-pointer items-start gap-2.5" htmlFor={optInputId}>
                    <input
                      checked={isChecked}
                      className="accent-brand-primary mt-0.5 size-4 shrink-0"
                      id={optInputId}
                      name={`rfp-group-${field.fieldKey}`}
                      type="radio"
                      onChange={() => onSelectSingle(field.fieldKey, opt.optionKey)}
                    />
                    <span className="min-w-0 flex-1 space-y-0.5">
                      <span className="text-ink-primary block text-sm font-medium">
                        {opt.label}
                      </span>
                      {opt.description ? (
                        <span className="text-ink-muted block text-xs text-pretty">
                          {opt.description}
                        </span>
                      ) : null}
                      {opt.linkedAddOn ? (
                        <span className="text-brand-primary mt-1 inline-flex items-center gap-1 text-xs font-medium tabular-nums">
                          <Link2 aria-hidden="true" className="size-3.5 shrink-0" />
                          <span>
                            {formatLinkedAddOnBadge(basePriceAmount, currency, opt.linkedAddOn)}
                          </span>
                        </span>
                      ) : null}
                    </span>
                  </label>
                ) : (
                  <div className="space-y-1">
                    <Checkbox
                      checked={isChecked}
                      description={opt.description}
                      id={optInputId}
                      label={opt.label}
                      onCheckedChange={() => onToggleMultiple(field.fieldKey, opt.optionKey)}
                    />
                    {opt.linkedAddOn ? (
                      <span className="text-brand-primary inline-flex items-center gap-1 ps-7 text-xs font-medium tabular-nums">
                        <Link2 aria-hidden="true" className="size-3.5 shrink-0" />
                        <span>
                          {formatLinkedAddOnBadge(basePriceAmount, currency, opt.linkedAddOn)}
                        </span>
                      </span>
                    ) : null}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </fieldset>
    </Card>
  )
}

function PreviewFilesCard({
  field,
  index,
  onAdjustFileSlot,
  reqBadge,
  totalSimulatedFiles,
  usedInField,
}: {
  readonly field: PreviewPublicField
  readonly index: number
  readonly reqBadge: React.ReactNode
  readonly totalSimulatedFiles: number
  readonly usedInField: number
  readonly onAdjustFileSlot: (slotKey: string, maxSlotFiles: number, delta: 1 | -1) => void
}) {
  const fileConstraints = field.constraints as {
    readonly allowedContentTypes: readonly RequestFormAttachmentContentType[]
    readonly maxFiles: number
    readonly maxSizeBytes: number
  }
  const maxFiles = Math.max(1, Math.min(MAX_TOTAL_BRIEF_FILES, fileConstraints.maxFiles))

  return (
    <Card className="space-y-2.5" padding="md">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink-primary text-sm font-semibold">
          {index + 1}. {field.label}
        </p>
        {reqBadge}
      </div>
      {field.description ? (
        <p className="text-ink-muted text-xs text-pretty">{field.description}</p>
      ) : null}
      {field.helpText ? (
        <p className="text-ink-secondary text-xs text-pretty">{field.helpText}</p>
      ) : null}
      <div className="border-border-strong bg-surface-work space-y-2 rounded-xl border border-dashed p-3 text-xs">
        <div className="flex items-center gap-2">
          <Upload aria-hidden="true" className="text-brand-primary size-4 shrink-0" />
          <p className="text-ink-primary font-medium">
            Simulasi upload kontekstual (tanpa reservasi file)
          </p>
        </div>
        <p className="text-ink-secondary tabular-nums">
          Maksimal {maxFiles} file ({formatAllowedMimeList(fileConstraints.allowedContentTypes)}),
          ukuran maksimal {formatBytesHuman(fileConstraints.maxSizeBytes)} per file.
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-ink-primary font-semibold tabular-nums">
            Terpilih di kolom ini: {usedInField}/{maxFiles} file
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              aria-label={`Kurangi contoh file untuk ${field.label}`}
              disabled={usedInField <= 0}
              size="sm"
              variant="outline"
              onClick={() => onAdjustFileSlot(field.fieldKey, maxFiles, -1)}
            >
              Kurangi
            </Button>
            <Button
              aria-label={`Tambah contoh file untuk ${field.label}`}
              disabled={usedInField >= maxFiles || totalSimulatedFiles >= MAX_TOTAL_BRIEF_FILES}
              size="sm"
              variant="outline"
              onClick={() => onAdjustFileSlot(field.fieldKey, maxFiles, 1)}
            >
              Tambah contoh file
            </Button>
          </div>
        </div>
      </div>
    </Card>
  )
}

function PreviewSimpleInputCard({
  field,
  index,
  onTextChange,
  reqBadge,
  textAnswer,
}: {
  readonly field: PreviewPublicField
  readonly index: number
  readonly reqBadge: React.ReactNode
  readonly textAnswer: string
  readonly onTextChange: (fieldKey: string, value: string) => void
}) {
  const inputId = `rfp-${field.fieldKey}`
  const isLongText = field.answerType === 'text' && field.textStyle === 'long_text'
  const inputType = field.answerType === 'date' ? 'date' : 'text'
  const placeholder = field.placeholder ?? (field.answerType === 'date' ? 'YYYY-MM-DD' : undefined)
  const suffix =
    field.answerType === 'number' && field.unitLabel ? (
      <span className="text-xs font-medium">{field.unitLabel}</span>
    ) : undefined

  return (
    <Card className="space-y-2" padding="md">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-ink-primary text-sm font-semibold" htmlFor={inputId}>
          {index + 1}. {field.label}
        </label>
        {reqBadge}
      </div>
      {field.description ? (
        <p className="text-ink-muted text-xs text-pretty">{field.description}</p>
      ) : null}
      {isLongText ? (
        <Textarea
          id={inputId}
          placeholder={field.placeholder}
          rows={3}
          value={textAnswer}
          onChange={event => onTextChange(field.fieldKey, event.target.value)}
        />
      ) : (
        <TextInput
          className={field.answerType === 'text' ? undefined : 'tabular-nums'}
          id={inputId}
          inputMode={field.answerType === 'number' ? 'decimal' : undefined}
          placeholder={placeholder}
          suffix={suffix}
          type={inputType}
          value={textAnswer}
          onChange={event => onTextChange(field.fieldKey, event.target.value)}
        />
      )}
    </Card>
  )
}

function PreviewFieldCard({
  basePriceAmount,
  choiceAnswers,
  currency,
  field,
  fileCountsBySlot,
  index,
  onAdjustFileSlot,
  onSelectSingle,
  onTextChange,
  onToggleMultiple,
  textAnswer,
  totalSimulatedFiles,
}: {
  readonly basePriceAmount: number
  readonly choiceAnswers: Readonly<Record<string, readonly string[]>>
  readonly currency: string
  readonly field: PreviewPublicField
  readonly fileCountsBySlot: Readonly<Record<string, number>>
  readonly index: number
  readonly textAnswer: string
  readonly totalSimulatedFiles: number
  readonly onAdjustFileSlot: (slotKey: string, maxSlotFiles: number, delta: 1 | -1) => void
  readonly onSelectSingle: (fieldKey: string, optionKey: string) => void
  readonly onTextChange: (fieldKey: string, value: string) => void
  readonly onToggleMultiple: (fieldKey: string, optionKey: string) => void
}) {
  const reqBadge = (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium',
        field.required
          ? 'border-brand-primary-border bg-brand-primary-soft text-brand-primary'
          : 'border-border-subtle bg-surface-subtle text-ink-secondary',
      )}
    >
      {field.required ? 'Wajib' : 'Opsional'}
    </span>
  )

  if (field.answerType === 'choice') {
    return (
      <PreviewChoiceCard
        basePriceAmount={basePriceAmount}
        currency={currency}
        field={field}
        index={index}
        reqBadge={reqBadge}
        selectedKeys={choiceAnswers[field.fieldKey] ?? []}
        onSelectSingle={onSelectSingle}
        onToggleMultiple={onToggleMultiple}
      />
    )
  }

  if (field.answerType === 'files') {
    return (
      <PreviewFilesCard
        field={field}
        index={index}
        reqBadge={reqBadge}
        totalSimulatedFiles={totalSimulatedFiles}
        usedInField={fileCountsBySlot[field.fieldKey] ?? 0}
        onAdjustFileSlot={onAdjustFileSlot}
      />
    )
  }

  return (
    <PreviewSimpleInputCard
      field={field}
      index={index}
      reqBadge={reqBadge}
      textAnswer={textAnswer}
      onTextChange={onTextChange}
    />
  )
}

function buildSingleGroupMemberMap(
  addOnGroups: readonly PublicAddOnGroup[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const map = new Map<string, ReadonlySet<string>>()
  for (const group of addOnGroups) {
    if (group.selectionMode !== 'single') continue
    const memberIds = new Set(group.options.map(opt => opt.addOnId))
    for (const opt of group.options) {
      map.set(opt.addOnId, memberIds)
    }
  }
  return map
}

function findLinkedAddOnId(
  fields: readonly PreviewPublicField[],
  fieldKey: string,
  optionKey: string,
): string | null {
  const field = fields.find(item => item.fieldKey === fieldKey)
  if (!field || field.answerType !== 'choice' || !field.options) return null
  const option = field.options.find(opt => opt.optionKey === optionKey)
  return option?.linkedAddOn?.addOnId ?? null
}

function clearConflictingLinkedChoices(
  prev: Readonly<Record<string, readonly string[]>>,
  fields: readonly PreviewPublicField[],
  conflictingAddOnIds: ReadonlySet<string>,
  keep?: { readonly fieldKey: string; readonly optionKey: string },
): Record<string, readonly string[]> {
  let changed = false
  const next: Record<string, readonly string[]> = { ...prev }
  for (const field of fields) {
    if (field.answerType !== 'choice' || !field.options) continue
    const selectedKeys = prev[field.fieldKey]
    if (!selectedKeys || selectedKeys.length === 0) continue
    const filtered = selectedKeys.filter(optKey => {
      if (keep && keep.fieldKey === field.fieldKey && keep.optionKey === optKey) return true
      const opt = field.options?.find(item => item.optionKey === optKey)
      return !(opt?.linkedAddOn && conflictingAddOnIds.has(opt.linkedAddOn.addOnId))
    })
    if (filtered.length !== selectedKeys.length) {
      changed = true
      next[field.fieldKey] = filtered
    }
  }
  return changed ? next : { ...prev }
}

function clearConflictingStandaloneAddOns(
  prev: Readonly<Record<string, number>>,
  conflictingAddOnIds: ReadonlySet<string>,
  keepAddOnId?: string,
): Record<string, number> {
  let changed = false
  const next = { ...prev }
  for (const memberId of conflictingAddOnIds) {
    if (memberId !== keepAddOnId && memberId in next) {
      delete next[memberId]
      changed = true
    }
  }
  return changed ? next : prev
}

/**
 * Dedicated strictly-public, non-mutating Client preview for the Request Form Builder (`#172`).
 *
 * - Excludes `quote_only` options, private guidance, and internal UUIDs from rendered DOM.
 * - Shows every linked public Add-on **exactly once** (through the linked Request Form choice, never
 *   duplicated in standalone Add-ons) and calculates provisional estimate locally.
 * - Enforces the shared 5-file attachment limit interactively without calling upload reservation,
 *   Brief submission, analysis enqueue, or Service publish operations.
 */
export function RequestFormClientPreview({ preview }: RequestFormClientPreviewProps) {
  const [textAnswers, setTextAnswers] = useState<Record<string, string>>({})
  const [choiceAnswers, setChoiceAnswers] = useState<Record<string, readonly string[]>>({})
  const [standaloneSelections, setStandaloneSelections] = useState<Record<string, number>>({})
  const [fileCountsBySlot, setFileCountsBySlot] = useState<Record<string, number>>({})

  const currency = preview.basePrice.currency
  const basePriceAmount = preview.basePrice.amount
  const intakeOpen = preview.workspaceIntakeOpen && preview.serviceIntakeOpen

  const totalSimulatedFiles = useMemo(
    () => Object.values(fileCountsBySlot).reduce((sum, count) => sum + count, 0),
    [fileCountsBySlot],
  )

  // Derive combined Add-on selections: linked choices contribute quantity 1 (exact 1x) + standalone selections
  const combinedSelections = useMemo(() => {
    const result: Record<string, number> = {}

    // Standalone selections (only for unlinked public Add-ons)
    for (const group of preview.standaloneAddOnGroups) {
      for (const opt of group.options) {
        const qty = standaloneSelections[opt.addOnId] ?? 0
        if (qty > 0) result[opt.addOnId] = qty
      }
    }

    // Linked choices from current Request Form simulation (strictly quantity 1, exact 1x)
    for (const field of preview.fields) {
      if (field.answerType !== 'choice' || !field.options) continue
      const selectedKeys = choiceAnswers[field.fieldKey] ?? []
      for (const opt of field.options) {
        if (opt.linkedAddOn && selectedKeys.includes(opt.optionKey)) {
          result[opt.linkedAddOn.addOnId] = 1
        }
      }
    }

    return result
  }, [choiceAnswers, preview.fields, preview.standaloneAddOnGroups, standaloneSelections])

  const estimate = useMemo(
    () => computeProvisionalEstimate(preview.pricingBasis, combinedSelections),
    [combinedSelections, preview.pricingBasis],
  )

  const singleGroupMembersByAddOnId = useMemo(
    () => buildSingleGroupMemberMap(preview.pricingBasis.addOnGroups),
    [preview.pricingBasis.addOnGroups],
  )

  function handleSelectSingleChoice(fieldKey: string, optionKey: string) {
    const linkedAddOnId = findLinkedAddOnId(preview.fields, fieldKey, optionKey)
    const conflictingMembers = linkedAddOnId
      ? singleGroupMembersByAddOnId.get(linkedAddOnId)
      : undefined
    if (conflictingMembers) {
      setStandaloneSelections(prev => clearConflictingStandaloneAddOns(prev, conflictingMembers))
    }
    setChoiceAnswers(prev => {
      const cleaned = conflictingMembers
        ? clearConflictingLinkedChoices(prev, preview.fields, conflictingMembers, {
            fieldKey,
            optionKey,
          })
        : prev
      return {
        ...cleaned,
        [fieldKey]: [optionKey],
      }
    })
  }

  function handleToggleMultipleChoice(fieldKey: string, optionKey: string) {
    const current = choiceAnswers[fieldKey] ?? []
    if (current.includes(optionKey)) {
      setChoiceAnswers(prev => {
        const prevList = prev[fieldKey] ?? []
        return {
          ...prev,
          [fieldKey]: prevList.filter(k => k !== optionKey),
        }
      })
      return
    }

    const field = preview.fields.find(item => item.fieldKey === fieldKey)
    const maxSelections = field ? getMultipleChoiceMaxSelections(field) : null
    const linkedAddOnId = findLinkedAddOnId(preview.fields, fieldKey, optionKey)
    const conflictingMembers = linkedAddOnId
      ? singleGroupMembersByAddOnId.get(linkedAddOnId)
      : undefined

    const cleanedChoiceAnswers = conflictingMembers
      ? clearConflictingLinkedChoices(choiceAnswers, preview.fields, conflictingMembers, {
          fieldKey,
          optionKey,
        })
      : choiceAnswers
    const cleanedFieldSelections = cleanedChoiceAnswers[fieldKey] ?? []
    if (maxSelections !== null && cleanedFieldSelections.length >= maxSelections) {
      return
    }

    if (conflictingMembers) {
      setStandaloneSelections(prev => clearConflictingStandaloneAddOns(prev, conflictingMembers))
    }
    setChoiceAnswers({
      ...cleanedChoiceAnswers,
      [fieldKey]: [...cleanedFieldSelections, optionKey],
    })
  }

  function handleToggleStandaloneOption(
    group: PublicAddOnGroup,
    opt: PublicAddOnGroup['options'][number],
    checked: boolean,
  ) {
    const conflictingMembers =
      checked && group.selectionMode === 'single'
        ? singleGroupMembersByAddOnId.get(opt.addOnId)
        : undefined
    if (conflictingMembers) {
      setChoiceAnswers(prev =>
        clearConflictingLinkedChoices(prev, preview.fields, conflictingMembers),
      )
    }
    setStandaloneSelections(prev => {
      const next = { ...prev }
      if (group.selectionMode === 'single') {
        for (const sibling of group.options) {
          delete next[sibling.addOnId]
        }
        if (conflictingMembers) {
          for (const memberId of conflictingMembers) {
            delete next[memberId]
          }
        }
      }
      if (checked) {
        next[opt.addOnId] = Math.min(Math.max(1, opt.defaultQuantity || 1), opt.maxQuantity)
      } else {
        delete next[opt.addOnId]
      }
      return next
    })
  }

  function handleAdjustFileSlot(slotKey: string, maxSlotFiles: number, delta: 1 | -1) {
    setFileCountsBySlot(prev => {
      const current = prev[slotKey] ?? 0
      const total = Object.values(prev).reduce((sum, count) => sum + count, 0)
      if (delta === 1) {
        if (current >= maxSlotFiles || total >= MAX_TOTAL_BRIEF_FILES) return prev
        return { ...prev, [slotKey]: current + 1 }
      }
      if (current <= 0) return prev
      return { ...prev, [slotKey]: current - 1 }
    })
  }

  function handleResetSimulation() {
    setTextAnswers({})
    setChoiceAnswers({})
    setStandaloneSelections({})
    setFileCountsBySlot({})
  }

  return (
    <div className="space-y-4">
      <div
        className="border-brand-primary-border bg-brand-primary-soft text-ink-primary flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm"
        role="note"
      >
        <p className="text-pretty">
          <strong>Mode pratinjau klien untuk form brief.</strong> Simulasi lokal ini tidak memesan
          upload file, tidak mengirim brief, tidak memicu analisis, dan tidak memublikasikan
          layanan. Opsi khusus Quote, panduan privat, dan pengenal internal disembunyikan.
        </p>
        <span className="border-border-subtle bg-surface-card text-ink-primary inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold">
          {intakeOpen ? 'Penerimaan brief terbuka' : 'Penerimaan brief ditutup'}
        </span>
      </div>

      <div className="border-border-subtle bg-surface-canvas rounded-2xl border p-4 shadow-xs sm:p-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] lg:items-start">
          {/* Left: Client Brief form preview (5 core system fields + ordered custom fields) */}
          <div className="min-w-0 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-ink-primary text-xl font-bold tracking-[-0.025em] text-balance">
                Form brief untuk {preview.serviceName}
              </h2>
              <p className="text-ink-secondary text-sm">Oleh {preview.publicDesignerName}</p>
            </div>

            {/* 5 Core system fields outside the builder */}
            <Card className="bg-surface-work space-y-3" padding="md">
              <div>
                <h3 className="font-display text-ink-primary text-sm font-bold">
                  Informasi inti brief (otomatis dari sistem)
                </h3>
                <p className="text-ink-muted text-xs text-pretty">
                  Bagian ini disediakan otomatis di setiap brief klien dan berada di luar builder.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {CORE_SYSTEM_BRIEF_FIELDS.map(coreField => (
                  <div
                    key={coreField.id}
                    className="border-border-subtle bg-surface-card rounded-lg border px-3 py-2 text-xs"
                  >
                    <p className="text-ink-primary font-semibold">{coreField.label}</p>
                    <p className="text-ink-muted mt-0.5 text-pretty">{coreField.hint}</p>
                  </div>
                ))}
              </div>
              <div className="border-border-subtle bg-surface-card flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
                <div className="min-w-0">
                  <p className="text-ink-primary font-semibold">Simulasi lampiran umum brief</p>
                  <p className="text-ink-muted tabular-nums">
                    Terpakai {fileCountsBySlot.general ?? 0} file di lampiran umum (total gabungan{' '}
                    {totalSimulatedFiles}/{MAX_TOTAL_BRIEF_FILES} file)
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    aria-label="Kurangi contoh lampiran umum"
                    disabled={(fileCountsBySlot.general ?? 0) <= 0}
                    size="sm"
                    variant="outline"
                    onClick={() => handleAdjustFileSlot('general', MAX_TOTAL_BRIEF_FILES, -1)}
                  >
                    Kurangi
                  </Button>
                  <Button
                    aria-label="Tambah contoh lampiran umum"
                    disabled={totalSimulatedFiles >= MAX_TOTAL_BRIEF_FILES}
                    size="sm"
                    variant="outline"
                    onClick={() => handleAdjustFileSlot('general', MAX_TOTAL_BRIEF_FILES, 1)}
                  >
                    Tambah contoh file
                  </Button>
                </div>
              </div>
            </Card>

            {/* Ordered Designer Request Form fields */}
            <div className="space-y-4">
              <h3 className="font-display text-ink-primary text-base font-bold">
                Pertanyaan tambahan desainer
              </h3>

              {preview.fields.length === 0 ? (
                <Card className="bg-surface-card text-ink-secondary text-sm" padding="md">
                  Layanan ini tidak memiliki pertanyaan tambahan. Klien langsung mengisi informasi
                  inti brief di atas.
                </Card>
              ) : (
                preview.fields.map((field, index) => (
                  <PreviewFieldCard
                    key={field.fieldKey}
                    basePriceAmount={basePriceAmount}
                    choiceAnswers={choiceAnswers}
                    currency={currency}
                    field={field}
                    fileCountsBySlot={fileCountsBySlot}
                    index={index}
                    textAnswer={textAnswers[field.fieldKey] ?? ''}
                    totalSimulatedFiles={totalSimulatedFiles}
                    onAdjustFileSlot={handleAdjustFileSlot}
                    onSelectSingle={handleSelectSingleChoice}
                    onTextChange={(key, value) =>
                      setTextAnswers(prev => ({ ...prev, [key]: value }))
                    }
                    onToggleMultiple={handleToggleMultipleChoice}
                  />
                ))
              )}

              {/* Standalone unlinked public Add-ons (strictly excluding linked choices so each appears 1x) */}
              {preview.standaloneAddOnGroups.length > 0 ? (
                <Card className="space-y-3" padding="md">
                  <div>
                    <h3 className="font-display text-ink-primary text-sm font-bold">
                      Add-on tambahan (di luar pilihan form)
                    </h3>
                    <p className="text-ink-muted text-xs text-pretty">
                      Add-on yang sudah terhubung ke pertanyaan form di atas tidak diulang di sini.
                    </p>
                  </div>
                  <div className="space-y-3">
                    {preview.standaloneAddOnGroups.map((group, gIdx) => (
                      <fieldset key={group.groupId} className="space-y-2">
                        <legend className="text-ink-primary text-xs font-semibold">
                          {group.label} ({group.required ? 'Wajib' : 'Opsional'})
                        </legend>
                        <div className="space-y-1.5">
                          {group.options.map((opt, oIdx) => {
                            const qty = standaloneSelections[opt.addOnId] ?? 0
                            const isSelected = qty > 0
                            const unit = resolveUnitAmountBigInt(basePriceAmount, opt)
                            const priceText = unit.ok
                              ? `+${formatUiMoney({ amount: unit.unitAmount, currency })}${opt.maxQuantity > 1 ? '/unit' : ''}`
                              : 'Perlu diperiksa'
                            const daysText = opt.additionalTurnaround.enabled
                              ? `, +${opt.additionalTurnaround.workingDaysPerUnit} hari`
                              : ''
                            const decDisabled =
                              group.selectionMode === 'single' && group.required && qty <= 1
                            return (
                              <div
                                key={opt.addOnId}
                                className="border-border-subtle bg-surface-work flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                              >
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <Checkbox
                                    checked={isSelected}
                                    id={`rfp-sa-input-${gIdx}-${oIdx}`}
                                    label={opt.label}
                                    onCheckedChange={checked =>
                                      handleToggleStandaloneOption(group, opt, checked)
                                    }
                                  />
                                  <span className="text-ink-secondary block ps-7 font-medium tabular-nums">
                                    {priceText}
                                    {opt.maxQuantity > 1 ? `, maks. ${opt.maxQuantity}` : ''}
                                    {daysText}
                                  </span>
                                </div>
                                {isSelected && opt.maxQuantity > 1 ? (
                                  <div
                                    aria-label={`Jumlah ${opt.label}`}
                                    className="border-border-strong bg-surface-card inline-flex shrink-0 items-center gap-1 rounded-lg border p-0.5"
                                  >
                                    <Button
                                      aria-label={`Kurangi jumlah ${opt.label}`}
                                      className="min-h-7 min-w-7 border-0 px-1.5 py-0.5 text-xs"
                                      disabled={decDisabled}
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => {
                                        setStandaloneSelections(prev => {
                                          const next = { ...prev }
                                          const nextQty = qty - 1
                                          if (nextQty <= 0) {
                                            if (
                                              group.selectionMode === 'single' &&
                                              group.required
                                            ) {
                                              next[opt.addOnId] = 1
                                            } else {
                                              delete next[opt.addOnId]
                                            }
                                          } else {
                                            next[opt.addOnId] = nextQty
                                          }
                                          return next
                                        })
                                      }}
                                    >
                                      -
                                    </Button>
                                    <span className="text-ink-primary min-w-5 text-center text-xs font-semibold tabular-nums">
                                      {qty}
                                    </span>
                                    <Button
                                      aria-label={`Tambah jumlah ${opt.label}`}
                                      className="min-h-7 min-w-7 border-0 px-1.5 py-0.5 text-xs"
                                      disabled={qty >= opt.maxQuantity}
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => {
                                        setStandaloneSelections(prev => ({
                                          ...prev,
                                          [opt.addOnId]: Math.min(opt.maxQuantity, qty + 1),
                                        }))
                                      }}
                                    >
                                      +
                                    </Button>
                                  </div>
                                ) : null}
                              </div>
                            )
                          })}
                        </div>
                      </fieldset>
                    ))}
                  </div>
                </Card>
              ) : null}
            </div>
          </div>

          {/* Right: Sticky Provisional Estimate + Shared 5-file budget + Non-mutating guard */}
          <Card className="space-y-4 lg:sticky lg:top-20" padding="md">
            <div>
              <h3 className="font-display text-ink-primary text-base font-bold">
                Ringkasan estimasi sementara
              </h3>
              <p className="text-ink-muted mt-0.5 text-xs text-pretty">
                Pilihan form yang terhubung ke add-on publik langsung diperhitungkan tepat satu
                kali.
              </p>
            </div>

            <div
              aria-live="polite"
              className="border-brand-primary-border bg-surface-canvas space-y-2 rounded-xl border p-3.5 text-xs"
            >
              <div className="text-ink-secondary flex items-center justify-between">
                <span>Harga dasar</span>
                <span className="text-ink-primary font-semibold tabular-nums">
                  {formatUiMoney(preview.basePrice)}
                </span>
              </div>

              {estimate.lines.map(line => (
                <div
                  key={line.addOnId}
                  className="text-ink-secondary flex items-center justify-between gap-2"
                >
                  <span className="min-w-0 truncate">
                    {line.label}
                    {line.quantity > 1 ? ` x${line.quantity}` : ''}
                  </span>
                  <span className="text-ink-primary shrink-0 font-medium tabular-nums">
                    +{formatUiMoney({ amount: line.lineAmount, currency })}
                    {line.additionalWorkingDays > 0 ? `, +${line.additionalWorkingDays} hari` : ''}
                  </span>
                </div>
              ))}

              {estimate.valid ? (
                <div className="border-border-subtle flex items-baseline justify-between gap-2 border-t pt-2.5">
                  <div>
                    <p className="text-ink-primary font-semibold">Total estimasi</p>
                    <p className="text-ink-muted tabular-nums">
                      {estimate.totalWorkingDays} hari kerja
                    </p>
                  </div>
                  <span className="font-display text-brand-primary text-lg font-bold tabular-nums">
                    {formatUiMoney({
                      amount: estimate.totalAmount,
                      currency,
                    })}
                  </span>
                </div>
              ) : (
                <div className="border-border-subtle space-y-1 border-t pt-2.5">
                  <p className="text-ink-primary font-semibold">Estimasi belum lengkap</p>
                  <p className="text-ink-muted text-pretty">
                    Lengkapi semua pilihan wajib untuk melihat total estimasi.
                  </p>
                </div>
              )}
            </div>

            <div className="border-border-subtle bg-surface-work space-y-1 rounded-xl border p-3 text-xs">
              <p className="text-ink-primary font-semibold tabular-nums">
                Kuota upload gabungan: {totalSimulatedFiles} dari {MAX_TOTAL_BRIEF_FILES} file
              </p>
              <p className="text-ink-muted text-pretty">
                {totalSimulatedFiles >= MAX_TOTAL_BRIEF_FILES
                  ? 'Kuota gabungan 5 file per brief sudah penuh.'
                  : 'Semua pertanyaan upload dan lampiran umum berbagi kuota gabungan 5 file.'}
              </p>
            </div>

            <div className="space-y-2">
              <Button disabled fullWidth size="sm" variant="primary">
                Kirim brief (nonaktif di pratinjau)
              </Button>
              <Button
                fullWidth
                leftIcon={<RotateCcw aria-hidden="true" className="size-3.5" />}
                size="sm"
                variant="outline"
                onClick={handleResetSimulation}
              >
                Atur ulang simulasi form
              </Button>
              <p className="text-ink-muted text-xs text-pretty">
                Pratinjau klien tidak dapat memesan upload file, mengirim brief, memicu analisis,
                atau memublikasikan layanan.
              </p>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
