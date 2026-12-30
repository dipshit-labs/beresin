'use client'

import type { ReactNode } from 'react'

import type {
  EffectivePolicySnapshot,
  ServiceAuthoringDraft,
  ValidationIssue,
} from './service-authoring-model'
import type {
  AuthorizedServiceAuthoringRecord,
  LexicalTermsDocument,
  PolicyFieldSource,
  WorkspaceDefaultPolicy,
} from '@/lib/api/service-authoring-v2'

import { Lock, Settings2 } from 'lucide-react'

import { LexicalTermsEditor } from './lexical-terms-editor'
import { LexicalTermsRenderer } from './lexical-terms-renderer'

export interface PolicyTermsSectionProps {
  readonly afterEffective: EffectivePolicySnapshot
  readonly disabled?: boolean
  readonly draft: ServiceAuthoringDraft
  readonly issues: readonly ValidationIssue[]
  readonly onChange: (next: ServiceAuthoringDraft) => void
  readonly onOpenWorkspaceDefaultDialog: () => void
  readonly persistedService: AuthorizedServiceAuthoringRecord | null
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly workspaceDefault: WorkspaceDefaultPolicy
}

function sourceLabel(source: PolicyFieldSource): string {
  return source === 'service_override' ? 'Khusus layanan ini' : 'Bawaan workspace'
}

interface PolicyModeButtonsProps {
  readonly disabled: boolean
  readonly mode: 'inherit' | 'override'
  readonly onInherit: () => void
  readonly onOverride: () => void
}

function PolicyModeButtons({ disabled, mode, onInherit, onOverride }: PolicyModeButtonsProps) {
  const activeClass = 'border-(--m04-accent) bg-(--m04-accent-soft) text-(--m04-accent)'
  return (
    <div className="flex items-center gap-1.5">
      <button
        aria-pressed={mode === 'inherit'}
        className={`m04-btn min-h-8 px-2.5 py-1 text-xs ${mode === 'inherit' ? activeClass : ''}`}
        disabled={disabled}
        type="button"
        onClick={onInherit}
      >
        Ikuti bawaan workspace
      </button>
      <button
        aria-pressed={mode === 'override'}
        className={`m04-btn min-h-8 px-2.5 py-1 text-xs ${mode === 'override' ? activeClass : ''}`}
        disabled={disabled}
        type="button"
        onClick={onOverride}
      >
        Atur khusus layanan
      </button>
    </div>
  )
}

function PolicyRuleCard({
  children,
  description,
  disabled,
  icon,
  isPrivate = false,
  mode,
  onInherit,
  onOverride,
  title,
}: {
  readonly children: ReactNode
  readonly description: string
  readonly disabled: boolean
  readonly icon?: ReactNode
  readonly isPrivate?: boolean
  readonly mode: 'inherit' | 'override'
  readonly title: string
  readonly onInherit: () => void
  readonly onOverride: () => void
}) {
  return (
    <div
      className={
        isPrivate
          ? 'rounded-xl border border-(--m04-private-border) bg-(--m04-bg-private) p-4'
          : 'rounded-xl border border-(--m04-border-hairline) bg-(--m04-bg-work) p-4'
      }
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-(--m04-ink-primary)">
            {icon}
            <span>{title}</span>
          </h3>
          <p className="text-xs text-(--m04-ink-muted)">{description}</p>
        </div>
        <PolicyModeButtons
          disabled={disabled}
          mode={mode}
          onInherit={onInherit}
          onOverride={onOverride}
        />
      </div>
      {children}
    </div>
  )
}

