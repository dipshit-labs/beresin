'use client'

import type { ChangeEvent, DragEvent, KeyboardEvent } from 'react'

import type { FileValidationError } from '@/lib/file-validation'

import { FileText, Trash2, UploadCloud } from 'lucide-react'
import { useId, useRef, useState } from 'react'

import { cn } from '@/lib/cn'
import {
  ATTACHMENT_ACCEPT_ATTRIBUTE,
  MAX_ATTACHMENT_COUNT,
  MAX_ATTACHMENT_SIZE_BYTES,
  validateSelectedFiles,
} from '@/lib/file-validation'
import { formatFileSizeId } from '@/lib/format'

import { Alert } from './alert'

export interface FileDropzoneProps {
  className?: string
  description?: string
  disabled?: boolean
  error?: string
  files?: readonly File[]
  id?: string
  label?: string
  maxFiles?: number
  maxSizeBytes?: number
  onFilesChange?: (files: File[]) => void
  onValidationErrors?: (errors: readonly FileValidationError[]) => void
}

export function FileDropzone({
  className,
  description = 'Seret dan lepaskan berkas ke sini, atau pilih dari perangkat Anda.',
  disabled = false,
  error,
  files,
  id,
  label = 'Lampiran referensi',
  maxFiles = MAX_ATTACHMENT_COUNT,
  maxSizeBytes = MAX_ATTACHMENT_SIZE_BYTES,
  onFilesChange,
  onValidationErrors,
}: FileDropzoneProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const hintId = `${inputId}-hint`
  const inputRef = useRef<HTMLInputElement>(null)

  const [internalFiles, setInternalFiles] = useState<File[]>([])
  const [validationErrors, setValidationErrors] = useState<readonly FileValidationError[]>([])
  const [isDragging, setIsDragging] = useState(false)

  const isControlled = files !== undefined
  const activeFiles = isControlled ? files : internalFiles
  const isAtLimit = activeFiles.length >= maxFiles

  function commitFiles(nextFiles: File[]) {
    if (!isControlled) {
      setInternalFiles(nextFiles)
    }
    onFilesChange?.(nextFiles)
  }

  function processIncomingFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0 || disabled) {
      return
    }

    const incoming = Array.from(fileList)
    const { accepted, errors } = validateSelectedFiles(activeFiles, incoming, {
      maxFiles,
      maxSizeBytes,
    })

    setValidationErrors(errors)
    onValidationErrors?.(errors)

    if (accepted.length > 0) {
      commitFiles([...activeFiles, ...accepted])
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    processIncomingFiles(event.target.files)
    event.target.value = ''
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    if (!disabled && !isAtLimit) {
      setIsDragging(true)
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setIsDragging(false)
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setIsDragging(false)
    if (disabled) {
      return
    }
    processIncomingFiles(event.dataTransfer.files)
  }

  function handleTriggerClick() {
    if (!disabled && !isAtLimit) {
      inputRef.current?.click()
    }
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      handleTriggerClick()
    }
  }

  function handleRemoveFile(indexToRemove: number) {
    if (disabled) {
      return
    }
    const nextFiles = activeFiles.filter((_, index) => index !== indexToRemove)
    setValidationErrors([])
    commitFiles(nextFiles)
  }

  return (
    <div className={cn('flex flex-col gap-2.5', className)}>
      {label ? (
        <div className="flex items-baseline justify-between gap-2">
          <label className="text-ink-primary text-sm font-medium" htmlFor={inputId}>
            {label}
          </label>
          <span className="text-ink-muted font-mono text-xs tabular-nums">
            {activeFiles.length}/{maxFiles} berkas
          </span>
        </div>
      ) : null}

      <div
        aria-describedby={hintId}
        aria-disabled={disabled || isAtLimit}
        aria-label={`${label}. Format yang didukung: PNG, JPG, WebP, atau PDF. Maksimal ${maxFiles} berkas dan ${formatFileSizeId(maxSizeBytes)} per berkas.`}
        role="button"
        tabIndex={disabled || isAtLimit ? -1 : 0}
        onClick={handleTriggerClick}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onKeyDown={handleTriggerKeyDown}
        className={cn(
          'flex flex-col items-center justify-center rounded-xl border border-dashed px-5 py-7 text-center transition-[border-color,background-color] duration-150',
          'focus-visible:outline-ring-focus focus-visible:outline-2 focus-visible:outline-offset-2',
          disabled || isAtLimit
            ? 'border-border-subtle bg-surface-subtle/60 cursor-not-allowed opacity-65'
            : 'border-border-strong bg-surface-card hover:border-brand-primary hover:bg-brand-primary-soft/40 cursor-pointer',
          isDragging && 'border-brand-primary bg-brand-primary-soft/70',
          (error || validationErrors.length > 0) && 'border-feedback-danger-icon',
        )}
      >
        <input
          ref={inputRef}
          multiple
          accept={ATTACHMENT_ACCEPT_ATTRIBUTE}
          className="sr-only"
          disabled={disabled || isAtLimit}
          id={inputId}
          tabIndex={-1}
          type="file"
          onChange={handleInputChange}
        />

        <div className="border-border-subtle bg-surface-subtle text-brand-primary flex size-10 shrink-0 items-center justify-center rounded-full border">
          <UploadCloud aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
        </div>

        <p className="text-ink-primary mt-3 text-sm font-medium text-pretty">
          {isAtLimit ? `Batas ${maxFiles} berkas sudah tercapai` : description}
        </p>

        <p className="text-ink-muted mt-1 text-xs leading-relaxed text-pretty" id={hintId}>
          Format didukung:{' '}
          <span className="text-ink-secondary font-medium">PNG, JPG, WebP, PDF</span> &middot; Maks.{' '}
          {formatFileSizeId(maxSizeBytes)} per berkas &middot; Hingga {maxFiles} berkas
        </p>
      </div>

      {error ? <Alert description={error} title="Lampiran belum valid" variant="danger" /> : null}

      {validationErrors.length > 0 ? (
        <Alert
          title="Sebagian berkas tidak dapat dilampirkan"
          variant="danger"
          onDismiss={() => setValidationErrors([])}
        >
          <ul className="list-disc space-y-1 ps-4 text-xs leading-relaxed">
            {validationErrors.map(item => (
              <li key={`${item.code}-${item.fileName}`}>{item.message}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      {activeFiles.length > 0 ? (
        <ul aria-label="Daftar berkas terpilih" className="flex flex-col gap-2">
          {activeFiles.map((file, index) => (
            <li
              key={`${file.name}-${file.size}-${file.type}-${file.lastModified}`}
              className="border-border-subtle bg-surface-card flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-sm"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <FileText
                  aria-hidden="true"
                  className="text-brand-primary size-4 shrink-0"
                  strokeWidth={1.75}
                />
                <div className="min-w-0">
                  <p className="text-ink-primary truncate font-medium">{file.name}</p>
                  <p className="text-ink-muted text-xs tabular-nums">
                    {formatFileSizeId(file.size)}
                  </p>
                </div>
              </div>

              <button
                aria-label={`Hapus berkas ${file.name}`}
                className="text-ink-muted hover:bg-feedback-danger-bg hover:text-feedback-danger-icon focus-visible:outline-ring-focus inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50"
                disabled={disabled}
                type="button"
                onClick={() => handleRemoveFile(index)}
              >
                <Trash2 aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
