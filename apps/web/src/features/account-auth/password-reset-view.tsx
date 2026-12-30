'use client'

import type { FormEvent, RefObject } from 'react'

import type { AccountV2Transport } from '@/lib/api/account-v2'

import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, ShieldAlert } from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { getAccountV2Client, normalizeAccountV2Error } from '@/lib/api/account-v2'

import {
  buildAuthPath,
  extractAndScrubUrlToken,
  isValidAccountEmail,
  normalizeReturnToRequestInput,
  resolveSafeReturnPath,
  validateNewPasswordPolicy,
} from './account-return'
import { AccountShell } from './account-shell'
import { M01_STYLES } from './m01-styles'

export interface PasswordResetViewProps {
  readonly api?: AccountV2Transport
  readonly initialReturnTo?: string | null
  readonly initialToken?: string | null
}

type ResetStep =
  | { readonly kind: 'request' }
  | { readonly email: string; readonly kind: 'sent' }
  | { readonly kind: 'confirm' }
  | {
      readonly fallbackApplied: boolean
      readonly kind: 'done'
      readonly returnToPath: string
    }
  | {
      readonly code: string
      readonly kind: 'token_error'
      readonly message: string
      readonly title: string
    }

const RESET_EMAIL_ID = 'password-reset-email'
const NEW_PASSWORD_ID = 'password-reset-new'
const CONFIRM_PASSWORD_ID = 'password-reset-confirm'

function validateResetPasswordFields(
  newPassword: string,
  confirmPassword: string,
): { confirmPassword?: string; newPassword?: string } {
  const errors: { confirmPassword?: string; newPassword?: string } = {}
  const policyError = validateNewPasswordPolicy(newPassword)
  if (policyError) {
    errors.newPassword = policyError
  }
  if (!confirmPassword) {
    errors.confirmPassword = 'Ulangi kata sandi barumu.'
  } else if (confirmPassword !== newPassword) {
    errors.confirmPassword = 'Konfirmasi kata sandi belum sama.'
  }
  return errors
}

function ResetRequestPanel({
  email,
  emailError,
  errorAlertRef,
  formError,
  onEmailChange,
  onSubmit,
  submitting,
}: {
  readonly email: string
  readonly emailError: string | undefined
  readonly errorAlertRef: RefObject<HTMLDivElement | null>
  readonly formError: { readonly message: string; readonly title: string } | null
  readonly submitting: boolean
  readonly onEmailChange: (value: string) => void
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="space-y-1.5">
        <h1 className={`${M01_STYLES.displayHeading} text-2xl`} id="reset-heading" tabIndex={-1}>
          Atur ulang kata sandi
        </h1>
        <p className="text-warm-ink-secondary text-sm leading-relaxed">
          Masukkan email akunmu untuk menerima link reset sekali pakai yang berlaku 30 menit.
        </p>
      </div>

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
          <label className="text-sm font-semibold" htmlFor={RESET_EMAIL_ID}>
            Email
          </label>
          <input
            required
            aria-describedby={emailError ? `${RESET_EMAIL_ID}-err` : undefined}
            aria-invalid={emailError ? true : undefined}
            autoComplete="email"
            className={M01_STYLES.input}
            disabled={submitting}
            id={RESET_EMAIL_ID}
            inputMode="email"
            name="email"
            placeholder="nama@studio.id"
            type="email"
            value={email}
            onChange={event => onEmailChange(event.currentTarget.value)}
          />
          {emailError ? (
            <p
              className="text-warm-danger-fg text-xs font-medium"
              id={`${RESET_EMAIL_ID}-err`}
              role="alert"
            >
              {emailError}
            </p>
          ) : null}
        </div>

        <button
          aria-busy={submitting || undefined}
          className={`${M01_STYLES.btnPrimary} w-full`}
          disabled={submitting}
          type="submit"
        >
          {submitting ? 'Mengirim permintaan…' : 'Kirim link reset'}
        </button>
      </form>
    </div>
  )
}

