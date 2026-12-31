import type { Metadata } from 'next'

import { Suspense } from 'react'

import { AccountEntryRouteClient } from '@/features/account-auth/account-entry-view'

export const metadata: Metadata = {
  referrer: 'no-referrer',
  title: 'Masuk akun',
  description:
    'Masuk ke akun Beresin dengan email dan kata sandi untuk memantau brief dan proyekmu.',
}

export default function AccountAuthPage() {
  return (
    <Suspense fallback={<div className="bg-surface-canvas min-h-dvh" />}>
      <AccountEntryRouteClient />
    </Suspense>
  )
}
