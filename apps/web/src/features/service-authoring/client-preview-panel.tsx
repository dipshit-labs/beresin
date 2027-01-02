'use client'

import type { PublicServicePreviewProjection } from './service-authoring-model'
import type { PublicAddOnGroup } from '@/lib/api/service-authoring-v2'

import { cn } from 'cn'
import Image from 'next/image'

import { Alert, Button, Checkbox } from '@/components/ui'

import { formatUiMoney } from './iso-4217'
import { LexicalTermsRenderer } from './lexical-terms-renderer'
import { computeProvisionalEstimate, resolveUnitAmountBigInt } from './service-authoring-model'

export interface ClientPreviewPanelProps {
  readonly onResetSelections: () => void
  readonly onSelectSingle: (groupId: string, optionId: string) => void
  readonly onToggleMultiple: (optionId: string) => void
  readonly onUpdateQuantity: (optionId: string, nextQuantity: number) => void
  readonly preview: PublicServicePreviewProjection
  readonly selections: Readonly<Record<string, number>>
}

function QuantityStepper({
  label,
  maxQuantity,
  onChange,
  qty,
}: {
  readonly label: string
  readonly maxQuantity: number
  readonly qty: number
  readonly onChange: (nextQuantity: number) => void
}) {
  return (
    <div
      aria-label={`Jumlah ${label}`}
      className="border-border-strong bg-surface-card inline-flex items-center gap-1 rounded-lg border p-1"
    >
      <Button
        aria-label={`Kurangi jumlah ${label}`}
        className="min-h-8 min-w-8 border-0 px-2 py-1 text-sm"
        size="sm"
        variant="ghost"
        onClick={() => onChange(Math.max(0, qty - 1))}
      >
        -
      </Button>
      <span className="text-ink-primary min-w-6 text-center text-sm font-semibold tabular-nums">
        {qty}
      </span>
      <Button
        aria-label={`Tambah jumlah ${label}`}
        className="min-h-8 min-w-8 border-0 px-2 py-1 text-sm"
        disabled={qty >= maxQuantity}
        size="sm"
        variant="ghost"
        onClick={() => onChange(qty + 1)}
      >
        +
      </Button>
    </div>
  )
}

