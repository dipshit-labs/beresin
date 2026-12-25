'use client'

import type { DraftFormState } from './inbox-helpers'
import type { AgentRun, ApiTransport, DesignerCommission, ProblemCapacity } from '@/lib/api'

import { ArrowLeft, ArrowRight, Ban, RefreshCw, Send } from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  AgentStatusBadge,
  Alert,
  Button,
  CommissionStatusBadge,
  ConfirmDialog,
  ErrorState,
  SkeletonCard,
  useToast,
} from '@/components/ui'
import { isApiError, normalizeApiError } from '@/lib/api'

import { useWorkspace } from '../workspace-context'
import { WorkspaceFrame } from '../workspace-frame'
import { AgentActivityPanel } from './agent-activity-panel'
import { ApproveSendDialog } from './approve-send-dialog'
import { CommissionBriefCard } from './commission-brief-card'
import { CommissionDraftWorkspace } from './commission-draft-workspace'
import {
  createEmptyDraftForm,
  draftToFormState,
  hasManualEditsRelativeToSnapshot,
  isAbortError,
  isDraftFormDirty,
  POLLING_INTERVAL_MS,
  resolveCapacityWarning,
  validateAndBuildDraftWrite,
  validateDraftReadyToSend,
} from './inbox-helpers'
import { ProposalHoldSummaryCard } from './proposal-hold-summary-card'

export interface CommissionDetailViewProps {
  readonly api?: ApiTransport
  readonly commissionId: string
  readonly onDownloadFile?: (url: string, fileName: string) => void
}

type DetailLoadState =
  | { readonly status: 'loading' }
  | {
      readonly code: string
      readonly message: string
      readonly status: 'error'
      readonly title: string
    }
  | { readonly commission: DesignerCommission; readonly status: 'ready' }

type BusyAction = 'apply' | 'approve' | 'bypass' | 'close' | 'rerun' | 'save' | null

function isActivePollingRun(analysis: AgentRun | null): boolean {
  return Boolean(
    analysis &&
    !analysis.invalidated &&
    (analysis.status === 'Queued' || analysis.status === 'Running'),
  )
}

function resolveActivePollRunId(
  loadStatus: DetailLoadState['status'],
  analysis: AgentRun | null,
  hasPollingError: boolean,
): string | null {
  if (loadStatus !== 'ready' || hasPollingError || !isActivePollingRun(analysis)) {
    return null
  }
  return analysis?.id ?? null
}

type AnalysisFetchResult =
  | { readonly analysis: AgentRun | null; readonly kind: 'ok' }
  | { readonly error: unknown; readonly kind: 'unauthorized' }
  | { readonly kind: 'warning'; readonly message: string; readonly title: string }

async function loadAnalysisIndependently(
  api: ApiTransport,
  commissionId: string,
  signal: AbortSignal,
): Promise<AnalysisFetchResult> {
  try {
    const run = await api.getCommissionAnalysis(commissionId, { signal })
    return { analysis: run, kind: 'ok' }
  } catch (error) {
    if (isAbortError(error)) {
      throw error
    }
    if (isApiError(error) && error.status === 404) {
      return { analysis: null, kind: 'ok' }
    }
    if (isApiError(error) && error.status === 401) {
      return { error, kind: 'unauthorized' }
    }
    const normalized = normalizeApiError(error, 'analysis')
    return { kind: 'warning', message: normalized.message, title: normalized.title }
  }
}

function buildCapacityWarningKey(
  warning: ReturnType<typeof resolveCapacityWarning>,
): string | null {
  if (!warning) {
    return null
  }
  return `${warning.source}:${warning.overlappingProjects}:${warning.overlappingHolds}:${warning.softLimit}`
}

function CommissionHeaderActions({
  isBusy,
  isDirty,
  isOpenCommission,
  onApproveClick,
  onCloseClick,
  projectId,
}: {
  readonly isBusy: boolean
  readonly isDirty: boolean
  readonly isOpenCommission: boolean
  readonly projectId?: string
  readonly onApproveClick: () => void
  readonly onCloseClick: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link
        className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
        href="/workspace/inbox"
      >
        <ArrowLeft aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
        <span>Kembali ke Kotak Masuk</span>
      </Link>

      {projectId ? (
        <Link
          className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
          href={`/workspace/projects/${projectId}`}
        >
          <span>Buka detail proyek</span>
          <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
        </Link>
      ) : null}

      {isOpenCommission ? (
        <>
          <Button
            disabled={isBusy}
            leftIcon={<Ban aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />}
            size="sm"
            variant="outline"
            onClick={onCloseClick}
          >
            Tolak / Tutup
          </Button>
          <Button
            disabled={isBusy || isDirty}
            leftIcon={<Send aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />}
            size="sm"
            variant="primary"
            onClick={onApproveClick}
          >
            Setujui &amp; kirim Proposal
          </Button>
        </>
      ) : null}
    </div>
  )
}

