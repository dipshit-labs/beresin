'use client'

import type { ReactNode } from 'react'

import { cn } from 'cn'
import { useTranslations } from 'next-intl'
import Link from 'next/link'

import { BrandMark } from '@/components/brand/brand-mark'

export interface AccountShellProps {
  readonly children: ReactNode
  readonly headerRight?: ReactNode
  readonly liveMessage?: string
  readonly routeLabel?: string
  readonly surface?: 'public' | 'work'
}

export function AccountShell({
  children,
  headerRight,
  liveMessage = '',
  routeLabel,
  surface = 'public',
}: AccountShellProps) {
  const t = useTranslations('accountAuth.shell')
  const isWork = surface === 'work'

  return (
    <div
      className={cn(
        'text-ink-primary flex min-h-dvh flex-col',
        isWork ? 'bg-surface-work' : 'bg-surface-canvas',
      )}
    >
      <a
        className="bg-ink text-ink-inverse focus-visible:outline-ring-focus fixed inset-s-4 -top-24 z-50 rounded-lg px-4 py-2.5 text-sm font-semibold no-underline focus-visible:top-3 focus-visible:outline-3 focus-visible:outline-offset-2"
        href="#main-content"
      >
        {t('skipToMain')}
      </a>

      {/* Pre-mounted polite live region for dynamic status announcements */}
      <div aria-atomic="true" aria-live="polite" className="sr-only" role="status">
        {liveMessage}
      </div>

      <header
        className={cn(
          'border-border-subtle sticky top-0 z-40 border-b backdrop-blur-md',
          isWork ? 'bg-surface-card/95' : 'bg-surface-canvas/95',
        )}
      >
        <div
          className={cn(
            'mx-auto flex w-full max-w-[1120px] items-center justify-between gap-3 px-4 sm:px-6',
            isWork ? 'h-14' : 'h-16',
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            <Link
              aria-label={t('brandAriaLabel')}
              className="focus-visible:outline-ring-focus inline-flex shrink-0 items-center rounded-md px-0.5 py-1 no-underline focus-visible:outline-3 focus-visible:outline-offset-2"
              href="/"
            >
              <BrandMark priority size="md" />
            </Link>

            {routeLabel ? (
              <>
                <span
                  aria-hidden="true"
                  className="bg-border-subtle hidden h-5 w-px shrink-0 sm:inline-block"
                />
                <span className="text-ink-secondary hidden truncate text-sm font-semibold sm:inline">
                  {routeLabel}
                </span>
              </>
            ) : null}
          </div>

          {headerRight ? (
            <div className="flex shrink-0 items-center gap-2">{headerRight}</div>
          ) : null}
        </div>
      </header>

      <main
        className="flex-1 px-4 py-8 focus:outline-none sm:px-6 sm:py-10"
        id="main-content"
        tabIndex={-1}
      >
        {children}
      </main>
    </div>
  )
}
