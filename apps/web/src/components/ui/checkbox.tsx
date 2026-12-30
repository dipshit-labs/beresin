'use client'

import type { Ref } from 'react'

import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import { cn } from 'cn'
import { Check, Minus } from 'lucide-react'
import { useId } from 'react'

export interface CheckboxProps {
  'aria-describedby'?: string
  checked?: boolean
  className?: string
  containerClassName?: string
  controlRef?: Ref<HTMLSpanElement>
  defaultChecked?: boolean
  description?: string
  disabled?: boolean
  error?: string
  id?: string
  indeterminate?: boolean
  label: string
  name?: string
  onCheckedChange?: (checked: boolean) => void
  required?: boolean
  value?: string
}

export function Checkbox({
  checked,
  className,
  containerClassName,
  controlRef,
  defaultChecked,
  description,
  disabled = false,
  error,
  id,
  indeterminate = false,
  label,
  name,
  onCheckedChange,
  required = false,
  value,
  'aria-describedby': ariaDescribedBy,
}: CheckboxProps) {
  const generatedId = useId()
  const checkboxId = id ?? generatedId
  const labelId = `${checkboxId}-label`
  const descriptionId = description ? `${checkboxId}-desc` : undefined
  const errorId = error ? `${checkboxId}-error` : undefined
  const describedBy =
    [ariaDescribedBy, errorId, descriptionId].filter(Boolean).join(' ') || undefined

  return (
    <div className={cn('flex flex-col gap-1', containerClassName)}>
      <label
        htmlFor={checkboxId}
        className={cn(
          'group inline-flex items-start gap-2.5',
          disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
        )}
      >
        <BaseCheckbox.Root
          ref={controlRef}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          aria-labelledby={labelId}
          checked={checked}
          defaultChecked={defaultChecked}
          disabled={disabled}
          id={checkboxId}
          indeterminate={indeterminate}
          name={name}
          required={required}
          value={value}
          onCheckedChange={nextChecked => {
            onCheckedChange?.(nextChecked)
          }}
          className={cn(
            'bg-surface-card text-brand-primary-foreground mt-0.5 flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded-sm border transition-colors duration-150',
            'focus-visible:outline-ring-focus focus-visible:outline-3 focus-visible:outline-offset-2',
            'data-checked:border-brand-primary data-checked:bg-brand-primary',
            'data-indeterminate:border-brand-primary data-indeterminate:bg-brand-primary',
            'data-disabled:cursor-not-allowed',
            error
              ? 'border-feedback-danger-icon'
              : 'border-border-input group-hover:border-ink-primary',
            className,
          )}
        >
          <BaseCheckbox.Indicator
            className="flex items-center justify-center text-current"
            render={(props, state) => (
              <span {...props}>
                {state.indeterminate ? (
                  <Minus aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2.5} />
                ) : (
                  <Check aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2.5} />
                )}
              </span>
            )}
          />
        </BaseCheckbox.Root>

        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-ink-primary text-sm leading-snug font-medium" id={labelId}>
            {label}
          </span>
          {description ? (
            <span className="text-ink-muted text-xs leading-relaxed text-pretty" id={descriptionId}>
              {description}
            </span>
          ) : null}
        </span>
      </label>

      {error ? (
        <p className="text-feedback-danger-fg ps-7 text-xs font-medium text-pretty" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  )
}
