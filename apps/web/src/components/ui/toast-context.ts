'use client'

import { createContext, useContext } from 'react'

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

export interface ToastRecord extends ToastOptions {
  readonly id: string
  readonly variant: ToastVariant
}

export interface ToastContextValue {
  dismiss: (id: string) => void
  dismissAll: () => void
  toast: (options: ToastOptions) => string
}

export const ToastContext = createContext<ToastContextValue | null>(null)

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext)
  if (!context) {
    throw new Error('useToast harus digunakan di dalam <ToastProvider>.')
  }
  return context
}
