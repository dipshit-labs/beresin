'use client'

import type {
  ApiTransport,
  Clarification,
  FinalDeliveryAcceptance,
  GuestCommission,
  Project,
  ProposalAcceptance,
  ProposalVersion,
  WorkVersionComment,
} from '@/lib/api'

import { Clock, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { GuestPortalShell } from '@/components/layouts'
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CommissionStatusBadge,
  EmptyState,
  ErrorState,
  ProjectStatusBadge,
  ProposalStatusBadge,
  Skeleton,
  SkeletonCard,
} from '@/components/ui'
import { getApiClient, isApiError, normalizeApiError } from '@/lib/api'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { formatDateId, formatDateTimeWib } from '@/lib/format'

import { AgreementSummaryCard } from './agreement-summary-card'
import { BriefSummaryCard } from './brief-summary-card'
import { ClarificationPanel } from './clarification-panel'
import { GuestChangeOfferSection } from './guest-change-offer-section'
import { GuestFinalDeliverySection } from './guest-final-delivery-section'
import { GuestVerificationView } from './guest-verification-view'
import { GuestWorkVersionsSection } from './guest-work-versions-section'
import { ProposalVersionCard } from './proposal-version-card'

export interface GuestCommissionPortalViewProps {
  readonly api?: ApiTransport
  readonly commissionId: string
  readonly onDownloadFile?: (url: string, fileName: string) => void
}

type PortalState =
  | { readonly status: 'loading' }
  | { readonly status: 'unauthenticated' }
  | { readonly status: 'not_found' }
  | {
      readonly code: string
      readonly message: string
      readonly status: 'error'
      readonly title: string
    }
  | { readonly data: GuestCommission; readonly status: 'ready' }

function PortalSummarySidebar({ commission }: { readonly commission: GuestCommission }) {
  const activeProposal = commission.activeProposalVersion
  return (
    <Card className="space-y-4" padding="lg">
      <div className="space-y-1">
        <p className="text-ink-muted text-xs font-medium tracking-wide uppercase">
          Ringkasan Komisi
        </p>
        <p className="text-ink-primary text-sm font-semibold">{commission.serviceTitle}</p>
      </div>

      <dl className="border-border-subtle space-y-2.5 border-y py-3.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <dt className="text-ink-muted">ID Komisi</dt>
          <dd className="text-ink-primary font-mono">{commission.id.slice(0, 8)}</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-ink-muted">Diajukan</dt>
          <dd className="text-ink-primary text-end">
            {formatDateTimeWib(commission.brief.submittedAt, { style: 'medium' })}
          </dd>
        </div>
        {activeProposal ? (
          <div className="flex items-center justify-between gap-2">
            <dt className="text-ink-muted">Penawaran aktif</dt>
            <dd className="text-ink-primary font-semibold tabular-nums">
              {formatMoneyAmount(activeProposal.terms.amount, activeProposal.terms.currency)}
            </dd>
          </div>
        ) : commission.project ? (
          <div className="flex items-center justify-between gap-2">
            <dt className="text-ink-muted">Nilai aktif</dt>
            <dd className="text-ink-primary font-semibold tabular-nums">
              {formatMoneyAmount(
                commission.project.currentTerms.amount,
                commission.project.currentTerms.currency,
              )}
            </dd>
          </div>
        ) : commission.agreement ? (
          <div className="flex items-center justify-between gap-2">
            <dt className="text-ink-muted">Nilai disepakati</dt>
            <dd className="text-ink-primary font-semibold tabular-nums">
              {formatMoneyAmount(
                commission.agreement.terms.amount,
                commission.agreement.terms.currency,
              )}
            </dd>
          </div>
        ) : null}
        {commission.brief.preferredDeadline ? (
          <div className="flex items-center justify-between gap-2">
            <dt className="text-ink-muted">Tenggat pilihan</dt>
            <dd className="text-ink-primary">{formatDateId(commission.brief.preferredDeadline)}</dd>
          </div>
        ) : null}
      </dl>

      <p className="text-ink-muted text-xs leading-relaxed text-pretty">
        Simpan alamat halaman ini. Tautan privat yang sama digunakan dari tahap peninjauan brief
        hingga proyek selesai.
      </p>
    </Card>
  )
}

function RecentDeclineAlert({ declined }: { readonly declined: ProposalVersion }) {
  const title =
    declined.decline?.decision === 'RequestChanges'
      ? `Permintaan perubahan untuk Proposal v${declined.version} telah dicatat`
      : `Proposal v${declined.version} telah ditolak`
  const description = declined.decline?.note
    ? `Catatan Anda: "${declined.decline.note}". Desainer akan meninjau kembali dan dapat mengirimkan versi Proposal baru.`
    : 'Desainer telah diberi tahu dan komisi tetap terbuka bila desainer ingin mengirimkan versi Proposal baru.'

  return <Alert description={description} title={title} variant="info" />
}

