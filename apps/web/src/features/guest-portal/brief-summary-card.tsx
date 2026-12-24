'use client'

import type { ApiTransport, Brief, PrivateFile } from '@/lib/api'

import { Calendar, Download, FileText, Paperclip, RefreshCw, Wallet } from 'lucide-react'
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
import { normalizeApiError } from '@/lib/api'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { formatDateId, formatDateTimeWib, formatFileSizeId } from '@/lib/format'

export interface BriefSummaryCardProps {
  readonly api: ApiTransport
  readonly brief: Brief
  readonly commissionId: string
  readonly onDownloadFile?: (url: string, fileName: string) => void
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

export function BriefSummaryCard({
  api,
  brief,
  commissionId,
  onDownloadFile,
}: BriefSummaryCardProps) {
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
      const normalized = normalizeApiError(error, 'guest_portal')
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
            <CardTitle>Brief Asli</CardTitle>
          </div>
          <span className="text-ink-muted text-xs">
            Dikirim {formatDateTimeWib(brief.submittedAt)}
          </span>
        </div>
        <CardDescription>
          Catatan brief bersifat tetap sebagai acuan bersama antara Anda dan desainer.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        <dl className="border-border-subtle bg-surface-subtle/50 grid grid-cols-1 gap-3 rounded-xl border p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-ink-muted text-xs">Nama klien</dt>
            <dd className="text-ink-primary mt-0.5 font-medium">{brief.clientName}</dd>
          </div>
          <div>
            <dt className="text-ink-muted text-xs">Email kontak</dt>
            <dd className="text-ink-primary mt-0.5 break-all">{brief.clientEmail}</dd>
          </div>

          {brief.preferredDeadline ? (
            <div>
              <dt className="text-ink-muted flex items-center gap-1 text-xs">
                <Calendar aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span>Tenggat waktu pilihan</span>
              </dt>
              <dd className="text-ink-primary mt-0.5 font-medium">
                {formatDateId(brief.preferredDeadline)}
              </dd>
            </div>
          ) : null}

          {brief.budget ? (
            <div>
              <dt className="text-ink-muted flex items-center gap-1 text-xs">
                <Wallet aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span>Anggaran pilihan</span>
              </dt>
              <dd className="text-ink-primary mt-0.5 font-semibold tabular-nums">
                {formatMoneyAmount(brief.budget.amount, brief.budget.currency)}
              </dd>
            </div>
          ) : null}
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
          <div className="space-y-2.5">
            <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
              Jawaban pertanyaan layanan
            </h3>
            <dl className="space-y-2.5">
              {brief.answers.map(answer => (
                <div
                  key={answer.questionKey}
                  className="border-border-subtle bg-surface-subtle/40 rounded-xl border p-3.5 text-sm"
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
      </CardContent>
    </Card>
  )
}
