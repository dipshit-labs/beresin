'use client'

import type { RefObject } from 'react'

import type {
  ProvisionalEstimateResult,
  ServiceAuthoringDraft,
  ValidationIssue,
} from './service-authoring-model'
import type {
  AuthorizedServiceAuthoringRecord,
  AuthorizedServiceRevisionSnapshot,
  ServiceAuthoringApiClient,
  WorkspaceDefaultPolicy,
  WorkspaceDefaultPolicyUpdateResult,
} from '@/lib/api/service-authoring-v2'

import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Tabs as BaseTabs } from '@base-ui/react/tabs'
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Eye,
  History,
  Menu,
  PanelLeft,
  Plus,
  RefreshCw,
  Save,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  createServiceAuthoringApiClient,
  normalizeServiceAuthoringError,
} from '@/lib/api/service-authoring-v2'

import { ClientPreviewPanel } from './client-preview-panel'
import { formatUiMoney } from './iso-4217'
import { PolicyTermsSection } from './policy-terms-section'
import { PricingAddOnsSection } from './pricing-addons-section'
import {
  buildCreateWorkspaceServicePayload,
  buildUpdateWorkspaceServicePatch,
  computeProvisionalEstimate,
  createEmptyServiceDraft,
  createStarterServiceDraft,
  draftFromAuthorizedService,
  getDefaultPublicPreviewSelections,
  projectPublicServicePreview,
  resolveEffectivePolicyDraft,
  validateServiceDraft,
} from './service-authoring-model'
import { WorkspaceDefaultPolicyDialog } from './workspace-default-policy-dialog'

type EditorUiState =
  | 'loading'
  | 'load_error'
  | 'empty'
  | 'pristine'
  | 'edited'
  | 'pending'
  | 'validation_error'
  | 'request_error'
  | 'conflict'
  | 'saved'

interface RequestBannerState {
  readonly code: string
  readonly fieldErrors: Record<string, string>
  readonly isConflict: boolean
  readonly message: string
  readonly title: string
}

function StatusPill({
  isArchived,
  persistedService,
  uiState,
}: {
  readonly isArchived: boolean
  readonly persistedService: AuthorizedServiceAuthoringRecord | null
  readonly uiState: EditorUiState
}) {
  if (isArchived) return <span className="m04-pill m04-pill-private">Diarsipkan</span>
  if (uiState === 'pending') return <span className="m04-pill m04-pill-accent">Menyimpan...</span>
  if (uiState === 'validation_error' || uiState === 'request_error') {
    return <span className="m04-pill m04-pill-danger">Perlu diperbaiki</span>
  }
  if (uiState === 'conflict') {
    return <span className="m04-pill m04-pill-warning">Konflik revisi</span>
  }
  if (uiState === 'saved') {
    return (
      <span className="m04-pill m04-pill-success">
        Tersimpan{persistedService ? ` · Rev. ${persistedService.serviceRevision}` : ''}
      </span>
    )
  }
  if (uiState === 'empty') return <span className="m04-pill">Draft kosong</span>
  if (uiState === 'edited') return <span className="m04-pill m04-pill-warning">Belum disimpan</span>
  return (
    <span className="m04-pill">
      {persistedService ? `Revisi ${persistedService.serviceRevision}` : 'Draft'}
    </span>
  )
}

function QuickEstimateBar({
  estimate,
  onOpenPreview,
}: {
  readonly estimate: ProvisionalEstimateResult
  readonly onOpenPreview: () => void
}) {
  return (
    <div
      aria-label="Ringkasan estimasi sementara"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-(--m04-accent-border) bg-(--m04-accent-soft) px-4 py-2.5 text-xs text-(--m04-ink-primary) sm:text-sm"
    >
      <div className="min-w-0">
        {estimate.valid ? (
          <span>
            Estimasi sementara:{' '}
            <strong className="m04-tabular">
              {formatUiMoney({ amount: estimate.totalAmount, currency: estimate.currency })}
            </strong>{' '}
            · <span className="m04-tabular">{estimate.totalWorkingDays} hari kerja</span> · Bukan
            quote final · Item privat disembunyikan
          </span>
        ) : (
          <span className="font-medium text-(--m04-danger-fg)">
            Estimasi sementara menunggu harga dasar &amp; opsi wajib dilengkapi
          </span>
        )}
      </div>
      <button
        className="m04-btn min-h-8 bg-white px-3 py-1 text-xs"
        type="button"
        onClick={onOpenPreview}
      >
        Lihat preview klien
      </button>
    </div>
  )
}

interface EditorStatusBannersProps {
  readonly conflictComparisonLatest: AuthorizedServiceAuthoringRecord | null
  readonly errorSummaryRef: RefObject<HTMLDivElement | null>
  readonly historicalSnapshot: AuthorizedServiceRevisionSnapshot | null
  readonly isPending: boolean
  readonly loadingRevision: boolean
  readonly onCloseConflictComparison: () => void
  readonly onCloseHistorical: () => void
  readonly onCloseWorkspaceSync: () => void
  readonly onFocusField: (fieldId: string) => void
  readonly onInspectPreviousRevision: () => void
  readonly onReloadConflict: (mode: 'compare_keep_draft' | 'replace_with_latest') => void
  readonly onRetrySave: () => void
  readonly persistedService: AuthorizedServiceAuthoringRecord | null
  readonly requestBanner: RequestBannerState | null
  readonly savedAtLabel: string | null
  readonly uiState: EditorUiState
  readonly validationIssues: readonly ValidationIssue[]
  readonly workspaceSyncNote: string | null
}

