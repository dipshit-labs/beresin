'use client'

import type {
  ApiTransport,
  EditableProjectStatus,
  Project,
  ProjectStatus,
  ProjectTrackerEntry,
} from '@/lib/api'

import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Columns3,
  FileCheck2,
  ListChecks,
  PackageCheck,
  RefreshCw,
  Repeat,
  Scale,
} from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  ProjectStatusBadge,
  Select,
  SkeletonCard,
  Tabs,
  TabsList,
  TabsTrigger,
  useToast,
} from '@/components/ui'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { formatDateId } from '@/lib/format'

import { useWorkspace } from '../workspace-context'
import { WorkspaceFrame } from '../workspace-frame'
import {
  EDITABLE_PROJECT_STATUS_OPTIONS,
  getMilestoneProgress,
  getPendingChangeOffer,
  getPendingReviewsCount,
  hasPendingFinalDelivery,
  isAbortError,
  PROJECT_BOARD_COLUMNS,
} from './project-helpers'

export interface ProjectTrackerBoardViewProps {
  readonly api?: ApiTransport
}

interface BoardProjectItem {
  readonly detail?: Project
  readonly entry: ProjectTrackerEntry
}

type BoardLoadState =
  | { readonly status: 'loading' }
  | {
      readonly code: string
      readonly message: string
      readonly status: 'error'
      readonly title: string
    }
  | { readonly items: readonly BoardProjectItem[]; readonly status: 'ready' }

function ProjectAttentionBadges({ detail }: { readonly detail: Project }) {
  const pendingReviews = getPendingReviewsCount(detail)
  const pendingChangeOffer = getPendingChangeOffer(detail)
  const pendingDelivery = hasPendingFinalDelivery(detail)

  if (
    pendingReviews === 0 &&
    !pendingChangeOffer &&
    !pendingDelivery &&
    !detail.revisionLimitReached
  ) {
    return null
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {pendingDelivery ? (
        <span className="border-feedback-info-border bg-feedback-info-bg text-feedback-info-fg inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium">
          <PackageCheck aria-hidden="true" className="size-3 shrink-0" strokeWidth={2} />
          <span>Menunggu penerimaan akhir</span>
        </span>
      ) : null}

      {pendingReviews > 0 ? (
        <span className="border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium">
          <FileCheck2 aria-hidden="true" className="size-3 shrink-0" strokeWidth={2} />
          <span>Tinjauan formal menunggu</span>
        </span>
      ) : null}

      {pendingChangeOffer ? (
        <span className="border-brand-primary-border bg-brand-primary-soft text-brand-primary inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium">
          <Scale aria-hidden="true" className="size-3 shrink-0" strokeWidth={2} />
          <span>Penawaran perubahan aktif</span>
        </span>
      ) : null}

      {detail.revisionLimitReached && detail.status !== 'Completed' ? (
        <span className="border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium">
          <AlertTriangle aria-hidden="true" className="size-3 shrink-0" strokeWidth={2} />
          <span>Batas revisi tercapai</span>
        </span>
      ) : null}
    </div>
  )
}

