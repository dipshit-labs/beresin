'use client'

import type { QueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import type { SessionExpiryEvent } from '@/lib/api/http-v2-transport'

import { QueryClientProvider } from '@tanstack/react-query'
import { NextIntlClientProvider } from 'next-intl'
import { NuqsAdapter } from 'nuqs/adapters/next/app'
import { useState } from 'react'

import { ToastProvider } from '@/components/ui/toast'
import { commonMessages } from '@/i18n/messages/common.id'

import { APP_LOCALE, APP_TIMEZONE } from './locale'
import { createAppQueryClient } from './query-client'
import { SessionBoundaryProvider } from './session-boundary'

export interface CoreAppProvidersProps {
  readonly apiV2BaseUrl?: string
  readonly children: ReactNode
  readonly fetchImpl?: typeof fetch
  readonly initialSessionScope?: string
  readonly onSessionExpired?: (event: SessionExpiryEvent) => void
  readonly queryClient?: QueryClient
}

/**
 * Shared client providers without the Next.js router `NuqsAdapter` wrapper so unit and component
 * tests can supply `NuqsTestingAdapter` cleanly.
 */
export function CoreAppProviders({
  apiV2BaseUrl,
  children,
  fetchImpl,
  initialSessionScope,
  onSessionExpired,
  queryClient: externalQueryClient,
}: CoreAppProvidersProps) {
  // oxlint-disable-next-line react/hook-use-state -- QueryClient is created once per provider mount and never replaced
  const [internalQueryClient] = useState<QueryClient>(() => createAppQueryClient())
  const activeQueryClient = externalQueryClient ?? internalQueryClient

  return (
    <NextIntlClientProvider locale={APP_LOCALE} messages={commonMessages} timeZone={APP_TIMEZONE}>
      <QueryClientProvider client={activeQueryClient}>
        <SessionBoundaryProvider
          baseUrl={apiV2BaseUrl}
          fetchImpl={fetchImpl}
          initialSessionScope={initialSessionScope}
          onSessionExpired={onSessionExpired}
        >
          <ToastProvider>{children}</ToastProvider>
        </SessionBoundaryProvider>
      </QueryClientProvider>
    </NextIntlClientProvider>
  )
}

export type AppProvidersProps = CoreAppProvidersProps

/**
 * Root application providers wired into `apps/web/src/app/layout.tsx`:
 *
 * - `NuqsAdapter` for shareable, non-sensitive URL UI state
 * - `NextIntlClientProvider` locked to Indonesian (`id`, `Asia/Jakarta`) with common messages only
 * - `QueryClientProvider` + `SessionBoundaryProvider` for session-isolated HTTP v2 remote state
 * - `ToastProvider` from the shared `#158` design system
 */
export function AppProviders({ children, ...props }: AppProvidersProps) {
  return (
    <NuqsAdapter>
      <CoreAppProviders {...props}>{children}</CoreAppProviders>
    </NuqsAdapter>
  )
}
