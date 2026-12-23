'use client'

import type { FormEvent } from 'react'

import type { ApiTransport, Clarification, CommissionStatus } from '@/lib/api'

import { CheckCircle2, HelpCircle, Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Textarea,
  useToast,
} from '@/components/ui'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatDateTimeWib } from '@/lib/format'

import { BRIEF_GAP_TOPIC_LABELS } from './guest-verification-helpers'

export interface ClarificationPanelProps {
  readonly api: ApiTransport
  readonly clarification: Clarification
  readonly commissionId: string
  readonly commissionStatus: CommissionStatus
  readonly onConflictReload: () => Promise<void>
  readonly onReplied: (updated: Clarification) => void
}

function getClarificationHeaderCopy(
  clarification: Clarification,
  canReply: boolean,
): { readonly description: string; readonly title: string } {
  if (clarification.status === 'Answered') {
    return {
      title: 'Klarifikasi Telah Dijawab',
      description: clarification.answeredAt
        ? `Dijawab pada ${formatDateTimeWib(clarification.answeredAt)}.`
        : 'Jawaban klarifikasi Anda telah dicatat.',
    }
  }
  if (clarification.status === 'Bypassed') {
    return {
      description: 'Desainer memilih melanjutkan peninjauan tanpa menunggu jawaban klarifikasi.',
      title: 'Klarifikasi Dilewati Desainer',
    }
  }
  if (canReply) {
    return {
      title: 'Klarifikasi Menunggu Jawaban Anda',
      description:
        'Beberapa detail brief masih perlu diperjelas sebelum desainer menyusun Proposal. Klarifikasi ini tidak menegosiasikan harga atau menjanjikan tanggal.',
    }
  }
  return {
    title: 'Klarifikasi Tidak Lagi Dapat Dijawab',
    description:
      'Komisi ini sudah tidak terbuka sehingga pertanyaan klarifikasi ini tidak dapat dijawab lagi. Riwayat pertanyaan tetap disimpan.',
  }
}

export function ClarificationPanel({
  api,
  clarification,
  commissionId,
  commissionStatus,
  onConflictReload,
  onReplied,
}: ClarificationPanelProps) {
  const { toast } = useToast()
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {}
    for (const q of clarification.questions) {
      initial[q.questionId] = ''
    }
    return initial
  })
  const [validationError, setValidationError] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const mountedRef = useRef(true)
  const submitLockRef = useRef(false)
  const formRef = useRef<HTMLFormElement>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const canReply = clarification.status === 'Pending' && commissionStatus === 'Open'

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canReply || submitLockRef.current) {
      return
    }

    setValidationError(null)
    setSubmitError(null)

    const answers = clarification.questions
      .map(q => ({
        answer: (draftAnswers[q.questionId] ?? '').trim(),
        questionId: q.questionId,
      }))
      .filter(item => item.answer.length > 0)

    if (answers.length === 0) {
      setValidationError(
        'Isi minimal satu jawaban klarifikasi sebelum mengirim agar desainer dapat melanjutkan peninjauan.',
      )
      formRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus()
      return
    }

    submitLockRef.current = true
    setSubmitting(true)

    try {
      const updated = await api.replyToCommissionClarification(commissionId, {
        answers,
        clarificationId: clarification.id,
      })
      if (!mountedRef.current) {
        return
      }
      onReplied(updated)
      toast({
        description: 'Jawaban klarifikasi Anda telah dicatat untuk ditinjau desainer.',
        title: 'Klarifikasi terkirim',
        variant: 'success',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      const normalized = normalizeApiError(error, 'clarification')
      setSubmitError({ message: normalized.message, title: normalized.title })
      if (isApiError(error) && error.status === 409) {
        await onConflictReload()
      }
    } finally {
      submitLockRef.current = false
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  const answerMap = new Map(
    (clarification.answers ?? []).map(item => [item.questionId, item.answer]),
  )
  const { description: headerDescription, title: headerTitle } = getClarificationHeaderCopy(
    clarification,
    canReply,
  )

  return (
    <Card variant={canReply ? 'elevated' : 'default'}>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {clarification.status === 'Answered' ? (
              <CheckCircle2
                aria-hidden="true"
                className="text-feedback-success-icon size-4.5 shrink-0"
                strokeWidth={1.75}
              />
            ) : (
              <HelpCircle
                aria-hidden="true"
                className="text-feedback-warning-icon size-4.5 shrink-0"
                strokeWidth={1.75}
              />
            )}
            <CardTitle>{headerTitle}</CardTitle>
          </div>
          <span className="text-ink-muted text-xs">
            Ditanyakan {formatDateTimeWib(clarification.askedAt)}
          </span>
        </div>
        <CardDescription>{headerDescription}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {submitError ? (
          <Alert
            description={submitError.message}
            title={submitError.title}
            variant="danger"
            onDismiss={() => setSubmitError(null)}
          />
        ) : null}

        {validationError ? (
          <Alert
            description={validationError}
            title="Jawaban klarifikasi belum diisi"
            variant="warning"
          />
        ) : null}

        {canReply ? (
          <form ref={formRef} noValidate className="space-y-4" onSubmit={e => void handleSubmit(e)}>
            {clarification.questions.map((question, index) => (
              <div
                key={question.questionId}
                className="border-border-subtle bg-surface-subtle/40 space-y-2.5 rounded-xl border p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="border-border-strong bg-surface-card text-ink-secondary rounded-md border px-2 py-0.5 text-[11px] font-medium">
                    {BRIEF_GAP_TOPIC_LABELS[question.topic]}
                  </span>
                </div>
                <Textarea
                  disabled={submitting}
                  label={`${index + 1}. ${question.question}`}
                  name={`clarification.${question.questionId}`}
                  placeholder="Tuliskan jawaban Anda di sini"
                  rows={3}
                  value={draftAnswers[question.questionId] ?? ''}
                  onChange={event => {
                    const nextVal = event.target.value
                    setDraftAnswers(prev => ({ ...prev, [question.questionId]: nextVal }))
                    if (validationError) {
                      setValidationError(null)
                    }
                  }}
                />
              </div>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-ink-muted text-xs text-pretty">
                Anda dapat menjawab seluruh pertanyaan atau sebagian yang sudah pasti.
              </p>
              <Button
                loading={submitting}
                type="submit"
                leftIcon={
                  <Send aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                }
              >
                Kirim jawaban klarifikasi
              </Button>
            </div>
          </form>
        ) : (
          <dl className="space-y-3">
            {clarification.questions.map((question, index) => {
              const savedAnswer = answerMap.get(question.questionId)
              return (
                <div
                  key={question.questionId}
                  className="border-border-subtle bg-surface-subtle/40 space-y-1.5 rounded-xl border p-3.5 text-sm"
                >
                  <dt className="text-ink-primary font-medium">
                    {index + 1}. {question.question}
                  </dt>
                  <dd className="text-ink-secondary whitespace-pre-line">
                    {savedAnswer ?? 'Tidak dijawab'}
                  </dd>
                </div>
              )
            })}
          </dl>
        )}
      </CardContent>
    </Card>
  )
}
