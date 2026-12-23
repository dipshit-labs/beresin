'use client'

import { ArrowRight, Inbox } from 'lucide-react'
import Link from 'next/link'

import { EmptyState } from '@/components/ui'
import { WorkspaceFrame } from '@/features/workspace/workspace-frame'

export default function WorkspaceInboxPlaceholderPage() {
  return (
    <WorkspaceFrame
      activeSection="inbox"
      pageDescription="Daftar permintaan brief masuk, hasil analisis Commission Agent, dan penyusunan draf proposal."
      pageTitle="Kotak Masuk"
    >
      <EmptyState
        description="Alur peninjauan permintaan masuk, polling analisis Commission Agent, serta pengiriman versi proposal akan hadir pada tahap D3. Sementara itu, Anda dapat menyiapkan katalog layanan dan aturan jadwal ruang kerja terlebih dahulu."
        icon={<Inbox aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
        title="Kotak Masuk tersedia pada tahap D3"
        action={
          <Link
            className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
            href="/workspace/services"
          >
            <span>Kelola katalog layanan</span>
            <ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          </Link>
        }
        secondaryAction={
          <Link
            className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center rounded-lg border px-4 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
            href="/workspace/settings"
          >
            Buka pengaturan ruang kerja
          </Link>
        }
      />
    </WorkspaceFrame>
  )
}
