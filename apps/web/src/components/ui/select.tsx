'use client'

import type { Ref } from 'react'

import { Select as BaseSelect } from '@base-ui/react/select'
import { cn } from 'cn'
import { Check, ChevronDown } from 'lucide-react'
import { useId, useMemo } from 'react'

export interface SelectOption {
  readonly disabled?: boolean
  readonly label: string
  readonly value: string
}

export interface SelectProps {
  'aria-describedby'?: string
  className?: string
  containerClassName?: string
  defaultValue?: string
  disabled?: boolean
  error?: string
  hint?: string
  id?: string
  label?: string
  name?: string
  onValueChange?: (value: string | null) => void
  options: readonly SelectOption[]
  placeholder?: string
  required?: boolean
  triggerRef?: Ref<HTMLButtonElement>
  value?: string | null
}

export function Select({
  className,
  containerClassName,
  defaultValue,
  disabled = false,
  error,
  hint,
  id,
  label,
  name,
  onValueChange,
  options,
  placeholder = 'Pilih salah satu opsi',
  required = false,
  triggerRef,
  value,
  'aria-describedby': ariaDescribedBy,
}: SelectProps) {
  const generatedId = useId()
  const selectId = id ?? generatedId
  const labelId = label ? `${selectId}-label` : undefined
  const hintId = hint ? `${selectId}-hint` : undefined
  const errorId = error ? `${selectId}-error` : undefined
  const describedBy = [ariaDescribedBy, errorId, hintId].filter(Boolean).join(' ') || undefined

  const itemsMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const option of options) {
      map[option.value] = option.label
    }
    return map
  }, [options])

  return (
    <div className={cn('flex flex-col gap-1.5', containerClassName)}>
      {label ? (
        <label className="text-ink-primary text-sm font-medium" htmlFor={selectId} id={labelId}>
          {label}
          {required ? (
            <span aria-hidden="true" className="text-feedback-danger-icon ms-0.5">
              *
            </span>
          ) : null}
        </label>
      ) : null}

      <BaseSelect.Root
        defaultValue={value === undefined ? (defaultValue ?? null) : undefined}
        disabled={disabled}
        id={selectId}
        items={itemsMap}
        name={name}
        required={required}
        value={value}
        onValueChange={nextValue => {
          onValueChange?.(nextValue)
        }}
      >
        <BaseSelect.Trigger
          ref={triggerRef}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          aria-labelledby={labelId}
          className={cn(
            'bg-surface-card text-ink-primary flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 text-start text-base transition-[border-color,background-color,box-shadow] duration-150 sm:text-sm',
            'focus-visible:outline-ring-focus focus-visible:border-ring-focus focus-visible:outline-3 focus-visible:outline-offset-2',
            error
              ? 'border-feedback-danger-icon bg-feedback-danger-bg/60 focus-visible:border-feedback-danger-icon focus-visible:outline-feedback-danger-icon'
              : 'border-border-input hover:border-ink-primary',
            'data-disabled:bg-surface-subtle data-disabled:cursor-not-allowed data-disabled:opacity-65',
            className,
          )}
        >
          <BaseSelect.Value
            className="data-placeholder:text-ink-muted min-w-0 flex-1 truncate"
            placeholder={placeholder}
          />
          <BaseSelect.Icon className="text-ink-muted flex shrink-0 items-center transition-transform duration-150 data-popup-open:rotate-180">
            <ChevronDown aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          </BaseSelect.Icon>
        </BaseSelect.Trigger>

        <BaseSelect.Portal>
          <BaseSelect.Positioner
            alignItemWithTrigger={false}
            className="z-50 outline-none"
            sideOffset={6}
          >
            <BaseSelect.Popup className="border-border-subtle bg-surface-card text-ink-primary max-h-72 min-w-(--anchor-width) origin-(--transform-origin) overflow-y-auto overscroll-contain rounded-xl border p-1 shadow-md transition-[opacity,transform] duration-200 ease-out focus:outline-none data-ending-style:scale-[0.97] data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:scale-[0.97] data-starting-style:opacity-0">
              <BaseSelect.List className="flex flex-col gap-0.5">
                {options.map(option => (
                  <BaseSelect.Item
                    key={option.value}
                    disabled={option.disabled}
                    value={option.value}
                    className={cn(
                      'flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors duration-150 outline-none',
                      'data-highlighted:bg-surface-hover data-highlighted:text-ink-primary',
                      'data-selected:bg-brand-primary-soft data-selected:text-brand-primary data-selected:font-medium',
                      'data-disabled:pointer-events-none data-disabled:opacity-45',
                    )}
                  >
                    <BaseSelect.ItemText className="min-w-0 flex-1 truncate">
                      {option.label}
                    </BaseSelect.ItemText>
                    <BaseSelect.ItemIndicator className="text-brand-primary flex shrink-0 items-center">
                      <Check aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
                    </BaseSelect.ItemIndicator>
                  </BaseSelect.Item>
                ))}
              </BaseSelect.List>
            </BaseSelect.Popup>
          </BaseSelect.Positioner>
        </BaseSelect.Portal>
      </BaseSelect.Root>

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
  )
}
