'use client'

import type { Agreement, CommissionStatus, Hold, ProposalVersion } from '@/lib/api'

import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  MessageSquareWarning,
  Shield,
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useState } from 'react'

import {
  Alert,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ProposalStatusBadge,
} from '@/components/ui'
import { computeValidityCountdown } from '@/features/guest-portal/guest-verification-helpers'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { formatDateId, formatDateRangeId, formatDateTimeWib } from '@/lib/format'

import { DECLINE_DECISION_LABELS, HOLD_STATUS_LABELS } from './inbox-helpers'

export interface ProposalHoldSummaryCardProps {
  readonly agreement?: Agreement
  readonly commissionStatus: CommissionStatus
  readonly hold?: Hold
  readonly projectId?: string
  readonly proposalVersions: readonly ProposalVersion[]
}

function ActiveCountdownLabel({ expiresAt }: { readonly expiresAt: string }) {
  const [nowMs, setNowMs] = useState(() => Date.now())
  const countdown = computeValidityCountdown(expiresAt, nowMs)

  useEffect(() => {
    if (countdown.expired) {
      return
    }
    const timerId = globalThis.setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => {
      globalThis.clearInterval(timerId)
    }
  }, [countdown.expired, expiresAt])

  return (
    <span className="font-medium tabular-nums">
      {countdown.expired ? 'Masa berlaku habis' : `Sisa ${countdown.formatted}`}
    </span>
  )
}

