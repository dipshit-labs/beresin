'use client'

import type { ReactNode } from 'react'

import type { ToastOptions, ToastRecord, ToastVariant } from './toast-context'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { cn } from '@/lib/cn'

import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CheckCircleIcon,
  CloseIcon,
  InfoCircleIcon,
} from './icons'
import { ToastContext } from './toast-context'

const DEFAULT_DURATION_MS = 4500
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
      return <InfoCircleIcon className={className} />
    case 'success':
      return <CheckCircleIcon className={className} />
    case 'warning':
      return <AlertTriangleIcon className={className} />
    case 'danger':
      return <AlertCircleIcon className={className} />
  }
}

interface ToastItemProps {
  onDismiss: (id: string) => void
  toast: ToastRecord
}

function ToastItem({ onDismiss, toast }: ToastItemProps) {
  const [isHovered, setIsHovered] = useState(false)
  const [isFocused, setIsFocused] = useState(false)
  const paused = isHovered || isFocused
  const durationMs = toast.durationMs ?? DEFAULT_DURATION_MS

  useEffect(() => {
    if (paused || durationMs <= 0) {
      return
    }
    const timer = window.setTimeout(() => {
      onDismiss(toast.id)
    }, durationMs)
    return () => {
      window.clearTimeout(timer)
    }
  }, [durationMs, onDismiss, paused, toast.id])

  const variantStyle = VARIANT_CLASSES[toast.variant]
  const liveMode = toast.variant === 'danger' ? 'assertive' : 'polite'

  return (
    <div
      aria-live={liveMode}
      role={toast.variant === 'danger' ? 'alert' : 'status'}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setIsFocused(false)
        }
      }}
      onFocus={() => setIsFocused(true)}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className={cn(
        'bg-surface-card text-ink-primary pointer-events-auto flex w-full items-start gap-3 rounded-xl border p-4 shadow-md',
        variantStyle.accent,
      )}
    >
      <ToastIcon
        className={cn('mt-0.5 size-4.5 shrink-0', variantStyle.icon)}
        variant={toast.variant}
      />

      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-ink-primary text-sm leading-snug font-semibold">{toast.title}</p>
        {toast.description ? (
          <p className="text-ink-secondary text-xs leading-relaxed">{toast.description}</p>
        ) : null}
        {toast.action ? (
          <button
            className="text-brand-primary focus-visible:outline-ring-focus mt-1 cursor-pointer text-xs font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
            type="button"
            onClick={() => {
              toast.action?.onClick()
              onDismiss(toast.id)
            }}
          >
            {toast.action.label}
          </button>
        ) : null}
      </div>

      <button
        aria-label="Tutup notifikasi"
        className="text-ink-muted hover:bg-surface-subtle hover:text-ink-primary focus-visible:outline-ring-focus inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
        type="button"
        onClick={() => onDismiss(toast.id)}
      >
        <CloseIcon className="size-4" />
      </button>
    </div>
  )
}

export interface ToastProviderProps {
  children: ReactNode
}

export function ToastProvider({ children }: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastRecord[]>([])
  const counterRef = useRef(0)

  const dismiss = useCallback((id: string) => {
    setToasts(previous => previous.filter(item => item.id !== id))
  }, [])

  const dismissAll = useCallback(() => {
    setToasts([])
  }, [])

  const toast = useCallback((options: ToastOptions): string => {
    counterRef.current += 1
    const id = `beresin-toast-${counterRef.current}`
    const record: ToastRecord = {
      ...options,
      id,
      variant: options.variant ?? 'info',
    }
    setToasts(previous => [record, ...previous].slice(0, MAX_VISIBLE_TOASTS))
    return id
  }, [])

  const contextValue = useMemo(() => ({ dismiss, dismissAll, toast }), [dismiss, dismissAll, toast])

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div
        aria-label="Daftar notifikasi"
        className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2.5 sm:right-6 sm:bottom-6"
        role="region"
      >
        {toasts.map(item => (
          <ToastItem key={item.id} toast={item} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  )
}
