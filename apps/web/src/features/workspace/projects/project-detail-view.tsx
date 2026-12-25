'use client'

import type {
  ApiTransport,
  ChangeOffer,
  CommissionStatus,
  DesignerCommission,
  EditableProjectStatus,
  MilestoneStatus,
  Project,
  Review,
  WorkVersion,
  WorkVersionComment,
} from '@/lib/api'

import {
  ArrowLeft,
  Calendar,
  FileText,
  ListChecks,
  RefreshCw,
  Repeat,
  ShieldCheck,
} from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CommissionStatusBadge,
  ErrorState,
  ProjectStatusBadge,
  Select,
  SkeletonCard,
  useToast,
} from '@/components/ui'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { formatDateId } from '@/lib/format'

import { useWorkspace } from '../workspace-context'
import { WorkspaceFrame } from '../workspace-frame'
import { ProjectChangeOffersSection } from './project-change-offers-section'
import { ProjectFinalDeliverySection } from './project-final-delivery-section'
import {
  EDITABLE_PROJECT_STATUS_OPTIONS,
  hasPendingFinalDelivery,
  isAbortError,
  MILESTONE_STATUS_OPTIONS,
} from './project-helpers'
import { ProjectWorkVersionsSection } from './project-work-versions-section'

export interface ProjectDetailViewProps {
  readonly api?: ApiTransport
  readonly onDownloadFile?: (url: string, fileName: string) => void
  readonly projectId: string
}

type ProjectLoadState =
  | { readonly status: 'loading' }
  | {
      readonly code: string
      readonly message: string
      readonly status: 'error'
      readonly title: string
    }
  | {
      readonly commission?: DesignerCommission
      readonly project: Project
      readonly status: 'ready'
    }

