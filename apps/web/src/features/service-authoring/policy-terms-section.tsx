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

import { cn } from 'cn'
import { Lock, Settings2 } from 'lucide-react'

import { Button, Card, Textarea, TextInput } from '@/components/ui'

import { LexicalTermsEditor } from './lexical-terms-editor'
import { LexicalTermsRenderer } from './lexical-terms-renderer'

export interface PolicyTermsSectionProps {
  readonly afterEffective: EffectivePolicySnapshot
  readonly disabled?: boolean
  readonly draft: ServiceAuthoringDraft
  readonly issues: readonly ValidationIssue[]
  readonly onOpenWorkspaceDefaultDialog: () => void
  readonly onUpdatePolicy: (patch: Partial<ServiceAuthoringDraft['policyConfiguration']>) => void
  readonly persistedService: AuthorizedServiceAuthoringRecord | null
  readonly serverFieldErrors: Readonly<Record<string, string>>
  readonly workspaceDefault: WorkspaceDefaultPolicy
}

function sourceLabel(source: PolicyFieldSource): string {
  return source === 'service_override' ? 'Khusus layanan ini' : 'Bawaan ruang kerja'
}

interface PolicyModeButtonsProps {
  readonly disabled: boolean
  readonly mode: 'inherit' | 'override'
  readonly onInherit: () => void
  readonly onOverride: () => void
}