function ProjectBoardCard({
  item,
  onStatusChange,
  updating,
}: {
  readonly item: BoardProjectItem
  readonly updating: boolean
  readonly onStatusChange: (projectId: string, nextStatus: EditableProjectStatus) => void
}) {
  const { detail, entry } = item
  const activeDeliveryDate = detail?.currentTerms.deliveryDate ?? entry.deliveryDate
  const milestoneProgress = detail ? getMilestoneProgress(detail) : null
  const isCompleted = entry.status === 'Completed'
  const lockedByFinalDelivery = detail ? hasPendingFinalDelivery(detail) : false
  const canChangeStatus = !isCompleted && !lockedByFinalDelivery

  return (
    <Card className="hover:border-border-strong transition-colors" padding="md">
      <CardContent className="space-y-3">
        <div className="space-y-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-ink-primary min-w-0 text-sm font-semibold tracking-tight text-pretty">
              {entry.clientName}
            </h3>
          </div>
          <p className="text-ink-secondary text-xs leading-relaxed text-pretty">
            {entry.serviceTitle}
          </p>
        </div>

        {detail ? <ProjectAttentionBadges detail={detail} /> : null}

        <dl className="border-border-subtle space-y-1.5 border-y py-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-ink-muted flex items-center gap-1">
              <Calendar aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Tenggat</span>
            </dt>
            <dd className="text-ink-primary text-end font-medium">
              {activeDeliveryDate
                ? formatDateId(activeDeliveryDate, { style: 'medium' })
                : 'Tanggal fleksibel'}
            </dd>
          </div>

          {detail ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-ink-muted">Nilai aktif</dt>
                <dd className="text-ink-primary font-semibold tabular-nums">
                  {formatMoneyAmount(detail.currentTerms.amount, detail.currentTerms.currency)}
                </dd>
              </div>

              {milestoneProgress ? (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-ink-muted flex items-center gap-1">
                    <ListChecks
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                      strokeWidth={1.75}
                    />
                    <span>Milestone</span>
                  </dt>
                  <dd className="text-ink-primary font-medium tabular-nums">
                    {milestoneProgress.done}/{milestoneProgress.total} selesai
                  </dd>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-2">
                <dt className="text-ink-muted flex items-center gap-1">
                  <Repeat aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Revisi</span>
                </dt>
                <dd
                  className={
                    detail.revisionLimitReached
                      ? 'text-feedback-warning-fg font-semibold tabular-nums'
                      : 'text-ink-primary font-medium tabular-nums'
                  }
                >
                  {detail.usedRevisions}/{detail.currentTerms.includedRevisions}
                </dd>
              </div>
            </>
          ) : null}
        </dl>

        <div className="space-y-2.5">
          {canChangeStatus ? (
            <Select
              aria-describedby={undefined}
              disabled={updating}
              label={`Status proyek ${entry.clientName}`}
              options={EDITABLE_PROJECT_STATUS_OPTIONS}
              value={entry.status}
              onValueChange={next => {
                if (
                  next &&
                  next !== entry.status &&
                  (next === 'To Do' || next === 'In Progress' || next === 'In Review')
                ) {
                  onStatusChange(entry.id, next)
                }
              }}
            />
          ) : (
            <p className="text-ink-muted text-[11px] leading-relaxed">
              {isCompleted
                ? 'Proyek selesai setelah klien menerima penyerahan akhir.'
                : 'Status terkunci Dalam peninjauan hingga klien menerima penyerahan akhir.'}
            </p>
          )}

          <Link
            aria-label={`Buka detail proyek ${entry.clientName} — ${entry.serviceTitle}`}
            className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
            href={`/workspace/projects/${entry.id}`}
          >
            <span>Buka detail proyek</span>
            <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
          </Link>
        </div>
      </CardContent>
    </Card>
  )
}

function BoardColumnSection({
  columnStatus,
  idPrefix,
  items,
  onStatusChange,
  updatingProjectIds,
}: {
  readonly columnStatus: ProjectStatus
  readonly idPrefix?: string
  readonly items: readonly BoardProjectItem[]
  readonly updatingProjectIds: ReadonlySet<string>
  readonly onStatusChange: (projectId: string, nextStatus: EditableProjectStatus) => void
}) {
  const regionLabel = idPrefix ? `${idPrefix} ${columnStatus}` : `Kolom ${columnStatus}`
  return (
    <section
      aria-label={regionLabel}
      className="border-border-subtle bg-surface-subtle/50 flex min-w-0 flex-col gap-3 rounded-2xl border p-3.5"
    >
      <div className="flex items-center justify-between gap-2 px-0.5">
        <ProjectStatusBadge size="sm" status={columnStatus} />
        <span className="border-border-subtle bg-surface-card text-ink-secondary inline-flex min-w-6 items-center justify-center rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums">
          {items.length}
        </span>
      </div>

      {items.length === 0 ? (
        <div className="border-border-subtle bg-surface-card/70 text-ink-muted rounded-xl border border-dashed px-3 py-6 text-center text-xs">
          Tidak ada proyek di kolom ini.
        </div>
      ) : (
        <ul aria-label={`Daftar proyek ${columnStatus}`} className="flex flex-col gap-3">
          {items.map(item => (
            <li key={item.entry.id}>
              <ProjectBoardCard
                item={item}
                updating={updatingProjectIds.has(item.entry.id)}
                onStatusChange={onStatusChange}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function ProjectTrackerBoardView({ api: apiProp }: ProjectTrackerBoardViewProps) {
  const { api: workspaceApi, refreshWorkspace } = useWorkspace()
  const { toast } = useToast()
  const api = apiProp ?? workspaceApi

  const [state, setState] = useState<BoardLoadState>({ status: 'loading' })
  const [refreshing, setRefreshing] = useState(false)
  const [reloadCount, setReloadCount] = useState(0)
  const [mobileColumn, setMobileColumn] = useState<ProjectStatus>('In Progress')
  const [updatingProjectIds, setUpdatingProjectIds] = useState<ReadonlySet<string>>(() => new Set())
  const [actionError, setActionError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)

  const mountedRef = useRef(true)
  const requestVersionRef = useRef(0)
  const completedBoardVersionRef = useRef(0)
  const abortControllerRef = useRef<AbortController | null>(null)
  const updatingProjectIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortControllerRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let unauthorizedHandled = false
    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller
    requestVersionRef.current += 1
    const currentVersion = requestVersionRef.current

    async function enrichCard(entryId: string) {
      try {
        const detail = await api.getDesignerProject(entryId, { signal: controller.signal })
        if (cancelled || !mountedRef.current || currentVersion !== requestVersionRef.current) {
          return
        }
        setState(prev => {
          if (prev.status !== 'ready') {
            return prev
          }
          return {
            status: 'ready',
            items: prev.items.map(item =>
              item.entry.id === entryId
                ? {
                    detail,
                    entry: {
                      ...item.entry,
                      deliveryDate: detail.currentTerms.deliveryDate,
                      status: detail.status,
                    },
                  }
                : item,
            ),
          }
        })
      } catch (detailError) {
        if (
          cancelled ||
          isAbortError(detailError) ||
          !mountedRef.current ||
          currentVersion !== requestVersionRef.current
        ) {
          return
        }
        if (isApiError(detailError) && detailError.status === 401 && !unauthorizedHandled) {
          unauthorizedHandled = true
          controller.abort()
          const normalized = normalizeApiError(detailError, 'project')
          setRefreshing(false)
          setState({
            code: normalized.code,
            message: normalized.message,
            status: 'error',
            title: normalized.title,
          })
          await refreshWorkspace()
        }
        // Non-401 per-card failures degrade gracefully to list-only entry
      }
    }

    async function loadBoard() {
      try {
        const tracker = await api.listDesignerProjects({ signal: controller.signal })
        if (cancelled || !mountedRef.current || currentVersion !== requestVersionRef.current) {
          return
        }

        completedBoardVersionRef.current += 1
        setState({
          items: tracker.projects.map(entry => ({ entry })),
          status: 'ready',
        })
        setRefreshing(false)

        for (const entry of tracker.projects) {
          void enrichCard(entry.id)
        }
      } catch (error) {
        if (
          cancelled ||
          isAbortError(error) ||
          !mountedRef.current ||
          currentVersion !== requestVersionRef.current
        ) {
          return
        }
        const normalized = normalizeApiError(error, 'project')
        setState({
          code: normalized.code,
          message: normalized.message,
          status: 'error',
          title: normalized.title,
        })
        if (isApiError(error) && error.status === 401) {
          await refreshWorkspace()
        }
      } finally {
        if (!cancelled && mountedRef.current && currentVersion === requestVersionRef.current) {
          setRefreshing(false)
        }
      }
    }

    void loadBoard()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [api, refreshWorkspace, reloadCount])

  const handleStatusChange = useCallback(
    async (projectId: string, nextStatus: EditableProjectStatus) => {
      if (updatingProjectIdsRef.current.has(projectId)) {
        return
      }
      updatingProjectIdsRef.current.add(projectId)
      setActionError(null)
      setUpdatingProjectIds(new Set(updatingProjectIdsRef.current))

      const startedBoardVersion = completedBoardVersionRef.current

      try {
        const updatedProject = await api.updateProjectStatus(projectId, { status: nextStatus })
        if (!mountedRef.current) {
          return
        }
        if (completedBoardVersionRef.current > startedBoardVersion) {
          // A newer full board reload already completed while this PATCH was in flight; avoid
          // replacing newer terms/badges with an older PATCH payload and revalidate cleanly.
          setReloadCount(count => count + 1)
          toast({
            description: `Status proyek berhasil dipindahkan ke ${nextStatus}.`,
            title: 'Status proyek diperbarui',
            variant: 'success',
          })
          return
        }
        requestVersionRef.current += 1
        abortControllerRef.current?.abort()
        setRefreshing(false)
        setState(prev => {
          if (prev.status !== 'ready') {
            return prev
          }
          return {
            status: 'ready',
            items: prev.items.map(item =>
              item.entry.id === projectId
                ? {
                    detail: updatedProject,
                    entry: {
                      ...item.entry,
                      deliveryDate: updatedProject.currentTerms.deliveryDate,
                      status: updatedProject.status,
                    },
                  }
                : item,
            ),
          }
        })
        toast({
          description: `Status proyek berhasil dipindahkan ke ${nextStatus}.`,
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
        setActionError({ message: normalized.message, title: normalized.title })
      } finally {
        updatingProjectIdsRef.current.delete(projectId)
        if (mountedRef.current) {
          setUpdatingProjectIds(new Set(updatingProjectIdsRef.current))
        }
      }
    },
    [api, refreshWorkspace, toast],
  )

  const groupedByColumn = useMemo(() => {
    const map: Record<ProjectStatus, BoardProjectItem[]> = {
      Completed: [],
      'In Progress': [],
      'In Review': [],
      'To Do': [],
    }
    if (state.status !== 'ready') {
      return map
    }
    for (const item of state.items) {
      map[item.entry.status].push(item)
    }
    return map
  }, [state])

  return (
    <WorkspaceFrame
      activeSection="projects"
      pageDescription="Pantau seluruh proyek pasca-Kesepakatan dalam empat tahap tetap: Belum dimulai, Sedang dikerjakan, Dalam peninjauan, hingga Selesai."
      pageTitle="Pelacak Proyek"
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <Link
            className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
            href="/workspace/inbox"
          >
            <span>Lihat Kotak Masuk</span>
          </Link>
          <Button
            disabled={state.status === 'loading'}
            loading={refreshing}
            size="sm"
            variant="outline"
            onClick={() => {
              setRefreshing(true)
              setActionError(null)
              setReloadCount(count => count + 1)
            }}
            leftIcon={
              <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            }
          >
            Muat ulang
          </Button>
        </div>
      }
    >
      {actionError ? (
        <Alert
          description={actionError.message}
          title={actionError.title}
          variant="danger"
          onDismiss={() => setActionError(null)}
        />
      ) : null}

      {state.status === 'loading' ? (
        <div
          aria-busy="true"
          className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4"
          role="status"
        >
          <span className="sr-only">Memuat papan pelacak proyek…</span>
          <SkeletonCard />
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
      ) : state.items.length === 0 ? (
        <EmptyState
          description="Proyek otomatis muncul di kolom Belum dimulai segera setelah klien menyetujui Versi Proposal dari Kotak Masuk Anda."
          icon={<Columns3 aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
          title="Belum ada proyek aktif maupun selesai"
          action={
            <Link
              className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
              href="/workspace/inbox"
            >
              <span>Buka Kotak Masuk</span>
              <ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            </Link>
          }
        />
      ) : (
        <div className="space-y-5">
          {/* Mobile column switcher (< lg) */}
          <div className="space-y-4 lg:hidden">
            <Tabs
              value={mobileColumn}
              onValueChange={next => setMobileColumn(next as ProjectStatus)}
            >
              <TabsList aria-label="Pilih kolom status proyek">
                {PROJECT_BOARD_COLUMNS.map(column => (
                  <TabsTrigger
                    key={column.status}
                    value={column.status}
                    badge={
                      <span className="text-ink-muted font-mono text-[11px] tabular-nums">
                        {groupedByColumn[column.status].length}
                      </span>
                    }
                  >
                    {column.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            <BoardColumnSection
              columnStatus={mobileColumn}
              idPrefix="Tampilan seluler kolom"
              items={groupedByColumn[mobileColumn]}
              updatingProjectIds={updatingProjectIds}
              onStatusChange={(projectId, nextStatus) =>
                void handleStatusChange(projectId, nextStatus)
              }
            />
          </div>

          {/* Desktop 4 fixed columns (>= lg) */}
          <div className="hidden grid-cols-2 gap-4 lg:grid xl:grid-cols-4">
            {PROJECT_BOARD_COLUMNS.map(column => (
              <BoardColumnSection
                key={column.status}
                columnStatus={column.status}
                items={groupedByColumn[column.status]}
                updatingProjectIds={updatingProjectIds}
                onStatusChange={(projectId, nextStatus) =>
                  void handleStatusChange(projectId, nextStatus)
                }
              />
            ))}
          </div>
        </div>
      )}
    </WorkspaceFrame>
  )
}