function RequestErrorBanner({
  errorSummaryRef,
  isPending,
  loadingRevision,
  onReloadConflict,
  onRetrySave,
  persistedService,
  requestBanner,
  shouldAttachRef,
}: {
  readonly errorSummaryRef: RefObject<HTMLDivElement | null>
  readonly isPending: boolean
  readonly loadingRevision: boolean
  readonly persistedService: AuthorizedServiceAuthoringRecord | null
  readonly requestBanner: RequestBannerState
  readonly shouldAttachRef: boolean
  readonly onReloadConflict: (mode: 'compare_keep_draft' | 'replace_with_latest') => void
  readonly onRetrySave: () => void
}) {
  return (
    <div
      ref={shouldAttachRef ? errorSummaryRef : undefined}
      role="alert"
      tabIndex={-1}
      className={`space-y-3 rounded-xl border p-4 text-sm ${
        requestBanner.isConflict
          ? 'border-(--m04-warning-border) bg-(--m04-warning-bg) text-(--m04-warning-fg)'
          : 'border-(--m04-danger-border) bg-(--m04-danger-bg) text-(--m04-danger-fg)'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-4.5 shrink-0" />
        <div className="space-y-1">
          <p className="font-semibold">{requestBanner.title}</p>
          <p className="text-xs leading-relaxed sm:text-sm">{requestBanner.message}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {requestBanner.code === 'service_revision_conflict' && persistedService ? (
          <>
            <button
              className="m04-btn min-h-8 bg-white px-3 py-1 text-xs"
              disabled={loadingRevision}
              type="button"
              onClick={() => onReloadConflict('compare_keep_draft')}
            >
              <RefreshCw aria-hidden="true" className="size-3.5" />
              <span>Muat pembanding terbaru &amp; pertahankan draft saya</span>
            </button>
            <button
              className="m04-btn min-h-8 bg-white px-3 py-1 text-xs"
              disabled={loadingRevision}
              type="button"
              onClick={() => onReloadConflict('replace_with_latest')}
            >
              <span>Ganti editor dengan revisi terbaru</span>
            </button>
          </>
        ) : (
          <button
            className="m04-btn min-h-8 bg-white px-3 py-1 text-xs"
            disabled={isPending}
            type="button"
            onClick={onRetrySave}
          >
            <RefreshCw aria-hidden="true" className="size-3.5" />
            <span>Coba simpan lagi</span>
          </button>
        )}
      </div>
    </div>
  )
}

function EditorStatusBanners({
  conflictComparisonLatest,
  errorSummaryRef,
  historicalSnapshot,
  isPending,
  loadingRevision,
  onCloseConflictComparison,
  onCloseHistorical,
  onCloseWorkspaceSync,
  onFocusField,
  onInspectPreviousRevision,
  onReloadConflict,
  onRetrySave,
  persistedService,
  requestBanner,
  savedAtLabel,
  uiState,
  validationIssues,
  workspaceSyncNote,
}: EditorStatusBannersProps) {
  return (
    <>
      {uiState === 'pending' ? (
        <div
          className="flex items-center gap-2.5 rounded-xl border border-(--m04-accent-border) bg-(--m04-accent-soft) px-4 py-3 text-sm text-(--m04-ink-primary)"
          role="status"
        >
          <RefreshCw aria-hidden="true" className="size-4 shrink-0 animate-spin" />
          <span>
            Menyimpan perubahan ke server... Kontrol dikunci sementara agar revisi tetap konsisten.
          </span>
        </div>
      ) : null}

      {conflictComparisonLatest ? (
        <div
          className="m04-sheet space-y-2 border-(--m04-accent-border) bg-(--m04-bg-public) p-4 text-xs"
          role="status"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-(--m04-ink-primary)">
              Pembanding terbaru dari server (Revisi {conflictComparisonLatest.serviceRevision})
            </p>
            <button
              className="m04-btn min-h-7 px-2 py-0.5 text-xs"
              type="button"
              onClick={onCloseConflictComparison}
            >
              Tutup pembanding
            </button>
          </div>
          <p className="text-(--m04-ink-secondary)">
            Nama terbaru{' '}
            <strong className="text-(--m04-ink-primary)">{conflictComparisonLatest.name}</strong> ·
            Slug <code className="font-mono">{conflictComparisonLatest.slug}</code>
          </p>
          <p className="m04-tabular text-(--m04-ink-secondary)">
            Harga dasar{' '}
            <strong className="text-(--m04-ink-primary)">
              {formatUiMoney(conflictComparisonLatest.pricingBasis.basePrice)}
            </strong>{' '}
            · Estimasi awal{' '}
            <strong className="text-(--m04-ink-primary)">
              {conflictComparisonLatest.pricingBasis.baseEstimatedTurnaroundWorkingDays} hari kerja
            </strong>{' '}
            · {conflictComparisonLatest.pricingBasis.addOnGroups.length} grup pilihan · Revisi
            termasuk{' '}
            <strong className="text-(--m04-ink-primary)">
              {conflictComparisonLatest.effectivePolicy.includedRevisionCount}
            </strong>
          </p>
          <p className="text-(--m04-ink-muted)">
            Draft kamu tetap dipertahankan di editor. Tekan Simpan perubahan lagi untuk menyimpan
            perubahanmu di atas revisi {conflictComparisonLatest.serviceRevision}.
          </p>
        </div>
      ) : null}

      {uiState === 'saved' ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-(--m04-success-border) bg-(--m04-success-bg) px-4 py-3 text-sm text-(--m04-success-fg)"
          role="status"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
            <span>
              <strong>Tersimpan{savedAtLabel ? ` (${savedAtLabel})` : ''}.</strong>{' '}
              {persistedService
                ? `Revisi aktif sekarang: ${persistedService.serviceRevision}. Komisi sebelumnya tetap menyimpan revisi lamanya.`
                : 'Perubahan berlaku untuk brief baru.'}
            </span>
          </div>
          {persistedService && persistedService.serviceRevision > 1 ? (
            <button
              className="m04-btn min-h-8 bg-white px-3 py-1 text-xs"
              disabled={loadingRevision}
              type="button"
              onClick={onInspectPreviousRevision}
            >
              <History aria-hidden="true" className="size-3.5" />
              <span>Lihat revisi {persistedService.serviceRevision - 1}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {workspaceSyncNote ? (
        <div
          className="flex items-center justify-between gap-2 rounded-xl border border-(--m04-accent-border) bg-white px-4 py-2.5 text-xs text-(--m04-ink-secondary)"
          role="status"
        >
          <span>{workspaceSyncNote}</span>
          <button
            aria-label="Tutup pemberitahuan sinkronisasi workspace"
            className="m04-btn min-h-7 min-w-7 px-1.5 py-0.5 text-xs"
            type="button"
            onClick={onCloseWorkspaceSync}
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      ) : null}

      {historicalSnapshot ? (
        <div className="m04-sheet space-y-2 border-(--m04-accent-border) p-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-(--m04-ink-primary)">
              Arsip revisi {historicalSnapshot.serviceRevision} (tidak berubah)
            </p>
            <button
              className="m04-btn min-h-7 px-2 py-0.5 text-xs"
              type="button"
              onClick={onCloseHistorical}
            >
              Tutup arsip
            </button>
          </div>
          <p className="m04-tabular text-(--m04-ink-secondary)">
            Harga dasar <strong>{formatUiMoney(historicalSnapshot.pricingBasis.basePrice)}</strong>{' '}
            · Estimasi awal{' '}
            <strong>
              {historicalSnapshot.pricingBasis.baseEstimatedTurnaroundWorkingDays} hari kerja
            </strong>{' '}
            · Revisi termasuk{' '}
            <strong>{historicalSnapshot.effectivePolicy.includedRevisionCount}</strong>
          </p>
          <p className="text-(--m04-ink-secondary)">
            {historicalSnapshot.effectivePolicy.resolvedTerms.renderedPlainText}
          </p>
        </div>
      ) : null}

      {validationIssues.length > 0 ? (
        <div
          ref={errorSummaryRef}
          className="space-y-2 rounded-xl border border-(--m04-danger-border) bg-(--m04-danger-bg) p-4 text-sm text-(--m04-danger-fg)"
          id="editor-error-summary"
          role="alert"
          tabIndex={-1}
        >
          <p className="font-semibold">
            Perbaiki {validationIssues.length} bagian berikut sebelum menyimpan (semua perubahanmu
            tetap aman di editor):
          </p>
          <ul className="list-disc space-y-1 pl-5 text-xs">
            {validationIssues.map(issue => (
              <li key={`${issue.pointer}:${issue.fieldId}:${issue.code}`}>
                <button
                  className="cursor-pointer text-left underline underline-offset-2 hover:opacity-80"
                  type="button"
                  onClick={() => onFocusField(issue.fieldId)}
                >
                  {issue.message}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {requestBanner ? (
        <RequestErrorBanner
          errorSummaryRef={errorSummaryRef}
          isPending={isPending}
          loadingRevision={loadingRevision}
          persistedService={persistedService}
          requestBanner={requestBanner}
          shouldAttachRef={validationIssues.length === 0}
          onReloadConflict={onReloadConflict}
          onRetrySave={onRetrySave}
        />
      ) : null}
    </>
  )
}

function ServiceListNav({
  isPending,
  onCreateNew,
  onSelectService,
  selectedServiceId,
  services,
}: {
  readonly isPending: boolean
  readonly selectedServiceId: string | null
  readonly services: readonly AuthorizedServiceAuthoringRecord[]
  readonly onCreateNew: () => void
  readonly onSelectService: (service: AuthorizedServiceAuthoringRecord) => void
}) {
  return (
    <div className="space-y-3">
      <button
        className="m04-btn m04-btn-primary w-full justify-start"
        disabled={isPending}
        type="button"
        onClick={onCreateNew}
      >
        <Plus aria-hidden="true" className="size-4 shrink-0" />
        <span className="truncate">Buat layanan baru</span>
      </button>

      <nav aria-label="Daftar layanan workspace" className="space-y-1">
        {services.length === 0 ? (
          <p className="p-2 text-xs text-(--m04-ink-muted)">Belum ada layanan tersimpan.</p>
        ) : (
          services.map(service => {
            const active = service.serviceId === selectedServiceId
            return (
              <button
                key={service.serviceId}
                aria-current={active ? 'page' : undefined}
                type="button"
                onClick={() => onSelectService(service)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  active
                    ? 'bg-(--m04-accent-soft) font-semibold text-(--m04-accent)'
                    : 'text-(--m04-ink-secondary) hover:bg-(--m04-bg-hover) hover:text-(--m04-ink-primary)'
                }`}
              >
                <span className="min-w-0 truncate">{service.name}</span>
                <span className="m04-tabular shrink-0 text-[11px] opacity-75">
                  R{service.serviceRevision}
                </span>
              </button>
            )
          })
        )}
      </nav>
    </div>
  )
}

