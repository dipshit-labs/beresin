import type { Agreement, Project } from '@/lib/api'

import { Calendar, CheckCircle2, ListChecks, ShieldCheck } from 'lucide-react'

import {
  Alert,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ProjectStatusBadge,
} from '@/components/ui'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { cn } from '@/lib/cn'
import { formatDateId, formatDateTimeWib } from '@/lib/format'

import { MILESTONE_STATUS_LABELS } from './guest-verification-helpers'

export interface AgreementSummaryCardProps {
  readonly agreement: Agreement
  readonly project: Project
}

function hasAcceptedTermChanges(agreement: Agreement, project: Project): boolean {
  const original = agreement.terms
  const current = project.currentTerms
  return (
    original.amount !== current.amount ||
    original.scope !== current.scope ||
    original.deliveryDate !== current.deliveryDate
  )
}

function OriginalAgreementComparison({ agreement }: { readonly agreement: Agreement }) {
  const original = agreement.terms
  return (
    <div className="border-border-subtle bg-surface-subtle/35 space-y-2 rounded-xl border p-3.5 text-xs">
      <p className="text-ink-muted font-semibold tracking-wide uppercase">
        Ketentuan Kesepakatan Awal (Agreement Asli)
      </p>
      <p className="text-ink-muted leading-relaxed">
        Ketentuan proyek aktif di atas telah diperbarui melalui Penawaran Perubahan yang disetujui.
        Catatan Kesepakatan awal tetap tersimpan tanpa diubah:
      </p>
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <dt className="text-ink-muted">Harga awal disepakati</dt>
          <dd className="text-ink-primary font-semibold tabular-nums">
            {formatMoneyAmount(original.amount, original.currency)}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted">Target pengiriman awal</dt>
          <dd className="text-ink-primary font-medium">
            {original.deliveryDate ? formatDateId(original.deliveryDate) : 'Tanggal fleksibel'}
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-ink-muted">Ruang lingkup awal</dt>
          <dd className="text-ink-secondary whitespace-pre-line">{original.scope}</dd>
        </div>
      </dl>
    </div>
  )
}

export function AgreementSummaryCard({ agreement, project }: AgreementSummaryCardProps) {
  const terms = project.currentTerms
  const usageRightsLabel = terms.usageRights === 'Commercial' ? 'Komersial' : 'Pribadi'
  const showOriginalAgreement = hasAcceptedTermChanges(agreement, project)

  return (
    <Card padding="lg" variant="elevated">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <CheckCircle2
                aria-hidden="true"
                className="text-feedback-success-icon size-5 shrink-0"
                strokeWidth={1.75}
              />
              <CardTitle>Kesepakatan & Progres Proyek</CardTitle>
            </div>
            <CardDescription>
              Disepakati pada {formatDateTimeWib(agreement.acceptedAt)}. Halaman privat ini tetap
              menjadi rujukan utama hingga penyerahan akhir selesai.
            </CardDescription>
          </div>
          <ProjectStatusBadge showCategory status={project.status} />
        </div>
      </CardHeader>

      <CardContent className="mt-5 space-y-5">
        {project.revisionLimitReached && project.status !== 'Completed' ? (
          <Alert
            description="Jatah revisi termasuk dalam kesepakatan sudah terpakai penuh. Jika diperlukan penyesuaian lingkup, biaya, atau jadwal tambahan, desainer dapat mengajukan Penawaran Perubahan untuk Anda tinjau."
            title={`Batas revisi termasuk telah tercapai (${project.usedRevisions}/${terms.includedRevisions})`}
            variant="warning"
          />
        ) : null}

        <dl className="border-border-subtle bg-surface-subtle/50 grid grid-cols-1 gap-4 rounded-xl border p-4 sm:grid-cols-3">
          <div>
            <dt className="text-ink-muted text-xs">Nilai kesepakatan aktif</dt>
            <dd className="text-ink-primary mt-0.5 text-lg font-semibold tabular-nums">
              {formatMoneyAmount(terms.amount, terms.currency)}
            </dd>
            <dd className="text-ink-muted font-mono text-[11px]">{terms.currency}</dd>
          </div>

          <div>
            <dt className="text-ink-muted flex items-center gap-1 text-xs">
              <Calendar aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Target pengiriman</span>
            </dt>
            <dd className="text-ink-primary mt-0.5 text-sm font-semibold">
              {terms.deliveryDate ? formatDateId(terms.deliveryDate) : 'Tanggal fleksibel'}
            </dd>
          </div>

          <div>
            <dt className="text-ink-muted flex items-center gap-1 text-xs">
              <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Penggunaan & revisi</span>
            </dt>
            <dd className="text-ink-primary mt-0.5 text-sm font-semibold">{usageRightsLabel}</dd>
            <dd className="text-ink-muted text-xs tabular-nums">
              Revisi terpakai: {project.usedRevisions}/{terms.includedRevisions}
            </dd>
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

        {showOriginalAgreement ? <OriginalAgreementComparison agreement={agreement} /> : null}

        <div className="space-y-2.5">
          <h3 className="text-ink-primary flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
            <ListChecks aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Tahapan Proyek (Milestones)</span>
          </h3>

          {project.milestones.length === 0 ? (
            <p className="text-ink-muted text-xs">Belum ada tahapan yang ditetapkan.</p>
          ) : (
            <ol className="space-y-2">
              {project.milestones.map((milestone, index) => (
                <li
                  key={milestone.id}
                  className="border-border-subtle bg-surface-card flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm"
                >
                  <span className="text-ink-primary min-w-0 font-medium">
                    {index + 1}. {milestone.label}
                  </span>
                  <span
                    className={cn(
                      'shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium',
                      milestone.status === 'Done'
                        ? 'border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg'
                        : milestone.status === 'In Progress'
                          ? 'border-brand-primary-border bg-brand-primary-soft text-brand-primary'
                          : 'border-border-subtle bg-surface-subtle text-ink-secondary',
                    )}
                  >
                    {MILESTONE_STATUS_LABELS[milestone.status]}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
