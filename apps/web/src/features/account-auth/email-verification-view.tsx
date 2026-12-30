'use client'

import type { AccountSessionV2, AccountV2Transport } from '@/lib/api/account-v2'

import { AlertCircle, ArrowLeft, CheckCircle2, Mail, RefreshCw, ShieldAlert } from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { markReturnedFromAuth } from '@/features/brief/brief-draft-storage'
import { getAccountV2Client, normalizeAccountV2Error } from '@/lib/api/account-v2'

import {
  buildAuthPath,
  buildDashboardReturnUrl,
  DASHBOARD_PATH,
  extractAndScrubUrlToken,
  normalizeReturnToRequestInput,
  parseBriefReturnPath,
  resolveSafeReturnPath,
} from './account-return'
import { AccountShell } from './account-shell'
import { M01_STYLES } from './m01-styles'

export interface EmailVerificationViewProps {
  readonly api?: AccountV2Transport
  readonly initialReturnTo?: string | null
  readonly initialToken?: string | null
  readonly onNavigate?: (destination: string) => void
}

type VerificationViewState =
  | { readonly mode: 'loading' }
  | { readonly mode: 'confirming' }
  | {
      readonly fallbackApplied: boolean
      readonly mode: 'confirmed'
      readonly returnToPath: string
      readonly sessionActive: boolean
    }
  | {
      readonly code: string
      readonly message: string
      readonly mode: 'confirm_error'
      readonly title: string
    }
  | { readonly mode: 'unverified_session'; readonly session: AccountSessionV2 }
  | { readonly mode: 'already_verified_session'; readonly session: AccountSessionV2 }
  | { readonly mode: 'session_required' }
  | { readonly message: string; readonly mode: 'session_error'; readonly title: string }

const RESEND_DEFAULT_COOLDOWN_SECONDS = 30

const inFlightConfirmations = new WeakMap<
  AccountV2Transport,
  Map<string, ReturnType<AccountV2Transport['confirmEmailVerification']>>
>()

function confirmTokenOnce(
  client: AccountV2Transport,
  token: string,
  returnTo: string | undefined,
): ReturnType<AccountV2Transport['confirmEmailVerification']> {
  let map = inFlightConfirmations.get(client)
  if (!map) {
    map = new Map()
    inFlightConfirmations.set(client, map)
  }
  const key = `${token}|${returnTo ?? ''}`
  const existing = map.get(key)
  if (existing) {
    return existing
  }
  const promise = client.confirmEmailVerification({
    token,
    ...(returnTo ? { returnTo } : {}),
  })
  map.set(key, promise)
  void promise
    .finally(() => {
      map?.delete(key)
    })
    .catch(() => {
      // Handled by caller.
    })
  return promise
}

function ConfirmedPanel({
  fallbackApplied,
  onContinue,
  returnToPath,
  sessionActive,
}: {
  readonly fallbackApplied: boolean
  readonly returnToPath: string
  readonly sessionActive: boolean
  readonly onContinue: () => void
}) {
  const isBrief = Boolean(parseBriefReturnPath(returnToPath))
  const ctaLabel = isBrief
    ? 'Kembali ke brief'
    : returnToPath === DASHBOARD_PATH
      ? 'Buka Dashboard Klien'
      : 'Lanjutkan'
  const description = sessionActive
    ? isBrief
      ? 'Emailmu sudah terverifikasi. Lanjut ke briefmu. Brief baru terkirim setelah kamu klik Kirim brief.'
      : 'Emailmu sudah terverifikasi. Kamu bisa melanjutkan di Beresin.'
    : 'Emailmu sudah terverifikasi. Link verifikasi 24 jam tidak membuatmu otomatis login, jadi login dulu untuk melanjutkan.'

  return (
    <div className="flex flex-col gap-4">
      <span className={`${M01_STYLES.chipSuccess} self-start`}>
        <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
        <span>Email terverifikasi</span>
      </span>

      <div className="space-y-1.5">
        <h1 className={`${M01_STYLES.displayHeading} text-2xl`} id="verify-heading" tabIndex={-1}>
          Verifikasi selesai
        </h1>
        <p className="text-warm-ink-secondary text-sm leading-relaxed">{description}</p>
      </div>

      {fallbackApplied ? (
        <div className={M01_STYLES.noticeInfo} role="status">
          <p>Tujuan sebelumnya tidak tersedia, jadi lanjutan diarahkan ke Dashboard Klien.</p>
        </div>
      ) : null}

      {sessionActive ? (
        <button className={`${M01_STYLES.btnPrimary} w-full`} type="button" onClick={onContinue}>
          {ctaLabel}
        </button>
      ) : (
        <Link
          className={`${M01_STYLES.btnPrimary} w-full`}
          href={buildAuthPath({
            fallback: fallbackApplied,
            reason: 'verified',
            returnTo: returnToPath,
          })}
        >
          Login ke akun
        </Link>
      )}
    </div>
  )
}

