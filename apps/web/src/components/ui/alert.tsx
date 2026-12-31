import type { ComponentPropsWithRef, ReactNode } from 'react'

import { cn } from 'cn'
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'

export type AlertVariant = 'info' | 'success' | 'warning' | 'danger'

export interface AlertProps extends Omit<ComponentPropsWithRef<'div'>, 'title'> {
  action?: ReactNode
  children?: ReactNode
  description?: string
  dismissLabel?: string
  onDismiss?: () => void
  title?: string
  variant?: AlertVariant
}

const VARIANT_CLASSES: Record<AlertVariant, { container: string; icon: string }> = {
  danger: {
    container: 'border-feedback-danger-border bg-feedback-danger-bg text-feedback-danger-fg',
    icon: 'text-feedback-danger-icon',
  },
  info: {
    container: 'border-feedback-info-border bg-feedback-info-bg text-feedback-info-fg',
    icon: 'text-feedback-info-icon',
  },
  success: {
    container: 'border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg',
    icon: 'text-feedback-success-icon',
  },
  warning: {
    container: 'border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg',
    icon: 'text-feedback-warning-icon',
  },
}

function AlertIcon({ className, variant }: { className: string; variant: AlertVariant }) {
  switch (variant) {
    case 'info':
      return <Info aria-hidden="true" className={className} strokeWidth={1.75} />
    case 'success':
      return <CheckCircle2 aria-hidden="true" className={className} strokeWidth={1.75} />
    case 'warning':
      return <AlertTriangle aria-hidden="true" className={className} strokeWidth={1.75} />
    case 'danger':
      return <AlertCircle aria-hidden="true" className={className} strokeWidth={1.75} />
  }
}

export function Alert({
  action,
  children,
  className,
  description,
  dismissLabel = 'Tutup pemberitahuan',
  onDismiss,
  role: roleProp,
  title,
  variant = 'info',
  ...props
}: AlertProps) {
  const styles = VARIANT_CLASSES[variant]
  const role = roleProp ?? (variant === 'danger' || variant === 'warning' ? 'alert' : 'status')

  return (
    <div
      role={role}
      className={cn(
        'flex items-start gap-3 rounded-xl border px-4 py-3.5 text-sm',
        styles.container,
        className,
      )}
      {...props}
    >
      <AlertIcon className={cn('mt-0.5 size-4.5 shrink-0', styles.icon)} variant={variant} />

      <div className="min-w-0 flex-1 space-y-1">
        {title ? <p className="leading-snug font-semibold">{title}</p> : null}
        {description ? <p className="leading-relaxed text-pretty">{description}</p> : null}
        {children}
        {action ? <div className="pt-1.5">{action}</div> : null}
      </div>

      {onDismiss ? (
        <button
          aria-label={dismissLabel}
          className="focus-visible:outline-ring-focus inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md opacity-80 transition-opacity duration-150 hover:opacity-100 focus-visible:outline-3 focus-visible:outline-offset-2"
          type="button"
          onClick={onDismiss}
        >
          <X aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
        </button>
      ) : null}
    </div>
  )
}
