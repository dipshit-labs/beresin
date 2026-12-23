'use client'

import { useId, useState } from 'react'

import { cn } from '@/lib/cn'

export interface ToggleProps {
  checked?: boolean
  className?: string
  defaultChecked?: boolean
  description?: string
  disabled?: boolean
  id?: string
  label: string
  name?: string
  onCheckedChange?: (checked: boolean) => void
  size?: 'sm' | 'md'
}

export function Toggle({
  checked,
  className,
  defaultChecked = false,
  description,
  disabled = false,
  id,
  label,
  name,
  onCheckedChange,
  size = 'md',
}: ToggleProps) {
  const generatedId = useId()
  const switchId = id ?? generatedId
  const labelId = `${switchId}-label`
  const descriptionId = description ? `${switchId}-desc` : undefined

  const [uncontrolledChecked, setUncontrolledChecked] = useState(defaultChecked)
  const isControlled = checked !== undefined
  const isChecked = isControlled ? checked : uncontrolledChecked

  function handleToggle() {
    if (disabled) {
      return
    }
    const nextValue = !isChecked
    if (!isControlled) {
      setUncontrolledChecked(nextValue)
    }
    onCheckedChange?.(nextValue)
  }

  return (
    <div className={cn('flex items-start justify-between gap-3', className)}>
      <div className="flex flex-col gap-0.5">
        <label
          htmlFor={switchId}
          id={labelId}
          className={cn(
            'text-ink-primary text-sm leading-snug font-medium',
            disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
          )}
        >
          {label}
        </label>
        {description ? (
          <p className="text-ink-muted text-xs leading-relaxed" id={descriptionId}>
            {description}
          </p>
        ) : null}
      </div>

      {name ? (
        <input disabled={disabled} name={name} type="hidden" value={isChecked ? 'true' : 'false'} />
      ) : null}

      <button
        aria-checked={isChecked}
        aria-describedby={descriptionId}
        aria-labelledby={labelId}
        disabled={disabled}
        id={switchId}
        role="switch"
        type="button"
        onClick={handleToggle}
        className={cn(
          'relative inline-flex shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-150',
          'focus-visible:outline-ring-focus focus-visible:outline-2 focus-visible:outline-offset-2',
          'disabled:cursor-not-allowed disabled:opacity-55',
          size === 'sm' ? 'h-5 w-9' : 'h-6 w-11',
          isChecked ? 'bg-brand-primary' : 'bg-surface-muted',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none inline-block rounded-full bg-white shadow-xs transition-transform duration-150',
            size === 'sm' ? 'size-4' : 'size-5',
            isChecked ? (size === 'sm' ? 'translate-x-4' : 'translate-x-5') : 'translate-x-0',
          )}
        />
      </button>
    </div>
  )
}
