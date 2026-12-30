import type { ComponentPropsWithRef, ReactNode } from 'react'

import { cn } from 'cn'
import { FolderOpen } from 'lucide-react'

export interface EmptyStateProps extends Omit<ComponentPropsWithRef<'div'>, 'title'> {
  action?: ReactNode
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
  ...props
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'border-border-strong bg-surface-subtle/60 flex flex-col items-center justify-center rounded-xl border border-dashed text-center',
        compact ? 'px-5 py-8' : 'px-6 py-12',
        className,
      )}
      {...props}
    >
      <div className="border-border-subtle bg-surface-card text-ink-muted flex size-11 shrink-0 items-center justify-center rounded-full border shadow-xs">
        {icon ?? <FolderOpen aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
      </div>

      <h3 className="font-display text-ink-primary mt-4 text-base font-bold tracking-[-0.02em] text-balance">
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
