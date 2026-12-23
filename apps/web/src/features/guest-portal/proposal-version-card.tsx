'use client'

import type {
  ActiveProposalVersion,
  ApiTransport,
  DeclineProposalVersion,
  ProposalAcceptance,
  ProposalDeclineDecision,
  ProposalVersion,
} from '@/lib/api'

import {
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  ListChecks,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Dialog,
  ProposalStatusBadge,
  Textarea,
  useToast,
} from '@/components/ui'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { cn } from '@/lib/cn'
import { formatDateId, formatDateTimeWib } from '@/lib/format'

import { computeValidityCountdown } from './guest-verification-helpers'

export interface ProposalVersionCardProps {
  readonly api: ApiTransport
  readonly commissionId: string
  readonly onAccepted: (acceptance: ProposalAcceptance) => void
  readonly onConflictReload: () => Promise<void>
  readonly onDeclined: (declined: ProposalVersion) => void
  readonly onExpired?: (proposalId: string) => void
  readonly proposal: ActiveProposalVersion
}

const MAX_DECLINE_NOTE_LENGTH = 1000

function validateAndBuildDeclinePayload(
  decision: ProposalDeclineDecision,
  rawNote: string,
): { readonly error: string | null; readonly payload: DeclineProposalVersion | null } {
  const trimmedNote = rawNote.trim()
  if (decision === 'RequestChanges' && trimmedNote.length === 0) {
    return {
      payload: null,
      error:
        'Tuliskan catatan perubahan yang Anda inginkan agar desainer dapat memperbarui Proposal.',
    }
  }
  if (trimmedNote.length > MAX_DECLINE_NOTE_LENGTH) {
    return {
      error: `Catatan maksimal ${MAX_DECLINE_NOTE_LENGTH} karakter.`,
      payload: null,
    }
  }
  if (decision === 'RequestChanges') {
    return { error: null, payload: { decision: 'RequestChanges', note: trimmedNote } }
  }
  return {
    error: null,
    payload: { decision: 'Decline', ...(trimmedNote ? { note: trimmedNote } : {}) },
  }
}

interface ProposalDeclineDialogProps {
  readonly decision: ProposalDeclineDecision
  readonly loading: boolean
  readonly note: string
  readonly noteError: string | null
  readonly onClose: () => void
  readonly onDecisionChange: (decision: ProposalDeclineDecision) => void
  readonly onNoteChange: (note: string) => void
  readonly onSubmit: () => void
  readonly open: boolean
  readonly version: number
}