function WaitingProposalCard() {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          <Clock
            aria-hidden="true"
            className="text-brand-primary size-4.5 shrink-0"
            strokeWidth={1.75}
          />
          <CardTitle>Menunggu Peninjauan & Proposal Desainer</CardTitle>
        </div>
        <CardDescription>
          Brief Anda sudah tercatat. Belum ada Proposal aktif yang perlu diputuskan saat ini.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
          Desainer sedang meninjau kebutuhan dan jadwal kerjanya. Setelah Proposal resmi dikirim,
          detail harga pasti, jadwal pengiriman, serta tombol Terima / Minta perubahan akan muncul
          di halaman ini.
        </p>
      </CardContent>
    </Card>
  )
}

function PortalStatusBar({
  activeProposalExpired,
  commission,
}: {
  readonly activeProposalExpired: boolean
  readonly commission: GuestCommission
}) {
  const activeProposal = commission.activeProposalVersion
  return (
    <>
      <CommissionStatusBadge status={commission.status} />
      {activeProposal ? (
        <ProposalStatusBadge
          status={activeProposalExpired ? 'Expired' : activeProposal.status}
          version={activeProposal.version}
        />
      ) : null}
      {commission.project ? (
        <ProjectStatusBadge showCategory status={commission.project.status} />
      ) : null}
    </>
  )
}

function NonReadyPortalView({
  client,
  commissionId,
  onRetry,
  state,
}: {
  readonly client: ApiTransport
  readonly commissionId: string
  readonly state: Exclude<PortalState, { readonly status: 'ready' }>
  readonly onRetry: () => void
}) {
  if (state.status === 'loading') {
    return (
      <GuestPortalShell
        referenceLabel={`Ref: ${commissionId.slice(0, 8)}`}
        serviceTitle="Memuat portal komisi privat…"
        verified={false}
      >
        <div aria-busy="true" className="space-y-4" role="status">
          <span className="sr-only">Memeriksa akses dan memuat detail komisi…</span>
          <Skeleton className="h-6 w-56" />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </GuestPortalShell>
    )
  }

  if (state.status === 'unauthenticated') {
    return (
      <GuestVerificationView api={client} commissionId={commissionId} reason="unauthenticated" />
    )
  }

  if (state.status === 'not_found') {
    return (
      <GuestPortalShell
        referenceLabel={`Ref: ${commissionId.slice(0, 8)}`}
        serviceTitle="Komisi tidak ditemukan"
        verified={false}
      >
        <EmptyState
          description="Komisi yang Anda tuju tidak ditemukan atau tidak tersedia untuk sesi Anda saat ini."
          title="Portal komisi tidak ditemukan"
        />
      </GuestPortalShell>
    )
  }

  return (
    <GuestPortalShell
      referenceLabel={`Ref: ${commissionId.slice(0, 8)}`}
      serviceTitle="Portal Komisi Privat"
      verified={false}
    >
      <ErrorState
        description={state.message}
        errorCode={state.code}
        title={state.title}
        onRetry={onRetry}
      />
    </GuestPortalShell>
  )
}

function mapCommissionLoadError(error: unknown): PortalState {
  if (isApiError(error) && (error.status === 401 || error.status === 403)) {
    return { status: 'unauthenticated' }
  }
  if (isApiError(error) && error.status === 404) {
    return { status: 'not_found' }
  }
  const normalized = normalizeApiError(error, 'guest_portal')
  return {
    code: normalized.code,
    message: normalized.message,
    status: 'error',
    title: normalized.title,
  }
}

function reconcileProjectComments(previous: Project | undefined, incoming: Project): Project {
  if (!previous) {
    return incoming
  }
  const previousById = new Map(previous.workVersions.map(version => [version.id, version]))
  return {
    ...incoming,
    workVersions: incoming.workVersions.map(version => {
      const prevVersion = previousById.get(version.id)
      if (!prevVersion || prevVersion.comments.length === 0) {
        return version
      }
      const existingIds = new Set(version.comments.map(comment => comment.id))
      const missingAcknowledged = prevVersion.comments.filter(
        comment => !existingIds.has(comment.id),
      )
      if (missingAcknowledged.length === 0) {
        return version
      }
      return {
        ...version,
        comments: [...version.comments, ...missingAcknowledged],
      }
    }),
  }
}

