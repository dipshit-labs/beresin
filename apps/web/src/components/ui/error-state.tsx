import type { ComponentPropsWithRef, ReactNode } from 'react'

import { cn } from 'cn'
import { AlertCircle, RefreshCw } from 'lucide-react'

import { Button } from './button'

export interface ErrorStateProps extends Omit<ComponentPropsWithRef<'div'>, 'title'> {
  compact?: boolean
  description?: string
  errorCode?: string
  onRetry?: () => void
  retryLabel?: string
  secondaryAction?: ReactNode
  title?: string
}

export function ErrorState({
  className,
  compact = false,
  description = 'Data belum bisa dimuat saat ini. Periksa koneksimu lalu coba lagi.',
  errorCode,
  onRetry,
  retryLabel = 'Coba lagi',
  secondaryAction,
  title = 'Gagal memuat data',
  ...props
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'border-feedback-danger-border bg-feedback-danger-bg/75 flex flex-col items-center justify-center rounded-xl border text-center',
        compact ? 'px-5 py-8' : 'px-6 py-12',
        className,
      )}
      {...props}
    >
      <div className="border-feedback-danger-border bg-surface-card text-feedback-danger-icon flex size-11 shrink-0 items-center justify-center rounded-full border shadow-xs">
        <AlertCircle aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
      </div>

      <h3 className="font-display text-ink-primary mt-4 text-base font-bold tracking-[-0.02em] text-balance">
        {title}
      </h3>
      <p className="text-ink-secondary mt-1.5 max-w-md text-sm leading-relaxed text-pretty">
        {description}
      </p>

      {errorCode ? (
        <p className="text-ink-muted mt-2 font-mono text-xs">Kode gangguan: {errorCode}</p>
      ) : null}

      {onRetry || secondaryAction ? (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {onRetry ? (
            <Button
              size="sm"
              variant="outline"
              onClick={onRetry}
              leftIcon={
                <RefreshCw aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              }
            >
              {retryLabel}
            </Button>
          ) : null}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  )
}
