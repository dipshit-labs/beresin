import type { HTMLAttributes } from 'react'

import { cn } from '@/lib/cn'

export type CardVariant = 'default' | 'muted' | 'elevated' | 'interactive'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  padding?: 'none' | 'sm' | 'md' | 'lg'
  variant?: CardVariant
}

const VARIANT_CLASSES: Record<CardVariant, string> = {
  default: 'border-border-subtle bg-surface-card shadow-xs',
  elevated: 'border-border-subtle bg-surface-card shadow-md',
  muted: 'border-border-subtle bg-surface-subtle',
  interactive:
    'border-border-subtle bg-surface-card shadow-xs transition-[border-color,box-shadow] duration-150 hover:border-border-strong hover:shadow-sm',
}

const PADDING_CLASSES: Record<NonNullable<CardProps['padding']>, string> = {
  lg: 'p-6 sm:p-8',
  md: 'p-5 sm:p-6',
  none: '',
  sm: 'p-4',
}

export function Card({ className, padding = 'md', variant = 'default', ...props }: CardProps) {
  return (
    <div
      className={cn(
        'rounded-xl border',
        VARIANT_CLASSES[variant],
        PADDING_CLASSES[padding],
        className,
      )}
      {...props}
    />
  )
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col gap-1', className)} {...props} />
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn(
        'text-ink-primary text-base leading-snug font-semibold tracking-tight text-balance',
        className,
      )}
      {...props}
    />
  )
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn('text-ink-secondary text-sm leading-relaxed text-pretty', className)}
      {...props}
    />
  )
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mt-4', className)} {...props} />
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'border-border-subtle mt-5 flex flex-wrap items-center justify-end gap-2.5 border-t pt-4',
        className,
      )}
      {...props}
    />
  )
}