function ActiveTermsCard({
  commission,
  project,
}: {
  readonly commission?: DesignerCommission
  readonly project: Project
}) {
  const terms = project.currentTerms
  const usageRightsLabel = terms.usageRights === 'Commercial' ? 'Komersial' : 'Pribadi'

  return (
    <Card padding="lg" variant="elevated">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileText
              aria-hidden="true"
              className="text-brand-primary size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Ketentuan Aktif Proyek</CardTitle>
          </div>
          {commission ? (
            <span className="text-ink-muted text-xs">
              Klien: <strong className="text-ink-primary">{commission.brief.clientName}</strong>
            </span>
          ) : null}
        </div>
        <CardDescription>
          Mencerminkan Kesepakatan awal beserta Penawaran Perubahan yang sudah disetujui klien.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {project.revisionLimitReached && project.status !== 'Completed' ? (
          <Alert
            description="Jumlah permintaan perubahan formal sudah mencapai batas revisi termasuk. Anda tetap dapat memproses revisi goodwill, atau kirim Penawaran Perubahan untuk menyepakati biaya/jadwal tambahan."
            title={`Kuota revisi termasuk tercapai (${project.usedRevisions}/${terms.includedRevisions})`}
            variant="warning"
          />
        ) : null}

        <dl className="border-border-subtle bg-surface-subtle/50 grid grid-cols-1 gap-4 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-ink-muted text-xs">Harga aktif</dt>
            <dd className="text-ink-primary mt-0.5 text-lg font-semibold tabular-nums">
              {formatMoneyAmount(terms.amount, terms.currency)}
            </dd>
            <dd className="text-ink-muted font-mono text-[11px]">{terms.currency}</dd>
          </div>

          <div>
            <dt className="text-ink-muted flex items-center gap-1 text-xs">
              <Calendar aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Tenggat pengiriman</span>
            </dt>
            <dd className="text-ink-primary mt-0.5 text-sm font-semibold">
              {terms.deliveryDate ? formatDateId(terms.deliveryDate) : 'Tanggal fleksibel'}
            </dd>
            {terms.startDate ? (
              <dd className="text-ink-muted text-xs">
                Mulai {formatDateId(terms.startDate, { style: 'medium' })}
              </dd>
            ) : null}
          </div>

          <div>
            <dt className="text-ink-muted flex items-center gap-1 text-xs">
              <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Hak penggunaan</span>
            </dt>
            <dd className="text-ink-primary mt-0.5 text-sm font-semibold">{usageRightsLabel}</dd>
            {terms.usageRightsTerms ? (
              <dd className="text-ink-muted line-clamp-2 text-xs">{terms.usageRightsTerms}</dd>
            ) : null}
          </div>

          <div>
            <dt className="text-ink-muted flex items-center gap-1 text-xs">
              <Repeat aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Revisi terpakai</span>
            </dt>
            <dd
              className={
                project.revisionLimitReached
                  ? 'text-feedback-warning-fg mt-0.5 text-lg font-semibold tabular-nums'
                  : 'text-ink-primary mt-0.5 text-lg font-semibold tabular-nums'
              }
            >
              {project.usedRevisions}/{terms.includedRevisions}
            </dd>
            {terms.extraRevisionPrice !== undefined ? (
              <dd className="text-ink-muted text-xs tabular-nums">
                Tambahan: {formatMoneyAmount(terms.extraRevisionPrice, terms.currency)}/revisi
              </dd>
            ) : null}
          </div>
        </dl>

        <div className="space-y-1.5">
          <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
            Ruang Lingkup Aktif
          </h3>
          <p className="text-ink-secondary text-sm leading-relaxed text-pretty whitespace-pre-line">
            {terms.scope}
          </p>
        </div>

        {terms.deliverables.length > 0 ? (
          <div className="space-y-1.5">
            <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
              Hasil Akhir (Deliverables)
            </h3>
            <ul className="text-ink-secondary list-disc space-y-1 ps-5 text-sm">
              {terms.deliverables.map(item => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

function ProjectMilestonesCard({
  milestoneError,
  onDismissError,
  onMilestoneStatusChange,
  project,
  readOnly,
  savingMilestoneId,
}: {
  readonly milestoneError: { readonly message: string; readonly title: string } | null
  readonly project: Project
  readonly readOnly: boolean
  readonly savingMilestoneId: string | null
  readonly onDismissError: () => void
  readonly onMilestoneStatusChange: (milestoneId: string, nextStatus: MilestoneStatus) => void
}) {
  const doneCount = project.milestones.filter(item => item.status === 'Done').length

  return (
    <Card padding="lg">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ListChecks
              aria-hidden="true"
              className="text-brand-primary size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Tahapan Proyek (Milestones)</CardTitle>
          </div>
          <span className="text-ink-muted font-mono text-xs tabular-nums">
            {doneCount}/{project.milestones.length} selesai
          </span>
        </div>
        <CardDescription>
          Perbarui progres tiap tahap untuk membantu klien memantau pekerjaan. Menyelesaikan semua
          milestone tidak otomatis menandai proyek Selesai.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {milestoneError ? (
          <Alert
            description={milestoneError.message}
            title={milestoneError.title}
            variant="danger"
            onDismiss={onDismissError}
          />
        ) : null}

        {project.milestones.length === 0 ? (
          <p className="text-ink-muted text-sm">Belum ada milestone pada proyek ini.</p>
        ) : (
          <ol aria-label="Daftar tahapan proyek" className="space-y-2.5">
            {project.milestones.map((milestone, index) => (
              <li
                key={milestone.id}
                className="border-border-subtle bg-surface-subtle/40 flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-ink-primary text-sm font-medium">
                    {index + 1}. {milestone.label}
                  </p>
                </div>

                <div className="w-full shrink-0 sm:w-52">
                  <Select
                    aria-describedby={undefined}
                    disabled={readOnly || savingMilestoneId !== null}
                    label={`Status milestone ${milestone.label}`}
                    options={MILESTONE_STATUS_OPTIONS}
                    value={milestone.status}
                    onValueChange={next => {
                      if (
                        next &&
                        next !== milestone.status &&
                        (next === 'Pending' || next === 'In Progress' || next === 'Done')
                      ) {
                        onMilestoneStatusChange(milestone.id, next)
                      }
                    }}
                  />
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}

async function fetchOptionalCommission(
  api: ApiTransport,
  commissionId: string,
  signal: AbortSignal,
): Promise<
  | { readonly kind: 'aborted' }
  | { readonly commission?: DesignerCommission; readonly kind: 'ok' }
  | { readonly error: unknown; readonly kind: 'unauthorized' }
> {
  try {
    const commission = await api.getDesignerCommission(commissionId, { signal })
    return { commission, kind: 'ok' }
  } catch (error) {
    if (isAbortError(error)) {
      return { kind: 'aborted' }
    }
    if (isApiError(error) && error.status === 401) {
      return { error, kind: 'unauthorized' }
    }
    return { kind: 'ok' }
  }
}

function ProjectStatusBar({
  commissionStatus,
  onStatusChange,
  project,
  updatingStatus,
}: {
  readonly commissionStatus: CommissionStatus
  readonly project: Project
  readonly updatingStatus: boolean
  readonly onStatusChange: (nextStatus: EditableProjectStatus) => void
}) {
  const lockedByDelivery = hasPendingFinalDelivery(project)
  const hint = lockedByDelivery
    ? 'Terkunci Dalam peninjauan hingga klien menerima penyerahan akhir.'
    : 'Status Selesai ditetapkan otomatis saat klien menerima hasil akhir.'

  return (
    <div className="border-border-subtle bg-surface-card flex flex-col gap-4 rounded-2xl border p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        <ProjectStatusBadge showCategory status={project.status} />
        <CommissionStatusBadge status={commissionStatus} />
      </div>

      {project.status !== 'Completed' ? (
        <div className="w-full sm:w-64">
          <Select
            aria-describedby={undefined}
            disabled={updatingStatus || lockedByDelivery}
            hint={hint}
            label="Ubah status kolom proyek"
            options={EDITABLE_PROJECT_STATUS_OPTIONS}
            value={project.status}
            onValueChange={next => {
              if (
                next &&
                next !== project.status &&
                (next === 'To Do' || next === 'In Progress' || next === 'In Review')
              ) {
                onStatusChange(next)
              }
            }}
          />
        </div>
      ) : (
        <p className="text-feedback-success-fg text-xs font-medium">
          Arsip proyek selesai (read-only)
        </p>
      )}
    </div>
  )
}

function appendIfMissingById<T extends { readonly id: string }>(
  items: readonly T[],
  incoming: T,
): readonly T[] {
  if (items.some(existing => existing.id === incoming.id)) {
    return items
  }
  return [...items, incoming]
}

function mergeByIdPreservingPrevious<T extends { readonly id: string }>(
  previous: readonly T[],
  incoming: readonly T[],
): readonly T[] {
  const incomingIds = new Set(incoming.map(item => item.id))
  const missingFromIncoming = previous.filter(item => !incomingIds.has(item.id))
  return missingFromIncoming.length === 0 ? incoming : [...incoming, ...missingFromIncoming]
}

function mergeWorkVersionsPreservingConcurrent(
  previous: readonly WorkVersion[],
  incoming: readonly WorkVersion[],
): readonly WorkVersion[] {
  const prevById = new Map(previous.map(version => [version.id, version]))
  const mergedIncoming = incoming.map(version => {
    const prevVersion = prevById.get(version.id)
    if (!prevVersion) {
      return version
    }
    return {
      ...version,
      comments: mergeByIdPreservingPrevious(prevVersion.comments, version.comments),
      reviews: mergeByIdPreservingPrevious(prevVersion.reviews, version.reviews),
    }
  })
  return mergeByIdPreservingPrevious(previous, mergedIncoming)
}

function mergeConcurrentProjectResponse(
  previous: Project,
  incoming: Project,
  milestoneOverrides: ReadonlyMap<string, MilestoneStatus>,
): Project {
  const milestones = incoming.milestones.map(milestone => {
    const override = milestoneOverrides.get(milestone.id)
    return override ? { ...milestone, status: override } : milestone
  })

  return {
    ...incoming,
    changeOffers: mergeByIdPreservingPrevious(previous.changeOffers, incoming.changeOffers),
    milestones,
    workVersions: mergeWorkVersionsPreservingConcurrent(
      previous.workVersions,
      incoming.workVersions,
    ),
  }
}

export function ProjectDetailView({
  api: apiProp,
  onDownloadFile,
  projectId,
}: ProjectDetailViewProps) {
  const { api: workspaceApi, refreshWorkspace } = useWorkspace()
  const { toast } = useToast()
  const api = apiProp ?? workspaceApi

  const [state, setState] = useState<ProjectLoadState>({ status: 'loading' })
  const [refreshing, setRefreshing] = useState(false)
  const [reloadCount, setReloadCount] = useState(0)
  const [updatingStatus, setUpdatingStatus] = useState(false)
  const [statusError, setStatusError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [savingMilestoneId, setSavingMilestoneId] = useState<string | null>(null)
  const [milestoneError, setMilestoneError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)

  const mountedRef = useRef(true)
  const requestVersionRef = useRef(0)
  const abortControllerRef = useRef<AbortController | null>(null)
  const acknowledgedMilestonesRef = useRef<Map<string, MilestoneStatus>>(new Map())

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortControllerRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller
    requestVersionRef.current += 1
    const currentVersion = requestVersionRef.current

    async function loadProject() {
      try {
        const project = await api.getDesignerProject(projectId, { signal: controller.signal })
        if (cancelled || !mountedRef.current || currentVersion !== requestVersionRef.current) {
          return
        }

        const commissionResult = await fetchOptionalCommission(
          api,
          project.commissionId,
          controller.signal,
        )
        if (commissionResult.kind === 'unauthorized') {
          throw commissionResult.error
        }
        if (
          commissionResult.kind === 'aborted' ||
          cancelled ||
          !mountedRef.current ||
          currentVersion !== requestVersionRef.current
        ) {
          return
        }
        acknowledgedMilestonesRef.current.clear()
        setState({ commission: commissionResult.commission, project, status: 'ready' })
      } catch (error) {
        if (
          cancelled ||
          isAbortError(error) ||
          !mountedRef.current ||
          currentVersion !== requestVersionRef.current
        ) {
          return
        }
        if (isApiError(error) && error.status === 401) {
          await refreshWorkspace()
          if (cancelled || !mountedRef.current || currentVersion !== requestVersionRef.current) {
            return
          }
        }
        const normalized = normalizeApiError(error, 'project')
        setState({
          code: normalized.code,
          message: normalized.message,
          status: 'error',
          title: normalized.title,
        })
      } finally {
        if (!cancelled && mountedRef.current && currentVersion === requestVersionRef.current) {
          setRefreshing(false)
        }
      }
    }

    void loadProject()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [api, projectId, refreshWorkspace, reloadCount])

  const invalidateInFlightReload = useCallback(() => {
    requestVersionRef.current += 1
    abortControllerRef.current?.abort()
    setRefreshing(false)
  }, [])

  const triggerReload = useCallback(() => {
    setRefreshing(true)
    setStatusError(null)
    setMilestoneError(null)
    setReloadCount(count => count + 1)
  }, [])

  const handleProjectStatusChange = useCallback(
    async (nextStatus: EditableProjectStatus) => {
      if (updatingStatus || state.status !== 'ready') {
        return
      }
      setStatusError(null)
      setUpdatingStatus(true)

      try {
        const updated = await api.updateProjectStatus(projectId, { status: nextStatus })
        if (!mountedRef.current) {
          return
        }
        invalidateInFlightReload()
        setState(prev =>
          prev.status === 'ready'
            ? {
                ...prev,
                project: mergeConcurrentProjectResponse(
                  prev.project,
                  updated,
                  acknowledgedMilestonesRef.current,
                ),
              }
            : prev,
        )
        toast({
          description: `Status proyek diubah menjadi ${nextStatus}.`,
          title: 'Status proyek diperbarui',
          variant: 'success',
        })
      } catch (error) {
        if (!mountedRef.current) {
          return
        }
        if (isApiError(error) && error.status === 401) {
          await refreshWorkspace()
          if (!mountedRef.current) {
            return
          }
        }
        const normalized = normalizeApiError(error, 'project')
        setStatusError({ message: normalized.message, title: normalized.title })
      } finally {
        if (mountedRef.current) {
          setUpdatingStatus(false)
        }
      }
    },
    [
      api,
      invalidateInFlightReload,
      projectId,
      refreshWorkspace,
      state.status,
      toast,
      updatingStatus,
    ],
  )

  const handleMilestoneStatusChange = useCallback(
    async (milestoneId: string, nextStatus: MilestoneStatus) => {
      if (savingMilestoneId !== null || state.status !== 'ready') {
        return
      }
      setMilestoneError(null)
      setSavingMilestoneId(milestoneId)

      try {
        const updatedMilestone = await api.updateProjectMilestone(projectId, milestoneId, {
          status: nextStatus,
        })
        if (!mountedRef.current) {
          return
        }
        invalidateInFlightReload()
        acknowledgedMilestonesRef.current.set(milestoneId, updatedMilestone.status)
        setState(prev => {
          if (prev.status !== 'ready') {
            return prev
          }
          return {
            ...prev,
            project: {
              ...prev.project,
              milestones: prev.project.milestones.map(item =>
                item.id === milestoneId ? updatedMilestone : item,
              ),
            },
          }
        })
        toast({
          description: `Milestone "${updatedMilestone.label}" diperbarui.`,
          title: 'Milestone disimpan',
          variant: 'success',
        })
      } catch (error) {
        if (!mountedRef.current) {
          return
        }
        if (isApiError(error) && error.status === 401) {
          await refreshWorkspace()
          if (!mountedRef.current) {
            return
          }
        }
        const normalized = normalizeApiError(error, 'project')
        setMilestoneError({ message: normalized.message, title: normalized.title })
      } finally {
        if (mountedRef.current) {
          setSavingMilestoneId(null)
        }
      }
    },
    [
      api,
      invalidateInFlightReload,
      projectId,
      refreshWorkspace,
      savingMilestoneId,
      state.status,
      toast,
    ],
  )

  const handleWorkVersionCreated = useCallback(
    (workVersion: WorkVersion) => {
      invalidateInFlightReload()
      setState(prev =>
        prev.status === 'ready'
          ? {
              ...prev,
              project: {
                ...prev.project,
                workVersions: appendIfMissingById(prev.project.workVersions, workVersion),
              },
            }
          : prev,
      )
    },
    [invalidateInFlightReload],
  )

  const handleCommentAdded = useCallback(
    (workVersionId: string, comment: WorkVersionComment) => {
      invalidateInFlightReload()
      setState(prev =>
        prev.status === 'ready'
          ? {
              ...prev,
              project: {
                ...prev.project,
                workVersions: prev.project.workVersions.map(version =>
                  version.id === workVersionId
                    ? { ...version, comments: appendIfMissingById(version.comments, comment) }
                    : version,
                ),
              },
            }
          : prev,
      )
    },
    [invalidateInFlightReload],
  )

  const handleReviewRequested = useCallback(
    (workVersionId: string, review: Review) => {
      invalidateInFlightReload()
      setState(prev =>
        prev.status === 'ready'
          ? {
              ...prev,
              project: {
                ...prev.project,
                workVersions: prev.project.workVersions.map(version =>
                  version.id === workVersionId
                    ? { ...version, reviews: appendIfMissingById(version.reviews, review) }
                    : version,
                ),
              },
            }
          : prev,
      )
    },
    [invalidateInFlightReload],
  )

  const handleChangeOfferCreated = useCallback(
    (offer: ChangeOffer) => {
      invalidateInFlightReload()
      setState(prev =>
        prev.status === 'ready'
          ? {
              ...prev,
              project: {
                ...prev.project,
                changeOffers: appendIfMissingById(prev.project.changeOffers, offer),
              },
            }
          : prev,
      )
    },
    [invalidateInFlightReload],
  )

  const handleProjectReplaced = useCallback(
    (updatedProject: Project) => {
      invalidateInFlightReload()
      setState(prev =>
        prev.status === 'ready'
          ? {
              ...prev,
              project: mergeConcurrentProjectResponse(
                prev.project,
                updatedProject,
                acknowledgedMilestonesRef.current,
              ),
            }
          : prev,
      )
    },
    [invalidateInFlightReload],
  )

  const readyCommission = state.status === 'ready' ? state.commission : undefined
  const readyProject = state.status === 'ready' ? state.project : undefined
  const commissionStatus: CommissionStatus =
    readyCommission?.status ?? (readyProject?.status === 'Completed' ? 'Completed' : 'Agreed')

  const pageTitle = readyCommission
    ? `${readyCommission.brief.clientName} · ${readyCommission.serviceTitle}`
    : 'Detail Proyek'

  return (
    <WorkspaceFrame
      activeSection="projects"
      pageDescription="Kelola tahapan milestone, unggah versi karya rutin, ajukan tinjauan formal, buat Penawaran Perubahan, hingga kirim penyerahan akhir."
      pageTitle={pageTitle}
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <Link
            className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
            href="/workspace/projects"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Pelacak Proyek</span>
          </Link>

          {readyProject ? (
            <Link
              className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
              href={`/workspace/inbox/${readyProject.commissionId}`}
            >
              <span>Detail Komisi di Inbox</span>
            </Link>
          ) : null}

          <Button
            disabled={state.status === 'loading'}
            loading={refreshing}
            size="sm"
            variant="outline"
            onClick={triggerReload}
            leftIcon={
              <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            }
          >
            Muat ulang
          </Button>
        </div>
      }
    >
      {state.status === 'loading' ? (
        <div aria-busy="true" className="space-y-4" role="status">
          <span className="sr-only">Memuat detail proyek…</span>
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : state.status === 'error' ? (
        <ErrorState
          description={state.message}
          errorCode={state.code}
          title={state.title}
          onRetry={() => {
            setState({ status: 'loading' })
            setReloadCount(count => count + 1)
          }}
        />
      ) : (
        <div className="space-y-6">
          <ProjectStatusBar
            commissionStatus={commissionStatus}
            project={state.project}
            updatingStatus={updatingStatus}
            onStatusChange={nextStatus => void handleProjectStatusChange(nextStatus)}
          />

          {statusError ? (
            <Alert
              description={statusError.message}
              title={statusError.title}
              variant="danger"
              onDismiss={() => setStatusError(null)}
            />
          ) : null}

          {state.project.status === 'Completed' ? (
            <Alert
              description="Klien telah menerima penyerahan akhir secara eksplisit sehingga proyek dan komisi ini berstatus Selesai. Seluruh riwayat versi karya, tinjauan, Penawaran Perubahan, dan berkas tetap dapat diakses sebagai arsip."
              title="Proyek telah selesai"
              variant="success"
            />
          ) : null}

          <ActiveTermsCard commission={state.commission} project={state.project} />

          <ProjectMilestonesCard
            milestoneError={milestoneError}
            project={state.project}
            readOnly={state.project.status === 'Completed'}
            savingMilestoneId={savingMilestoneId}
            onDismissError={() => setMilestoneError(null)}
            onMilestoneStatusChange={(milestoneId, nextStatus) =>
              void handleMilestoneStatusChange(milestoneId, nextStatus)
            }
          />

          <ProjectWorkVersionsSection
            api={api}
            project={state.project}
            readOnly={state.project.status === 'Completed'}
            onCommentAdded={handleCommentAdded}
            onDownloadFile={onDownloadFile}
            onReviewRequested={handleReviewRequested}
            onUnauthorized={refreshWorkspace}
            onWorkVersionCreated={handleWorkVersionCreated}
          />

          <ProjectChangeOffersSection
            api={api}
            project={state.project}
            readOnly={state.project.status === 'Completed'}
            onChangeOfferCreated={handleChangeOfferCreated}
            onReloadProject={triggerReload}
            onUnauthorized={refreshWorkspace}
          />

          <ProjectFinalDeliverySection
            api={api}
            project={state.project}
            onDownloadFile={onDownloadFile}
            onFinalDeliverySubmitted={handleProjectReplaced}
            onUnauthorized={refreshWorkspace}
            readOnly={
              state.project.status === 'Completed' ||
              state.project.finalDelivery?.status === 'Pending'
            }
          />
        </div>
      )}
    </WorkspaceFrame>
  )
}
