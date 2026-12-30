'use client'

import type { PublicServicePreviewProjection } from './service-authoring-model'
import type { PublicAddOnGroup } from '@/lib/api/service-authoring-v2'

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
      className="inline-flex items-center gap-1.5 rounded-lg border border-(--m04-border-strong) bg-white p-1"
    >
      <button
        aria-label={`Kurangi jumlah ${label}`}
        className="m04-btn min-h-8 min-w-8 border-0 px-2 py-1 text-sm"
        type="button"
        onClick={() => onChange(Math.max(0, qty - 1))}
      >
        -
      </button>
      <span className="m04-tabular min-w-6 text-center text-sm font-semibold">{qty}</span>
      <button
        aria-label={`Tambah jumlah ${label}`}
        className="m04-btn min-h-8 min-w-8 border-0 px-2 py-1 text-sm"
        disabled={qty >= maxQuantity}
        type="button"
        onClick={() => onChange(qty + 1)}
      >
        +
      </button>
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
          <legend className="text-sm font-semibold text-(--m04-ink-primary)">{group.label}</legend>
          <div className="flex items-center gap-2">
            {!group.required && selectedOption ? (
              <button
                className="text-xs font-medium text-(--m04-ink-muted) underline underline-offset-2 hover:text-(--m04-ink-primary)"
                type="button"
                onClick={() => onUpdateQuantity(selectedOption.addOnId, 0)}
              >
                Batal pilih
              </button>
            ) : null}
            <span className={`m04-pill ${group.required ? 'm04-pill-accent' : ''}`}>
              {group.required ? 'Wajib pilih 1' : 'Opsional · pilih 1'}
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
              ? ` · +${option.additionalTurnaround.workingDaysPerUnit} hari kerja`
              : ''

            return (
              <div
                key={inputId}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 transition-colors ${
                  isSelected
                    ? 'border-(--m04-accent) bg-(--m04-accent-soft)'
                    : 'border-(--m04-border-hairline) bg-white hover:bg-(--m04-bg-hover)'
                }`}
              >
                <label
                  className="flex min-w-0 flex-1 cursor-pointer items-start gap-3"
                  htmlFor={inputId}
                >
                  <input
                    checked={isSelected}
                    className="mt-0.5 size-4 shrink-0 accent-(--m04-accent)"
                    id={inputId}
                    name={radioName}
                    type="radio"
                    onChange={() => onSelectSingle(group.groupId, option.addOnId)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-(--m04-ink-primary)">
                      {option.label}
                    </span>
                    {option.description ? (
                      <span className="mt-0.5 block text-xs text-(--m04-ink-muted)">
                        {option.description}
                      </span>
                    ) : null}
                    <span className="m04-tabular mt-1 block text-xs font-medium text-(--m04-ink-secondary)">
                      {unitText}
                      {option.maxQuantity > 1 ? ` · maks ${option.maxQuantity}` : ''}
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
        <legend className="text-sm font-semibold text-(--m04-ink-primary)">{group.label}</legend>
        <span className={`m04-pill ${group.required ? 'm04-pill-accent' : ''}`}>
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
            ? ` · +${option.additionalTurnaround.workingDaysPerUnit} hari kerja/unit`
            : ''

          return (
            <div
              key={inputId}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 transition-colors ${
                overLimit
                  ? 'border-(--m04-danger-border) bg-(--m04-danger-bg)'
                  : isSelected
                    ? 'border-(--m04-accent) bg-(--m04-accent-soft)'
                    : 'border-(--m04-border-hairline) bg-white'
              }`}
            >
              <label
                className="flex min-w-0 flex-1 cursor-pointer items-start gap-3"
                htmlFor={inputId}
              >
                <input
                  checked={isSelected}
                  className="mt-0.5 size-4 shrink-0 accent-(--m04-accent)"
                  id={inputId}
                  type="checkbox"
                  onChange={() => onToggleMultiple(option.addOnId)}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-(--m04-ink-primary)">
                    {option.label}
                  </span>
                  {option.description ? (
                    <span className="mt-0.5 block text-xs text-(--m04-ink-muted)">
                      {option.description}
                    </span>
                  ) : null}
                  <span className="m04-tabular mt-1 block text-xs font-medium text-(--m04-ink-secondary)">
                    {unitText} · maks {option.maxQuantity}
                    {daysText}
                  </span>
                </span>
              </label>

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
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-(--m04-accent-border) bg-(--m04-accent-soft) px-4 py-3 text-sm text-(--m04-ink-primary)"
        role="note"
      >
        <p>
          <strong>Mode preview klien.</strong> Menampilkan isi publik layanan sesuai pengaturan saat
          ini. Opsi khusus Quote, panduan privat, dan pengenal internal disembunyikan.
        </p>
        <span className="m04-pill bg-white">
          {intakeOpen ? 'Penerimaan brief terbuka' : 'Penerimaan brief ditutup'}
        </span>
      </div>

      {/* 2-column artwork-first public layout on warm #fcfbf7 canvas */}
      <div className="m04-preview-canvas p-4 sm:p-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:items-start">
          {/* Left column: Artwork, Service summary, Usage Rights, Resolved Terms */}
          <div className="space-y-5">
            <div className="overflow-hidden rounded-xl border border-(--m04-border-hairline) bg-(--m04-bg-public-subtle)">
              {/poster|konser/i.test(preview.name) ? (
                /* eslint-disable-next-line @next/next/no-img-element -- Local static SVG artwork sample */
                <img
                  alt={`Contoh karya untuk ${preview.name}`}
                  className="aspect-16/10 w-full object-cover"
                  src="/brand/sample-poster-konser.svg"
                />
              ) : (
                <div className="flex aspect-16/10 w-full flex-col items-center justify-center gap-2 bg-(--m04-accent-soft) px-6 text-center">
                  <span className="m04-pill bg-white">Pratinjau sampul layanan</span>
                  <p className="m04-display text-lg font-bold text-(--m04-ink-primary)">
                    {preview.name}
                  </p>
                  <p className="text-xs text-(--m04-ink-secondary)">
                    Gambar portofolio layanan akan tampil di area ini pada halaman publik.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <h2 className="m04-display text-2xl font-bold text-(--m04-ink-primary)">
                {preview.name}
              </h2>
              <p className="text-sm font-medium text-(--m04-ink-secondary)">
                Oleh {preview.publicDesignerName}
              </p>
              <p className="pt-1 text-sm leading-relaxed text-(--m04-ink-secondary)">
                {preview.summary}
              </p>
            </div>

            <div className="space-y-2 rounded-xl border border-(--m04-border-hairline) bg-white p-4">
              <h3 className="text-sm font-semibold text-(--m04-ink-primary)">
                Hak pakai yang ditawarkan
              </h3>
              <p className="text-sm leading-relaxed text-(--m04-ink-secondary)">
                {preview.effectivePolicy.offeredUsageRights}
              </p>
              <p className="text-xs leading-relaxed text-(--m04-ink-muted)">
                Rencana pemakaian yang kamu tulis di brief (Intended Use) terpisah dari hak pakai di
                atas dan tidak menambah biaya otomatis.
              </p>
            </div>

            <div className="space-y-2.5 rounded-xl border border-(--m04-border-hairline) bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-(--m04-ink-primary)">
                  Ketentuan layanan
                </h3>
                <span className="m04-pill m04-tabular">
                  Termasuk {preview.effectivePolicy.includedRevisionCount} revisi
                </span>
              </div>
              <LexicalTermsRenderer document={preview.effectivePolicy.resolvedTerms} />
            </div>
          </div>

          {/* Right column: Client-selectable Add-on groups & Provisional Estimate Box */}
          <div className="space-y-5 rounded-xl border border-(--m04-border-hairline) bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--m04-border-hairline) pb-3">
              <div>
                <p className="text-xs font-medium text-(--m04-ink-muted)">Mulai dari</p>
                <p className="m04-display m04-tabular text-2xl font-bold text-(--m04-ink-primary)">
                  {formatUiMoney(preview.pricingBasis.basePrice)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs font-medium text-(--m04-ink-muted)">Estimasi awal</p>
                <p className="m04-tabular text-sm font-semibold text-(--m04-ink-primary)">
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
              <p className="rounded-lg border border-(--m04-border-hairline) bg-(--m04-bg-work) px-3.5 py-3 text-xs text-(--m04-ink-muted)">
                Layanan ini menggunakan harga dasar tanpa add-on publik tambahan.
              </p>
            )}

            {/* Provisional non-binding estimate box */}
            <div
              aria-live="polite"
              className={`space-y-2.5 rounded-xl border p-4 ${
                estimate.valid
                  ? 'border-(--m04-accent-border) bg-(--m04-bg-public)'
                  : 'border-(--m04-danger-border) bg-(--m04-danger-bg)'
              }`}
            >
              {estimate.valid ? (
                <>
                  <div className="flex items-center justify-between text-xs text-(--m04-ink-secondary)">
                    <span>Harga dasar</span>
                    <span className="m04-tabular font-medium text-(--m04-ink-primary)">
                      {formatUiMoney(preview.pricingBasis.basePrice)}
                    </span>
                  </div>

                  {estimate.lines
                    .filter(line => line.lineAmount > 0 || line.additionalWorkingDays > 0)
                    .map(line => (
                      <div
                        key={line.addOnId}
                        className="flex items-center justify-between gap-2 text-xs text-(--m04-ink-secondary)"
                      >
                        <span className="min-w-0 truncate">
                          {line.label}
                          {line.quantity > 1 ? ` ×${line.quantity}` : ''}
                        </span>
                        <span className="m04-tabular shrink-0 font-medium text-(--m04-ink-primary)">
                          +{formatUiMoney({ amount: line.lineAmount, currency })}
                          {line.additionalWorkingDays > 0
                            ? ` · +${line.additionalWorkingDays} hr`
                            : ''}
                        </span>
                      </div>
                    ))}

                  <div className="flex items-baseline justify-between gap-3 border-t border-(--m04-border-hairline) pt-2.5">
                    <div>
                      <p className="text-sm font-semibold text-(--m04-ink-primary)">
                        Estimasi sementara
                      </p>
                      <p className="m04-tabular text-xs text-(--m04-ink-muted)">
                        Total {estimate.totalWorkingDays} hari kerja
                        {estimate.additionalWorkingDays > 0
                          ? ` (+${estimate.additionalWorkingDays} hari tambahan)`
                          : ''}
                      </p>
                    </div>
                    <span className="m04-display m04-tabular text-xl font-bold text-(--m04-accent)">
                      {formatUiMoney({ amount: estimate.totalAmount, currency })}
                    </span>
                  </div>
                </>
              ) : (
                <div className="space-y-1.5 text-xs text-(--m04-danger-fg)">
                  <p className="font-semibold">Estimasi sementara belum bisa dihitung</p>
                  {estimate.issues.map(msg => (
                    <p key={msg}>{msg}</p>
                  ))}
                </div>
              )}

              <p className="text-xs leading-relaxed text-(--m04-ink-muted)">
                Estimasi sementara, bukan quote final atau komitmen tanggal. Pilihan klien baru
                ditinjau desainer setelah brief dikirim.
              </p>

              <div className="pt-1">
                <button
                  className="m04-btn min-h-8 px-3 py-1 text-xs"
                  type="button"
                  onClick={onResetSelections}
                >
                  Atur ulang simulasi pilihan
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
