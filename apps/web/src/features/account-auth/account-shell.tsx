'use client'

import type { ReactNode } from 'react'

import Image from 'next/image'
import Link from 'next/link'

import { M01_STYLES } from './m01-styles'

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
  const isWork = surface === 'work'

  return (
    <div
      data-m01-surface={surface}
      className={
        isWork
          ? 'bg-warm-work text-warm-ink flex min-h-dvh flex-col'
          : 'bg-warm-canvas text-warm-ink flex min-h-dvh flex-col'
      }
    >
      <a className={M01_STYLES.skipLink} href="#main-content">
        Lewati ke konten utama
      </a>

      {/* Pre-mounted polite live region for dynamic status announcements */}
      <div aria-atomic="true" aria-live="polite" className="sr-only" role="status">
        {liveMessage}
      </div>

      <header
        className={
          isWork
            ? 'border-warm-ink/11 sticky top-0 z-40 border-b bg-white/96 backdrop-blur-md'
            : 'border-warm-ink/11 bg-warm-canvas/94 sticky top-0 z-40 border-b backdrop-blur-md'
        }
      >
        <div
          className={
            isWork
              ? 'mx-auto flex h-14 w-full max-w-[1120px] items-center justify-between gap-3 px-4 sm:px-6'
              : 'mx-auto flex h-16 w-full max-w-[1120px] items-center justify-between gap-3 px-4 sm:px-6'
          }
        >
          <div className="flex min-w-0 items-center gap-3">
            <Link
              aria-label="Beranda Beresin"
              className="font-display text-warm-ink inline-flex shrink-0 items-center gap-2 rounded-md px-0.5 py-1 text-[1.35rem] leading-none font-extrabold tracking-[-0.045em] no-underline"
              href="/"
            >
              <Image
                priority
                alt=""
                aria-hidden="true"
                className="block h-[22px] w-6 shrink-0"
                height={22}
                src="/brand/beresin-mark-warm.svg"
                width={24}
              />
              <span>beresin</span>
            </Link>

            {routeLabel ? (
              <>
                <span
                  aria-hidden="true"
                  className="bg-warm-ink/11 hidden h-5 w-px shrink-0 sm:inline-block"
                />
                <span className="text-warm-ink-secondary hidden truncate text-sm font-semibold sm:inline">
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

      <main className="flex-1 px-4 py-8 sm:px-6 sm:py-10" id="main-content" tabIndex={-1}>
        {children}
      </main>
    </div>
  )
}
