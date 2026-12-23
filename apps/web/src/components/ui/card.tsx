import type { HTMLAttributes } from 'react'

import { cn } from '@/lib/cn'

export type CardVariant =
  | 'default'
  | 'muted'
  | 'elevated'
  | 'interactive'
  | 'bento-cobalt'
  | 'bento-teal'
  | 'inner-frame'

export type CardRadius = 'xl' | '2xl' | '3xl'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  padding?: 'none' | 'sm' | 'md' | 'lg'
  radius?: CardRadius
  variant?: CardVariant
}

const VARIANT_CLASSES: Record<CardVariant, string> = {
  'bento-cobalt': 'border-border-hairline bg-surface-wash-cobalt',
  'bento-teal': 'border-border-hairline bg-surface-wash-teal',
  default: 'border-border-hairline bg-surface-card shadow-xs',
  elevated: 'border-border-hairline bg-surface-card shadow-md',
  'inner-frame': 'border-border-hairline bg-surface-card shadow-xs',
  muted: 'border-border-hairline bg-surface-subtle',
  interactive:
    'border-border-hairline bg-surface-card shadow-xs transition-[border-color,box-shadow,transform] duration-150 ease-out hover:border-border-strong hover:shadow-sm motion-safe:hover:-translate-y-0.5',
}

const DEFAULT_RADIUS_BY_VARIANT: Record<CardVariant, CardRadius> = {
  'bento-cobalt': '3xl',
  'bento-teal': '3xl',
  default: 'xl',
  elevated: 'xl',
  'inner-frame': '2xl',
  interactive: 'xl',
  muted: 'xl',
}

const RADIUS_CLASSES: Record<CardRadius, string> = {
  '2xl': 'rounded-2xl',
  '3xl': 'rounded-3xl',
  xl: 'rounded-xl',
}

const PADDING_CLASSES: Record<NonNullable<CardProps['padding']>, string> = {
  lg: 'p-6 sm:p-8',
  md: 'p-5 sm:p-6',
  none: '',
  sm: 'p-4',
}

export function Card({
  className,
  padding = 'md',
  radius,
  variant = 'default',
  ...props
}: CardProps) {
  const resolvedRadius = radius ?? DEFAULT_RADIUS_BY_VARIANT[variant]

  return (
    <div
      className={cn(
        'border',
        RADIUS_CLASSES[resolvedRadius],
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
        'border-border-hairline mt-5 flex flex-wrap items-center justify-end gap-2.5 border-t pt-4',
        className,
      )}
      {...props}
    />
  )
}
