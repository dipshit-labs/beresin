'use client'

import type { ApiTransport, Brief, Clarification, PrivateFile } from '@/lib/api'

import {
  Calendar,
  Download,
  FileText,
  HelpCircle,
  Paperclip,
  RefreshCw,
  SkipForward,
  Wallet,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui'
import { BRIEF_GAP_TOPIC_LABELS } from '@/features/guest-portal/guest-verification-helpers'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { formatDateId, formatDateTimeWib, formatFileSizeId } from '@/lib/format'

export interface CommissionBriefCardProps {
  readonly api: ApiTransport
  readonly brief: Brief
  readonly busy: boolean
  readonly canBypassClarification: boolean
  readonly clarification?: Clarification
  readonly commissionId: string
  readonly onBypassClarificationClick: () => void
  readonly onDownloadFile?: (url: string, fileName: string) => void
  readonly onUnauthorized: () => Promise<void>
}

function triggerBrowserDownload(url: string, fileName: string): void {
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.rel = 'noopener noreferrer'
  link.referrerPolicy = 'no-referrer'
  link.target = '_blank'
  document.body.append(link)
  link.click()
  link.remove()
}

const CLARIFICATION_STATUS_LABELS: Readonly<Record<Clarification['status'], string>> = {
  Answered: 'Sudah dijawab klien',
  Bypassed: 'Dilewati desainer',
  Pending: 'Menunggu jawaban klien',
}

function ClarificationSection({
  busy,
  canBypassClarification,
  clarification,
  onBypassClarificationClick,
}: {
  readonly busy: boolean
  readonly canBypassClarification: boolean
  readonly clarification: Clarification
  readonly onBypassClarificationClick: () => void
}) {
  const answersByQuestionId = new Map(
    (clarification.answers ?? []).map(item => [item.questionId, item.answer]),
  )

  return (
    <div className="border-border-subtle bg-surface-subtle/40 space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className="text-ink-primary flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
            <HelpCircle aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Klarifikasi Brief · {CLARIFICATION_STATUS_LABELS[clarification.status]}</span>
          </h3>
          <p className="text-ink-muted text-xs">
            Dikirim ke klien {formatDateTimeWib(clarification.askedAt)}
            {clarification.answeredAt
              ? ` · Dijawab ${formatDateTimeWib(clarification.answeredAt)}`
              : ''}
          </p>
        </div>

        {canBypassClarification ? (
          <Button
            disabled={busy}
            size="sm"
            variant="outline"
            onClick={onBypassClarificationClick}
            leftIcon={
              <SkipForward aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            }
          >
            Lewati klarifikasi
          </Button>
        ) : null}
      </div>

      <ol className="space-y-2.5">
        {clarification.questions.map(question => {
          const answer = answersByQuestionId.get(question.questionId)
          return (
            <li
              key={question.questionId}
              className="border-border-subtle bg-surface-card rounded-lg border p-3 text-sm"
            >
              <p className="text-ink-muted text-[11px] font-medium">
                Topik: {BRIEF_GAP_TOPIC_LABELS[question.topic]}
              </p>
              <p className="text-ink-primary mt-1 font-medium">{question.question}</p>
              {answer ? (
                <p className="border-border-subtle text-ink-secondary mt-2 border-t pt-2 whitespace-pre-line">
                  {answer}
                </p>
              ) : null}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

export function CommissionBriefCard({
  api,
  brief,
  busy,
  canBypassClarification,
  clarification,
  commissionId,
  onBypassClarificationClick,
  onDownloadFile,
  onUnauthorized,
}: CommissionBriefCardProps) {
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<{
    readonly file: PrivateFile
    readonly message: string
    readonly title: string
  } | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  async function handleDownload(file: PrivateFile) {
    if (downloadingId !== null) {
      return
    }
    setDownloadError(null)
    setDownloadingId(file.id)

    try {
      const presigned = await api.getCommissionFileDownload(commissionId, file.id)
      if (!mountedRef.current) {
        return
      }
      if (onDownloadFile) {
        onDownloadFile(presigned.url, file.fileName)
      } else {
        triggerBrowserDownload(presigned.url, file.fileName)
      }
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && error.status === 401) {
        await onUnauthorized()
        return
      }
      const normalized = normalizeApiError(error, 'inbox')
      setDownloadError({
        file,
        message: normalized.message,
        title: normalized.title,
      })
    } finally {
      if (mountedRef.current) {
        setDownloadingId(null)
      }
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileText
              aria-hidden="true"
              className="text-brand-primary size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Brief Asli Klien</CardTitle>
          </div>
          <span className="text-ink-muted text-xs">
            Dikirim {formatDateTimeWib(brief.submittedAt)}
          </span>
        </div>
        <CardDescription>
          Catatan brief awal bersifat tetap dan tidak diubah oleh Commission Agent maupun Draf.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        <dl className="border-border-subtle bg-surface-subtle/50 grid grid-cols-1 gap-3 rounded-xl border p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-ink-muted text-xs">Nama klien</dt>
            <dd className="text-ink-primary mt-0.5 font-medium">{brief.clientName}</dd>
          </div>
          <div>
            <dt className="text-ink-muted text-xs">Email kontak</dt>
            <dd className="text-ink-primary mt-0.5 break-all">{brief.clientEmail}</dd>
          </div>
          <div>
            <dt className="text-ink-muted flex items-center gap-1 text-xs">
              <Calendar aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Tenggat pilihan</span>
            </dt>
            <dd className="text-ink-primary mt-0.5 font-medium">
              {brief.preferredDeadline ? formatDateId(brief.preferredDeadline) : 'Fleksibel'}
            </dd>
          </div>
          <div>
            <dt className="text-ink-muted flex items-center gap-1 text-xs">
              <Wallet aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>Anggaran pilihan</span>
            </dt>
            <dd className="text-ink-primary mt-0.5 font-semibold tabular-nums">
              {brief.budget
                ? formatMoneyAmount(brief.budget.amount, brief.budget.currency)
                : 'Tidak dicantumkan'}
            </dd>
          </div>
        </dl>

        <div className="space-y-1.5">
          <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
            Deskripsi kebutuhan
          </h3>
          <p className="text-ink-secondary text-sm leading-relaxed text-pretty whitespace-pre-line">
            {brief.description}
          </p>
        </div>

        {brief.answers.length > 0 ? (
          <div className="space-y-2">
            <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
              Jawaban pertanyaan layanan
            </h3>
            <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {brief.answers.map(answer => (
                <div
                  key={answer.questionKey}
                  className="border-border-subtle bg-surface-subtle/40 rounded-xl border p-3 text-sm"
                >
                  <dt className="text-ink-muted text-xs font-medium">{answer.prompt}</dt>
                  <dd className="text-ink-primary mt-1 whitespace-pre-line">{answer.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}

        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5">
            <Paperclip
              aria-hidden="true"
              className="text-ink-muted size-3.5 shrink-0"
              strokeWidth={1.75}
            />
            <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
              Lampiran referensi privat ({brief.attachments.length})
            </h3>
          </div>

          {downloadError ? (
            <Alert
              description={`${downloadError.file.fileName}: ${downloadError.message}`}
              title={downloadError.title}
              variant="danger"
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleDownload(downloadError.file)}
                  leftIcon={
                    <RefreshCw
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  }
                >
                  Coba lagi
                </Button>
              }
            />
          ) : null}

          {brief.attachments.length === 0 ? (
            <p className="text-ink-muted text-xs">Tidak ada berkas referensi yang dilampirkan.</p>
          ) : (
            <ul aria-label="Daftar lampiran privat brief" className="space-y-2">
              {brief.attachments.map(file => (
                <li
                  key={file.id}
                  className="border-border-subtle bg-surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <FileText
                      aria-hidden="true"
                      className="text-brand-primary size-4 shrink-0"
                      strokeWidth={1.75}
                    />
                    <div className="min-w-0">
                      <p className="text-ink-primary truncate font-medium">{file.fileName}</p>
                      <p className="text-ink-muted text-xs tabular-nums">
                        {formatFileSizeId(file.sizeBytes)} &middot; {file.contentType}
                      </p>
                    </div>
                  </div>

                  <Button
                    aria-label={`Unduh ${file.fileName}`}
                    disabled={downloadingId !== null && downloadingId !== file.id}
                    loading={downloadingId === file.id}
                    size="sm"
                    variant="outline"
                    onClick={() => void handleDownload(file)}
                    leftIcon={
                      <Download
                        aria-hidden="true"
                        className="size-3.5 shrink-0"
                        strokeWidth={1.75}
                      />
                    }
                  >
                    Unduh
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {clarification ? (
          <ClarificationSection
            busy={busy}
            canBypassClarification={canBypassClarification}
            clarification={clarification}
            onBypassClarificationClick={onBypassClarificationClick}
          />
        ) : null}
      </CardContent>
    </Card>
  )
}
