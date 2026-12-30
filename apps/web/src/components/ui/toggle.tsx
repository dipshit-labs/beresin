'use client'

import type { Ref } from 'react'

import { Switch as BaseSwitch } from '@base-ui/react/switch'
import { cn } from 'cn'
import { useId } from 'react'

export interface ToggleProps {
  'aria-describedby'?: string
  checked?: boolean
  className?: string
  controlRef?: Ref<HTMLSpanElement>
  defaultChecked?: boolean
  description?: string
  disabled?: boolean
  error?: string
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
  controlRef,
  defaultChecked = false,
  description,
  disabled = false,
  error,
  id,
  label,
  name,
  onCheckedChange,
  required = false,
  size = 'md',
  uncheckedValue,
  value = 'true',
  'aria-describedby': ariaDescribedBy,
}: ToggleProps) {
  const generatedId = useId()
  const switchId = id ?? generatedId
  const labelId = `${switchId}-label`
  const descriptionId = description ? `${switchId}-desc` : undefined
  const errorId = error ? `${switchId}-error` : undefined
  const describedBy =
    [ariaDescribedBy, errorId, descriptionId].filter(Boolean).join(' ') || undefined

  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <div className="flex items-start justify-between gap-3">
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
          ref={controlRef}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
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
            'bg-surface-muted data-checked:bg-brand-primary relative inline-flex shrink-0 cursor-pointer items-center rounded-full border p-0.5 transition-colors duration-150 ease-out',
            'focus-visible:outline-ring-focus focus-visible:outline-3 focus-visible:outline-offset-2',
            'data-disabled:cursor-not-allowed data-disabled:opacity-55',
            error
              ? 'border-feedback-danger-icon bg-feedback-danger-bg focus-visible:outline-feedback-danger-icon'
              : 'border-border-input data-checked:border-brand-primary',
            size === 'sm' ? 'h-6 w-10' : 'h-6.5 w-11.5',
          )}
        >
          <BaseSwitch.Thumb
            className={cn(
              'border-border-strong pointer-events-none block rounded-full border bg-white shadow-xs transition-transform duration-150 ease-out data-checked:border-transparent',
              size === 'sm'
                ? 'size-4.5 data-checked:translate-x-4'
                : 'size-5 data-checked:translate-x-5',
            )}
          />
        </BaseSwitch.Root>
      </div>

      {error ? (
        <p className="text-feedback-danger-fg text-xs font-medium text-pretty" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  )
}
