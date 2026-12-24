'use client'

import type { ApiTransport, ErrorDisplayContext, PrivateFile } from '@/lib/api'

import { Download, FileText, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Alert, Button } from '@/components/ui'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatFileSizeId } from '@/lib/format'

import { triggerSafeFileDownload } from './project-helpers'

export interface PrivateFileListProps {
  readonly api: ApiTransport
  readonly ariaLabel?: string
  readonly commissionId: string
  readonly errorContext?: ErrorDisplayContext
  readonly files: readonly PrivateFile[]
  readonly onDownloadFile?: (url: string, fileName: string) => void
  readonly onUnauthorized?: () => void | Promise<void>
}

export function PrivateFileList({
  api,
  ariaLabel = 'Daftar berkas privat',
  commissionId,
  errorContext = 'project',
  files,
  onDownloadFile,
  onUnauthorized,
}: PrivateFileListProps) {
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
        triggerSafeFileDownload(presigned.url, file.fileName)
      }
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && error.status === 401 && onUnauthorized) {
        await onUnauthorized()
        if (!mountedRef.current) {
          return
        }
      }
      const normalized = normalizeApiError(error, errorContext)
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

  if (files.length === 0) {
    return null
  }

  return (
    <div className="space-y-2">
      {downloadError ? (
        <Alert
          description={`${downloadError.file.fileName}: ${downloadError.message}`}
          title={downloadError.title}
          variant="danger"
          onDismiss={() => setDownloadError(null)}
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleDownload(downloadError.file)}
              leftIcon={
                <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              }
            >
              Coba lagi
            </Button>
          }
        />
      ) : null}

      <ul aria-label={ariaLabel} className="space-y-2">
        {files.map(file => (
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
                <Download aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              }
            >
              Unduh
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