export function CommissionDetailView({
  api: apiProp,
  commissionId,
  onDownloadFile,
}: CommissionDetailViewProps) {
  const { api: workspaceApi, refreshWorkspace, setWorkspace, workspace } = useWorkspace()
  const api = apiProp ?? workspaceApi
  const { toast } = useToast()

  const [loadState, setLoadState] = useState<DetailLoadState>({ status: 'loading' })
  const [analysis, setAnalysis] = useState<AgentRun | null>(null)
  const [draftForm, setDraftForm] = useState<DraftFormState>(() =>
    createEmptyDraftForm(workspace.currency),
  )
  const [draftBaseline, setDraftBaseline] = useState<DraftFormState>(() =>
    createEmptyDraftForm(workspace.currency),
  )
  const [draftEditorRevision, setDraftEditorRevision] = useState(0)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [draftFormError, setDraftFormError] = useState<{
    readonly code: string
    readonly message: string
    readonly title: string
  } | null>(null)
  const [actionBannerError, setActionBannerError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [pollingError, setPollingError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [busyAction, setBusyAction] = useState<BusyAction>(null)
  const [candidateDismissed, setCandidateDismissed] = useState(false)

  const [rerunConfirmOpen, setRerunConfirmOpen] = useState(false)
  const [bypassConfirmOpen, setBypassConfirmOpen] = useState(false)
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false)
  const [approveDialogOpen, setApproveDialogOpen] = useState(false)
  const [confirmedCapacityKey, setConfirmedCapacityKey] = useState<string | null>(null)
  const [serverCapacity, setServerCapacity] = useState<ProblemCapacity | null>(null)
  const [approveDialogError, setApproveDialogError] = useState<{
    readonly code: string
    readonly message: string
    readonly title: string
  } | null>(null)

  const mountedRef = useRef(true)
  const requestVersionRef = useRef(0)
  const actionLockRef = useRef(false)
  const loadAbortRef = useRef<AbortController | null>(null)
  const pollAbortRef = useRef<AbortController | null>(null)
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const isDirty = useMemo(
    () => isDraftFormDirty(draftForm, draftBaseline),
    [draftBaseline, draftForm],
  )
  const isDirtyRef = useRef(isDirty)
  useEffect(() => {
    isDirtyRef.current = isDirty
  }, [isDirty])

  const clearPollResources = useCallback(() => {
    if (pollTimerRef.current !== null) {
      globalThis.clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
    pollAbortRef.current?.abort()
    pollAbortRef.current = null
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      loadAbortRef.current?.abort()
      clearPollResources()
    }
  }, [clearPollResources])

  const hydrateDraftFromServer = useCallback(
    (
      commission: DesignerCommission,
      preserveDirty: boolean,
      activeCurrency = workspace.currency,
    ) => {
      if (preserveDirty && isDirtyRef.current) {
        return
      }
      const nextForm = draftToFormState(commission.draft, activeCurrency)
      setDraftForm(nextForm)
      setDraftBaseline(nextForm)
      setDraftEditorRevision(commission.draft?.revision ?? 0)
      setFieldErrors({})
      setDraftFormError(null)
    },
    [workspace.currency],
  )

  const applyAnalysisOutcome = useCallback(
    async (analysisResult: AnalysisFetchResult, isStillCurrent: () => boolean): Promise<void> => {
      if (analysisResult.kind === 'ok') {
        setPollingError(null)
        setAnalysis(analysisResult.analysis)
        return
      }
      if (analysisResult.kind === 'warning') {
        setPollingError({ message: analysisResult.message, title: analysisResult.title })
        return
      }
      clearPollResources()
      await refreshWorkspace()
      if (!isStillCurrent()) {
        return
      }
      const normalized = normalizeApiError(analysisResult.error, 'analysis')
      setPollingError({ message: normalized.message, title: normalized.title })
    },
    [clearPollResources, refreshWorkspace],
  )

  const fetchFullCommission = useCallback(
    async (options: {
      readonly currencyOverride?: string
      readonly preserveDirty: boolean
      readonly showSkeleton: boolean
    }) => {
      loadAbortRef.current?.abort()
      const controller = new AbortController()
      loadAbortRef.current = controller
      requestVersionRef.current += 1
      const currentVersion = requestVersionRef.current
      const isStillCurrent = () =>
        mountedRef.current && currentVersion === requestVersionRef.current

      try {
        const [commission, analysisResult] = await Promise.all([
          api.getDesignerCommission(commissionId, { signal: controller.signal }),
          loadAnalysisIndependently(api, commissionId, controller.signal),
        ])
        if (!isStillCurrent()) {
          return
        }

        await applyAnalysisOutcome(analysisResult, isStillCurrent)
        if (!isStillCurrent()) {
          return
        }

        setLoadState({ commission, status: 'ready' })
        setServerCapacity(null)
        hydrateDraftFromServer(commission, options.preserveDirty, options.currencyOverride)
      } catch (error) {
        if (isAbortError(error) || !isStillCurrent()) {
          return
        }
        if (isApiError(error) && error.status === 401) {
          clearPollResources()
          await refreshWorkspace()
          if (!isStillCurrent()) {
            return
          }
        }
        const normalized = normalizeApiError(error, 'inbox')
        if (options.showSkeleton) {
          setLoadState({
            code: normalized.code,
            message: normalized.message,
            status: 'error',
            title: normalized.title,
          })
        } else {
          setActionBannerError({ message: normalized.message, title: normalized.title })
        }
      }
    },
    [
      api,
      applyAnalysisOutcome,
      clearPollResources,
      commissionId,
      hydrateDraftFromServer,
      refreshWorkspace,
    ],
  )

  useEffect(() => {
    let cancelled = false
    loadAbortRef.current?.abort()
    const controller = new AbortController()
    loadAbortRef.current = controller
    requestVersionRef.current += 1
    const currentVersion = requestVersionRef.current
    const isStillCurrent = () =>
      !cancelled && mountedRef.current && currentVersion === requestVersionRef.current

    async function loadInitial() {
      try {
        const [commission, analysisResult] = await Promise.all([
          api.getDesignerCommission(commissionId, { signal: controller.signal }),
          loadAnalysisIndependently(api, commissionId, controller.signal),
        ])
        if (!isStillCurrent()) {
          return
        }

        await applyAnalysisOutcome(analysisResult, isStillCurrent)
        if (!isStillCurrent()) {
          return
        }

        setLoadState({ commission, status: 'ready' })
        setServerCapacity(null)
        const nextForm = draftToFormState(commission.draft, workspace.currency)
        setDraftForm(nextForm)
        setDraftBaseline(nextForm)
        setDraftEditorRevision(commission.draft?.revision ?? 0)
        setFieldErrors({})
        setDraftFormError(null)
      } catch (error) {
        if (isAbortError(error) || !isStillCurrent()) {
          return
        }
        if (isApiError(error) && error.status === 401) {
          clearPollResources()
          await refreshWorkspace()
          if (!isStillCurrent()) {
            return
          }
        }
        const normalized = normalizeApiError(error, 'inbox')
        setLoadState({
          code: normalized.code,
          message: normalized.message,
          status: 'error',
          title: normalized.title,
        })
      }
    }

    void loadInitial()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [
    api,
    applyAnalysisOutcome,
    clearPollResources,
    commissionId,
    refreshWorkspace,
    workspace.currency,
  ])

  const activePollRunId = resolveActivePollRunId(loadState.status, analysis, pollingError !== null)
  const shouldPoll = activePollRunId !== null

  useEffect(() => {
    if (!activePollRunId) {
      clearPollResources()
      return
    }

    let effectCancelled = false

    async function applySettledPoll(
      nextRun: AgentRun,
      controller: AbortController,
      versionBeforePoll: number,
    ): Promise<'reschedule' | 'stop'> {
      const freshCommission = await api.getDesignerCommission(commissionId, {
        signal: controller.signal,
      })
      if (effectCancelled || !mountedRef.current) {
        return 'stop'
      }
      if (versionBeforePoll !== requestVersionRef.current) {
        return 'reschedule'
      }
      setAnalysis(nextRun)
      setLoadState({ commission: freshCommission, status: 'ready' })
      if (!isDirtyRef.current && freshCommission.draft) {
        const nextForm = draftToFormState(freshCommission.draft, workspace.currency)
        setDraftForm(nextForm)
        setDraftBaseline(nextForm)
        setDraftEditorRevision(freshCommission.draft.revision)
      }
      return 'stop'
    }

    async function runPollStep(): Promise<void> {
      if (effectCancelled || !mountedRef.current) {
        return
      }

      const versionBeforePoll = requestVersionRef.current
      pollAbortRef.current?.abort()
      const controller = new AbortController()
      pollAbortRef.current = controller

      try {
        const nextRun = await api.getCommissionAnalysis(commissionId, {
          signal: controller.signal,
        })
        if (effectCancelled || !mountedRef.current) {
          return
        }
        if (versionBeforePoll !== requestVersionRef.current) {
          pollTimerRef.current = globalThis.setTimeout(
            () => void runPollStep(),
            POLLING_INTERVAL_MS,
          )
          return
        }

        if (isActivePollingRun(nextRun)) {
          setAnalysis(nextRun)
          setLoadState(prev =>
            prev.status === 'ready'
              ? {
                  ...prev,
                  commission: {
                    ...prev.commission,
                    analysis: {
                      id: nextRun.id,
                      invalidated: nextRun.invalidated,
                      status: nextRun.status,
                    },
                  },
                }
              : prev,
          )
          pollTimerRef.current = globalThis.setTimeout(
            () => void runPollStep(),
            POLLING_INTERVAL_MS,
          )
          return
        }

        const outcome = await applySettledPoll(nextRun, controller, versionBeforePoll)
        if (outcome === 'reschedule') {
          pollTimerRef.current = globalThis.setTimeout(
            () => void runPollStep(),
            POLLING_INTERVAL_MS,
          )
        }
      } catch (error) {
        if (effectCancelled || isAbortError(error) || !mountedRef.current) {
          return
        }
        if (versionBeforePoll !== requestVersionRef.current) {
          pollTimerRef.current = globalThis.setTimeout(
            () => void runPollStep(),
            POLLING_INTERVAL_MS,
          )
          return
        }
        if (isApiError(error) && error.status === 401) {
          clearPollResources()
          await refreshWorkspace()
          return
        }
        const normalized = normalizeApiError(error, 'analysis')
        setPollingError({ message: normalized.message, title: normalized.title })
      }
    }

    pollTimerRef.current = globalThis.setTimeout(() => void runPollStep(), POLLING_INTERVAL_MS)

    return () => {
      effectCancelled = true
      clearPollResources()
    }
  }, [activePollRunId, api, clearPollResources, commissionId, refreshWorkspace, workspace.currency])

  const commission = loadState.status === 'ready' ? loadState.commission : null
  const isOpenCommission = commission?.status === 'Open'
  const isBusy = busyAction !== null

  const canBypassClarification = Boolean(
    isOpenCommission && commission?.clarification?.status === 'Pending',
  )
  const canRerun = Boolean(
    isOpenCommission &&
    (!analysis ||
      analysis.invalidated ||
      analysis.status === 'Completed' ||
      analysis.status === 'Failed'),
  )

  const capacityWarning = useMemo(() => {
    if (!commission) {
      return null
    }
    return resolveCapacityWarning(commission, analysis, workspace.capacitySoftLimit, serverCapacity)
  }, [analysis, commission, serverCapacity, workspace.capacitySoftLimit])

  const capacityWarningKey = buildCapacityWarningKey(capacityWarning)
  const confirmOverCapacity =
    capacityWarningKey !== null && confirmedCapacityKey === capacityWarningKey

  async function handleReloadCommissionAndWorkspace() {
    let activeCurrency = workspace.currency
    try {
      const freshWorkspace = await api.getWorkspace()
      if (!mountedRef.current) {
        return
      }
      setWorkspace(freshWorkspace)
      activeCurrency = freshWorkspace.currency
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && error.status === 401) {
        await refreshWorkspace()
        return
      }
    }
    await fetchFullCommission({
      currencyOverride: activeCurrency,
      preserveDirty: false,
      showSkeleton: false,
    })
  }

  async function handleRetryAnalysis() {
    setPollingError(null)
    if (isActivePollingRun(analysis)) {
      return
    }
    const controller = new AbortController()
    const capturedVersion = requestVersionRef.current
    try {
      const result = await loadAnalysisIndependently(api, commissionId, controller.signal)
      if (!mountedRef.current || capturedVersion !== requestVersionRef.current) {
        return
      }
      if (result.kind === 'unauthorized') {
        await refreshWorkspace()
        return
      }
      if (result.kind === 'warning') {
        setPollingError({ message: result.message, title: result.title })
        return
      }
      setAnalysis(result.analysis)
    } catch (error) {
      if (!isAbortError(error) && mountedRef.current) {
        const normalized = normalizeApiError(error, 'analysis')
        setPollingError({ message: normalized.message, title: normalized.title })
      }
    }
  }

  async function handleSaveDraft() {
    if (!commission || !isOpenCommission || actionLockRef.current) {
      return
    }

    const validation = validateAndBuildDraftWrite(
      draftForm,
      draftEditorRevision,
      workspace.currency,
    )
    if (!validation.payload) {
      setFieldErrors(validation.errors)
      setDraftFormError({
        code: 'validation_failed',
        message: 'Periksa kolom yang ditandai sebelum menyimpan Draf.',
        title: 'Isian Draf belum valid',
      })
      return
    }

    setFieldErrors({})
    setDraftFormError(null)
    setActionBannerError(null)
    actionLockRef.current = true
    setBusyAction('save')
    requestVersionRef.current += 1

    try {
      const savedDraft = await api.saveCommissionDraft(commission.id, validation.payload)
      if (!mountedRef.current) {
        return
      }
      setLoadState(prev =>
        prev.status === 'ready'
          ? { ...prev, commission: { ...prev.commission, draft: savedDraft } }
          : prev,
      )
      const hydrated = draftToFormState(savedDraft, workspace.currency)
      setDraftForm(hydrated)
      setDraftBaseline(hydrated)
      setDraftEditorRevision(savedDraft.revision)
      setServerCapacity(null)
      toast({
        description: `Draf berhasil disimpan sebagai Revisi #${savedDraft.revision}.`,
        title: 'Draf tersimpan',
        variant: 'success',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && error.status === 401) {
        await refreshWorkspace()
        return
      }
      const normalized = normalizeApiError(error, 'draft')
      setFieldErrors(normalized.fieldErrors)
      setDraftFormError({
        code: normalized.code,
        message: normalized.message,
        title: normalized.title,
      })
    } finally {
      actionLockRef.current = false
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }

  async function executeRerunAnalysis() {
    if (!commission || actionLockRef.current) {
      return
    }
    setActionBannerError(null)
    setPollingError(null)
    actionLockRef.current = true
    setBusyAction('rerun')
    requestVersionRef.current += 1

    try {
      const nextRun = await api.rerunCommissionAnalysis(commission.id)
      if (!mountedRef.current) {
        return
      }
      setRerunConfirmOpen(false)
      setCandidateDismissed(false)
      setAnalysis(nextRun)
      setLoadState(prev =>
        prev.status === 'ready'
          ? {
              ...prev,
              commission: {
                ...prev.commission,
                analysis: {
                  id: nextRun.id,
                  invalidated: nextRun.invalidated,
                  status: nextRun.status,
                },
              },
            }
          : prev,
      )
      toast({
        description: 'Analisis ulang masuk antrean. Draf Anda saat ini tetap aman.',
        title: 'Analisis ulang dimulai',
        variant: 'info',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      setRerunConfirmOpen(false)
      if (isApiError(error) && error.status === 401) {
        await refreshWorkspace()
        return
      }
      const normalized = normalizeApiError(error, 'analysis')
      setActionBannerError({ message: normalized.message, title: normalized.title })
    } finally {
      actionLockRef.current = false
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }

  function handleRerunClick() {
    if (!commission || !canRerun || isBusy) {
      return
    }
    if (hasManualEditsRelativeToSnapshot(commission.draft, draftForm, draftBaseline)) {
      setRerunConfirmOpen(true)
      return
    }
    void executeRerunAnalysis()
  }

  async function handleApplyCandidate() {
    if (!commission?.draft || !analysis?.candidate || actionLockRef.current) {
      return
    }
    setActionBannerError(null)
    actionLockRef.current = true
    setBusyAction('apply')
    requestVersionRef.current += 1

    try {
      const updatedDraft = await api.applyCommissionRecommendation(commission.id, {
        draftRevision: commission.draft.revision,
        runId: analysis.id,
      })
      if (!mountedRef.current) {
        return
      }
      setLoadState(prev =>
        prev.status === 'ready'
          ? { ...prev, commission: { ...prev.commission, draft: updatedDraft } }
          : prev,
      )
      setAnalysis(prev => {
        if (!prev) {
          return prev
        }
        const { candidate: _applied, ...rest } = prev
        return rest
      })
      const hydrated = draftToFormState(updatedDraft, workspace.currency)
      setDraftForm(hydrated)
      setDraftBaseline(hydrated)
      setDraftEditorRevision(updatedDraft.revision)
      setFieldErrors({})
      setDraftFormError(null)
      setServerCapacity(null)
      toast({
        description: `Rekomendasi baru diterapkan ke Draf (Revisi #${updatedDraft.revision}). Snapshot awal tetap terjaga.`,
        title: 'Rekomendasi diterapkan',
        variant: 'success',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && error.status === 401) {
        await refreshWorkspace()
        return
      }
      const normalized = normalizeApiError(error, 'draft')
      setActionBannerError({ message: normalized.message, title: normalized.title })
    } finally {
      actionLockRef.current = false
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }

  async function handleConfirmBypassClarification() {
    if (!commission || actionLockRef.current) {
      return
    }
    setActionBannerError(null)
    actionLockRef.current = true
    setBusyAction('bypass')
    requestVersionRef.current += 1

    try {
      const bypassed = await api.bypassCommissionClarification(commission.id)
      if (!mountedRef.current) {
        return
      }
      setBypassConfirmOpen(false)
      setAnalysis(prev => (prev ? { ...prev, invalidated: true } : prev))
      setLoadState(prev =>
        prev.status === 'ready'
          ? {
              ...prev,
              commission: {
                ...prev.commission,
                analysis: { ...prev.commission.analysis, invalidated: true },
                clarification: bypassed,
              },
            }
          : prev,
      )
      toast({
        title: 'Klarifikasi dilewati',
        variant: 'info',
        description:
          'Klarifikasi dilewati. Anda kini dapat menyusun Draf dan mengirim Proposal secara langsung.',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      setBypassConfirmOpen(false)
      if (isApiError(error) && error.status === 401) {
        await refreshWorkspace()
        return
      }
      const normalized = normalizeApiError(error, 'clarification')
      setActionBannerError({ message: normalized.message, title: normalized.title })
    } finally {
      actionLockRef.current = false
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }

  async function handleConfirmCloseCommission() {
    if (!commission || actionLockRef.current) {
      return
    }
    setActionBannerError(null)
    actionLockRef.current = true
    setBusyAction('close')
    requestVersionRef.current += 1

    try {
      await api.closeCommission(commission.id)
      if (!mountedRef.current) {
        return
      }
      setCloseConfirmOpen(false)
      clearPollResources()
      await fetchFullCommission({ preserveDirty: false, showSkeleton: false })
      toast({
        title: 'Komisi ditutup',
        variant: 'info',
        description:
          'Komisi ditutup. Proposal aktif dibatalkan, Hold dilepas, dan riwayat tetap tersimpan.',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      setCloseConfirmOpen(false)
      if (isApiError(error) && error.status === 401) {
        await refreshWorkspace()
        return
      }
      const normalized = normalizeApiError(error, 'inbox')
      setActionBannerError({ message: normalized.message, title: normalized.title })
    } finally {
      actionLockRef.current = false
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }

  function handleOpenApproveDialog() {
    if (!commission || !isOpenCommission || isBusy) {
      return
    }
    if (isDirty) {
      setActionBannerError({
        title: 'Draf masih memiliki perubahan belum disimpan',
        message:
          'Simpan perubahan pada Draf terlebih dahulu sebelum menyetujui dan mengirim Proposal.',
      })
      return
    }

    const missing = validateDraftReadyToSend(commission.draft, workspace.currency)
    if (missing.length > 0) {
      setActionBannerError({
        message: missing.join(' '),
        title: 'Ketentuan Draf belum lengkap untuk dikirim',
      })
      return
    }

    setActionBannerError(null)
    setApproveDialogError(null)
    setConfirmedCapacityKey(null)
    setApproveDialogOpen(true)
  }

  async function handleConfirmApproveAndSend() {
    if (!commission?.draft || actionLockRef.current) {
      return
    }
    if (capacityWarning && !confirmOverCapacity) {
      return
    }

    setApproveDialogError(null)
    actionLockRef.current = true
    setBusyAction('approve')
    requestVersionRef.current += 1

    try {
      const sent = await api.sendProposalVersion(commission.id, {
        confirmOverCapacity: Boolean(capacityWarning && confirmOverCapacity),
        draftRevision: commission.draft.revision,
      })
      if (!mountedRef.current) {
        return
      }
      setApproveDialogOpen(false)
      setServerCapacity(null)
      setConfirmedCapacityKey(null)
      await fetchFullCommission({ preserveDirty: false, showSkeleton: false })
      toast({
        description: `Proposal v${sent.version} berhasil dikirim ke klien dan berlaku selama ${commission.draft.validityHours} jam.`,
        title: `Proposal v${sent.version} terkirim`,
        variant: 'success',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && error.status === 401) {
        setApproveDialogOpen(false)
        await refreshWorkspace()
        return
      }
      if (
        isApiError(error) &&
        error.status === 409 &&
        error.code === 'capacity_confirmation_required' &&
        error.capacity
      ) {
        setServerCapacity(error.capacity)
        setConfirmedCapacityKey(null)
        setApproveDialogError(null)
        return
      }
      const normalized = normalizeApiError(error, 'proposal')
      setApproveDialogError({
        code: normalized.code,
        message: normalized.message,
        title: normalized.title,
      })
    } finally {
      actionLockRef.current = false
      if (mountedRef.current) {
        setBusyAction(null)
      }
    }
  }

  const pageTitle = commission
    ? `${commission.brief.clientName} · ${commission.serviceTitle}`
    : 'Detail Komisi'

  return (
    <WorkspaceFrame
      activeSection="inbox"
      pageDescription="Tinjau brief asli, log aktivitas agen, bandingkan rekomendasi AI dengan Draf, dan otorisasi pengiriman Proposal."
      pageTitle={pageTitle}
      headerActions={
        <CommissionHeaderActions
          isBusy={isBusy}
          isDirty={isDirty}
          isOpenCommission={isOpenCommission}
          projectId={commission?.projectId}
          onApproveClick={handleOpenApproveDialog}
          onCloseClick={() => setCloseConfirmOpen(true)}
        />
      }
    >
      {loadState.status === 'loading' ? (
        <div aria-busy="true" className="space-y-4" role="status">
          <span className="sr-only">Memuat detail komisi…</span>
          <SkeletonCard />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        </div>
      ) : loadState.status === 'error' ? (
        <ErrorState
          description={loadState.message}
          errorCode={loadState.code}
          title={loadState.title}
          onRetry={() => {
            setLoadState({ status: 'loading' })
            void fetchFullCommission({ preserveDirty: false, showSkeleton: true })
          }}
        />
      ) : (
        <div className="space-y-6">
          <div className="border-border-subtle bg-surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <CommissionStatusBadge status={loadState.commission.status} />
              <AgentStatusBadge
                invalidated={analysis?.invalidated ?? loadState.commission.analysis.invalidated}
                status={analysis?.status ?? loadState.commission.analysis.status}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isOpenCommission && isDirty ? (
                <span className="text-feedback-warning-fg text-xs font-medium">
                  Simpan Draf sebelum mengirim Proposal
                </span>
              ) : null}
              <Button
                disabled={isBusy}
                size="sm"
                variant="ghost"
                onClick={() =>
                  void fetchFullCommission({ preserveDirty: false, showSkeleton: false })
                }
                leftIcon={
                  <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                }
              >
                Segarkan
              </Button>
            </div>
          </div>

          {actionBannerError ? (
            <Alert
              description={actionBannerError.message}
              title={actionBannerError.title}
              variant="danger"
              onDismiss={() => setActionBannerError(null)}
            />
          ) : null}

          <ProposalHoldSummaryCard
            agreement={loadState.commission.agreement}
            commissionStatus={loadState.commission.status}
            hold={loadState.commission.hold}
            projectId={loadState.commission.projectId}
            proposalVersions={loadState.commission.proposalVersions}
          />

          <AgentActivityPanel
            analysis={analysis}
            applyingCandidate={busyAction === 'apply'}
            busy={isBusy}
            candidateDismissed={candidateDismissed}
            canRerun={canRerun}
            hasExistingDraft={Boolean(loadState.commission.draft)}
            isPolling={shouldPoll}
            pollingError={pollingError}
            rerunning={busyAction === 'rerun'}
            onApplyCandidate={() => void handleApplyCandidate()}
            onKeepCurrentDraft={() => setCandidateDismissed(true)}
            onRerunClick={handleRerunClick}
            onRetryPolling={() => void handleRetryAnalysis()}
          />

          <CommissionDraftWorkspace
            busy={isBusy}
            draft={loadState.commission.draft}
            editorRevision={draftEditorRevision}
            fieldErrors={fieldErrors}
            form={draftForm}
            formError={draftFormError}
            isDirty={isDirty}
            readOnly={!isOpenCommission}
            saving={busyAction === 'save'}
            snapshot={loadState.commission.draft?.aiSnapshot}
            workspaceCurrency={workspace.currency}
            onDismissFormError={() => setDraftFormError(null)}
            onFieldErrorsChange={setFieldErrors}
            onFormChange={setDraftForm}
            onReloadCommission={() => void handleReloadCommissionAndWorkspace()}
            onSave={() => void handleSaveDraft()}
          />

          <CommissionBriefCard
            api={api}
            brief={loadState.commission.brief}
            busy={isBusy}
            canBypassClarification={canBypassClarification}
            clarification={loadState.commission.clarification}
            commissionId={loadState.commission.id}
            onBypassClarificationClick={() => setBypassConfirmOpen(true)}
            onDownloadFile={onDownloadFile}
            onUnauthorized={refreshWorkspace}
          />
        </div>
      )}

      <ConfirmDialog
        cancelLabel="Batal"
        confirmLabel="Jalankan analisis ulang"
        confirmVariant="primary"
        description="Draf Anda sudah memiliki suntingan manual atau perubahan belum disimpan. Analisis ulang akan berjalan di latar belakang tanpa menimpa Draf Anda, dan hasilnya akan ditawarkan sebagai kandidat terpisah untuk diterapkan secara eksplisit."
        loading={busyAction === 'rerun'}
        open={rerunConfirmOpen}
        title="Jalankan analisis ulang?"
        onClose={() => setRerunConfirmOpen(false)}
        onConfirm={() => void executeRerunAnalysis()}
      />

      <ConfirmDialog
        cancelLabel="Batal"
        confirmLabel="Ya, lewati klarifikasi"
        confirmVariant="primary"
        description="Melewati klarifikasi menandai pertanyaan klien sebagai Dilewati sehingga klien tidak lagi diminta menjawabnya. Anda tetap dapat menyusun Draf dan mengirim Proposal secara manual kapan saja."
        loading={busyAction === 'bypass'}
        open={bypassConfirmOpen}
        title="Lewati klarifikasi yang tertunda?"
        onClose={() => setBypassConfirmOpen(false)}
        onConfirm={() => void handleConfirmBypassClarification()}
      />

      <ConfirmDialog
        cancelLabel="Batal"
        confirmLabel="Ya, tutup komisi"
        confirmVariant="danger"
        description="Menutup komisi akan mengubah status menjadi Ditutup, membatalkan Versi Proposal yang masih berlaku, melepas slot Hold aktif, dan menghentikan pembaruan otomatis dari analisis agen. Riwayat tetap disimpan untuk audit."
        loading={busyAction === 'close'}
        open={closeConfirmOpen}
        title="Tolak permintaan dan tutup komisi?"
        onClose={() => setCloseConfirmOpen(false)}
        onConfirm={() => void handleConfirmCloseCommission()}
      />

      <ApproveSendDialog
        capacityWarning={capacityWarning}
        confirmOverCapacity={confirmOverCapacity}
        draft={commission?.draft}
        error={approveDialogError}
        loading={busyAction === 'approve'}
        open={approveDialogOpen}
        onClose={() => {
          setApproveDialogOpen(false)
          setApproveDialogError(null)
        }}
        onConfirmOverCapacityChange={checked =>
          setConfirmedCapacityKey(checked ? capacityWarningKey : null)
        }
        onReloadCommission={() => {
          setApproveDialogOpen(false)
          void handleReloadCommissionAndWorkspace()
        }}
        onSubmit={() => void handleConfirmApproveAndSend()}
      />
    </WorkspaceFrame>
  )
}
