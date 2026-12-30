import type { Metadata } from 'next'

import { Suspense } from 'react'

import { ClientDashboardRouteClient } from '@/features/account-auth/client-dashboard-view'

export const metadata: Metadata = {
  description: 'Pantau brief, Proposal, dan proyekmu di Dashboard Klien Beresin.',
  referrer: 'no-referrer',
  title: 'Dashboard Klien',
}

export default function ClientDashboardPage() {
  return (
    <Suspense fallback={<div className="bg-warm-work min-h-dvh" data-m01-surface="work" />}>
      <ClientDashboardRouteClient />
    </Suspense>
  )
}