function UnverifiedResendPanel({
  cooldownSeconds,
  onResend,
  resendError,
  resendSuccess,
  resending,
  safeReturnPath,
}: {
  readonly cooldownSeconds: number
  readonly resendError: { readonly message: string; readonly title: string } | null
  readonly resending: boolean
  readonly resendSuccess: string | null
  readonly safeReturnPath: string
  readonly onResend: () => void
}) {
  const buttonLabel = resending
    ? 'Mengirim ulang…'
    : cooldownSeconds > 0
      ? `Kirim ulang dalam ${cooldownSeconds} dtk`
      : 'Kirim ulang link verifikasi'

  return (
    <div className="flex flex-col gap-4">
      <span className={`${M01_STYLES.chipWarning} self-start`}>
        <Mail aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
        <span>Menunggu verifikasi</span>
      </span>

      <div className="space-y-1.5">
        <h1 className={`${M01_STYLES.displayHeading} text-2xl`} id="verify-heading" tabIndex={-1}>
          Cek email untuk verifikasi akun
        </h1>
        <p className="text-warm-ink-secondary text-sm leading-relaxed">
          Buka link verifikasi sekali pakai dari kotak masukmu (berlaku 24 jam) supaya akunmu siap
          mengirim brief.
        </p>
        <p className="text-warm-ink-muted text-xs leading-relaxed">
          Membuka link verifikasi tidak membuatmu otomatis login di browser lain. Draft brief dan
          lampiran valid tetap tersimpan.
        </p>
      </div>

      {resendSuccess ? (
        <div className={M01_STYLES.noticeSuccess} role="status">
          <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <p>{resendSuccess}</p>
        </div>
      ) : null}

      {resendError ? (
        <div className={M01_STYLES.noticeDanger} role="alert">
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <div className="space-y-0.5">
            <p className="font-semibold">{resendError.title}</p>
            <p>{resendError.message}</p>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-2.5 pt-1">
        <button
          aria-busy={resending || undefined}
          className={`${M01_STYLES.btnPrimary} w-full tabular-nums`}
          disabled={resending || cooldownSeconds > 0}
          type="button"
          onClick={onResend}
        >
          <RefreshCw aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          <span>{buttonLabel}</span>
        </button>
        <Link
          className={`${M01_STYLES.btnOutline} w-full`}
          href={buildAuthPath({ returnTo: safeReturnPath })}
        >
          Ganti akun atau login ulang
        </Link>
      </div>
    </div>
  )
}

function VerificationCardBody({
  cooldownSeconds,
  isBrief,
  onContinueAfterConfirm,
  onResend,
  resendError,
  resendSuccess,
  resending,
  safeReturnPath,
  state,
}: {
  readonly cooldownSeconds: number
  readonly isBrief: boolean
  readonly resendError: { readonly message: string; readonly title: string } | null
  readonly resending: boolean
  readonly resendSuccess: string | null
  readonly safeReturnPath: string
  readonly state: VerificationViewState
  readonly onContinueAfterConfirm: (returnToPath: string, fallbackApplied: boolean) => void
  readonly onResend: () => void
}) {
  switch (state.mode) {
    case 'loading':
    case 'confirming':
      return (
        <div aria-busy="true" className="flex flex-col gap-3" role="status">
          <span className={`${M01_STYLES.chipNeutral} self-start`}>Memeriksa verifikasi</span>
          <h1 className={`${M01_STYLES.displayHeading} text-2xl`} id="verify-heading" tabIndex={-1}>
            {state.mode === 'confirming'
              ? 'Memverifikasi link emailmu…'
              : 'Memeriksa status verifikasi…'}
          </h1>
          <p className="text-warm-ink-secondary text-sm leading-relaxed">
            Tunggu sebentar. Proses ini tidak membuatmu otomatis login.
          </p>
        </div>
      )

    case 'confirmed':
      return (
        <ConfirmedPanel
          fallbackApplied={state.fallbackApplied}
          returnToPath={state.returnToPath}
          sessionActive={state.sessionActive}
          onContinue={() => onContinueAfterConfirm(state.returnToPath, state.fallbackApplied)}
        />
      )

    case 'confirm_error':
      return (
        <div className="flex flex-col gap-4">
          <span className={`${M01_STYLES.chipDanger} self-start`}>
            <ShieldAlert aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
            <span>Verifikasi gagal</span>
          </span>
          <div className="space-y-1.5">
            <h1
              className={`${M01_STYLES.displayHeading} text-2xl`}
              id="verify-heading"
              tabIndex={-1}
            >
              {state.title}
            </h1>
            <p className="text-warm-ink-secondary text-sm leading-relaxed">{state.message}</p>
          </div>
          <p className="text-warm-ink-muted text-xs leading-relaxed">
            Draft brief dan lampiran valid di browser ini tidak berubah.
          </p>
          <div className="flex flex-col gap-2.5 pt-1">
            <Link
              className={`${M01_STYLES.btnPrimary} w-full`}
              href={buildAuthPath({ returnTo: safeReturnPath })}
            >
              Login untuk kirim ulang verifikasi
            </Link>
            {isBrief ? (
              <Link className={`${M01_STYLES.btnOutline} w-full`} href={safeReturnPath}>
                Kembali ke draft brief
              </Link>
            ) : null}
          </div>
        </div>
      )

    case 'unverified_session':
      return (
        <UnverifiedResendPanel
          cooldownSeconds={cooldownSeconds}
          resendError={resendError}
          resending={resending}
          resendSuccess={resendSuccess}
          safeReturnPath={safeReturnPath}
          onResend={onResend}
        />
      )

    case 'already_verified_session':
      return (
        <div className="flex flex-col gap-4">
          <span className={`${M01_STYLES.chipSuccess} self-start`}>
            <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
            <span>Email terverifikasi</span>
          </span>
          <div className="space-y-1.5">
            <h1
              className={`${M01_STYLES.displayHeading} text-2xl`}
              id="verify-heading"
              tabIndex={-1}
            >
              Email akunmu sudah terverifikasi
            </h1>
            <p className="text-warm-ink-secondary text-sm leading-relaxed">
              Kamu tidak perlu mengirim ulang link verifikasi lagi.
            </p>
          </div>
          <Link className={`${M01_STYLES.btnPrimary} w-full`} href={safeReturnPath}>
            {isBrief
              ? 'Kembali ke brief'
              : safeReturnPath === DASHBOARD_PATH
                ? 'Buka Dashboard Klien'
                : 'Lanjutkan'}
          </Link>
        </div>
      )

    case 'session_required':
      return (
        <div className="flex flex-col gap-4">
          <span className={`${M01_STYLES.chipWarning} self-start`}>Sesi diperlukan</span>
          <div className="space-y-1.5">
            <h1
              className={`${M01_STYLES.displayHeading} text-2xl`}
              id="verify-heading"
              tabIndex={-1}
            >
              Login dulu untuk mengirim ulang verifikasi
            </h1>
            <p className="text-warm-ink-secondary text-sm leading-relaxed">
              Pengiriman ulang link verifikasi membutuhkan sesi akun yang aktif. Draft brief di
              browser ini tetap tersimpan.
            </p>
          </div>
          <Link
            className={`${M01_STYLES.btnPrimary} w-full`}
            href={buildAuthPath({ reason: 'session_expired', returnTo: safeReturnPath })}
          >
            Login ke akun
          </Link>
        </div>
      )

    case 'session_error':
      return (
        <div className="flex flex-col gap-4">
          <div className={M01_STYLES.noticeDanger} role="alert">
            <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
            <div className="space-y-0.5">
              <p className="font-semibold">{state.title}</p>
              <p>{state.message}</p>
            </div>
          </div>
          <h1 className={`${M01_STYLES.displayHeading} text-xl`} id="verify-heading" tabIndex={-1}>
            Tidak dapat memuat status verifikasi
          </h1>
          <button
            className={`${M01_STYLES.btnOutline} w-full`}
            type="button"
            onClick={() => globalThis.window.location.reload()}
          >
            Muat ulang halaman
          </button>
        </div>
      )
  }
}

export function EmailVerificationView({
  api,
  initialReturnTo = null,
  initialToken = null,
  onNavigate,
}: EmailVerificationViewProps) {
  const client = api ?? getAccountV2Client()
  const router = useRouter()

  const [state, setState] = useState<VerificationViewState>({ mode: 'loading' })
  const [returnCandidate, setReturnCandidate] = useState<string | null>(initialReturnTo)
  const [hashRevision, setHashRevision] = useState(0)
  const [resending, setResending] = useState(false)
  const [cooldownSeconds, setCooldownSeconds] = useState(0)
  const [resendSuccess, setResendSuccess] = useState<string | null>(null)
  const [resendError, setResendError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [liveMessage, setLiveMessage] = useState('')

  const mountedRef = useRef(true)
  const pendingUrlTokenRef = useRef<{
    readonly queryTokenRejected: boolean
    readonly returnTo: string | null
    readonly token: string | null
  } | null>(null)
  const prevModeRef = useRef<VerificationViewState['mode']>('loading')

  useEffect(() => {
    mountedRef.current = true
    function handleHashChange() {
      if (globalThis.window.location.hash.includes('token=')) {
        pendingUrlTokenRef.current = null
        setHashRevision(prev => prev + 1)
      }
    }
    globalThis.window.addEventListener('hashchange', handleHashChange)
    return () => {
      mountedRef.current = false
      globalThis.window.removeEventListener('hashchange', handleHashChange)
    }
  }, [])

  useEffect(() => {
    if (
      prevModeRef.current !== state.mode &&
      state.mode !== 'loading' &&
      state.mode !== 'confirming'
    ) {
      document.getElementById('verify-heading')?.focus()
    }
    prevModeRef.current = state.mode
  }, [state.mode])

  useEffect(() => {
    if (cooldownSeconds <= 0) {
      return
    }
    const timer = globalThis.setInterval(() => {
      setCooldownSeconds(prev => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => {
      globalThis.clearInterval(timer)
    }
  }, [cooldownSeconds])

  useEffect(() => {
    let cancelled = false

    async function confirmToken(activeToken: string, rawReturn: string | null) {
      const normalizedReturnTo = normalizeReturnToRequestInput(rawReturn)
      try {
        const result = await confirmTokenOnce(client, activeToken, normalizedReturnTo)
        if (cancelled || !mountedRef.current) {
          return
        }
        const safeDest = resolveSafeReturnPath(result.returnTo.path, {
          allowPrivate: result.sessionActive,
        })
        setState({
          mode: 'confirmed',
          returnToPath: safeDest.path,
          sessionActive: result.sessionActive,
          fallbackApplied:
            Boolean(normalizedReturnTo) &&
            (result.returnTo.fallbackApplied || safeDest.fallbackApplied),
        })
        setLiveMessage(
          result.sessionActive
            ? 'Emailmu sudah terverifikasi.'
            : 'Emailmu sudah terverifikasi. Login dulu untuk melanjutkan.',
        )
      } catch (error) {
        if (cancelled || !mountedRef.current) {
          return
        }
        const normalized = normalizeAccountV2Error(error, 'verify_confirm')
        setState({
          code: normalized.code,
          message: normalized.message,
          mode: 'confirm_error',
          title: normalized.title,
        })
      }
    }

    async function loadSession() {
      try {
        const session = await client.getSession()
        if (cancelled || !mountedRef.current) {
          return
        }
        setState(
          session.emailVerified
            ? { mode: 'already_verified_session', session }
            : { mode: 'unverified_session', session },
        )
      } catch (error) {
        if (cancelled || !mountedRef.current) {
          return
        }
        const normalized = normalizeAccountV2Error(error, 'session')
        setState(
          normalized.status === 401
            ? { mode: 'session_required' }
            : { message: normalized.message, mode: 'session_error', title: normalized.title },
        )
      }
    }

    async function run() {
      const extracted = pendingUrlTokenRef.current ?? extractAndScrubUrlToken()
      pendingUrlTokenRef.current = extracted
      const token = initialToken?.trim() || extracted.token
      const rawReturn = extracted.returnTo ?? initialReturnTo
      if (rawReturn) {
        setReturnCandidate(rawReturn)
      }
      if (extracted.queryTokenRejected && !token) {
        pendingUrlTokenRef.current = null
        setState({
          code: 'invalid_verification_token',
          mode: 'confirm_error',
          title: 'Link verifikasi tidak valid',
          message:
            'Link verifikasi ini tidak valid. Buka link lengkap langsung dari email verifikasi terbarumu.',
        })
        return
      }
      if (token) {
        await confirmToken(token, rawReturn)
        pendingUrlTokenRef.current = null
      } else {
        await loadSession()
      }
    }

    void run()
    return () => {
      cancelled = true
    }
  }, [client, hashRevision, initialReturnTo, initialToken])

  function navigateTo(destination: string) {
    if (onNavigate) {
      onNavigate(destination)
    } else {
      router.push(destination)
    }
  }

  async function handleResendVerification() {
    if (resending || cooldownSeconds > 0) {
      return
    }
    setResending(true)
    setResendError(null)
    setResendSuccess(null)
    setLiveMessage('Mengirim ulang link verifikasi…')

    const safeReturn = resolveSafeReturnPath(returnCandidate)
    try {
      await client.resendEmailVerification({
        ...(returnCandidate ? { returnTo: safeReturn.path } : {}),
      })
      if (!mountedRef.current) {
        return
      }
      const successMessage = 'Link verifikasi baru sudah dikirim ke emailmu. Link berlaku 24 jam.'
      setResendSuccess(successMessage)
      setLiveMessage(successMessage)
      setCooldownSeconds(RESEND_DEFAULT_COOLDOWN_SECONDS)
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      const normalized = normalizeAccountV2Error(error, 'verify_resend')
      if (normalized.status === 401) {
        setState({ mode: 'session_required' })
        setLiveMessage(normalized.message)
        return
      }
      if (normalized.code === 'email_already_verified') {
        setState(prev =>
          prev.mode === 'unverified_session'
            ? {
                mode: 'already_verified_session',
                session: { ...prev.session, emailVerified: true },
              }
            : prev,
        )
        setLiveMessage(normalized.message)
        return
      }
      if (normalized.retryAfterSeconds) {
        setCooldownSeconds(normalized.retryAfterSeconds)
      }
      setResendError({ message: normalized.message, title: normalized.title })
      setLiveMessage('')
    } finally {
      if (mountedRef.current) {
        setResending(false)
      }
    }
  }

  const safePreview = resolveSafeReturnPath(returnCandidate, { allowPrivate: false })
  const briefTarget = parseBriefReturnPath(safePreview.path)
  const backHref = briefTarget ? safePreview.path : DASHBOARD_PATH
  const backLabel = briefTarget ? 'Kembali edit draft brief' : 'Kembali ke Dashboard Klien'

  return (
    <AccountShell liveMessage={liveMessage} routeLabel="Verifikasi email" surface="public">
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-4">
        {state.mode === 'unverified_session' || state.mode === 'already_verified_session' ? (
          <div>
            <Link className={M01_STYLES.backLink} href={backHref}>
              <ArrowLeft aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              <span>{backLabel}</span>
            </Link>
          </div>
        ) : null}

        <section aria-labelledby="verify-heading" className={`${M01_STYLES.card} p-5 sm:p-6`}>
          <VerificationCardBody
            cooldownSeconds={cooldownSeconds}
            isBrief={Boolean(briefTarget)}
            resendError={resendError}
            resending={resending}
            resendSuccess={resendSuccess}
            safeReturnPath={safePreview.path}
            state={state}
            onContinueAfterConfirm={(returnToPath, fallbackApplied) => {
              const targetBrief = parseBriefReturnPath(returnToPath)
              if (targetBrief) {
                markReturnedFromAuth(targetBrief.designerSlug, targetBrief.serviceSlug)
              }
              const nextUrl =
                returnToPath === DASHBOARD_PATH && fallbackApplied
                  ? buildDashboardReturnUrl(true)
                  : returnToPath
              navigateTo(nextUrl)
            }}
            onResend={() => void handleResendVerification()}
          />
        </section>
      </div>
    </AccountShell>
  )
}

export function EmailVerificationRouteClient() {
  const searchParams = useSearchParams()
  return <EmailVerificationView initialReturnTo={searchParams.get('returnTo')} />
}
