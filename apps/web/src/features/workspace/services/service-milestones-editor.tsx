'use client'

import type { MilestoneDraft } from './service-form-helpers'

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'

import { Button, TextInput } from '@/components/ui'

export interface ServiceMilestonesEditorProps {
  readonly disabled?: boolean
  readonly items: readonly MilestoneDraft[]
  readonly onChange: (next: MilestoneDraft[]) => void
}

export function ServiceMilestonesEditor({
  disabled = false,
  items,
  onChange,
}: ServiceMilestonesEditorProps) {
  function handleAdd() {
    onChange([...items, { id: `ms-${Date.now()}-${items.length}`, label: '' }])
  }

  function handleChange(index: number, value: string) {
    onChange(
      items.map((item, currentIndex) =>
        currentIndex === index ? { ...item, label: value } : item,
      ),
    )
  }

  function handleMove(index: number, delta: -1 | 1) {
    const target = index + delta
    if (target < 0 || target >= items.length) {
      return
    }
    const next = [...items]
    const currentItem = next[index]
    const targetItem = next[target]
    if (!currentItem || !targetItem) {
      return
    }
    next[index] = targetItem
    next[target] = currentItem
    onChange(next)
  }

  function handleRemove(index: number) {
    onChange(items.filter((_, currentIndex) => currentIndex !== index))
  }

  return (
    <div className="space-y-3">
      {items.length === 0 ? (
        <p className="border-border-subtle bg-surface-subtle/40 text-ink-secondary rounded-xl border border-dashed px-4 py-5 text-sm">
          Belum ada label milestone bawaan. Tambahkan tahapan kerja (mis. Sketsa, Pewarnaan,
          Penyerahan) sesuai urutan pengerjaan.
        </p>
      ) : (
        <ol className="space-y-2.5">
          {items.map((item, index) => (
            <li
              key={item.id}
              className="border-border-subtle bg-surface-subtle/40 flex flex-col gap-2.5 rounded-xl border p-3 sm:flex-row sm:items-center"
            >
              <span className="bg-surface-card text-ink-muted border-border-subtle inline-flex size-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-semibold tabular-nums">
                {index + 1}
              </span>

              <div className="min-w-0 flex-1">
                <TextInput
                  aria-label={`Label milestone tahap ${index + 1}`}
                  disabled={disabled}
                  placeholder="Contoh: Sketsa awal"
                  value={item.label}
                  onChange={event => handleChange(index, event.currentTarget.value)}
                />
              </div>

              {!disabled ? (
                <div className="flex shrink-0 items-center justify-end gap-1">
                  <Button
                    aria-label={`Geser milestone ${index + 1} ke atas`}
                    disabled={index === 0}
                    size="sm"
                    variant="ghost"
                    onClick={() => handleMove(index, -1)}
                    leftIcon={
                      <ArrowUp aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                    }
                  >
                    <span className="sr-only">Naik</span>
                  </Button>
                  <Button
                    aria-label={`Geser milestone ${index + 1} ke bawah`}
                    disabled={index === items.length - 1}
                    size="sm"
                    variant="ghost"
                    onClick={() => handleMove(index, 1)}
                    leftIcon={
                      <ArrowDown
                        aria-hidden="true"
                        className="size-4 shrink-0"
                        strokeWidth={1.75}
                      />
                    }
                  >
                    <span className="sr-only">Turun</span>
                  </Button>
                  <Button
                    aria-label={`Hapus milestone tahap ${index + 1}`}
                    size="sm"
                    variant="ghost"
                    onClick={() => handleRemove(index)}
                    leftIcon={
                      <Trash2 aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                    }
                  >
                    <span className="sr-only">Hapus</span>
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      )}

      {!disabled ? (
        <div className="flex justify-end">
          <Button
            leftIcon={<Plus aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
            size="sm"
            variant="outline"
            onClick={handleAdd}
          >
            Tambah milestone
          </Button>
        </div>
      ) : null}
    </div>
  )
}
