'use client'

import type { Recommendation } from '@/lib/api'

import { AlertTriangle, Calendar, ListChecks, Lock, Sparkles, Wallet } from 'lucide-react'

import { Alert, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui'
import { BRIEF_GAP_TOPIC_LABELS } from '@/features/guest-portal/guest-verification-helpers'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { formatDateId } from '@/lib/format'

import { WARNING_CODE_LABELS } from './inbox-helpers'

export interface RecommendationSnapshotCardProps {
  readonly snapshot?: Recommendation
}

function UsageRightsText({
  kind,
}: {
  readonly kind: Recommendation['recommendation']['usageRights']['kind']
}) {
  if (kind === 'Commercial') {
    return 'Komersial'
  }
  if (kind === 'Personal') {
    return 'Pribadi'
  }
  return 'Belum pasti'
}

export function RecommendationSnapshotCard({ snapshot }: RecommendationSnapshotCardProps) {
  if (!snapshot) {
    return (
      <Card aria-label="Snapshot Rekomendasi AI" className="h-full" role="region" variant="default">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Sparkles
              aria-hidden="true"
              className="text-ink-muted size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Snapshot Rekomendasi AI</CardTitle>
          </div>
          <CardDescription>
            Belum ada snapshot rekomendasi AI pada komisi ini. Anda tetap dapat menyusun dan
            menyimpan Draf secara manual di kolom editor.
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }

  const { quote, recommendation, schedule, unknowns, warnings } = snapshot
  const currency = quote.currency
  const overlapCount = schedule.capacity.overlappingCommitments.length

  return (
    <Card aria-label="Snapshot Rekomendasi AI" className="h-full" role="region" variant="default">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles
              aria-hidden="true"
              className="text-brand-primary size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Snapshot Rekomendasi AI</CardTitle>
          </div>
          <span className="border-border-subtle bg-surface-subtle text-ink-secondary inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium">
            <Lock aria-hidden="true" className="size-3 shrink-0" strokeWidth={1.75} />
            <span>Hanya baca · Tetap</span>
          </span>
        </div>
        <CardDescription>
          Snapshot rekomendasi awal dari Commission Agent bersifat tetap dan tidak berubah saat Anda
          menyunting Draf.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5 text-sm">
        <div className="border-border-subtle bg-surface-subtle/50 rounded-xl border p-3.5">
          <p className="text-ink-muted text-xs font-medium">Ringkasan rekomendasi</p>
          <p className="text-ink-primary mt-1 leading-relaxed text-pretty">
            {recommendation.summary}
          </p>
        </div>

        {warnings.length > 0 ? (
          <div className="space-y-2">
            {warnings.map(warning => (
              <Alert
                key={`${warning.code}-${warning.message}`}
                description={warning.message}
                title={WARNING_CODE_LABELS[warning.code]}
                variant="warning"
              />
            ))}
          </div>
        ) : null}

        {unknowns.length > 0 ? (
          <div className="border-feedback-warning-border bg-feedback-warning-bg/60 space-y-2 rounded-xl border p-3.5">
            <p className="text-feedback-warning-fg flex items-center gap-1.5 text-xs font-semibold">
              <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Detail yang belum terjawab di Brief</span>
            </p>
            <ul className="text-feedback-warning-fg list-disc space-y-1 ps-4 text-xs">
              {unknowns.map(item => (
                <li key={`${item.topic}-${item.description}`}>
                  <span className="font-semibold">{BRIEF_GAP_TOPIC_LABELS[item.topic]}:</span>{' '}
                  {item.description}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="space-y-2">
          <h3 className="text-ink-primary flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
            <Wallet aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Rincian Estimasi Harga ({currency})</span>
          </h3>
          <dl className="border-border-subtle bg-surface-card space-y-2 rounded-xl border p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">Harga dasar layanan</dt>
              <dd className="text-ink-primary font-medium tabular-nums">
                {formatMoneyAmount(quote.baseAmount, currency)}
              </dd>
            </div>
            {quote.addOns.map(addOn => (
              <div key={addOn.id} className="flex items-center justify-between gap-2">
                <dt className="text-ink-muted">Add-on: {addOn.label}</dt>
                <dd className="text-ink-primary font-medium tabular-nums">
                  {formatMoneyAmount(addOn.amount, currency)}
                </dd>
              </div>
            ))}
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">Biaya hak penggunaan</dt>
              <dd className="text-ink-primary font-medium tabular-nums">
                {quote.usageRightsAmount === null
                  ? 'Belum dapat dihitung'
                  : formatMoneyAmount(quote.usageRightsAmount, currency)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-muted">Biaya percepatan (rush fee)</dt>
              <dd className="text-ink-primary font-medium tabular-nums">
                {formatMoneyAmount(quote.rushFeeAmount, currency)}
              </dd>
            </div>
            <div className="border-border-subtle flex items-center justify-between gap-2 border-t pt-2 text-sm">
              <dt className="text-ink-primary font-semibold">Total rekomendasi</dt>
              <dd className="text-ink-primary font-semibold tabular-nums">
                {quote.totalAmount === null
                  ? 'Belum terselesaikan'
                  : formatMoneyAmount(quote.totalAmount, currency)}
              </dd>
            </div>
          </dl>
        </div>

        <div className="space-y-2">
          <h3 className="text-ink-primary flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
            <Calendar aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Proyeksi Jadwal & Kapasitas</span>
          </h3>
          <dl className="border-border-subtle bg-surface-card grid grid-cols-1 gap-2.5 rounded-xl border p-3.5 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-ink-muted">Usulan mulai & kirim</dt>
              <dd className="text-ink-primary mt-0.5 font-medium">
                {formatDateId(schedule.proposedStartDate, { style: 'medium' })} &ndash;{' '}
                {formatDateId(schedule.proposedDeliveryDate, { style: 'medium' })}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">
                Estimasi standar ({schedule.turnaroundWorkingDays} hari kerja)
              </dt>
              <dd className="text-ink-primary mt-0.5 font-medium">
                {formatDateId(schedule.projectedDeliveryDate, { style: 'medium' })}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">Pengiriman tercepat yang realistis</dt>
              <dd className="text-ink-primary mt-0.5 font-medium">
                {formatDateId(schedule.earliestFeasibleDeliveryDate, { style: 'medium' })}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">Beban jadwal tumpang tindih</dt>
              <dd className="text-ink-primary mt-0.5 font-medium tabular-nums">
                {overlapCount} komitmen aktif
                {schedule.capacity.softLimit !== null
                  ? ` (batas lunak: ${schedule.capacity.softLimit})`
                  : ' (batas lunak nonaktif)'}
              </dd>
            </div>
          </dl>
        </div>

        <div className="space-y-2">
          <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
            Ruang Lingkup, Hak Pakai, & Revisi
          </h3>
          <p className="text-ink-secondary leading-relaxed text-pretty">
            {recommendation.scope.description}
          </p>
          <p className="text-ink-secondary text-xs">
            <span className="text-ink-primary font-semibold">Hak pakai:</span>{' '}
            <UsageRightsText kind={recommendation.usageRights.kind} />
            {recommendation.usageRights.terms ? ` — ${recommendation.usageRights.terms}` : ''}
          </p>
          <p className="text-ink-secondary text-xs tabular-nums">
            <span className="text-ink-primary font-semibold">Revisi termasuk:</span>{' '}
            {recommendation.revisions.includedRevisions} kali
            {recommendation.revisions.extraRevisionPrice !== undefined
              ? ` · Tambahan ${formatMoneyAmount(recommendation.revisions.extraRevisionPrice, currency)}`
              : ''}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="border-border-subtle bg-surface-subtle/40 space-y-1.5 rounded-xl border p-3">
            <p className="text-ink-primary text-xs font-semibold">Hasil akhir (Deliverables)</p>
            {recommendation.scope.deliverables.length > 0 ? (
              <ul className="text-ink-secondary list-disc space-y-1 ps-4 text-xs">
                {recommendation.scope.deliverables.map(item => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-muted text-xs">Belum ditentukan.</p>
            )}
          </div>

          <div className="border-border-subtle bg-surface-subtle/40 space-y-1.5 rounded-xl border p-3">
            <p className="text-ink-primary flex items-center gap-1 text-xs font-semibold">
              <ListChecks aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Tahapan (Milestones)</span>
            </p>
            {recommendation.milestoneLabels.length > 0 ? (
              <ol className="text-ink-secondary list-decimal space-y-1 ps-4 text-xs">
                {recommendation.milestoneLabels.map(label => (
                  <li key={label}>{label}</li>
                ))}
              </ol>
            ) : (
              <p className="text-ink-muted text-xs">Belum ditentukan.</p>
            )}
          </div>
        </div>

        {recommendation.scope.exclusions.length > 0 ? (
          <div className="space-y-1">
            <p className="text-ink-muted text-xs font-semibold">Di luar ruang lingkup</p>
            <ul className="text-ink-secondary list-disc space-y-0.5 ps-4 text-xs">
              {recommendation.scope.exclusions.map(item => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
