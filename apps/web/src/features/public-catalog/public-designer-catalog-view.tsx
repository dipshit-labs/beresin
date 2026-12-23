'use client'

import type { ApiTransport, PublicServiceList } from '@/lib/api'

import { ArrowRight, Briefcase, Clock, Image as ImageIcon } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useState } from 'react'

import { PublicServiceShell } from '@/components/layouts'
import {
  Alert,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  SkeletonCard,
} from '@/components/ui'
import { getApiClient, isApiError, normalizeApiError } from '@/lib/api'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { cn } from '@/lib/cn'

export interface PublicDesignerCatalogViewProps {
  readonly api?: ApiTransport
  readonly designerSlug: string
}

type LoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'not_found' }
  | {
      readonly code: string
      readonly message: string
      readonly status: 'error'
      readonly title: string
    }
  | { readonly data: PublicServiceList; readonly status: 'ready' }

function formatDesignerDisplayName(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

export function PublicDesignerCatalogView({ api, designerSlug }: PublicDesignerCatalogViewProps) {
  const client = api ?? getApiClient()
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [reloadCount, setReloadCount] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function fetchCatalog() {
      try {
        const data = await client.listPublicServices(designerSlug)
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

    void fetchCatalog()
    return () => {
      cancelled = true
    }
  }, [client, designerSlug, reloadCount])

  const displayName = formatDesignerDisplayName(designerSlug)
  const workspaceIntakeOpen = state.status === 'ready' ? state.data.workspaceIntakeOpen : undefined
  const catalogCurrency =
    state.status === 'ready' ? state.data.services[0]?.startingPrice.currency : undefined
  const footerMeta = catalogCurrency ? `Mata uang katalog: ${catalogCurrency}` : null

  const closedBanner =
    state.status === 'ready' && !state.data.workspaceIntakeOpen ? (
      <Alert
        description="Desainer sedang menutup penerimaan permintaan baru secara global. Anda tetap dapat meninjau daftar layanan, contoh karya, harga mulai, dan aturan layanan."
        title="Penerimaan permintaan sedang ditutup"
        variant="warning"
      />
    ) : undefined

  return (
    <PublicServiceShell
      banner={closedBanner}
      designerHandle={designerSlug}
      designerName={displayName}
      footerMeta={footerMeta}
      intakeOpen={workspaceIntakeOpen}
      subtitle="Tinjau daftar layanan, contoh karya, estimasi waktu pengerjaan, dan aturan layanan sebelum mengajukan brief."
      title={`Layanan dari ${displayName}`}
      headerActions={
        <Link
          className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-9 items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
          href="/login"
        >
          Masuk Desainer
        </Link>
      }
    >
      {state.status === 'loading' ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : state.status === 'not_found' ? (
        <EmptyState
          description={`Halaman katalog untuk @${designerSlug} tidak ditemukan atau belum tersedia.`}
          icon={<Briefcase aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
          title="Halaman desainer tidak ditemukan"
          action={
            <Link
              className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center rounded-lg px-4 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
              href="/"
            >
              Kembali ke beranda
            </Link>
          }
        />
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
      ) : state.data.services.length === 0 ? (
        <EmptyState
          description="Desainer ini belum memublikasikan layanan aktif di katalognya."
          icon={<Briefcase aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
          title="Belum ada layanan yang tersedia"
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {state.data.services.map(service => {
            const effectiveOpen = state.data.workspaceIntakeOpen && service.serviceIntakeOpen
            const coverUrl = service.sampleUrls[0]

            return (
              <Card
                key={service.slug}
                className="flex flex-col overflow-hidden"
                padding="none"
                variant="interactive"
              >
                <div className="bg-surface-subtle relative aspect-16/10 w-full overflow-hidden">
                  {coverUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- Presigned R2 and data URLs cannot be statically optimized by next/image
                    <img
                      alt={`Contoh karya untuk ${service.title}`}
                      className="size-full object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                      src={coverUrl}
                    />
                  ) : (
                    <div className="text-ink-muted flex size-full flex-col items-center justify-center gap-1.5 text-xs">
                      <ImageIcon
                        aria-hidden="true"
                        className="size-5 shrink-0"
                        strokeWidth={1.75}
                      />
                      <span>Contoh karya menyusul</span>
                    </div>
                  )}

                  <div className="absolute top-3 right-3">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium shadow-xs backdrop-blur-xs',
                        effectiveOpen
                          ? 'border-feedback-success-border bg-feedback-success-bg/95 text-feedback-success-fg'
                          : 'border-feedback-warning-border bg-feedback-warning-bg/95 text-feedback-warning-fg',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-1.5 rounded-full',
                          effectiveOpen ? 'bg-feedback-success-icon' : 'bg-feedback-warning-icon',
                        )}
                      />
                      {effectiveOpen ? 'Penerimaan dibuka' : 'Penerimaan ditutup'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-1 flex-col p-5">
                  <CardHeader>
                    <CardTitle>{service.title}</CardTitle>
                  </CardHeader>

                  <CardContent className="mt-2.5 flex-1 space-y-4">
                    <p className="text-ink-secondary line-clamp-3 text-sm leading-relaxed text-pretty">
                      {service.description}
                    </p>

                    <dl className="border-border-subtle bg-surface-subtle/50 grid grid-cols-2 gap-3 rounded-lg border p-3 text-xs">
                      <div>
                        <dt className="text-ink-muted">Harga mulai</dt>
                        <dd className="text-ink-primary mt-0.5 text-sm font-semibold tabular-nums">
                          {formatMoneyAmount(
                            service.startingPrice.amount,
                            service.startingPrice.currency,
                          )}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink-muted">Estimasi</dt>
                        <dd className="text-ink-primary mt-0.5 flex items-center gap-1 font-medium tabular-nums">
                          <Clock aria-hidden="true" className="text-ink-muted size-3.5 shrink-0" />
                          {service.estimatedTurnaroundDays} hari kerja
                        </dd>
                      </div>
                    </dl>
                  </CardContent>

                  <CardFooter className="mt-4 justify-end pt-3">
                    <Link
                      className="text-brand-primary focus-visible:outline-ring-focus inline-flex items-center gap-1.5 rounded-md text-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
                      href={`/designers/${designerSlug}/services/${service.slug}`}
                    >
                      <span>Lihat detail layanan</span>
                      <ArrowRight
                        aria-hidden="true"
                        className="size-4 shrink-0"
                        strokeWidth={1.75}
                      />
                    </Link>
                  </CardFooter>
                </div>
              </Card>
            )
          })}
        </div>
      )}
    </PublicServiceShell>
  )
}
