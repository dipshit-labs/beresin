'use client'

import type { ServiceAuthoringDraft, ValidationIssue } from './service-authoring-model'
import type {
  AddOnSelectionMode,
  AddOnVisibility,
  AuthorizedAddOnGroup,
  AuthorizedAddOnOption,
} from '@/lib/api/service-authoring-v2'

import { AlertDialog as BaseAlertDialog } from '@base-ui/react/alert-dialog'
import { Switch as BaseSwitch } from '@base-ui/react/switch'
import { ArrowDown, ArrowUp, Link2, Lock, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

import { formatIdrDigitsInput, formatUiMoney, parseDigitsInput } from './iso-4217'
import { createBlockUuid } from './lexical-terms'
import { resolveUnitAmountBigInt, slugifyServiceName } from './service-authoring-model'

export interface PricingAddOnsSectionProps {
  readonly currency: string
  readonly disabled?: boolean
  readonly draft: ServiceAuthoringDraft
  readonly isNewService: boolean
  readonly issues: readonly ValidationIssue[]
  readonly onChange: (next: ServiceAuthoringDraft) => void
  readonly serverFieldErrors: Readonly<Record<string, string>>
}

function findFieldError(
  issues: readonly ValidationIssue[],
  serverFieldErrors: Readonly<Record<string, string>>,
  fieldId: string,
  pointerKeys?: string | readonly string[],
): string | null {
  const local = issues.find(issue => issue.fieldId === fieldId)
  if (local) return local.message
  if (!pointerKeys) return null
  const keys = typeof pointerKeys === 'string' ? [pointerKeys] : pointerKeys
  for (const key of keys) {
    if (serverFieldErrors[key]) return serverFieldErrors[key]
  }
  return null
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
    ? ` · +${option.additionalTurnaround.workingDaysPerUnit} hari kerja/unit`
    : ''
  return `${priceText}${daysText}`
}

function OptionUnitValueField({
  basePriceAmount,
  currency,
  disabled,
  onUpdate,
  optValError,
  option,
}: {
  readonly basePriceAmount: number
  readonly currency: string
  readonly disabled: boolean
  readonly option: AuthorizedAddOnOption
  readonly optValError: string | null
  readonly onUpdate: (updater: (opt: AuthorizedAddOnOption) => AuthorizedAddOnOption) => void
}) {
  return (
    <div>
      <label
        className="mb-1 block text-xs font-semibold text-(--m04-ink-secondary)"
        htmlFor={`opt-val-${option.addOnId}`}
      >
        {option.unitRule.kind === 'fixed'
          ? currency === 'IDR'
            ? `Nominal per unit (${currency})`
            : `Unit terkecil per unit (${currency})`
          : 'Basis points (100 bps = 1%)'}
      </label>
      {option.unitRule.kind === 'fixed' ? (
        <input
          aria-invalid={optValError ? 'true' : undefined}
          className="m04-input m04-tabular"
          disabled={disabled}
          id={`opt-val-${option.addOnId}`}
          inputMode="numeric"
          type="text"
          onChange={event =>
            onUpdate(cur => ({
              ...cur,
              unitRule: {
                kind: 'fixed',
                unitAmount: { amount: parseDigitsInput(event.target.value), currency },
              },
            }))
          }
          value={
            currency === 'IDR'
              ? formatIdrDigitsInput(option.unitRule.unitAmount.amount)
              : String(option.unitRule.unitAmount.amount)
          }
        />
      ) : (
        <div className="relative flex items-center">
          <input
            aria-invalid={optValError ? 'true' : undefined}
            className="m04-input m04-tabular pr-14"
            disabled={disabled}
            id={`opt-val-${option.addOnId}`}
            inputMode="numeric"
            min={0}
            step={50}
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
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-3 text-xs font-medium text-(--m04-ink-muted)"
          >
            bps
          </span>
        </div>
      )}
      {optValError ? (
        <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)">{optValError}</p>
      ) : (
        <p className="m04-tabular mt-1 text-[11px] text-(--m04-ink-muted)">
          {option.unitRule.kind === 'percentage'
            ? `${(option.unitRule.basisPoints / 100).toFixed(2)}% harga dasar · `
            : ''}
          {formatOptionResolvedSummary(basePriceAmount, currency, option)}
        </p>
      )}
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
  readonly optDaysError: string | null
  readonly option: AuthorizedAddOnOption
  readonly onUpdate: (updater: (opt: AuthorizedAddOnOption) => AuthorizedAddOnOption) => void
}) {
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-(--m04-border-hairline) pt-3">
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-(--m04-ink-primary)">
          <input
            checked={option.additionalTurnaround.enabled}
            className="size-4 accent-(--m04-accent)"
            disabled={disabled}
            type="checkbox"
            onChange={event =>
              onUpdate(cur => ({
                ...cur,
                additionalTurnaround: event.target.checked
                  ? { enabled: true, workingDaysPerUnit: 1 }
                  : { enabled: false },
              }))
            }
          />
          <span>Tambah estimasi hari kerja per unit</span>
        </label>

        {option.additionalTurnaround.enabled ? (
          <div className="flex items-center gap-2">
            <label
              className="text-xs font-medium text-(--m04-ink-secondary)"
              htmlFor={`opt-days-${option.addOnId}`}
            >
              Hari kerja/unit
            </label>
            <input
              aria-invalid={optDaysError ? 'true' : undefined}
              className="m04-input m04-tabular min-h-8 w-20 py-1 text-sm"
              disabled={disabled}
              id={`opt-days-${option.addOnId}`}
              inputMode="numeric"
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
          <span className="text-xs text-(--m04-ink-muted)">Menambah 0 hari kerja</span>
        )}
      </div>
      {optDaysError ? (
        <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)">{optDaysError}</p>
      ) : null}
    </>
  )
}