export function ProposalHoldSummaryCard({
  agreement,
  commissionStatus,
  hold,
  projectId,
  proposalVersions,
}: ProposalHoldSummaryCardProps) {
  const activeProposal = proposalVersions.find(version => version.status === 'Valid')
  const latestDeclinedProposal = proposalVersions.find(version => version.decline !== undefined)

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileCheck2
              aria-hidden="true"
              className="text-brand-primary size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Versi Proposal, Status Hold, &amp; Respons Klien</CardTitle>
          </div>
          <span className="text-ink-muted font-mono text-xs tabular-nums">
            {proposalVersions.length} versi terkirim
          </span>
        </div>
        <CardDescription>
          Setiap persetujuan membuat Versi Proposal baru yang bersifat tetap dan menahan slot
          kapasitas (Hold) selama masa berlaku.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {agreement ? (
          <Alert
            description={`Klien menyetujui penawaran senilai ${formatMoneyAmount(agreement.terms.amount, agreement.terms.currency)} pada ${formatDateTimeWib(agreement.acceptedAt)}.`}
            title="Kesepakatan resmi telah tercatat"
            variant="success"
            action={
              projectId ? (
                <Link
                  className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                  href={`/workspace/projects/${projectId}`}
                >
                  <span>Buka Pelacak Proyek</span>
                  <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                </Link>
              ) : undefined
            }
          />
        ) : null}

        {latestDeclinedProposal?.decline ? (
          <Alert
            title={`${DECLINE_DECISION_LABELS[latestDeclinedProposal.decline.decision]} (Proposal v${latestDeclinedProposal.version})`}
            variant="warning"
            description={
              latestDeclinedProposal.decline.note
                ? `Catatan klien: "${latestDeclinedProposal.decline.note}" · Dicatat ${formatDateTimeWib(latestDeclinedProposal.decline.declinedAt)}.`
                : `Dicatat pada ${formatDateTimeWib(latestDeclinedProposal.decline.declinedAt)} tanpa catatan tambahan.`
            }
          />
        ) : null}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="border-border-subtle bg-surface-subtle/40 space-y-2 rounded-xl border p-4 text-sm">
            <p className="text-ink-muted text-xs font-semibold tracking-wide uppercase">
              Proposal Aktif
            </p>
            {activeProposal ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <ProposalStatusBadge
                    status={activeProposal.status}
                    version={activeProposal.version}
                  />
                  <span className="text-ink-primary font-semibold tabular-nums">
                    {formatMoneyAmount(activeProposal.terms.amount, activeProposal.terms.currency)}
                  </span>
                </div>
                <p className="text-ink-secondary flex items-center gap-1.5 text-xs">
                  <Clock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                  <ActiveCountdownLabel expiresAt={activeProposal.expiresAt} />
                  <span>&middot; Berlaku hingga {formatDateTimeWib(activeProposal.expiresAt)}</span>
                </p>
              </div>
            ) : (
              <p className="text-ink-secondary text-xs">
                {commissionStatus === 'Open'
                  ? 'Belum ada Versi Proposal aktif saat ini.'
                  : 'Tidak ada Versi Proposal yang sedang menunggu keputusan klien.'}
              </p>
            )}
          </div>

          <div className="border-border-subtle bg-surface-subtle/40 space-y-2 rounded-xl border p-4 text-sm">
            <p className="text-ink-muted flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
              <Shield aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Status Hold Kapasitas</span>
            </p>
            {hold ? (
              <div className="space-y-1">
                <p className="text-ink-primary font-semibold">{HOLD_STATUS_LABELS[hold.status]}</p>
                <p className="text-ink-secondary flex items-center gap-1.5 text-xs">
                  <Calendar aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                  <span>{formatDateRangeId(hold.startDate, hold.deliveryDate)}</span>
                </p>
                {hold.status === 'Active' ? (
                  <p className="text-ink-muted text-xs">
                    Otomatis dilepas jika Proposal kedaluwarsa ({formatDateTimeWib(hold.expiresAt)})
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-ink-secondary text-xs">
                Tidak ada slot Hold aktif. Draf privat tidak menahan kapasitas ruang kerja.
              </p>
            )}
          </div>
        </div>

        {proposalVersions.length > 0 ? (
          <div className="space-y-2">
            <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
              Riwayat Versi Proposal
            </h3>
            <ol aria-label="Riwayat versi proposal" className="space-y-2.5">
              {proposalVersions.map(version => (
                <li
                  key={version.id}
                  className="border-border-subtle bg-surface-card space-y-2 rounded-xl border p-3.5 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <ProposalStatusBadge
                        size="sm"
                        status={version.status}
                        version={version.version}
                      />
                      <span className="text-ink-primary font-semibold tabular-nums">
                        {formatMoneyAmount(version.terms.amount, version.terms.currency)}
                      </span>
                      <span className="text-ink-muted text-xs">
                        {version.terms.startDate && version.terms.deliveryDate
                          ? `${formatDateId(version.terms.startDate, { style: 'medium' })} – ${formatDateId(version.terms.deliveryDate, { style: 'medium' })}`
                          : 'Tanpa tanggal khusus'}
                      </span>
                    </div>
                    <span className="text-ink-muted text-xs">
                      Dikirim {formatDateTimeWib(version.sentAt)}
                    </span>
                  </div>

                  {version.decline ? (
                    <div className="border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg flex items-start gap-2 rounded-lg border px-3 py-2 text-xs">
                      <MessageSquareWarning
                        aria-hidden="true"
                        className="text-feedback-warning-icon mt-0.5 size-3.5 shrink-0"
                        strokeWidth={1.75}
                      />
                      <div className="space-y-0.5">
                        <p className="font-semibold">
                          {DECLINE_DECISION_LABELS[version.decline.decision]} ·{' '}
                          {formatDateTimeWib(version.decline.declinedAt)}
                        </p>
                        {version.decline.note ? (
                          <p className="leading-relaxed whitespace-pre-line">
                            {version.decline.note}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {version.status === 'Accepted' ? (
                    <p className="text-feedback-success-fg flex items-center gap-1.5 text-xs font-medium">
                      <CheckCircle2
                        aria-hidden="true"
                        className="size-3.5 shrink-0"
                        strokeWidth={2}
                      />
                      <span>Disetujui klien menjadi Kesepakatan resmi.</span>
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
