'use client'

import type { SelectHTMLAttributes } from 'react'

import { useId } from 'react'

import { cn } from '@/lib/cn'

import { ChevronDownIcon } from './icons'

export interface SelectOption {
  readonly disabled?: boolean
  readonly label: string
  readonly value: string
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  containerClassName?: string
  error?: string
  hint?: string
  label?: string
  options?: readonly SelectOption[]
  placeholder?: string
}

export function Select({
  children,
  className,
  containerClassName,
  defaultValue,
  disabled = false,
  error,
  hint,
  id,
  label,
  multiple,
  options,
  placeholder,
  required = false,
  value,
  'aria-describedby': ariaDescribedBy,
  ...props
}: SelectProps) {
  const generatedId = useId()
  const selectId = id ?? generatedId
  const hintId = hint ? `${selectId}-hint` : undefined
  const errorId = error ? `${selectId}-error` : undefined
  const describedBy = [ariaDescribedBy, errorId, hintId].filter(Boolean).join(' ') || undefined
  const resolvedDefaultValue =
    value === undefined && defaultValue === undefined && !multiple && placeholder
      ? ''
      : defaultValue

  return (
    <div className={cn('flex flex-col gap-1.5', containerClassName)}>
      {label ? (
        <label className="text-ink-primary text-sm font-medium" htmlFor={selectId}>
          {label}
          {required ? (
            <span aria-hidden="true" className="text-feedback-danger-icon ml-0.5">
              *
            </span>
          ) : null}
        </label>
      ) : null}

      <div className="relative">
        <select
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          defaultValue={resolvedDefaultValue}
          disabled={disabled}
          id={selectId}
          multiple={multiple}
          required={required}
          value={value}
          className={cn(
            'bg-surface-card text-ink-primary h-10 w-full cursor-pointer appearance-none rounded-lg border pr-10 pl-3 text-sm transition-colors duration-150',
            'focus:border-ring-focus focus:ring-ring-focus/20 focus:ring-2 focus:outline-none',
            error
              ? 'border-feedback-danger-icon focus:border-feedback-danger-icon focus:ring-feedback-danger-icon/20'
              : 'border-border-strong hover:border-ink-muted',
            disabled && 'bg-surface-subtle cursor-not-allowed opacity-65',
            className,
          )}
          {...props}
        >
          {placeholder ? (
            <option disabled value="">
              {placeholder}
            </option>
          ) : null}
          {options
            ? options.map(option => (
                <option key={option.value} disabled={option.disabled} value={option.value}>
                  {option.label}
                </option>
              ))
            : children}
        </select>

        <ChevronDownIcon className="text-ink-muted pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2" />
      </div>

      {error ? (
        <p className="text-feedback-danger-fg text-xs font-medium" id={errorId} role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-ink-muted text-xs" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  )
}
