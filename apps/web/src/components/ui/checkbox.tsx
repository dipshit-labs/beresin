'use client'

import type { ChangeEvent, InputHTMLAttributes } from 'react'

import { useEffect, useId, useRef, useState } from 'react'

import { cn } from '@/lib/cn'

import { CheckIcon } from './icons'

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  containerClassName?: string
  description?: string
  error?: string
  indeterminate?: boolean
  label: string
}

export function Checkbox({
  className,
  containerClassName,
  description,
  disabled = false,
  error,
  id,
  indeterminate = false,
  label,
  onChange,
  'aria-describedby': ariaDescribedBy,
  ...props
}: CheckboxProps) {
  const generatedId = useId()
  const checkboxId = id ?? generatedId
  const descriptionId = description ? `${checkboxId}-desc` : undefined
  const errorId = error ? `${checkboxId}-error` : undefined
  const describedBy =
    [ariaDescribedBy, errorId, descriptionId].filter(Boolean).join(' ') || undefined

  const inputRef = useRef<HTMLInputElement>(null)
  const [prevIndeterminateProp, setPrevIndeterminateProp] = useState(indeterminate)
  const [dismissedIndeterminate, setDismissedIndeterminate] = useState(false)

  if (indeterminate !== prevIndeterminateProp) {
    setPrevIndeterminateProp(indeterminate)
    setDismissedIndeterminate(false)
  }

  const isIndeterminate = indeterminate && !dismissedIndeterminate

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = isIndeterminate
    }
  }, [isIndeterminate])

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    if (isIndeterminate) {
      setDismissedIndeterminate(true)
    }
    onChange?.(event)
  }

  return (
    <div className={cn('flex flex-col gap-1', containerClassName)}>
      <label
        htmlFor={checkboxId}
        className={cn(
          'group inline-flex items-start gap-2.5 select-none',
          disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
        )}
      >
        <span className="relative mt-0.5 flex size-4.5 shrink-0 items-center justify-center">
          <input
            ref={inputRef}
            aria-describedby={describedBy}
            aria-invalid={error ? true : undefined}
            disabled={disabled}
            id={checkboxId}
            type="checkbox"
            onChange={handleChange}
            className={cn(
              'peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed',
              className,
            )}
            {...props}
          />
          <span
            aria-hidden="true"
            className={cn(
              'bg-surface-card text-brand-primary-foreground flex size-4.5 items-center justify-center rounded-sm border transition-colors duration-150',
              'peer-focus-visible:outline-ring-focus peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2',
              'peer-checked:border-brand-primary peer-checked:bg-brand-primary peer-checked:[&_svg]:opacity-100',
              isIndeterminate && 'border-brand-primary bg-brand-primary',
              error
                ? 'border-feedback-danger-icon'
                : 'border-border-strong group-hover:border-ink-muted',
            )}
          >
            {isIndeterminate ? (
              <span className="h-0.5 w-2.5 rounded-full bg-current" />
            ) : (
              <CheckIcon className="size-3.5 opacity-0 transition-opacity duration-100" />
            )}
          </span>
        </span>

        <span className="flex flex-col gap-0.5">
          <span className="text-ink-primary text-sm leading-snug font-medium">{label}</span>
          {description ? (
            <span className="text-ink-muted text-xs leading-relaxed" id={descriptionId}>
              {description}
            </span>
          ) : null}
        </span>
      </label>

      {error ? (
        <p className="text-feedback-danger-fg pl-7 text-xs font-medium" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}
