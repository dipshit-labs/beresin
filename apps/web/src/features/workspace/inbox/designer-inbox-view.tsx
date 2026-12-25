'use client'

import type { AgentRunStatus, ApiTransport, CommissionStatus, InboxItem } from '@/lib/api'

import {
  ArrowRight,
  Clock,
  Inbox as InboxIcon,
  MessageSquareWarning,
  RefreshCw,
  Search,
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'

import {
  AgentStatusBadge,
  Button,
  Card,
  CardContent,
  CommissionStatusBadge,
  EmptyState,
  ErrorState,
  Select,
  SkeletonCard,
  Tabs,
  TabsList,
  TabsTrigger,
  TextInput,
} from '@/components/ui'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatDateTimeWib } from '@/lib/format'

import { useWorkspace } from '../workspace-context'
import { WorkspaceFrame } from '../workspace-frame'
import { DECLINE_DECISION_LABELS, isAbortError } from './inbox-helpers'

type LifecycleFilter = 'all' | CommissionStatus
type AgentFilter = 'all' | AgentRunStatus

type InboxLoadState =
  | { readonly status: 'loading' }
  | {
      readonly code: string
      readonly message: string
      readonly status: 'error'
      readonly title: string
    }
  | {
      readonly items: readonly InboxItem[]
      readonly projectByCommissionId: Readonly<Record<string, string>>
      readonly status: 'ready'
    }

const AGENT_FILTER_OPTIONS: readonly { readonly label: string; readonly value: AgentFilter }[] = [
  { label: 'Semua status agen', value: 'all' },
  { label: 'Antre analisis (Queued)', value: 'Queued' },
  { label: 'Sedang menganalisis (Running)', value: 'Running' },
  { label: 'Menunggu klarifikasi', value: 'WaitingClarification' },
  { label: 'Analisis selesai', value: 'Completed' },
  { label: 'Analisis gagal', value: 'Failed' },
]

export interface DesignerInboxViewProps {
  readonly api?: ApiTransport
}

