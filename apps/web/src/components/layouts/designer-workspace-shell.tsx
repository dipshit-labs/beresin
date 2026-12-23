'use client'

import type { ReactNode, RefObject } from 'react'

import type { DesignerNavItemConfig, DesignerNavSection } from './designer-nav'

import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Briefcase, Columns3, Inbox, Menu, Settings, X } from 'lucide-react'
import Link from 'next/link'
import { useRef, useState } from 'react'

import { BrandMark } from '@/components/brand/brand-mark'
import { cn } from '@/lib/cn'

import { DEFAULT_DESIGNER_NAV_ITEMS } from './designer-nav'

function NavSectionIcon({ section }: { section: DesignerNavSection }) {
  switch (section) {
    case 'inbox':
      return <Inbox aria-hidden="true" className="size-4.5 shrink-0" strokeWidth={1.75} />
    case 'projects':
      return <Columns3 aria-hidden="true" className="size-4.5 shrink-0" strokeWidth={1.75} />
    case 'services':
      return <Briefcase aria-hidden="true" className="size-4.5 shrink-0" strokeWidth={1.75} />
    case 'settings':
      return <Settings aria-hidden="true" className="size-4.5 shrink-0" strokeWidth={1.75} />
  }
}

interface WorkspaceNavListProps {
  activeSection: DesignerNavSection
  navItems: readonly DesignerNavItemConfig[]
  onItemActivate?: () => void
  onSelectSection?: (section: DesignerNavSection) => void
}

function WorkspaceNavList({
  activeSection,
  navItems,
  onItemActivate,
  onSelectSection,
}: WorkspaceNavListProps) {
  return (
    <nav aria-label="Navigasi ruang kerja desainer" className="flex flex-col gap-1">
      {navItems.map(item => {
        const isActive = item.id === activeSection
        const baseClasses = cn(
          'group flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-start text-sm font-medium transition-colors duration-150',
          'focus-visible:outline-ring-focus focus-visible:outline-2 focus-visible:outline-offset-2',
          isActive
            ? 'bg-brand-primary-soft text-brand-primary'
            : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary',
        )

        const inner = (
          <>
            <span className="flex min-w-0 items-center gap-2.5">
              <NavSectionIcon section={item.id} />
              <span className="truncate">{item.label}</span>
            </span>
            {typeof item.badgeCount === 'number' && item.badgeCount > 0 ? (
              <span
                className={cn(
                  'inline-flex min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
                  isActive
                    ? 'bg-brand-primary text-brand-primary-foreground'
                    : 'bg-surface-muted text-ink-secondary',
                )}
              >
                {item.badgeCount}
              </span>
            ) : null}
          </>
        )

        if (onSelectSection) {
          return (
            <button
              key={item.id}
              aria-current={isActive ? 'page' : undefined}
              className={cn(baseClasses, 'cursor-pointer')}
              type="button"
              onClick={() => {
                onSelectSection(item.id)
                onItemActivate?.()
              }}
            >
              {inner}
            </button>
          )
        }

        return (
          <Link
            key={item.id}
            aria-current={isActive ? 'page' : undefined}
            className={baseClasses}
            href={item.href}
            onClick={onItemActivate}
          >
            {inner}
          </Link>
        )
      })}
    </nav>
  )
}

interface MobileQuickNavProps {
  activeSection: DesignerNavSection
  navItems: readonly DesignerNavItemConfig[]
  onSelectSection?: (section: DesignerNavSection) => void
}

function MobileQuickNav({ activeSection, navItems, onSelectSection }: MobileQuickNavProps) {
  return (
    <div className="border-border-hairline bg-surface-card flex gap-1 overflow-x-auto border-b px-3 py-2 lg:hidden">
      {navItems.map(item => {
        const isActive = item.id === activeSection
        const classes = cn(
          'inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors duration-150',
          'focus-visible:outline-ring-focus focus-visible:outline-2 focus-visible:outline-offset-2',
          isActive
            ? 'bg-brand-primary-soft text-brand-primary'
            : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary',
        )

        if (onSelectSection) {
          return (
            <button
              key={item.id}
              aria-current={isActive ? 'page' : undefined}
              className={cn(classes, 'cursor-pointer')}
              type="button"
              onClick={() => onSelectSection(item.id)}
            >
              <NavSectionIcon section={item.id} />
              <span>{item.label}</span>
            </button>
          )
        }

        return (
          <Link
            key={item.id}
            aria-current={isActive ? 'page' : undefined}
            className={classes}
            href={item.href}
          >
            <NavSectionIcon section={item.id} />
            <span>{item.label}</span>
          </Link>
        )
      })}
    </div>
  )
}

