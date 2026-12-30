'use client'

import type { FormEvent, RefObject } from 'react'

import type { AccountV2Transport } from '@/lib/api/account-v2'

import { Tabs as BaseTabs } from '@base-ui/react/tabs'
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, Info, Lock } from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { markReturnedFromAuth, summarizeBriefDraft } from '@/features/brief/brief-draft-storage'
import { getAccountV2Client, normalizeAccountV2Error } from '@/lib/api/account-v2'

import {
  buildDashboardReturnUrl,
  DASHBOARD_PATH,
  isValidAccountEmail,
  normalizeReturnToRequestInput,
  parseBriefReturnPath,
  resolveSafeReturnPath,
} from './account-return'
import { AccountShell } from './account-shell'
import { M01_STYLES } from './m01-styles'

export type AuthEntryReason =
  | 'password_reset'
  | 'session_expired'
  | 'signed_out'
  | 'unverified'
  | 'verified'

export interface AccountEntryViewProps {
  readonly api?: AccountV2Transport
  readonly initialFallback?: boolean
  readonly initialReason?: AuthEntryReason | null
  readonly initialReturnTo?: string | null
  readonly initialTab?: 'login' | 'register'
  readonly onNavigate?: (destination: string) => void
}

const EMAIL_INPUT_ID = 'account-login-email'
const PASSWORD_INPUT_ID = 'account-login-password'

function getReasonNotice(reason: AuthEntryReason | null): {
  readonly message: string
  readonly tone: 'info' | 'success' | 'warning'
} | null {
  switch (reason) {
    case 'session_expired':
      return {
        message: 'Sesi akunmu sudah habis. Login ulang untuk melanjutkan. Draft brief tetap aman.',
        tone: 'warning',
      }
    case 'signed_out':
      return {
        message: 'Kamu sudah keluar dari sesi akun ini.',
        tone: 'info',
      }
    case 'verified':
      return {
        message: 'Emailmu sudah terverifikasi. Login dengan kata sandi untuk melanjutkan.',
        tone: 'success',
      }
    case 'password_reset':
      return {
        tone: 'success',
        message:
          'Kata sandi sudah diperbarui dan semua sesi lama dicabut. Login ulang dengan kata sandi barumu.',
      }
    case 'unverified':
      return {
        message: 'Verifikasi emailmu dulu sebelum mengirim brief.',
        tone: 'warning',
      }
    default:
      return null
  }
}

function validateLoginFields(
  email: string,
  password: string,
): { email?: string; password?: string } {
  const errors: { email?: string; password?: string } = {}
  const trimmedEmail = email.trim()

  if (!trimmedEmail) {
    errors.email = 'Masukkan alamat email akunmu.'
  } else if (!isValidAccountEmail(trimmedEmail)) {
    errors.email = 'Format email belum valid. Contoh: nama@studio.id.'
  }

  if (!password) {
    errors.password = 'Masukkan kata sandimu.'
  } else if ([...password].length > 128) {
    errors.password = 'Kata sandi maksimal 128 karakter.'
  }

  return errors
}

function ReasonBanner({ reason }: { readonly reason: AuthEntryReason | null }) {
  const notice = getReasonNotice(reason)
  if (!notice) {
    return null
  }
  const styleClass =
    notice.tone === 'success'
      ? M01_STYLES.noticeSuccess
      : notice.tone === 'warning'
        ? M01_STYLES.noticeWarning
        : M01_STYLES.noticeInfo

  return (
    <div className={styleClass} role={notice.tone === 'warning' ? 'alert' : 'status'}>
      {notice.tone === 'success' ? (
        <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
      ) : (
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
      )}
      <p>{notice.message}</p>
    </div>
  )
}

function BriefContextStrip({ validAttachmentCount }: { readonly validAttachmentCount: number }) {
  return (
    <div className="border-warm-ink/11 bg-warm-subtle border-b px-5 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
        <span>Login dulu untuk kirim brief</span>
        {validAttachmentCount > 0 ? (
          <span className="text-warm-success-fg text-xs font-semibold tabular-nums">
            {validAttachmentCount} file siap
          </span>
        ) : null}
      </div>
      <p className="text-warm-ink-secondary mt-0.5 text-xs">
        Draft brief tetap tersimpan di browser ini. Brief baru terkirim setelah kamu klik Kirim
        brief.
      </p>
    </div>
  )
}

