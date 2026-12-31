import type { Metadata } from 'next'

import { Suspense } from 'react'

import { PasswordResetRouteClient } from '@/features/account-auth/password-reset-view'

export const metadata: Metadata = {
  referrer: 'no-referrer',
  title: 'Atur ulang kata sandi',
  description:
    'Atur ulang kata sandi akun Beresin dengan tautan sekali pakai yang berlaku 30 menit.',
}

export default function AccountPasswordResetPage() {
  return (
    <Suspense fallback={<div className="bg-surface-canvas min-h-dvh" />}>
      <PasswordResetRouteClient />
    </Suspense>
  )
}