export function GuestCommissionPortalView({
  api,
  commissionId,
  onDownloadFile,
}: GuestCommissionPortalViewProps) {
  const client = api ?? getApiClient()
  const [state, setState] = useState<PortalState>({ status: 'loading' })
  const [reloadCount, setReloadCount] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [expiredProposalId, setExpiredProposalId] = useState<string | null>(null)
  const [recentDecline, setRecentDecline] = useState<ProposalVersion | null>(null)

  const mountedRef = useRef(true)
  const requestVersionRef = useRef(0)
  const refreshRequestIdRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const capturedVersion = ++requestVersionRef.current

    async function loadInitialCommission() {
      try {
        const data = await client.getGuestCommission(commissionId)
        if (!cancelled && mountedRef.current && capturedVersion === requestVersionRef.current) {
          setState({ data, status: 'ready' })
        }
      } catch (error) {
        if (!cancelled && mountedRef.current && capturedVersion === requestVersionRef.current) {
          setState(mapCommissionLoadError(error))
        }
      }
    }

    void loadInitialCommission()
    return () => {
      cancelled = true
    }
  }, [client, commissionId, reloadCount])

  const applyRefreshError = useCallback((error: unknown) => {
    if (isApiError(error) && (error.status === 401 || error.status === 403)) {
      setState({ status: 'unauthenticated' })
      return
    }
    if (isApiError(error) && error.status === 404) {
      setState({ status: 'not_found' })
      return
    }
    const normalized = normalizeApiError(error, 'guest_portal')
    setRefreshError({ message: normalized.message, title: normalized.title })
  }, [])

  const refreshCommission = useCallback(async () => {
    const capturedVersion = ++requestVersionRef.current
    const capturedRefreshId = ++refreshRequestIdRef.current
    setRefreshError(null)
    setRefreshing(true)
    try {
      const data = await client.getGuestCommission(commissionId)
      if (!mountedRef.current || capturedVersion !== requestVersionRef.current) {
        return
      }
      setExpiredProposalId(null)
      setState({ data, status: 'ready' })
    } catch (error) {
      if (!mountedRef.current || capturedVersion !== requestVersionRef.current) {
        return
      }
      applyRefreshError(error)
    } finally {
      if (mountedRef.current && capturedRefreshId === refreshRequestIdRef.current) {
        setRefreshing(false)
      }
    }
  }, [applyRefreshError, client, commissionId])

  const handleClarificationReplied = useCallback((updatedClarification: Clarification) => {
    requestVersionRef.current += 1
    setRefreshError(null)
    setState(prev =>
      prev.status === 'ready'
        ? {
            status: 'ready',
            data: {
              ...prev.data,
              clarification: updatedClarification,
            },
          }
        : prev,
    )
  }, [])

  const handleProposalAccepted = useCallback((acceptance: ProposalAcceptance) => {
    requestVersionRef.current += 1
    setRefreshError(null)
    setExpiredProposalId(null)
    setRecentDecline(null)
    setState(prev => {
      if (prev.status !== 'ready') {
        return prev
      }
      const { activeProposalVersion: _accepted, ...rest } = prev.data
      return {
        status: 'ready',
        data: {
          ...rest,
          agreement: acceptance.agreement,
          project: acceptance.project,
          status: 'Agreed',
        },
      }
    })
  }, [])

  const handleProposalDeclined = useCallback((declined: ProposalVersion) => {
    requestVersionRef.current += 1
    setRefreshError(null)
    setExpiredProposalId(null)
    setRecentDecline(declined)
    setState(prev => {
      if (prev.status !== 'ready') {
        return prev
      }
      const { activeProposalVersion: _declined, ...rest } = prev.data
      return {
        data: rest,
        status: 'ready',
      }
    })
  }, [])

  const handleProposalExpired = useCallback((proposalId: string) => {
    setExpiredProposalId(proposalId)
  }, [])

  const handleProjectUpdated = useCallback((updatedProject: Project) => {
    requestVersionRef.current += 1
    setRefreshError(null)
    setState(prev =>
      prev.status === 'ready'
        ? {
            status: 'ready',
            data: {
              ...prev.data,
              project: reconcileProjectComments(prev.data.project, updatedProject),
            },
          }
        : prev,
    )
  }, [])

  const handleWorkVersionCommentAdded = useCallback(
    (workVersionId: string, comment: WorkVersionComment) => {
      requestVersionRef.current += 1
      setRefreshError(null)
      setState(prev => {
        if (prev.status !== 'ready' || !prev.data.project) {
          return prev
        }
        return {
          status: 'ready',
          data: {
            ...prev.data,
            project: {
              ...prev.data.project,
              workVersions: prev.data.project.workVersions.map(version => {
                if (version.id !== workVersionId) {
                  return version
                }
                if (version.comments.some(existing => existing.id === comment.id)) {
                  return version
                }
                return { ...version, comments: [...version.comments, comment] }
              }),
            },
          },
        }
      })
    },
    [],
  )

  const handleFinalDeliveryAccepted = useCallback((acceptance: FinalDeliveryAcceptance) => {
    requestVersionRef.current += 1
    setRefreshError(null)
    setState(prev =>
      prev.status === 'ready'
        ? {
            status: 'ready',
            data: {
              ...prev.data,
              project: acceptance.project,
              status: acceptance.commissionStatus,
            },
          }
        : prev,
    )
  }, [])

  const handleGuestUnauthorized = useCallback(() => {
    requestVersionRef.current += 1
    setState({ status: 'unauthenticated' })
  }, [])

  if (state.status !== 'ready') {
    return (
      <NonReadyPortalView
        client={client}
        commissionId={commissionId}
        state={state}
        onRetry={() => {
          setState({ status: 'loading' })
          setReloadCount(count => count + 1)
        }}
      />
    )
  }

  const commission = state.data
  const activeProposal = commission.activeProposalVersion
  const activeProposalExpired = Boolean(activeProposal && expiredProposalId === activeProposal.id)
  const hasPendingClarification =
    commission.status === 'Open' && commission.clarification?.status === 'Pending'

  return (
    <GuestPortalShell
      verified
      referenceLabel={`Ref: ${commission.id.slice(0, 8)}`}
      serviceTitle={commission.serviceTitle}
      summary={<PortalSummarySidebar commission={commission} />}
      headerActions={
        <Button
          loading={refreshing}
          size="sm"
          variant="outline"
          onClick={() => void refreshCommission()}
          leftIcon={
            <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
          }
        >
          Muat ulang
        </Button>
      }
      statusBar={
        <PortalStatusBar activeProposalExpired={activeProposalExpired} commission={commission} />
      }
    >
      <div className="space-y-6">
        {refreshError ? (
          <Alert
            description={refreshError.message}
            title={refreshError.title}
            variant="danger"
            onDismiss={() => setRefreshError(null)}
            action={
              <Button size="sm" variant="outline" onClick={() => void refreshCommission()}>
                Coba muat ulang
              </Button>
            }
          />
        ) : null}

        {recentDecline ? <RecentDeclineAlert declined={recentDecline} /> : null}

        {commission.status === 'Closed' ? (
          <Alert
            description="Komisi ini telah ditutup sebelum ada kesepakatan resmi. Riwayat brief Anda tetap tersimpan sebagai arsip."
            title="Komisi ditutup"
            variant="warning"
          />
        ) : null}

        {commission.agreement && commission.project ? (
          <>
            <AgreementSummaryCard agreement={commission.agreement} project={commission.project} />

            <GuestFinalDeliverySection
              api={client}
              commissionId={commission.id}
              project={commission.project}
              onConflictReload={refreshCommission}
              onDownloadFile={onDownloadFile}
              onFinalDeliveryAccepted={handleFinalDeliveryAccepted}
              onUnauthorized={handleGuestUnauthorized}
            />

            <GuestChangeOfferSection
              api={client}
              commissionId={commission.id}
              project={commission.project}
              onConflictReload={refreshCommission}
              onProjectUpdated={handleProjectUpdated}
              onUnauthorized={handleGuestUnauthorized}
            />

            <GuestWorkVersionsSection
              api={client}
              commissionId={commission.id}
              project={commission.project}
              onCommentAdded={handleWorkVersionCommentAdded}
              onConflictReload={refreshCommission}
              onDownloadFile={onDownloadFile}
              onProjectUpdated={handleProjectUpdated}
              onUnauthorized={handleGuestUnauthorized}
            />
          </>
        ) : null}

        {activeProposal ? (
          <ProposalVersionCard
            api={client}
            commissionId={commission.id}
            proposal={activeProposal}
            onAccepted={handleProposalAccepted}
            onConflictReload={refreshCommission}
            onDeclined={handleProposalDeclined}
            onExpired={handleProposalExpired}
          />
        ) : null}

        {commission.clarification ? (
          <ClarificationPanel
            api={client}
            clarification={commission.clarification}
            commissionId={commission.id}
            commissionStatus={commission.status}
            onConflictReload={refreshCommission}
            onReplied={handleClarificationReplied}
          />
        ) : null}

        {commission.status === 'Open' && !activeProposal && !hasPendingClarification ? (
          <WaitingProposalCard />
        ) : null}

        <BriefSummaryCard
          api={client}
          brief={commission.brief}
          commissionId={commission.id}
          onDownloadFile={onDownloadFile}
        />
      </div>
    </GuestPortalShell>
  )
}
