'use client'

import type { ChangeEvent } from 'react'

import type { ApiTransport, Service, ServiceSample } from '@/lib/api'
import type { FileValidationError } from '@/lib/file-validation'

import { ArrowLeft, ArrowRight, ImagePlus, Trash2 } from 'lucide-react'
import { useId, useRef, useState } from 'react'

import { Alert, Button, useToast } from '@/components/ui'
import { normalizeApiError } from '@/lib/api'
import {
  MAX_ATTACHMENT_SIZE_BYTES,
  MAX_SAMPLE_COUNT,
  resolveSampleContentType,
  SAMPLE_ACCEPT_ATTRIBUTE,
  validateSampleFiles,
} from '@/lib/file-validation'
import { formatFileSizeId } from '@/lib/format'

export interface ServiceSamplesEditorProps {
  readonly api: ApiTransport
  readonly disabled?: boolean
  readonly onBusyChange?: (busy: boolean) => void
  readonly onServiceUpdated: (updated: Service) => void
  readonly service: Service | null
}

export function ServiceSamplesEditor({
  api,
  disabled = false,
  onBusyChange,
  onServiceUpdated,
  service,
}: ServiceSamplesEditorProps) {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const { toast } = useToast()

  const [uploading, setUploading] = useState(false)
  const [mutatingOrder, setMutatingOrder] = useState(false)
  const [validationErrors, setValidationErrors] = useState<readonly FileValidationError[]>([])
  const [uploadError, setUploadError] = useState<string | null>(null)

  if (!service) {
    return (
      <Alert
        description="Simpan layanan ini terlebih dahulu agar ID layanan terbentuk. Setelah tersimpan, Anda dapat langsung mengunggah contoh karya publik (PNG, JPG, atau WebP maks. 10 MB)."
        title="Contoh karya publik tersedia setelah layanan dibuat"
        variant="info"
      />
    )
  }

  const activeService = service
  const samples = activeService.samples
  const remainingSlots = Math.max(0, MAX_SAMPLE_COUNT - samples.length)
  const isBusy = uploading || mutatingOrder || disabled

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    // Copy FileList before resetting input.value because Chromium empties live FileList in place.
    const incoming = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    if (incoming.length === 0 || isBusy) {
      return
    }

    setUploadError(null)
    const existingCandidates = samples.map(sample => ({
      name: sample.fileName,
      type: sample.contentType,
      size: sample.sizeBytes,
    }))

    const { accepted, errors } = validateSampleFiles(existingCandidates, incoming, {
      maxFiles: MAX_SAMPLE_COUNT,
      maxSizeBytes: MAX_ATTACHMENT_SIZE_BYTES,
    })
    setValidationErrors(errors)

    if (accepted.length === 0) {
      return
    }

    setUploading(true)
    onBusyChange?.(true)
    try {
      const uploadedIds: string[] = []
      for (const file of accepted) {
        const contentType = resolveSampleContentType(file)
        if (!contentType) {
          continue
        }

        const reservation = await api.createServiceSampleUpload(activeService.id, {
          contentType,
          fileName: file.name,
          sizeBytes: file.size,
        })
        await api.uploadFileToPresignedUrl(reservation, file)
        uploadedIds.push(reservation.fileId)
      }

      if (uploadedIds.length > 0) {
        const nextFileIds = [...samples.map(item => item.id), ...uploadedIds]
        const updated = await api.updateService(activeService.id, {
          sampleFileIds: nextFileIds,
        })
        onServiceUpdated(updated)
        toast({
          description: `${uploadedIds.length} contoh karya publik berhasil ditautkan ke layanan.`,
          title: 'Contoh karya terunggah',
          variant: 'success',
        })
      }
    } catch (error) {
      const normalized = normalizeApiError(error, 'upload')
      setUploadError(normalized.message)
    } finally {
      setUploading(false)
      onBusyChange?.(false)
    }
  }

  async function commitSampleOrder(nextSamples: readonly ServiceSample[]) {
    setUploadError(null)
    setMutatingOrder(true)
    onBusyChange?.(true)
    try {
      const updated = await api.updateService(activeService.id, {
        sampleFileIds: nextSamples.map(item => item.id),
      })
      onServiceUpdated(updated)
    } catch (error) {
      const normalized = normalizeApiError(error, 'upload')
      setUploadError(normalized.message)
    } finally {
      setMutatingOrder(false)
      onBusyChange?.(false)
    }
  }

  function handleMoveSample(index: number, delta: -1 | 1) {
    const target = index + delta
    if (target < 0 || target >= samples.length || isBusy) {
      return
    }
    const next = [...samples]
    const current = next[index]
    const swap = next[target]
    if (!current || !swap) {
      return
    }
    next[index] = swap
    next[target] = current
    void commitSampleOrder(next)
  }

  function handleRemoveSample(sampleId: string) {
    if (isBusy) {
      return
    }
    const next = samples.filter(item => item.id !== sampleId)
    void commitSampleOrder(next)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-ink-secondary text-xs leading-relaxed">
          Format gambar saja:{' '}
          <strong className="text-ink-primary font-medium">PNG, JPG, atau WebP</strong> (tanpa PDF),
          maksimal {formatFileSizeId(MAX_ATTACHMENT_SIZE_BYTES)} per gambar, hingga{' '}
          {MAX_SAMPLE_COUNT} contoh karya.
        </p>

        {!disabled ? (
          <div>
            <input
              ref={inputRef}
              multiple
              accept={SAMPLE_ACCEPT_ATTRIBUTE}
              className="sr-only"
              disabled={isBusy || remainingSlots === 0}
              id={inputId}
              type="file"
              onChange={handleFileSelect}
            />
            <Button
              disabled={isBusy || remainingSlots === 0}
              loading={uploading}
              loadingText="Mengunggah contoh…"
              size="sm"
              variant="outline"
              onClick={() => inputRef.current?.click()}
              leftIcon={
                <ImagePlus aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              }
            >
              Unggah contoh karya
            </Button>
          </div>
        ) : null}
      </div>

      {uploadError ? (
        <Alert
          description={uploadError}
          title="Gagal memperbarui contoh karya"
          variant="danger"
          onDismiss={() => setUploadError(null)}
        />
      ) : null}

      {validationErrors.length > 0 ? (
        <Alert
          title="Sebagian berkas tidak dapat diunggah"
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

      {samples.length === 0 ? (
        <div className="border-border-subtle bg-surface-subtle/40 text-ink-secondary rounded-xl border border-dashed px-4 py-8 text-center text-sm">
          Belum ada contoh karya publik pada layanan ini.
        </div>
      ) : (
        <ul
          aria-label="Galeri contoh karya layanan"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {samples.map((sample, index) => (
            <li
              key={sample.id}
              className="border-border-subtle bg-surface-card flex flex-col overflow-hidden rounded-xl border shadow-xs"
            >
              <div className="bg-surface-subtle relative aspect-16/10 w-full overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element -- Presigned R2 and data URLs cannot be statically optimized by next/image */}
                <img
                  alt={`Contoh karya ${index + 1}: ${sample.fileName}`}
                  className="size-full object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                  src={sample.url}
                />
              </div>

              <div className="flex flex-1 flex-col justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p
                    className="text-ink-primary truncate text-xs font-medium"
                    title={sample.fileName}
                  >
                    {sample.fileName}
                  </p>
                  <p className="text-ink-muted text-[11px] tabular-nums">
                    {formatFileSizeId(sample.sizeBytes)}
                  </p>
                </div>

                {!disabled ? (
                  <div className="border-border-subtle flex items-center justify-between gap-1 border-t pt-2">
                    <div className="flex items-center gap-1">
                      <Button
                        aria-label={`Geser contoh karya ${sample.fileName} ke kiri`}
                        disabled={isBusy || index === 0}
                        size="sm"
                        variant="ghost"
                        onClick={() => handleMoveSample(index, -1)}
                        leftIcon={
                          <ArrowLeft
                            aria-hidden="true"
                            className="size-3.5 shrink-0"
                            strokeWidth={1.75}
                          />
                        }
                      >
                        <span className="sr-only">Geser kiri</span>
                      </Button>
                      <Button
                        aria-label={`Geser contoh karya ${sample.fileName} ke kanan`}
                        disabled={isBusy || index === samples.length - 1}
                        size="sm"
                        variant="ghost"
                        onClick={() => handleMoveSample(index, 1)}
                        leftIcon={
                          <ArrowRight
                            aria-hidden="true"
                            className="size-3.5 shrink-0"
                            strokeWidth={1.75}
                          />
                        }
                      >
                        <span className="sr-only">Geser kanan</span>
                      </Button>
                    </div>

                    <Button
                      aria-label={`Hapus contoh karya ${sample.fileName}`}
                      disabled={isBusy}
                      size="sm"
                      variant="ghost"
                      onClick={() => handleRemoveSample(sample.id)}
                      leftIcon={
                        <Trash2
                          aria-hidden="true"
                          className="size-3.5 shrink-0"
                          strokeWidth={1.75}
                        />
                      }
                    >
                      Hapus
                    </Button>
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
