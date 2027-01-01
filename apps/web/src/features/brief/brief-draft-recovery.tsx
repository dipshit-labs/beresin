'use client'

import type { RefObject } from 'react'

import type { SavedBriefAttachmentClaim } from './brief-draft-storage'

import { RefreshCw, Trash2 } from 'lucide-react'

import { Alert } from '@/components/ui'

import { isAttachmentClaimStillValid } from './brief-draft-storage'

export function BriefReturnNotice({
  expiredCount,
  validCount,
}: {
  readonly expiredCount: number
  readonly validCount: number
}) {
  const description =
    expiredCount > 0
      ? `Draf dan ${validCount} lampiran valid tetap aman. Unggah ulang ${expiredCount} lampiran yang kedaluwarsa, lalu klik Kirim brief.`
      : validCount > 0
        ? `Draf dan ${validCount} lampiran validmu tetap aman. Periksa lagi lalu klik Kirim brief.`
        : 'Draf briefmu tetap aman setelah kembali dari masuk akun. Brief baru terkirim setelah kamu klik Kirim brief.'

  return (
    <Alert
      description={description}
      role="status"
      title="Draf brief dipulihkan"
      variant={expiredCount > 0 ? 'warning' : 'success'}
    />
  )
}

function SavedBriefAttachmentRow({
  attachErrorRef,
  disabled,
  errorId,
  firstExpiredInputRef,
  hasError,
  isReplacing,
  item,
  onRemove,
  onReplace,
  valid,
}: {
  readonly attachErrorRef: boolean
  readonly disabled: boolean
  readonly errorId?: string
  readonly firstExpiredInputRef?: RefObject<HTMLInputElement | null>
  readonly hasError: boolean
  readonly isReplacing: boolean
  readonly item: SavedBriefAttachmentClaim
  readonly valid: boolean
  readonly onRemove: (fileId: string) => void
  readonly onReplace: (fileId: string, file: File) => void
}) {
  const showErrorAttrs = attachErrorRef && hasError

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-ink-primary truncate font-medium">{item.fileName}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={
              valid
                ? 'text-feedback-success-fg font-semibold'
                : 'text-feedback-danger-fg font-semibold'
            }
          >
            {valid ? 'Siap dipakai' : 'Kedaluwarsa'}
          </span>
          {!valid ? (
            <span className="text-feedback-danger-fg">
              Unggah ulang lampiran ini saja tanpa mengganti lampiran valid lainnya.
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {!valid ? (
          <label className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle has-[:focus-visible]:outline-ring-focus inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2">
            <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>{isReplacing ? 'Mengunggah...' : 'Unggah ulang'}</span>
            <input
              ref={attachErrorRef ? firstExpiredInputRef : undefined}
              accept="image/png,image/jpeg,image/webp,application/pdf"
              aria-describedby={showErrorAttrs ? errorId : undefined}
              aria-invalid={showErrorAttrs ? true : undefined}
              aria-label={`Unggah ulang ${item.fileName}`}
              className="sr-only"
              disabled={disabled || isReplacing}
              type="file"
              onChange={event => {
                const picked = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (picked) {
                  onReplace(item.fileId, picked)
                }
              }}
            />
          </label>
        ) : null}

        <button
          aria-label={`Hapus ${item.fileName}`}
          className="text-ink-muted hover:text-feedback-danger-fg focus-visible:outline-ring-focus inline-flex min-h-8 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium focus-visible:outline-3 focus-visible:outline-offset-2"
          disabled={disabled || isReplacing}
          type="button"
          onClick={() => onRemove(item.fileId)}
        >
          <Trash2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
          <span>Hapus</span>
        </button>
      </div>
    </li>
  )
}

export function SavedBriefAttachmentsSection({
  disabled,
  errorId,
  firstExpiredInputRef,
  hasError = false,
  onRemove,
  onReplace,
  replacingFileIds,
  savedAttachments,
}: {
  readonly disabled: boolean
  readonly errorId?: string
  readonly firstExpiredInputRef?: RefObject<HTMLInputElement | null>
  readonly hasError?: boolean
  readonly replacingFileIds: ReadonlySet<string>
  readonly savedAttachments: readonly SavedBriefAttachmentClaim[]
  readonly onRemove: (fileId: string) => void
  readonly onReplace: (fileId: string, file: File) => void
}) {
  if (savedAttachments.length === 0) {
    return null
  }

  let assignedExpiredRef = false

  return (
    <div className="space-y-2">
      <p className="text-ink-primary text-xs font-semibold">
        Lampiran tersimpan ({savedAttachments.length})
      </p>
      <ul
        aria-label="Daftar lampiran tersimpan"
        className="border-border-subtle divide-border-subtle divide-y rounded-xl border"
      >
        {savedAttachments.map(item => {
          const valid = isAttachmentClaimStillValid(item)
          const attachErrorRef = !valid && !assignedExpiredRef
          if (attachErrorRef) {
            assignedExpiredRef = true
          }

          return (
            <SavedBriefAttachmentRow
              key={item.fileId}
              attachErrorRef={attachErrorRef}
              disabled={disabled}
              errorId={errorId}
              firstExpiredInputRef={firstExpiredInputRef}
              hasError={hasError}
              isReplacing={replacingFileIds.has(item.fileId)}
              item={item}
              valid={valid}
              onRemove={onRemove}
              onReplace={onReplace}
            />
          )
        })}
      </ul>
    </div>
  )
}
