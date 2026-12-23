'use client'

import { Switch as BaseSwitch } from '@base-ui/react/switch'
import { useId } from 'react'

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
  required?: boolean
  size?: 'sm' | 'md'
  uncheckedValue?: string
  value?: string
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
  required = false,
  size = 'md',
  uncheckedValue,
  value = 'true',
}: ToggleProps) {
  const generatedId = useId()
  const switchId = id ?? generatedId
  const labelId = `${switchId}-label`
  const descriptionId = description ? `${switchId}-desc` : undefined

  return (
    <div className={cn('flex items-start justify-between gap-3', className)}>
      <div className="flex min-w-0 flex-col gap-0.5">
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
          <p className="text-ink-muted text-xs leading-relaxed text-pretty" id={descriptionId}>
            {description}
          </p>
        ) : null}
      </div>

      <BaseSwitch.Root
        aria-describedby={descriptionId}
        aria-labelledby={labelId}
        checked={checked}
        defaultChecked={checked === undefined ? defaultChecked : undefined}
        disabled={disabled}
        id={switchId}
        name={name}
        required={required}
        uncheckedValue={uncheckedValue}
        value={value}
        onCheckedChange={nextChecked => {
          onCheckedChange?.(nextChecked)
        }}
        className={cn(
          'bg-surface-muted data-checked:bg-brand-primary relative inline-flex shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-150 ease-out',
          'focus-visible:outline-ring-focus focus-visible:outline-2 focus-visible:outline-offset-2',
          'data-disabled:cursor-not-allowed data-disabled:opacity-55',
          size === 'sm' ? 'h-5 w-9' : 'h-6 w-11',
        )}
      >
        <BaseSwitch.Thumb
          className={cn(
            'pointer-events-none block rounded-full bg-white shadow-xs transition-transform duration-150 ease-out',
            size === 'sm'
              ? 'size-4 data-checked:translate-x-4'
              : 'size-5 data-checked:translate-x-5',
          )}
        />
      </BaseSwitch.Root>
    </div>
  )
}
