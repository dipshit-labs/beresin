'use client'

import type { PolicySelectionDraft } from './service-form-helpers'
import type { ServicePolicy } from '@/lib/api'

import { Textarea, TextInput, Toggle } from '@/components/ui'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { cn } from '@/lib/cn'

export interface ServicePolicyEditorProps {
  readonly currency: string
  readonly disabled?: boolean
  readonly draft: PolicySelectionDraft
  readonly errors: Readonly<Record<string, string>>
  readonly onChange: (next: PolicySelectionDraft) => void
  readonly workspaceDefaultPolicy: ServicePolicy
}

export function ServicePolicyEditor({
  currency,
  disabled = false,
  draft,
  errors,
  onChange,
  workspaceDefaultPolicy,
}: ServicePolicyEditorProps) {
  return (
    <div className="space-y-4">
      <fieldset className="space-y-3" disabled={disabled}>
        <legend className="text-ink-primary text-sm font-medium">
          Sumber aturan layanan (Service Policy)
        </legend>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label
            className={cn(
              'flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors duration-150',
              draft.source === 'workspaceDefault'
                ? 'border-brand-primary bg-brand-primary-soft/50'
                : 'border-border-subtle bg-surface-card hover:border-border-strong',
              disabled && 'cursor-not-allowed opacity-65',
            )}
          >
            <input
              checked={draft.source === 'workspaceDefault'}
              className="accent-brand-primary mt-1 size-4 shrink-0"
              name="policySource"
              type="radio"
              value="workspaceDefault"
              onChange={() => onChange({ ...draft, source: 'workspaceDefault' })}
            />
            <span className="space-y-1">
              <span className="text-ink-primary block text-sm font-semibold">
                Aturan bawaan ruang kerja
              </span>
              <span className="text-ink-secondary block text-xs leading-relaxed">
                Otomatis mengikuti aturan layanan bawaan di Pengaturan Ruang Kerja.
              </span>
            </span>
          </label>

          <label
            className={cn(
              'flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors duration-150',
              draft.source === 'serviceSpecific'
                ? 'border-brand-primary bg-brand-primary-soft/50'
                : 'border-border-subtle bg-surface-card hover:border-border-strong',
              disabled && 'cursor-not-allowed opacity-65',
            )}
          >
            <input
              checked={draft.source === 'serviceSpecific'}
              className="accent-brand-primary mt-1 size-4 shrink-0"
              name="policySource"
              type="radio"
              value="serviceSpecific"
              onChange={() => onChange({ ...draft, source: 'serviceSpecific' })}
            />
            <span className="space-y-1">
              <span className="text-ink-primary block text-sm font-semibold">
                Aturan khusus layanan ini
              </span>
              <span className="text-ink-secondary block text-xs leading-relaxed">
                Menetapkan kuota revisi, tarif revisi tambahan, dan ketentuan lengkap khusus untuk
                layanan ini (tanpa pewarisan parsial).
              </span>
            </span>
          </label>
        </div>
      </fieldset>

      {draft.source === 'workspaceDefault' ? (
        <div className="border-border-subtle bg-surface-subtle/50 space-y-2 rounded-xl border p-4 text-sm">
          <p className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
            Pratinjau aturan bawaan aktif
          </p>
          <div className="text-ink-secondary flex flex-wrap gap-x-5 gap-y-1 text-xs tabular-nums">
            <span>
              Revisi termasuk:{' '}
              <strong className="text-ink-primary">
                {workspaceDefaultPolicy.includedRevisions} kali
              </strong>
            </span>
            <span>
              Revisi tambahan:{' '}
              <strong className="text-ink-primary">
                {workspaceDefaultPolicy.extraRevisionPrice !== undefined
                  ? formatMoneyAmount(workspaceDefaultPolicy.extraRevisionPrice, currency)
                  : 'Tidak ditetapkan'}
              </strong>
            </span>
          </div>
          <p className="text-ink-secondary text-xs leading-relaxed text-pretty">
            {workspaceDefaultPolicy.terms || 'Belum ada teks ketentuan bawaan.'}
          </p>
        </div>
      ) : (
        <div className="border-border-subtle bg-surface-subtle/40 space-y-4 rounded-xl border p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextInput
              disabled={disabled}
              error={errors['policySelection.policy.includedRevisions']}
              inputMode="numeric"
              label="Kuota revisi termasuk"
              min={0}
              type="number"
              value={draft.includedRevisionsInput}
              onChange={event =>
                onChange({ ...draft, includedRevisionsInput: event.currentTarget.value })
              }
            />

            <div className="space-y-3">
              <Toggle
                checked={draft.extraRevisionEnabled}
                disabled={disabled}
                label="Tetapkan biaya revisi tambahan"
                size="sm"
                onCheckedChange={checked => onChange({ ...draft, extraRevisionEnabled: checked })}
              />

              {draft.extraRevisionEnabled ? (
                <TextInput
                  disabled={disabled}
                  error={errors['policySelection.policy.extraRevisionPrice']}
                  inputMode="decimal"
                  label={`Biaya revisi tambahan (${currency})`}
                  placeholder={currency === 'IDR' ? '150000' : '20'}
                  prefix={<span className="font-mono text-xs">{currency}</span>}
                  value={draft.extraRevisionPriceInput}
                  onChange={event =>
                    onChange({ ...draft, extraRevisionPriceInput: event.currentTarget.value })
                  }
                />
              ) : null}
            </div>
          </div>

          <Textarea
            disabled={disabled}
            error={errors['policySelection.policy.terms']}
            hint="Teks bebas untuk dibaca klien di halaman publik. Tidak ditafsirkan sebagai aturan harga otomatis."
            label="Ketentuan layanan khusus"
            placeholder="Contoh: Hak pakai komersial wajib dijelaskan ruang lingkup kanalnya sebelum Proposal dikirim."
            rows={4}
            value={draft.terms}
            onChange={event => onChange({ ...draft, terms: event.currentTarget.value })}
          />
        </div>
      )}
    </div>
  )
}
