'use client'

import type { ApiTransport, BriefQuestionType, PublicService } from '@/lib/api'

import {
  ArrowLeft,
  ArrowRight,
  Clock,
  FileText,
  HelpCircle,
  Image as ImageIcon,
  ShieldCheck,
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useState } from 'react'

import { PublicServiceShell } from '@/components/layouts'
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  EmptyState,
  ErrorState,
  Skeleton,
  SkeletonCard,
} from '@/components/ui'
import { getApiClient, isApiError, normalizeApiError } from '@/lib/api'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { cn } from '@/lib/cn'

export interface PublicServiceDetailViewProps {
  readonly api?: ApiTransport
  readonly designerSlug: string
  readonly serviceSlug: string
}

type DetailState =
  | { readonly status: 'loading' }
  | { readonly status: 'not_found' }
  | {
      readonly code: string
      readonly message: string
      readonly status: 'error'
      readonly title: string
    }
  | { readonly data: PublicService; readonly status: 'ready' }

const QUESTION_TYPE_LABELS: Readonly<Record<BriefQuestionType, string>> = {
  long_text: 'Jawaban panjang',
  short_text: 'Jawaban singkat',
  single_choice: 'Pilihan tunggal',
}

function formatDesignerDisplayName(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function SampleGallery({
  sampleUrls,
  serviceTitle,
}: {
  readonly sampleUrls: readonly string[]
  readonly serviceTitle: string
}) {
  const [selectedIndex, setSelectedIndex] = useState(0)
  const activeUrl = sampleUrls[selectedIndex] ?? sampleUrls[0]

  if (sampleUrls.length === 0 || !activeUrl) {
    return (
      <div className="border-border-subtle bg-surface-subtle/60 text-ink-muted flex aspect-16/10 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed px-6 text-center text-sm">
        <ImageIcon aria-hidden="true" className="size-6 shrink-0" strokeWidth={1.75} />
        <p>Desainer belum menambahkan galeri contoh karya untuk layanan ini.</p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="border-border-subtle bg-surface-card overflow-hidden rounded-2xl border shadow-xs">
        <div className="bg-surface-subtle aspect-16/10 w-full overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element -- Presigned R2 and data URLs cannot be statically optimized by next/image */}
          <img
            alt={`Contoh karya ${selectedIndex + 1} dari ${sampleUrls.length} untuk ${serviceTitle}`}
            className="size-full object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
            src={activeUrl}
          />
        </div>
      </div>

      {sampleUrls.length > 1 ? (
        <div
          aria-label="Pilih contoh karya"
          className="flex gap-2.5 overflow-x-auto pb-1"
          role="group"
        >
          {sampleUrls.map((url, index) => {
            const isSelected = index === selectedIndex
            return (
              <button
                key={url}
                aria-label={`Tampilkan contoh karya ${index + 1}`}
                aria-pressed={isSelected}
                type="button"
                onClick={() => setSelectedIndex(index)}
                className={cn(
                  'focus-visible:outline-ring-focus relative aspect-16/10 w-24 shrink-0 cursor-pointer overflow-hidden rounded-lg border transition-[border-color,opacity] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2',
                  isSelected
                    ? 'border-brand-primary ring-brand-primary/25 ring-2'
                    : 'border-border-subtle opacity-75 hover:opacity-100',
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- Presigned R2 and data URLs cannot be statically optimized by next/image */}
                <img
                  alt=""
                  className="size-full object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                  src={url}
                />
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

export function PublicServiceDetailView({
  api,
  designerSlug,
  serviceSlug,
}: PublicServiceDetailViewProps) {
  const client = api ?? getApiClient()
  const [state, setState] = useState<DetailState>({ status: 'loading' })
  const [reloadCount, setReloadCount] = useState(0)
  const [briefDialogOpen, setBriefDialogOpen] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function fetchService() {
      try {
        const data = await client.getPublicService(designerSlug, serviceSlug)
        if (!cancelled) {
          setState({ data, status: 'ready' })
        }
      } catch (error) {
        if (cancelled) {
          return
        }
        if (isApiError(error) && error.status === 404) {
          setState({ status: 'not_found' })
          return
        }
        const normalized = normalizeApiError(error, 'public')
        setState({
          code: normalized.code,
          message: normalized.message,
          status: 'error',
          title: normalized.title,
        })
      }
    }

    void fetchService()
    return () => {
      cancelled = true
    }
  }, [client, designerSlug, reloadCount, serviceSlug])

  const displayName = formatDesignerDisplayName(designerSlug)

  if (state.status === 'loading') {
    return (
      <PublicServiceShell
        designerHandle={designerSlug}
        designerName={displayName}
        footerMeta={null}
      >
        <div className="space-y-6">
          <Skeleton className="h-5 w-44" />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-8">
              <Skeleton className="aspect-16/10 w-full rounded-2xl" />
              <SkeletonCard />
            </div>
            <div className="lg:col-span-4">
              <SkeletonCard />
            </div>
          </div>
        </div>
      </PublicServiceShell>
    )
  }

  if (state.status === 'not_found') {
    return (
      <PublicServiceShell
        designerHandle={designerSlug}
        designerName={displayName}
        footerMeta={null}
      >
        <EmptyState
          description="Layanan yang Anda cari mungkin sudah diarsipkan atau tautannya tidak lagi berlaku."
          icon={<FileText aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
          title="Layanan tidak ditemukan"
          action={
            <Link
              className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center rounded-lg px-4 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
              href={`/designers/${designerSlug}`}
            >
              Lihat katalog desainer
            </Link>
          }
        />
      </PublicServiceShell>
    )
  }

  if (state.status === 'error') {
    return (
      <PublicServiceShell
        designerHandle={designerSlug}
        designerName={displayName}
        footerMeta={null}
      >
        <ErrorState
          description={state.message}
          errorCode={state.code}
          title={state.title}
          onRetry={() => {
            setState({ status: 'loading' })
            setReloadCount(count => count + 1)
          }}
        />
      </PublicServiceShell>
    )
  }

  const service = state.data
  const effectiveIntakeOpen = service.workspaceIntakeOpen && service.serviceIntakeOpen
  const startingPriceText = formatMoneyAmount(
    service.startingPrice.amount,
    service.startingPrice.currency,
  )

  const closedBanner = !effectiveIntakeOpen ? (
    <Alert
      title="Penerimaan brief untuk layanan ini sedang ditutup"
      variant="warning"
      description={
        !service.workspaceIntakeOpen
          ? 'Desainer sedang menutup penerimaan permintaan baru di seluruh ruang kerjanya. Detail layanan dan aturan tetap dapat Anda pelajari.'
          : 'Layanan ini sedang tidak menerima permintaan baru sementara waktu. Anda tetap dapat meninjau harga mulai, contoh karya, dan aturannya.'
      }
    />
  ) : undefined

  const aside = (
    <Card className="space-y-5" padding="lg" variant="elevated">
      <div className="space-y-1">
        <p className="text-ink-muted text-xs font-medium tracking-wide uppercase">Harga mulai</p>
        <p className="text-ink-primary text-2xl font-semibold tracking-tight tabular-nums">
          {startingPriceText}
        </p>
        <p className="text-ink-muted font-mono text-[11px]">
          Mata uang: {service.startingPrice.currency}
        </p>
      </div>

      <dl className="border-border-subtle space-y-3 border-y py-4 text-sm">
        <div className="flex items-start justify-between gap-3">
          <dt className="text-ink-secondary flex items-center gap-1.5">
            <Clock
              aria-hidden="true"
              className="text-ink-muted size-4 shrink-0"
              strokeWidth={1.75}
            />
            <span>Estimasi pengerjaan</span>
          </dt>
          <dd className="text-ink-primary text-end font-semibold tabular-nums">
            {service.estimatedTurnaroundDays} hari kerja
          </dd>
        </div>

        <div className="flex items-start justify-between gap-3">
          <dt className="text-ink-secondary flex items-center gap-1.5">
            <ShieldCheck
              aria-hidden="true"
              className="text-ink-muted size-4 shrink-0"
              strokeWidth={1.75}
            />
            <span>Revisi termasuk</span>
          </dt>
          <dd className="text-ink-primary text-end font-semibold tabular-nums">
            {service.policySummary.includedRevisions} kali
          </dd>
        </div>

        {service.policySummary.extraRevisionPrice !== undefined ? (
          <div className="flex items-start justify-between gap-3">
            <dt className="text-ink-secondary">Revisi tambahan</dt>
            <dd className="text-ink-primary text-end font-semibold tabular-nums">
              {formatMoneyAmount(
                service.policySummary.extraRevisionPrice,
                service.startingPrice.currency,
              )}
              /revisi
            </dd>
          </div>
        ) : null}
      </dl>

      <div className="space-y-2.5">
        <Button
          fullWidth
          disabled={!effectiveIntakeOpen}
          onClick={() => setBriefDialogOpen(true)}
          rightIcon={
            <ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          }
        >
          {effectiveIntakeOpen ? 'Ajukan brief' : 'Penerimaan sedang ditutup'}
        </Button>

        <p className="text-ink-muted text-xs leading-relaxed text-pretty">
          Estimasi hari kerja bukan janji tanggal selesai tetap. Mengajukan brief tidak langsung
          mengonfirmasi pemesanan sebelum Anda menyetujui Proposal resmi dari desainer.
        </p>
      </div>
    </Card>
  )

  return (
    <PublicServiceShell
      aside={aside}
      banner={closedBanner}
      designerHandle={designerSlug}
      designerName={displayName}
      footerMeta={`Mata uang layanan: ${service.startingPrice.currency}`}
      intakeOpen={effectiveIntakeOpen}
      subtitle={service.description}
      title={service.title}
      headerActions={
        <Link
          className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-9 items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
          href="/login"
        >
          Masuk Desainer
        </Link>
      }
    >
      <div className="space-y-6">
        <div>
          <Link
            className="text-ink-secondary hover:text-ink-primary focus-visible:outline-ring-focus inline-flex items-center gap-1.5 rounded-xs text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
            href={`/designers/${designerSlug}`}
          >
            <ArrowLeft aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <span>Lihat semua layanan @{designerSlug}</span>
          </Link>
        </div>

        <SampleGallery sampleUrls={service.sampleUrls} serviceTitle={service.title} />

        <Card>
          <CardHeader>
            <CardTitle>Ringkasan Aturan Layanan</CardTitle>
            <CardDescription>
              Ketentuan yang berlaku untuk layanan ini sebagai acuan sebelum Proposal disusun.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="border-border-subtle bg-surface-subtle/50 grid grid-cols-1 gap-3 rounded-xl border p-4 text-sm sm:grid-cols-2">
              <div>
                <p className="text-ink-muted text-xs">Kuota revisi termasuk</p>
                <p className="text-ink-primary mt-0.5 font-semibold tabular-nums">
                  {service.policySummary.includedRevisions} kali revisi minor
                </p>
              </div>
              <div>
                <p className="text-ink-muted text-xs">Tarif revisi tambahan</p>
                <p className="text-ink-primary mt-0.5 font-semibold tabular-nums">
                  {service.policySummary.extraRevisionPrice !== undefined
                    ? formatMoneyAmount(
                        service.policySummary.extraRevisionPrice,
                        service.startingPrice.currency,
                      )
                    : 'Disesuaikan pada Proposal'}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
                Ketentuan umum
              </p>
              <p className="text-ink-secondary text-sm leading-relaxed text-pretty whitespace-pre-line">
                {service.policySummary.terms ||
                  'Desainer akan merinci ketentuan lengkap di dalam Proposal resmi.'}
              </p>
            </div>
          </CardContent>
        </Card>

        {service.briefQuestions.length > 0 ? (
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <HelpCircle
                  aria-hidden="true"
                  className="text-brand-primary size-4.5 shrink-0"
                  strokeWidth={1.75}
                />
                <CardTitle>Pratinjau Pertanyaan Brief</CardTitle>
              </div>
              <CardDescription>
                Siapkan jawaban untuk pertanyaan berikut saat Anda mengajukan brief layanan ini.
              </CardDescription>
            </CardHeader>

            <CardContent>
              <ol className="space-y-3">
                {service.briefQuestions.map((question, index) => (
                  <li
                    key={question.key}
                    className="border-border-subtle bg-surface-subtle/40 space-y-2 rounded-xl border p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="text-ink-primary text-sm font-medium">
                        {index + 1}. {question.prompt}
                      </p>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="border-border-subtle bg-surface-card text-ink-secondary rounded-md border px-2 py-0.5 text-[11px]">
                          {QUESTION_TYPE_LABELS[question.type]}
                        </span>
                        <span
                          className={cn(
                            'rounded-md border px-2 py-0.5 text-[11px] font-medium',
                            question.required
                              ? 'border-brand-primary-border bg-brand-primary-soft text-brand-primary'
                              : 'border-border-subtle bg-surface-card text-ink-muted',
                          )}
                        >
                          {question.required ? 'Wajib' : 'Opsional'}
                        </span>
                      </div>
                    </div>

                    {question.type === 'single_choice' ? (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {question.options.map(option => (
                          <span
                            key={option}
                            className="border-border-strong bg-surface-card text-ink-secondary rounded-full border px-2.5 py-0.5 text-xs"
                          >
                            {option}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        ) : null}
      </div>

      <Dialog
        description="Halaman publik layanan sudah siap dihubungkan ke formulir pengajuan brief pada tahap D2."
        open={briefDialogOpen}
        size="sm"
        title={`Ajukan brief untuk ${service.title}`}
        onClose={() => setBriefDialogOpen(false)}
        footer={
          <Button variant="primary" onClick={() => setBriefDialogOpen(false)}>
            Mengerti
          </Button>
        }
      >
        <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
          Formulir pengajuan brief interaktif (unggah referensi hingga 5 berkas, pertanyaan khusus,
          dan tautan verifikasi tamu) diimplementasikan pada modul D2 (#16). Pengajuan brief tidak
          langsung mengonfirmasi pemesanan sebelum Proposal disepakati.
        </p>
      </Dialog>
    </PublicServiceShell>
  )
}