function PolicyModeButtons({ disabled, mode, onInherit, onOverride }: PolicyModeButtonsProps) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        aria-pressed={mode === 'inherit'}
        disabled={disabled}
        size="sm"
        variant="outline"
        onClick={() => {
          if (mode === 'inherit') return
          onInherit()
        }}
        className={cn(
          mode === 'inherit' &&
            'border-brand-primary bg-brand-primary-soft text-brand-primary hover:bg-brand-primary-soft',
        )}
      >
        Ikuti bawaan ruang kerja
      </Button>
      <Button
        aria-pressed={mode === 'override'}
        disabled={disabled}
        size="sm"
        variant="outline"
        onClick={() => {
          if (mode === 'override') return
          onOverride()
        }}
        className={cn(
          mode === 'override' &&
            'border-brand-primary bg-brand-primary-soft text-brand-primary hover:bg-brand-primary-soft',
        )}
      >
        Atur khusus layanan
      </Button>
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
      className={cn(
        'rounded-xl border p-4',
        isPrivate
          ? 'border-border-strong bg-surface-private'
          : 'border-border-subtle bg-surface-work',
      )}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-ink-primary flex items-center gap-1.5 text-sm font-semibold">
            {icon}
            <span>{title}</span>
          </h3>
          <p className="text-ink-muted text-xs text-pretty">{description}</p>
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
      className="border-border-subtle bg-surface-canvas rounded-xl border p-4"
    >
      <div className="mb-3">
        <h3
          className="font-display text-ink-primary text-sm font-bold"
          id="effective-terms-compare-title"
        >
          Perbandingan ketentuan berlaku sebelum dan sesudah perubahan
        </h3>
        <p className="text-ink-muted text-xs text-pretty">
          Bandingkan hasil akhir ketentuan setelah pewarisan, override, dan substitusi 5 field
          dinamis. Pratinjau ini bersifat ilustratif karena server menetapkan revisi final saat
          disimpan.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="border-border-subtle bg-surface-card rounded-xl border p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-ink-primary text-xs font-semibold">
              Sebelum disimpan{' '}
              {persistedService
                ? `(Revisi ${persistedService.serviceRevision})`
                : '(Belum tersimpan)'}
            </span>
            {beforePolicy ? (
              <span className="border-border-subtle bg-surface-subtle text-ink-secondary inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium">
                {sourceLabel(beforePolicy.fieldSources.termsDocument)}
              </span>
            ) : null}
          </div>

          {beforePolicy ? (
            <div className="space-y-2.5 text-xs">
              <div className="text-ink-muted flex flex-wrap gap-1.5 text-[11px]">
                <span className="bg-surface-work rounded px-1.5 py-0.5 tabular-nums">
                  Revisi {beforePolicy.includedRevisionCount} (
                  {sourceLabel(beforePolicy.fieldSources.includedRevisionCount)})
                </span>
                <span className="bg-surface-work rounded px-1.5 py-0.5">
                  Hak pakai ({sourceLabel(beforePolicy.fieldSources.offeredUsageRights)})
                </span>
              </div>
              <p className="text-ink-secondary text-xs text-pretty">
                <strong className="text-ink-primary block">Hak pakai</strong>
                {beforePolicy.offeredUsageRights}
              </p>
              <div className="border-border-subtle border-t pt-2">
                <LexicalTermsRenderer document={beforePolicy.resolvedTerms} />
              </div>
            </div>
          ) : (
            <p className="text-ink-muted text-xs">Layanan baru belum memiliki revisi tersimpan.</p>
          )}
        </div>

        <div className="border-brand-primary-border bg-surface-card rounded-xl border p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-brand-primary text-xs font-semibold">
              Sesudah perubahan (Draf saat ini)
            </span>
            <span className="border-brand-primary-border bg-brand-primary-soft text-brand-primary inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium">
              {sourceLabel(afterEffective.fieldSources.termsDocument)}
            </span>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="text-ink-muted flex flex-wrap gap-1.5 text-[11px]">
              <span className="bg-brand-primary-soft text-ink-primary rounded px-1.5 py-0.5 tabular-nums">
                Revisi {afterEffective.includedRevisionCount} (
                {sourceLabel(afterEffective.fieldSources.includedRevisionCount)})
              </span>
              <span className="bg-brand-primary-soft text-ink-primary rounded px-1.5 py-0.5">
                Hak pakai ({sourceLabel(afterEffective.fieldSources.offeredUsageRights)})
              </span>
            </div>
            <p className="text-ink-secondary text-xs text-pretty">
              <strong className="text-ink-primary block">Hak pakai</strong>
              {afterEffective.offeredUsageRights}
            </p>
            <div className="border-border-subtle border-t pt-2">
              {afterEffective.resolvedTerms ? (
                <LexicalTermsRenderer document={afterEffective.resolvedTerms} />
              ) : (
                <p className="text-feedback-danger-fg text-xs font-medium">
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
      undefined,
    revisionsError:
      issues.find(i => i.fieldId === 'field-policy-revisions')?.message ??
      serverFieldErrors['policyConfiguration.includedRevisionCount.value'] ??
      undefined,
    termsServerError:
      Object.entries(serverFieldErrors).find(([key]) =>
        key.startsWith('policyConfiguration.termsDocument'),
      )?.[1] ?? null,
    usageRightsError:
      issues.find(i => i.fieldId === 'field-policy-usage-rights')?.message ??
      serverFieldErrors['policyConfiguration.offeredUsageRights.value'] ??
      undefined,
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
  readonly error: string | undefined
  readonly rule: ServiceAuthoringDraft['policyConfiguration']['includedRevisionCount']
  readonly workspaceDefaultCount: number
  readonly onChange: (value: number) => void
}) {
  if (rule.mode === 'inherit') {
    return (
      <p className="border-border-subtle bg-surface-card text-ink-secondary rounded-lg border px-3 py-2 text-sm tabular-nums">
        Mengikuti bawaan ruang kerja,{' '}
        <strong className="text-ink-primary">{workspaceDefaultCount} kali revisi</strong>.
      </p>
    )
  }
  return (
    <div className="max-w-xs">
      <TextInput
        className="tabular-nums"
        disabled={disabled}
        error={error}
        id="field-policy-revisions"
        inputMode="numeric"
        label="Jumlah revisi khusus layanan (0 sampai 999)"
        max={999}
        min={0}
        type="number"
        value={rule.value}
        onChange={event => {
          const parsed = Number.parseInt(event.target.value, 10)
          onChange(Number.isFinite(parsed) ? parsed : 0)
        }}
      />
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
  readonly error: string | undefined
  readonly rule: ServiceAuthoringDraft['policyConfiguration']['offeredUsageRights']
  readonly workspaceDefaultRights: string
  readonly onChange: (value: string) => void
}) {
  if (rule.mode === 'inherit') {
    return (
      <p className="border-border-subtle bg-surface-card text-ink-secondary rounded-lg border px-3 py-2 text-sm text-pretty">
        {workspaceDefaultRights}
      </p>
    )
  }
  return (
    <Textarea
      className="bg-surface-card min-h-20 resize-y"
      disabled={disabled}
      error={error}
      id="field-policy-usage-rights"
      label="Hak pakai khusus layanan ini"
      placeholder="Publikasi digital dan cetak poster hingga 500 lembar untuk 1 acara musik."
      rows={2}
      value={rule.value}
      onChange={event => onChange(event.target.value)}
    />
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
  readonly error: string | undefined
  readonly rule: ServiceAuthoringDraft['policyConfiguration']['privatePolicyGuidance']
  readonly workspaceDefaultGuidance: string | null
  readonly onChange: (value: string | null) => void
}) {
  if (rule.mode === 'inherit') {
    return (
      <p className="border-border-subtle bg-surface-card text-ink-secondary rounded-lg border px-3 py-2 text-sm text-pretty">
        {workspaceDefaultGuidance ?? 'Kosong (tidak ada panduan tambahan).'}
      </p>
    )
  }
  return (
    <Textarea
      className="bg-surface-card min-h-20 resize-y"
      disabled={disabled}
      error={error}
      id="field-policy-private-guidance"
      label="Panduan privat khusus layanan"
      placeholder="Kosongkan untuk menghapus panduan privat pada layanan ini."
      rows={2}
      value={rule.value ?? ''}
      onChange={event => {
        const val = event.target.value
        onChange(val.length > 0 ? val : null)
      }}
    />
  )
}

