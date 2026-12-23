'use client'

import { Toast as BaseToast } from '@base-ui/react/toast'
import { useCallback, useMemo } from 'react'

export type ToastVariant = 'info' | 'success' | 'warning' | 'danger'

export interface ToastAction {
  readonly label: string
  readonly onClick: () => void
}

export interface ToastOptions {
  readonly action?: ToastAction
  readonly description?: string
  readonly durationMs?: number
  readonly title: string
  readonly variant?: ToastVariant
}

export interface ToastData {
  readonly action?: ToastAction
  readonly variant: ToastVariant
}

export interface ToastContextValue {
  dismiss: (id: string) => void
  dismissAll: () => void
  toast: (options: ToastOptions) => string
}

const DEFAULT_DURATION_MS = 4500

export function useToast(): ToastContextValue {
  const manager = BaseToast.useToastManager<ToastData>()

  const toast = useCallback(
    (options: ToastOptions): string => {
      const variant: ToastVariant = options.variant ?? 'info'
      // Per WCAG 2.2.2 (better-accessibility), toasts carrying an action or an error stay until dismissed.
      const defaultTimeout = variant === 'danger' || options.action ? 0 : DEFAULT_DURATION_MS
      const timeout = options.durationMs ?? defaultTimeout

      return manager.add({
        type: variant,
        data: { action: options.action, variant },
        description: options.description,
        priority: variant === 'danger' ? 'high' : 'low',
        timeout,
        title: options.title,
      })
    },
    [manager],
  )

  const dismiss = useCallback(
    (id: string) => {
      manager.close(id)
    },
    [manager],
  )

  const dismissAll = useCallback(() => {
    manager.close()
  }, [manager])

  return useMemo(() => ({ dismiss, dismissAll, toast }), [dismiss, dismissAll, toast])
}
