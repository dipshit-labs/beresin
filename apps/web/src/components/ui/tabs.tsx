'use client'

import type { KeyboardEvent, ReactNode } from 'react'

import { createContext, useCallback, useContext, useId, useMemo, useState } from 'react'

import { cn } from '@/lib/cn'

interface TabsContextValue {
  activeValue: string
  baseId: string
  setActiveValue: (value: string) => void
}

const TabsContext = createContext<TabsContextValue | null>(null)

function useTabsContext(): TabsContextValue {
  const context = useContext(TabsContext)
  if (!context) {
    throw new Error('Komponen Tabs harus digunakan di dalam <Tabs>.')
  }
  return context
}

export interface TabsProps {
  children: ReactNode
  className?: string
  defaultValue: string
  onValueChange?: (value: string) => void
  value?: string
}

export function Tabs({ children, className, defaultValue, onValueChange, value }: TabsProps) {
  const baseId = useId()
  const [uncontrolledValue, setUncontrolledValue] = useState(defaultValue)
  const isControlled = value !== undefined
  const activeValue = isControlled ? value : uncontrolledValue

  const setActiveValue = useCallback(
    (nextValue: string) => {
      if (!isControlled) {
        setUncontrolledValue(nextValue)
      }
      onValueChange?.(nextValue)
    },
    [isControlled, onValueChange],
  )

  const contextValue = useMemo(
    () => ({ activeValue, baseId, setActiveValue }),
    [activeValue, baseId, setActiveValue],
  )

  return (
    <TabsContext.Provider value={contextValue}>
      <div className={cn('flex flex-col gap-4', className)}>{children}</div>
    </TabsContext.Provider>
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
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End']
    if (!keys.includes(event.key)) {
      return
    }

    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])'),
    )
    if (tabs.length === 0) {
      return
    }

    const currentIndex = tabs.findIndex(tab => tab === document.activeElement)
    let nextIndex = currentIndex

    if (event.key === 'ArrowRight') {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % tabs.length
    } else if (event.key === 'ArrowLeft') {
      nextIndex = currentIndex <= 0 ? tabs.length - 1 : currentIndex - 1
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = tabs.length - 1
    }

    const nextTab = tabs[nextIndex]
    if (nextTab) {
      event.preventDefault()
      nextTab.focus()
      nextTab.click()
    }
  }

  return (
    <div
      aria-label={ariaLabel}
      role="tablist"
      onKeyDown={handleKeyDown}
      className={cn(
        'border-border-subtle bg-surface-subtle inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border p-1',
        className,
      )}
    >
      {children}
    </div>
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
  const { activeValue, baseId, setActiveValue } = useTabsContext()
  const isSelected = activeValue === value

  return (
    <button
      aria-controls={`${baseId}-panel-${value}`}
      aria-selected={isSelected}
      disabled={disabled}
      id={`${baseId}-tab-${value}`}
      role="tab"
      tabIndex={isSelected ? 0 : -1}
      type="button"
      onClick={() => setActiveValue(value)}
      className={cn(
        'inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors duration-150',
        'focus-visible:outline-ring-focus focus-visible:outline-2 focus-visible:outline-offset-2',
        'disabled:pointer-events-none disabled:opacity-50',
        isSelected
          ? 'bg-surface-card text-ink-primary shadow-xs'
          : 'text-ink-secondary hover:text-ink-primary',
        className,
      )}
    >
      <span>{children}</span>
      {badge}
    </button>
  )
}

export interface TabsContentProps {
  children: ReactNode
  className?: string
  value: string
}

export function TabsContent({ children, className, value }: TabsContentProps) {
  const { activeValue, baseId } = useTabsContext()
  if (activeValue !== value) {
    return null
  }

  return (
    <div
      aria-labelledby={`${baseId}-tab-${value}`}
      className={cn('focus-visible:outline-ring-focus focus-visible:outline-2', className)}
      id={`${baseId}-panel-${value}`}
      role="tabpanel"
      tabIndex={0}
    >
      {children}
    </div>
  )
}
