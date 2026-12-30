'use client'

import type { ChangeEvent, ComponentPropsWithRef } from 'react'

import { cn } from 'cn'
import { useId, useState } from 'react'

export interface TextareaProps extends ComponentPropsWithRef<'textarea'> {
  containerClassName?: string
  error?: string
  hint?: string
  label?: string
  showCount?: boolean
}

function getTextLength(value: ComponentPropsWithRef<'textarea'>['value']): number {
  if (typeof value === 'string') {
    return value.length
  }
  if (typeof value === 'number') {
    return String(value).length
  }
  if (Array.isArray(value)) {
    return value.join('').length
  }
  return 0
}

export function Textarea({
  className,
  containerClassName,
  defaultValue,
  disabled = false,
  error,
  hint,
  id,
  label,
  maxLength,
  onChange,
  required = false,
  rows = 4,
  showCount = false,
  value,
  'aria-describedby': ariaDescribedBy,
  ...props
}: TextareaProps) {
  const generatedId = useId()
  const textareaId = id ?? generatedId
  const hintId = hint ? `${textareaId}-hint` : undefined
  const errorId = error ? `${textareaId}-error` : undefined
  const describedBy = [ariaDescribedBy, errorId, hintId].filter(Boolean).join(' ') || undefined

  const isControlled = value !== undefined
  const [uncontrolledLength, setUncontrolledLength] = useState(() => getTextLength(defaultValue))
  const currentLength = isControlled ? getTextLength(value) : uncontrolledLength

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    if (!isControlled) {
      setUncontrolledLength(event.currentTarget.value.length)
    }
    onChange?.(event)
  }

  return (
    <div className={cn('flex flex-col gap-1.5', containerClassName)}>
      {label ? (
        <label className="text-ink-primary text-sm font-medium" htmlFor={textareaId}>
          {label}
          {required ? (
            <span aria-hidden="true" className="text-feedback-danger-icon ms-0.5">
              *
            </span>
          ) : null}
        </label>
      ) : null}

      <textarea
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        defaultValue={defaultValue}
        disabled={disabled}
        id={textareaId}
        maxLength={maxLength}
        required={required}
        rows={rows}
        value={value}
        onChange={handleChange}
        className={cn(
          'bg-surface-card text-ink-primary placeholder:text-ink-muted w-full rounded-lg border px-3 py-2.5 text-base leading-relaxed transition-[border-color,background-color,box-shadow] duration-150 sm:text-sm',
          'focus-visible:border-ring-focus focus-visible:outline-ring-focus focus-visible:outline-3 focus-visible:outline-offset-2',
          error
            ? 'border-feedback-danger-icon bg-feedback-danger-bg/60 focus-visible:border-feedback-danger-icon focus-visible:outline-feedback-danger-icon'
            : 'border-border-input hover:border-ink-primary',
          disabled && 'bg-surface-subtle cursor-not-allowed opacity-65',
          className,
        )}
        {...props}
      />

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          {error ? (
            <p className="text-feedback-danger-fg text-xs font-medium text-pretty" id={errorId}>
              {error}
            </p>
          ) : null}
          {hint ? (
            <p className="text-ink-muted text-xs leading-relaxed text-pretty" id={hintId}>
              {hint}
            </p>
          ) : null}
        </div>
        {showCount && typeof maxLength === 'number' ? (
          <span
            aria-live="polite"
            className="text-ink-muted shrink-0 font-mono text-xs tabular-nums"
          >
            {currentLength}/{maxLength}
          </span>
        ) : null}
      </div>
    </div>
  )
}