function renderPublicGroup(
  group: PublicAddOnGroup,
  groupIndex: number,
  basePriceAmount: number,
  currency: string,
  selections: Readonly<Record<string, number>>,
  onSelectSingle: (groupId: string, optionId: string) => void,
  onToggleMultiple: (optionId: string) => void,
  onUpdateQuantity: (optionId: string, nextQuantity: number) => void,
) {
  if (group.selectionMode === 'single') {
    const radioName = `preview-single-group-${groupIndex}`
    const selectedOption = group.options.find(opt => (selections[opt.addOnId] ?? 0) > 0)
    return (
      <fieldset key={`prev-group-${groupIndex}`} className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <legend className="text-ink-primary text-sm font-semibold">{group.label}</legend>
          <div className="flex items-center gap-2">
            {!group.required && selectedOption ? (
              <Button
                className="min-h-7 px-2 py-0.5 text-xs underline underline-offset-2"
                size="sm"
                variant="ghost"
                onClick={() => onUpdateQuantity(selectedOption.addOnId, 0)}
              >
                Batal pilih
              </Button>
            ) : null}
            <span
              className={cn(
                'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium',
                group.required
                  ? 'border-brand-primary-border bg-brand-primary-soft text-brand-primary'
                  : 'border-border-subtle bg-surface-subtle text-ink-secondary',
              )}
            >
              {group.required ? 'Wajib pilih 1' : 'Opsional, pilih 1'}
            </span>
          </div>
        </div>
        <div className="space-y-2">
          {group.options.map((option, optIndex) => {
            const inputId = `preview-single-${groupIndex}-${optIndex}`
            const qty = selections[option.addOnId] ?? 0
            const isSelected = qty > 0
            const unitRes = resolveUnitAmountBigInt(basePriceAmount, option)
            const unitText = unitRes.ok
              ? unitRes.unitAmount === 0
                ? `Termasuk (${formatUiMoney({ amount: 0, currency })})`
                : `+${formatUiMoney({ amount: unitRes.unitAmount, currency })}`
              : 'Perlu diperiksa'
            const daysText = option.additionalTurnaround.enabled
              ? `, +${option.additionalTurnaround.workingDaysPerUnit} hari kerja`
              : ''

            return (
              <div
                key={inputId}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 transition-colors duration-150',
                  isSelected
                    ? 'border-brand-primary bg-brand-primary-soft'
                    : 'border-border-subtle bg-surface-card hover:bg-surface-hover',
                )}
              >
                <label
                  className="flex min-w-0 flex-1 cursor-pointer items-start gap-3"
                  htmlFor={inputId}
                >
                  <input
                    checked={isSelected}
                    className="accent-brand-primary mt-0.5 size-4 shrink-0"
                    id={inputId}
                    name={radioName}
                    type="radio"
                    onChange={() => onSelectSingle(group.groupId, option.addOnId)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="text-ink-primary block text-sm font-medium">
                      {option.label}
                    </span>
                    {option.description ? (
                      <span className="text-ink-muted mt-0.5 block text-xs text-pretty">
                        {option.description}
                      </span>
                    ) : null}
                    <span className="text-ink-secondary mt-1 block text-xs font-medium tabular-nums">
                      {unitText}
                      {option.maxQuantity > 1 ? `, maks. ${option.maxQuantity}` : ''}
                      {daysText}
                    </span>
                  </span>
                </label>

                {isSelected && option.maxQuantity > 1 ? (
                  <QuantityStepper
                    label={option.label}
                    maxQuantity={option.maxQuantity}
                    qty={qty}
                    onChange={nextQty =>
                      onUpdateQuantity(
                        option.addOnId,
                        group.required ? Math.max(1, nextQty) : nextQty,
                      )
                    }
                  />
                ) : null}
              </div>
            )
          })}
        </div>
      </fieldset>
    )
  }

  return (
    <fieldset key={`prev-group-${groupIndex}`} className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <legend className="text-ink-primary text-sm font-semibold">{group.label}</legend>
        <span
          className={cn(
            'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium',
            group.required
              ? 'border-brand-primary-border bg-brand-primary-soft text-brand-primary'
              : 'border-border-subtle bg-surface-subtle text-ink-secondary',
          )}
        >
          {group.required ? 'Wajib minimal 1' : 'Opsional'}
        </span>
      </div>

      <div className="space-y-2">
        {group.options.map((option, optIndex) => {
          const inputId = `preview-multi-${groupIndex}-${optIndex}`
          const qty = selections[option.addOnId] ?? 0
          const isSelected = qty > 0
          const overLimit = qty > option.maxQuantity
          const unitRes = resolveUnitAmountBigInt(basePriceAmount, option)
          const unitText = unitRes.ok
            ? `+${formatUiMoney({ amount: unitRes.unitAmount, currency })}/unit`
            : 'Perlu diperiksa'
          const daysText = option.additionalTurnaround.enabled
            ? `, +${option.additionalTurnaround.workingDaysPerUnit} hari kerja/unit`
            : ''

          return (
            <div
              key={inputId}
              className={cn(
                'flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 transition-colors duration-150',
                overLimit
                  ? 'border-feedback-danger-border bg-feedback-danger-bg'
                  : isSelected
                    ? 'border-brand-primary bg-brand-primary-soft'
                    : 'border-border-subtle bg-surface-card hover:bg-surface-hover',
              )}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <Checkbox
                  checked={isSelected}
                  description={option.description}
                  id={inputId}
                  label={option.label}
                  onCheckedChange={() => onToggleMultiple(option.addOnId)}
                />
                <span className="text-ink-secondary block ps-7 text-xs font-medium tabular-nums">
                  {unitText}, maks. {option.maxQuantity}
                  {daysText}
                </span>
              </div>

              {isSelected ? (
                <QuantityStepper
                  label={option.label}
                  maxQuantity={option.maxQuantity}
                  qty={qty}
                  onChange={nextQty => onUpdateQuantity(option.addOnId, nextQty)}
                />
              ) : null}
            </div>
          )
        })}
      </div>
    </fieldset>
  )
}

/**
 * Dedicated Client preview matching approved `#93` (2-column artwork-first layout on `#fcfbf7`) and
 * `#123`. Strictly omits `quote_only` options, private Agent guidance, private policy guidance, and
 * internal UUID identifiers from rendered DOM.
 */