function AddOnOptionEditorCard({
  basePriceAmount,
  currency,
  disabled,
  groupIndex,
  issues,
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
  readonly groupIndex: number
  readonly issues: readonly ValidationIssue[]
  readonly option: AuthorizedAddOnOption
  readonly optionIndex: number
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly totalOptions: number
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

  return (
    <div
      className={`rounded-lg border p-3.5 ${
        isQuoteOnly
          ? 'border-(--m04-private-border) bg-(--m04-bg-private)'
          : 'border-(--m04-border-hairline) bg-(--m04-bg-surface)'
      }`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`m04-pill ${isQuoteOnly ? 'm04-pill-private' : 'm04-pill-accent'}`}>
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
            <span className="m04-pill m04-pill-success">
              <Link2 aria-hidden="true" className="size-3" />
              <span>Terhubung ke form brief</span>
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1">
          <button
            aria-label={`Pindahkan opsi ${option.label || optionIndex + 1} ke atas`}
            className="m04-btn min-h-8 min-w-8 px-2 py-1 text-xs"
            disabled={disabled || optionIndex === 0}
            type="button"
            onClick={() => onMove(-1)}
          >
            <ArrowUp aria-hidden="true" className="size-3.5" />
          </button>
          <button
            aria-label={`Pindahkan opsi ${option.label || optionIndex + 1} ke bawah`}
            className="m04-btn min-h-8 min-w-8 px-2 py-1 text-xs"
            disabled={disabled || optionIndex === totalOptions - 1}
            type="button"
            onClick={() => onMove(1)}
          >
            <ArrowDown aria-hidden="true" className="size-3.5" />
          </button>
          <button
            aria-label={`Hapus opsi ${option.label || optionIndex + 1}`}
            className="m04-btn min-h-8 min-w-8 px-2 py-1 text-xs text-(--m04-danger-fg)"
            disabled={disabled || totalOptions <= 1}
            type="button"
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label
            className="mb-1 block text-xs font-semibold text-(--m04-ink-secondary)"
            htmlFor={`opt-label-${option.addOnId}`}
          >
            Nama opsi
          </label>
          <input
            aria-invalid={optLabelError ? 'true' : undefined}
            className="m04-input"
            disabled={disabled}
            id={`opt-label-${option.addOnId}`}
            placeholder="Contoh: File sumber PSD/AI"
            type="text"
            value={option.label}
            onChange={event => onUpdate(cur => ({ ...cur, label: event.target.value }))}
          />
          {optLabelError ? (
            <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)">{optLabelError}</p>
          ) : null}
        </div>

        <div className="sm:col-span-2">
          <label
            className="mb-1 block text-xs font-semibold text-(--m04-ink-secondary)"
            htmlFor={`opt-desc-${option.addOnId}`}
          >
            Deskripsi singkat opsi (opsional)
          </label>
          <input
            className="m04-input text-xs"
            disabled={disabled}
            id={`opt-desc-${option.addOnId}`}
            maxLength={300}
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
          <label
            className="mb-1 block text-xs font-semibold text-(--m04-ink-secondary)"
            htmlFor={`opt-vis-${option.addOnId}`}
          >
            Visibilitas
          </label>
          <select
            aria-invalid={optVisError ? 'true' : undefined}
            className="m04-input text-sm"
            disabled={disabled}
            id={`opt-vis-${option.addOnId}`}
            value={option.visibility}
            onChange={event =>
              onUpdate(cur => ({ ...cur, visibility: event.target.value as AddOnVisibility }))
            }
          >
            <option value="client_selectable">Bisa dipilih klien</option>
            <option disabled={hasLinkedForm} value="quote_only">
              Khusus Quote (privat)
            </option>
          </select>
          {hasLinkedForm ? (
            <p className="mt-1 text-[11px] text-(--m04-ink-muted)">
              Opsi yang terhubung ke form brief harus tetap bisa dipilih klien.
            </p>
          ) : null}
          {optVisError ? (
            <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)">{optVisError}</p>
          ) : null}
        </div>

        <div>
          <label
            className="mb-1 block text-xs font-semibold text-(--m04-ink-secondary)"
            htmlFor={`opt-kind-${option.addOnId}`}
          >
            Jenis harga satuan
          </label>
          <select
            className="m04-input text-sm"
            disabled={disabled}
            id={`opt-kind-${option.addOnId}`}
            value={option.unitRule.kind}
            onChange={event => {
              const nextKind = event.target.value as 'fixed' | 'percentage'
              onUpdate(cur => ({
                ...cur,
                unitRule:
                  nextKind === 'fixed'
                    ? { kind: 'fixed', unitAmount: { amount: 50_000, currency } }
                    : { basisPoints: 1000, kind: 'percentage' },
              }))
            }}
          >
            <option value="fixed">Nominal tetap ({currency})</option>
            <option value="percentage">Persentase (bps harga dasar)</option>
          </select>
        </div>

        <OptionUnitValueField
          basePriceAmount={basePriceAmount}
          currency={currency}
          disabled={disabled}
          option={option}
          optValError={optValError}
          onUpdate={onUpdate}
        />

        <div>
          <label
            className="mb-1 block text-xs font-semibold text-(--m04-ink-secondary)"
            htmlFor={`opt-maxqty-${option.addOnId}`}
          >
            Batas maks. jumlah
          </label>
          <input
            aria-invalid={optMaxQtyError ? 'true' : undefined}
            className="m04-input m04-tabular"
            disabled={disabled}
            id={`opt-maxqty-${option.addOnId}`}
            inputMode="numeric"
            min={1}
            type="number"
            value={option.maxQuantity}
            onChange={event => {
              const parsed = Number.parseInt(event.target.value, 10)
              onUpdate(cur => ({ ...cur, maxQuantity: Number.isFinite(parsed) ? parsed : 0 }))
            }}
          />
          {optMaxQtyError ? (
            <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)">{optMaxQtyError}</p>
          ) : (
            <p className="mt-1 text-[11px] text-(--m04-ink-muted)">Jumlah awal selalu 1.</p>
          )}
        </div>
      </div>

      <OptionTurnaroundRow
        disabled={disabled}
        optDaysError={optDaysError}
        option={option}
        onUpdate={onUpdate}
      />

      <div className="mt-3 border-t border-(--m04-border-hairline) pt-3">
        <label
          className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-(--m04-private-fg)"
          htmlFor={`opt-guidance-${option.addOnId}`}
        >
          <Lock aria-hidden="true" className="size-3.5" />
          <span>Panduan privat Commission Agent untuk opsi ini (opsional)</span>
        </label>
        <input
          className="m04-input text-xs"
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

