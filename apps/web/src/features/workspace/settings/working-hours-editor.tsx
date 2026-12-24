'use client'

import type { WorkingPeriodDraft } from './settings-helpers'
import type { DayOfWeek } from '@/lib/api'

import { Plus, Trash2 } from 'lucide-react'

import { Alert, Button, Select, TextInput } from '@/components/ui'
import { DAY_OF_WEEK_LABELS, DAY_OF_WEEK_OPTIONS } from '@/lib/catalog-helpers'

export interface WorkingHoursEditorProps {
  readonly errors: Readonly<Record<string, string>>
  readonly onChange: (periods: WorkingPeriodDraft[]) => void
  readonly periods: readonly WorkingPeriodDraft[]
}

export function WorkingHoursEditor({ errors, onChange, periods }: WorkingHoursEditorProps) {
  function handleDayChange(index: number, nextDay: string | null) {
    if (!nextDay) {
      return
    }
    const next = periods.map((period, currentIndex) =>
      currentIndex === index ? { ...period, dayOfWeek: nextDay as DayOfWeek } : period,
    )
    onChange(next)
  }

  function handleTimeChange(index: number, field: 'startTime' | 'endTime', value: string) {
    const next = periods.map((period, currentIndex) =>
      currentIndex === index ? { ...period, [field]: value } : period,
    )
    onChange(next)
  }

  function handleAddPeriod() {
    onChange([
      ...periods,
      {
        id: `working-period-${Date.now()}-${periods.length}`,
        dayOfWeek: 'monday',
        endTime: '17:00',
        startTime: '09:00',
      },
    ])
  }

  function handleRemovePeriod(index: number) {
    onChange(periods.filter((_, currentIndex) => currentIndex !== index))
  }

  return (
    <div className="space-y-4">
      {errors.workingHours ? (
        <Alert description={errors.workingHours} title="Jam kerja belum valid" variant="danger" />
      ) : null}

      {periods.length === 0 ? (
        <p className="border-border-strong bg-surface-subtle/50 text-ink-secondary rounded-xl border border-dashed px-4 py-5 text-sm">
          Belum ada jadwal jam kerja. Tambahkan minimal satu periode agar estimasi pengerjaan tetap
          dapat dihitung.
        </p>
      ) : (
        <div className="space-y-3">
          {periods.map((period, index) => (
            <div
              key={period.id}
              className="border-border-subtle bg-surface-subtle/40 grid grid-cols-1 gap-3 rounded-xl border p-4 sm:grid-cols-12 sm:items-start"
            >
              <div className="sm:col-span-4">
                <Select
                  label="Hari"
                  options={DAY_OF_WEEK_OPTIONS}
                  value={period.dayOfWeek}
                  onValueChange={nextValue => handleDayChange(index, nextValue)}
                />
              </div>

              <div className="sm:col-span-3">
                <TextInput
                  error={errors[`workingHours.${index}.startTime`]}
                  inputMode="numeric"
                  label="Jam mulai"
                  placeholder="09:00"
                  value={period.startTime}
                  onChange={event =>
                    handleTimeChange(index, 'startTime', event.currentTarget.value)
                  }
                />
              </div>

              <div className="sm:col-span-3">
                <TextInput
                  error={errors[`workingHours.${index}.endTime`]}
                  inputMode="numeric"
                  label="Jam selesai"
                  placeholder="17:00"
                  value={period.endTime}
                  onChange={event => handleTimeChange(index, 'endTime', event.currentTarget.value)}
                />
              </div>

              <div className="flex items-end justify-end sm:col-span-2 sm:pt-7">
                <Button
                  aria-label={`Hapus jadwal ${DAY_OF_WEEK_LABELS[period.dayOfWeek]} baris ${index + 1}`}
                  size="sm"
                  variant="ghost"
                  onClick={() => handleRemovePeriod(index)}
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
          Gunakan format 24 jam JJ:MM (mis. 09:00–17:00 atau hingga 24:00). Pisahkan jadwal lintas
          tengah malam menjadi dua periode.
        </p>
        <Button
          leftIcon={<Plus aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
          size="sm"
          variant="outline"
          onClick={handleAddPeriod}
        >
          Tambah jam kerja
        </Button>
      </div>
    </div>
  )
}
