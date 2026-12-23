'use client'

import type { ReactNode } from 'react'

import type { ToastData, ToastVariant } from './toast-context'

import { Toast as BaseToast } from '@base-ui/react/toast'
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'

import { cn } from '@/lib/cn'

const MAX_VISIBLE_TOASTS = 4

const VARIANT_CLASSES: Record<ToastVariant, { accent: string; icon: string }> = {
  danger: {
    accent: 'border-feedback-danger-border',
    icon: 'text-feedback-danger-icon',
  },
  info: {
    accent: 'border-feedback-info-border',
    icon: 'text-feedback-info-icon',
  },
  success: {
    accent: 'border-feedback-success-border',
    icon: 'text-feedback-success-icon',
  },
  warning: {
    accent: 'border-feedback-warning-border',
    icon: 'text-feedback-warning-icon',
  },
}

function ToastIcon({ className, variant }: { className: string; variant: ToastVariant }) {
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

function ToastList() {
  const { close, toasts } = BaseToast.useToastManager<ToastData>()

  return (
    <BaseToast.Portal>
      <BaseToast.Viewport
        aria-label="Daftar notifikasi"
        className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2.5 outline-none sm:right-6 sm:bottom-6"
      >
        {toasts.map(item => {
          const variant: ToastVariant = item.data?.variant ?? 'info'
          const action = item.data?.action
          const variantStyle = VARIANT_CLASSES[variant]

          return (
            <BaseToast.Root
              key={item.id}
              toast={item}
              className={cn(
                'bg-surface-card text-ink-primary pointer-events-auto flex w-full items-start gap-3 rounded-xl border p-4 shadow-md',
                'transition-[opacity,transform] duration-200 ease-out data-ending-style:translate-y-2 data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:translate-y-2 data-starting-style:opacity-0',
                variantStyle.accent,
              )}
            >
              <ToastIcon
                className={cn('mt-0.5 size-4.5 shrink-0', variantStyle.icon)}
                variant={variant}
              />

              <BaseToast.Content className="min-w-0 flex-1 space-y-1">
                {item.title ? (
                  <BaseToast.Title className="text-ink-primary text-sm leading-snug font-semibold">
                    {item.title}
                  </BaseToast.Title>
                ) : null}
                {item.description ? (
                  <BaseToast.Description className="text-ink-secondary text-xs leading-relaxed text-pretty">
                    {item.description}
                  </BaseToast.Description>
                ) : null}
                {action ? (
                  <BaseToast.Action
                    className="text-brand-primary focus-visible:outline-ring-focus mt-1 cursor-pointer text-xs font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
                    onClick={() => {
                      action.onClick()
                      close(item.id)
                    }}
                  >
                    {action.label}
                  </BaseToast.Action>
                ) : null}
              </BaseToast.Content>

              <BaseToast.Close
                aria-hidden={false}
                aria-label="Tutup notifikasi"
                className="text-ink-muted hover:bg-surface-subtle hover:text-ink-primary focus-visible:outline-ring-focus inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <X aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              </BaseToast.Close>
            </BaseToast.Root>
          )
        })}
      </BaseToast.Viewport>
    </BaseToast.Portal>
  )
}

export interface ToastProviderProps {
  children: ReactNode
}

export function ToastProvider({ children }: ToastProviderProps) {
  return (
    <BaseToast.Provider limit={MAX_VISIBLE_TOASTS} timeout={4500}>
      {children}
      <ToastList />
    </BaseToast.Provider>
  )
}
