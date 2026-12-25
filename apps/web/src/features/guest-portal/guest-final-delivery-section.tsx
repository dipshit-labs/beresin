'use client'

import type { ApiTransport, FinalDeliveryAcceptance, Project } from '@/lib/api'

import { CheckCircle2, PackageCheck, RefreshCw } from 'lucide-react'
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
  useToast,
} from '@/components/ui'
import { PrivateFileList } from '@/features/workspace/projects/private-file-list'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatDateTimeWib } from '@/lib/format'

export interface GuestFinalDeliverySectionProps {
  readonly api: ApiTransport
  readonly commissionId: string
  readonly onConflictReload: () => void | Promise<void>
  readonly onDownloadFile?: (url: string, fileName: string) => void
  readonly onFinalDeliveryAccepted: (acceptance: FinalDeliveryAcceptance) => void
  readonly onUnauthorized: () => void
  readonly project: Project
}

function GuestDeliveryStatusAlert({
  delivery,
  isPending,
}: {
  readonly delivery: NonNullable<Project['finalDelivery']>
  readonly isPending: boolean
}) {
  if (isPending) {
    return (
      <Alert
        description="Proyek dan komisi baru berubah menjadi Selesai (Completed) setelah Anda menekan tombol Terima hasil akhir di bawah ini."
        title="Menunggu penerimaan akhir Anda"
        variant="info"
      />
    )
  }
  const description = delivery.acceptedAt
    ? `Hasil akhir diterima pada ${formatDateTimeWib(delivery.acceptedAt)}. Halaman ini kini menjadi arsip read-only.`
    : 'Hasil akhir telah diterima dan proyek selesai.'
  return <Alert description={description} title="Proyek & Komisi Selesai" variant="success" />
}

export function GuestFinalDeliverySection({
  api,
  commissionId,
  onConflictReload,
  onDownloadFile,
  onFinalDeliveryAccepted,
  onUnauthorized,
  project,
}: GuestFinalDeliverySectionProps) {
  const { toast } = useToast()
  const currentDeliveryId = project.finalDelivery?.id ?? null
  const [confirmingDeliveryId, setConfirmingDeliveryId] = useState<string | null>(null)
  const [trackedDeliveryId, setTrackedDeliveryId] = useState<string | null>(currentDeliveryId)
  const [submitting, setSubmitting] = useState(false)

  if (trackedDeliveryId !== currentDeliveryId) {
    setTrackedDeliveryId(currentDeliveryId)
    if (confirmingDeliveryId !== null) {
      setConfirmingDeliveryId(null)
    }
  }
  const [acceptError, setAcceptError] = useState<{
    readonly isConflict: boolean
    readonly message: string
    readonly title: string
  } | null>(null)

  const lockRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const delivery = project.finalDelivery
  if (!delivery) {
    return null
  }

  const isPending = delivery.status === 'Pending' && project.status !== 'Completed'
  const isConfirmDialogOpen =
    isPending && confirmingDeliveryId !== null && confirmingDeliveryId === delivery.id

  async function handleConfirmAccept() {
    if (
      !delivery ||
      !isPending ||
      confirmingDeliveryId === null ||
      confirmingDeliveryId !== delivery.id ||
      lockRef.current
    ) {
      return
    }
    const targetDeliveryId = confirmingDeliveryId
    lockRef.current = true
    setSubmitting(true)
    setAcceptError(null)

    try {
      const acceptance = await api.acceptProjectFinalDelivery(commissionId, {
        deliveryId: targetDeliveryId,
      })
      if (!mountedRef.current) {
        return
      }
      setConfirmingDeliveryId(null)
      onFinalDeliveryAccepted(acceptance)
      toast({
        description: 'Proyek dan komisi ini resmi ditandai Selesai. Terima kasih!',
        title: 'Hasil akhir diterima',
        variant: 'success',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && (error.status === 401 || error.status === 403)) {
        onUnauthorized()
        return
      }
      const normalized = normalizeApiError(error, 'final_delivery')
      setAcceptError({
        isConflict: isApiError(error) && error.status === 409,
        message: normalized.message,
        title: normalized.title,
      })
      setConfirmingDeliveryId(null)
    } finally {
      lockRef.current = false
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  return (
    <Card padding="lg" variant={isPending ? 'elevated' : 'default'}>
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
          <span className="text-ink-muted text-xs">
            Diunggah {formatDateTimeWib(delivery.submittedAt, { style: 'medium' })}
          </span>
        </div>
        <CardDescription>
          {isPending
            ? 'Desainer telah mengunggah berkas hasil akhir. Unduh dan periksa berkas di bawah ini sebelum menerima secara eksplisit.'
            : 'Anda telah menerima hasil akhir proyek ini. Berkas akhir tetap tersedia untuk diunduh sebagai arsip.'}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {acceptError ? (
          <Alert
            description={acceptError.message}
            title={acceptError.title}
            variant="danger"
            onDismiss={() => setAcceptError(null)}
            action={
              acceptError.isConflict ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void onConflictReload()}
                  leftIcon={
                    <RefreshCw
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  }
                >
                  Muat ulang
                </Button>
              ) : undefined
            }
          />
        ) : null}

        <GuestDeliveryStatusAlert delivery={delivery} isPending={isPending} />

        {delivery.note ? (
          <div className="border-border-subtle bg-surface-subtle/40 rounded-xl border p-3.5 text-sm">
            <p className="text-ink-muted text-xs font-medium">Catatan dari desainer</p>
            <p className="text-ink-primary mt-1 leading-relaxed whitespace-pre-line">
              {delivery.note}
            </p>
          </div>
        ) : null}

        <PrivateFileList
          api={api}
          ariaLabel="Daftar berkas hasil akhir"
          commissionId={commissionId}
          errorContext="guest_portal"
          files={delivery.files}
          onDownloadFile={onDownloadFile}
          onUnauthorized={onUnauthorized}
        />

        {isPending ? (
          <div className="border-border-subtle flex flex-wrap items-center justify-end gap-3 border-t pt-4">
            <Button
              disabled={submitting}
              variant="primary"
              onClick={() => setConfirmingDeliveryId(delivery.id)}
              leftIcon={
                <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              }
            >
              Terima hasil akhir
            </Button>
          </div>
        ) : null}
      </CardContent>

      <ConfirmDialog
        cancelLabel="Batal"
        confirmLabel="Ya, terima hasil akhir & selesaikan"
        confirmVariant="primary"
        description="Dengan menerima penyerahan akhir ini, baik Proyek maupun Komisi akan ditandai Selesai (Completed) secara permanen dan tidak dapat diubah lagi. Pastikan seluruh berkas final telah Anda unduh dan periksa."
        loading={submitting}
        open={isConfirmDialogOpen}
        title="Terima hasil akhir proyek ini?"
        onClose={() => setConfirmingDeliveryId(null)}
        onConfirm={() => void handleConfirmAccept()}
      />
    </Card>
  )
}
