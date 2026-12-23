import type { ReactNode } from 'react'

import { ShieldCheck } from 'lucide-react'
import Link from 'next/link'

import { BrandMark } from '@/components/brand/brand-mark'
import { cn } from '@/lib/cn'

export interface GuestPortalShellProps {
  banner?: ReactNode
  children: ReactNode
  className?: string
  designerName?: string
  headerActions?: ReactNode
  homeHref?: string
  referenceLabel?: string
  serviceTitle: string
  statusBar?: ReactNode
  summary?: ReactNode
  verified?: boolean
}

export function GuestPortalShell({
  banner,
  children,
  className,
  designerName,
  headerActions,
  homeHref = '/',
  referenceLabel,
  serviceTitle,
  statusBar,
  summary,
  verified = true,
}: GuestPortalShellProps) {
  return (
    <div className={cn('bg-surface-canvas text-ink-primary flex min-h-dvh flex-col', className)}>
      <a
        className="bg-brand-primary text-brand-primary-foreground focus:outline-ring-focus fixed -top-16 left-3 z-50 rounded-lg px-4 py-2 text-sm font-medium transition-[top] focus:top-3 focus:outline-2 focus:outline-offset-2"
        href="#portal-klien"
      >
        Lewati ke konten portal klien
      </a>

      <header className="border-border-subtle bg-surface-card border-b">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Link
                aria-label="Beranda Beresin"
                className="focus-visible:outline-ring-focus rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
                href={homeHref}
              >
                <BrandMark size="sm" />
              </Link>

              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
                  verified
                    ? 'border-brand-accent/35 bg-brand-accent-soft text-brand-accent-foreground'
                    : 'border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg',
                )}
              >
                <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                {verified ? 'Portal klien privat' : 'Perlu verifikasi tautan'}
              </span>
            </div>

            {headerActions ? <div className="flex items-center gap-2">{headerActions}</div> : null}
          </div>

          <div className="border-border-subtle flex flex-col gap-2.5 border-t pt-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="text-ink-muted flex flex-wrap items-center gap-2 text-xs">
                {designerName ? <span>Desainer: {designerName}</span> : null}
                {designerName && referenceLabel ? <span aria-hidden="true">&middot;</span> : null}
                {referenceLabel ? <span className="font-mono">{referenceLabel}</span> : null}
              </div>
              <h1 className="text-ink-primary truncate text-xl font-semibold tracking-tight sm:text-2xl">
                {serviceTitle}
              </h1>
            </div>

            {statusBar ? (
              <div className="flex flex-wrap items-center gap-2">{statusBar}</div>
            ) : null}
          </div>
        </div>
      </header>

      {banner ? (
        <div className="border-border-subtle bg-surface-subtle/70 border-b">
          <div className="mx-auto w-full max-w-5xl px-4 py-3 sm:px-6 lg:px-8">{banner}</div>
        </div>
      ) : null}

      <main
        className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8"
        id="portal-klien"
      >
        {summary ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-8">
            <div className="min-w-0 lg:col-span-8">{children}</div>
            <aside className="min-w-0 lg:sticky lg:top-6 lg:col-span-4">{summary}</aside>
          </div>
        ) : (
          children
        )}
      </main>

      <footer className="border-border-subtle bg-surface-card border-t">
        <div className="text-ink-muted mx-auto flex w-full max-w-5xl flex-col items-center justify-between gap-2 p-4 text-center text-xs sm:flex-row sm:px-6 sm:text-left lg:px-8">
          <p>Tautan privat ini tetap sama dari pengajuan brief hingga penyerahan akhir proyek.</p>
          <p className="font-mono text-[11px]">Akses khusus tamu terverifikasi</p>
        </div>
      </footer>
    </div>
  )
}
