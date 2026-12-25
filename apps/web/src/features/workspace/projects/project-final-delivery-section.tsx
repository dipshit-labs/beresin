'use client'

import type { CachedProjectUploadEntry } from './project-helpers'
import type { ApiTransport, Project } from '@/lib/api'

import { CheckCircle2, Clock, PackageCheck, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  FileDropzone,
  Textarea,
  useToast,
} from '@/components/ui'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatDateTimeWib } from '@/lib/format'

import { PrivateFileList } from './private-file-list'
import {
  FINAL_DELIVERY_STATUS_LABELS,
  isUncertainSubmissionError,
  reconcileUncertainProjectSubmission,
  uploadProjectFilesWithCache,
} from './project-helpers'

export interface ProjectFinalDeliverySectionProps {
  readonly api: ApiTransport
  readonly onDownloadFile?: (url: string, fileName: string) => void
  readonly onFinalDeliverySubmitted: (updatedProject: Project) => void
  readonly onUnauthorized: () => void | Promise<void>
  readonly project: Project
  readonly readOnly: boolean
}

function FinalDeliveryStatusBanner({ delivery }: { readonly delivery?: Project['finalDelivery'] }) {
  if (!delivery) {
    return null
  }
  if (delivery.status === 'Accepted') {
    const description = delivery.acceptedAt
      ? `Diterima secara eksplisit pada ${formatDateTimeWib(delivery.acceptedAt)}. Proyek dan komisi telah ditandai Selesai.`
      : 'Klien telah menerima penyerahan akhir. Proyek dan komisi telah ditandai Selesai.'
    return (
      <Alert description={description} title="Hasil akhir telah diterima klien" variant="success" />
    )
  }
  return (
    <Alert
      description={`Diunggah pada ${formatDateTimeWib(delivery.submittedAt)}. Status proyek tetap Dalam peninjauan sampai klien menekan Terima hasil akhir di portal privatnya — penyerahan akhir baru tidak dapat diunggah selama penyerahan ini masih menunggu keputusan klien.`}
      title="Menunggu persetujuan akhir dari klien (Dalam peninjauan)"
      variant="info"
    />
  )
}

