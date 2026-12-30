import type { Metadata } from 'next'

import { Suspense } from 'react'

import { EmailVerificationRouteClient } from '@/features/account-auth/email-verification-view'

export const metadata: Metadata = {
  description: 'Verifikasi email akun Beresin atau kirim ulang link verifikasi sekali pakai.',
  referrer: 'no-referrer',
  title: 'Verifikasi email',
}

export default function AccountEmailVerificationPage() {
  return (
    <Suspense fallback={<div className="bg-warm-canvas min-h-dvh" data-m01-surface="public" />}>
      <EmailVerificationRouteClient />
    </Suspense>
  )
}
