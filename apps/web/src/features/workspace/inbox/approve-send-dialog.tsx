'use client'

import type { ResolvedCapacityWarning } from './inbox-helpers'
import type { Draft } from '@/lib/api'

import { RefreshCw, Send } from 'lucide-react'

import { Alert, Button, Checkbox, Dialog } from '@/components/ui'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { formatDateId } from '@/lib/format'

export interface ApproveSendDialogProps {
  readonly capacityWarning: ResolvedCapacityWarning | null
  readonly confirmOverCapacity: boolean
  readonly draft?: Draft
  readonly error: { readonly code: string; readonly message: string; readonly title: string } | null
  readonly loading: boolean
  readonly onClose: () => void
  readonly onConfirmOverCapacityChange: (checked: boolean) => void
  readonly onReloadCommission: () => void
  readonly onSubmit: () => void
  readonly open: boolean
}

function DraftApprovalSummary({ draft }: { readonly draft: Draft }) {
  const amountText =
    draft.terms.amount !== undefined
      ? `${formatMoneyAmount(draft.terms.amount, draft.terms.currency)} (${draft.terms.currency})`
      : 'Belum diisi'
  const scheduleText =
    draft.terms.startDate && draft.terms.deliveryDate
      ? `${formatDateId(draft.terms.startDate, { style: 'medium' })} – ${formatDateId(draft.terms.deliveryDate, { style: 'medium' })}`
      : 'Tanpa tanggal khusus (tanpa Hold)'
  const usageRightsText = draft.terms.usageRights === 'Commercial' ? 'Komersial' : 'Pribadi'

  return (
    <dl className="border-border-subtle bg-surface-subtle/50 space-y-2 rounded-xl border p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <dt className="text-ink-muted">Total penawaran</dt>
        <dd className="text-ink-primary font-semibold tabular-nums">{amountText}</dd>
      </div>
      <div className="flex items-center justify-between gap-2">
        <dt className="text-ink-muted">Jadwal pengerjaan</dt>
        <dd className="text-ink-primary font-medium">{scheduleText}</dd>
      </div>
      <div className="flex items-center justify-between gap-2">
        <dt className="text-ink-muted">Hak pakai &amp; revisi</dt>
        <dd className="text-ink-primary font-medium">
          {usageRightsText} · {draft.terms.includedRevisions ?? 0} revisi termasuk
        </dd>
      </div>
      <div className="flex items-center justify-between gap-2">
        <dt className="text-ink-muted">Masa berlaku Proposal</dt>
        <dd className="text-ink-primary font-medium tabular-nums">
          {draft.validityHours} jam sejak dikirim
        </dd>
      </div>
    </dl>
  )
}

export function ApproveSendDialog({
  capacityWarning,
  confirmOverCapacity,
  draft,
  error,
  loading,
  onClose,
  onConfirmOverCapacityChange,
  onReloadCommission,
  onSubmit,
  open,
}: ApproveSendDialogProps) {
  const requiresCapacityConfirmation = capacityWarning !== null
  const submitDisabled = loading || !draft || (requiresCapacityConfirmation && !confirmOverCapacity)

  const totalOverlap = capacityWarning
    ? capacityWarning.overlappingProjects + capacityWarning.overlappingHolds
    : 0
  const showReloadAction =
    error !== null && (error.code === 'stale_draft' || error.code === 'draft_currency_mismatch')
  const capacityTitle =
    capacityWarning?.source === 'server'
      ? 'Peringatan kapasitas terbaru dari server'
      : 'Peringatan batas kapasitas lunak terlampaui'

  return (
    <Dialog
      closeDisabled={loading}
      description="Pastikan seluruh ketentuan pada revisi Draf tersimpan sudah akurat. Mengirim Proposal baru akan menggantikan versi aktif sebelumnya dan menahan slot kapasitas jika bertanggal."
      open={open}
      size="md"
      onClose={onClose}
      footer={
        <>
          <Button disabled={loading} variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button
            disabled={submitDisabled}
            leftIcon={<Send aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
            loading={loading}
            loadingText="Mengirim Proposal…"
            variant="primary"
            onClick={onSubmit}
          >
            Konfirmasi &amp; kirim Proposal
          </Button>
        </>
      }
      title={
        draft
          ? `Setujui & kirim Proposal (Draf Revisi #${draft.revision})`
          : 'Setujui & kirim Proposal'
      }
    >
      <div className="space-y-4">
        {error ? (
          <Alert
            description={error.message}
            title={error.title}
            variant="danger"
            action={
              showReloadAction ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onReloadCommission}
                  leftIcon={
                    <RefreshCw
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  }
                >
                  Muat ulang data
                </Button>
              ) : undefined
            }
          />
        ) : null}

        {draft ? <DraftApprovalSummary draft={draft} /> : null}

        {capacityWarning ? (
          <div className="space-y-3">
            <Alert
              description={`Rentang jadwal yang ditawarkan tumpang tindih dengan ${capacityWarning.overlappingProjects} proyek aktif dan ${capacityWarning.overlappingHolds} hold aktif (total ${totalOverlap} komitmen, batas lunak ruang kerja: ${capacityWarning.softLimit}).`}
              title={capacityTitle}
              variant="warning"
            />

            <div className="border-feedback-warning-border bg-feedback-warning-bg/50 rounded-xl border p-3.5">
              <Checkbox
                checked={confirmOverCapacity}
                description="Dengan mencentang, Anda mengonfirmasi kesanggupan mengerjakan proyek di atas batas kapasitas lunak ruang kerja."
                disabled={loading}
                label="Saya telah meninjau beban kapasitas terbaru dan tetap ingin mengirim Proposal ini"
                name="confirmOverCapacity"
                onCheckedChange={onConfirmOverCapacityChange}
              />
            </div>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
