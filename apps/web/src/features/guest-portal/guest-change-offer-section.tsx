'use client'

import type { ApiTransport, ChangeOfferDecision, Project } from '@/lib/api'

import { Check, RefreshCw, Scale, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  useToast,
} from '@/components/ui'
import {
  CHANGE_OFFER_STATUS_LABELS,
  getPendingChangeOffer,
} from '@/features/workspace/projects/project-helpers'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { cn } from '@/lib/cn'
import { formatDateId, formatDateTimeWib } from '@/lib/format'

export interface GuestChangeOfferSectionProps {
  readonly api: ApiTransport
  readonly commissionId: string
  readonly onConflictReload: () => void | Promise<void>
  readonly onProjectUpdated: (project: Project) => void
  readonly onUnauthorized: () => void
  readonly project: Project
}

function PendingChangeOfferCard({
  onChooseDecision,
  pendingOffer,
  submitting,
  terms,
}: {
  readonly pendingOffer: Project['changeOffers'][number]
  readonly submitting: boolean
  readonly terms: Project['currentTerms']
  readonly onChooseDecision: (decision: ChangeOfferDecision) => void
}) {
  const proposedAmountLabel =
    pendingOffer.proposedTerms.amount !== undefined
      ? formatMoneyAmount(pendingOffer.proposedTerms.amount, terms.currency)
      : `${formatMoneyAmount(terms.amount, terms.currency)} (tidak berubah)`

  const proposedDateLabel = pendingOffer.proposedTerms.deliveryDate
    ? formatDateId(pendingOffer.proposedTerms.deliveryDate)
    : terms.deliveryDate
      ? `${formatDateId(terms.deliveryDate)} (tidak berubah)`
      : 'Tetap fleksibel'

  return (
    <div className="border-brand-primary-border bg-brand-primary-soft/35 space-y-4 rounded-2xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink-primary text-sm font-semibold">
          Penawaran Perubahan Menunggu Keputusan Anda
        </p>
        <span className="text-ink-muted text-xs">
          Dikirim {formatDateTimeWib(pendingOffer.sentAt, { style: 'medium' })}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="border-border-subtle bg-surface-card space-y-2.5 rounded-xl border p-3.5 text-xs">
          <p className="text-ink-muted font-semibold tracking-wide uppercase">
            Ketentuan Aktif Saat Ini
          </p>
          <dl className="space-y-2">
            <div>
              <dt className="text-ink-muted">Harga aktif</dt>
              <dd className="text-ink-primary mt-0.5 text-sm font-semibold tabular-nums">
                {formatMoneyAmount(terms.amount, terms.currency)}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">Tanggal pengiriman</dt>
              <dd className="text-ink-primary mt-0.5 font-medium">
                {terms.deliveryDate ? formatDateId(terms.deliveryDate) : 'Tanggal fleksibel'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">Ruang lingkup</dt>
              <dd className="text-ink-secondary mt-0.5 leading-relaxed whitespace-pre-line">
                {terms.scope}
              </dd>
            </div>
          </dl>
        </div>

        <div className="border-brand-primary-border bg-surface-card space-y-2.5 rounded-xl border p-3.5 text-xs">
          <p className="text-brand-primary font-semibold tracking-wide uppercase">
            Usulan Perubahan Baru
          </p>
          <dl className="space-y-2">
            <div>
              <dt className="text-ink-muted">Harga diajukan</dt>
              <dd className="text-ink-primary mt-0.5 text-sm font-semibold tabular-nums">
                {proposedAmountLabel}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">Tanggal pengiriman diajukan</dt>
              <dd className="text-ink-primary mt-0.5 font-medium">{proposedDateLabel}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Ruang lingkup diajukan</dt>
              <dd className="text-ink-primary mt-0.5 leading-relaxed whitespace-pre-line">
                {pendingOffer.proposedTerms.scope ?? `${terms.scope} (tidak berubah)`}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2.5">
        <Button
          disabled={submitting}
          leftIcon={<X aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
          variant="outline"
          onClick={() => onChooseDecision('decline')}
        >
          Tolak perubahan
        </Button>
        <Button
          disabled={submitting}
          leftIcon={<Check aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
          variant="primary"
          onClick={() => onChooseDecision('accept')}
        >
          Terima perubahan
        </Button>
      </div>
    </div>
  )
}

function GuestChangeOfferHistoryList({
  changeOffers,
  currency,
}: {
  readonly changeOffers: readonly Project['changeOffers'][number][]
  readonly currency: string
}) {
  const decided = changeOffers.filter(offer => offer.status !== 'Pending')
  if (decided.length === 0) {
    return null
  }
  return (
    <div className="space-y-2">
      <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
        Riwayat Penawaran Perubahan
      </h3>
      <ul className="space-y-2">
        {[...decided].reverse().map(offer => (
          <li
            key={offer.id}
            className="border-border-subtle bg-surface-subtle/40 space-y-1.5 rounded-xl border p-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={cn(
                  'inline-flex rounded-full border px-2 py-0.5 font-medium',
                  offer.status === 'Accepted'
                    ? 'border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg'
                    : 'border-feedback-danger-border bg-feedback-danger-bg text-feedback-danger-fg',
                )}
              >
                {CHANGE_OFFER_STATUS_LABELS[offer.status]}
              </span>
              {offer.decidedAt ? (
                <span className="text-ink-muted">
                  {formatDateTimeWib(offer.decidedAt, { style: 'medium' })}
                </span>
              ) : null}
            </div>
            <div className="text-ink-secondary flex flex-wrap gap-x-4 gap-y-1">
              {offer.proposedTerms.amount !== undefined ? (
                <span>
                  Harga:{' '}
                  <strong className="text-ink-primary tabular-nums">
                    {formatMoneyAmount(offer.proposedTerms.amount, currency)}
                  </strong>
                </span>
              ) : null}
              {offer.proposedTerms.deliveryDate ? (
                <span>
                  Tenggat:{' '}
                  <strong className="text-ink-primary">
                    {formatDateId(offer.proposedTerms.deliveryDate)}
                  </strong>
                </span>
              ) : null}
            </div>
            {offer.proposedTerms.scope ? (
              <p className="text-ink-secondary whitespace-pre-line">
                Ruang lingkup: {offer.proposedTerms.scope}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

function ChangeOfferDecisionDialog({
  decision,
  loading,
  onClose,
  onConfirm,
  open,
}: {
  readonly decision?: ChangeOfferDecision
  readonly loading: boolean
  readonly open: boolean
  readonly onClose: () => void
  readonly onConfirm: () => void
}) {
  const isAccept = decision === 'accept'
  return (
    <ConfirmDialog
      cancelLabel="Batal"
      confirmLabel={isAccept ? 'Ya, terima perubahan' : 'Ya, tolak perubahan'}
      confirmVariant={isAccept ? 'primary' : 'danger'}
      loading={loading}
      open={open}
      title={isAccept ? 'Terima Penawaran Perubahan?' : 'Tolak Penawaran Perubahan?'}
      onClose={onClose}
      onConfirm={onConfirm}
      description={
        isAccept
          ? 'Menyetujui penawaran ini akan memperbarui ketentuan proyek aktif sesuai usulan desainer. Catatan Kesepakatan awal tetap tersimpan terpisah.'
          : 'Menolak penawaran ini mempertahankan ketentuan proyek aktif saat ini tanpa perubahan.'
      }
    />
  )
}

export function GuestChangeOfferSection({
  api,
  commissionId,
  onConflictReload,
  onProjectUpdated,
  onUnauthorized,
  project,
}: GuestChangeOfferSectionProps) {
  const { toast } = useToast()
  const pendingOffer = getPendingChangeOffer(project)
  const pendingOfferId = pendingOffer?.id ?? null
  const [confirmTarget, setConfirmTarget] = useState<{
    readonly decision: ChangeOfferDecision
    readonly offerId: string
  } | null>(null)
  const [trackedOfferId, setTrackedOfferId] = useState<string | null>(pendingOfferId)
  const [submitting, setSubmitting] = useState(false)

  if (trackedOfferId !== pendingOfferId) {
    setTrackedOfferId(pendingOfferId)
    if (confirmTarget !== null) {
      setConfirmTarget(null)
    }
  }
  const [actionError, setActionError] = useState<{
    readonly isConflict: boolean
    readonly message: string
    readonly title: string
  } | null>(null)

  const lockRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const isCompleted = project.status === 'Completed'
  const terms = project.currentTerms

  if (project.changeOffers.length === 0) {
    return null
  }

  const isConfirmDialogOpen =
    !isCompleted &&
    pendingOffer !== undefined &&
    confirmTarget !== null &&
    confirmTarget.offerId === pendingOffer.id

  async function handleConfirmDecision() {
    if (
      !pendingOffer ||
      !confirmTarget ||
      confirmTarget.offerId !== pendingOffer.id ||
      lockRef.current ||
      isCompleted
    ) {
      return
    }
    const { decision: chosenDecision, offerId: targetOfferId } = confirmTarget
    lockRef.current = true
    setSubmitting(true)
    setActionError(null)

    try {
      const updated = await api.decideProjectChangeOffer(commissionId, targetOfferId, {
        decision: chosenDecision,
      })
      if (!mountedRef.current) {
        return
      }
      setConfirmTarget(null)
      onProjectUpdated(updated)
      toast({
        variant: 'success',
        description:
          chosenDecision === 'accept'
            ? 'Ketentuan proyek aktif telah diperbarui sesuai perubahan yang disetujui.'
            : 'Ketentuan proyek aktif tetap menggunakan kesepakatan sebelumnya.',
        title:
          chosenDecision === 'accept'
            ? 'Penawaran Perubahan diterima'
            : 'Penawaran Perubahan ditolak',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && (error.status === 401 || error.status === 403)) {
        onUnauthorized()
        return
      }
      const normalized = normalizeApiError(error, 'change_offer')
      setActionError({
        isConflict: isApiError(error) && error.status === 409,
        message: normalized.message,
        title: normalized.title,
      })
      setConfirmTarget(null)
    } finally {
      lockRef.current = false
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  return (
    <Card padding="lg" variant={pendingOffer && !isCompleted ? 'elevated' : 'default'}>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Scale
              aria-hidden="true"
              className="text-brand-primary size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Penawaran Perubahan (Change Offer)</CardTitle>
          </div>
          <span className="text-ink-muted font-mono text-xs tabular-nums">
            {project.changeOffers.length} penawaran
          </span>
        </div>
        <CardDescription>
          Desainer dapat mengajukan penyesuaian harga, ruang lingkup, atau tanggal pengiriman.
          Ketentuan aktif saat ini tetap berlaku sampai Anda menyetujui perubahan.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        {actionError ? (
          <Alert
            description={actionError.message}
            title={actionError.title}
            variant="danger"
            onDismiss={() => setActionError(null)}
            action={
              actionError.isConflict ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void onConflictReload()}
                  leftIcon={
                    <RefreshCw
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  }
                >
                  Muat ulang
                </Button>
              ) : undefined
            }
          />
        ) : null}

        {pendingOffer && !isCompleted ? (
          <PendingChangeOfferCard
            pendingOffer={pendingOffer}
            submitting={submitting}
            terms={terms}
            onChooseDecision={decision => setConfirmTarget({ decision, offerId: pendingOffer.id })}
          />
        ) : null}

        <GuestChangeOfferHistoryList
          changeOffers={project.changeOffers}
          currency={terms.currency}
        />
      </CardContent>

      <ChangeOfferDecisionDialog
        decision={confirmTarget?.decision}
        loading={submitting}
        open={isConfirmDialogOpen}
        onClose={() => setConfirmTarget(null)}
        onConfirm={() => void handleConfirmDecision()}
      />
    </Card>
  )
}
