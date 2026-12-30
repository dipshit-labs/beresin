import type { Metadata } from 'next'

import { Suspense } from 'react'

import { PasswordResetRouteClient } from '@/features/account-auth/password-reset-view'

export const metadata: Metadata = {
  description: 'Atur ulang kata sandi akun Beresin dengan link sekali pakai yang berlaku 30 menit.',
  referrer: 'no-referrer',
  title: 'Atur ulang kata sandi',
}

export default function AccountPasswordResetPage() {
  return (
    <Suspense fallback={<div className="bg-warm-canvas min-h-dvh" data-m01-surface="public" />}>
      <PasswordResetRouteClient />
    </Suspense>
  )
}
