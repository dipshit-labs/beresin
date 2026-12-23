import type { ReactNode } from 'react'

import Link from 'next/link'

import { BrandMark } from '@/components/brand/brand-mark'
import { cn } from '@/lib/cn'

export interface PublicServiceShellProps {
  aside?: ReactNode
  banner?: ReactNode
  children: ReactNode
  className?: string
  designerHandle?: string
  designerName?: string
  footerMeta?: string | null
  footerNote?: string
  headerActions?: ReactNode
  homeHref?: string
  intakeOpen?: boolean
  subtitle?: string
  title?: string
}

function IntakeStatusPill({ intakeOpen }: { intakeOpen: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium',
        intakeOpen
          ? 'border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg'
          : 'border-border-strong bg-surface-subtle text-ink-secondary',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-1.5 rounded-full',
          intakeOpen ? 'bg-feedback-success-icon' : 'bg-ink-muted',
        )}
      />
      {intakeOpen ? 'Penerimaan dibuka' : 'Penerimaan ditutup'}
    </span>
  )
}

export function PublicServiceShell({
  aside,
  banner,
  children,
  className,
  designerHandle,
  designerName,
  footerMeta = 'Mata uang bawaan: IDR · Zona waktu WIB',
  footerNote = 'Halaman layanan publik oleh Beresin. Urusannya beres, fokusmu berkarya.',
  headerActions,
  homeHref = '/',
  intakeOpen,
  subtitle,
  title,
}: PublicServiceShellProps) {
  return (
    <div className={cn('bg-surface-canvas text-ink-primary flex min-h-dvh flex-col', className)}>
      <a
        className="bg-brand-primary text-brand-primary-foreground focus:outline-ring-focus fixed -top-16 left-3 z-50 rounded-lg px-4 py-2 text-sm font-medium transition-[top] focus:top-3 focus:outline-2 focus:outline-offset-2"
        href="#konten-utama"
      >
        Lewati ke konten utama
      </a>

      <header className="border-border-hairline bg-surface-card/85 sticky top-0 z-30 border-b backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              aria-label="Beranda Beresin"
              className="focus-visible:outline-ring-focus rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
              href={homeHref}
            >
              <BrandMark size="sm" />
            </Link>

            {designerName ? (
              <>
                <span
                  aria-hidden="true"
                  className="bg-border-strong hidden h-4 w-px sm:inline-block"
                />
                <div className="hidden min-w-0 sm:block">
                  <p className="text-ink-primary truncate text-sm font-medium">{designerName}</p>
                  {designerHandle ? (
                    <p className="text-ink-muted truncate font-mono text-[11px]">
                      @{designerHandle}
                    </p>
                  ) : null}
                </div>
              </>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {typeof intakeOpen === 'boolean' ? <IntakeStatusPill intakeOpen={intakeOpen} /> : null}
            {headerActions}
          </div>
        </div>
      </header>

      {banner ? (
        <div className="border-border-hairline bg-surface-subtle/70 border-b">
          <div className="mx-auto w-full max-w-6xl px-4 py-3 sm:px-6 lg:px-8">{banner}</div>
        </div>
      ) : null}

      <main
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10 lg:px-8 lg:py-12"
        id="konten-utama"
      >
        {title || subtitle ? (
          <div className="mb-8 max-w-2xl space-y-2.5 sm:mb-10">
            {title ? (
              <h1 className="text-ink-primary text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
                {title}
              </h1>
            ) : null}
            {subtitle ? (
              <p className="text-ink-secondary text-sm leading-relaxed text-pretty sm:text-base">
                {subtitle}
              </p>
            ) : null}
          </div>
        ) : null}

        {aside ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start lg:gap-8">
            <div className="min-w-0 lg:col-span-8">{children}</div>
            <aside className="min-w-0 lg:sticky lg:top-24 lg:col-span-4">{aside}</aside>
          </div>
        ) : (
          children
        )}
      </main>

      <footer className="border-border-hairline bg-surface-card border-t">
        <div className="text-ink-muted mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-2 px-4 py-6 text-center text-xs sm:flex-row sm:px-6 sm:text-left lg:px-8">
          <p>{footerNote}</p>
          {footerMeta ? <p className="font-mono text-[11px]">{footerMeta}</p> : null}
        </div>
      </footer>
    </div>
  )
}
