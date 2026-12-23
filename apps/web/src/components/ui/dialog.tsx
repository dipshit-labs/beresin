'use client'

import type { ReactNode } from 'react'

import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'

import { cn } from '@/lib/cn'
import { getTabbableElements } from '@/lib/focus'

import { Button } from './button'
import { CloseIcon } from './icons'

export type DialogSize = 'sm' | 'md' | 'lg'

export interface DialogProps {
  children: ReactNode
  closeDisabled?: boolean
  closeOnBackdropClick?: boolean
  closeOnEscape?: boolean
  description?: string
  footer?: ReactNode
  onClose: () => void
  open: boolean
  size?: DialogSize
  title: string
}

const SIZE_CLASSES: Record<DialogSize, string> = {
  lg: 'max-w-2xl',
  md: 'max-w-lg',
  sm: 'max-w-md',
}

export function Dialog({
  children,
  closeDisabled = false,
  closeOnBackdropClick = true,
  closeOnEscape = true,
  description,
  footer,
  onClose,
  open,
  size = 'md',
  title,
}: DialogProps) {
  const titleId = useId()
  const descriptionId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousActiveRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) {
      return
    }

    previousActiveRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const panel = dialogRef.current
    const focusables = panel ? getTabbableElements(panel) : []
    const firstFocusable = focusables[0] ?? panel
    firstFocusable?.focus()

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && closeOnEscape && !closeDisabled) {
        event.preventDefault()
        onClose()
        return
      }

      if (event.key !== 'Tab' || !dialogRef.current) {
        return
      }

      const nodes = getTabbableElements(dialogRef.current)
      if (nodes.length === 0) {
        event.preventDefault()
        dialogRef.current.focus()
        return
      }

      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      const active = document.activeElement

      if (event.shiftKey && (active === first || active === dialogRef.current)) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first?.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
      previousActiveRef.current?.focus()
    }
  }, [closeDisabled, closeOnEscape, onClose, open])

  if (!open || typeof document === 'undefined') {
    return null
  }

  return createPortal(
    <div
      className="bg-surface-overlay fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-[2px]"
      onMouseDown={event => {
        if (closeOnBackdropClick && !closeDisabled && event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        ref={dialogRef}
        aria-describedby={description ? descriptionId : undefined}
        aria-labelledby={titleId}
        aria-modal="true"
        role="dialog"
        tabIndex={-1}
        className={cn(
          'border-border-subtle bg-surface-card relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border shadow-lg focus:outline-none',
          SIZE_CLASSES[size],
        )}
      >
        <div className="border-border-subtle flex items-start justify-between gap-4 border-b px-6 py-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-ink-primary text-base font-semibold tracking-tight" id={titleId}>
              {title}
            </h2>
            {description ? (
              <p className="text-ink-secondary text-sm leading-relaxed" id={descriptionId}>
                {description}
              </p>
            ) : null}
          </div>

          <button
            aria-label="Tutup dialog"
            className="text-ink-muted hover:bg-surface-subtle hover:text-ink-primary focus-visible:outline-ring-focus inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50"
            disabled={closeDisabled}
            type="button"
            onClick={() => {
              if (!closeDisabled) {
                onClose()
              }
            }}
          >
            <CloseIcon className="size-4" />
          </button>
        </div>

        <div className="text-ink-secondary overflow-y-auto px-6 py-5 text-sm leading-relaxed">
          {children}
        </div>

        {footer ? (
          <div className="border-border-subtle bg-surface-subtle/60 flex flex-wrap items-center justify-end gap-2.5 border-t px-6 py-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}

export interface ConfirmDialogProps {
  cancelLabel?: string
  confirmLabel?: string
  confirmVariant?: 'primary' | 'danger'
  description: string
  details?: ReactNode
  loading?: boolean
  onClose: () => void
  onConfirm: () => void
  open: boolean
  title: string
}

export function ConfirmDialog({
  cancelLabel = 'Batal',
  confirmLabel = 'Konfirmasi',
  confirmVariant = 'primary',
  description,
  details,
  loading = false,
  onClose,
  onConfirm,
  open,
  title,
}: ConfirmDialogProps) {
  return (
    <Dialog
      closeDisabled={loading}
      closeOnBackdropClick={!loading}
      closeOnEscape={!loading}
      description={description}
      open={open}
      size="sm"
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button disabled={loading} variant="outline" onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button loading={loading} variant={confirmVariant} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {details ?? (
        <p className="text-ink-secondary text-sm">
          Pastikan detail tindakan sudah sesuai sebelum melanjutkan.
        </p>
      )}
    </Dialog>
  )
}
