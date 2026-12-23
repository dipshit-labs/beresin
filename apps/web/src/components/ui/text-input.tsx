'use client'

import type { InputHTMLAttributes, ReactNode } from 'react'

import { useId } from 'react'

import { cn } from '@/lib/cn'

export interface TextInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'prefix' | 'size'
> {
  containerClassName?: string
  error?: string
  hint?: string
  label?: string
  prefix?: ReactNode
  suffix?: ReactNode
}

export function TextInput({
  className,
  containerClassName,
  disabled = false,
  error,
  hint,
  id,
  label,
  prefix,
  required = false,
  suffix,
  type = 'text',
  'aria-describedby': ariaDescribedBy,
  ...props
}: TextInputProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const hintId = hint ? `${inputId}-hint` : undefined
  const errorId = error ? `${inputId}-error` : undefined
  const describedBy = [ariaDescribedBy, errorId, hintId].filter(Boolean).join(' ') || undefined

  return (
    <div className={cn('flex flex-col gap-1.5', containerClassName)}>
      {label ? (
        <label className="text-ink-primary text-sm font-medium" htmlFor={inputId}>
          {label}
          {required ? (
            <span aria-hidden="true" className="text-feedback-danger-icon ms-0.5">
              *
            </span>
          ) : null}
        </label>
      ) : null}

      <div
        className={cn(
          'bg-surface-card text-ink-primary flex min-h-10 w-full items-center rounded-lg border text-base transition-[border-color,box-shadow] duration-150 sm:text-sm',
          'focus-within:border-ring-focus focus-within:ring-ring-focus/20 focus-within:ring-2',
          error
            ? 'border-feedback-danger-icon focus-within:border-feedback-danger-icon focus-within:ring-feedback-danger-icon/20'
            : 'border-border-strong hover:border-ink-muted',
          disabled && 'bg-surface-subtle cursor-not-allowed opacity-65',
        )}
      >
        {prefix ? (
          <span className="text-ink-muted flex shrink-0 items-center ps-3 text-sm">{prefix}</span>
        ) : null}

        <input
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          disabled={disabled}
          id={inputId}
          required={required}
          type={type}
          className={cn(
            'text-ink-primary placeholder:text-ink-muted min-h-10 w-full min-w-0 bg-transparent px-3 text-base focus:outline-none disabled:cursor-not-allowed sm:text-sm',
            Boolean(prefix) && 'ps-2',
            Boolean(suffix) && 'pe-2',
            className,
          )}
          {...props}
        />

        {suffix ? (
          <span className="text-ink-muted flex shrink-0 items-center pe-3 text-sm">{suffix}</span>
        ) : null}
      </div>

      {error ? (
        <p
          className="text-feedback-danger-fg text-xs font-medium text-pretty"
          id={errorId}
          role="alert"
        >
          {error}
        </p>
      ) : hint ? (
        <p className="text-ink-muted text-xs text-pretty" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  )
}
