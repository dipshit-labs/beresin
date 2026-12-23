'use client'

import type { ReactNode } from 'react'

import { Tabs as BaseTabs } from '@base-ui/react/tabs'

import { cn } from '@/lib/cn'

export interface TabsProps {
  children: ReactNode
  className?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  value?: string
}

export function Tabs({ children, className, defaultValue, onValueChange, value }: TabsProps) {
  return (
    <BaseTabs.Root
      className={cn('flex flex-col gap-4', className)}
      defaultValue={defaultValue}
      value={value}
      onValueChange={nextValue => {
        if (typeof nextValue === 'string') {
          onValueChange?.(nextValue)
        }
      }}
    >
      {children}
    </BaseTabs.Root>
  )
}

export interface TabsListProps {
  'aria-label'?: string
  children: ReactNode
  className?: string
}

export function TabsList({
  'aria-label': ariaLabel = 'Navigasi tab',
  children,
  className,
}: TabsListProps) {
  return (
    <BaseTabs.List
      aria-label={ariaLabel}
      className={cn(
        'border-border-subtle bg-surface-subtle relative inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border p-1',
        className,
      )}
    >
      {children}
      <BaseTabs.Indicator className="bg-surface-card pointer-events-none absolute top-1 left-0 z-0 h-[calc(100%-0.5rem)] w-(--active-tab-width) translate-x-(--active-tab-left) rounded-[calc(var(--radius-lg)-0.25rem)] shadow-xs transition-[transform,width] duration-200 ease-out" />
    </BaseTabs.List>
  )
}

export interface TabsTriggerProps {
  badge?: ReactNode
  children: ReactNode
  className?: string
  disabled?: boolean
  value: string
}

export function TabsTrigger({
  badge,
  children,
  className,
  disabled = false,
  value,
}: TabsTriggerProps) {
  return (
    <BaseTabs.Tab
      disabled={disabled}
      value={value}
      className={cn(
        'text-ink-secondary hover:text-ink-primary data-active:text-ink-primary relative z-10 inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-[calc(var(--radius-lg)-0.25rem)] px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors duration-150',
        'focus-visible:outline-ring-focus focus-visible:outline-2 focus-visible:outline-offset-2',
        'data-disabled:cursor-not-allowed data-disabled:opacity-50',
        className,
      )}
    >
      <span>{children}</span>
      {badge}
    </BaseTabs.Tab>
  )
}

export interface TabsContentProps {
  children: ReactNode
  className?: string
  value: string
}

export function TabsContent({ children, className, value }: TabsContentProps) {
  return (
    <BaseTabs.Panel
      className={cn('focus-visible:outline-ring-focus focus-visible:outline-2', className)}
      value={value}
    >
      {children}
    </BaseTabs.Panel>
  )
}
