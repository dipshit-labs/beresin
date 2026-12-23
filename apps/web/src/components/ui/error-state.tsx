import type { ReactNode } from 'react'

import { AlertCircle, RefreshCw } from 'lucide-react'

import { cn } from '@/lib/cn'

import { Button } from './button'

export interface ErrorStateProps {
  className?: string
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
  description = 'Data belum dapat dimuat saat ini. Periksa koneksi Anda lalu coba kembali.',
  errorCode,
  onRetry,
  retryLabel = 'Coba lagi',
  secondaryAction,
  title = 'Gagal memuat data',
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'border-feedback-danger-border bg-feedback-danger-bg/60 flex flex-col items-center justify-center rounded-xl border text-center',
        compact ? 'px-5 py-8' : 'px-6 py-12',
        className,
      )}
    >
      <div className="border-feedback-danger-border bg-surface-card text-feedback-danger-icon flex size-11 shrink-0 items-center justify-center rounded-full border shadow-xs">
        <AlertCircle aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
      </div>

      <h3 className="text-ink-primary mt-4 text-base font-semibold tracking-tight text-balance">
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
