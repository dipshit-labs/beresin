import type { ReactNode } from 'react'

import { FolderOpen } from 'lucide-react'

import { cn } from '@/lib/cn'

export type EmptyStateTone = 'neutral' | 'cobalt' | 'teal'

export interface EmptyStateProps {
  action?: ReactNode
  className?: string
  compact?: boolean
  description: string
  icon?: ReactNode
  secondaryAction?: ReactNode
  title: string
  tone?: EmptyStateTone
}

const TONE_CLASSES: Record<EmptyStateTone, { container: string; halo: string; icon: string }> = {
  cobalt: {
    container: 'border-brand-primary-border bg-surface-wash-cobalt',
    halo: 'bg-brand-primary-soft ring-brand-primary-border',
    icon: 'border-brand-primary-border bg-surface-card text-brand-primary',
  },
  neutral: {
    container: 'border-border-strong bg-surface-subtle/50',
    halo: 'bg-surface-wash-navy ring-border-hairline',
    icon: 'border-border-hairline bg-surface-card text-ink-muted',
  },
  teal: {
    container: 'border-brand-accent-border bg-surface-wash-teal',
    halo: 'bg-brand-accent-soft ring-brand-accent-border',
    icon: 'border-brand-accent-border bg-surface-card text-brand-accent-foreground',
  },
}

export function EmptyState({
  action,
  className,
  compact = false,
  description,
  icon,
  secondaryAction,
  title,
  tone = 'cobalt',
}: EmptyStateProps) {
  const styles = TONE_CLASSES[tone]
  const renderedIcon = icon ?? (
    <FolderOpen aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
  )

  return (
    <div
      data-tone={tone}
      className={cn(
        'flex flex-col items-center justify-center rounded-2xl border border-dashed text-center',
        styles.container,
        compact ? 'px-5 py-7' : 'px-6 py-12',
        className,
      )}
    >
      {compact ? (
        <div
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-xl border shadow-xs',
            styles.icon,
          )}
        >
          {renderedIcon}
        </div>
      ) : (
        <div
          className={cn(
            'flex size-14 shrink-0 items-center justify-center rounded-2xl ring-1',
            styles.halo,
          )}
        >
          <div
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-xl border shadow-xs',
              styles.icon,
            )}
          >
            {renderedIcon}
          </div>
        </div>
      )}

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
