'use client'

import type { BriefQuestionDraft } from './service-form-helpers'
import type { BriefQuestionType } from '@/lib/api'

import { Plus, Trash2 } from 'lucide-react'

import { Alert, Button, Checkbox, Select, TextInput } from '@/components/ui'
import { MAX_BRIEF_QUESTIONS, slugifyText } from '@/lib/catalog-helpers'

const QUESTION_TYPE_OPTIONS: readonly {
  readonly label: string
  readonly value: BriefQuestionType
}[] = [
  { label: 'Teks singkat', value: 'short_text' },
  { label: 'Teks panjang', value: 'long_text' },
  { label: 'Pilihan tunggal (min. 2 opsi)', value: 'single_choice' },
]

export interface ServiceQuestionsEditorProps {
  readonly disabled?: boolean
  readonly errors: Readonly<Record<string, string>>
  readonly onChange: (next: BriefQuestionDraft[]) => void
  readonly questions: readonly BriefQuestionDraft[]
}

export function ServiceQuestionsEditor({
  disabled = false,
  errors,
  onChange,
  questions,
}: ServiceQuestionsEditorProps) {
  const canAddMore = questions.length < MAX_BRIEF_QUESTIONS

  function handleAddQuestion() {
    if (!canAddMore) {
      return
    }
    const stamp = `${Date.now()}-${questions.length}`
    onChange([
      ...questions,
      {
        id: `question-${stamp}`,
        key: '',
        type: 'short_text',
        keyTouched: false,
        prompt: '',
        required: false,
        options: [
          { id: `opt-${stamp}-1`, value: '' },
          { id: `opt-${stamp}-2`, value: '' },
        ],
      },
    ])
  }

  function handleRemoveQuestion(index: number) {
    onChange(questions.filter((_, currentIndex) => currentIndex !== index))
  }

  function updateQuestion(index: number, updater: (q: BriefQuestionDraft) => BriefQuestionDraft) {
    onChange(questions.map((item, currentIndex) => (currentIndex === index ? updater(item) : item)))
  }

  return (
    <div className="space-y-4">
      {errors.briefQuestions ? (
        <Alert
          description={errors.briefQuestions}
          title="Pertanyaan brief belum valid"
          variant="danger"
        />
      ) : null}

      {questions.length === 0 ? (
        <p className="border-border-subtle bg-surface-subtle/40 text-ink-secondary rounded-xl border border-dashed px-4 py-5 text-sm">
          Belum ada pertanyaan khusus. Anda dapat menambahkan hingga {MAX_BRIEF_QUESTIONS}{' '}
          pertanyaan tambahan untuk membantu klien melengkapi brief.
        </p>
      ) : (
        <div className="space-y-4">
          {questions.map((question, index) => (
            <div
              key={question.id}
              className="border-border-subtle bg-surface-subtle/40 space-y-4 rounded-xl border p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-ink-primary text-sm font-semibold">
                  Pertanyaan khusus {index + 1}
                </p>
                {!disabled ? (
                  <Button
                    aria-label={`Hapus pertanyaan khusus ${index + 1}`}
                    size="sm"
                    variant="ghost"
                    onClick={() => handleRemoveQuestion(index)}
                    leftIcon={
                      <Trash2 aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                    }
                  >
                    Hapus
                  </Button>
                ) : null}
              </div>

              <TextInput
                disabled={disabled}
                error={errors[`briefQuestions.${index}.prompt`]}
                label="Pertanyaan untuk klien"
                placeholder="Contoh: Apakah ilustrasi ini untuk penggunaan pribadi atau komersial?"
                value={question.prompt}
                onChange={event => {
                  const nextPrompt = event.currentTarget.value
                  updateQuestion(index, current => ({
                    ...current,
                    key: current.keyTouched ? current.key : slugifyText(nextPrompt),
                    prompt: nextPrompt,
                  }))
                }}
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <TextInput
                  disabled={disabled}
                  error={errors[`briefQuestions.${index}.key`]}
                  hint="Kunci unik (huruf kecil & tanda hubung)."
                  label="Kunci pertanyaan"
                  placeholder="tujuan-penggunaan"
                  value={question.key}
                  onChange={event => {
                    const nextKey = event.currentTarget.value
                    updateQuestion(index, current => ({
                      ...current,
                      key: nextKey,
                      keyTouched: true,
                    }))
                  }}
                />

                <Select
                  disabled={disabled}
                  label="Tipe jawaban"
                  options={QUESTION_TYPE_OPTIONS}
                  value={question.type}
                  onValueChange={nextType => {
                    if (
                      nextType === 'short_text' ||
                      nextType === 'long_text' ||
                      nextType === 'single_choice'
                    ) {
                      updateQuestion(index, current => ({
                        ...current,
                        type: nextType,
                        options:
                          nextType === 'single_choice' && current.options.length < 2
                            ? [
                                { id: `${current.id}-opt-a`, value: '' },
                                { id: `${current.id}-opt-b`, value: '' },
                              ]
                            : current.options,
                      }))
                    }
                  }}
                />
              </div>

              <Checkbox
                checked={question.required}
                description="Klien wajib mengisi pertanyaan ini sebelum mengirim brief."
                disabled={disabled}
                label="Wajib diisi klien"
                onCheckedChange={checked =>
                  updateQuestion(index, current => ({ ...current, required: checked }))
                }
              />

              {question.type === 'single_choice' ? (
                <div className="border-border-subtle bg-surface-card space-y-3 rounded-lg border p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-ink-primary text-xs font-semibold">
                      Opsi pilihan tunggal (minimal 2 opsi unik)
                    </p>
                    {!disabled ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          updateQuestion(index, current => ({
                            ...current,
                            options: [
                              ...current.options,
                              { id: `${current.id}-opt-${Date.now()}`, value: '' },
                            ],
                          }))
                        }
                        leftIcon={
                          <Plus
                            aria-hidden="true"
                            className="size-3.5 shrink-0"
                            strokeWidth={1.75}
                          />
                        }
                      >
                        Tambah opsi
                      </Button>
                    ) : null}
                  </div>

                  {errors[`briefQuestions.${index}.options`] ? (
                    <p className="text-feedback-danger-fg text-xs font-medium" role="alert">
                      {errors[`briefQuestions.${index}.options`]}
                    </p>
                  ) : null}

                  <div className="space-y-2">
                    {question.options.map((option, optIndex) => (
                      <div key={option.id} className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <TextInput
                            aria-label={`Opsi ${optIndex + 1} pertanyaan ${index + 1}`}
                            disabled={disabled}
                            placeholder={`Opsi ${optIndex + 1}`}
                            value={option.value}
                            onChange={event => {
                              const nextOpt = event.currentTarget.value
                              updateQuestion(index, current => ({
                                ...current,
                                options: current.options.map(item =>
                                  item.id === option.id ? { ...item, value: nextOpt } : item,
                                ),
                              }))
                            }}
                          />
                        </div>
                        {!disabled ? (
                          <Button
                            aria-label={`Hapus opsi ${optIndex + 1}`}
                            disabled={question.options.length <= 2}
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              updateQuestion(index, current => ({
                                ...current,
                                options: current.options.filter(item => item.id !== option.id),
                              }))
                            }
                            leftIcon={
                              <Trash2
                                aria-hidden="true"
                                className="size-4 shrink-0"
                                strokeWidth={1.75}
                              />
                            }
                          >
                            <span className="sr-only">Hapus</span>
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {!disabled ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-ink-muted font-mono text-xs tabular-nums">
            {questions.length}/{MAX_BRIEF_QUESTIONS} pertanyaan khusus
          </p>
          <Button
            disabled={!canAddMore}
            leftIcon={<Plus aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
            size="sm"
            variant="outline"
            onClick={handleAddQuestion}
          >
            Tambah pertanyaan khusus
          </Button>
        </div>
      ) : null}
    </div>
  )
}