function ResetConfirmPanel({
  confirmPassword,
  errorAlertRef,
  formError,
  newPassword,
  onConfirmPasswordChange,
  onNewPasswordChange,
  onRestart,
  onSubmit,
  onToggleShowPassword,
  passwordErrors,
  showNewPassword,
  submitting,
}: {
  readonly confirmPassword: string
  readonly errorAlertRef: RefObject<HTMLDivElement | null>
  readonly formError: { readonly message: string; readonly title: string } | null
  readonly newPassword: string
  readonly passwordErrors: { readonly confirmPassword?: string; readonly newPassword?: string }
  readonly showNewPassword: boolean
  readonly submitting: boolean
  readonly onConfirmPasswordChange: (value: string) => void
  readonly onNewPasswordChange: (value: string) => void
  readonly onRestart: () => void
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void
  readonly onToggleShowPassword: () => void
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="space-y-1.5">
        <h1 className={`${M01_STYLES.displayHeading} text-2xl`} id="reset-heading" tabIndex={-1}>
          Buat kata sandi baru
        </h1>
        <p className="text-warm-ink-secondary text-sm leading-relaxed">
          Menyimpan kata sandi baru akan mencabut semua sesi aktif di semua perangkat. Kamu perlu
          login ulang ke akun asal setelahnya.
        </p>
      </div>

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
          <label className="text-sm font-semibold" htmlFor={NEW_PASSWORD_ID}>
            Kata sandi baru
          </label>
          <p className="text-warm-ink-muted text-xs" id={`${NEW_PASSWORD_ID}-hint`}>
            Minimal 12 karakter, maksimal 128 karakter, bukan spasi saja.
          </p>
          <div className="relative">
            <input
              required
              aria-invalid={passwordErrors.newPassword ? true : undefined}
              autoComplete="new-password"
              className={`${M01_STYLES.input} pe-11`}
              disabled={submitting}
              id={NEW_PASSWORD_ID}
              name="newPassword"
              type={showNewPassword ? 'text' : 'password'}
              value={newPassword}
              onChange={event => onNewPasswordChange(event.currentTarget.value)}
              aria-describedby={
                passwordErrors.newPassword
                  ? `${NEW_PASSWORD_ID}-hint ${NEW_PASSWORD_ID}-err`
                  : `${NEW_PASSWORD_ID}-hint`
              }
            />
            <button
              aria-pressed={showNewPassword}
              className="text-warm-ink-muted absolute inset-y-1 inset-e-1 inline-flex w-9 items-center justify-center rounded-md"
              disabled={submitting}
              type="button"
              onClick={onToggleShowPassword}
              aria-label={
                showNewPassword ? 'Sembunyikan kata sandi baru' : 'Tampilkan kata sandi baru'
              }
            >
              {showNewPassword ? (
                <EyeOff aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              ) : (
                <Eye aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              )}
            </button>
          </div>
          {passwordErrors.newPassword ? (
            <p
              className="text-warm-danger-fg text-xs font-medium"
              id={`${NEW_PASSWORD_ID}-err`}
              role="alert"
            >
              {passwordErrors.newPassword}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-semibold" htmlFor={CONFIRM_PASSWORD_ID}>
            Ulangi kata sandi baru
          </label>
          <input
            required
            aria-invalid={passwordErrors.confirmPassword ? true : undefined}
            autoComplete="new-password"
            className={M01_STYLES.input}
            disabled={submitting}
            id={CONFIRM_PASSWORD_ID}
            name="confirmPassword"
            type={showNewPassword ? 'text' : 'password'}
            value={confirmPassword}
            onChange={event => onConfirmPasswordChange(event.currentTarget.value)}
            aria-describedby={
              passwordErrors.confirmPassword ? `${CONFIRM_PASSWORD_ID}-err` : undefined
            }
          />
          {passwordErrors.confirmPassword ? (
            <p
              className="text-warm-danger-fg text-xs font-medium"
              id={`${CONFIRM_PASSWORD_ID}-err`}
              role="alert"
            >
              {passwordErrors.confirmPassword}
            </p>
          ) : null}
        </div>

        <button
          aria-busy={submitting || undefined}
          className={`${M01_STYLES.btnPrimary} w-full`}
          disabled={submitting}
          type="submit"
        >
          {submitting ? 'Menyimpan kata sandi…' : 'Simpan kata sandi baru'}
        </button>

        <button
          className={`${M01_STYLES.btnOutline} w-full`}
          disabled={submitting}
          type="button"
          onClick={onRestart}
        >
          Minta link reset baru
        </button>
      </form>
    </div>
  )
}

export function PasswordResetView({
  api,
  initialReturnTo = null,
  initialToken = null,
}: PasswordResetViewProps) {
  const client = api ?? getAccountV2Client()

  const [step, setStep] = useState<ResetStep>(() =>
    initialToken?.trim() ? { kind: 'confirm' } : { kind: 'request' },
  )
  const [returnCandidate, setReturnCandidate] = useState<string | null>(initialReturnTo)
  const [hashRevision, setHashRevision] = useState(0)

  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState<string | undefined>(undefined)

  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [passwordErrors, setPasswordErrors] = useState<{
    confirmPassword?: string
    newPassword?: string
  }>({})

  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [liveMessage, setLiveMessage] = useState('')

  const mountedRef = useRef(true)
  const tokenRef = useRef<string | null>(initialToken?.trim() || null)
  const errorAlertRef = useRef<HTMLDivElement>(null)
  const prevStepKindRef = useRef<ResetStep['kind']>(step.kind)

  useEffect(() => {
    mountedRef.current = true
    function handleHashChange() {
      if (globalThis.window.location.hash.includes('token=')) {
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
    if (prevStepKindRef.current !== step.kind) {
      document.getElementById('reset-heading')?.focus()
    }
    prevStepKindRef.current = step.kind
  }, [step.kind])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) {
        return
      }
      const extracted = extractAndScrubUrlToken()
      if (extracted.returnTo) {
        setReturnCandidate(extracted.returnTo)
      }
      if (extracted.queryTokenRejected && !initialToken?.trim()) {
        tokenRef.current = null
        setStep({
          code: 'invalid_password_reset_token',
          kind: 'token_error',
          title: 'Link reset tidak valid',
          message:
            'Link atur ulang kata sandi ini tidak valid. Buka link lengkap langsung dari email atau minta link baru.',
        })
        return
      }
      const activeToken = initialToken?.trim() || extracted.token
      if (activeToken) {
        tokenRef.current = activeToken
        setFormError(null)
        setPasswordErrors({})
        setStep({ kind: 'confirm' })
      }
    })
    return () => {
      cancelled = true
    }
  }, [hashRevision, initialToken])

  const safePreview = resolveSafeReturnPath(returnCandidate, { allowPrivate: false })
  const normalizedReturnTo = normalizeReturnToRequestInput(returnCandidate)

  async function handleRequestSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) {
      return
    }
    setFormError(null)
    const trimmed = email.trim()
    if (!trimmed) {
      setEmailError('Masukkan alamat email akunmu.')
      document.getElementById(RESET_EMAIL_ID)?.focus()
      return
    }
    if (!isValidAccountEmail(trimmed)) {
      setEmailError('Format email belum valid. Contoh: nama@studio.id.')
      document.getElementById(RESET_EMAIL_ID)?.focus()
      return
    }

    setEmailError(undefined)
    setSubmitting(true)
    setLiveMessage('Mengirim permintaan atur ulang kata sandi…')

    try {
      await client.requestPasswordReset({
        email: trimmed,
        ...(normalizedReturnTo ? { returnTo: normalizedReturnTo } : {}),
      })
      if (!mountedRef.current) {
        return
      }
      setStep({ email: trimmed, kind: 'sent' })
      setLiveMessage('Permintaan atur ulang kata sandi diterima. Periksa kotak masukmu.')
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      const normalized = normalizeAccountV2Error(error, 'password_reset_request')
      setFormError({ message: normalized.message, title: normalized.title })
      queueMicrotask(() => {
        errorAlertRef.current?.focus()
      })
    } finally {
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  function handleConfirmError(error: unknown) {
    const normalized = normalizeAccountV2Error(error, 'password_reset_confirm')
    if (
      normalized.code === 'password_reset_token_expired' ||
      normalized.code === 'invalid_password_reset_token'
    ) {
      tokenRef.current = null
      setStep({
        code: normalized.code,
        kind: 'token_error',
        message: normalized.message,
        title: normalized.title,
      })
      return
    }
    if (normalized.code === 'invalid_password') {
      setPasswordErrors({ newPassword: normalized.message })
      document.getElementById(NEW_PASSWORD_ID)?.focus()
      return
    }
    if (normalized.fieldErrors.newPassword) {
      setPasswordErrors({ newPassword: normalized.fieldErrors.newPassword })
      document.getElementById(NEW_PASSWORD_ID)?.focus()
      return
    }
    setFormError({ message: normalized.message, title: normalized.title })
    queueMicrotask(() => {
      errorAlertRef.current?.focus()
    })
  }

  async function handleConfirmSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) {
      return
    }

    const activeToken = tokenRef.current
    if (!activeToken) {
      setStep({
        code: 'invalid_password_reset_token',
        kind: 'token_error',
        message: 'Link atur ulang kata sandi tidak ditemukan atau sudah dipakai. Minta link baru.',
        title: 'Link reset tidak valid',
      })
      return
    }

    setFormError(null)
    const nextErrors = validateResetPasswordFields(newPassword, confirmPassword)
    setPasswordErrors(nextErrors)
    if (nextErrors.newPassword) {
      document.getElementById(NEW_PASSWORD_ID)?.focus()
      return
    }
    if (nextErrors.confirmPassword) {
      document.getElementById(CONFIRM_PASSWORD_ID)?.focus()
      return
    }

    setSubmitting(true)
    setLiveMessage('Menyimpan kata sandi baru dan mencabut sesi aktif…')

    try {
      const result = await client.confirmPasswordReset({
        newPassword,
        token: activeToken,
        ...(normalizedReturnTo ? { returnTo: normalizedReturnTo } : {}),
      })
      if (!mountedRef.current) {
        return
      }
      tokenRef.current = null
      setNewPassword('')
      setConfirmPassword('')

      const safeDest = resolveSafeReturnPath(result.returnTo.path, { allowPrivate: false })
      setStep({
        kind: 'done',
        returnToPath: safeDest.path,
        fallbackApplied:
          Boolean(normalizedReturnTo) &&
          (result.returnTo.fallbackApplied || safeDest.fallbackApplied),
      })
      setLiveMessage('Kata sandi diperbarui. Semua sesi aktif sudah dicabut.')
    } catch (error) {
      if (mountedRef.current) {
        handleConfirmError(error)
      }
    } finally {
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  const loginBackHref = buildAuthPath({ returnTo: safePreview.path })

  return (
    <AccountShell liveMessage={liveMessage} routeLabel="Atur ulang kata sandi" surface="public">
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-4">
        {step.kind === 'request' || step.kind === 'sent' ? (
          <div>
            <Link className={M01_STYLES.backLink} href={loginBackHref}>
              <ArrowLeft aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              <span>Kembali ke login</span>
            </Link>
          </div>
        ) : null}

        <section aria-labelledby="reset-heading" className={`${M01_STYLES.card} p-5 sm:p-6`}>
          {step.kind === 'request' ? (
            <ResetRequestPanel
              email={email}
              emailError={emailError}
              errorAlertRef={errorAlertRef}
              formError={formError}
              submitting={submitting}
              onEmailChange={next => {
                setEmail(next)
                if (emailError) {
                  setEmailError(undefined)
                }
              }}
              onSubmit={event => void handleRequestSubmit(event)}
            />
          ) : null}

          {step.kind === 'sent' ? (
            <div className="flex flex-col gap-4">
              <span className={`${M01_STYLES.chipSuccess} self-start`}>
                <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
                <span>Permintaan diterima</span>
              </span>
              <div className="space-y-1.5">
                <h1
                  className={`${M01_STYLES.displayHeading} text-2xl`}
                  id="reset-heading"
                  tabIndex={-1}
                >
                  Cek kotak masukmu
                </h1>
                <p className="text-warm-ink-secondary text-sm leading-relaxed">
                  Jika <strong>{step.email}</strong> terdaftar dengan kata sandi di Beresin, link
                  reset 30 menit sudah kami kirim.
                </p>
                <p className="text-warm-ink-muted text-xs leading-relaxed">
                  Link reset tidak membuatmu otomatis login dan akan mencabut semua sesi aktif
                  setelah kata sandi diganti. Draft briefmu tetap aman.
                </p>
              </div>
              <Link className={`${M01_STYLES.btnOutline} w-full`} href={loginBackHref}>
                Kembali ke halaman login
              </Link>
            </div>
          ) : null}

          {step.kind === 'confirm' ? (
            <ResetConfirmPanel
              confirmPassword={confirmPassword}
              errorAlertRef={errorAlertRef}
              formError={formError}
              newPassword={newPassword}
              passwordErrors={passwordErrors}
              showNewPassword={showNewPassword}
              submitting={submitting}
              onConfirmPasswordChange={next => {
                setConfirmPassword(next)
                if (passwordErrors.confirmPassword) {
                  setPasswordErrors(prev => ({ ...prev, confirmPassword: undefined }))
                }
              }}
              onNewPasswordChange={next => {
                setNewPassword(next)
                if (passwordErrors.newPassword) {
                  setPasswordErrors(prev => ({ ...prev, newPassword: undefined }))
                }
              }}
              onRestart={() => {
                tokenRef.current = null
                setFormError(null)
                setPasswordErrors({})
                setStep({ kind: 'request' })
              }}
              onSubmit={event => void handleConfirmSubmit(event)}
              onToggleShowPassword={() => setShowNewPassword(prev => !prev)}
            />
          ) : null}

          {step.kind === 'done' ? (
            <div className="flex flex-col gap-4">
              <span className={`${M01_STYLES.chipSuccess} self-start`}>
                <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
                <span>Kata sandi diperbarui</span>
              </span>
              <div className="space-y-1.5">
                <h1
                  className={`${M01_STYLES.displayHeading} text-2xl`}
                  id="reset-heading"
                  tabIndex={-1}
                >
                  Semua sesi aktif sudah dicabut
                </h1>
                <p className="text-warm-ink-secondary text-sm leading-relaxed">
                  Link reset tidak membuatmu otomatis login. Login ulang ke akun asal dengan kata
                  sandi barumu. Draft brief dan lampiran valid tetap aman.
                </p>
              </div>
              {step.fallbackApplied ? (
                <div className={M01_STYLES.noticeInfo} role="status">
                  <p>
                    Tujuan sebelumnya tidak tersedia, jadi lanjutan diarahkan ke Dashboard Klien.
                  </p>
                </div>
              ) : null}
              <Link
                className={`${M01_STYLES.btnPrimary} w-full`}
                href={buildAuthPath({
                  fallback: step.fallbackApplied,
                  reason: 'password_reset',
                  returnTo: step.returnToPath,
                })}
              >
                Login ulang dengan kata sandi baru
              </Link>
            </div>
          ) : null}

          {step.kind === 'token_error' ? (
            <div className="flex flex-col gap-4">
              <span className={`${M01_STYLES.chipDanger} self-start`}>
                <ShieldAlert aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
                <span>Reset gagal</span>
              </span>
              <div className="space-y-1.5">
                <h1
                  className={`${M01_STYLES.displayHeading} text-2xl`}
                  id="reset-heading"
                  tabIndex={-1}
                >
                  {step.title}
                </h1>
                <p className="text-warm-ink-secondary text-sm leading-relaxed">{step.message}</p>
              </div>
              <div className="flex flex-col gap-2.5 pt-1">
                <button
                  className={`${M01_STYLES.btnPrimary} w-full`}
                  type="button"
                  onClick={() => {
                    setFormError(null)
                    setPasswordErrors({})
                    setStep({ kind: 'request' })
                  }}
                >
                  Minta link reset baru
                </button>
                <Link className={`${M01_STYLES.btnOutline} w-full`} href={loginBackHref}>
                  Kembali ke halaman login
                </Link>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </AccountShell>
  )
}

export function PasswordResetRouteClient() {
  const searchParams = useSearchParams()
  return <PasswordResetView initialReturnTo={searchParams.get('returnTo')} />
}
