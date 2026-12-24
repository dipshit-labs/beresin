'use client'

import type { FeeDraft } from './service-form-helpers'

import { Select, TextInput, Toggle } from '@/components/ui'
import { calculateFeeAmount, formatMoneyAmount } from '@/lib/catalog-helpers'

import { parseFeeDraft } from './service-form-helpers'

const FEE_TYPE_OPTIONS = [
  { label: 'Nominal tetap', value: 'fixed' },
  { label: 'Persentase dari harga dasar (%)', value: 'percentage' },
] as const

export interface FeeFieldEditorProps {
  readonly allowDisable?: boolean
  readonly basePriceAmount: number | null
  readonly currency: string
  readonly description?: string
  readonly disabled?: boolean
  readonly draft: FeeDraft
  readonly enableLabel?: string
  readonly error?: string
  readonly idPrefix: string
  readonly label: string
  readonly onChange: (next: FeeDraft) => void
}

export function FeeFieldEditor({
  allowDisable = false,
  basePriceAmount,
  currency,
  description,
  disabled = false,
  draft,
  enableLabel = 'Aktifkan biaya ini',
  error,
  idPrefix,
  label,
  onChange,
}: FeeFieldEditorProps) {
  const parsedPreview = parseFeeDraft(draft, currency, allowDisable)
  const previewFee = parsedPreview.fee
  const calculatedPreview =
    previewFee && basePriceAmount !== null ? calculateFeeAmount(basePriceAmount, previewFee) : null

  return (
    <div className="border-border-subtle bg-surface-subtle/40 space-y-4 rounded-xl border p-4">
      <div className="space-y-1">
        <p className="text-ink-primary text-sm font-semibold">{label}</p>
        {description ? (
          <p className="text-ink-secondary text-xs leading-relaxed text-pretty">{description}</p>
        ) : null}
      </div>

      {allowDisable ? (
        <Toggle
          checked={draft.enabled}
          disabled={disabled}
          id={`${idPrefix}-enabled`}
          label={enableLabel}
          size="sm"
          onCheckedChange={checked => onChange({ ...draft, enabled: checked })}
        />
      ) : null}

      {!allowDisable || draft.enabled ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select
            disabled={disabled}
            id={`${idPrefix}-type`}
            label="Jenis perhitungan"
            options={FEE_TYPE_OPTIONS}
            value={draft.type}
            onValueChange={nextValue => {
              if (nextValue === 'fixed' || nextValue === 'percentage') {
                onChange({ ...draft, type: nextValue })
              }
            }}
          />

          {draft.type === 'fixed' ? (
            <TextInput
              disabled={disabled}
              error={error}
              id={`${idPrefix}-amount`}
              inputMode="decimal"
              label={`Nominal biaya (${currency})`}
              placeholder={currency === 'IDR' ? '200000' : '25'}
              prefix={<span className="font-mono text-xs">{currency}</span>}
              value={draft.amountInput}
              onChange={event => onChange({ ...draft, amountInput: event.currentTarget.value })}
            />
          ) : (
            <TextInput
              disabled={disabled}
              error={error}
              hint="Dikonversi otomatis ke basis points (1% = 100 bps)."
              id={`${idPrefix}-percent`}
              inputMode="decimal"
              label="Persentase dari harga dasar"
              placeholder="20"
              suffix={<span className="font-mono text-xs">%</span>}
              value={draft.percentInput}
              onChange={event => onChange({ ...draft, percentInput: event.currentTarget.value })}
            />
          )}
        </div>
      ) : (
        <p className="text-ink-muted text-xs">
          Dinonaktifkan (<code>null</code>). Tidak ada biaya tambahan yang dikenakan.
        </p>
      )}

      {calculatedPreview !== null && previewFee ? (
        <p className="text-ink-secondary text-xs tabular-nums">
          Estimasi biaya pada harga dasar saat ini:{' '}
          <strong className="text-ink-primary font-semibold">
            {formatMoneyAmount(calculatedPreview, currency)}
          </strong>
          {previewFee.type === 'percentage' ? (
            <span className="text-ink-muted"> ({previewFee.basisPoints} basis points)</span>
          ) : null}
        </p>
      ) : null}
    </div>
  )
}
