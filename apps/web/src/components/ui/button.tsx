import type { ButtonHTMLAttributes, ReactNode } from 'react'

import { cn } from '@/lib/cn'

import { SpinnerIcon } from './icons'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  fullWidth?: boolean
  leftIcon?: ReactNode
  loading?: boolean
  loadingText?: string
  rightIcon?: ReactNode
  size?: ButtonSize
  variant?: ButtonVariant
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  danger:
    'border-transparent bg-action-danger-bg text-action-danger-fg shadow-xs hover:bg-action-danger-hover active:bg-action-danger-active',
  ghost:
    'border-transparent bg-transparent text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary active:bg-surface-muted',
  outline:
    'border-border-strong bg-surface-card text-ink-primary shadow-xs hover:bg-surface-subtle active:bg-surface-muted',
  primary:
    'border-transparent bg-brand-primary text-brand-primary-foreground shadow-xs hover:bg-brand-primary-hover active:bg-brand-primary-active',
  secondary:
    'border-border-subtle bg-surface-subtle text-ink-primary hover:bg-surface-muted active:brightness-95',
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  lg: 'h-11 gap-2 rounded-lg px-5 text-sm',
  md: 'h-10 gap-2 rounded-lg px-4 text-sm',
  sm: 'h-8.5 gap-1.5 rounded-md px-3 text-xs',
}

export function Button({
  children,
  className,
  disabled = false,
  fullWidth = false,
  leftIcon,
  loading = false,
  loadingText,
  rightIcon,
  size = 'md',
  type = 'button',
  variant = 'primary',
  ...props
}: ButtonProps) {
  const isDisabled = disabled || loading

  return (
    <button
      aria-busy={loading || undefined}
      disabled={isDisabled}
      type={type}
      className={cn(
        'inline-flex cursor-pointer items-center justify-center border font-medium whitespace-nowrap transition-colors duration-150',
        'focus-visible:outline-ring-focus focus-visible:outline-2 focus-visible:outline-offset-2',
        'disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-55',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        fullWidth && 'w-full',
        className,
      )}
      {...props}
    >
      {loading ? <SpinnerIcon className="size-4" /> : leftIcon}
      <span>{loading && loadingText ? loadingText : children}</span>
      {!loading ? rightIcon : null}
    </button>
  )
}