function BasePriceAndTurnaroundRow({
  basePriceError,
  currency,
  disabled,
  draft,
  onUpdateDraft,
  turnaroundError,
}: {
  readonly basePriceError: string | null
  readonly currency: string
  readonly disabled: boolean
  readonly draft: ServiceAuthoringDraft
  readonly turnaroundError: string | null
  readonly onUpdateDraft: (patch: Partial<ServiceAuthoringDraft>) => void
}) {
  return (
    <>
      <div>
        <label
          className="mb-1.5 block text-sm font-medium text-(--m04-ink-primary)"
          htmlFor="field-base-price"
        >
          {currency === 'IDR'
            ? `Harga dasar (${currency})`
            : `Harga dasar dalam unit terkecil (${currency})`}
        </label>
        <div className="relative flex items-center">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-3 text-sm font-semibold text-(--m04-ink-muted)"
          >
            {currency === 'IDR' ? 'Rp' : currency}
          </span>
          <input
            aria-describedby={basePriceError ? 'err-base-price' : 'hint-base-price'}
            aria-invalid={basePriceError ? 'true' : undefined}
            className={`m04-input m04-tabular ${currency === 'IDR' ? 'pl-10' : 'pl-14'}`}
            disabled={disabled}
            id="field-base-price"
            inputMode="numeric"
            placeholder="500.000"
            type="text"
            onChange={event =>
              onUpdateDraft({
                basePrice: {
                  amount: parseDigitsInput(event.target.value),
                  currency: draft.basePrice.currency,
                },
              })
            }
            value={
              currency === 'IDR'
                ? formatIdrDigitsInput(draft.basePrice.amount)
                : String(draft.basePrice.amount)
            }
          />
        </div>
        {basePriceError ? (
          <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)" id="err-base-price">
            {basePriceError}
          </p>
        ) : null}
        <p className="mt-1 text-xs leading-relaxed text-(--m04-ink-muted)" id="hint-base-price">
          Persen add-on dihitung dari harga dasar saja (tanpa ditumpuk). Pembulatan setengah ke atas
          per unit.
        </p>
      </div>

      <div>
        <label
          className="mb-1.5 block text-sm font-medium text-(--m04-ink-primary)"
          htmlFor="field-base-turnaround"
        >
          Estimasi pengerjaan awal
        </label>
        <div className="relative flex items-center">
          <input
            aria-describedby={turnaroundError ? 'err-base-turnaround' : 'hint-base-turnaround'}
            aria-invalid={turnaroundError ? 'true' : undefined}
            className="m04-input m04-tabular pr-24"
            disabled={disabled}
            id="field-base-turnaround"
            inputMode="numeric"
            min={1}
            type="number"
            value={draft.baseEstimatedTurnaroundWorkingDays}
            onChange={event => {
              const parsed = Number.parseInt(event.target.value, 10)
              onUpdateDraft({
                baseEstimatedTurnaroundWorkingDays: Number.isFinite(parsed) ? parsed : 0,
              })
            }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-3 text-xs font-medium text-(--m04-ink-muted)"
          >
            hari kerja
          </span>
        </div>
        {turnaroundError ? (
          <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)" id="err-base-turnaround">
            {turnaroundError}
          </p>
        ) : null}
        <p
          className="mt-1 text-xs leading-relaxed text-(--m04-ink-muted)"
          id="hint-base-turnaround"
        >
          Dihitung dari tanggal mulai yang disepakati, bukan tanggal brief masuk.
        </p>
      </div>
    </>
  )
}

