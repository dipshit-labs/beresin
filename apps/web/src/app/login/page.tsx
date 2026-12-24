import type { Metadata } from 'next'

import { Suspense } from 'react'

import { SkeletonCard } from '@/components/ui'
import { DesignerLoginRouteClient } from '@/features/auth/designer-login-view'

export const metadata: Metadata = {
  description: 'Masuk ke ruang kerja desainer Beresin untuk mengelola layanan dan pengaturan.',
  title: 'Masuk Desainer',
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="bg-surface-canvas flex min-h-dvh items-center justify-center px-4">
          <div className="w-full max-w-md">
            <SkeletonCard />
          </div>
        </div>
      }
    >
      <DesignerLoginRouteClient />
    </Suspense>
  )
}
