import type { Metadata } from 'next'

import { Suspense } from 'react'

import { ClientDashboardRouteClient } from '@/features/account-auth/client-dashboard-view'

export const metadata: Metadata = {
  description: 'Pantau brief, Proposal, dan proyekmu di Dashboard klien Beresin.',
  referrer: 'no-referrer',
  title: 'Dashboard klien',
}

export default function ClientDashboardPage() {
  return (
    <Suspense fallback={<div className="bg-surface-work min-h-dvh" />}>
      <ClientDashboardRouteClient />
    </Suspense>
  )
}
