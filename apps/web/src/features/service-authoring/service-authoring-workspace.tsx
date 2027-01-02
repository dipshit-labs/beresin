'use client'

import type { RefObject } from 'react'

import type {
  ProvisionalEstimateResult,
  ServiceAuthoringDraft,
  ServiceConflictFieldKey,
  ValidationIssue,
} from './service-authoring-model'
import type { RequestFormRawInputs } from '@/features/request-form-builder/request-form-model'
import type {
  AuthorizedAddOnGroup,
  AuthorizedServiceAuthoringRecord,
  AuthorizedServiceRevisionSnapshot,
  CreateWorkspaceServiceRequest,
  ServiceAuthoringApiClient,
  ServiceRequestFormAuthoringConfig,
  UpdateWorkspaceServiceRequest,
  WorkspaceDefaultPolicy,
  WorkspaceDefaultPolicyUpdateResult,
  WorkspaceServiceListResponse,
} from '@/lib/api/service-authoring-v2'

import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { useForm } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { cn } from 'cn'
import {
  Briefcase,
  Eye,
  History,
  Loader2,
  Menu,
  PanelLeft,
  Plus,
  RefreshCw,
  Save,
  X,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import { parseAsStringLiteral, useQueryState } from 'nuqs'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { BrandMark } from '@/components/brand/brand-mark'
import {
  Alert,
  Button,
  Card,
  ErrorState,
  SkeletonCard,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui'
import { RequestFormBuilderPanel } from '@/features/request-form-builder/request-form-builder-panel'
import { RequestFormClientPreview } from '@/features/request-form-builder/request-form-client-preview'
import { projectRequestFormClientPreview } from '@/features/request-form-builder/request-form-model'
import {
  createServiceAuthoringApiClient,
  normalizeServiceAuthoringError,
} from '@/lib/api/service-authoring-v2'
import {
  createSessionScopedKey,
  FeatureMessagesProvider,
  shouldRetryHttpV2Query,
  useHttpV2Transport,
  useSessionBoundary,
} from '@/providers'

import { ClientPreviewPanel } from './client-preview-panel'
import { formatUiMoney } from './iso-4217'
import { createBlockUuid } from './lexical-terms'
import { serviceEditorMessages } from './messages/editor.id'
import { PolicyTermsSection } from './policy-terms-section'
import { PricingAddOnsSection } from './pricing-addons-section'
import {
  applyServerFieldsToServiceDraft,
  buildCreateWorkspaceServicePayload,
  buildUpdateWorkspaceServicePatch,
  computeProvisionalEstimate,
  createEmptyServiceDraft,
  createStarterServiceDraft,
  draftFromAuthorizedService,
  getDefaultPublicPreviewSelections,
  projectPublicServicePreview,
  reconcileServiceDraftWithLatest,
  resolveEffectivePolicyDraft,
  validateServiceDraft,
} from './service-authoring-model'
import { WorkspaceDefaultPolicyDialog } from './workspace-default-policy-dialog'

const WORKSPACE_TABS = ['editor', 'preview'] as const
const WORKSPACE_MODES = ['service', 'form'] as const
type WorkspaceMode = (typeof WORKSPACE_MODES)[number]

type EditorUiState =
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
  const t = useTranslations('serviceEditor.status')
  const baseClass =
    'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums'

  if (isArchived) {
    return (
      <span className={cn(baseClass, 'border-border-strong bg-surface-private text-ink-secondary')}>
        {t('archived')}
      </span>
    )
  }
  if (uiState === 'pending') {
    return (
      <span
        className={cn(
          baseClass,
          'border-brand-primary-border bg-brand-primary-soft text-brand-primary',
        )}
      >
        {t('pending')}
      </span>
    )
  }
  if (uiState === 'validation_error' || uiState === 'request_error') {
    return (
      <span
        className={cn(
          baseClass,
          'border-feedback-danger-border bg-feedback-danger-bg text-feedback-danger-fg',
        )}
      >
        {t('error')}
      </span>
    )
  }
  if (uiState === 'conflict') {
    return (
      <span
        className={cn(
          baseClass,
          'border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg',
        )}
      >
        {t('conflict')}
      </span>
    )
  }
  if (uiState === 'saved') {
    return (
      <span
        className={cn(
          baseClass,
          'border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg',
        )}
      >
        {persistedService
          ? t('savedWithRevision', { revision: persistedService.serviceRevision })
          : t('saved')}
      </span>
    )
  }
  if (uiState === 'empty') {
    return (
      <span className={cn(baseClass, 'border-border-subtle bg-surface-subtle text-ink-secondary')}>
        {t('empty')}
      </span>
    )
  }
  if (uiState === 'edited') {
    return (
      <span
        className={cn(
          baseClass,
          'border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg',
        )}
      >
        {t('edited')}
      </span>
    )
  }
  return (
    <span className={cn(baseClass, 'border-border-subtle bg-surface-subtle text-ink-secondary')}>
      {persistedService
        ? t('revision', { revision: persistedService.serviceRevision })
        : t('draft')}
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
  const t = useTranslations('serviceEditor.estimateBar')
  const tActions = useTranslations('serviceEditor.actions')

  return (
    <div
      aria-label={t('ariaLabel')}
      className="border-brand-primary-border bg-brand-primary-soft text-ink-primary flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs sm:text-sm"
    >
      <div className="min-w-0">
        {estimate.valid ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              <span className="text-ink-secondary">{t('label')} </span>
              <strong className="tabular-nums">
                {formatUiMoney({ amount: estimate.totalAmount, currency: estimate.currency })}
              </strong>
            </span>
            <span className="text-ink-secondary tabular-nums">
              {t('workingDays', { days: estimate.totalWorkingDays })}
            </span>
            <span className="text-ink-muted text-xs">{t('nonBindingNote')}</span>
          </div>
        ) : (
          <span className="text-feedback-danger-fg font-medium">{t('incomplete')}</span>
        )}
      </div>
      <Button size="sm" variant="outline" onClick={onOpenPreview}>
        {tActions('openPreview')}
      </Button>
    </div>
  )
}

const SERVICE_CONFLICT_FIELD_LABELS: Readonly<Record<ServiceConflictFieldKey, string>> = {
  name: 'Nama layanan',
  addOnGroupsAndForm: 'Grup pilihan add-on dan formulir terkait',
  baseEstimatedTurnaroundWorkingDays: 'Estimasi pengerjaan awal',
  basePrice: 'Harga dasar',
  'policyConfiguration.includedRevisionCount': 'Jumlah revisi termasuk',
  'policyConfiguration.offeredUsageRights': 'Hak pakai yang ditawarkan',
  'policyConfiguration.privatePolicyGuidance': 'Panduan privat aturan',
  'policyConfiguration.termsDocument': 'Dokumen ketentuan layanan',
  serviceAgentGuidance: 'Panduan privat layanan',
  serviceIntakeOpen: 'Status buka brief layanan',
  slug: 'Slug tautan layanan',
  summary: 'Ringkasan layanan',
}

function ConflictComparisonCard({
  adoptedFields,
  collidingFields,
  latest,
  onClose,
  onKeepDraftForColliding,
  onUseServerForColliding,
}: {
  readonly adoptedFields: readonly ServiceConflictFieldKey[]
  readonly collidingFields: readonly ServiceConflictFieldKey[]
  readonly latest: AuthorizedServiceAuthoringRecord
  readonly onClose: () => void
  readonly onKeepDraftForColliding: () => void
  readonly onUseServerForColliding: () => void
}) {
  const tActions = useTranslations('serviceEditor.actions')
  const tComp = useTranslations('serviceEditor.comparison')

  return (
    <Card
      className="border-brand-primary-border bg-surface-canvas space-y-2.5 text-xs"
      padding="sm"
      role="status"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink-primary font-semibold">
          {tComp('title', { revision: latest.serviceRevision })}
        </p>
        {collidingFields.length === 0 ? (
          <Button size="sm" variant="outline" onClick={onClose}>
            {tActions('closeComparison')}
          </Button>
        ) : null}
      </div>
      <dl className="text-ink-secondary grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
        <div>
          <dt className="text-ink-muted text-[11px]">{tComp('latestNameLabel')}</dt>
          <dd className="text-ink-primary font-semibold">{latest.name}</dd>
        </div>
        <div>
          <dt className="text-ink-muted text-[11px]">{tComp('slugLabel')}</dt>
          <dd className="text-ink-primary font-mono">{latest.slug}</dd>
        </div>
        <div>
          <dt className="text-ink-muted text-[11px]">{tComp('basePriceLabel')}</dt>
          <dd className="text-ink-primary font-semibold tabular-nums">
            {formatUiMoney(latest.pricingBasis.basePrice)}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted text-[11px]">{tComp('turnaroundLabel')}</dt>
          <dd className="text-ink-primary font-semibold tabular-nums">
            {tComp('turnaroundValue', {
              days: latest.pricingBasis.baseEstimatedTurnaroundWorkingDays,
            })}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted text-[11px]">{tComp('addOnGroupsLabel')}</dt>
          <dd className="text-ink-primary font-semibold tabular-nums">
            {latest.pricingBasis.addOnGroups.length}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted text-[11px]">{tComp('requestFormFieldsLabel')}</dt>
          <dd className="text-ink-primary font-semibold tabular-nums">
            {latest.requestForm.fields.length}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted text-[11px]">{tComp('includedRevisionsLabel')}</dt>
          <dd className="text-ink-primary font-semibold tabular-nums">
            {latest.effectivePolicy.includedRevisionCount}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-ink-muted text-[11px]">{tComp('summaryLabel')}</dt>
          <dd className="text-ink-secondary text-pretty">{latest.summary}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-ink-muted text-[11px]">{tComp('usageRightsLabel')}</dt>
          <dd className="text-ink-secondary text-pretty">
            {latest.effectivePolicy.offeredUsageRights}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-ink-muted text-[11px]">{tComp('agentGuidanceLabel')}</dt>
          <dd className="text-ink-secondary text-pretty">
            {latest.serviceAgentGuidance ?? tComp('agentGuidanceEmpty')}
          </dd>
        </div>
      </dl>
      {adoptedFields.length > 0 ? (
        <p className="text-ink-secondary text-pretty">{tComp('adoptedNote')}</p>
      ) : null}
      {collidingFields.length > 0 ? (
        <div className="border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg space-y-2 rounded-lg border p-2.5">
          <p className="font-semibold">{tComp('collidingHeading')}</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {collidingFields.map(fieldKey => (
              <li key={fieldKey}>{SERVICE_CONFLICT_FIELD_LABELS[fieldKey]}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" variant="outline" onClick={onKeepDraftForColliding}>
              {tComp('keepDraftChoice')}
            </Button>
            <Button size="sm" variant="outline" onClick={onUseServerForColliding}>
              {tComp('useServerChoice')}
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-ink-muted text-pretty">
          {tComp('draftSafeNote', { revision: latest.serviceRevision })}
        </p>
      )}
    </Card>
  )
}

function HistoricalSnapshotCard({
  onClose,
  snapshot,
}: {
  readonly snapshot: AuthorizedServiceRevisionSnapshot
  readonly onClose: () => void
}) {
  const tActions = useTranslations('serviceEditor.actions')
  const tArchive = useTranslations('serviceEditor.archive')

  return (
    <Card className="border-brand-primary-border space-y-2 text-xs" padding="sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink-primary font-semibold">
          {tArchive('title', { revision: snapshot.serviceRevision })}
        </p>
        <Button size="sm" variant="outline" onClick={onClose}>
          {tActions('closeArchive')}
        </Button>
      </div>
      <dl className="text-ink-secondary flex flex-wrap gap-x-5 gap-y-1.5 tabular-nums">
        <div>
          <dt className="text-ink-muted text-[11px]">{tArchive('basePriceLabel')}</dt>
          <dd className="text-ink-primary font-semibold">
            {formatUiMoney(snapshot.pricingBasis.basePrice)}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted text-[11px]">{tArchive('turnaroundLabel')}</dt>
          <dd className="text-ink-primary font-semibold">
            {tArchive('turnaroundValue', {
              days: snapshot.pricingBasis.baseEstimatedTurnaroundWorkingDays,
            })}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted text-[11px]">{tArchive('includedRevisionsLabel')}</dt>
          <dd className="text-ink-primary font-semibold">
            {snapshot.effectivePolicy.includedRevisionCount}
          </dd>
        </div>
      </dl>
      <p className="text-ink-secondary text-pretty">
        {snapshot.effectivePolicy.resolvedTerms.renderedPlainText}
      </p>
    </Card>
  )
}

function RequestBannerAlert({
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
  const tActions = useTranslations('serviceEditor.actions')
  const showConflictControls =
    requestBanner.code === 'service_revision_conflict' && Boolean(persistedService)

  const bannerAction = (
    <div className="flex flex-wrap gap-2">
      {showConflictControls ? (
        <>
          <Button
            disabled={loadingRevision}
            leftIcon={<RefreshCw aria-hidden="true" className="size-3.5" />}
            size="sm"
            variant="outline"
            onClick={() => onReloadConflict('compare_keep_draft')}
          >
            {tActions('compareKeepDraft')}
          </Button>
          <Button
            disabled={loadingRevision}
            size="sm"
            variant="outline"
            onClick={() => onReloadConflict('replace_with_latest')}
          >
            {tActions('replaceWithLatest')}
          </Button>
        </>
      ) : (
        <Button
          disabled={isPending}
          leftIcon={<RefreshCw aria-hidden="true" className="size-3.5" />}
          size="sm"
          variant="outline"
          onClick={onRetrySave}
        >
          {tActions('retrySave')}
        </Button>
      )}
    </div>
  )

  return (
    <Alert
      ref={shouldAttachRef ? errorSummaryRef : undefined}
      action={bannerAction}
      description={requestBanner.message}
      tabIndex={-1}
      title={requestBanner.title}
      variant={requestBanner.isConflict ? 'warning' : 'danger'}
    />
  )
}

interface EditorStatusBannersProps {
  readonly activeTab: 'editor' | 'preview'
  readonly conflictAdoptedFields: readonly ServiceConflictFieldKey[]
  readonly conflictCollidingFields: readonly ServiceConflictFieldKey[]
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
  readonly onKeepDraftForColliding: () => void
  readonly onReloadConflict: (mode: 'compare_keep_draft' | 'replace_with_latest') => void
  readonly onReturnToEditor: () => void
  readonly onRetrySave: () => void
  readonly onUseServerForColliding: () => void
  readonly persistedService: AuthorizedServiceAuthoringRecord | null
  readonly requestBanner: RequestBannerState | null
  readonly savedAtLabel: string | null
  readonly savedNoOp: boolean
  readonly sessionExpiredActive: boolean
  readonly uiState: EditorUiState
  readonly validationIssues: readonly ValidationIssue[]
  readonly workspaceMode: WorkspaceMode
  readonly workspaceSyncNote: string | null
}

function ConflictComparisonBannerSlot({
  activeTab,
  adoptedFields,
  collidingFields,
  latest,
  onClose,
  onKeepDraftForColliding,
  onReturnToEditor,
  onUseServerForColliding,
  workspaceMode,
}: {
  readonly activeTab: 'editor' | 'preview'
  readonly adoptedFields: readonly ServiceConflictFieldKey[]
  readonly collidingFields: readonly ServiceConflictFieldKey[]
  readonly latest: AuthorizedServiceAuthoringRecord
  readonly workspaceMode: WorkspaceMode
  readonly onClose: () => void
  readonly onKeepDraftForColliding: () => void
  readonly onReturnToEditor: () => void
  readonly onUseServerForColliding: () => void
}) {
  const tActions = useTranslations('serviceEditor.actions')
  const tComp = useTranslations('serviceEditor.comparison')

  if (activeTab !== 'editor') {
    return (
      <Alert
        description={tComp('comparisonReadyInEditor')}
        variant="info"
        action={
          <Button size="sm" variant="outline" onClick={onReturnToEditor}>
            {workspaceMode === 'form'
              ? tActions('returnToFormBuilder')
              : tActions('returnToEditor')}
          </Button>
        }
      />
    )
  }

  return (
    <ConflictComparisonCard
      adoptedFields={adoptedFields}
      collidingFields={collidingFields}
      latest={latest}
      onClose={onClose}
      onKeepDraftForColliding={onKeepDraftForColliding}
      onUseServerForColliding={onUseServerForColliding}
    />
  )
}

function ValidationIssuesBannerSlot({
  activeTab,
  errorSummaryRef,
  issues,
  onFocusField,
  onReturnToEditor,
  workspaceMode,
}: {
  readonly activeTab: 'editor' | 'preview'
  readonly errorSummaryRef: RefObject<HTMLDivElement | null>
  readonly issues: readonly ValidationIssue[]
  readonly workspaceMode: WorkspaceMode
  readonly onFocusField: (fieldId: string) => void
  readonly onReturnToEditor: () => void
}) {
  const tActions = useTranslations('serviceEditor.actions')
  const tBanners = useTranslations('serviceEditor.banners')

  if (activeTab !== 'editor') {
    return (
      <Alert
        ref={errorSummaryRef}
        description={tBanners('validationPreviewMessage')}
        id="editor-error-summary"
        tabIndex={-1}
        title={tBanners('validationPreviewHeading', { count: issues.length })}
        variant="danger"
        action={
          <Button size="sm" variant="outline" onClick={onReturnToEditor}>
            {workspaceMode === 'form'
              ? tActions('returnToFormBuilder')
              : tActions('returnToEditor')}
          </Button>
        }
      />
    )
  }

  return (
    <Alert
      ref={errorSummaryRef}
      id="editor-error-summary"
      tabIndex={-1}
      title={tBanners('validationHeading', { count: issues.length })}
      variant="danger"
    >
      <ul className="list-disc space-y-1 pl-5 text-xs">
        {issues.map(issue => (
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
    </Alert>
  )
}

function EditorStatusBanners({
  activeTab,
  conflictAdoptedFields,
  conflictCollidingFields,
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
  onKeepDraftForColliding,
  onReloadConflict,
  onReturnToEditor,
  onRetrySave,
  onUseServerForColliding,
  persistedService,
  requestBanner,
  savedAtLabel,
  savedNoOp,
  sessionExpiredActive,
  uiState,
  validationIssues,
  workspaceMode,
  workspaceSyncNote,
}: EditorStatusBannersProps) {
  const tActions = useTranslations('serviceEditor.actions')
  const tBanners = useTranslations('serviceEditor.banners')

  const savedTitle = savedNoOp
    ? tBanners('savedNoOpTitle')
    : savedAtLabel
      ? tBanners('savedWithTime', { time: savedAtLabel })
      : tBanners('savedPrefix')
  const savedDescription = persistedService
    ? tBanners('savedActiveRevision', { revision: persistedService.serviceRevision })
    : tBanners('savedFallback')
  const savedAction =
    persistedService && persistedService.serviceRevision > 1 ? (
      <Button
        disabled={loadingRevision}
        leftIcon={<History aria-hidden="true" className="size-3.5" />}
        size="sm"
        variant="outline"
        onClick={onInspectPreviousRevision}
      >
        {tActions('viewPreviousRevision', {
          revision: persistedService.serviceRevision - 1,
        })}
      </Button>
    ) : undefined

  return (
    <>
      {sessionExpiredActive ? (
        <Alert
          description={tBanners('sessionExpiredMessage')}
          title={tBanners('sessionExpiredTitle')}
          variant="warning"
        />
      ) : null}

      {uiState === 'pending' ? (
        <div
          className="border-brand-primary-border bg-brand-primary-soft text-ink-primary flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm"
          role="status"
        >
          <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" />
          <span>{tBanners('pendingMessage')}</span>
        </div>
      ) : null}

      {conflictComparisonLatest ? (
        <ConflictComparisonBannerSlot
          activeTab={activeTab}
          adoptedFields={conflictAdoptedFields}
          collidingFields={conflictCollidingFields}
          latest={conflictComparisonLatest}
          workspaceMode={workspaceMode}
          onClose={onCloseConflictComparison}
          onKeepDraftForColliding={onKeepDraftForColliding}
          onReturnToEditor={onReturnToEditor}
          onUseServerForColliding={onUseServerForColliding}
        />
      ) : null}

      {uiState === 'saved' ? (
        <Alert
          action={savedAction}
          description={savedDescription}
          title={savedTitle}
          variant="success"
        />
      ) : null}

      {workspaceSyncNote ? (
        <Alert
          description={workspaceSyncNote}
          dismissLabel={tActions('closeNotification')}
          variant="info"
          onDismiss={onCloseWorkspaceSync}
        />
      ) : null}

      {historicalSnapshot && activeTab === 'editor' ? (
        <HistoricalSnapshotCard snapshot={historicalSnapshot} onClose={onCloseHistorical} />
      ) : null}

      {validationIssues.length > 0 ? (
        <ValidationIssuesBannerSlot
          activeTab={activeTab}
          errorSummaryRef={errorSummaryRef}
          issues={validationIssues}
          workspaceMode={workspaceMode}
          onFocusField={onFocusField}
          onReturnToEditor={onReturnToEditor}
        />
      ) : null}

      {requestBanner ? (
        <RequestBannerAlert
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
  const tActions = useTranslations('serviceEditor.actions')
  const tSidebar = useTranslations('serviceEditor.sidebar')

  return (
    <div className="space-y-3">
      <Button
        fullWidth
        className="justify-start"
        disabled={isPending}
        leftIcon={<Plus aria-hidden="true" className="size-4 shrink-0" />}
        size="sm"
        variant="primary"
        onClick={onCreateNew}
      >
        {tActions('createNew')}
      </Button>

      <nav aria-label={tSidebar('navLabel')} className="space-y-1">
        {services.length === 0 ? (
          <p className="text-ink-muted p-2 text-xs">{tSidebar('emptyList')}</p>
        ) : (
          services.map(service => {
            const active = service.serviceId === selectedServiceId
            return (
              <button
                key={service.serviceId}
                aria-current={active ? 'page' : undefined}
                type="button"
                onClick={() => onSelectService(service)}
                className={cn(
                  'focus-visible:outline-ring-focus flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors duration-150 focus-visible:outline-3 focus-visible:outline-offset-2',
                  active
                    ? 'bg-brand-primary-soft text-brand-primary font-semibold'
                    : 'text-ink-secondary hover:bg-surface-hover hover:text-ink-primary',
                )}
              >
                <span className="min-w-0 truncate">{service.name}</span>
                <span className="shrink-0 text-[11px] tabular-nums opacity-75">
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
  const tActions = useTranslations('serviceEditor.actions')
  const tHeader = useTranslations('serviceEditor.header')

  const mobileSaveLabel = isPending ? tActions('saving') : tActions('saveMobile')
  const desktopSaveLabel = isPending
    ? tActions('saving')
    : persistedService
      ? tActions('saveChanges')
      : tActions('saveNew')

  return (
    <header className="border-border-subtle bg-surface-card sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b px-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <Button
          aria-label={tActions('openMobileMenu')}
          className="min-h-9 min-w-9 px-2 lg:hidden"
          size="sm"
          variant="outline"
          onClick={onOpenMobileDrawer}
        >
          <Menu aria-hidden="true" className="size-4.5" />
        </Button>

        <Button
          aria-expanded={sidebarExpanded}
          aria-label={sidebarExpanded ? tActions('collapseSidebar') : tActions('expandSidebar')}
          className="hidden min-h-9 min-w-9 px-2 lg:inline-flex"
          size="sm"
          variant="outline"
          onClick={onToggleSidebar}
        >
          <PanelLeft aria-hidden="true" className="size-4.5" />
        </Button>

        <a
          aria-label="Beresin ruang kerja layanan"
          className="focus-visible:outline-ring-focus inline-flex shrink-0 items-center rounded-md focus-visible:outline-3 focus-visible:outline-offset-2"
          href="#main-stage"
        >
          <BrandMark size="sm" variant="wordmark" />
        </a>

        <span aria-hidden="true" className="bg-border-subtle hidden h-4 w-px sm:inline-block" />

        <div
          aria-label="Lokasi halaman"
          className="hidden min-w-0 items-center gap-1.5 text-sm sm:flex"
        >
          <span className="text-ink-muted">{tHeader('breadcrumbRoot')}</span>
          <span aria-hidden="true" className="text-ink-muted">
            /
          </span>
          <span className="text-ink-primary truncate font-semibold">
            {draftName || tHeader('breadcrumbNewDraft')}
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
        <Button
          disabled={isEditorLocked || saveDisabled}
          leftIcon={<Save aria-hidden="true" className="size-4 shrink-0" />}
          loading={isPending}
          size="sm"
          variant="primary"
          onClick={onSave}
        >
          <span className="sm:hidden">{mobileSaveLabel}</span>
          <span className="hidden sm:inline">{desktopSaveLabel}</span>
        </Button>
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
  const tActions = useTranslations('serviceEditor.actions')
  const tSidebar = useTranslations('serviceEditor.sidebar')

  return (
    <aside
      className={cn(
        'border-border-subtle bg-surface-card hidden shrink-0 border-r transition-[width] duration-150 lg:flex lg:flex-col',
        sidebarExpanded ? 'w-58 p-3.5' : 'w-16 items-center p-2.5',
      )}
    >
      {sidebarExpanded ? (
        <>
          <div className="border-border-subtle bg-surface-work mb-3 rounded-xl border px-3 py-2.5">
            <p className="text-ink-primary truncate text-xs font-semibold">
              {workspaceDefault?.publicDesignerName ?? tSidebar('workspaceFallback')}
            </p>
            <p className="text-ink-muted mt-0.5 text-[11px] tabular-nums">
              {tSidebar('currencyLabel', { currency: workspaceDefault?.currency ?? 'IDR' })}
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
          <Button
            aria-label={tActions('createNew')}
            className="min-h-10 min-w-10 p-2"
            disabled={isPending}
            size="sm"
            title={tActions('createNew')}
            variant="primary"
            onClick={onCreateNew}
          >
            <Plus aria-hidden="true" className="size-4" />
          </Button>
          <Button
            aria-label={tActions('expandSidebar')}
            className="min-h-10 min-w-10 p-2"
            size="sm"
            title={tSidebar('navLabel')}
            variant="outline"
            onClick={onExpand}
          >
            <Briefcase aria-hidden="true" className="size-4" />
          </Button>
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
  const t = useTranslations('serviceEditor.emptyGuide')
  const tActions = useTranslations('serviceEditor.actions')

  return (
    <Card className="space-y-3">
      <h2 className="font-display text-ink-primary text-base font-bold tracking-[-0.02em]">
        {t('title')}
      </h2>
      <ol className="text-ink-secondary list-decimal space-y-1.5 pl-5 text-sm">
        <li>{t('step1')}</li>
        <li>{t('step2')}</li>
        <li>{t('step3')}</li>
      </ol>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" variant="primary" onClick={onFillStarter}>
          {tActions('fillStarter')}
        </Button>
        <Button size="sm" variant="outline" onClick={onStartBlank}>
          {tActions('startBlank')}
        </Button>
      </div>
    </Card>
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
  const tSidebar = useTranslations('serviceEditor.sidebar')

  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="bg-surface-overlay fixed inset-0 z-50 backdrop-blur-[2px] lg:hidden" />
        <BaseDialog.Viewport className="fixed inset-0 z-50 flex lg:hidden">
          <BaseDialog.Popup className="border-border-subtle bg-surface-card flex h-full w-72 max-w-[85vw] flex-col border-r p-4 shadow-lg focus:outline-none">
            <div className="border-border-subtle mb-4 flex items-center justify-between border-b pb-3">
              <BaseDialog.Title className="font-display text-ink-primary text-base font-bold tracking-[-0.02em]">
                {tSidebar('mobileTitle')}
              </BaseDialog.Title>
              <BaseDialog.Close
                aria-label="Tutup menu layanan"
                className="text-ink-muted hover:bg-surface-subtle hover:text-ink-primary focus-visible:outline-ring-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-lg focus-visible:outline-3 focus-visible:outline-offset-2"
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

function WorkspaceLoadingSkeleton() {
  return (
    <div aria-busy="true" className="mx-auto max-w-[820px] space-y-4 p-6" role="status">
      <p className="text-ink-secondary text-sm font-medium">
        Memuat konfigurasi layanan dan aturan bawaan ruang kerja...
      </p>
      <SkeletonCard />
    </div>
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

interface WorkspaceStagePanelProps {
  readonly activeTab: 'editor' | 'preview'
  readonly basePriceRawInput: string | null
  readonly conflictAdoptedFields: readonly ServiceConflictFieldKey[]
  readonly conflictCollidingFields: readonly ServiceConflictFieldKey[]
  readonly conflictComparisonLatest: AuthorizedServiceAuthoringRecord | null
  readonly draft: ServiceAuthoringDraft
  readonly editSessionToken: number
  readonly errorSummaryRef: RefObject<HTMLDivElement | null>
  readonly fixedAddOnRawInputs: Readonly<Record<string, string>>
  readonly formBuilderPane: 'inspector' | 'changes'
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly historicalSnapshot: AuthorizedServiceRevisionSnapshot | null
  readonly isArchived: boolean
  readonly isEditorLocked: boolean
  readonly isLoading: boolean
  readonly isPending: boolean
  readonly loadError: { readonly message: string; readonly title: string } | null
  readonly loadingRevision: boolean
  readonly onAnnounce: (message: string) => void
  readonly onBasePriceRawChange: (raw: string | null) => void
  readonly onClearFieldRawInputs: (fieldId: string) => void
  readonly onClearFixedAddOnRaw: (addOnIds: readonly string[]) => void
  readonly onCloseConflictComparison: () => void
  readonly onCloseHistorical: () => void
  readonly onCloseWorkspaceSync: () => void
  readonly onFillStarter: () => void
  readonly onFixedAddOnRawChange: (addOnId: string, raw: string | null) => void
  readonly onFocusField: (fieldId: string) => void
  readonly onFormBuilderPaneChange: (view: 'inspector' | 'changes') => void
  readonly onInspectPreviousRevision: () => void
  readonly onKeepDraftForColliding: () => void
  readonly onModeChange: (mode: WorkspaceMode) => void
  readonly onOpenWorkspaceDefaultDialog: () => void
  readonly onReloadConflict: (mode: 'compare_keep_draft' | 'replace_with_latest') => void
  readonly onRequestFormRawChange: (key: string, raw: string | null) => void
  readonly onRestoreFieldRawInputs: (entries: Readonly<Record<string, string>>) => void
  readonly onRetryLoad: () => void
  readonly onRetrySave: () => void
  readonly onSelectFormField: (fieldId: string | null) => void
  readonly onStartBlank: () => void
  readonly onTabChange: (tab: 'editor' | 'preview') => void
  readonly onTouchSlug: () => void
  readonly onUpdateField: <K extends keyof ServiceAuthoringDraft>(
    field: K,
    value: ServiceAuthoringDraft[K],
  ) => void
  readonly onUpdateFormAndAddOns: (next: {
    readonly addOnGroups: readonly AuthorizedAddOnGroup[]
    readonly requestFormConfig: ServiceRequestFormAuthoringConfig
  }) => void
  readonly onUpdatePolicy: (patch: Partial<ServiceAuthoringDraft['policyConfiguration']>) => void
  readonly onUseServerForColliding: () => void
  readonly persistedService: AuthorizedServiceAuthoringRecord | null
  readonly previewSelections: Readonly<Record<string, number>>
  readonly requestBanner: RequestBannerState | null
  readonly requestFormRawInputs: RequestFormRawInputs
  readonly savedAtLabel: string | null
  readonly savedNoOp: boolean
  readonly selectedFormFieldId: string | null
  readonly sessionExpiredActive: boolean
  readonly setPreviewSelections: (
    updater: (prev: Record<string, number>) => Record<string, number>,
  ) => void
  readonly slugTouched: boolean
  readonly uiState: EditorUiState
  readonly validationIssues: readonly ValidationIssue[]
  readonly workspaceDefault: WorkspaceDefaultPolicy | null
  readonly workspaceMode: WorkspaceMode
  readonly workspaceSyncNote: string | null
}

function WorkspaceStageHeader({
  draftName,
  effectiveUiState,
  fieldCount,
  headerMaxWidth,
  headingRef,
  isArchived,
  onModeChange,
  persistedService,
  workspaceMode,
}: {
  readonly draftName: string
  readonly effectiveUiState: EditorUiState
  readonly fieldCount: number
  readonly headerMaxWidth: string
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly isArchived: boolean
  readonly persistedService: AuthorizedServiceAuthoringRecord | null
  readonly workspaceMode: WorkspaceMode
  readonly onModeChange: (mode: WorkspaceMode) => void
}) {
  const tHeader = useTranslations('serviceEditor.header')
  const tModes = useTranslations('serviceEditor.modes')
  const tTabs = useTranslations('serviceEditor.tabs')

  return (
    <div
      className={cn(
        'mx-auto flex w-full flex-wrap items-center justify-between gap-3',
        headerMaxWidth,
      )}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1
            ref={headingRef}
            className="font-display text-ink-primary text-2xl font-bold tracking-[-0.028em] text-balance"
            tabIndex={-1}
          >
            {persistedService ? draftName || persistedService.name : tHeader('newDraftHeading')}
          </h1>
          <div className="sm:hidden">
            <StatusPill
              isArchived={isArchived}
              persistedService={persistedService}
              uiState={effectiveUiState}
            />
          </div>
        </div>
        <p className="text-ink-secondary mt-1 text-sm text-pretty">{tHeader('subtitle')}</p>
        <nav
          aria-label={tModes('ariaLabel')}
          className="mt-2.5 inline-flex flex-wrap items-center gap-1.5"
        >
          <Button
            aria-current={workspaceMode === 'service' ? 'page' : undefined}
            size="sm"
            variant={workspaceMode === 'service' ? 'primary' : 'outline'}
            onClick={() => onModeChange('service')}
          >
            {tModes('service')}
          </Button>
          <Button
            aria-current={workspaceMode === 'form' ? 'page' : undefined}
            size="sm"
            variant={workspaceMode === 'form' ? 'primary' : 'outline'}
            onClick={() => onModeChange('form')}
          >
            {tModes('form')} ({fieldCount})
          </Button>
        </nav>
      </div>

      <TabsList aria-label={tTabs('ariaLabel')}>
        <TabsTrigger value="editor">
          {workspaceMode === 'form' ? tTabs('formBuilder') : tTabs('editor')}
        </TabsTrigger>
        <TabsTrigger value="preview">
          <span className="inline-flex items-center gap-1.5">
            <Eye aria-hidden="true" className="size-4" />
            <span>{tTabs('preview')}</span>
          </span>
        </TabsTrigger>
      </TabsList>
    </div>
  )
}

function getStageLayoutConfig(workspaceMode: WorkspaceMode, activeTab: 'editor' | 'preview') {
  if (workspaceMode === 'form') {
    return {
      bannerMaxWidth: 'max-w-[1200px]',
      headerMaxWidth: 'max-w-[1200px]',
      stageMaxWidth: 'max-w-[1200px]',
    }
  }
  return {
    bannerMaxWidth: activeTab === 'editor' ? 'max-w-[820px]' : 'max-w-[1160px]',
    headerMaxWidth: 'max-w-[820px]',
    stageMaxWidth: 'max-w-[1040px]',
  }
}

function hasVisibleStageBanner(params: {
  readonly activeTab: 'editor' | 'preview'
  readonly conflictComparisonLatest: AuthorizedServiceAuthoringRecord | null
  readonly effectiveUiState: EditorUiState
  readonly historicalSnapshot: AuthorizedServiceRevisionSnapshot | null
  readonly requestBanner: RequestBannerState | null
  readonly sessionExpiredActive: boolean
  readonly validationIssues: readonly ValidationIssue[]
  readonly workspaceSyncNote: string | null
}): boolean {
  return (
    params.sessionExpiredActive ||
    params.effectiveUiState === 'pending' ||
    params.effectiveUiState === 'saved' ||
    Boolean(params.conflictComparisonLatest) ||
    Boolean(params.workspaceSyncNote) ||
    (Boolean(params.historicalSnapshot) && params.activeTab === 'editor') ||
    params.validationIssues.length > 0 ||
    Boolean(params.requestBanner)
  )
}

function WorkspaceStagePanel({
  activeTab,
  basePriceRawInput,
  conflictAdoptedFields,
  conflictCollidingFields,
  conflictComparisonLatest,
  draft,
  editSessionToken,
  errorSummaryRef,
  fixedAddOnRawInputs,
  formBuilderPane,
  headingRef,
  historicalSnapshot,
  isArchived,
  isEditorLocked,
  isLoading,
  isPending,
  loadError,
  loadingRevision,
  onAnnounce,
  onBasePriceRawChange,
  onClearFieldRawInputs,
  onClearFixedAddOnRaw,
  onCloseConflictComparison,
  onCloseHistorical,
  onCloseWorkspaceSync,
  onFillStarter,
  onFixedAddOnRawChange,
  onFocusField,
  onFormBuilderPaneChange,
  onInspectPreviousRevision,
  onKeepDraftForColliding,
  onModeChange,
  onOpenWorkspaceDefaultDialog,
  onReloadConflict,
  onRequestFormRawChange,
  onRestoreFieldRawInputs,
  onRetryLoad,
  onRetrySave,
  onSelectFormField,
  onStartBlank,
  onTabChange,
  onTouchSlug,
  onUpdateField,
  onUpdateFormAndAddOns,
  onUpdatePolicy,
  onUseServerForColliding,
  persistedService,
  previewSelections,
  requestBanner,
  requestFormRawInputs,
  savedAtLabel,
  savedNoOp,
  selectedFormFieldId,
  sessionExpiredActive,
  setPreviewSelections,
  slugTouched,
  uiState,
  validationIssues,
  workspaceDefault,
  workspaceMode,
  workspaceSyncNote,
}: WorkspaceStagePanelProps) {
  const tActions = useTranslations('serviceEditor.actions')
  const tLoading = useTranslations('serviceEditor.loading')

  if (isLoading) {
    return (
      <div aria-busy="true" className="mx-auto max-w-[820px] space-y-4" role="status">
        <p className="text-ink-secondary text-sm font-medium">{tLoading('message')}</p>
        <SkeletonCard />
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-[680px]">
        <ErrorState
          description={loadError.message}
          retryLabel={tActions('retryLoad')}
          title={loadError.title}
          onRetry={onRetryLoad}
        />
      </div>
    )
  }

  if (!workspaceDefault) return null

  const afterEffective = resolveEffectivePolicyDraft(
    draft,
    workspaceDefault,
    persistedService?.serviceId ?? 'draft-preview',
    persistedService ? persistedService.serviceRevision + 1 : 1,
  )

  const publicPreview = projectPublicServicePreview(draft, workspaceDefault, {
    serviceId: persistedService?.serviceId ?? 'draft-preview',
    serviceRevision: persistedService?.serviceRevision ?? 1,
    workspaceIntakeOpen: persistedService?.workspaceIntakeOpen ?? true,
  })

  const quickEstimate = computeProvisionalEstimate(publicPreview.pricingBasis, previewSelections)
  const effectiveUiState: EditorUiState = isPending ? 'pending' : uiState
  const requestFormPreview = projectRequestFormClientPreview({
    pricingBasis: publicPreview.pricingBasis,
    publicDesignerName: publicPreview.publicDesignerName,
    requestFormFields: draft.requestFormConfig.fields,
    serviceIntakeOpen: publicPreview.serviceIntakeOpen,
    serviceName: publicPreview.name,
    workspaceIntakeOpen: publicPreview.workspaceIntakeOpen,
  })
  const { bannerMaxWidth, headerMaxWidth, stageMaxWidth } = getStageLayoutConfig(
    workspaceMode,
    activeTab,
  )
  const hasAnyBanner = hasVisibleStageBanner({
    activeTab,
    conflictComparisonLatest,
    effectiveUiState,
    historicalSnapshot,
    requestBanner,
    sessionExpiredActive,
    validationIssues,
    workspaceSyncNote,
  })

  function handleSelectPreviewSingle(groupId: string, optionId: string) {
    const group = publicPreview.pricingBasis.addOnGroups.find(g => g.groupId === groupId)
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

  function handleResetPreviewSelections() {
    setPreviewSelections(() => getDefaultPublicPreviewSelections(publicPreview.pricingBasis))
  }

  return (
    <div className={cn('mx-auto w-full space-y-4', stageMaxWidth)}>
      <Tabs
        value={activeTab}
        onValueChange={val => {
          if (val === 'editor' || val === 'preview') onTabChange(val)
        }}
      >
        <WorkspaceStageHeader
          draftName={draft.name.trim()}
          effectiveUiState={effectiveUiState}
          fieldCount={draft.requestFormConfig.fields.length}
          headerMaxWidth={headerMaxWidth}
          headingRef={headingRef}
          isArchived={isArchived}
          persistedService={persistedService}
          workspaceMode={workspaceMode}
          onModeChange={onModeChange}
        />

        {hasAnyBanner ? (
          <div className={cn('mx-auto w-full space-y-4', bannerMaxWidth)}>
            <EditorStatusBanners
              activeTab={activeTab}
              conflictAdoptedFields={conflictAdoptedFields}
              conflictCollidingFields={conflictCollidingFields}
              conflictComparisonLatest={conflictComparisonLatest}
              errorSummaryRef={errorSummaryRef}
              historicalSnapshot={historicalSnapshot}
              isPending={isPending}
              loadingRevision={loadingRevision}
              persistedService={persistedService}
              requestBanner={requestBanner}
              savedAtLabel={savedAtLabel}
              savedNoOp={savedNoOp}
              sessionExpiredActive={sessionExpiredActive}
              uiState={effectiveUiState}
              validationIssues={validationIssues}
              workspaceMode={workspaceMode}
              workspaceSyncNote={workspaceSyncNote}
              onCloseConflictComparison={onCloseConflictComparison}
              onCloseHistorical={onCloseHistorical}
              onCloseWorkspaceSync={onCloseWorkspaceSync}
              onFocusField={onFocusField}
              onInspectPreviousRevision={onInspectPreviousRevision}
              onKeepDraftForColliding={onKeepDraftForColliding}
              onReloadConflict={onReloadConflict}
              onRetrySave={onRetrySave}
              onReturnToEditor={() => onTabChange('editor')}
              onUseServerForColliding={onUseServerForColliding}
            />
          </div>
        ) : null}

        <TabsContent value="editor">
          {workspaceMode === 'form' ? (
            <RequestFormBuilderPanel
              addOnGroups={draft.addOnGroups}
              baselineFields={persistedService?.requestForm.fields ?? []}
              basePriceAmount={draft.basePrice.amount}
              currency={workspaceDefault.currency}
              disabled={isEditorLocked}
              issues={validationIssues}
              persistedRevision={persistedService?.serviceRevision ?? null}
              rawInputs={requestFormRawInputs}
              requestFormConfig={draft.requestFormConfig}
              rightPaneView={formBuilderPane}
              selectedFieldId={selectedFormFieldId}
              serverFieldErrors={requestBanner?.fieldErrors ?? {}}
              undoScopeKey={`${persistedService?.serviceId ?? 'new-service'}:${persistedService?.serviceRevision ?? 0}:${editSessionToken}`}
              onAnnounce={onAnnounce}
              onChangeRawInput={onRequestFormRawChange}
              onClearFieldRawInputs={onClearFieldRawInputs}
              onRestoreFieldRawInputs={onRestoreFieldRawInputs}
              onRightPaneViewChange={onFormBuilderPaneChange}
              onSelectField={onSelectFormField}
              onUpdateFormAndAddOns={onUpdateFormAndAddOns}
            />
          ) : (
            <div className="mx-auto w-full max-w-[820px] space-y-4">
              {uiState !== 'empty' ? (
                <QuickEstimateBar
                  estimate={quickEstimate}
                  onOpenPreview={() => onTabChange('preview')}
                />
              ) : null}

              {uiState === 'empty' ? (
                <EmptyServiceGuide onFillStarter={onFillStarter} onStartBlank={onStartBlank} />
              ) : null}

              <PricingAddOnsSection
                key={persistedService?.serviceId ?? 'new-service'}
                basePriceRawInput={basePriceRawInput}
                currency={workspaceDefault.currency}
                disabled={isEditorLocked}
                draft={draft}
                fixedAddOnRawInputs={fixedAddOnRawInputs}
                isNewService={!persistedService}
                issues={validationIssues}
                serverFieldErrors={requestBanner?.fieldErrors ?? {}}
                slugTouched={slugTouched}
                onBasePriceRawChange={onBasePriceRawChange}
                onClearFixedAddOnRaw={onClearFixedAddOnRaw}
                onFixedAddOnRawChange={onFixedAddOnRawChange}
                onOpenFormBuilder={() => {
                  onModeChange('form')
                  onTabChange('editor')
                }}
                onTouchSlug={onTouchSlug}
                onUpdateField={onUpdateField}
              />

              <PolicyTermsSection
                afterEffective={afterEffective}
                disabled={isEditorLocked}
                draft={draft}
                issues={validationIssues}
                persistedService={persistedService}
                serverFieldErrors={requestBanner?.fieldErrors ?? {}}
                workspaceDefault={workspaceDefault}
                onOpenWorkspaceDefaultDialog={onOpenWorkspaceDefaultDialog}
                onUpdatePolicy={onUpdatePolicy}
              />
            </div>
          )}
        </TabsContent>

        <TabsContent value="preview">
          {workspaceMode === 'form' ? (
            <RequestFormClientPreview
              key={`${persistedService?.serviceId ?? 'new-service'}:${editSessionToken}`}
              preview={requestFormPreview}
            />
          ) : (
            <ClientPreviewPanel
              preview={publicPreview}
              selections={previewSelections}
              onResetSelections={handleResetPreviewSelections}
              onSelectSingle={handleSelectPreviewSingle}
              onToggleMultiple={handleTogglePreviewMultiple}
              onUpdateQuantity={handleUpdatePreviewQuantity}
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}

export interface ServiceAuthoringWorkspaceProps {
  readonly api?: ServiceAuthoringApiClient
  readonly initialServiceId?: string
}

function ServiceAuthoringWorkspaceInner({
  api: providedApi,
  initialServiceId,
}: ServiceAuthoringWorkspaceProps) {
  const tBanners = useTranslations('serviceEditor.banners')
  const tComp = useTranslations('serviceEditor.comparison')
  const tHeader = useTranslations('serviceEditor.header')
  const tSync = useTranslations('serviceEditor.workspaceSync')

  const queryClient = useQueryClient()
  const sharedTransport = useHttpV2Transport()
  const { lastExpiryEvent, sessionScope } = useSessionBoundary()

  const api = useMemo(
    () => providedApi ?? createServiceAuthoringApiClient({ transport: sharedTransport }),
    [providedApi, sharedTransport],
  )

  const defaultPolicyQueryKey = useMemo(
    () => createSessionScopedKey(sessionScope, 'service-authoring', 'default-policy'),
    [sessionScope],
  )
  const servicesQueryKey = useMemo(
    () => createSessionScopedKey(sessionScope, 'service-authoring', 'services'),
    [sessionScope],
  )

  const [activeTab, setActiveTab] = useQueryState(
    'tab',
    parseAsStringLiteral(WORKSPACE_TABS).withDefault('editor'),
  )
  const [workspaceMode, setWorkspaceMode] = useQueryState(
    'mode',
    parseAsStringLiteral(WORKSPACE_MODES).withDefault('service'),
  )

  const [formBaseline, setFormBaseline] = useState<ServiceAuthoringDraft>(() =>
    createEmptyServiceDraft('IDR'),
  )
  const [cachedWorkspaceDefault, setCachedWorkspaceDefault] =
    useState<WorkspaceDefaultPolicy | null>(null)
  const [editingBaseRecord, setEditingBaseRecord] =
    useState<AuthorizedServiceAuthoringRecord | null>(null)
  const [sidebarExpanded, setSidebarExpanded] = useState(true)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [selectedServiceId, setSelectedServiceId] = useState<string | null>(
    initialServiceId ?? null,
  )
  const [uiState, setUiState] = useState<EditorUiState>('pristine')
  const [liveStatusMessage, setLiveStatusMessage] = useState('')
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>([])
  const [requestBanner, setRequestBanner] = useState<RequestBannerState | null>(null)
  const [savedAtLabel, setSavedAtLabel] = useState<string | null>(null)
  const [savedNoOp, setSavedNoOp] = useState(false)

  const [previewSelections, setPreviewSelections] = useState<Record<string, number>>({})
  const [workspaceDefaultDialogOpen, setWorkspaceDefaultDialogOpen] = useState(false)
  const [workspaceSyncNote, setWorkspaceSyncNote] = useState<string | null>(null)
  const [historicalSnapshot, setHistoricalSnapshot] =
    useState<AuthorizedServiceRevisionSnapshot | null>(null)
  const [conflictComparisonLatest, setConflictComparisonLatest] =
    useState<AuthorizedServiceAuthoringRecord | null>(null)
  const [conflictCollidingFields, setConflictCollidingFields] = useState<ServiceConflictFieldKey[]>(
    [],
  )
  const [conflictAdoptedFields, setConflictAdoptedFields] = useState<ServiceConflictFieldKey[]>([])
  const [hasHydrated, setHasHydrated] = useState(false)
  const [editSessionToken, setEditSessionToken] = useState(0)
  const [newServiceSlugTouched, setNewServiceSlugTouched] = useState(false)
  const [basePriceRawInput, setBasePriceRawInput] = useState<string | null>(null)
  const [fixedAddOnRawInputs, setFixedAddOnRawInputs] = useState<Record<string, string>>({})
  const [requestFormRawInputs, setRequestFormRawInputs] = useState<Record<string, string>>({})
  const [selectedFormFieldId, setSelectedFormFieldId] = useState<string | null>(null)
  const [formBuilderPane, setFormBuilderPane] = useState<'inspector' | 'changes'>('inspector')

  const [errorFocusTick, setErrorFocusTick] = useState(0)
  const [pendingFocusTick, setPendingFocusTick] = useState(0)

  const errorSummaryRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const hydratedRef = useRef(false)
  const editSessionIdRef = useRef(0)
  const pendingFieldFocusRef = useRef<string | null>(null)
  const uiStateRef = useRef<EditorUiState>(uiState)
  const selectedServiceIdRef = useRef<string | null>(selectedServiceId)
  const editingBaseRecordRef = useRef<AuthorizedServiceAuthoringRecord | null>(editingBaseRecord)
  const basePriceRawInputRef = useRef<string | null>(basePriceRawInput)
  const fixedAddOnRawInputsRef = useRef<Record<string, string>>(fixedAddOnRawInputs)
  const requestFormRawInputsRef = useRef<Record<string, string>>(requestFormRawInputs)

  uiStateRef.current = uiState
  selectedServiceIdRef.current = selectedServiceId
  editingBaseRecordRef.current = editingBaseRecord
  basePriceRawInputRef.current = basePriceRawInput
  fixedAddOnRawInputsRef.current = fixedAddOnRawInputs

  function replaceRequestFormRawInputs(next: Record<string, string>) {
    requestFormRawInputsRef.current = next
    setRequestFormRawInputs(next)
  }

  function updateRequestFormRawInputs(
    updater: (current: Record<string, string>) => Record<string, string>,
  ): Record<string, string> {
    const next = updater(requestFormRawInputsRef.current)
    requestFormRawInputsRef.current = next
    setRequestFormRawInputs(next)
    return next
  }

  const announce = useCallback((message: string) => {
    setLiveStatusMessage('')
    globalThis.queueMicrotask(() => {
      setLiveStatusMessage(message)
    })
  }, [])

  const defaultPolicyQuery = useQuery({
    queryKey: defaultPolicyQueryKey,
    retry: shouldRetryHttpV2Query,
    queryFn: ({ signal }) => api.getWorkspaceDefaultPolicy({ signal }),
  })

  const servicesQuery = useQuery({
    queryKey: servicesQueryKey,
    retry: shouldRetryHttpV2Query,
    queryFn: ({ signal }) => api.listWorkspaceServices({ signal }),
  })

  const workspaceDefault = defaultPolicyQuery.data ?? cachedWorkspaceDefault
  const services = useMemo(() => servicesQuery.data?.items ?? [], [servicesQuery.data])

  // Keep the active service's editing baseline pinned separately from background list refreshes so
  // concurrent edits in another tab can never be silently overwritten without triggering 409.
  const persistedService = useMemo(() => {
    if (!selectedServiceId) return null
    if (editingBaseRecord?.serviceId === selectedServiceId) return editingBaseRecord
    return services.find(item => item.serviceId === selectedServiceId) ?? null
  }, [editingBaseRecord, selectedServiceId, services])

  const applySaveFailure = useCallback(
    (error: unknown) => {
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
      setErrorFocusTick(tick => tick + 1)
    },
    [announce],
  )

  const createServiceMutation = useMutation({
    mutationFn: ({
      idempotencyKey,
      payload,
    }: {
      readonly idempotencyKey: string
      readonly payload: CreateWorkspaceServiceRequest
    }) => api.createWorkspaceService(payload, { idempotencyKey }),
  })

  const updateServiceMutation = useMutation({
    mutationFn: ({
      idempotencyKey,
      patch,
      serviceId,
    }: {
      readonly idempotencyKey: string
      readonly patch: UpdateWorkspaceServiceRequest
      readonly serviceId: string
    }) => api.updateWorkspaceService(serviceId, patch, { idempotencyKey }),
  })

  async function submitUpdateService(
    target: AuthorizedServiceAuthoringRecord,
    value: ServiceAuthoringDraft,
    sessionAtStart: number,
    resetForm: (next: ServiceAuthoringDraft) => void,
  ) {
    const patch = buildUpdateWorkspaceServicePatch(target, value)
    if (!patch) {
      setUiState('saved')
      setSavedAtLabel(null)
      setSavedNoOp(true)
      announce('Semua perubahan sudah tersimpan.')
      return
    }
    setUiState('pending')
    setSavedNoOp(false)
    announce('Menyimpan perubahan layanan...')
    try {
      const updated = await updateServiceMutation.mutateAsync({
        idempotencyKey: createBlockUuid(),
        patch,
        serviceId: target.serviceId,
      })
      queryClient.setQueryData<WorkspaceServiceListResponse>(servicesQueryKey, prev => ({
        items: (prev?.items ?? []).map(item =>
          item.serviceId === updated.serviceId ? updated : item,
        ),
      }))
      if (editSessionIdRef.current !== sessionAtStart) return
      setEditingBaseRecord(updated)
      const nextDraft = draftFromAuthorizedService(updated)
      setFormBaseline(nextDraft)
      resetForm(nextDraft)
      setSavedAtLabel(formatSavedTimeLabel())
      setHistoricalSnapshot(null)
      setConflictComparisonLatest(null)
      setConflictCollidingFields([])
      setConflictAdoptedFields([])
      setBasePriceRawInput(null)
      setFixedAddOnRawInputs({})
      replaceRequestFormRawInputs({})
      setEditSessionToken(token => token + 1)
      pendingFieldFocusRef.current = null
      setSelectedFormFieldId(updated.requestForm.fields[0]?.fieldId ?? null)
      setUiState('saved')
      announce(`Perubahan tersimpan sebagai revisi ${updated.serviceRevision}.`)
    } catch (error) {
      if (editSessionIdRef.current !== sessionAtStart) return
      applySaveFailure(error)
    }
  }

  async function submitCreateService(
    value: ServiceAuthoringDraft,
    sessionAtStart: number,
    resetForm: (next: ServiceAuthoringDraft) => void,
  ) {
    setUiState('pending')
    setSavedNoOp(false)
    announce('Membuat layanan baru...')
    try {
      const created = await createServiceMutation.mutateAsync({
        idempotencyKey: createBlockUuid(),
        payload: buildCreateWorkspaceServicePayload(value),
      })
      queryClient.setQueryData<WorkspaceServiceListResponse>(servicesQueryKey, prev => ({
        items: [created, ...(prev?.items ?? [])],
      }))
      if (editSessionIdRef.current !== sessionAtStart) return
      setSelectedServiceId(created.serviceId)
      setEditingBaseRecord(created)
      const nextDraft = draftFromAuthorizedService(created)
      setFormBaseline(nextDraft)
      resetForm(nextDraft)
      setSavedAtLabel(formatSavedTimeLabel())
      setConflictCollidingFields([])
      setConflictAdoptedFields([])
      setBasePriceRawInput(null)
      setFixedAddOnRawInputs({})
      replaceRequestFormRawInputs({})
      setEditSessionToken(token => token + 1)
      setNewServiceSlugTouched(false)
      pendingFieldFocusRef.current = null
      setSelectedFormFieldId(created.requestForm.fields[0]?.fieldId ?? null)
      setUiState('saved')
      announce(`Layanan ${created.name} berhasil dibuat pada revisi ${created.serviceRevision}.`)
    } catch (error) {
      if (editSessionIdRef.current !== sessionAtStart) return
      applySaveFailure(error)
    }
  }

  const form = useForm({
    defaultValues: formBaseline,
    onSubmit: async ({ formApi, value }) => {
      if (!workspaceDefault) return
      if (persistedService?.archivedAt) {
        setRequestBanner({
          code: 'service_archived',
          fieldErrors: {},
          isConflict: false,
          message: tBanners('archivedMessage'),
          title: tBanners('archivedTitle'),
        })
        setUiState('request_error')
        setErrorFocusTick(tick => tick + 1)
        return
      }

      if (conflictCollidingFields.length > 0) {
        setRequestBanner({
          code: 'unresolved_field_conflict',
          fieldErrors: {},
          isConflict: false,
          message: tComp('collidingRequiredError'),
          title: tComp('collidingRequiredTitle'),
        })
        setUiState('request_error')
        announce(tComp('collidingRequiredTitle'))
        setErrorFocusTick(tick => tick + 1)
        return
      }

      const issues = validateServiceDraft(value, workspaceDefault, requestFormRawInputsRef.current)
      if (issues.length > 0) {
        setValidationIssues(issues)
        setRequestBanner(null)
        setUiState('validation_error')
        announce(`Ada ${issues.length} bagian yang perlu diperbaiki sebelum menyimpan.`)
        setErrorFocusTick(tick => tick + 1)
        return
      }

      setValidationIssues([])
      setRequestBanner(null)

      const sessionAtStart = editSessionIdRef.current
      if (persistedService) {
        await submitUpdateService(persistedService, value, sessionAtStart, next =>
          formApi.reset(next),
        )
        return
      }
      await submitCreateService(value, sessionAtStart, next => formApi.reset(next))
    },
  })

  const reloadConflictMutation = useMutation({
    mutationFn: async ({
      mode,
      originRecord,
      serviceId,
      sessionAtStart,
    }: {
      readonly mode: 'compare_keep_draft' | 'replace_with_latest'
      readonly originRecord: AuthorizedServiceAuthoringRecord | null
      readonly serviceId: string
      readonly sessionAtStart: number
    }) => {
      const latest = await api.getWorkspaceService(serviceId)
      return { latest, mode, originRecord, sessionAtStart }
    },
    onError: (error, variables) => {
      if (editSessionIdRef.current !== variables.sessionAtStart) return
      applySaveFailure(error)
    },
    onSuccess: ({ latest, mode, originRecord, sessionAtStart }) => {
      queryClient.setQueryData<WorkspaceServiceListResponse>(servicesQueryKey, prev => ({
        items: (prev?.items ?? []).map(item =>
          item.serviceId === latest.serviceId ? latest : item,
        ),
      }))
      if (editSessionIdRef.current !== sessionAtStart) return
      setEditingBaseRecord(latest)
      if (mode === 'replace_with_latest') {
        const nextDraft = draftFromAuthorizedService(latest)
        setFormBaseline(nextDraft)
        form.reset(nextDraft)
        setConflictComparisonLatest(null)
        setConflictCollidingFields([])
        setConflictAdoptedFields([])
        setBasePriceRawInput(null)
        setFixedAddOnRawInputs({})
        replaceRequestFormRawInputs({})
        setEditSessionToken(token => token + 1)
        pendingFieldFocusRef.current = null
        setFormBuilderPane('inspector')
        setSelectedFormFieldId(latest.requestForm.fields[0]?.fieldId ?? null)
        setRequestBanner(null)
        setUiState('pristine')
        announce(`Memuat revisi terbaru (${latest.serviceRevision}) dari server.`)
      } else {
        if (originRecord) {
          const reconciled = reconcileServiceDraftWithLatest(
            originRecord,
            latest,
            form.state.values,
            {
              hasBasePriceRawEdit: basePriceRawInputRef.current !== null,
              hasAddOnOrFormRawEdit:
                Object.keys(requestFormRawInputsRef.current).length > 0 ||
                Object.keys(fixedAddOnRawInputsRef.current).length > 0,
            },
          )
          setFormBaseline(reconciled.mergedDraft)
          form.reset(reconciled.mergedDraft)
          setConflictCollidingFields([...reconciled.collidingFields])
          setConflictAdoptedFields([...reconciled.adoptedServerFields])
          if (reconciled.adoptedServerFields.includes('basePrice')) {
            setBasePriceRawInput(null)
          }
          if (reconciled.adoptedServerFields.includes('addOnGroupsAndForm')) {
            setFixedAddOnRawInputs({})
            replaceRequestFormRawInputs({})
            setEditSessionToken(token => token + 1)
            setSelectedFormFieldId(
              reconciled.mergedDraft.requestFormConfig.fields[0]?.fieldId ?? null,
            )
          }
        } else {
          setConflictCollidingFields([])
          setConflictAdoptedFields([])
        }
        setConflictComparisonLatest(latest)
        setRequestBanner(null)
        void setActiveTab('editor')
        setUiState('edited')
        announce(
          `Revisi server terbaru (${latest.serviceRevision}) dimuat ke kolom pembanding. Draf kamu tetap dipertahankan.`,
        )
      }
    },
  })

  const inspectRevisionMutation = useMutation({
    mutationFn: async ({
      serviceId,
      serviceRevision,
      sessionAtStart,
    }: {
      readonly serviceId: string
      readonly serviceRevision: number
      readonly sessionAtStart: number
    }) => {
      const snap = await api.getWorkspaceServiceRevision(serviceId, serviceRevision)
      return { sessionAtStart, snap }
    },
    onError: (error, variables) => {
      if (editSessionIdRef.current !== variables.sessionAtStart) return
      applySaveFailure(error)
    },
    onSuccess: ({ sessionAtStart, snap }) => {
      if (editSessionIdRef.current !== sessionAtStart) return
      setHistoricalSnapshot(snap)
      announce(`Menampilkan arsip revisi ${snap.serviceRevision}.`)
    },
  })

  // Hydrate TanStack Form once when initial remote queries settle (never clobbering unsaved edits)
  useEffect(() => {
    if (hydratedRef.current || !defaultPolicyQuery.data || !servicesQuery.data) return
    hydratedRef.current = true
    editSessionIdRef.current += 1
    setCachedWorkspaceDefault(defaultPolicyQuery.data)
    const initial = buildInitialWorkspaceState(
      defaultPolicyQuery.data,
      servicesQuery.data.items,
      initialServiceId,
    )
    const initialRecord = initial.selectedServiceId
      ? (servicesQuery.data.items.find(s => s.serviceId === initial.selectedServiceId) ?? null)
      : null
    setSelectedServiceId(initial.selectedServiceId)
    setEditingBaseRecord(initialRecord)
    setFormBaseline(initial.draft)
    form.reset(initial.draft)
    setPreviewSelections(initial.previewSelections)
    setUiState(initial.uiState)
    setValidationIssues([])
    setRequestBanner(null)
    setHistoricalSnapshot(null)
    setConflictComparisonLatest(null)
    setConflictCollidingFields([])
    setConflictAdoptedFields([])
    setBasePriceRawInput(null)
    setFixedAddOnRawInputs({})
    replaceRequestFormRawInputs({})
    setEditSessionToken(token => token + 1)
    setNewServiceSlugTouched(false)
    pendingFieldFocusRef.current = null
    setFormBuilderPane('inspector')
    setSelectedFormFieldId(initial.draft.requestFormConfig.fields[0]?.fieldId ?? null)
    setHasHydrated(true)
  }, [defaultPolicyQuery.data, form, initialServiceId, servicesQuery.data])

  // Post-commit focus recovery for validation / request error summary
  useEffect(() => {
    if (errorFocusTick === 0) return
    if (errorSummaryRef.current) {
      errorSummaryRef.current.focus()
      return
    }
    const firstIssue = validationIssues[0]
    if (firstIssue) {
      const el = document.getElementById(firstIssue.fieldId)
      el?.focus()
    }
  }, [errorFocusTick, validationIssues])

  // Post-commit focus recovery when clicking a field link in validation summary
  useEffect(() => {
    const targetFieldId = pendingFieldFocusRef.current
    if (!targetFieldId || activeTab !== 'editor') return
    const el = document.getElementById(targetFieldId)
    if (!el) return
    pendingFieldFocusRef.current = null
    el.focus()
    if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'auto', block: 'center' })
    }
  }, [activeTab, formBuilderPane, pendingFocusTick, selectedFormFieldId, workspaceMode])

  function focusFieldById(fieldId: string) {
    if (fieldId.startsWith('rf-')) {
      const matchedField = form.state.values.requestFormConfig.fields.find(f =>
        fieldId.includes(f.fieldId),
      )
      if (matchedField) setSelectedFormFieldId(matchedField.fieldId)
      setFormBuilderPane('inspector')
      void setWorkspaceMode('form')
    } else {
      void setWorkspaceMode('service')
    }
    void setActiveTab('editor')
    pendingFieldFocusRef.current = fieldId
    setPendingFocusTick(tick => tick + 1)
  }

  function retryInitialLoad() {
    hydratedRef.current = false
    setHasHydrated(false)
    void defaultPolicyQuery.refetch()
    void servicesQuery.refetch()
  }

  function selectExistingService(service: AuthorizedServiceAuthoringRecord) {
    if (!workspaceDefault) return
    editSessionIdRef.current += 1
    setSelectedServiceId(service.serviceId)
    setEditingBaseRecord(service)
    const nextDraft = draftFromAuthorizedService(service)
    setFormBaseline(nextDraft)
    form.reset(nextDraft)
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
    setConflictCollidingFields([])
    setConflictAdoptedFields([])
    setBasePriceRawInput(null)
    setFixedAddOnRawInputs({})
    replaceRequestFormRawInputs({})
    setEditSessionToken(token => token + 1)
    setNewServiceSlugTouched(false)
    pendingFieldFocusRef.current = null
    setFormBuilderPane('inspector')
    setSelectedFormFieldId(service.requestForm.fields[0]?.fieldId ?? null)
    setSavedAtLabel(null)
    setSavedNoOp(false)
    setUiState('pristine')
    setMobileDrawerOpen(false)
    announce(`Membuka layanan ${service.name}.`)
  }

  function startNewEmptyService() {
    if (!workspaceDefault) return
    editSessionIdRef.current += 1
    const emptyDraft = createEmptyServiceDraft(workspaceDefault.currency)
    setSelectedServiceId(null)
    setEditingBaseRecord(null)
    setFormBaseline(emptyDraft)
    form.reset(emptyDraft)
    setPreviewSelections({})
    setValidationIssues([])
    setRequestBanner(null)
    setHistoricalSnapshot(null)
    setConflictComparisonLatest(null)
    setConflictCollidingFields([])
    setConflictAdoptedFields([])
    setBasePriceRawInput(null)
    setFixedAddOnRawInputs({})
    replaceRequestFormRawInputs({})
    setEditSessionToken(token => token + 1)
    setNewServiceSlugTouched(false)
    pendingFieldFocusRef.current = null
    setFormBuilderPane('inspector')
    setSelectedFormFieldId(null)
    setSavedAtLabel(null)
    setSavedNoOp(false)
    void setActiveTab('editor')
    setUiState('empty')
    setMobileDrawerOpen(false)
    announce('Memulai draf layanan baru.')
  }

  function fillStarterTemplate() {
    if (!workspaceDefault) return
    const starter = createStarterServiceDraft(workspaceDefault.currency)
    setFormBaseline(starter)
    form.reset(starter)
    const projection = projectPublicServicePreview(starter, workspaceDefault, {
      serviceId: 'draft-preview',
      serviceRevision: 1,
      workspaceIntakeOpen: true,
    })
    setPreviewSelections(getDefaultPublicPreviewSelections(projection.pricingBasis))
    setValidationIssues([])
    setRequestBanner(null)
    setBasePriceRawInput(null)
    setFixedAddOnRawInputs({})
    replaceRequestFormRawInputs({})
    setEditSessionToken(token => token + 1)
    setNewServiceSlugTouched(false)
    setSelectedFormFieldId(starter.requestFormConfig.fields[0]?.fieldId ?? null)
    setUiState('edited')
    announce('Contoh paket layanan dimuat ke editor.')
  }

  function handleFieldUpdate<K extends keyof ServiceAuthoringDraft>(
    field: K,
    value: ServiceAuthoringDraft[K],
  ) {
    // @ts-expect-error -- TanStack Form deep key inference narrows nested paths; top-level draft keys match ServiceAuthoringDraft[K]
    form.setFieldValue(field, value)
    setSavedAtLabel(null)
    if (uiState === 'validation_error' && workspaceDefault) {
      const nextDraft = { ...form.state.values, [field]: value }
      const nextIssues = validateServiceDraft(
        nextDraft,
        workspaceDefault,
        requestFormRawInputsRef.current,
      )
      setValidationIssues(nextIssues)
      if (nextIssues.length === 0) setUiState('edited')
      return
    }
    if (uiState !== 'conflict' && uiState !== 'request_error') {
      setUiState('edited')
    }
  }

  function handleUpdateFormAndAddOns(next: {
    readonly addOnGroups: readonly AuthorizedAddOnGroup[]
    readonly requestFormConfig: ServiceRequestFormAuthoringConfig
  }) {
    form.setFieldValue('addOnGroups', next.addOnGroups)
    form.setFieldValue('requestFormConfig', next.requestFormConfig)
    setSavedAtLabel(null)
    if (uiState === 'validation_error' && workspaceDefault) {
      const nextDraft: ServiceAuthoringDraft = {
        ...form.state.values,
        addOnGroups: next.addOnGroups,
        requestFormConfig: next.requestFormConfig,
      }
      const nextIssues = validateServiceDraft(
        nextDraft,
        workspaceDefault,
        requestFormRawInputsRef.current,
      )
      setValidationIssues(nextIssues)
      if (nextIssues.length === 0) setUiState('edited')
      return
    }
    if (uiState !== 'conflict' && uiState !== 'request_error') {
      setUiState('edited')
    }
  }

  function handleRequestFormRawChange(key: string, raw: string | null) {
    const nextRaw = updateRequestFormRawInputs(current => {
      if (raw === null) {
        if (!(key in current)) return current
        const { [key]: _removed, ...rest } = current
        return rest
      }
      return { ...current, [key]: raw }
    })
    setSavedAtLabel(null)
    if (uiState === 'validation_error' && workspaceDefault) {
      const nextIssues = validateServiceDraft(form.state.values, workspaceDefault, nextRaw)
      setValidationIssues(nextIssues)
      if (nextIssues.length === 0) setUiState('edited')
      return
    }
    if (uiState !== 'conflict' && uiState !== 'request_error') {
      setUiState('edited')
    }
  }

  function handleClearFieldRawInputs(fieldId: string) {
    const prefix = `${fieldId}:`
    updateRequestFormRawInputs(prev => {
      let changed = false
      const next: Record<string, string> = {}
      for (const [key, val] of Object.entries(prev)) {
        if (key.startsWith(prefix)) changed = true
        else next[key] = val
      }
      return changed ? next : prev
    })
  }

  function handleRestoreFieldRawInputs(entries: Readonly<Record<string, string>>) {
    if (Object.keys(entries).length === 0) return
    updateRequestFormRawInputs(prev => ({
      ...prev,
      ...entries,
    }))
  }

  function handlePolicyPatch(patch: Partial<ServiceAuthoringDraft['policyConfiguration']>) {
    handleFieldUpdate('policyConfiguration', {
      ...form.state.values.policyConfiguration,
      ...patch,
    })
  }

  async function handleWorkspaceDefaultUpdated(result: WorkspaceDefaultPolicyUpdateResult) {
    setCachedWorkspaceDefault(result.workspaceDefaultPolicy)
    queryClient.setQueryData<WorkspaceDefaultPolicy>(
      defaultPolicyQueryKey,
      result.workspaceDefaultPolicy,
    )
    if (result.advancedInheritingServiceIds.length > 0) {
      setWorkspaceSyncNote(
        tSync('updatedWithInheriting', { revision: result.workspaceDefaultPolicy.policyRevision }),
      )
      const sessionAtStart = editSessionIdRef.current
      const preRefreshBase = editingBaseRecordRef.current
      try {
        const refreshed = await api.listWorkspaceServices()
        queryClient.setQueryData<WorkspaceServiceListResponse>(servicesQueryKey, refreshed)
        // Recheck live session and dirty state after await; update baseline AND form atomically
        // only when still pristine so concurrent Service changes are never silently reverted.
        const currentSelectedId = selectedServiceIdRef.current
        const currentUiState = uiStateRef.current
        const isStillPristine =
          editSessionIdRef.current === sessionAtStart &&
          Boolean(currentSelectedId) &&
          (currentUiState === 'pristine' || currentUiState === 'saved') &&
          preRefreshBase !== null &&
          preRefreshBase.serviceId === currentSelectedId &&
          buildUpdateWorkspaceServicePatch(preRefreshBase, form.state.values) === null
        if (isStillPristine && currentSelectedId) {
          const updatedActive = refreshed.items.find(s => s.serviceId === currentSelectedId)
          if (updatedActive) {
            setEditingBaseRecord(updatedActive)
            const nextDraft = draftFromAuthorizedService(updatedActive)
            setFormBaseline(nextDraft)
            form.reset(nextDraft)
          }
        }
      } catch {
        // Keep unsaved form draft intact if list refresh fails
      }
    } else {
      setWorkspaceSyncNote(
        tSync('updated', { revision: result.workspaceDefaultPolicy.policyRevision }),
      )
    }
    announce('Aturan bawaan ruang kerja diperbarui.')
  }

  const isInitialReady = hasHydrated && Boolean(workspaceDefault)
  const isLoading = !isInitialReady && (defaultPolicyQuery.isLoading || servicesQuery.isLoading)
  const queryError = defaultPolicyQuery.error ?? servicesQuery.error
  // Never unmount an already-hydrated editor on mid-edit 401 session expiry so unsaved edits stay intact
  const loadError =
    !isInitialReady && queryError ? normalizeServiceAuthoringError(queryError) : null

  const isPending = createServiceMutation.isPending || updateServiceMutation.isPending
  const loadingRevision = reloadConflictMutation.isPending || inspectRevisionMutation.isPending
  const isArchived = Boolean(persistedService?.archivedAt)
  const isEditorLocked = isPending || isArchived

  function handleInspectPreviousRevision() {
    if (!persistedService || persistedService.serviceRevision <= 1) return
    inspectRevisionMutation.mutate({
      serviceId: persistedService.serviceId,
      serviceRevision: persistedService.serviceRevision - 1,
      sessionAtStart: editSessionIdRef.current,
    })
  }

  function handleReloadConflict(mode: 'compare_keep_draft' | 'replace_with_latest') {
    if (!persistedService) return
    if (mode === 'compare_keep_draft') {
      void setActiveTab('editor')
    }
    reloadConflictMutation.mutate({
      mode,
      originRecord: editingBaseRecordRef.current,
      serviceId: persistedService.serviceId,
      sessionAtStart: editSessionIdRef.current,
    })
  }

  function handleFixedAddOnRawChange(addOnId: string, raw: string | null) {
    setFixedAddOnRawInputs(prev => {
      if (raw === null) {
        if (!(addOnId in prev)) return prev
        const { [addOnId]: _removed, ...rest } = prev
        return rest
      }
      return { ...prev, [addOnId]: raw }
    })
  }

  function handleClearFixedAddOnRaw(addOnIds: readonly string[]) {
    if (addOnIds.length === 0) return
    setFixedAddOnRawInputs(prev => {
      let changed = false
      const next = { ...prev }
      for (const id of addOnIds) {
        if (id in next) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }

  function handleKeepDraftForColliding() {
    setConflictCollidingFields([])
    if (requestBanner?.code === 'unresolved_field_conflict') {
      setRequestBanner(null)
    }
    setUiState('edited')
    announce('Draf kamu dipilih untuk bidang yang bentrok. Tekan Simpan perubahan untuk mengirim.')
  }

  function handleUseServerForColliding() {
    if (!conflictComparisonLatest || conflictCollidingFields.length === 0) return
    const nextDraft = applyServerFieldsToServiceDraft(
      form.state.values,
      conflictComparisonLatest,
      conflictCollidingFields,
    )
    setFormBaseline(nextDraft)
    form.reset(nextDraft)
    if (conflictCollidingFields.includes('basePrice')) {
      setBasePriceRawInput(null)
    }
    if (conflictCollidingFields.includes('addOnGroupsAndForm')) {
      setFixedAddOnRawInputs({})
      replaceRequestFormRawInputs({})
      setEditSessionToken(token => token + 1)
      setSelectedFormFieldId(nextDraft.requestFormConfig.fields[0]?.fieldId ?? null)
    }
    setConflictCollidingFields([])
    if (requestBanner?.code === 'unresolved_field_conflict') {
      setRequestBanner(null)
    }
    setUiState('edited')
    announce('Nilai server terbaru diterapkan untuk bidang yang bentrok.')
  }

  function handleStartBlank() {
    setUiState('edited')
    focusFieldById('field-service-name')
  }

  return (
    <form.Subscribe selector={state => state.values}>
      {draft => (
        <div className="bg-surface-canvas text-ink-primary flex min-h-dvh flex-col">
          <a
            className="bg-brand-primary text-brand-primary-foreground fixed top-3 left-3 z-50 -translate-y-24 rounded-lg px-4 py-2 text-sm font-medium transition-transform focus:translate-y-0"
            href="#main-stage"
          >
            {tHeader('skipToMain')}
          </a>

          <div aria-atomic="true" aria-live="polite" className="sr-only" role="status">
            {liveStatusMessage}
          </div>

          <WorkspaceTopHeader
            draftName={draft.name.trim()}
            isArchived={isArchived}
            isEditorLocked={isEditorLocked}
            isPending={isPending}
            persistedService={persistedService}
            saveDisabled={isLoading || Boolean(loadError) || !workspaceDefault}
            sidebarExpanded={sidebarExpanded}
            uiState={isPending ? 'pending' : uiState}
            onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
            onSave={() => void form.handleSubmit()}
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

            <main
              className="min-w-0 flex-1 px-3 py-5 sm:px-6 lg:px-8"
              id="main-stage"
              tabIndex={-1}
            >
              <WorkspaceStagePanel
                activeTab={activeTab}
                basePriceRawInput={basePriceRawInput}
                conflictAdoptedFields={conflictAdoptedFields}
                conflictCollidingFields={conflictCollidingFields}
                conflictComparisonLatest={conflictComparisonLatest}
                draft={draft}
                editSessionToken={editSessionToken}
                errorSummaryRef={errorSummaryRef}
                fixedAddOnRawInputs={fixedAddOnRawInputs}
                formBuilderPane={formBuilderPane}
                headingRef={headingRef}
                historicalSnapshot={historicalSnapshot}
                isArchived={isArchived}
                isEditorLocked={isEditorLocked}
                isLoading={isLoading}
                isPending={isPending}
                loadError={loadError}
                loadingRevision={loadingRevision}
                persistedService={persistedService}
                previewSelections={previewSelections}
                requestBanner={requestBanner}
                requestFormRawInputs={requestFormRawInputs}
                savedAtLabel={savedAtLabel}
                savedNoOp={savedNoOp}
                selectedFormFieldId={selectedFormFieldId}
                sessionExpiredActive={Boolean(lastExpiryEvent)}
                setPreviewSelections={setPreviewSelections}
                slugTouched={Boolean(persistedService) || newServiceSlugTouched}
                uiState={uiState}
                validationIssues={validationIssues}
                workspaceDefault={workspaceDefault}
                workspaceMode={workspaceMode}
                workspaceSyncNote={workspaceSyncNote}
                onAnnounce={announce}
                onBasePriceRawChange={setBasePriceRawInput}
                onClearFieldRawInputs={handleClearFieldRawInputs}
                onClearFixedAddOnRaw={handleClearFixedAddOnRaw}
                onCloseConflictComparison={() => {
                  setConflictComparisonLatest(null)
                  setConflictAdoptedFields([])
                }}
                onCloseHistorical={() => setHistoricalSnapshot(null)}
                onCloseWorkspaceSync={() => setWorkspaceSyncNote(null)}
                onFillStarter={fillStarterTemplate}
                onFixedAddOnRawChange={handleFixedAddOnRawChange}
                onFocusField={focusFieldById}
                onFormBuilderPaneChange={setFormBuilderPane}
                onInspectPreviousRevision={handleInspectPreviousRevision}
                onKeepDraftForColliding={handleKeepDraftForColliding}
                onModeChange={mode => void setWorkspaceMode(mode)}
                onOpenWorkspaceDefaultDialog={() => setWorkspaceDefaultDialogOpen(true)}
                onReloadConflict={handleReloadConflict}
                onRequestFormRawChange={handleRequestFormRawChange}
                onRestoreFieldRawInputs={handleRestoreFieldRawInputs}
                onRetryLoad={retryInitialLoad}
                onRetrySave={() => void form.handleSubmit()}
                onSelectFormField={setSelectedFormFieldId}
                onStartBlank={handleStartBlank}
                onTabChange={tab => void setActiveTab(tab)}
                onTouchSlug={() => setNewServiceSlugTouched(true)}
                onUpdateField={handleFieldUpdate}
                onUpdateFormAndAddOns={handleUpdateFormAndAddOns}
                onUpdatePolicy={handlePolicyPatch}
                onUseServerForColliding={handleUseServerForColliding}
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
      )}
    </form.Subscribe>
  )
}

export function ServiceAuthoringWorkspace(props: ServiceAuthoringWorkspaceProps) {
  return (
    <FeatureMessagesProvider messages={serviceEditorMessages}>
      <Suspense fallback={<WorkspaceLoadingSkeleton />}>
        <ServiceAuthoringWorkspaceInner {...props} />
      </Suspense>
    </FeatureMessagesProvider>
  )
}