export function ProjectFinalDeliverySection({
  api,
  onDownloadFile,
  onFinalDeliverySubmitted,
  onUnauthorized,
  project,
  readOnly,
}: ProjectFinalDeliverySectionProps) {
  const { toast } = useToast()
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [note, setNote] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [uploadProgressLabel, setUploadProgressLabel] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const uploadCacheRef = useRef<WeakMap<File, CachedProjectUploadEntry>>(new WeakMap())
  const submitLockRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const delivery = project.finalDelivery
  const isSubmissionBlocked = readOnly || delivery?.status === 'Pending'

  function handleOpenConfirm() {
    if (isSubmissionBlocked) {
      return
    }
    if (selectedFiles.length === 0) {
      setFormError(
        'Lampirkan minimal 1 berkas final (maks. 5 berkas) sebelum menyerahkan hasil akhir.',
      )
      return
    }
    setFormError(null)
    setConfirmOpen(true)
  }

  async function handleSubmissionError(
    error: unknown,
    uploadedFileIds: readonly string[],
    previousFinalDeliveryId: string | undefined,
  ) {
    if (isApiError(error) && error.status === 401) {
      await onUnauthorized()
      if (!mountedRef.current) {
        return
      }
    }
    if (uploadedFileIds.length > 0 && isUncertainSubmissionError(error)) {
      const reconciled = await reconcileUncertainProjectSubmission({
        api,
        cache: uploadCacheRef.current,
        fileIds: uploadedFileIds,
        files: selectedFiles,
        kind: 'final_delivery',
        previousFinalDeliveryId,
        projectId: project.id,
      })
      if (!mountedRef.current) {
        return
      }
      if (reconciled.kind === 'committed') {
        setConfirmOpen(false)
        setSelectedFiles([])
        setNote('')
        onFinalDeliverySubmitted(reconciled.project)
        toast({
          title: 'Penyerahan akhir sudah tersimpan',
          variant: 'success',
          description:
            'Koneksi sempat terputus, tetapi berkas penyerahan akhir Anda sudah tercatat di server.',
        })
        return
      }
    }
    const normalized = normalizeApiError(error, 'final_delivery')
    setFormError(normalized.message)
    setConfirmOpen(false)
  }

  async function handleConfirmSubmit() {
    if (submitLockRef.current || isSubmissionBlocked || selectedFiles.length === 0) {
      return
    }
    setFormError(null)
    submitLockRef.current = true
    setSubmitting(true)

    const previousFinalDeliveryId = project.finalDelivery?.id
    let uploadedFileIds: string[] = []
    try {
      uploadedFileIds = await uploadProjectFilesWithCache({
        api,
        cache: uploadCacheRef.current,
        files: selectedFiles,
        projectId: project.id,
        onProgress: label => {
          if (mountedRef.current) {
            setUploadProgressLabel(label)
          }
        },
      })

      if (!mountedRef.current) {
        return
      }
      setUploadProgressLabel('Mengirim penyerahan akhir…')

      const trimmedNote = note.trim()
      const updated = await api.submitProjectFinalDelivery(project.id, {
        fileIds: uploadedFileIds,
        ...(trimmedNote ? { note: trimmedNote } : {}),
      })
      if (!mountedRef.current) {
        return
      }

      setConfirmOpen(false)
      setSelectedFiles([])
      setNote('')
      onFinalDeliverySubmitted(updated)
      toast({
        title: 'Penyerahan akhir terkirim',
        variant: 'success',
        description:
          'Proyek berpindah ke Dalam peninjauan dan menunggu persetujuan eksplisit dari klien.',
      })
    } catch (error) {
      if (mountedRef.current) {
        await handleSubmissionError(error, uploadedFileIds, previousFinalDeliveryId)
      }
    } finally {
      submitLockRef.current = false
      if (mountedRef.current) {
        setSubmitting(false)
        setUploadProgressLabel(null)
      }
    }
  }

  return (
    <Card padding="lg">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PackageCheck
              aria-hidden="true"
              className="text-brand-primary size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Penyerahan Akhir (Final Delivery)</CardTitle>
          </div>
          {delivery ? (
            <span className="border-border-subtle bg-surface-subtle text-ink-secondary rounded-full border px-2.5 py-0.5 text-xs font-medium">
              {FINAL_DELIVERY_STATUS_LABELS[delivery.status]}
            </span>
          ) : null}
        </div>
        <CardDescription>
          Unggah 1–5 berkas hasil akhir privat. Pengunggahan memindahkan proyek ke{' '}
          <strong className="text-ink-primary">Dalam peninjauan (In Review)</strong>; proyek dan
          komisi baru berstatus <strong className="text-ink-primary">Selesai (Completed)</strong>{' '}
          setelah klien menekan terima secara eksplisit.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        <FinalDeliveryStatusBanner delivery={delivery} />

        {delivery ? (
          <div className="border-border-subtle bg-surface-subtle/40 space-y-3 rounded-2xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-ink-primary flex items-center gap-1.5 font-semibold">
                {delivery.status === 'Accepted' ? (
                  <CheckCircle2
                    aria-hidden="true"
                    className="text-feedback-success-icon size-4 shrink-0"
                  />
                ) : (
                  <Clock aria-hidden="true" className="text-brand-primary size-4 shrink-0" />
                )}
                <span>Berkas Penyerahan Akhir ({delivery.files.length})</span>
              </span>
              <span className="text-ink-muted">
                Dikirim {formatDateTimeWib(delivery.submittedAt, { style: 'medium' })}
              </span>
            </div>

            {delivery.note ? (
              <p className="text-ink-secondary text-sm leading-relaxed whitespace-pre-line">
                {delivery.note}
              </p>
            ) : null}

            <PrivateFileList
              api={api}
              ariaLabel="Daftar berkas penyerahan akhir"
              commissionId={project.commissionId}
              errorContext="final_delivery"
              files={delivery.files}
              onDownloadFile={onDownloadFile}
              onUnauthorized={onUnauthorized}
            />
          </div>
        ) : null}

        {!isSubmissionBlocked ? (
          <div className="border-border-subtle bg-surface-subtle/40 space-y-4 rounded-2xl border p-4">
            <h3 className="text-ink-primary text-sm font-semibold">Kirim Penyerahan Akhir</h3>

            {formError ? (
              <Alert
                description={formError}
                title="Penyerahan akhir belum dapat dikirim"
                variant="danger"
                onDismiss={() => setFormError(null)}
              />
            ) : null}

            <FileDropzone
              description="Seret dan lepaskan berkas final (1–5 berkas) ke sini, atau pilih dari perangkat Anda."
              disabled={submitting}
              files={selectedFiles}
              id="final-delivery-files"
              label="Berkas hasil akhir (wajib 1–5 berkas)"
              onFilesChange={nextFiles => {
                setSelectedFiles(nextFiles)
                if (formError) {
                  setFormError(null)
                }
              }}
            />

            <Textarea
              disabled={submitting}
              id="final-delivery-note"
              label="Catatan penyerahan akhir (opsional)"
              placeholder="Contoh: Berkas CMYK siap cetak dengan bleed 3 mm dan versi digital 1080×1350."
              rows={2}
              value={note}
              onChange={event => setNote(event.target.value)}
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-ink-muted text-xs">
                {uploadProgressLabel ??
                  'Setelah dikirim, status proyek otomatis menjadi Dalam peninjauan (In Review).'}
              </p>
              <Button
                disabled={submitting}
                loading={submitting}
                loadingText={uploadProgressLabel ?? 'Mengirim…'}
                variant="primary"
                onClick={handleOpenConfirm}
                leftIcon={
                  <Upload aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                }
              >
                Kirim penyerahan akhir
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>

      <ConfirmDialog
        cancelLabel="Batal"
        confirmLabel="Ya, kirim penyerahan akhir"
        confirmVariant="primary"
        description={`Sebanyak ${selectedFiles.length} berkas privat akan dikirim sebagai penyerahan akhir dan memindahkan proyek ke Dalam peninjauan (In Review). Proyek baru menjadi Selesai setelah klien menekan Terima hasil akhir.`}
        loading={submitting}
        open={confirmOpen}
        title="Kirim berkas penyerahan akhir ke klien?"
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => void handleConfirmSubmit()}
      />
    </Card>
  )
}