function GatedRegistrationPanel({
  forgotHref,
  onSwitchToLogin,
}: {
  readonly forgotHref: string
  readonly onSwitchToLogin: () => void
}) {
  return (
    <div className="flex flex-col gap-4" data-testid="registration-gated-panel">
      <span className={`${M01_STYLES.chipWarning} self-start`}>
        <Lock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
        <span>Pendaftaran belum dibuka</span>
      </span>

      <div className="space-y-2 text-sm leading-relaxed">
        <p className="font-semibold">
          Pendaftaran akun baru dengan kata sandi belum dibuka untuk publik.
        </p>
        <p className="text-warm-ink-secondary">
          Saat ini hanya akun yang sudah terdaftar yang bisa masuk. Jika kamu sudah punya akun,
          gunakan tab Login atau atur ulang kata sandi lewat emailmu.
        </p>
        <p className="text-warm-ink-muted text-xs">
          Draft brief yang belum dikirim di browser ini tetap tersimpan.
        </p>
      </div>

      <div className="flex flex-col gap-2.5 pt-1">
        <button
          className={`${M01_STYLES.btnPrimary} w-full`}
          type="button"
          onClick={onSwitchToLogin}
        >
          Masuk ke tab Login
        </button>
        <Link className={`${M01_STYLES.btnOutline} w-full`} href={forgotHref}>
          Atur ulang kata sandi
        </Link>
      </div>
    </div>
  )
}

interface LoginFormPanelProps {
  readonly email: string
  readonly errorAlertRef: RefObject<HTMLDivElement | null>
  readonly fieldErrors: { readonly email?: string; readonly password?: string }
  readonly forgotHref: string
  readonly formError: { readonly message: string; readonly title: string } | null
  readonly onEmailChange: (value: string) => void
  readonly onPasswordChange: (value: string) => void
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void
  readonly onToggleShowPassword: () => void
  readonly password: string
  readonly showPassword: boolean
  readonly submitting: boolean
}

