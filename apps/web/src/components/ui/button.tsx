import type { ButtonHTMLAttributes, ReactNode } from 'react'

import { Loader2 } from 'lucide-react'

import { cn } from '@/lib/cn'

export type ButtonVariant = 'cta' | 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'
export type ButtonShape = 'default' | 'pill'

export interface ButtonVariantsOptions {
  className?: string
  fullWidth?: boolean
  shape?: ButtonShape
  size?: ButtonSize
  variant?: ButtonVariant
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  fullWidth?: boolean
  leftIcon?: ReactNode
  loading?: boolean
  loadingText?: string
  rightIcon?: ReactNode
  shape?: ButtonShape
  size?: ButtonSize
  variant?: ButtonVariant
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  cta: 'border-transparent bg-action-cta-bg text-action-cta-fg shadow-xs hover:bg-action-cta-hover active:bg-action-cta-active',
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
  lg: 'min-h-11 gap-2 py-2.5 text-sm',
  md: 'min-h-10 gap-2 py-2 text-sm',
  sm: 'min-h-8.5 gap-1.5 py-1.5 text-xs',
}

const SHAPE_SIZE_CLASSES: Record<ButtonShape, Record<ButtonSize, string>> = {
  default: {
    lg: 'rounded-lg px-5',
    md: 'rounded-lg px-4',
    sm: 'rounded-md px-3',
  },
  pill: {
    lg: 'rounded-full px-6',
    md: 'rounded-full px-5',
    sm: 'rounded-full px-4',
  },
}

// oxlint-disable-next-line react/only-export-components -- shared button styling helper for <Link> CTAs
export function buttonVariants({
  className,
  fullWidth = false,
  shape = 'default',
  size = 'md',
  variant = 'primary',
}: ButtonVariantsOptions = {}): string {
  return cn(
    'inline-flex cursor-pointer items-center justify-center border font-medium whitespace-nowrap transition-[color,background-color,border-color,transform] duration-150 ease-out',
    'motion-safe:active:scale-[0.97]',
    'focus-visible:outline-ring-focus focus-visible:outline-2 focus-visible:outline-offset-2',
    'disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-55 active:disabled:scale-100',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    SHAPE_SIZE_CLASSES[shape][size],
    fullWidth && 'w-full',
    className,
  )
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
  shape = 'default',
  size = 'md',
  type = 'button',
  variant = 'primary',
  ...props
}: ButtonProps) {
  const isDisabled = disabled || loading

  return (
    <button
      aria-busy={loading || undefined}
      className={buttonVariants({ className, fullWidth, shape, size, variant })}
      disabled={isDisabled}
      type={type}
      {...props}
    >
      {loading ? (
        <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" strokeWidth={1.75} />
      ) : (
        leftIcon
      )}
      <span>{loading && loadingText ? loadingText : children}</span>
      {!loading ? rightIcon : null}
    </button>
  )
}