interface MobileDrawerHeaderProps {
  activeSection: DesignerNavSection
  contained: boolean
  intakeOpen: boolean
  mobileNavOpen: boolean
  navItems: readonly DesignerNavItemConfig[]
  onOpenChange: (open: boolean) => void
  onSelectSection?: (section: DesignerNavSection) => void
  resolvedFooter: ReactNode
  shellRef: RefObject<HTMLDivElement | null>
  workspaceName: string
}

function MobileDrawerHeader({
  activeSection,
  contained,
  intakeOpen,
  mobileNavOpen,
  navItems,
  onOpenChange,
  onSelectSection,
  resolvedFooter,
  shellRef,
  workspaceName,
}: MobileDrawerHeaderProps) {
  return (
    <BaseDialog.Root
      modal={contained ? 'trap-focus' : true}
      open={mobileNavOpen}
      onOpenChange={onOpenChange}
    >
      <header className="border-border-hairline bg-surface-card flex h-15 items-center justify-between gap-3 border-b px-4 lg:hidden">
        <div className="flex items-center gap-2.5">
          <BaseDialog.Trigger
            aria-label="Buka menu navigasi"
            className="border-border-hairline text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex size-9 cursor-pointer items-center justify-center rounded-lg border transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <Menu aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
          </BaseDialog.Trigger>
          <BrandMark size="sm" />
        </div>

        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
            intakeOpen
              ? 'border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg'
              : 'border-border-strong bg-surface-subtle text-ink-secondary',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              intakeOpen ? 'bg-feedback-success-icon' : 'bg-ink-muted',
            )}
          />
          {intakeOpen ? 'Buka' : 'Tutup'}
        </span>
      </header>

      <BaseDialog.Portal container={contained ? shellRef : undefined}>
        <BaseDialog.Backdrop
          className={cn(
            'bg-surface-overlay inset-0 z-40 backdrop-blur-[2px] transition-opacity duration-200 ease-out data-ending-style:opacity-0 data-starting-style:opacity-0 lg:hidden',
            contained ? 'absolute' : 'fixed',
          )}
        />
        <BaseDialog.Viewport
          className={cn('inset-0 z-40 flex lg:hidden', contained ? 'absolute' : 'fixed')}
        >
          <BaseDialog.Popup className="border-border-hairline bg-surface-card relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r shadow-lg transition-transform duration-300 ease-out focus:outline-none data-ending-style:-translate-x-full data-ending-style:duration-200 data-starting-style:-translate-x-full">
            <div className="border-border-hairline flex h-16 items-center justify-between border-b px-4">
              <BrandMark size="sm" />
              <BaseDialog.Title className="sr-only">Menu navigasi ruang kerja</BaseDialog.Title>
              <BaseDialog.Close
                aria-label="Tutup menu navigasi"
                className="text-ink-muted hover:bg-surface-subtle hover:text-ink-primary focus-visible:outline-ring-focus inline-flex size-9 cursor-pointer items-center justify-center rounded-lg transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <X aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
              </BaseDialog.Close>
            </div>
            <div className="flex flex-1 flex-col justify-between gap-6 overflow-y-auto overscroll-contain p-4">
              <div className="space-y-4">
                <div className="border-border-hairline bg-surface-subtle/60 rounded-xl border px-3.5 py-3">
                  <p className="text-ink-primary truncate text-sm font-semibold">{workspaceName}</p>
                  <p className="text-ink-secondary mt-1 text-xs">
                    {intakeOpen ? 'Penerimaan dibuka' : 'Penerimaan ditutup'}
                  </p>
                </div>
                <WorkspaceNavList
                  activeSection={activeSection}
                  navItems={navItems}
                  onItemActivate={() => onOpenChange(false)}
                  onSelectSection={onSelectSection}
                />
              </div>
              {resolvedFooter ? (
                <div className="border-border-hairline border-t pt-4">{resolvedFooter}</div>
              ) : null}
            </div>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

export interface DesignerWorkspaceShellProps {
  activeSection: DesignerNavSection
  banner?: ReactNode
  children: ReactNode
  className?: string
  contained?: boolean
  designerEmail?: string
  headerActions?: ReactNode
  intakeOpen?: boolean
  navItems?: readonly DesignerNavItemConfig[]
  onSelectSection?: (section: DesignerNavSection) => void
  pageDescription?: string
  pageTitle: string
  sidebarFooter?: ReactNode
  workspaceName?: string
}