function BasicServiceCard({
  currency,
  disabled,
  draft,
  issues,
  onTouchSlug,
  onUpdateDraft,
  serverFieldErrors,
  slugTouched,
}: {
  readonly currency: string
  readonly disabled: boolean
  readonly draft: ServiceAuthoringDraft
  readonly issues: readonly ValidationIssue[]
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly slugTouched: boolean
  readonly onTouchSlug: () => void
  readonly onUpdateDraft: (patch: Partial<ServiceAuthoringDraft>) => void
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

  return (
    <section aria-labelledby="sec-dasar-title" className="m04-sheet p-5 sm:p-6" id="sec-dasar">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-(--m04-ink-primary)" id="sec-dasar-title">
            Harga dasar &amp; estimasi pengerjaan
          </h2>
          <p className="mt-1 text-sm text-(--m04-ink-secondary)">
            Atur identitas layanan, harga dasar dalam {currency}, dan estimasi pengerjaan awal dalam
            hari kerja.
          </p>
        </div>
        <span className="m04-pill m04-pill-accent">Terlihat di halaman klien</span>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label
            className="mb-1.5 block text-sm font-medium text-(--m04-ink-primary)"
            htmlFor="field-service-name"
          >
            Nama layanan
          </label>
          <input
            aria-describedby={nameError ? 'err-service-name' : undefined}
            aria-invalid={nameError ? 'true' : undefined}
            className="m04-input"
            disabled={disabled}
            id="field-service-name"
            maxLength={120}
            placeholder="Poster Konser A3 · 300 DPI"
            type="text"
            value={draft.name}
            onChange={event => {
              const nextName = event.target.value
              onUpdateDraft({
                name: nextName,
                ...(!slugTouched ? { slug: slugifyServiceName(nextName) } : {}),
              })
            }}
          />
          {nameError ? (
            <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)" id="err-service-name">
              {nameError}
            </p>
          ) : null}
        </div>

        <div className="sm:col-span-2">
          <label
            className="mb-1.5 block text-sm font-medium text-(--m04-ink-primary)"
            htmlFor="field-service-slug"
          >
            Slug tautan layanan
          </label>
          <input
            aria-describedby={slugError ? 'err-service-slug' : 'hint-service-slug'}
            aria-invalid={slugError ? 'true' : undefined}
            className="m04-input font-mono text-sm"
            disabled={disabled}
            id="field-service-slug"
            maxLength={80}
            placeholder="poster-konser-a3-300-dpi"
            type="text"
            value={draft.slug}
            onChange={event => {
              onTouchSlug()
              onUpdateDraft({ slug: event.target.value.toLowerCase() })
            }}
          />
          {slugError ? (
            <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)" id="err-service-slug">
              {slugError}
            </p>
          ) : (
            <p className="mt-1 text-xs text-(--m04-ink-muted)" id="hint-service-slug">
              Gunakan huruf kecil, angka, dan tanda hubung. Harus unik di workspace ini.
            </p>
          )}
        </div>

        <div className="sm:col-span-2">
          <label
            className="mb-1.5 block text-sm font-medium text-(--m04-ink-primary)"
            htmlFor="field-service-summary"
          >
            Ringkasan singkat layanan
          </label>
          <textarea
            aria-describedby={summaryError ? 'err-service-summary' : undefined}
            aria-invalid={summaryError ? 'true' : undefined}
            className="m04-input min-h-20 resize-y"
            disabled={disabled}
            id="field-service-summary"
            maxLength={500}
            placeholder="Ilustrasi utama dan tata letak tipografi poster siap cetak A3 300 DPI."
            rows={2}
            value={draft.summary}
            onChange={event => onUpdateDraft({ summary: event.target.value })}
          />
          {summaryError ? (
            <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)" id="err-service-summary">
              {summaryError}
            </p>
          ) : null}
        </div>

        <BasePriceAndTurnaroundRow
          basePriceError={basePriceError}
          currency={currency}
          disabled={disabled}
          draft={draft}
          turnaroundError={turnaroundError}
          onUpdateDraft={onUpdateDraft}
        />
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-(--m04-border-hairline) bg-(--m04-bg-work) px-3.5 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-(--m04-ink-primary)">
            Terima brief baru untuk layanan ini
          </p>
          <p className="text-xs text-(--m04-ink-muted)">
            Menutup penerimaan layanan tidak mengganggu project yang sedang berjalan.
          </p>
        </div>
        <BaseSwitch.Root
          aria-label="Terima brief baru untuk layanan ini"
          checked={draft.serviceIntakeOpen}
          className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-(--m04-border-strong) bg-(--m04-switch-off) p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-55 data-checked:border-(--m04-accent) data-checked:bg-(--m04-accent)"
          disabled={disabled}
          onCheckedChange={checked => onUpdateDraft({ serviceIntakeOpen: checked })}
        >
          <BaseSwitch.Thumb className="block size-4.5 rounded-full bg-white shadow-xs transition-transform data-checked:translate-x-5" />
        </BaseSwitch.Root>
      </div>
    </section>
  )
}