function formatSavedTimeLabel(): string {
  return new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' }).format(new Date())
}

function WorkspaceTopHeader({
  draftName,
  isArchived,
  isEditorLocked,
  isPending,
  onOpenMobileDrawer,
  onSave,
  onToggleSidebar,
  persistedService,
  saveDisabled,
  sidebarExpanded,
  uiState,
}: {
  readonly draftName: string
  readonly isArchived: boolean
  readonly isEditorLocked: boolean
  readonly isPending: boolean
  readonly persistedService: AuthorizedServiceAuthoringRecord | null
  readonly saveDisabled: boolean
  readonly sidebarExpanded: boolean
  readonly uiState: EditorUiState
  readonly onOpenMobileDrawer: () => void
  readonly onSave: () => void
  readonly onToggleSidebar: () => void
}) {
  const mobileSaveLabel = isPending ? 'Menyimpan...' : 'Simpan'
  const desktopSaveLabel = isPending
    ? 'Menyimpan...'
    : persistedService
      ? 'Simpan perubahan'
      : 'Simpan layanan'

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-(--m04-border-hairline) bg-(--m04-bg-surface) px-3 sm:px-4 lg:h-13">
      <div className="flex min-w-0 items-center gap-2">
        <button
          aria-label="Buka menu layanan workspace"
          className="m04-btn min-h-9 min-w-9 px-2 py-1 lg:hidden"
          type="button"
          onClick={onOpenMobileDrawer}
        >
          <Menu aria-hidden="true" className="size-4.5" />
        </button>

        <button
          aria-expanded={sidebarExpanded}
          aria-label={sidebarExpanded ? 'Lipat sidebar layanan' : 'Perluas sidebar layanan'}
          className="m04-btn hidden min-h-9 min-w-9 px-2 py-1 lg:inline-flex"
          type="button"
          onClick={onToggleSidebar}
        >
          <PanelLeft aria-hidden="true" className="size-4.5" />
        </button>

        <a
          aria-label="Beresin Workspace Layanan"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md focus-visible:outline-offset-2 sm:gap-2"
          href="#main-stage"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- Local static brand mark SVG */}
          <img alt="" className="size-6 shrink-0" src="/brand/beresin-mark-warm.svg" />
          <span className="m04-display text-base font-bold text-(--m04-ink-primary)">beresin</span>
        </a>

        <span
          aria-hidden="true"
          className="hidden h-4 w-px bg-(--m04-border-hairline) sm:inline-block"
        />

        <div
          aria-label="Lokasi halaman"
          className="hidden min-w-0 items-center gap-1.5 text-sm sm:flex"
        >
          <span className="text-(--m04-ink-muted)">Layanan</span>
          <span aria-hidden="true" className="text-(--m04-ink-muted)">
            /
          </span>
          <span className="truncate font-semibold text-(--m04-ink-primary)">
            {draftName || 'Draft layanan baru'}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <div className="hidden sm:block">
          <StatusPill
            isArchived={isArchived}
            persistedService={persistedService}
            uiState={uiState}
          />
        </div>
        <button
          className="m04-btn m04-btn-primary min-h-9 px-3 py-1.5 text-xs sm:px-3.5 sm:text-sm"
          disabled={isEditorLocked || saveDisabled}
          type="button"
          onClick={onSave}
        >
          <Save aria-hidden="true" className="size-4 shrink-0" />
          <span className="sm:hidden">{mobileSaveLabel}</span>
          <span className="hidden sm:inline">{desktopSaveLabel}</span>
        </button>
      </div>
    </header>
  )
}