export function ClientPreviewPanel({
  onResetSelections,
  onSelectSingle,
  onToggleMultiple,
  onUpdateQuantity,
  preview,
  selections,
}: ClientPreviewPanelProps) {
  const estimate = computeProvisionalEstimate(preview.pricingBasis, selections)
  const currency = preview.pricingBasis.basePrice.currency
  const intakeOpen = preview.workspaceIntakeOpen && preview.serviceIntakeOpen

  return (
    <div className="space-y-4">
      <div
        className="border-brand-primary-border bg-brand-primary-soft text-ink-primary flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm"
        role="note"
      >
        <p className="text-pretty">
          <strong>Mode pratinjau klien.</strong> Menampilkan isi publik layanan sesuai pengaturan
          saat ini. Opsi khusus Quote, panduan privat, dan pengenal internal disembunyikan.
        </p>
        <span className="border-border-subtle bg-surface-card text-ink-primary inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold">
          {intakeOpen ? 'Penerimaan brief terbuka' : 'Penerimaan brief ditutup'}
        </span>
      </div>

      {/* 2-column artwork-first public layout on warm #fcfbf7 canvas */}
      <div className="border-border-subtle bg-surface-canvas rounded-2xl border p-4 shadow-xs sm:p-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:items-start">
          {/* Left column: Artwork, Service summary, Usage Rights, Resolved Terms */}
          <div className="space-y-5">
            <div className="border-border-subtle bg-surface-subtle overflow-hidden rounded-xl border">
              {/poster|konser/i.test(preview.name) ? (
                <Image
                  alt={`Contoh karya untuk ${preview.name}`}
                  className="aspect-16/10 h-auto w-full object-cover"
                  height={480}
                  src="/brand/sample-poster-konser.svg"
                  width={640}
                />
              ) : (
                <div className="bg-brand-primary-soft flex aspect-16/10 w-full flex-col items-center justify-center gap-2 px-6 text-center">
                  <span className="border-border-subtle bg-surface-card text-ink-secondary inline-flex items-center rounded-full border px-3 py-0.5 text-xs font-medium">
                    Pratinjau sampul layanan
                  </span>
                  <p className="font-display text-ink-primary text-lg font-bold tracking-[-0.02em] text-balance">
                    {preview.name}
                  </p>
                  <p className="text-ink-secondary text-xs text-pretty">
                    Gambar portofolio layanan akan tampil di area ini pada halaman publik.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <h2 className="font-display text-ink-primary text-2xl font-bold tracking-[-0.028em] text-balance">
                {preview.name}
              </h2>
              <p className="text-ink-secondary text-sm font-medium">
                Oleh {preview.publicDesignerName}
              </p>
              <p className="text-ink-secondary pt-1 text-sm leading-relaxed text-pretty">
                {preview.summary}
              </p>
            </div>

            <div className="border-border-subtle bg-surface-card space-y-2 rounded-xl border p-4 shadow-xs">
              <h3 className="font-display text-ink-primary text-sm font-bold">
                Hak pakai yang ditawarkan
              </h3>
              <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
                {preview.effectivePolicy.offeredUsageRights}
              </p>
              <p className="text-ink-muted text-xs leading-relaxed text-pretty">
                Rencana pemakaian yang kamu tulis di brief (Intended Use) terpisah dari hak pakai di
                atas dan tidak menambah biaya otomatis.
              </p>
            </div>

            <div className="border-border-subtle bg-surface-card space-y-2.5 rounded-xl border p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-ink-primary text-sm font-bold">
                  Ketentuan layanan
                </h3>
                <span className="border-border-subtle bg-surface-subtle text-ink-secondary inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums">
                  Termasuk {preview.effectivePolicy.includedRevisionCount} revisi
                </span>
              </div>
              {preview.termsError ? (
                <Alert
                  description="Ketentuan layanan masih perlu diperbaiki di tab Editor layanan sebelum dapat ditampilkan ke klien."
                  role="status"
                  title="Ketentuan layanan belum siap ditampilkan"
                  variant="warning"
                />
              ) : (
                <LexicalTermsRenderer document={preview.effectivePolicy.resolvedTerms} />
              )}
            </div>
          </div>

          {/* Right column: Client-selectable Add-on groups & Provisional Estimate Box */}
          <div className="border-border-subtle bg-surface-card space-y-5 rounded-xl border p-4 shadow-xs sm:p-5">
            <div className="border-border-subtle flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <p className="text-ink-muted text-xs font-medium">Mulai dari</p>
                <p className="font-display text-ink-primary text-2xl font-bold tracking-[-0.025em] tabular-nums">
                  {formatUiMoney(preview.pricingBasis.basePrice)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-ink-muted text-xs font-medium">Estimasi awal</p>
                <p className="text-ink-primary text-sm font-semibold tabular-nums">
                  {preview.pricingBasis.baseEstimatedTurnaroundWorkingDays} hari kerja
                </p>
              </div>
            </div>

            {preview.pricingBasis.addOnGroups.length > 0 ? (
              <div className="space-y-5">
                {preview.pricingBasis.addOnGroups.map((group, groupIndex) =>
                  renderPublicGroup(
                    group,
                    groupIndex,
                    preview.pricingBasis.basePrice.amount,
                    currency,
                    selections,
                    onSelectSingle,
                    onToggleMultiple,
                    onUpdateQuantity,
                  ),
                )}
              </div>
            ) : (
              <p className="border-border-subtle bg-surface-work text-ink-muted rounded-lg border px-3.5 py-3 text-xs">
                Layanan ini menggunakan harga dasar tanpa add-on publik tambahan.
              </p>
            )}

            {/* Provisional non-binding estimate box */}
            <div
              aria-live="polite"
              className={cn(
                'space-y-2.5 rounded-xl border p-4',
                estimate.valid
                  ? 'border-brand-primary-border bg-surface-canvas'
                  : 'border-feedback-danger-border bg-feedback-danger-bg',
              )}
            >
              {estimate.valid ? (
                <>
                  <div className="text-ink-secondary flex items-center justify-between text-xs">
                    <span>Harga dasar</span>
                    <span className="text-ink-primary font-medium tabular-nums">
                      {formatUiMoney(preview.pricingBasis.basePrice)}
                    </span>
                  </div>

                  {estimate.lines
                    .filter(line => line.lineAmount > 0 || line.additionalWorkingDays > 0)
                    .map(line => (
                      <div
                        key={line.addOnId}
                        className="text-ink-secondary flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="min-w-0 truncate">
                          {line.label}
                          {line.quantity > 1 ? ` x${line.quantity}` : ''}
                        </span>
                        <span className="text-ink-primary shrink-0 font-medium tabular-nums">
                          +{formatUiMoney({ amount: line.lineAmount, currency })}
                          {line.additionalWorkingDays > 0
                            ? `, +${line.additionalWorkingDays} hari`
                            : ''}
                        </span>
                      </div>
                    ))}

                  <div className="border-border-subtle flex items-baseline justify-between gap-3 border-t pt-2.5">
                    <div>
                      <p className="text-ink-primary text-sm font-semibold">Estimasi sementara</p>
                      <p className="text-ink-muted text-xs tabular-nums">
                        Total {estimate.totalWorkingDays} hari kerja
                        {estimate.additionalWorkingDays > 0
                          ? ` (+${estimate.additionalWorkingDays} hari tambahan)`
                          : ''}
                      </p>
                    </div>
                    <span className="font-display text-brand-primary text-xl font-bold tracking-[-0.025em] tabular-nums">
                      {formatUiMoney({ amount: estimate.totalAmount, currency })}
                    </span>
                  </div>
                </>
              ) : (
                <div className="text-feedback-danger-fg space-y-1.5 text-xs">
                  <p className="font-semibold">Estimasi sementara belum bisa dihitung</p>
                  {estimate.issues.map(msg => (
                    <p key={msg}>{msg}</p>
                  ))}
                </div>
              )}

              <p className="text-ink-muted text-xs leading-relaxed text-pretty">
                Estimasi sementara, bukan quote final atau komitmen tanggal. Pilihan klien baru
                ditinjau desainer setelah brief dikirim.
              </p>

              <div className="pt-1">
                <Button size="sm" variant="outline" onClick={onResetSelections}>
                  Atur ulang simulasi pilihan
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
