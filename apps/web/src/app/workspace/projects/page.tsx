'use client'

import { ArrowRight, Columns3 } from 'lucide-react'
import Link from 'next/link'

import { EmptyState } from '@/components/ui'
import { WorkspaceFrame } from '@/features/workspace/workspace-frame'

export default function WorkspaceProjectsPlaceholderPage() {
  return (
    <WorkspaceFrame
      activeSection="projects"
      pageDescription="Pantau progres proyek aktif mulai dari Belum dimulai, Sedang dikerjakan, Dalam peninjauan, hingga Selesai."
      pageTitle="Pelacak Proyek"
    >
      <EmptyState
        description="Papan pelacak proyek, pengelolaan milestone, pengunggahan versi karya, penawaran perubahan, dan penyerahan akhir akan hadir pada tahap D4."
        icon={<Columns3 aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
        title="Pelacak Proyek tersedia pada tahap D4"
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