export function DesignerWorkspaceShell({
  activeSection,
  banner,
  children,
  className,
  contained = false,
  designerEmail,
  headerActions,
  intakeOpen = true,
  navItems = DEFAULT_DESIGNER_NAV_ITEMS,
  onSelectSection,
  pageDescription,
  pageTitle,
  sidebarFooter,
  workspaceName = 'Ruang Kerja Desainer',
}: DesignerWorkspaceShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const shellRef = useRef<HTMLDivElement>(null)

  const resolvedFooter =
    sidebarFooter ??
    (designerEmail ? (
      <div className="space-y-0.5 px-2">
        <p className="text-ink-primary text-xs font-medium">Akun Desainer</p>
        <p className="text-ink-muted truncate text-xs">{designerEmail}</p>
      </div>
    ) : null)

  return (
    <div
      ref={shellRef}
      className={cn(
        'bg-surface-canvas text-ink-primary flex',
        contained
          ? 'border-border-hairline relative min-h-[540px] overflow-hidden rounded-2xl border'
          : 'min-h-dvh',
        className,
      )}
    >
      {!contained ? (
        <a
          className="bg-brand-primary text-brand-primary-foreground focus:outline-ring-focus fixed -top-16 left-3 z-50 rounded-lg px-4 py-2 text-sm font-medium transition-[top] duration-150 focus:top-3 focus:outline-2 focus:outline-offset-2"
          href="#konten-workspace"
        >
          Lewati ke konten ruang kerja
        </a>
      ) : null}

      <aside className="border-border-hairline bg-surface-card hidden w-64 shrink-0 flex-col border-r lg:flex">
        <div className="border-border-hairline flex h-16 items-center justify-between border-b px-5">
          <BrandMark size="sm" />
          <span className="bg-surface-subtle text-ink-muted rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold tracking-[0.05em] uppercase">
            Desainer
          </span>
        </div>

        <div className="flex flex-1 flex-col justify-between gap-6 overflow-y-auto overscroll-contain p-4">
          <div className="space-y-4">
            <div className="border-border-hairline bg-surface-subtle/60 rounded-xl border px-3.5 py-3">
              <p className="text-ink-primary truncate text-sm font-semibold">{workspaceName}</p>
              <div className="mt-1.5 flex items-center gap-1.5 text-xs">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    intakeOpen ? 'bg-feedback-success-icon' : 'bg-ink-muted',
                  )}
                />
                <span className="text-ink-secondary">
                  {intakeOpen ? 'Penerimaan dibuka' : 'Penerimaan ditutup'}
                </span>
              </div>
            </div>

            <WorkspaceNavList
              activeSection={activeSection}
              navItems={navItems}
              onSelectSection={onSelectSection}
            />
          </div>

          {resolvedFooter ? (
            <div className="border-border-hairline border-t pt-4">{resolvedFooter}</div>
          ) : null}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <MobileDrawerHeader
          activeSection={activeSection}
          contained={contained}
          intakeOpen={intakeOpen}
          mobileNavOpen={mobileNavOpen}
          navItems={navItems}
          resolvedFooter={resolvedFooter}
          shellRef={shellRef}
          workspaceName={workspaceName}
          onOpenChange={setMobileNavOpen}
          onSelectSection={onSelectSection}
        />

        <MobileQuickNav
          activeSection={activeSection}
          navItems={navItems}
          onSelectSection={onSelectSection}
        />

        {banner ? (
          <div className="border-border-hairline bg-surface-subtle/70 border-b px-4 py-3 sm:px-6 lg:px-8">
            {banner}
          </div>
        ) : null}

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8" id="konten-workspace">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
            <div className="border-border-hairline flex flex-col gap-3 border-b pb-5 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0 space-y-1">
                <h1 className="text-ink-primary text-xl font-semibold tracking-tight text-balance sm:text-2xl">
                  {pageTitle}
                </h1>
                {pageDescription ? (
                  <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
                    {pageDescription}
                  </p>
                ) : null}
              </div>

              {headerActions ? (
                <div className="flex shrink-0 flex-wrap items-center gap-2">{headerActions}</div>
              ) : null}
            </div>

            {children}
          </div>
        </main>
      </div>
    </div>
  )
}