function InboxItemRow({
  item,
  projectId,
}: {
  readonly item: InboxItem
  readonly projectId?: string
}) {
  const decline = item.latestProposalDecline?.decline
  const showProjectLink = (item.status === 'Agreed' || item.status === 'Completed') && projectId

  return (
    <Card className="hover:border-border-strong transition-colors" padding="md">
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-ink-primary truncate text-base font-semibold tracking-tight">
              {item.clientName}
            </h2>
            <span aria-hidden="true" className="text-ink-muted text-xs">
              &middot;
            </span>
            <p className="text-ink-secondary truncate text-sm">{item.serviceTitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <CommissionStatusBadge size="sm" status={item.status} />
            <AgentStatusBadge
              invalidated={item.analysis.invalidated}
              size="sm"
              status={item.analysis.status}
            />
          </div>

          {decline ? (
            <div className="border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg flex items-start gap-2 rounded-lg border px-3 py-2 text-xs">
              <MessageSquareWarning
                aria-hidden="true"
                className="text-feedback-warning-icon mt-0.5 size-3.5 shrink-0"
                strokeWidth={1.75}
              />
              <div className="min-w-0 space-y-0.5">
                <p className="font-semibold">{DECLINE_DECISION_LABELS[decline.decision]}</p>
                {decline.note ? (
                  <p className="line-clamp-2 leading-relaxed">{decline.note}</p>
                ) : null}
              </div>
            </div>
          ) : null}

          <p className="text-ink-muted flex items-center gap-1.5 text-xs">
            <Clock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Masuk {formatDateTimeWib(item.submittedAt)}</span>
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:self-center">
          {showProjectLink ? (
            <Link
              aria-label={`Buka proyek ${item.clientName} — ${item.serviceTitle}`}
              className="border-brand-primary-border bg-brand-primary-soft text-brand-primary hover:bg-brand-primary-soft/80 focus-visible:outline-ring-focus inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 sm:w-auto"
              href={`/workspace/projects/${projectId}`}
            >
              <span>Buka proyek</span>
              <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            </Link>
          ) : null}

          <Link
            aria-label={`Tinjau komisi ${item.clientName} — ${item.serviceTitle}`}
            className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 sm:w-auto"
            href={`/workspace/inbox/${item.id}`}
          >
            <span>Buka detail</span>
            <ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          </Link>
        </div>
      </CardContent>
    </Card>
  )
}

async function loadProjectIdMap(
  api: ApiTransport,
  items: readonly InboxItem[],
  signal: AbortSignal,
): Promise<Readonly<Record<string, string>> | null> {
  const hasPostAgreement = items.some(
    item => item.status === 'Agreed' || item.status === 'Completed',
  )
  if (!hasPostAgreement) {
    return {}
  }
  const map: Record<string, string> = {}
  try {
    const tracker = await api.listDesignerProjects({ signal })
    for (const entry of tracker.projects) {
      map[entry.commissionId] = entry.id
    }
  } catch (projectError) {
    if (isAbortError(projectError)) {
      return null
    }
    if (isApiError(projectError) && projectError.status === 401) {
      throw projectError
    }
    // Best-effort project link enrichment for non-401 failures
  }
  return map
}

export function DesignerInboxView({ api: apiProp }: DesignerInboxViewProps) {
  const { api: workspaceApi, refreshWorkspace } = useWorkspace()
  const api = apiProp ?? workspaceApi

  const [state, setState] = useState<InboxLoadState>({ status: 'loading' })
  const [refreshing, setRefreshing] = useState(false)
  const [reloadCount, setReloadCount] = useState(0)
  const [lifecycleFilter, setLifecycleFilter] = useState<LifecycleFilter>('all')
  const [agentFilter, setAgentFilter] = useState<AgentFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')

  const mountedRef = useRef(true)
  const requestVersionRef = useRef(0)
  const abortControllerRef = useRef<AbortController | null>(null)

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

    async function enrichProjectLinks(items: readonly InboxItem[]) {
      try {
        const projectByCommissionId = await loadProjectIdMap(api, items, controller.signal)
        if (
          projectByCommissionId === null ||
          cancelled ||
          !mountedRef.current ||
          currentVersion !== requestVersionRef.current
        ) {
          return
        }
        setState(prev => (prev.status === 'ready' ? { ...prev, projectByCommissionId } : prev))
      } catch (projectError) {
        if (
          cancelled ||
          isAbortError(projectError) ||
          !mountedRef.current ||
          currentVersion !== requestVersionRef.current
        ) {
          return
        }
        if (isApiError(projectError) && projectError.status === 401) {
          await refreshWorkspace()
          if (cancelled || !mountedRef.current || currentVersion !== requestVersionRef.current) {
            return
          }
          const normalized = normalizeApiError(projectError, 'inbox')
          setState({
            code: normalized.code,
            message: normalized.message,
            status: 'error',
            title: normalized.title,
          })
        }
      }
    }

    async function load() {
      try {
        const inbox = await api.listInboxCommissions({ signal: controller.signal })
        if (cancelled || !mountedRef.current || currentVersion !== requestVersionRef.current) {
          return
        }

        // Render Inbox commissions immediately without blocking on optional project link enrichment
        setState({ items: inbox.items, projectByCommissionId: {}, status: 'ready' })
        setRefreshing(false)
        void enrichProjectLinks(inbox.items)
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
          const normalized = normalizeApiError(error, 'inbox')
          setState({
            code: normalized.code,
            message: normalized.message,
            status: 'error',
            title: normalized.title,
          })
          return
        }
        const normalized = normalizeApiError(error, 'inbox')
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

    void load()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [api, refreshWorkspace, reloadCount])

  function handleRetry() {
    setState({ status: 'loading' })
    setReloadCount(count => count + 1)
  }

  function handleRefresh() {
    setRefreshing(true)
    setReloadCount(count => count + 1)
  }

  const counts = useMemo(() => {
    if (state.status !== 'ready') {
      return { Agreed: 0, all: 0, Closed: 0, Completed: 0, Open: 0 }
    }
    return state.items.reduce(
      (acc, item) => {
        acc.all += 1
        acc[item.status] += 1
        return acc
      },
      { Agreed: 0, all: 0, Closed: 0, Completed: 0, Open: 0 },
    )
  }, [state])

  const filteredItems = useMemo(() => {
    if (state.status !== 'ready') {
      return []
    }
    const query = searchQuery.trim().toLowerCase()
    return state.items.filter(item => {
      if (lifecycleFilter !== 'all' && item.status !== lifecycleFilter) {
        return false
      }
      if (agentFilter !== 'all' && item.analysis.status !== agentFilter) {
        return false
      }
      if (
        query.length > 0 &&
        !item.clientName.toLowerCase().includes(query) &&
        !item.serviceTitle.toLowerCase().includes(query)
      ) {
        return false
      }
      return true
    })
  }, [agentFilter, lifecycleFilter, searchQuery, state])

  const hasActiveFilter =
    lifecycleFilter !== 'all' || agentFilter !== 'all' || searchQuery.trim().length > 0

  return (
    <WorkspaceFrame
      activeSection="inbox"
      pageDescription="Tinjau permintaan brief masuk, pantau status Commission Agent, sunting Draf, dan kirim Versi Proposal secara sadar."
      pageTitle="Kotak Masuk"
      headerActions={
        <Button
          disabled={state.status === 'loading'}
          loading={refreshing}
          size="sm"
          variant="outline"
          onClick={handleRefresh}
          leftIcon={
            <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
          }
        >
          Muat ulang
        </Button>
      }
    >
      {state.status === 'loading' ? (
        <div aria-busy="true" className="space-y-3" role="status">
          <span className="sr-only">Memuat daftar komisi kotak masuk…</span>
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : state.status === 'error' ? (
        <ErrorState
          description={state.message}
          errorCode={state.code}
          title={state.title}
          onRetry={handleRetry}
        />
      ) : state.items.length === 0 ? (
        <EmptyState
          description="Permintaan brief baru dari halaman layanan publik Anda akan muncul di sini lengkap dengan hasil analisis Commission Agent."
          icon={<InboxIcon aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
          title="Belum ada permintaan masuk"
          action={
            <Link
              className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center rounded-lg px-4 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
              href="/workspace/services"
            >
              Kelola katalog layanan
            </Link>
          }
        />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <Tabs
              value={lifecycleFilter}
              onValueChange={next => setLifecycleFilter(next as LifecycleFilter)}
            >
              <TabsList aria-label="Filter siklus hidup komisi">
                <TabsTrigger
                  value="all"
                  badge={
                    <span className="text-ink-muted font-mono text-[11px] tabular-nums">
                      {counts.all}
                    </span>
                  }
                >
                  Semua
                </TabsTrigger>
                <TabsTrigger
                  value="Open"
                  badge={
                    <span className="text-ink-muted font-mono text-[11px] tabular-nums">
                      {counts.Open}
                    </span>
                  }
                >
                  Terbuka
                </TabsTrigger>
                <TabsTrigger
                  value="Agreed"
                  badge={
                    <span className="text-ink-muted font-mono text-[11px] tabular-nums">
                      {counts.Agreed}
                    </span>
                  }
                >
                  Disepakati
                </TabsTrigger>
                <TabsTrigger
                  value="Completed"
                  badge={
                    <span className="text-ink-muted font-mono text-[11px] tabular-nums">
                      {counts.Completed}
                    </span>
                  }
                >
                  Selesai
                </TabsTrigger>
                <TabsTrigger
                  value="Closed"
                  badge={
                    <span className="text-ink-muted font-mono text-[11px] tabular-nums">
                      {counts.Closed}
                    </span>
                  }
                >
                  Ditutup
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:w-[26rem]">
              <TextInput
                aria-label="Cari nama klien atau layanan"
                placeholder="Cari klien atau layanan…"
                prefix={<Search aria-hidden="true" className="size-4" strokeWidth={1.75} />}
                value={searchQuery}
                onChange={event => setSearchQuery(event.currentTarget.value)}
              />
              <Select
                aria-describedby={undefined}
                options={AGENT_FILTER_OPTIONS}
                placeholder="Status agen"
                value={agentFilter}
                onValueChange={next => setAgentFilter((next ?? 'all') as AgentFilter)}
              />
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <EmptyState
              description="Tidak ada komisi yang cocok dengan kombinasi filter atau kata kunci pencarian saat ini."
              icon={<Search aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
              title="Tidak ada hasil yang cocok"
              action={
                hasActiveFilter ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setLifecycleFilter('all')
                      setAgentFilter('all')
                      setSearchQuery('')
                    }}
                  >
                    Reset filter
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul aria-label="Daftar komisi kotak masuk" className="space-y-3">
              {filteredItems.map(item => (
                <li key={item.id}>
                  <InboxItemRow item={item} projectId={state.projectByCommissionId[item.id]} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </WorkspaceFrame>
  )
}