function DesktopSidebar({
  isPending,
  onCreateNew,
  onExpand,
  onSelectService,
  selectedServiceId,
  services,
  sidebarExpanded,
  workspaceDefault,
}: {
  readonly isPending: boolean
  readonly selectedServiceId: string | null
  readonly services: readonly AuthorizedServiceAuthoringRecord[]
  readonly sidebarExpanded: boolean
  readonly workspaceDefault: WorkspaceDefaultPolicy | null
  readonly onCreateNew: () => void
  readonly onExpand: () => void
  readonly onSelectService: (service: AuthorizedServiceAuthoringRecord) => void
}) {
  return (
    <aside
      className={`hidden shrink-0 border-r border-(--m04-border-hairline) bg-(--m04-bg-surface) transition-[width] duration-150 lg:flex lg:flex-col ${
        sidebarExpanded ? 'w-56 p-3.5' : 'w-16.5 items-center p-2.5'
      }`}
    >
      {sidebarExpanded ? (
        <>
          <div className="mb-3 rounded-lg border border-(--m04-border-hairline) bg-(--m04-bg-work) px-3 py-2.5">
            <p className="truncate text-xs font-semibold text-(--m04-ink-primary)">
              {workspaceDefault?.publicDesignerName ?? 'Workspace desainer'}
            </p>
            <p className="m04-tabular mt-0.5 text-[11px] text-(--m04-ink-muted)">
              Mata uang workspace {workspaceDefault?.currency ?? 'IDR'}
            </p>
          </div>
          <ServiceListNav
            isPending={isPending}
            selectedServiceId={selectedServiceId}
            services={services}
            onCreateNew={onCreateNew}
            onSelectService={onSelectService}
          />
        </>
      ) : (
        <div className="flex flex-col items-center gap-2">
          <button
            aria-label="Buat layanan baru"
            className="m04-btn m04-btn-primary min-h-10 min-w-10 p-2"
            disabled={isPending}
            title="Buat layanan baru"
            type="button"
            onClick={onCreateNew}
          >
            <Plus aria-hidden="true" className="size-4" />
          </button>
          <button
            aria-label="Perluas daftar layanan"
            className="m04-btn min-h-10 min-w-10 p-2"
            title="Daftar layanan"
            type="button"
            onClick={onExpand}
          >
            <Briefcase aria-hidden="true" className="size-4" />
          </button>
        </div>
      )}
    </aside>
  )
}

function EmptyServiceGuide({
  onFillStarter,
  onStartBlank,
}: {
  readonly onFillStarter: () => void
  readonly onStartBlank: () => void
}) {
  return (
    <section className="m04-sheet space-y-3 p-5 sm:p-6">
      <h2 className="text-base font-semibold text-(--m04-ink-primary)">
        Siapkan satu layanan baru
      </h2>
      <ol className="list-decimal space-y-1.5 pl-5 text-sm text-(--m04-ink-secondary)">
        <li>Tentukan harga dasar dan estimasi pengerjaan awal dalam hari kerja.</li>
        <li>Susun grup pilihan wajib dan add-on opsional untuk klien.</li>
        <li>
          Atur hak pakai, pewarisan aturan workspace, dan ketentuan dengan 5 field dinamis resmi.
        </li>
      </ol>
      <div className="flex flex-wrap gap-2 pt-1">
        <button className="m04-btn m04-btn-primary" type="button" onClick={onFillStarter}>
          Isi contoh paket poster konser
        </button>
        <button className="m04-btn" type="button" onClick={onStartBlank}>
          Mulai isi dari awal
        </button>
      </div>
    </section>
  )
}