function EffectiveTermsComparison({
  afterEffective,
  persistedService,
}: {
  readonly afterEffective: EffectivePolicySnapshot
  readonly persistedService: AuthorizedServiceAuthoringRecord | null
}) {
  const beforePolicy = persistedService?.effectivePolicy ?? null

  return (
    <div
      aria-labelledby="effective-terms-compare-title"
      className="rounded-xl border border-(--m04-border-hairline) bg-(--m04-bg-public) p-4"
    >
      <div className="mb-3">
        <h3
          className="text-sm font-semibold text-(--m04-ink-primary)"
          id="effective-terms-compare-title"
        >
          Perbandingan ketentuan berlaku sebelum dan sesudah perubahan
        </h3>
        <p className="text-xs text-(--m04-ink-muted)">
          Bandingkan hasil akhir ketentuan setelah pewarisan, override, dan substitusi 5 field
          dinamis (pratinjau ilustratif; server menetapkan revisi final saat disimpan).
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-(--m04-border-hairline) bg-white p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-xs font-semibold text-(--m04-ink-primary)">
              Sebelum disimpan{' '}
              {persistedService
                ? `(Revisi ${persistedService.serviceRevision})`
                : '(Belum tersimpan)'}
            </span>
            {beforePolicy ? (
              <span className="m04-pill">
                {sourceLabel(beforePolicy.fieldSources.termsDocument)}
              </span>
            ) : null}
          </div>

          {beforePolicy ? (
            <div className="space-y-2.5 text-xs">
              <div className="flex flex-wrap gap-1.5 text-[11px] text-(--m04-ink-muted)">
                <span className="m04-tabular rounded bg-(--m04-bg-work) px-1.5 py-0.5">
                  Revisi {beforePolicy.includedRevisionCount} (
                  {sourceLabel(beforePolicy.fieldSources.includedRevisionCount)})
                </span>
                <span className="rounded bg-(--m04-bg-work) px-1.5 py-0.5">
                  Hak pakai · {sourceLabel(beforePolicy.fieldSources.offeredUsageRights)}
                </span>
              </div>
              <p className="text-xs text-(--m04-ink-secondary)">
                <strong className="block text-(--m04-ink-primary)">Hak pakai</strong>
                {beforePolicy.offeredUsageRights}
              </p>
              <div className="border-t border-(--m04-border-hairline) pt-2">
                <LexicalTermsRenderer document={beforePolicy.resolvedTerms} />
              </div>
            </div>
          ) : (
            <p className="text-xs text-(--m04-ink-muted)">
              Layanan baru belum memiliki revisi tersimpan.
            </p>
          )}
        </div>

        <div className="rounded-lg border border-(--m04-accent-border) bg-white p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-xs font-semibold text-(--m04-accent)">
              Sesudah perubahan (Draft saat ini)
            </span>
            <span className="m04-pill m04-pill-accent">
              {sourceLabel(afterEffective.fieldSources.termsDocument)}
            </span>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="flex flex-wrap gap-1.5 text-[11px] text-(--m04-ink-muted)">
              <span className="m04-tabular rounded bg-(--m04-accent-soft) px-1.5 py-0.5 text-(--m04-ink-primary)">
                Revisi {afterEffective.includedRevisionCount} (
                {sourceLabel(afterEffective.fieldSources.includedRevisionCount)})
              </span>
              <span className="rounded bg-(--m04-accent-soft) px-1.5 py-0.5 text-(--m04-ink-primary)">
                Hak pakai · {sourceLabel(afterEffective.fieldSources.offeredUsageRights)}
              </span>
            </div>
            <p className="text-xs text-(--m04-ink-secondary)">
              <strong className="block text-(--m04-ink-primary)">Hak pakai</strong>
              {afterEffective.offeredUsageRights}
            </p>
            <div className="border-t border-(--m04-border-hairline) pt-2">
              {afterEffective.resolvedTerms ? (
                <LexicalTermsRenderer document={afterEffective.resolvedTerms} />
              ) : (
                <p className="text-xs font-medium text-(--m04-danger-fg)" role="alert">
                  {afterEffective.termsError ?? 'Dokumen ketentuan perlu diperbaiki dulu.'}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function getPolicyFieldErrors(
  issues: readonly ValidationIssue[],
  serverFieldErrors: Readonly<Record<string, string>>,
) {
  return {
    privateGuidanceError:
      issues.find(i => i.fieldId === 'field-policy-private-guidance')?.message ??
      serverFieldErrors['policyConfiguration.privatePolicyGuidance.value'] ??
      null,
    revisionsError:
      issues.find(i => i.fieldId === 'field-policy-revisions')?.message ??
      serverFieldErrors['policyConfiguration.includedRevisionCount.value'] ??
      null,
    termsServerError:
      Object.entries(serverFieldErrors).find(([key]) =>
        key.startsWith('policyConfiguration.termsDocument'),
      )?.[1] ?? null,
    usageRightsError:
      issues.find(i => i.fieldId === 'field-policy-usage-rights')?.message ??
      serverFieldErrors['policyConfiguration.offeredUsageRights.value'] ??
      null,
  }
}

function RevisionCountRuleBody({
  disabled,
  error,
  onChange,
  rule,
  workspaceDefaultCount,
}: {
  readonly disabled: boolean
  readonly error: string | null
  readonly rule: ServiceAuthoringDraft['policyConfiguration']['includedRevisionCount']
  readonly workspaceDefaultCount: number
  readonly onChange: (value: number) => void
}) {
  if (rule.mode === 'inherit') {
    return (
      <p className="m04-tabular rounded-lg border border-(--m04-border-hairline) bg-white px-3 py-2 text-sm text-(--m04-ink-secondary)">
        Mengikuti bawaan workspace —{' '}
        <strong className="text-(--m04-ink-primary)">{workspaceDefaultCount} kali revisi</strong>
      </p>
    )
  }
  return (
    <div className="max-w-xs">
      <label
        className="mb-1 block text-xs font-semibold text-(--m04-ink-secondary)"
        htmlFor="field-policy-revisions"
      >
        Jumlah revisi khusus layanan (0 sampai 999)
      </label>
      <input
        aria-invalid={error ? 'true' : undefined}
        className="m04-input m04-tabular"
        disabled={disabled}
        id="field-policy-revisions"
        inputMode="numeric"
        max={999}
        min={0}
        type="number"
        value={rule.value}
        onChange={event => {
          const parsed = Number.parseInt(event.target.value, 10)
          onChange(Number.isFinite(parsed) ? parsed : 0)
        }}
      />
      {error ? <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)">{error}</p> : null}
    </div>
  )
}

function UsageRightsRuleBody({
  disabled,
  error,
  onChange,
  rule,
  workspaceDefaultRights,
}: {
  readonly disabled: boolean
  readonly error: string | null
  readonly rule: ServiceAuthoringDraft['policyConfiguration']['offeredUsageRights']
  readonly workspaceDefaultRights: string
  readonly onChange: (value: string) => void
}) {
  if (rule.mode === 'inherit') {
    return (
      <p className="rounded-lg border border-(--m04-border-hairline) bg-white px-3 py-2 text-sm text-(--m04-ink-secondary)">
        {workspaceDefaultRights}
      </p>
    )
  }
  return (
    <div>
      <label
        className="mb-1 block text-xs font-semibold text-(--m04-ink-secondary)"
        htmlFor="field-policy-usage-rights"
      >
        Hak pakai khusus layanan ini
      </label>
      <textarea
        aria-invalid={error ? 'true' : undefined}
        className="m04-input min-h-20 resize-y bg-white"
        disabled={disabled}
        id="field-policy-usage-rights"
        maxLength={500}
        placeholder="Publikasi digital dan cetak poster hingga 500 lembar untuk 1 acara musik."
        rows={2}
        value={rule.value}
        onChange={event => onChange(event.target.value)}
      />
      {error ? <p className="mt-1 text-xs font-medium text-(--m04-danger-fg)">{error}</p> : null}
    </div>
  )
}

function PrivateGuidanceRuleBody({
  disabled,
  error,
  onChange,
  rule,
  workspaceDefaultGuidance,
}: {
  readonly disabled: boolean
  readonly error: string | null
  readonly rule: ServiceAuthoringDraft['policyConfiguration']['privatePolicyGuidance']
  readonly workspaceDefaultGuidance: string | null
  readonly onChange: (value: string | null) => void
}) {
  if (rule.mode === 'inherit') {
    return (
      <p className="rounded-lg border border-(--m04-border-hairline) bg-white px-3 py-2 text-sm text-(--m04-ink-secondary)">
        {workspaceDefaultGuidance ?? 'Kosong (tidak ada panduan tambahan).'}
      </p>
    )
  }
  return (
    <div className="space-y-2">
      <label
        className="block text-xs font-semibold text-(--m04-ink-secondary)"
        htmlFor="field-policy-private-guidance"
      >
        Panduan privat khusus layanan
      </label>
      <textarea
        aria-invalid={error ? 'true' : undefined}
        className="m04-input min-h-20 resize-y bg-white"
        disabled={disabled}
        id="field-policy-private-guidance"
        maxLength={4000}
        placeholder="Kosongkan untuk menghapus panduan privat pada layanan ini."
        rows={2}
        value={rule.value ?? ''}
        onChange={event => {
          const val = event.target.value
          onChange(val.length > 0 ? val : null)
        }}
      />
      {error ? <p className="text-xs font-medium text-(--m04-danger-fg)">{error}</p> : null}
    </div>
  )
}

export function PolicyTermsSection({
  afterEffective,
  disabled = false,
  draft,
  issues,
  onChange,
  onOpenWorkspaceDefaultDialog,
  persistedService,
  serverFieldErrors,
  workspaceDefault,
}: PolicyTermsSectionProps) {
  const { policyConfiguration } = draft
  const { privateGuidanceError, revisionsError, termsServerError, usageRightsError } =
    getPolicyFieldErrors(issues, serverFieldErrors)

  function updatePolicy(patch: Partial<ServiceAuthoringDraft['policyConfiguration']>) {
    onChange({
      ...draft,
      policyConfiguration: { ...policyConfiguration, ...patch },
    })
  }

  return (
    <section aria-labelledby="sec-policy-title" className="m04-sheet p-5 sm:p-6" id="sec-policy">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-(--m04-ink-primary)" id="sec-policy-title">
            Hak pakai, aturan workspace &amp; ketentuan layanan
          </h2>
          <p className="mt-1 text-sm text-(--m04-ink-secondary)">
            Pilih setiap aturan untuk mengikuti bawaan workspace atau diatur khusus untuk layanan
            ini. Override layanan tetap bertahan saat bawaan workspace berubah.
          </p>
        </div>

        <button
          className="m04-btn min-h-9 px-3 py-1.5 text-xs"
          disabled={disabled}
          type="button"
          onClick={onOpenWorkspaceDefaultDialog}
        >
          <Settings2 aria-hidden="true" className="size-3.5" />
          <span>Ubah bawaan workspace (Rev. {workspaceDefault.policyRevision})</span>
        </button>
      </div>

      <div className="space-y-4">
        <PolicyRuleCard
          description="Nilai 0 diizinkan bila layanan tidak menyertakan revisi gratis."
          disabled={disabled}
          mode={policyConfiguration.includedRevisionCount.mode}
          title="Jumlah revisi termasuk"
          onInherit={() => updatePolicy({ includedRevisionCount: { mode: 'inherit' } })}
          onOverride={() =>
            updatePolicy({
              includedRevisionCount: {
                mode: 'override',
                value: workspaceDefault.includedRevisionCount,
              },
            })
          }
        >
          <RevisionCountRuleBody
            disabled={disabled}
            error={revisionsError}
            rule={policyConfiguration.includedRevisionCount}
            workspaceDefaultCount={workspaceDefault.includedRevisionCount}
            onChange={value => updatePolicy({ includedRevisionCount: { mode: 'override', value } })}
          />
        </PolicyRuleCard>

        <PolicyRuleCard
          description="Terpisah dari rencana pemakaian klien di brief. Tidak memicu biaya otomatis."
          disabled={disabled}
          mode={policyConfiguration.offeredUsageRights.mode}
          title="Hak pakai yang ditawarkan"
          onInherit={() => updatePolicy({ offeredUsageRights: { mode: 'inherit' } })}
          onOverride={() =>
            updatePolicy({
              offeredUsageRights: { mode: 'override', value: workspaceDefault.offeredUsageRights },
            })
          }
        >
          <UsageRightsRuleBody
            disabled={disabled}
            error={usageRightsError}
            rule={policyConfiguration.offeredUsageRights}
            workspaceDefaultRights={workspaceDefault.offeredUsageRights}
            onChange={value => updatePolicy({ offeredUsageRights: { mode: 'override', value } })}
          />
        </PolicyRuleCard>

        <PolicyRuleCard
          description="Mendukung paragraf, subjudul H2, H3, dan H4, daftar, tautan HTTPS aman, dan 5 field dinamis resmi."
          disabled={disabled}
          mode={policyConfiguration.termsDocument.mode}
          title="Dokumen ketentuan layanan"
          onInherit={() => updatePolicy({ termsDocument: { mode: 'inherit' } })}
          onOverride={() =>
            updatePolicy({
              termsDocument: {
                mode: 'override',
                value: structuredClone(workspaceDefault.termsDocument),
              },
            })
          }
        >
          {policyConfiguration.termsDocument.mode === 'inherit' ? (
            <div className="rounded-lg border border-(--m04-border-hairline) bg-white p-3.5">
              <p className="mb-2 text-xs font-semibold text-(--m04-ink-muted)">
                Mengikuti dokumen ketentuan bawaan workspace. Nilai dinamis tetap menyesuaikan
                layanan ini.
              </p>
              {afterEffective.resolvedTerms ? (
                <LexicalTermsRenderer document={afterEffective.resolvedTerms} />
              ) : (
                <p className="text-xs text-(--m04-danger-fg)">{afterEffective.termsError}</p>
              )}
            </div>
          ) : (
            <LexicalTermsEditor
              disabled={disabled}
              document={policyConfiguration.termsDocument.value}
              idPrefix="field-terms"
              serverError={termsServerError}
              onChange={(nextDoc: LexicalTermsDocument) =>
                updatePolicy({ termsDocument: { mode: 'override', value: nextDoc } })
              }
            />
          )}
        </PolicyRuleCard>

        <PolicyRuleCard
          isPrivate
          description="Tidak tampil ke klien. Dapat dikosongkan bila tidak diperlukan."
          disabled={disabled}
          icon={<Lock aria-hidden="true" className="size-3.5 text-(--m04-private-fg)" />}
          mode={policyConfiguration.privatePolicyGuidance.mode}
          title="Panduan privat kebijakan (khusus pemilik & Agent)"
          onInherit={() => updatePolicy({ privatePolicyGuidance: { mode: 'inherit' } })}
          onOverride={() =>
            updatePolicy({
              privatePolicyGuidance: {
                mode: 'override',
                value: workspaceDefault.privatePolicyGuidance,
              },
            })
          }
        >
          <PrivateGuidanceRuleBody
            disabled={disabled}
            error={privateGuidanceError}
            rule={policyConfiguration.privatePolicyGuidance}
            workspaceDefaultGuidance={workspaceDefault.privatePolicyGuidance}
            onChange={value => updatePolicy({ privatePolicyGuidance: { mode: 'override', value } })}
          />
        </PolicyRuleCard>

        <EffectiveTermsComparison
          afterEffective={afterEffective}
          persistedService={persistedService}
        />
      </div>
    </section>
  )
}