function LoginFormPanel({
  email,
  errorAlertRef,
  fieldErrors,
  forgotHref,
  formError,
  onEmailChange,
  onPasswordChange,
  onSubmit,
  onToggleShowPassword,
  password,
  showPassword,
  submitting,
}: LoginFormPanelProps) {
  return (
    <div className="flex flex-col gap-4">
      {formError ? (
        <div ref={errorAlertRef} className={M01_STYLES.noticeDanger} role="alert" tabIndex={-1}>
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <div className="space-y-0.5">
            <p className="font-semibold">{formError.title}</p>
            <p>{formError.message}</p>
          </div>
        </div>
      ) : null}

      <form noValidate className="flex flex-col gap-4" onSubmit={onSubmit}>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-semibold" htmlFor={EMAIL_INPUT_ID}>
            Email
          </label>
          <input
            required
            aria-describedby={fieldErrors.email ? `${EMAIL_INPUT_ID}-err` : undefined}
            aria-invalid={fieldErrors.email ? true : undefined}
            autoComplete="email"
            className={M01_STYLES.input}
            disabled={submitting}
            id={EMAIL_INPUT_ID}
            inputMode="email"
            name="email"
            placeholder="nama@studio.id"
            type="email"
            value={email}
            onChange={event => onEmailChange(event.currentTarget.value)}
          />
          {fieldErrors.email ? (
            <p
              className="text-warm-danger-fg text-xs font-medium"
              id={`${EMAIL_INPUT_ID}-err`}
              role="alert"
            >
              {fieldErrors.email}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-sm font-semibold" htmlFor={PASSWORD_INPUT_ID}>
              Kata sandi
            </label>
            <Link
              className="text-warm-pine rounded-sm px-1 py-0.5 text-xs font-semibold no-underline hover:underline"
              href={forgotHref}
            >
              Lupa kata sandi?
            </Link>
          </div>

          <div className="relative">
            <input
              required
              aria-describedby={fieldErrors.password ? `${PASSWORD_INPUT_ID}-err` : undefined}
              aria-invalid={fieldErrors.password ? true : undefined}
              autoComplete="current-password"
              className={`${M01_STYLES.input} pe-11`}
              disabled={submitting}
              id={PASSWORD_INPUT_ID}
              name="password"
              placeholder=""
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={event => onPasswordChange(event.currentTarget.value)}
            />
            <button
              aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
              aria-pressed={showPassword}
              className="text-warm-ink-muted absolute inset-y-1 inset-e-1 inline-flex w-9 items-center justify-center rounded-md"
              disabled={submitting}
              type="button"
              onClick={onToggleShowPassword}
            >
              {showPassword ? (
                <EyeOff aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              ) : (
                <Eye aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              )}
            </button>
          </div>

          {fieldErrors.password ? (
            <p
              className="text-warm-danger-fg text-xs font-medium"
              id={`${PASSWORD_INPUT_ID}-err`}
              role="alert"
            >
              {fieldErrors.password}
            </p>
          ) : null}
        </div>

        <button
          aria-busy={submitting || undefined}
          className={`${M01_STYLES.btnPrimary} mt-1 w-full`}
          disabled={submitting}
          type="submit"
        >
          {submitting ? 'Memeriksa akun…' : 'Login'}
        </button>
      </form>
    </div>
  )
}

export function AccountEntryView({
  api,
  initialFallback = false,
  initialReason = null,
  initialReturnTo = null,
  initialTab = 'login',
  onNavigate,
}: AccountEntryViewProps) {
  const client = api ?? getAccountV2Client()
  const router = useRouter()

  const rawReturnCandidate = normalizeReturnToRequestInput(initialReturnTo)
  const safeReturnPreview = resolveSafeReturnPath(initialReturnTo)
  const briefTarget = parseBriefReturnPath(safeReturnPreview.path)

  const [activeTab, setActiveTab] = useState<'login' | 'register'>(initialTab)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [liveMessage, setLiveMessage] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({})
  const [formError, setFormError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [validBriefAttachmentCount, setValidBriefAttachmentCount] = useState(0)

  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (!active) {
        return
      }
      const nextCount = briefTarget
        ? summarizeBriefDraft(briefTarget.designerSlug, briefTarget.serviceSlug)
            .validAttachmentCount
        : 0
      setValidBriefAttachmentCount(nextCount)
    })
    return () => {
      active = false
    }
  }, [briefTarget])

  const mountedRef = useRef(true)
  const errorAlertRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  function navigateTo(destination: string) {
    if (onNavigate) {
      onNavigate(destination)
    } else {
      router.push(destination)
    }
  }

  async function handleLoginSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) {
      return
    }

    setFormError(null)
    const nextErrors = validateLoginFields(email, password)
    setFieldErrors(nextErrors)

    if (nextErrors.email) {
      document.getElementById(EMAIL_INPUT_ID)?.focus()
      return
    }
    if (nextErrors.password) {
      document.getElementById(PASSWORD_INPUT_ID)?.focus()
      return
    }

    setSubmitting(true)
    setLiveMessage('Memeriksa akunmu…')

    try {
      const result = await client.signInWithPassword({
        email: email.trim(),
        password,
        ...(rawReturnCandidate ? { returnTo: rawReturnCandidate } : {}),
      })

      if (!mountedRef.current) {
        return
      }

      const verifiedDestination = resolveSafeReturnPath(result.returnTo.path)
      const fallbackTriggered =
        Boolean(rawReturnCandidate) &&
        (result.returnTo.fallbackApplied || verifiedDestination.fallbackApplied)

      const returnBriefTarget = parseBriefReturnPath(verifiedDestination.path)
      if (returnBriefTarget) {
        markReturnedFromAuth(returnBriefTarget.designerSlug, returnBriefTarget.serviceSlug)
      }

      const finalTarget =
        verifiedDestination.path === DASHBOARD_PATH && fallbackTriggered
          ? buildDashboardReturnUrl(true)
          : verifiedDestination.path

      setLiveMessage('Login berhasil. Mengarahkan ke halaman tujuan.')
      navigateTo(finalTarget)
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      const normalized = normalizeAccountV2Error(error, 'sign_in')
      setFormError({
        message: normalized.message,
        title: normalized.title,
      })
      queueMicrotask(() => {
        errorAlertRef.current?.focus()
      })
    } finally {
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  const showInvalidReturnNotice =
    initialFallback || Boolean(rawReturnCandidate && safeReturnPreview.fallbackApplied)
  const forgotHref =
    rawReturnCandidate && !safeReturnPreview.fallbackApplied
      ? `/auth/password-reset?returnTo=${encodeURIComponent(safeReturnPreview.path)}`
      : '/auth/password-reset'
  const backHref = briefTarget
    ? `/designers/${briefTarget.designerSlug}/services/${briefTarget.serviceSlug}/brief`
    : '/'
  const backLabel = briefTarget ? 'Kembali ke brief' : 'Kembali ke beranda'

  return (
    <AccountShell liveMessage={liveMessage} routeLabel="Login akun" surface="public">
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-4">
        <div>
          <Link className={M01_STYLES.backLink} href={backHref}>
            <ArrowLeft aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <span>{backLabel}</span>
          </Link>
        </div>

        {showInvalidReturnNotice ? (
          <div className={M01_STYLES.noticeInfo} role="status">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
            <p>
              Tujuan halaman sebelumnya tidak valid atau berada di luar Beresin. Setelah login, kamu
              akan diarahkan ke Dashboard Klien.
            </p>
          </div>
        ) : null}

        <ReasonBanner reason={initialReason} />

        <section
          aria-labelledby="auth-entry-heading"
          className={`${M01_STYLES.card} overflow-hidden`}
        >
          {briefTarget ? (
            <BriefContextStrip validAttachmentCount={validBriefAttachmentCount} />
          ) : null}

          <div className="flex flex-col gap-5 p-5 sm:p-6">
            <div className="space-y-1">
              <h1
                className={`${M01_STYLES.displayHeading} text-2xl`}
                id="auth-entry-heading"
                tabIndex={-1}
              >
                {activeTab === 'register' ? 'Daftar akun Beresin' : 'Login ke Beresin'}
              </h1>
              <p className="text-warm-ink-secondary text-sm leading-relaxed">
                {activeTab === 'register'
                  ? 'Pendaftaran akun baru dengan kata sandi saat ini masih terbatas.'
                  : 'Masuk dengan email dan kata sandi untuk memantau brief dan proyekmu.'}
              </p>
            </div>

            <BaseTabs.Root
              value={activeTab}
              onValueChange={nextValue => {
                if (nextValue === 'login' || nextValue === 'register') {
                  setActiveTab(nextValue)
                  setFormError(null)
                }
              }}
            >
              <BaseTabs.List
                activateOnFocus
                aria-label="Pilih login atau daftar"
                className="border-warm-ink/11 bg-warm-subtle grid grid-cols-2 gap-1 rounded-[10px] border p-1"
              >
                <BaseTabs.Tab
                  className="text-warm-ink min-h-9 cursor-pointer rounded-lg px-3 text-sm font-semibold transition-colors data-active:bg-white data-active:shadow-xs"
                  id="tab-login"
                  value="login"
                >
                  Login
                </BaseTabs.Tab>
                <BaseTabs.Tab
                  className="text-warm-ink min-h-9 cursor-pointer rounded-lg px-3 text-sm font-semibold transition-colors data-active:bg-white data-active:shadow-xs"
                  id="tab-register"
                  value="register"
                >
                  Daftar
                </BaseTabs.Tab>
              </BaseTabs.List>

              <BaseTabs.Panel className="mt-5" value="login">
                <LoginFormPanel
                  email={email}
                  errorAlertRef={errorAlertRef}
                  fieldErrors={fieldErrors}
                  forgotHref={forgotHref}
                  formError={formError}
                  password={password}
                  showPassword={showPassword}
                  submitting={submitting}
                  onEmailChange={next => {
                    setEmail(next)
                    if (fieldErrors.email) {
                      setFieldErrors(prev => ({ ...prev, email: undefined }))
                    }
                  }}
                  onPasswordChange={next => {
                    setPassword(next)
                    if (fieldErrors.password) {
                      setFieldErrors(prev => ({ ...prev, password: undefined }))
                    }
                  }}
                  onSubmit={event => void handleLoginSubmit(event)}
                  onToggleShowPassword={() => setShowPassword(prev => !prev)}
                />
              </BaseTabs.Panel>

              <BaseTabs.Panel className="mt-5" value="register">
                <GatedRegistrationPanel
                  forgotHref={forgotHref}
                  onSwitchToLogin={() => {
                    setActiveTab('login')
                    queueMicrotask(() => {
                      document.getElementById(EMAIL_INPUT_ID)?.focus()
                    })
                  }}
                />
              </BaseTabs.Panel>
            </BaseTabs.Root>
          </div>
        </section>
      </div>
    </AccountShell>
  )
}

function parseReasonParam(value: string | null): AuthEntryReason | null {
  if (
    value === 'password_reset' ||
    value === 'session_expired' ||
    value === 'signed_out' ||
    value === 'unverified' ||
    value === 'verified'
  ) {
    return value
  }
  return null
}

export function AccountEntryRouteClient() {
  const searchParams = useSearchParams()
  const rawTab = searchParams.get('tab')
  const initialTab = rawTab === 'register' ? 'register' : 'login'

  return (
    <AccountEntryView
      initialFallback={searchParams.get('fallback') === '1'}
      initialReason={parseReasonParam(searchParams.get('reason'))}
      initialReturnTo={searchParams.get('returnTo')}
      initialTab={initialTab}
    />
  )
}