export function PolicyTermsSection({
  afterEffective,
  disabled = false,
  draft,
  issues,
  onOpenWorkspaceDefaultDialog,
  onUpdatePolicy,
  persistedService,
  serverFieldErrors,
  workspaceDefault,
}: PolicyTermsSectionProps) {
  const { policyConfiguration } = draft
  const { privateGuidanceError, revisionsError, termsServerError, usageRightsError } =
    getPolicyFieldErrors(issues, serverFieldErrors)

  return (
    <Card aria-labelledby="sec-policy-title" id="sec-policy" tabIndex={-1}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            className="font-display text-ink-primary text-base font-bold tracking-[-0.02em]"
            id="sec-policy-title"
          >
            Hak pakai, aturan ruang kerja, dan ketentuan layanan
          </h2>
          <p className="text-ink-secondary mt-1 text-sm text-pretty">
            Pilih setiap aturan untuk mengikuti bawaan ruang kerja atau diatur khusus untuk layanan
            ini. Override layanan tetap bertahan saat bawaan ruang kerja berubah.
          </p>
        </div>

        <Button
          disabled={disabled}
          leftIcon={<Settings2 aria-hidden="true" className="size-3.5" />}
          size="sm"
          variant="outline"
          onClick={onOpenWorkspaceDefaultDialog}
        >
          Ubah bawaan ruang kerja (Revisi {workspaceDefault.policyRevision})
        </Button>
      </div>

      <div className="space-y-4">
        <PolicyRuleCard
          description="Nilai 0 diizinkan bila layanan tidak menyertakan revisi gratis."
          disabled={disabled}
          mode={policyConfiguration.includedRevisionCount.mode}
          title="Jumlah revisi termasuk"
          onInherit={() => {
            if (policyConfiguration.includedRevisionCount.mode === 'inherit') return
            onUpdatePolicy({ includedRevisionCount: { mode: 'inherit' } })
          }}
          onOverride={() => {
            if (policyConfiguration.includedRevisionCount.mode === 'override') return
            onUpdatePolicy({
              includedRevisionCount: {
                mode: 'override',
                value: workspaceDefault.includedRevisionCount,
              },
            })
          }}
        >
          <RevisionCountRuleBody
            disabled={disabled}
            error={revisionsError}
            rule={policyConfiguration.includedRevisionCount}
            workspaceDefaultCount={workspaceDefault.includedRevisionCount}
            onChange={value =>
              onUpdatePolicy({ includedRevisionCount: { mode: 'override', value } })
            }
          />
        </PolicyRuleCard>

        <PolicyRuleCard
          description="Terpisah dari rencana pemakaian klien di brief. Tidak memicu biaya otomatis."
          disabled={disabled}
          mode={policyConfiguration.offeredUsageRights.mode}
          title="Hak pakai yang ditawarkan"
          onInherit={() => {
            if (policyConfiguration.offeredUsageRights.mode === 'inherit') return
            onUpdatePolicy({ offeredUsageRights: { mode: 'inherit' } })
          }}
          onOverride={() => {
            if (policyConfiguration.offeredUsageRights.mode === 'override') return
            onUpdatePolicy({
              offeredUsageRights: { mode: 'override', value: workspaceDefault.offeredUsageRights },
            })
          }}
        >
          <UsageRightsRuleBody
            disabled={disabled}
            error={usageRightsError}
            rule={policyConfiguration.offeredUsageRights}
            workspaceDefaultRights={workspaceDefault.offeredUsageRights}
            onChange={value => onUpdatePolicy({ offeredUsageRights: { mode: 'override', value } })}
          />
        </PolicyRuleCard>

        <PolicyRuleCard
          description="Mendukung paragraf, subjudul H2, H3, dan H4, daftar, tautan HTTPS aman, dan 5 field dinamis resmi."
          disabled={disabled}
          mode={policyConfiguration.termsDocument.mode}
          title="Dokumen ketentuan layanan"
          onInherit={() => {
            if (policyConfiguration.termsDocument.mode === 'inherit') return
            onUpdatePolicy({ termsDocument: { mode: 'inherit' } })
          }}
          onOverride={() => {
            if (policyConfiguration.termsDocument.mode === 'override') return
            onUpdatePolicy({
              termsDocument: {
                mode: 'override',
                value: structuredClone(workspaceDefault.termsDocument),
              },
            })
          }}
        >
          {policyConfiguration.termsDocument.mode === 'inherit' ? (
            <div className="border-border-subtle bg-surface-card rounded-xl border p-3.5">
              <p className="text-ink-muted mb-2 text-xs font-semibold">
                Mengikuti dokumen ketentuan bawaan ruang kerja. Nilai dinamis tetap menyesuaikan
                layanan ini.
              </p>
              {afterEffective.resolvedTerms ? (
                <LexicalTermsRenderer document={afterEffective.resolvedTerms} />
              ) : (
                <p className="text-feedback-danger-fg text-xs">{afterEffective.termsError}</p>
              )}
            </div>
          ) : (
            <LexicalTermsEditor
              disabled={disabled}
              document={policyConfiguration.termsDocument.value}
              idPrefix="field-terms"
              serverError={termsServerError}
              onChange={(nextDoc: LexicalTermsDocument) =>
                onUpdatePolicy({ termsDocument: { mode: 'override', value: nextDoc } })
              }
            />
          )}
        </PolicyRuleCard>

        <PolicyRuleCard
          isPrivate
          description="Tidak tampil ke klien. Dapat dikosongkan bila tidak diperlukan."
          disabled={disabled}
          icon={<Lock aria-hidden="true" className="text-ink-secondary size-3.5" />}
          mode={policyConfiguration.privatePolicyGuidance.mode}
          title="Panduan privat aturan (khusus pemilik dan Agent)"
          onInherit={() => {
            if (policyConfiguration.privatePolicyGuidance.mode === 'inherit') return
            onUpdatePolicy({ privatePolicyGuidance: { mode: 'inherit' } })
          }}
          onOverride={() => {
            if (policyConfiguration.privatePolicyGuidance.mode === 'override') return
            onUpdatePolicy({
              privatePolicyGuidance: {
                mode: 'override',
                value: workspaceDefault.privatePolicyGuidance,
              },
            })
          }}
        >
          <PrivateGuidanceRuleBody
            disabled={disabled}
            error={privateGuidanceError}
            rule={policyConfiguration.privatePolicyGuidance}
            workspaceDefaultGuidance={workspaceDefault.privatePolicyGuidance}
            onChange={value =>
              onUpdatePolicy({ privatePolicyGuidance: { mode: 'override', value } })
            }
          />
        </PolicyRuleCard>

        <EffectiveTermsComparison
          afterEffective={afterEffective}
          persistedService={persistedService}
        />
      </div>
    </Card>
  )
}
