'use client'

import type { TextareaHTMLAttributes } from 'react'

import { useId } from 'react'

import { cn } from '@/lib/cn'

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  containerClassName?: string
  error?: string
  hint?: string
  label?: string
  showCount?: boolean
}

export function Textarea({
  className,
  containerClassName,
  disabled = false,
  error,
  hint,
  id,
  label,
  maxLength,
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

  const currentLength = typeof value === 'string' ? value.length : undefined

  return (
    <div className={cn('flex flex-col gap-1.5', containerClassName)}>
      {label ? (
        <label className="text-ink-primary text-sm font-medium" htmlFor={textareaId}>
          {label}
          {required ? (
            <span aria-hidden="true" className="text-feedback-danger-icon ml-0.5">
              *
            </span>
          ) : null}
        </label>
      ) : null}

      <textarea
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        disabled={disabled}
        id={textareaId}
        maxLength={maxLength}
        required={required}
        rows={rows}
        value={value}
        className={cn(
          'bg-surface-card text-ink-primary placeholder:text-ink-muted w-full rounded-lg border px-3 py-2.5 text-sm leading-relaxed transition-colors duration-150',
          'focus:border-ring-focus focus:ring-ring-focus/20 focus:ring-2 focus:outline-none',
          error
            ? 'border-feedback-danger-icon focus:border-feedback-danger-icon focus:ring-feedback-danger-icon/20'
            : 'border-border-strong hover:border-ink-muted',
          disabled && 'bg-surface-subtle cursor-not-allowed opacity-65',
          className,
        )}
        {...props}
      />

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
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
        {showCount && typeof maxLength === 'number' && typeof currentLength === 'number' ? (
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
