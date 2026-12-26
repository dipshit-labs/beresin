'use client'

import type { ApiTransport } from '@/lib/api'

import { ArrowRight, CheckCircle2, KeyRound, Mail, RefreshCw, ShieldAlert } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { GuestPortalShell } from '@/components/layouts'
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@/components/ui'
import { DemoMagicLinkBanner } from '@/features/demo/demo-magic-link-banner'
import { getApiClient, normalizeApiError } from '@/lib/api'

import { isTransientVerificationError, verifyGuestTokenOnce } from './guest-verification-helpers'

export interface GuestVerificationViewProps {
  readonly api?: ApiTransport
  readonly commissionId?: string
  readonly onVerified?: (commissionUrl: string) => void
  readonly reason?: 'unauthenticated' | 'verify'
  readonly token?: string
}

type VerifyState =
  | { readonly status: 'prompt' }
  | { readonly status: 'verifying' }
  | { readonly status: 'verified' }
  | {
      readonly code: string
      readonly message: string
      readonly retryable: boolean
      readonly status: 'error'
      readonly title: string
    }

function scrubTokenFromAddressBar(): void {
  if (typeof globalThis.window === 'undefined') {
    return
  }
  try {
    const currentUrl = new URL(globalThis.window.location.href)
    const fragment = new URLSearchParams(currentUrl.hash.slice(1))
    if (!currentUrl.searchParams.has('token') && !fragment.has('token')) {
      return
    }
    currentUrl.searchParams.delete('token')
    if (fragment.has('token')) {
      fragment.delete('token')
      currentUrl.hash = fragment.toString()
    }
    const cleanPath = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`
    globalThis.window.history.replaceState(globalThis.window.history.state, '', cleanPath)
  } catch {
    // Ignore history API restrictions.
  }
}

function VerifyingStatusCard() {
  return (
    <Card padding="lg" variant="elevated">
      <div aria-busy="true" className="space-y-4" role="status">
        <div className="flex items-center gap-3">
          <div className="bg-brand-primary-soft text-brand-primary flex size-10 shrink-0 items-center justify-center rounded-full">
            <KeyRound aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-ink-primary text-base font-semibold">
              Memverifikasi tautan akses Anda…
            </h2>
            <p className="text-ink-secondary text-sm">
              Mohon tunggu sebentar. Tautan sekali pakai sedang diverifikasi untuk membuka portal
              komisi privat.
            </p>
          </div>
        </div>
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-10 w-full rounded-lg" />
      </div>
    </Card>
  )
}

function VerifiedSuccessCard({ portalUrl }: { readonly portalUrl: string }) {
  return (
    <Card padding="lg" variant="elevated">
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <div className="bg-feedback-success-bg text-feedback-success-icon border-feedback-success-border flex size-10 shrink-0 items-center justify-center rounded-full border">
            <CheckCircle2 aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
          </div>
          <div className="min-w-0 space-y-1">
            <h2 className="text-ink-primary text-base font-semibold">Verifikasi berhasil</h2>
            <p className="text-ink-secondary text-sm leading-relaxed">
              Sesi tamu Anda sudah aktif. Anda sedang diarahkan ke portal komisi privat.
            </p>
          </div>
        </div>

        <Link
          className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
          href={portalUrl}
        >
          <span>Buka portal komisi sekarang</span>
          <ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
        </Link>
      </div>
    </Card>
  )
}

interface VerificationPromptCardProps {
  readonly commissionId: string
  readonly description: string
  readonly onDismissResendError: () => void
  readonly onResend: () => void
  readonly onRetryVerify?: () => void
  readonly resendDemoUrl: string | null
  readonly resendDone: boolean
  readonly resendError: { readonly message: string; readonly title: string } | null
  readonly resending: boolean
  readonly title: string
}

function VerificationPromptCard({
  commissionId,
  description,
  onDismissResendError,
  onResend,
  onRetryVerify,
  resendDemoUrl,
  resendDone,
  resendError,
  resending,
  title,
}: VerificationPromptCardProps) {
  return (
    <Card padding="lg" variant="elevated">
      <CardHeader>
        <div className="flex items-start gap-3">
          <div className="bg-feedback-warning-bg text-feedback-warning-icon border-feedback-warning-border mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full border">
            <ShieldAlert aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
          </div>
          <div className="min-w-0 space-y-1">
            <CardTitle>{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="mt-5 space-y-4">
        {!commissionId ? (
          <Alert
            description="Tautan tidak menyertakan ID komisi yang valid. Buka kembali tautan lengkap dari email konfirmasi pengajuan brief Anda."
            title="ID komisi tidak ditemukan"
            variant="danger"
          />
        ) : (
          <>
            {resendError ? (
              <Alert
                description={resendError.message}
                title={resendError.title}
                variant="danger"
                onDismiss={onDismissResendError}
              />
            ) : null}

            {resendDone ? (
              <Alert
                description="Periksa kotak masuk dan folder spam di email yang Anda gunakan saat mengajukan brief. Jika tautan belum tiba, tunggu satu menit sebelum meminta tautan lagi."
                title="Permintaan kirim ulang diterima"
                variant="success"
              />
            ) : null}

            {resendDemoUrl ? (
              <DemoMagicLinkBanner
                title="Tautan verifikasi demo baru tersedia"
                url={resendDemoUrl}
              />
            ) : null}

            <div className="border-border-subtle bg-surface-subtle/50 space-y-3 rounded-xl border p-4">
              <div className="flex items-start gap-2.5">
                <Mail
                  aria-hidden="true"
                  className="text-ink-muted mt-0.5 size-4 shrink-0"
                  strokeWidth={1.75}
                />
                <div className="min-w-0 space-y-1 text-xs leading-relaxed">
                  <p className="text-ink-primary font-medium">
                    Tautan kedaluwarsa atau sudah pernah terpakai?
                  </p>
                  <p className="text-ink-secondary text-pretty">
                    Minta tautan verifikasi baru ke alamat email pengaju brief. Tautan hanya berlaku
                    15 menit dan hanya dapat digunakan satu kali.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {onRetryVerify ? (
                  <Button
                    variant="primary"
                    onClick={onRetryVerify}
                    leftIcon={
                      <RefreshCw
                        aria-hidden="true"
                        className="size-4 shrink-0"
                        strokeWidth={1.75}
                      />
                    }
                  >
                    Coba verifikasi lagi
                  </Button>
                ) : null}

                <Button
                  loading={resending}
                  variant={onRetryVerify ? 'outline' : 'primary'}
                  onClick={onResend}
                  leftIcon={
                    <RefreshCw aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                  }
                >
                  Kirim ulang tautan verifikasi
                </Button>

                <Link
                  className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center rounded-lg border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
                  href="/demo"
                >
                  Ke Peluncur Demo
                </Link>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

export function GuestVerificationView({
  api,
  commissionId,
  onVerified,
  reason = 'verify',
  token,
}: GuestVerificationViewProps) {
  const client = api ?? getApiClient()
  const router = useRouter()

  const trimmedCommissionId = commissionId?.trim() ?? ''
  const trimmedToken = token?.trim() ?? ''
  const hasVerifiableInput = Boolean(trimmedCommissionId && trimmedToken)

  const [verifyState, setVerifyState] = useState<VerifyState>(() =>
    hasVerifiableInput ? { status: 'verifying' } : { status: 'prompt' },
  )
  const [attemptCount, setAttemptCount] = useState(0)
  const [resending, setResending] = useState(false)
  const [resendDone, setResendDone] = useState(false)
  const [resendDemoUrl, setResendDemoUrl] = useState<string | null>(null)
  const [resendError, setResendError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)

  const mountedRef = useRef(true)
  const capturedTokenRef = useRef(trimmedToken)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const activeToken = trimmedToken || capturedTokenRef.current
    if (!trimmedCommissionId || !activeToken) {
      return
    }
    capturedTokenRef.current = activeToken
    scrubTokenFromAddressBar()

    let cancelled = false

    async function runVerification() {
      try {
        await verifyGuestTokenOnce(client, trimmedCommissionId, activeToken)
        if (cancelled || !mountedRef.current) {
          return
        }
        setVerifyState({ status: 'verified' })
        const destination = `/commissions/${encodeURIComponent(trimmedCommissionId)}`
        if (onVerified) {
          onVerified(destination)
        } else {
          router.replace(destination)
        }
      } catch (error) {
        if (cancelled || !mountedRef.current) {
          return
        }
        const normalized = normalizeApiError(error, 'guest_verify')
        setVerifyState({
          code: normalized.code,
          message: normalized.message,
          retryable: isTransientVerificationError(error),
          status: 'error',
          title: normalized.title,
        })
      }
    }

    void runVerification()
    return () => {
      cancelled = true
    }
  }, [attemptCount, client, onVerified, router, trimmedCommissionId, trimmedToken])

  async function handleResend() {
    if (!trimmedCommissionId || resending) {
      return
    }
    setResendError(null)
    setResending(true)

    try {
      const receipt = await client.resendGuestVerification(trimmedCommissionId)
      if (!mountedRef.current) {
        return
      }
      setResendDone(true)
      setResendDemoUrl(receipt.demoVerificationUrl ?? null)
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      const normalized = normalizeApiError(error, 'guest_verify')
      setResendError({ message: normalized.message, title: normalized.title })
    } finally {
      if (mountedRef.current) {
        setResending(false)
      }
    }
  }

  const portalUrl = trimmedCommissionId
    ? `/commissions/${encodeURIComponent(trimmedCommissionId)}`
    : '/'

  const promptTitle =
    verifyState.status === 'error'
      ? verifyState.title
      : reason === 'unauthenticated'
        ? 'Verifikasi diperlukan untuk membuka portal ini'
        : 'Tautan verifikasi diperlukan'

  const promptDescription =
    verifyState.status === 'error'
      ? verifyState.message
      : 'Demi menjaga privasi brief, lampiran, dan proposal Anda, alamat halaman ini saja tidak membuka akses. Gunakan tautan verifikasi sekali pakai (berlaku 15 menit) dari email Anda.'

  return (
    <GuestPortalShell
      referenceLabel={trimmedCommissionId ? `Ref: ${trimmedCommissionId.slice(0, 8)}` : undefined}
      serviceTitle="Verifikasi Akses Portal Komisi"
      verified={verifyState.status === 'verified'}
    >
      <div className="mx-auto max-w-xl space-y-5">
        {verifyState.status === 'verifying' ? (
          <VerifyingStatusCard />
        ) : verifyState.status === 'verified' ? (
          <VerifiedSuccessCard portalUrl={portalUrl} />
        ) : (
          <VerificationPromptCard
            commissionId={trimmedCommissionId}
            description={promptDescription}
            resendDemoUrl={resendDemoUrl}
            resendDone={resendDone}
            resendError={resendError}
            resending={resending}
            title={promptTitle}
            onDismissResendError={() => setResendError(null)}
            onResend={() => void handleResend()}
            onRetryVerify={
              verifyState.status === 'error' && verifyState.retryable && capturedTokenRef.current
                ? () => {
                    setVerifyState({ status: 'verifying' })
                    setAttemptCount(count => count + 1)
                  }
                : undefined
            }
          />
        )}
      </div>
    </GuestPortalShell>
  )
}
