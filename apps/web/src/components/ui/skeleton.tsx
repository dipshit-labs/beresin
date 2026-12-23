import type { HTMLAttributes } from 'react'

import { cn } from '@/lib/cn'

export type SkeletonProps = HTMLAttributes<HTMLDivElement>

export function Skeleton({ className, ...props }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('bg-surface-muted/80 animate-pulse rounded-md', className)}
      {...props}
    />
  )
}

export interface SkeletonTextProps {
  className?: string
  lines?: number
}

export function SkeletonText({ className, lines = 3 }: SkeletonTextProps) {
  const safeLines = Math.max(1, Math.min(lines, 10))
  const lineKeys = Array.from({ length: safeLines }, (_, index) => index)

  return (
    <div aria-busy="true" className={cn('flex flex-col gap-2.5', className)} role="status">
      <span className="sr-only">Memuat konten...</span>
      {lineKeys.map(index => (
        <Skeleton
          key={index}
          className={cn('h-3.5', index === safeLines - 1 && safeLines > 1 ? 'w-3/5' : 'w-full')}
        />
      ))}
    </div>
  )
}

export interface SkeletonCardProps {
  className?: string
}

export function SkeletonCard({ className }: SkeletonCardProps) {
  return (
    <div
      aria-busy="true"
      role="status"
      className={cn(
        'border-border-subtle bg-surface-card rounded-xl border p-5 shadow-xs',
        className,
      )}
    >
      <span className="sr-only">Memuat kartu konten...</span>
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-5 w-24 rounded-full" />
      </div>
      <div className="mt-4 space-y-2.5">
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-4/5" />
      </div>
      <div className="border-border-subtle mt-5 flex items-center justify-between border-t pt-4">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-8 w-24 rounded-lg" />
      </div>
    </div>
  )
}
