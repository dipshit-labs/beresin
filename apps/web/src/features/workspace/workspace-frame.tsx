'use client'

import type { ReactNode } from 'react'

import type { DesignerNavSection } from '@/components/layouts'

import { ExternalLink, LogOut } from 'lucide-react'
import Link from 'next/link'

import { DesignerWorkspaceShell } from '@/components/layouts'
import { Button } from '@/components/ui'

import { useWorkspace } from './workspace-context'

export interface WorkspaceFrameProps {
  readonly activeSection: DesignerNavSection
  readonly banner?: ReactNode
  readonly children: ReactNode
  readonly headerActions?: ReactNode
  readonly pageDescription?: string
  readonly pageTitle: string
}

export function WorkspaceFrame({
  activeSection,
  banner,
  children,
  headerActions,
  pageDescription,
  pageTitle,
}: WorkspaceFrameProps) {
  const { session, signOut, signingOut, workspace } = useWorkspace()

  const publicCatalogHref = `/designers/${workspace.designerSlug}`

  const sidebarFooter = (
    <div className="space-y-3">
      <div className="space-y-0.5 px-1">
        <p className="text-ink-primary text-xs font-medium">Akun Desainer</p>
        <p className="text-ink-muted truncate text-xs" title={session.email}>
          {session.email}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Link
          className="border-border-subtle bg-surface-subtle text-ink-primary hover:bg-surface-muted focus-visible:outline-ring-focus inline-flex min-h-9 w-full items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2"
          href={publicCatalogHref}
        >
          <span className="truncate">Halaman katalog publik</span>
          <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
        </Link>

        <Button
          fullWidth
          leftIcon={<LogOut aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />}
          loading={signingOut}
          loadingText="Keluar…"
          size="sm"
          variant="outline"
          onClick={() => {
            void signOut()
          }}
        >
          Keluar
        </Button>
      </div>
    </div>
  )

  return (
    <DesignerWorkspaceShell
      activeSection={activeSection}
      banner={banner}
      designerEmail={session.email}
      headerActions={headerActions}
      intakeOpen={workspace.intakeOpen}
      pageDescription={pageDescription}
      pageTitle={pageTitle}
      sidebarFooter={sidebarFooter}
      workspaceName={`@${workspace.designerSlug}`}
    >
      {children}
    </DesignerWorkspaceShell>
  )
}
