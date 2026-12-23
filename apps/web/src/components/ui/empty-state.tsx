import type { ReactNode } from 'react'

import { FolderOpen } from 'lucide-react'

import { cn } from '@/lib/cn'

export interface EmptyStateProps {
  action?: ReactNode
  className?: string
  compact?: boolean
  description: string
  icon?: ReactNode
  secondaryAction?: ReactNode
  title: string
}

export function EmptyState({
  action,
  className,
  compact = false,
  description,
  icon,
  secondaryAction,
  title,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'border-border-strong bg-surface-subtle/50 flex flex-col items-center justify-center rounded-xl border border-dashed text-center',
        compact ? 'px-5 py-8' : 'px-6 py-12',
        className,
      )}
    >
      <div className="border-border-subtle bg-surface-card text-ink-muted flex size-11 shrink-0 items-center justify-center rounded-full border shadow-xs">
        {icon ?? <FolderOpen aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
      </div>

      <h3 className="text-ink-primary mt-4 text-base font-semibold tracking-tight text-balance">
        {title}
      </h3>
      <p className="text-ink-secondary mt-1.5 max-w-md text-sm leading-relaxed text-pretty">
        {description}
      </p>

      {action || secondaryAction ? (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  )
}