function MobileNavDrawer({
  isPending,
  onCreateNew,
  onOpenChange,
  onSelectService,
  open,
  selectedServiceId,
  services,
}: {
  readonly isPending: boolean
  readonly open: boolean
  readonly selectedServiceId: string | null
  readonly services: readonly AuthorizedServiceAuthoringRecord[]
  readonly onCreateNew: () => void
  readonly onOpenChange: (open: boolean) => void
  readonly onSelectService: (service: AuthorizedServiceAuthoringRecord) => void
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-50 bg-(--m04-overlay) backdrop-blur-[1px] lg:hidden" />
        <BaseDialog.Viewport className="fixed inset-0 z-50 flex lg:hidden">
          <BaseDialog.Popup className="m04-scope flex h-full w-72 max-w-[85vw] flex-col border-r border-(--m04-border-hairline) bg-(--m04-bg-surface) p-4 shadow-xl focus:outline-none">
            <div className="mb-4 flex items-center justify-between border-b border-(--m04-border-hairline) pb-3">
              <BaseDialog.Title className="m04-display text-base font-bold text-(--m04-ink-primary)">
                Layanan workspace
              </BaseDialog.Title>
              <BaseDialog.Close
                aria-label="Tutup menu layanan"
                className="m04-btn min-h-8 min-w-8 px-2 py-1"
              >
                <X aria-hidden="true" className="size-4" />
              </BaseDialog.Close>
            </div>
            <div className="flex-1 overflow-y-auto">
              <ServiceListNav
                isPending={isPending}
                selectedServiceId={selectedServiceId}
                services={services}
                onCreateNew={onCreateNew}
                onSelectService={onSelectService}
              />
            </div>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

function buildInitialWorkspaceState(
  defaultPolicy: WorkspaceDefaultPolicy,
  items: readonly AuthorizedServiceAuthoringRecord[],
  initialServiceId?: string,
) {
  const target =
    (initialServiceId ? items.find(s => s.serviceId === initialServiceId) : null) ??
    items[0] ??
    null
  if (!target) {
    return {
      draft: createEmptyServiceDraft(defaultPolicy.currency),
      previewSelections: {} as Record<string, number>,
      selectedServiceId: null as string | null,
      uiState: 'empty' as EditorUiState,
    }
  }
  const nextDraft = draftFromAuthorizedService(target)
  const projection = projectPublicServicePreview(nextDraft, defaultPolicy, {
    serviceId: target.serviceId,
    serviceRevision: target.serviceRevision,
    workspaceIntakeOpen: target.workspaceIntakeOpen,
  })
  return {
    draft: nextDraft,
    previewSelections: getDefaultPublicPreviewSelections(projection.pricingBasis),
    selectedServiceId: target.serviceId,
    uiState: 'pristine' as EditorUiState,
  }
}

interface WorkspaceMainContentProps {
  readonly activeTab: 'editor' | 'preview'
  readonly afterEffective: ReturnType<typeof resolveEffectivePolicyDraft> | null
  readonly conflictComparisonLatest: AuthorizedServiceAuthoringRecord | null
  readonly draft: ServiceAuthoringDraft | null
  readonly errorSummaryRef: RefObject<HTMLDivElement | null>
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly historicalSnapshot: AuthorizedServiceRevisionSnapshot | null
  readonly isArchived: boolean
  readonly isEditorLocked: boolean
  readonly isPending: boolean
  readonly loadError: { readonly message: string; readonly title: string } | null
  readonly loadingRevision: boolean
  readonly onChangeDraft: (next: ServiceAuthoringDraft) => void
  readonly onCloseConflictComparison: () => void
  readonly onCloseHistorical: () => void
  readonly onCloseWorkspaceSync: () => void
  readonly onFillStarter: () => void
  readonly onFocusField: (fieldId: string) => void
  readonly onInspectPreviousRevision: () => void
  readonly onOpenWorkspaceDefaultDialog: () => void
  readonly onReloadConflict: (mode: 'compare_keep_draft' | 'replace_with_latest') => void
  readonly onResetPreviewSelections: () => void
  readonly onRetryLoad: () => void
  readonly onRetrySave: () => void
  readonly onSelectPreviewSingle: (groupId: string, optionId: string) => void
  readonly onStartBlank: () => void
  readonly onTabChange: (tab: 'editor' | 'preview') => void
  readonly onTogglePreviewMultiple: (optionId: string) => void
  readonly onUpdatePreviewQuantity: (optionId: string, nextQty: number) => void
  readonly persistedService: AuthorizedServiceAuthoringRecord | null
  readonly previewSelections: Readonly<Record<string, number>>
  readonly publicPreview: ReturnType<typeof projectPublicServicePreview> | null
  readonly quickEstimate: ProvisionalEstimateResult | null
  readonly requestBanner: RequestBannerState | null
  readonly savedAtLabel: string | null
  readonly uiState: EditorUiState
  readonly validationIssues: readonly ValidationIssue[]
  readonly workspaceDefault: WorkspaceDefaultPolicy | null
  readonly workspaceSyncNote: string | null
}

function WorkspaceMainContent({
  activeTab,
  afterEffective,
  conflictComparisonLatest,
  draft,
  errorSummaryRef,
  headingRef,
  historicalSnapshot,
  isArchived,
  isEditorLocked,
  isPending,
  loadError,
  loadingRevision,
  onChangeDraft,
  onCloseConflictComparison,
  onCloseHistorical,
  onCloseWorkspaceSync,
  onFillStarter,
  onFocusField,
  onInspectPreviousRevision,
  onOpenWorkspaceDefaultDialog,
  onReloadConflict,
  onResetPreviewSelections,
  onRetryLoad,
  onRetrySave,
  onSelectPreviewSingle,
  onStartBlank,
  onTabChange,
  onTogglePreviewMultiple,
  onUpdatePreviewQuantity,
  persistedService,
  previewSelections,
  publicPreview,
  quickEstimate,
  requestBanner,
  savedAtLabel,
  uiState,
  validationIssues,
  workspaceDefault,
  workspaceSyncNote,
}: WorkspaceMainContentProps) {
  if (uiState === 'loading') {
    return (
      <div aria-busy="true" className="mx-auto max-w-[820px] space-y-4" role="status">
        <div className="m04-sheet p-6">
          <p className="text-sm font-medium text-(--m04-ink-secondary)">
            Memuat konfigurasi layanan dan aturan bawaan workspace...
          </p>
        </div>
      </div>
    )
  }

  if (uiState === 'load_error' && loadError) {
    return (
      <div className="mx-auto max-w-[680px]">
        <div className="m04-sheet space-y-3 p-6" role="alert">
          <h1
            ref={headingRef}
            className="m04-display text-xl font-bold text-(--m04-ink-primary)"
            tabIndex={-1}
          >
            {loadError.title}
          </h1>
          <p className="text-sm text-(--m04-ink-secondary)">{loadError.message}</p>
          <button className="m04-btn m04-btn-primary" type="button" onClick={onRetryLoad}>
            <RefreshCw aria-hidden="true" className="size-4" />
            <span>Coba muat ulang</span>
          </button>
        </div>
      </div>
    )
  }

  if (!draft || !workspaceDefault || !afterEffective || !publicPreview) return null

  return (
    <div className="mx-auto w-full max-w-[1040px] space-y-4">
      <BaseTabs.Root
        value={activeTab}
        onValueChange={val => {
          if (val === 'editor' || val === 'preview') onTabChange(val)
        }}
      >
        <div className="mx-auto flex w-full max-w-[820px] flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1
                ref={headingRef}
                className="m04-display text-2xl font-bold text-(--m04-ink-primary)"
                tabIndex={-1}
              >
                {persistedService
                  ? draft.name.trim() || persistedService.name
                  : 'Atur draft layanan baru'}
              </h1>
              <div className="sm:hidden">
                <StatusPill
                  isArchived={isArchived}
                  persistedService={persistedService}
                  uiState={uiState}
                />
              </div>
            </div>
            <p className="mt-1 text-sm text-(--m04-ink-secondary)">
              Kelola harga dasar, add-on, aturan pewarisan, dan tinjau tampilan publik klien secara
              terpisah.
            </p>
          </div>

          <BaseTabs.List
            activateOnFocus
            aria-label="Mode tampilan layanan"
            className="inline-flex max-w-full rounded-lg border border-(--m04-border-hairline) bg-(--m04-bg-surface) p-1"
          >
            <BaseTabs.Tab
              className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold text-(--m04-ink-secondary) transition-colors data-active:bg-(--m04-accent-soft) data-active:text-(--m04-accent)"
              value="editor"
            >
              <span>Editor layanan</span>
            </BaseTabs.Tab>
            <BaseTabs.Tab
              className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold text-(--m04-ink-secondary) transition-colors data-active:bg-(--m04-accent-soft) data-active:text-(--m04-accent)"
              value="preview"
            >
              <Eye aria-hidden="true" className="size-4" />
              <span>Preview klien</span>
            </BaseTabs.Tab>
          </BaseTabs.List>
        </div>

        <BaseTabs.Panel className="mt-4" value="editor">
          <div className="mx-auto w-full max-w-[820px] space-y-4">
            {uiState !== 'empty' && quickEstimate ? (
              <QuickEstimateBar
                estimate={quickEstimate}
                onOpenPreview={() => onTabChange('preview')}
              />
            ) : null}

            <EditorStatusBanners
              conflictComparisonLatest={conflictComparisonLatest}
              errorSummaryRef={errorSummaryRef}
              historicalSnapshot={historicalSnapshot}
              isPending={isPending}
              loadingRevision={loadingRevision}
              persistedService={persistedService}
              requestBanner={requestBanner}
              savedAtLabel={savedAtLabel}
              uiState={uiState}
              validationIssues={validationIssues}
              workspaceSyncNote={workspaceSyncNote}
              onCloseConflictComparison={onCloseConflictComparison}
              onCloseHistorical={onCloseHistorical}
              onCloseWorkspaceSync={onCloseWorkspaceSync}
              onFocusField={onFocusField}
              onInspectPreviousRevision={onInspectPreviousRevision}
              onReloadConflict={onReloadConflict}
              onRetrySave={onRetrySave}
            />

            {uiState === 'empty' ? (
              <EmptyServiceGuide onFillStarter={onFillStarter} onStartBlank={onStartBlank} />
            ) : null}

            <PricingAddOnsSection
              key={persistedService?.serviceId ?? 'new-service'}
              currency={workspaceDefault.currency}
              disabled={isEditorLocked}
              draft={draft}
              isNewService={!persistedService}
              issues={validationIssues}
              serverFieldErrors={requestBanner?.fieldErrors ?? {}}
              onChange={onChangeDraft}
            />

            <PolicyTermsSection
              afterEffective={afterEffective}
              disabled={isEditorLocked}
              draft={draft}
              issues={validationIssues}
              persistedService={persistedService}
              serverFieldErrors={requestBanner?.fieldErrors ?? {}}
              workspaceDefault={workspaceDefault}
              onChange={onChangeDraft}
              onOpenWorkspaceDefaultDialog={onOpenWorkspaceDefaultDialog}
            />
          </div>
        </BaseTabs.Panel>

        <BaseTabs.Panel className="mt-4" value="preview">
          <ClientPreviewPanel
            preview={publicPreview}
            selections={previewSelections}
            onResetSelections={onResetPreviewSelections}
            onSelectSingle={onSelectPreviewSingle}
            onToggleMultiple={onTogglePreviewMultiple}
            onUpdateQuantity={onUpdatePreviewQuantity}
          />
        </BaseTabs.Panel>
      </BaseTabs.Root>
    </div>
  )
}

export interface ServiceAuthoringWorkspaceProps {
  readonly api?: ServiceAuthoringApiClient
  readonly initialServiceId?: string
}

export function ServiceAuthoringWorkspace({
  api: providedApi,
  initialServiceId,
}: ServiceAuthoringWorkspaceProps) {
  const api = useMemo(() => providedApi ?? createServiceAuthoringApiClient(), [providedApi])

  const [sidebarExpanded, setSidebarExpanded] = useState(true)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<'editor' | 'preview'>('editor')
  const [reloadTick, setReloadTick] = useState(0)

  const [workspaceDefault, setWorkspaceDefault] = useState<WorkspaceDefaultPolicy | null>(null)
  const [services, setServices] = useState<AuthorizedServiceAuthoringRecord[]>([])
  const [selectedServiceId, setSelectedServiceId] = useState<string | null>(
    initialServiceId ?? null,
  )
  const [draft, setDraft] = useState<ServiceAuthoringDraft | null>(null)

  const [uiState, setUiState] = useState<EditorUiState>('loading')
  const [liveStatusMessage, setLiveStatusMessage] = useState('')
  const [loadError, setLoadError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>([])
  const [requestBanner, setRequestBanner] = useState<RequestBannerState | null>(null)
  const [savedAtLabel, setSavedAtLabel] = useState<string | null>(null)

  const [previewSelections, setPreviewSelections] = useState<Record<string, number>>({})
  const [workspaceDefaultDialogOpen, setWorkspaceDefaultDialogOpen] = useState(false)
  const [workspaceSyncNote, setWorkspaceSyncNote] = useState<string | null>(null)
  const [historicalSnapshot, setHistoricalSnapshot] =
    useState<AuthorizedServiceRevisionSnapshot | null>(null)
  const [conflictComparisonLatest, setConflictComparisonLatest] =
    useState<AuthorizedServiceAuthoringRecord | null>(null)
  const [loadingRevision, setLoadingRevision] = useState(false)

  const errorSummaryRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const persistedService = useMemo(
    () =>
      selectedServiceId
        ? (services.find(item => item.serviceId === selectedServiceId) ?? null)
        : null,
    [selectedServiceId, services],
  )

  const announce = useCallback((message: string) => {
    setLiveStatusMessage('')
    globalThis.queueMicrotask(() => {
      setLiveStatusMessage(message)
    })
  }, [])

  useEffect(() => {
    let cancelled = false

    async function fetchInitial() {
      try {
        const [defaultPolicy, serviceList] = await Promise.all([
          api.getWorkspaceDefaultPolicy(),
          api.listWorkspaceServices(),
        ])
        if (cancelled) return

        setWorkspaceDefault(defaultPolicy)
        const items = [...serviceList.items]
        setServices(items)

        const initial = buildInitialWorkspaceState(defaultPolicy, items, initialServiceId)
        setSelectedServiceId(initial.selectedServiceId)
        setDraft(initial.draft)
        setPreviewSelections(initial.previewSelections)
        setUiState(initial.uiState)
        setValidationIssues([])
        setRequestBanner(null)
        setHistoricalSnapshot(null)
        setConflictComparisonLatest(null)
      } catch (error) {
        if (cancelled) return
        const normalized = normalizeServiceAuthoringError(error)
        setLoadError({ message: normalized.message, title: normalized.title })
        setUiState('load_error')
      }
    }

    void fetchInitial()
    return () => {
      cancelled = true
    }
  }, [api, initialServiceId, reloadTick])

  function retryInitialLoad() {
    setUiState('loading')
    setLoadError(null)
    setReloadTick(n => n + 1)
  }

  function selectExistingService(service: AuthorizedServiceAuthoringRecord) {
    if (!workspaceDefault) return
    setSelectedServiceId(service.serviceId)
    const nextDraft = draftFromAuthorizedService(service)
    setDraft(nextDraft)
    const projection = projectPublicServicePreview(nextDraft, workspaceDefault, {
      serviceId: service.serviceId,
      serviceRevision: service.serviceRevision,
      workspaceIntakeOpen: service.workspaceIntakeOpen,
    })
    setPreviewSelections(getDefaultPublicPreviewSelections(projection.pricingBasis))
    setValidationIssues([])
    setRequestBanner(null)
    setHistoricalSnapshot(null)
    setConflictComparisonLatest(null)
    setSavedAtLabel(null)
    setUiState('pristine')
    setMobileDrawerOpen(false)
    announce(`Membuka layanan ${service.name}.`)
  }

  function startNewEmptyService() {
    if (!workspaceDefault) return
    setSelectedServiceId(null)
    setDraft(createEmptyServiceDraft(workspaceDefault.currency))
    setPreviewSelections({})
    setValidationIssues([])
    setRequestBanner(null)
    setHistoricalSnapshot(null)
    setConflictComparisonLatest(null)
    setSavedAtLabel(null)
    setActiveTab('editor')
    setUiState('empty')
    setMobileDrawerOpen(false)
    announce('Memulai draft layanan baru.')
  }

  function fillStarterTemplate() {
    if (!workspaceDefault) return
    const starter = createStarterServiceDraft(workspaceDefault.currency)
    setDraft(starter)
    const projection = projectPublicServicePreview(starter, workspaceDefault, {
      serviceId: 'draft-preview',
      serviceRevision: 1,
      workspaceIntakeOpen: true,
    })
    setPreviewSelections(getDefaultPublicPreviewSelections(projection.pricingBasis))
    setValidationIssues([])
    setRequestBanner(null)
    setUiState('edited')
    announce('Contoh paket layanan dimuat ke editor.')
  }

  function handleDraftChange(next: ServiceAuthoringDraft) {
    setDraft(next)
    setSavedAtLabel(null)
    if (uiState === 'validation_error' && workspaceDefault) {
      const nextIssues = validateServiceDraft(next, workspaceDefault)
      setValidationIssues(nextIssues)
      if (nextIssues.length === 0) setUiState('edited')
      return
    }
    if (uiState !== 'conflict' && uiState !== 'request_error') {
      setUiState('edited')
    }
  }

  function focusFieldById(fieldId: string) {
    setActiveTab('editor')
    globalThis.requestAnimationFrame(() => {
      const el = document.getElementById(fieldId)
      if (!el) return
      el.focus()
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'auto', block: 'center' })
      }
    })
  }

  function applySaveFailure(error: unknown) {
    const normalized = normalizeServiceAuthoringError(error)
    setRequestBanner({
      code: normalized.code,
      fieldErrors: normalized.fieldErrors,
      isConflict: normalized.isConflict,
      message: normalized.message,
      title: normalized.title,
    })
    setUiState(normalized.isConflict ? 'conflict' : 'request_error')
    announce(normalized.title)
    globalThis.requestAnimationFrame(() => {
      errorSummaryRef.current?.focus()
    })
  }

  async function submitExistingServiceUpdate(
    currentPersisted: AuthorizedServiceAuthoringRecord,
    currentDraft: ServiceAuthoringDraft,
  ) {
    const patch = buildUpdateWorkspaceServicePatch(currentPersisted, currentDraft)
    if (!patch) {
      setUiState('saved')
      setSavedAtLabel('Tidak ada perubahan baru')
      announce('Semua perubahan sudah tersimpan.')
      return
    }
    setUiState('pending')
    announce('Menyimpan perubahan layanan...')
    try {
      const updated = await api.updateWorkspaceService(currentPersisted.serviceId, patch)
      setServices(prev => prev.map(item => (item.serviceId === updated.serviceId ? updated : item)))
      setDraft(draftFromAuthorizedService(updated))
      setSavedAtLabel(formatSavedTimeLabel())
      setHistoricalSnapshot(null)
      setConflictComparisonLatest(null)
      setUiState('saved')
      announce(`Perubahan tersimpan sebagai revisi ${updated.serviceRevision}.`)
    } catch (error) {
      applySaveFailure(error)
    }
  }

  async function submitNewServiceCreate(currentDraft: ServiceAuthoringDraft) {
    setUiState('pending')
    announce('Membuat layanan baru...')
    try {
      const created = await api.createWorkspaceService(
        buildCreateWorkspaceServicePayload(currentDraft),
      )
      setServices(prev => [created, ...prev])
      setSelectedServiceId(created.serviceId)
      setDraft(draftFromAuthorizedService(created))
      setSavedAtLabel(formatSavedTimeLabel())
      setUiState('saved')
      announce(`Layanan ${created.name} berhasil dibuat pada revisi ${created.serviceRevision}.`)
    } catch (error) {
      applySaveFailure(error)
    }
  }

  async function handleSaveService() {
    if (!draft || !workspaceDefault) return
    if (persistedService?.archivedAt) {
      setRequestBanner({
        code: 'service_archived',
        fieldErrors: {},
        isConflict: true,
        message: 'Layanan yang sudah diarsipkan tidak dapat diubah lagi.',
        title: 'Layanan sudah diarsipkan',
      })
      setUiState('conflict')
      return
    }

    const issues = validateServiceDraft(draft, workspaceDefault)
    if (issues.length > 0) {
      setValidationIssues(issues)
      setRequestBanner(null)
      setUiState('validation_error')
      announce(`Ada ${issues.length} bagian yang perlu diperbaiki sebelum menyimpan.`)
      globalThis.requestAnimationFrame(() => {
        if (errorSummaryRef.current) errorSummaryRef.current.focus()
        else if (issues[0]) focusFieldById(issues[0].fieldId)
      })
      return
    }

    setValidationIssues([])
    setRequestBanner(null)
    if (persistedService) {
      await submitExistingServiceUpdate(persistedService, draft)
    } else {
      await submitNewServiceCreate(draft)
    }
  }

  async function handleReloadLatestForConflict(mode: 'compare_keep_draft' | 'replace_with_latest') {
    if (!persistedService) return
    setLoadingRevision(true)
    try {
      const latest = await api.getWorkspaceService(persistedService.serviceId)
      setServices(prev => prev.map(item => (item.serviceId === latest.serviceId ? latest : item)))
      if (mode === 'replace_with_latest') {
        setDraft(draftFromAuthorizedService(latest))
        setConflictComparisonLatest(null)
        setRequestBanner(null)
        setUiState('pristine')
        announce(`Memuat revisi terbaru (${latest.serviceRevision}) dari server.`)
      } else {
        setConflictComparisonLatest(latest)
        setRequestBanner(null)
        setUiState('edited')
        announce(
          `Revisi server terbaru (${latest.serviceRevision}) dimuat ke kolom pembanding. Draft kamu tetap dipertahankan.`,
        )
      }
    } catch (error) {
      applySaveFailure(error)
    } finally {
      setLoadingRevision(false)
    }
  }

  async function handleInspectPreviousRevision() {
    if (!persistedService || persistedService.serviceRevision <= 1) return
    setLoadingRevision(true)
    try {
      const snap = await api.getWorkspaceServiceRevision(
        persistedService.serviceId,
        persistedService.serviceRevision - 1,
      )
      setHistoricalSnapshot(snap)
      announce(`Menampilkan arsip revisi ${snap.serviceRevision}.`)
    } catch (error) {
      applySaveFailure(error)
    } finally {
      setLoadingRevision(false)
    }
  }

  async function handleWorkspaceDefaultUpdated(result: WorkspaceDefaultPolicyUpdateResult) {
    setWorkspaceDefault(result.workspaceDefaultPolicy)
    if (result.advancedInheritingServiceIds.length > 0) {
      setWorkspaceSyncNote(
        `Bawaan workspace diperbarui ke revisi ${result.workspaceDefaultPolicy.policyRevision}. Aturan yang mewarisi bawaan ikut diperbarui, sementara override layanan tetap bertahan.`,
      )
      try {
        const refreshed = await api.listWorkspaceServices()
        setServices([...refreshed.items])
      } catch {
        // Keep unsaved draft intact if list refresh fails
      }
    } else {
      setWorkspaceSyncNote(
        `Bawaan workspace diperbarui ke revisi ${result.workspaceDefaultPolicy.policyRevision}.`,
      )
    }
    announce('Aturan bawaan workspace diperbarui.')
  }

  const afterEffective = useMemo(() => {
    if (!draft || !workspaceDefault) return null
    return resolveEffectivePolicyDraft(
      draft,
      workspaceDefault,
      persistedService?.serviceId ?? 'draft-preview',
      persistedService ? persistedService.serviceRevision + 1 : 1,
    )
  }, [draft, persistedService, workspaceDefault])

  const publicPreview = useMemo(() => {
    if (!draft || !workspaceDefault) return null
    return projectPublicServicePreview(draft, workspaceDefault, {
      serviceId: persistedService?.serviceId ?? 'draft-preview',
      serviceRevision: persistedService?.serviceRevision ?? 1,
      workspaceIntakeOpen: persistedService?.workspaceIntakeOpen ?? true,
    })
  }, [draft, persistedService, workspaceDefault])

  const quickEstimate = useMemo(
    () =>
      publicPreview
        ? computeProvisionalEstimate(publicPreview.pricingBasis, previewSelections)
        : null,
    [previewSelections, publicPreview],
  )

  const isPending = uiState === 'pending'
  const isArchived = Boolean(persistedService?.archivedAt)
  const isEditorLocked = isPending || isArchived

  function handleSelectPreviewSingle(groupId: string, optionId: string) {
    const group = publicPreview?.pricingBasis.addOnGroups.find(g => g.groupId === groupId)
    if (!group) return
    setPreviewSelections(prev => {
      const next = { ...prev }
      for (const opt of group.options) delete next[opt.addOnId]
      next[optionId] = 1
      return next
    })
  }

  function handleTogglePreviewMultiple(optionId: string) {
    setPreviewSelections(prev => {
      const next = { ...prev }
      if ((next[optionId] ?? 0) > 0) delete next[optionId]
      else next[optionId] = 1
      return next
    })
  }

  function handleUpdatePreviewQuantity(optionId: string, nextQuantity: number) {
    setPreviewSelections(prev => {
      const next = { ...prev }
      if (nextQuantity <= 0) delete next[optionId]
      else next[optionId] = nextQuantity
      return next
    })
  }

  return (
    <div className="m04-scope flex min-h-dvh flex-col">
      <a className="m04-skip-link" href="#main-stage">
        Lewati ke konten utama
      </a>

      <div aria-atomic="true" aria-live="polite" className="sr-only" role="status">
        {liveStatusMessage}
      </div>

      <WorkspaceTopHeader
        draftName={draft?.name.trim() ?? ''}
        isArchived={isArchived}
        isEditorLocked={isEditorLocked}
        isPending={isPending}
        persistedService={persistedService}
        saveDisabled={uiState === 'loading' || uiState === 'load_error' || !draft}
        sidebarExpanded={sidebarExpanded}
        uiState={uiState}
        onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
        onSave={() => void handleSaveService()}
        onToggleSidebar={() => setSidebarExpanded(prev => !prev)}
      />

      <div className="flex min-h-0 flex-1">
        <DesktopSidebar
          isPending={isPending}
          selectedServiceId={selectedServiceId}
          services={services}
          sidebarExpanded={sidebarExpanded}
          workspaceDefault={workspaceDefault}
          onCreateNew={startNewEmptyService}
          onExpand={() => setSidebarExpanded(true)}
          onSelectService={selectExistingService}
        />

        <main className="min-w-0 flex-1 px-3 py-5 sm:px-6 lg:px-8" id="main-stage" tabIndex={-1}>
          <WorkspaceMainContent
            activeTab={activeTab}
            afterEffective={afterEffective}
            conflictComparisonLatest={conflictComparisonLatest}
            draft={draft}
            errorSummaryRef={errorSummaryRef}
            headingRef={headingRef}
            historicalSnapshot={historicalSnapshot}
            isArchived={isArchived}
            isEditorLocked={isEditorLocked}
            isPending={isPending}
            loadError={loadError}
            loadingRevision={loadingRevision}
            persistedService={persistedService}
            previewSelections={previewSelections}
            publicPreview={publicPreview}
            quickEstimate={quickEstimate}
            requestBanner={requestBanner}
            savedAtLabel={savedAtLabel}
            uiState={uiState}
            validationIssues={validationIssues}
            workspaceDefault={workspaceDefault}
            workspaceSyncNote={workspaceSyncNote}
            onChangeDraft={handleDraftChange}
            onCloseConflictComparison={() => setConflictComparisonLatest(null)}
            onCloseHistorical={() => setHistoricalSnapshot(null)}
            onCloseWorkspaceSync={() => setWorkspaceSyncNote(null)}
            onFillStarter={fillStarterTemplate}
            onFocusField={focusFieldById}
            onInspectPreviousRevision={() => void handleInspectPreviousRevision()}
            onOpenWorkspaceDefaultDialog={() => setWorkspaceDefaultDialogOpen(true)}
            onReloadConflict={mode => void handleReloadLatestForConflict(mode)}
            onResetPreviewSelections={() => {
              if (publicPreview) {
                setPreviewSelections(getDefaultPublicPreviewSelections(publicPreview.pricingBasis))
              }
            }}
            onRetryLoad={retryInitialLoad}
            onRetrySave={() => void handleSaveService()}
            onSelectPreviewSingle={handleSelectPreviewSingle}
            onStartBlank={() => {
              setUiState('edited')
              focusFieldById('field-service-name')
            }}
            onTabChange={setActiveTab}
            onTogglePreviewMultiple={handleTogglePreviewMultiple}
            onUpdatePreviewQuantity={handleUpdatePreviewQuantity}
          />
        </main>
      </div>

      <MobileNavDrawer
        isPending={isPending}
        open={mobileDrawerOpen}
        selectedServiceId={selectedServiceId}
        services={services}
        onCreateNew={startNewEmptyService}
        onOpenChange={setMobileDrawerOpen}
        onSelectService={selectExistingService}
      />

      {workspaceDefault ? (
        <WorkspaceDefaultPolicyDialog
          key={`${workspaceDefault.policyId}-${workspaceDefaultDialogOpen ? 'open' : 'closed'}`}
          api={api}
          open={workspaceDefaultDialogOpen}
          workspaceDefault={workspaceDefault}
          onClose={() => setWorkspaceDefaultDialogOpen(false)}
          onUpdated={result => void handleWorkspaceDefaultUpdated(result)}
        />
      ) : null}
    </div>
  )
}
