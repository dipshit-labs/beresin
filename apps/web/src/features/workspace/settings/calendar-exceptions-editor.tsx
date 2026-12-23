'use client'

import type { CalendarExceptionDraft } from './settings-helpers'

import { Plus, Trash2 } from 'lucide-react'

import { Button, TextInput } from '@/components/ui'

export interface CalendarExceptionsEditorProps {
  readonly errors: Readonly<Record<string, string>>
  readonly items: readonly CalendarExceptionDraft[]
  readonly onChange: (items: CalendarExceptionDraft[]) => void
}

export function CalendarExceptionsEditor({
  errors,
  items,
  onChange,
}: CalendarExceptionsEditorProps) {
  function handleFieldChange(index: number, field: 'startsAtLocal' | 'endsAtLocal', value: string) {
    onChange(
      items.map((item, currentIndex) =>
        currentIndex === index
          ? {
              ...item,
              [field]: value,
              ...(field === 'startsAtLocal' ? { startsAtDirty: true } : { endsAtDirty: true }),
            }
          : item,
      ),
    )
  }

  function handleAdd() {
    onChange([
      ...items,
      {
        id: `exception-${Date.now()}-${items.length}`,
        endsAtDirty: true,
        endsAtLocal: '',
        startsAtDirty: true,
        startsAtLocal: '',
      },
    ])
  }

  function handleRemove(index: number) {
    onChange(items.filter((_, currentIndex) => currentIndex !== index))
  }

  return (
    <div className="space-y-4">
      {items.length === 0 ? (
        <p className="border-border-subtle bg-surface-subtle/40 text-ink-secondary rounded-xl border border-dashed px-4 py-5 text-sm">
          Belum ada hari libur atau waktu jeda khusus. Tambahkan pengecualian jika Anda sedang cuti
          atau tidak menerima pengerjaan pada tanggal tertentu.
        </p>
      ) : (
        <div className="space-y-3">
          {items.map((item, index) => (
            <div
              key={item.id}
              className="border-border-subtle bg-surface-subtle/40 grid grid-cols-1 gap-3 rounded-xl border p-4 sm:grid-cols-12 sm:items-start"
            >
              <div className="sm:col-span-5">
                <TextInput
                  error={errors[`calendarExceptions.${index}.startsAt`]}
                  label="Mulai tidak tersedia"
                  type="datetime-local"
                  value={item.startsAtLocal}
                  onChange={event =>
                    handleFieldChange(index, 'startsAtLocal', event.currentTarget.value)
                  }
                />
              </div>

              <div className="sm:col-span-5">
                <TextInput
                  error={errors[`calendarExceptions.${index}.endsAt`]}
                  label="Selesai tidak tersedia"
                  type="datetime-local"
                  value={item.endsAtLocal}
                  onChange={event =>
                    handleFieldChange(index, 'endsAtLocal', event.currentTarget.value)
                  }
                />
              </div>

              <div className="flex items-end justify-end sm:col-span-2 sm:pt-7">
                <Button
                  aria-label={`Hapus pengecualian kalender baris ${index + 1}`}
                  size="sm"
                  variant="ghost"
                  onClick={() => handleRemove(index)}
                  leftIcon={
                    <Trash2 aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                  }
                >
                  Hapus
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink-muted text-xs leading-relaxed">
          Waktu selesai wajib lebih lambat dari waktu mulai. Periode ini menimpa jadwal jam kerja
          mingguan.
        </p>
        <Button
          leftIcon={<Plus aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
          size="sm"
          variant="outline"
          onClick={handleAdd}
        >
          Tambah pengecualian
        </Button>
      </div>
    </div>
  )
}
