'use client'

import type { AddOnDraft } from './service-form-helpers'

import { Plus, Trash2 } from 'lucide-react'

import { Button, TextInput } from '@/components/ui'
import { slugifyText } from '@/lib/catalog-helpers'

export interface ServiceAddOnsEditorProps {
  readonly addOns: readonly AddOnDraft[]
  readonly currency: string
  readonly disabled?: boolean
  readonly errors: Readonly<Record<string, string>>
  readonly onChange: (next: AddOnDraft[]) => void
}

export function ServiceAddOnsEditor({
  addOns,
  currency,
  disabled = false,
  errors,
  onChange,
}: ServiceAddOnsEditorProps) {
  function handleAdd() {
    onChange([
      ...addOns,
      {
        id: `addon-${Date.now()}-${addOns.length}`,
        key: '',
        keyTouched: false,
        label: '',
        priceInput: '',
      },
    ])
  }

  function handleRemove(index: number) {
    onChange(addOns.filter((_, currentIndex) => currentIndex !== index))
  }

  function handleLabelChange(index: number, nextLabel: string) {
    onChange(
      addOns.map((item, currentIndex) => {
        if (currentIndex !== index) {
          return item
        }
        return {
          ...item,
          key: item.keyTouched ? item.key : slugifyText(nextLabel),
          label: nextLabel,
        }
      }),
    )
  }

  function handleFieldChange(index: number, field: 'key' | 'priceInput', value: string) {
    onChange(
      addOns.map((item, currentIndex) =>
        currentIndex === index
          ? {
              ...item,
              [field]: value,
              ...(field === 'key' ? { keyTouched: true } : {}),
            }
          : item,
      ),
    )
  }

  return (
    <div className="space-y-4">
      {addOns.length === 0 ? (
        <p className="border-border-subtle bg-surface-subtle/40 text-ink-secondary rounded-xl border border-dashed px-4 py-5 text-sm">
          Belum ada add-on. Tambahkan opsi tambahan berharga tetap (mis. latar ilustrasi detail atau
          adaptasi cetak).
        </p>
      ) : (
        <div className="space-y-3">
          {addOns.map((item, index) => (
            <div
              key={item.id}
              className="border-border-subtle bg-surface-subtle/40 grid grid-cols-1 gap-3 rounded-xl border p-4 sm:grid-cols-12 sm:items-start"
            >
              <div className="sm:col-span-4">
                <TextInput
                  disabled={disabled}
                  error={errors[`addOns.${index}.label`]}
                  label="Nama add-on"
                  placeholder="Contoh: Latar ilustrasi detail"
                  value={item.label}
                  onChange={event => handleLabelChange(index, event.currentTarget.value)}
                />
              </div>

              <div className="sm:col-span-4">
                <TextInput
                  disabled={disabled}
                  error={errors[`addOns.${index}.key`]}
                  hint="Unik per layanan (huruf kecil & tanda hubung)."
                  label="Kunci add-on"
                  placeholder="latar-detail"
                  value={item.key}
                  onChange={event => handleFieldChange(index, 'key', event.currentTarget.value)}
                />
              </div>

              <div className="sm:col-span-3">
                <TextInput
                  disabled={disabled}
                  error={errors[`addOns.${index}.price`]}
                  inputMode="decimal"
                  label={`Harga (${currency})`}
                  placeholder={currency === 'IDR' ? '120000' : '15'}
                  prefix={<span className="font-mono text-xs">{currency}</span>}
                  value={item.priceInput}
                  onChange={event =>
                    handleFieldChange(index, 'priceInput', event.currentTarget.value)
                  }
                />
              </div>

              <div className="flex items-end justify-end sm:col-span-1 sm:pt-7">
                <Button
                  aria-label={`Hapus add-on ${item.label || `baris ${index + 1}`}`}
                  disabled={disabled}
                  size="sm"
                  variant="ghost"
                  onClick={() => handleRemove(index)}
                  leftIcon={
                    <Trash2 aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                  }
                >
                  <span className="sm:sr-only">Hapus</span>
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {!disabled ? (
        <div className="flex justify-end">
          <Button
            leftIcon={<Plus aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
            size="sm"
            variant="outline"
            onClick={handleAdd}
          >
            Tambah add-on
          </Button>
        </div>
      ) : null}
    </div>
  )
}