export function PricingAddOnsSection({
  currency,
  disabled = false,
  draft,
  isNewService,
  issues,
  onChange,
  serverFieldErrors,
}: PricingAddOnsSectionProps) {
  const [groupToDelete, setGroupToDelete] = useState<AuthorizedAddOnGroup | null>(null)
  const [linkedOptionToDelete, setLinkedOptionToDelete] = useState<{
    readonly groupIndex: number
    readonly optionIndex: number
    readonly optionLabel: string
  } | null>(null)
  const [slugTouched, setSlugTouched] = useState(!isNewService)

  const linkedCount = draft.addOnGroups.reduce(
    (sum, group) => sum + group.options.filter(opt => Boolean(opt.linkedFormChoice)).length,
    0,
  )

  function updateDraft(patch: Partial<ServiceAuthoringDraft>) {
    onChange({ ...draft, ...patch })
  }

  function updateGroup(
    groupIndex: number,
    updater: (group: AuthorizedAddOnGroup) => AuthorizedAddOnGroup,
  ) {
    updateDraft({
      addOnGroups: draft.addOnGroups.map((group, idx) =>
        idx === groupIndex ? updater(group) : group,
      ),
    })
  }

  function addGroup() {
    updateDraft({
      addOnGroups: [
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
      ],
    })
  }

  function moveGroup(groupIndex: number, delta: -1 | 1) {
    const target = groupIndex + delta
    if (target < 0 || target >= draft.addOnGroups.length) return
    const nextGroups = [...draft.addOnGroups]
    const [moved] = nextGroups.splice(groupIndex, 1)
    if (!moved) return
    nextGroups.splice(target, 0, moved)
    updateDraft({ addOnGroups: nextGroups })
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
    const deletedIds = new Set(groupToDelete.options.map(opt => opt.addOnId))
    updateDraft({
      addOnGroups: draft.addOnGroups.filter(g => g.groupId !== groupToDelete.groupId),
      requestFormConfig: { fields: unlinkDeletedAddOns(deletedIds), schemaVersion: 2 },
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
    updateDraft({
      addOnGroups: draft.addOnGroups.map((g, idx) =>
        idx === groupIndex
          ? { ...g, options: g.options.filter((_, oIdx) => oIdx !== optionIndex) }
          : g,
      ),
      requestFormConfig: {
        fields: unlinkDeletedAddOns(new Set([targetOpt.addOnId])),
        schemaVersion: 2,
      },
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

  return (
    <>
      <BasicServiceCard
        currency={currency}
        disabled={disabled}
        draft={draft}
        issues={issues}
        serverFieldErrors={serverFieldErrors}
        slugTouched={slugTouched}
        onTouchSlug={() => setSlugTouched(true)}
        onUpdateDraft={updateDraft}
      />

      <section aria-labelledby="sec-addons-title" className="m04-sheet p-5 sm:p-6" id="sec-addons">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-(--m04-ink-primary)" id="sec-addons-title">
              Grup pilihan &amp; add-on layanan
            </h2>
            <p className="mt-1 text-sm text-(--m04-ink-secondary)">
              Susun pilihan wajib, add-on opsional untuk klien, dan opsi khusus Quote yang hanya
              terlihat saat menyusun penawaran.
            </p>
          </div>
          <button className="m04-btn" disabled={disabled} type="button" onClick={addGroup}>
            <Plus aria-hidden="true" className="size-4" />
            <span>Tambah grup pilihan</span>
          </button>
        </div>

        {linkedCount > 0 ? (
          <div
            className="mb-4 flex items-start gap-2.5 rounded-lg border border-(--m04-accent-border) bg-(--m04-accent-soft) px-3.5 py-2.5 text-xs text-(--m04-ink-primary)"
            role="note"
          >
            <Link2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-(--m04-accent)" />
            <p>
              <strong>{linkedCount} opsi terhubung ke form brief.</strong> Referensi pilihan form
              brief yang ada dijaga tetap utuh saat kamu mengubah harga atau aturan. Form brief
              diatur terpisah.
            </p>
          </div>
        ) : null}

        {draft.addOnGroups.length === 0 ? (
          <div className="rounded-lg border border-dashed border-(--m04-border-strong) bg-(--m04-bg-work) px-4 py-6 text-center">
            <p className="text-sm font-medium text-(--m04-ink-primary)">
              Belum ada grup pilihan add-on
            </p>
            <p className="mt-1 text-xs text-(--m04-ink-muted)">
              Tambahkan grup jika klien boleh memilih paket ukuran, jumlah karakter, atau tambahan
              file sumber.
            </p>
            <button className="m04-btn mt-3" disabled={disabled} type="button" onClick={addGroup}>
              <Plus aria-hidden="true" className="size-4" />
              <span>Buat grup pertama</span>
            </button>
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
                  className="rounded-xl border border-(--m04-border-hairline) bg-(--m04-bg-work) p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div>
                        <label
                          className="mb-1 block text-xs font-semibold text-(--m04-ink-secondary)"
                          htmlFor={`grp-label-${group.groupId}`}
                        >
                          Nama grup pilihan {groupIndex + 1}
                        </label>
                        <input
                          aria-invalid={groupLabelError ? 'true' : undefined}
                          className="m04-input"
                          disabled={disabled}
                          id={`grp-label-${group.groupId}`}
                          placeholder="Contoh: Format & ukuran cetak"
                          type="text"
                          value={group.label}
                          onChange={event =>
                            updateGroup(groupIndex, cur => ({ ...cur, label: event.target.value }))
                          }
                        />
                        {groupLabelError ? (
                          <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)">
                            {groupLabelError}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex items-center gap-2 text-xs font-medium text-(--m04-ink-primary)">
                          <span>Mode pilih</span>
                          <select
                            className="m04-input min-h-8 w-auto py-1 text-xs"
                            disabled={disabled}
                            value={group.selectionMode}
                            onChange={event =>
                              updateGroup(groupIndex, cur => ({
                                ...cur,
                                selectionMode: event.target.value as AddOnSelectionMode,
                              }))
                            }
                          >
                            <option value="single">Pilih satu</option>
                            <option value="multiple">Boleh banyak</option>
                          </select>
                        </label>

                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-(--m04-ink-primary)">
                          <input
                            checked={group.required}
                            className="size-4 accent-(--m04-accent)"
                            disabled={disabled}
                            type="checkbox"
                            onChange={event =>
                              updateGroup(groupIndex, cur => ({
                                ...cur,
                                required: event.target.checked,
                              }))
                            }
                          />
                          <span>Wajib dipilih</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        aria-label={`Pindahkan grup ${group.label || groupIndex + 1} ke atas`}
                        className="m04-btn min-h-8 min-w-8 px-2 py-1 text-xs"
                        disabled={disabled || groupIndex === 0}
                        type="button"
                        onClick={() => moveGroup(groupIndex, -1)}
                      >
                        <ArrowUp aria-hidden="true" className="size-3.5" />
                      </button>
                      <button
                        aria-label={`Pindahkan grup ${group.label || groupIndex + 1} ke bawah`}
                        className="m04-btn min-h-8 min-w-8 px-2 py-1 text-xs"
                        disabled={disabled || groupIndex === draft.addOnGroups.length - 1}
                        type="button"
                        onClick={() => moveGroup(groupIndex, 1)}
                      >
                        <ArrowDown aria-hidden="true" className="size-3.5" />
                      </button>
                      <button
                        aria-label={`Hapus grup ${group.label || groupIndex + 1}`}
                        className="m04-btn min-h-8 min-w-8 px-2 py-1 text-xs text-(--m04-danger-fg)"
                        disabled={disabled}
                        type="button"
                        onClick={() => setGroupToDelete(group)}
                      >
                        <Trash2 aria-hidden="true" className="size-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-3.5 space-y-3">
                    {group.options.map((option, optionIndex) => (
                      <AddOnOptionEditorCard
                        key={option.addOnId}
                        basePriceAmount={draft.basePrice.amount}
                        currency={currency}
                        disabled={disabled}
                        groupIndex={groupIndex}
                        issues={issues}
                        option={option}
                        optionIndex={optionIndex}
                        serverFieldErrors={serverFieldErrors}
                        totalOptions={group.options.length}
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

                    <button
                      className="m04-btn min-h-8 px-3 py-1.5 text-xs"
                      disabled={disabled}
                      type="button"
                      onClick={() => addOption(groupIndex)}
                    >
                      <Plus aria-hidden="true" className="size-3.5" />
                      <span>Tambah opsi di grup ini</span>
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section
        aria-labelledby="sec-agent-guidance-title"
        className="m04-sheet-private p-5 sm:p-6"
        id="sec-agent-guidance"
      >
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2
              className="flex items-center gap-2 text-base font-semibold text-(--m04-ink-primary)"
              id="sec-agent-guidance-title"
            >
              <Lock aria-hidden="true" className="size-4 text-(--m04-private-fg)" />
              <span>Panduan privat untuk Commission Agent</span>
            </h2>
            <p className="mt-1 text-sm text-(--m04-ink-secondary)">
              Catatan internal saat asisten meninjau brief masuk. Bagian ini tidak pernah tampil di
              halaman klien maupun preview klien.
            </p>
          </div>
          <span className="m04-pill m04-pill-private">Privat · Tidak tampil ke klien</span>
        </div>

        <label className="sr-only" htmlFor="field-service-agent-guidance">
          Panduan privat Commission Agent untuk layanan ini
        </label>
        <textarea
          className="m04-input min-h-20 resize-y bg-white"
          disabled={disabled}
          id="field-service-agent-guidance"
          maxLength={4000}
          placeholder="Contoh: Pastikan spesifikasi cetak dan tenggat cetak dikonfirmasi sebelum menyusun Quote."
          rows={3}
          value={draft.serviceAgentGuidance ?? ''}
          onChange={event => {
            const raw = event.target.value
            updateDraft({ serviceAgentGuidance: raw.length > 0 ? raw : null })
          }}
        />
        <p className="mt-1.5 text-xs leading-relaxed text-(--m04-ink-muted)">
          Asisten hanya boleh menandai saran berdasarkan ketentuan. Biaya baru masuk ke Quote hanya
          setelah kamu konfirmasi sendiri untuk project tersebut.
        </p>
      </section>

      <BaseAlertDialog.Root
        open={groupToDelete !== null}
        onOpenChange={open => {
          if (!open) setGroupToDelete(null)
        }}
      >
        <BaseAlertDialog.Portal>
          <BaseAlertDialog.Backdrop className="fixed inset-0 z-50 bg-(--m04-overlay) backdrop-blur-[1px]" />
          <BaseAlertDialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <BaseAlertDialog.Popup className="m04-sheet w-full max-w-md p-5 shadow-xl focus:outline-none">
              <BaseAlertDialog.Title className="text-base font-semibold text-(--m04-ink-primary)">
                Hapus grup &quot;{groupToDelete?.label ?? 'pilihan'}&quot;?
              </BaseAlertDialog.Title>
              <BaseAlertDialog.Description className="mt-2 text-sm leading-relaxed text-(--m04-ink-secondary)">
                Seluruh {groupToDelete?.options.length ?? 0} opsi di dalam grup ini akan dihapus
                dari draft layanan.
                {(groupToDelete?.options.filter(opt => Boolean(opt.linkedFormChoice)).length ?? 0) >
                0
                  ? ` ${groupToDelete?.options.filter(opt => Boolean(opt.linkedFormChoice)).length ?? 0} tautan pilihan pada form brief juga akan diputus.`
                  : ''}{' '}
                Komisi yang sudah masuk sebelumnya tetap menyimpan revisi lamanya.
              </BaseAlertDialog.Description>
              <div className="mt-5 flex justify-end gap-2">
                <BaseAlertDialog.Close className="m04-btn">Batal</BaseAlertDialog.Close>
                <button
                  className="m04-btn m04-btn-danger"
                  type="button"
                  onClick={confirmDeleteGroup}
                >
                  Hapus grup
                </button>
              </div>
            </BaseAlertDialog.Popup>
          </BaseAlertDialog.Viewport>
        </BaseAlertDialog.Portal>
      </BaseAlertDialog.Root>

      <BaseAlertDialog.Root
        open={linkedOptionToDelete !== null}
        onOpenChange={open => {
          if (!open) setLinkedOptionToDelete(null)
        }}
      >
        <BaseAlertDialog.Portal>
          <BaseAlertDialog.Backdrop className="fixed inset-0 z-50 bg-(--m04-overlay) backdrop-blur-[1px]" />
          <BaseAlertDialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <BaseAlertDialog.Popup className="m04-sheet w-full max-w-md p-5 shadow-xl focus:outline-none">
              <BaseAlertDialog.Title className="text-base font-semibold text-(--m04-ink-primary)">
                Hapus opsi &quot;{linkedOptionToDelete?.optionLabel ?? 'terhubung'}&quot;?
              </BaseAlertDialog.Title>
              <BaseAlertDialog.Description className="mt-2 text-sm leading-relaxed text-(--m04-ink-secondary)">
                Opsi ini sedang terhubung ke pilihan pada form brief. Menghapusnya akan memutus
                tautan tersebut dari form brief pada revisi baru, sedangkan komisi lama tetap aman.
              </BaseAlertDialog.Description>
              <div className="mt-5 flex justify-end gap-2">
                <BaseAlertDialog.Close className="m04-btn">Batal</BaseAlertDialog.Close>
                <button
                  className="m04-btn m04-btn-danger"
                  type="button"
                  onClick={() => {
                    if (!linkedOptionToDelete) return
                    executeRemoveOption(
                      linkedOptionToDelete.groupIndex,
                      linkedOptionToDelete.optionIndex,
                    )
                    setLinkedOptionToDelete(null)
                  }}
                >
                  Hapus &amp; putus tautan
                </button>
              </div>
            </BaseAlertDialog.Popup>
          </BaseAlertDialog.Viewport>
        </BaseAlertDialog.Portal>
      </BaseAlertDialog.Root>
    </>
  )
}
