import Link from 'next/link'

import { BrandMark } from '@/components/brand/brand-mark'
import {
  AgentStatusBadge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CommissionStatusBadge,
  ProjectStatusBadge,
  ProposalStatusBadge,
} from '@/components/ui'

export default function HomePage() {
  return (
    <div className="bg-surface-canvas flex flex-1 flex-col items-center justify-center px-4 py-12 sm:px-6">
      <main className="w-full max-w-2xl space-y-6">
        <div className="flex flex-col items-start gap-4">
          <BrandMark priority size="lg" />
          <div className="space-y-2">
            <h1 className="font-display text-ink-primary text-3xl font-bold tracking-[-0.03em] text-balance sm:text-4xl">
              Urusannya beres. Fokusmu berkarya.
            </h1>
            <p className="text-ink-secondary text-base leading-relaxed">
              Satu tempat bagi desainer lepas untuk menerima brief, menyepakati proposal secara
              eksplisit, dan memantau progres proyek hingga penyerahan akhir.
            </p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Fondasi Sistem Desain Beresin (D0)</CardTitle>
            <CardDescription>
              Token visual, pemisahan empat keluarga status, komponen UI aksesibel, serta kerangka
              tata letak responsif untuk pengembangan modul berikutnya.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <AgentStatusBadge status="Completed" />
              <CommissionStatusBadge status="Open" />
              <ProposalStatusBadge status="Valid" version={1} />
              <ProjectStatusBadge showCategory status="In Progress" />
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex h-10 items-center justify-center rounded-lg px-4 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                href="/demo"
              >
                Buka peluncur demo
              </Link>
              <Link
                className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex h-10 items-center justify-center rounded-lg border px-4 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                href="/login"
              >
                Masuk sebagai Desainer
              </Link>
              <Link
                className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex h-10 items-center justify-center rounded-lg border px-4 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                href="/designers/demo-studio"
              >
                Lihat katalog publik demo
              </Link>
              <Link
                className="text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary focus-visible:outline-ring-focus inline-flex h-10 items-center justify-center rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                href="/design-system"
              >
                Pratinjau sistem desain
              </Link>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  )
}