function ProposalDeclineDialog({
  decision,
  loading,
  note,
  noteError,
  onClose,
  onDecisionChange,
  onNoteChange,
  onSubmit,
  open,
  version,
}: ProposalDeclineDialogProps) {
  const noteLabel =
    decision === 'RequestChanges'
      ? 'Catatan perubahan untuk desainer'
      : 'Alasan penolakan (opsional)'
  const notePlaceholder =
    decision === 'RequestChanges'
      ? 'Contoh: Mohon sesuaikan jadwal pengiriman agar lebih awal 2 hari atau tambahkan format vektor.'
      : 'Contoh: Anggaran saat ini belum sesuai dengan rencana kami.'

  return (
    <Dialog
      closeDisabled={loading}
      description="Pilih apakah Anda ingin meminta penyesuaian ketentuan dari desainer atau menolak penawaran ini. Komisi tetap terbuka untuk ditinjau desainer."
      open={open}
      size="md"
      title={`Tolak atau minta perubahan · Proposal v${version}`}
      onClose={onClose}
      footer={
        <>
          <Button disabled={loading} variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button
            loading={loading}
            variant={decision === 'Decline' ? 'danger' : 'primary'}
            onClick={onSubmit}
          >
            {decision === 'RequestChanges' ? 'Kirim permintaan perubahan' : 'Tolak Proposal'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="text-ink-primary text-sm font-medium">Pilih tindakan</legend>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label
              className={cn(
                'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm transition-colors',
                decision === 'RequestChanges'
                  ? 'border-brand-primary bg-brand-primary-soft/60 text-ink-primary'
                  : 'border-border-subtle bg-surface-card text-ink-secondary hover:bg-surface-subtle/50',
              )}
            >
              <input
                checked={decision === 'RequestChanges'}
                className="mt-0.5 accent-blue-600"
                name="proposal-decline-decision"
                type="radio"
                value="RequestChanges"
                onChange={() => onDecisionChange('RequestChanges')}
              />
              <span>
                <span className="text-ink-primary block font-medium">Minta perubahan</span>
                <span className="text-ink-muted block text-xs">
                  Catatan wajib agar desainer tahu bagian yang perlu disesuaikan.
                </span>
              </span>
            </label>

            <label
              className={cn(
                'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm transition-colors',
                decision === 'Decline'
                  ? 'border-feedback-danger-icon bg-feedback-danger-bg/60 text-ink-primary'
                  : 'border-border-subtle bg-surface-card text-ink-secondary hover:bg-surface-subtle/50',
              )}
            >
              <input
                checked={decision === 'Decline'}
                className="mt-0.5 accent-rose-600"
                name="proposal-decline-decision"
                type="radio"
                value="Decline"
                onChange={() => onDecisionChange('Decline')}
              />
              <span>
                <span className="text-ink-primary block font-medium">Tolak proposal</span>
                <span className="text-ink-muted block text-xs">
                  Menolak versi ini (catatan bersifat opsional).
                </span>
              </span>
            </label>
          </div>
        </fieldset>

        <Textarea
          disabled={loading}
          error={noteError ?? undefined}
          hint={`Sisa ${Math.max(0, MAX_DECLINE_NOTE_LENGTH - note.length)} karakter (maks. ${MAX_DECLINE_NOTE_LENGTH}).`}
          label={noteLabel}
          maxLength={MAX_DECLINE_NOTE_LENGTH}
          name="proposalDeclineNote"
          placeholder={notePlaceholder}
          required={decision === 'RequestChanges'}
          rows={4}
          value={note}
          onChange={event => onNoteChange(event.target.value)}
        />
      </div>
    </Dialog>
  )
}

function ProposalTermsDetails({
  proposal,
  usageRightsLabel,
}: {
  readonly proposal: ActiveProposalVersion
  readonly usageRightsLabel: string
}) {
  const { terms } = proposal
  const priceText = formatMoneyAmount(terms.amount, terms.currency)

  return (
    <>
      <dl className="border-border-subtle bg-surface-subtle/50 grid grid-cols-1 gap-4 rounded-xl border p-4 sm:grid-cols-3">
        <div>
          <dt className="text-ink-muted text-xs">Harga pasti</dt>
          <dd className="text-ink-primary mt-0.5 text-xl font-semibold tracking-tight tabular-nums">
            {priceText}
          </dd>
          <dd className="text-ink-muted font-mono text-[11px]">Mata uang: {terms.currency}</dd>
        </div>

        <div>
          <dt className="text-ink-muted flex items-center gap-1 text-xs">
            <Calendar aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Jadwal pengerjaan</span>
          </dt>
          <dd className="text-ink-primary mt-0.5 text-sm font-semibold">
            {terms.deliveryDate ? formatDateId(terms.deliveryDate) : 'Tanggal fleksibel'}
          </dd>
          {terms.startDate ? (
            <dd className="text-ink-muted text-xs">Mulai {formatDateId(terms.startDate)}</dd>
          ) : null}
        </div>

        <div>
          <dt className="text-ink-muted flex items-center gap-1 text-xs">
            <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Hak penggunaan & revisi</span>
          </dt>
          <dd className="text-ink-primary mt-0.5 text-sm font-semibold">{usageRightsLabel}</dd>
          <dd className="text-ink-muted text-xs tabular-nums">
            {terms.includedRevisions} kali revisi termasuk
            {terms.extraRevisionPrice !== undefined
              ? ` · Tambahan ${formatMoneyAmount(terms.extraRevisionPrice, terms.currency)}`
              : ''}
          </dd>
        </div>
      </dl>

      <div className="space-y-1.5">
        <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
          Ruang lingkup pekerjaan
        </h3>
        <p className="text-ink-secondary text-sm leading-relaxed text-pretty whitespace-pre-line">
          {terms.scope}
        </p>
      </div>

      {terms.usageRightsTerms ? (
        <div className="space-y-1.5">
          <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
            Ketentuan hak penggunaan ({usageRightsLabel})
          </h3>
          <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
            {terms.usageRightsTerms}
          </p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="border-border-subtle bg-surface-subtle/40 space-y-2 rounded-xl border p-4">
          <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
            Hasil akhir (Deliverables)
          </h3>
          {terms.deliverables.length > 0 ? (
            <ul className="text-ink-secondary list-disc space-y-1.5 ps-4 text-sm">
              {terms.deliverables.map(item => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-muted text-xs">Mengikuti ruang lingkup di atas.</p>
          )}
        </div>

        <div className="border-border-subtle bg-surface-subtle/40 space-y-2 rounded-xl border p-4">
          <h3 className="text-ink-primary flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
            <ListChecks aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Tahapan Proyek (Milestones)</span>
          </h3>
          {terms.milestoneLabels.length > 0 ? (
            <ol className="text-ink-secondary list-decimal space-y-1.5 ps-4 text-sm">
              {terms.milestoneLabels.map(label => (
                <li key={label}>{label}</li>
              ))}
            </ol>
          ) : (
            <p className="text-ink-muted text-xs">Tidak ada tahapan terpisah.</p>
          )}
        </div>
      </div>

      {terms.terms ? (
        <div className="space-y-1.5">
          <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
            Ketentuan layanan
          </h3>
          <p className="text-ink-secondary text-sm leading-relaxed text-pretty whitespace-pre-line">
            {terms.terms}
          </p>
        </div>
      ) : null}
    </>
  )
}

export function ProposalVersionCard({
  api,
  commissionId,
  onAccepted,
  onConflictReload,
  onDeclined,
  onExpired,
  proposal,
}: ProposalVersionCardProps) {
  const { toast } = useToast()
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [acceptDialogOpen, setAcceptDialogOpen] = useState(false)
  const [declineDialogOpen, setDeclineDialogOpen] = useState(false)
  const [declineDecision, setDeclineDecision] = useState<ProposalDeclineDecision>('RequestChanges')
  const [declineNote, setDeclineNote] = useState('')
  const [declineNoteError, setDeclineNoteError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [submittingAction, setSubmittingAction] = useState<'accept' | 'decline' | null>(null)

  const mountedRef = useRef(true)
  const actionLockRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const countdown = computeValidityCountdown(proposal.expiresAt, nowMs)

  useEffect(() => {
    if (countdown.expired) {
      onExpired?.(proposal.id)
      return
    }
    const timerId = globalThis.setInterval(() => {
      setNowMs(Date.now())
    }, 1000)

    return () => {
      globalThis.clearInterval(timerId)
    }
  }, [countdown.expired, onExpired, proposal.expiresAt, proposal.id])

  const { terms } = proposal
  const priceText = formatMoneyAmount(terms.amount, terms.currency)
  const usageRightsLabel = terms.usageRights === 'Commercial' ? 'Komersial' : 'Pribadi'
  const isBusy = submittingAction !== null

  async function handleProposalMutationError(error: unknown) {
    const normalized = normalizeApiError(error, 'proposal')
    setActionError({ message: normalized.message, title: normalized.title })
    if (isApiError(error) && error.status === 409) {
      await onConflictReload()
    }
  }

  async function handleConfirmAccept() {
    if (countdown.expired || actionLockRef.current) {
      return
    }
    setActionError(null)
    actionLockRef.current = true
    setSubmittingAction('accept')

    try {
      const acceptance = await api.acceptProposalVersion(commissionId, proposal.id)
      if (!mountedRef.current) {
        return
      }
      setAcceptDialogOpen(false)
      onAccepted(acceptance)
      toast({
        title: `Proposal v${proposal.version} diterima`,
        variant: 'success',
        description:
          'Kesepakatan resmi telah dicatat dan proyek Anda dibuka pada tahap Belum dimulai.',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      setAcceptDialogOpen(false)
      await handleProposalMutationError(error)
    } finally {
      actionLockRef.current = false
      if (mountedRef.current) {
        setSubmittingAction(null)
      }
    }
  }

  async function handleSubmitDecline() {
    if (countdown.expired || actionLockRef.current) {
      return
    }

    const validation = validateAndBuildDeclinePayload(declineDecision, declineNote)
    if (!validation.payload) {
      setDeclineNoteError(validation.error)
      return
    }

    setDeclineNoteError(null)
    setActionError(null)
    actionLockRef.current = true
    setSubmittingAction('decline')

    try {
      const declined = await api.declineProposalVersion(
        commissionId,
        proposal.id,
        validation.payload,
      )
      if (!mountedRef.current) {
        return
      }
      setDeclineDialogOpen(false)
      onDeclined(declined)
      const isChangeReq = declineDecision === 'RequestChanges'
      const toastTitle = isChangeReq
        ? 'Permintaan perubahan terkirim'
        : `Proposal v${proposal.version} ditolak`
      toast({
        title: toastTitle,
        variant: 'info',
        description: isChangeReq
          ? 'Permintaan perubahan Anda telah diteruskan ke desainer untuk ditinjau.'
          : 'Penolakan Proposal telah dicatat dan komisi tetap terbuka bila desainer ingin mengirim revisi.',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      setDeclineDialogOpen(false)
      await handleProposalMutationError(error)
    } finally {
      actionLockRef.current = false
      if (mountedRef.current) {
        setSubmittingAction(null)
      }
    }
  }

  return (
    <Card padding="lg" variant="elevated">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileCheck2
                aria-hidden="true"
                className="text-brand-primary size-5 shrink-0"
                strokeWidth={1.75}
              />
              <CardTitle>Proposal Versi {proposal.version}</CardTitle>
              <ProposalStatusBadge
                status={countdown.expired ? 'Expired' : proposal.status}
                version={proposal.version}
              />
            </div>
            <CardDescription>
              Dikirim pada {formatDateTimeWib(proposal.sentAt)}. Tinjau seluruh ketentuan sebelum
              menerima atau meminta perubahan.
            </CardDescription>
          </div>

          <div
            className={cn(
              'rounded-xl border px-3.5 py-2 text-start sm:text-end',
              countdown.expired
                ? 'border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg'
                : 'border-brand-primary-border bg-brand-primary-soft text-brand-primary',
            )}
          >
            <p className="flex items-center gap-1.5 text-[11px] font-medium sm:justify-end">
              <Clock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>{countdown.expired ? 'Masa berlaku habis' : 'Sisa masa berlaku'}</span>
            </p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums">{countdown.formatted}</p>
            <p className="text-[11px] opacity-80">Hingga {formatDateTimeWib(proposal.expiresAt)}</p>
          </div>
        </div>
      </CardHeader>

      <CardContent className="mt-5 space-y-5">
        {actionError ? (
          <Alert
            description={actionError.message}
            title={actionError.title}
            variant="danger"
            onDismiss={() => setActionError(null)}
          />
        ) : null}

        {countdown.expired ? (
          <Alert
            description="Masa berlaku Proposal ini sudah berakhir sehingga tidak dapat lagi diterima. Muat ulang status untuk melihat apakah desainer telah mengirim versi terbaru."
            title="Proposal sudah kedaluwarsa"
            variant="warning"
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => void onConflictReload()}
                leftIcon={
                  <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                }
              >
                Muat ulang status
              </Button>
            }
          />
        ) : null}

        <ProposalTermsDetails proposal={proposal} usageRightsLabel={usageRightsLabel} />
      </CardContent>

      <CardFooter className="mt-6 flex-wrap justify-between gap-3 pt-4">
        <Button
          disabled={countdown.expired || isBusy}
          leftIcon={<XCircle aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
          variant="outline"
          onClick={() => {
            setDeclineNoteError(null)
            setDeclineDecision('RequestChanges')
            setDeclineDialogOpen(true)
          }}
        >
          Tolak / Minta perubahan
        </Button>

        <Button
          disabled={countdown.expired || isBusy}
          variant="primary"
          onClick={() => setAcceptDialogOpen(true)}
          leftIcon={
            <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          }
        >
          Terima Proposal
        </Button>
      </CardFooter>

      <ConfirmDialog
        cancelLabel="Kembali meninjau"
        confirmLabel="Terima & sepakati Proposal"
        confirmVariant="primary"
        description={`Anda akan menyetujui Proposal v${proposal.version} secara resmi. Setelah diterima, Kesepakatan dicatat dan Proyek segera dibuat pada tahap Belum dimulai.`}
        loading={submittingAction === 'accept'}
        open={acceptDialogOpen}
        title={`Terima Proposal Versi ${proposal.version}?`}
        onClose={() => setAcceptDialogOpen(false)}
        onConfirm={() => void handleConfirmAccept()}
        details={
          <dl className="border-border-subtle bg-surface-subtle/60 space-y-2 rounded-xl border p-3.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">Total harga</dt>
              <dd className="text-ink-primary font-semibold tabular-nums">
                {priceText} ({terms.currency})
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">Tanggal pengiriman</dt>
              <dd className="text-ink-primary font-medium">
                {terms.deliveryDate ? formatDateId(terms.deliveryDate) : 'Tanggal fleksibel'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">Hak pakai & revisi</dt>
              <dd className="text-ink-primary font-medium">
                {usageRightsLabel} · {terms.includedRevisions} revisi
              </dd>
            </div>
          </dl>
        }
      />

      <ProposalDeclineDialog
        decision={declineDecision}
        loading={submittingAction === 'decline'}
        note={declineNote}
        noteError={declineNoteError}
        open={declineDialogOpen}
        version={proposal.version}
        onClose={() => setDeclineDialogOpen(false)}
        onDecisionChange={nextDecision => {
          setDeclineDecision(nextDecision)
          setDeclineNoteError(null)
        }}
        onNoteChange={nextNote => {
          setDeclineNote(nextNote)
          if (declineNoteError) {
            setDeclineNoteError(null)
          }
        }}
        onSubmit={() => void handleSubmitDecline()}
      />
    </Card>
  )
}
