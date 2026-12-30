'use client'

import type { ReactNode } from 'react'

import { AlertDialog as BaseAlertDialog } from '@base-ui/react/alert-dialog'
import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { cn } from 'cn'
import { X } from 'lucide-react'

import { Button } from './button'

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
  return (
    <BaseDialog.Root
      disablePointerDismissal={closeDisabled || !closeOnBackdropClick}
      open={open}
      onOpenChange={(nextOpen, eventDetails) => {
        if (nextOpen) {
          return
        }
        if (closeDisabled || (!closeOnEscape && eventDetails.reason === 'escape-key')) {
          eventDetails.cancel()
          return
        }
        onClose()
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="bg-surface-overlay fixed inset-0 z-50 backdrop-blur-[2px] transition-opacity duration-200 ease-out data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <BaseDialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <BaseDialog.Popup
            className={cn(
              'border-border-subtle bg-surface-card relative flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-2xl border shadow-lg',
              'transition-[opacity,transform] duration-200 ease-out data-ending-style:scale-[0.99] data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:scale-[0.98] data-starting-style:opacity-0',
              'focus:outline-none',
              SIZE_CLASSES[size],
            )}
          >
            <div className="border-border-subtle flex items-start justify-between gap-4 border-b px-6 py-4">
              <div className="min-w-0 flex-1 space-y-1">
                <BaseDialog.Title className="font-display text-ink-primary text-base font-bold tracking-[-0.02em] text-balance">
                  {title}
                </BaseDialog.Title>
                {description ? (
                  <BaseDialog.Description className="text-ink-secondary text-sm leading-relaxed text-pretty">
                    {description}
                  </BaseDialog.Description>
                ) : null}
              </div>

              <BaseDialog.Close
                aria-label="Tutup dialog"
                className="text-ink-muted hover:bg-surface-subtle hover:text-ink-primary focus-visible:outline-ring-focus inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors duration-150 focus-visible:outline-3 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50"
                disabled={closeDisabled}
              >
                <X aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              </BaseDialog.Close>
            </div>

            <div className="text-ink-secondary overflow-y-auto overscroll-contain px-6 py-5 text-sm leading-relaxed">
              {children}
            </div>

            {footer ? (
              <div className="border-border-subtle bg-surface-subtle/60 flex flex-wrap items-center justify-end gap-2.5 border-t px-6 py-4">
                {footer}
              </div>
            ) : null}
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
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
    <BaseAlertDialog.Root
      open={open}
      onOpenChange={(nextOpen, eventDetails) => {
        if (nextOpen) {
          return
        }
        if (loading) {
          eventDetails.cancel()
          return
        }
        onClose()
      }}
    >
      <BaseAlertDialog.Portal>
        <BaseAlertDialog.Backdrop className="bg-surface-overlay fixed inset-0 z-50 backdrop-blur-[2px] transition-opacity duration-200 ease-out data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <BaseAlertDialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <BaseAlertDialog.Popup className="border-border-subtle bg-surface-card relative flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border shadow-lg transition-[opacity,transform] duration-200 ease-out focus:outline-none data-ending-style:scale-[0.99] data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:scale-[0.98] data-starting-style:opacity-0">
            <div className="border-border-subtle flex items-start justify-between gap-4 border-b px-6 py-4">
              <div className="min-w-0 flex-1 space-y-1">
                <BaseAlertDialog.Title className="font-display text-ink-primary text-base font-bold tracking-[-0.02em] text-balance">
                  {title}
                </BaseAlertDialog.Title>
                <BaseAlertDialog.Description className="text-ink-secondary text-sm leading-relaxed text-pretty">
                  {description}
                </BaseAlertDialog.Description>
              </div>

              <BaseAlertDialog.Close
                aria-label="Tutup dialog"
                className="text-ink-muted hover:bg-surface-subtle hover:text-ink-primary focus-visible:outline-ring-focus inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors duration-150 focus-visible:outline-3 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50"
                disabled={loading}
              >
                <X aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              </BaseAlertDialog.Close>
            </div>

            <div className="text-ink-secondary overflow-y-auto overscroll-contain px-6 py-5 text-sm leading-relaxed">
              {details ?? (
                <p className="text-ink-secondary text-sm text-pretty">
                  Pastikan detail tindakan sudah sesuai sebelum melanjutkan.
                </p>
              )}
            </div>

            <div className="border-border-subtle bg-surface-subtle/60 flex flex-wrap items-center justify-end gap-2.5 border-t px-6 py-4">
              <Button disabled={loading} variant="outline" onClick={onClose}>
                {cancelLabel}
              </Button>
              <Button loading={loading} variant={confirmVariant} onClick={onConfirm}>
                {confirmLabel}
              </Button>
            </div>
          </BaseAlertDialog.Popup>
        </BaseAlertDialog.Viewport>
      </BaseAlertDialog.Portal>
    </BaseAlertDialog.Root>
  )
}
