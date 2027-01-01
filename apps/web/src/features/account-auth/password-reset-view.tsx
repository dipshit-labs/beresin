'use client'

import type { FormEvent, ReactNode, RefObject } from 'react'

import type { AccountV2Transport } from '@/lib/api/account-v2'

import { cn } from 'cn'
import { ArrowLeft, CheckCircle2, Eye, EyeOff, ShieldAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { Alert, Button, Card, TextInput } from '@/components/ui'
import { accountAuthMessages } from '@/features/account/messages/auth.id'
import { normalizeAccountV2Error } from '@/lib/api/account-v2'
import { FeatureMessagesProvider, useSessionBoundary } from '@/providers'

import {
  buildAuthPath,
  extractAndScrubUrlToken,
  isValidAccountEmail,
  normalizeReturnToRequestInput,
  resolveSafeReturnPath,
  validateNewPasswordPolicy,
} from './account-return'
import { AccountShell } from './account-shell'
import {
  ACCOUNT_BACK_LINK_CLASS,
  ACCOUNT_HEADING_CLASS,
  ACCOUNT_OUTLINE_LINK_CLASS,
  ACCOUNT_PRIMARY_LINK_CLASS,
  accountBadgeClass,
} from './account-ui'
import {
  recordCommittedSessionMutation,
  runSerializedSessionAuthMutation,
  useAccountV2Client,
} from './use-account-v2-client'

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
      readonly kind: 'token_error'
      readonly message: string
      readonly title: string
    }

type ResetFocusTarget = 'confirmPassword' | 'email' | 'formError' | 'heading' | 'newPassword'

const RESET_EMAIL_ID = 'password-reset-email'
const NEW_PASSWORD_ID = 'password-reset-new'
const CONFIRM_PASSWORD_ID = 'password-reset-confirm'

function renderStrongEmail(chunks: ReactNode) {
  return <strong className="text-ink-primary">{chunks}</strong>
}

function ResetRequestPanel({
  email,
  emailError,
  emailInputRef,
  errorAlertRef,
  formError,
  headingRef,
  onEmailChange,
  onSubmit,
  submitting,
}: {
  readonly email: string
  readonly emailError: string | undefined
  readonly emailInputRef: RefObject<HTMLInputElement | null>
  readonly errorAlertRef: RefObject<HTMLDivElement | null>
  readonly formError: { readonly message: string; readonly title: string } | null
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly submitting: boolean
  readonly onEmailChange: (value: string) => void
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  const t = useTranslations('accountAuth.passwordReset.requestForm')

  return (
    <div className="flex flex-col gap-4">
      <div className="space-y-1.5">
        <h1 ref={headingRef} className={ACCOUNT_HEADING_CLASS} id="reset-heading" tabIndex={-1}>
          {t('heading')}
        </h1>
        <p className="text-ink-secondary text-sm leading-relaxed text-pretty">{t('description')}</p>
      </div>

      {formError ? (
        <Alert
          ref={errorAlertRef}
          description={formError.message}
          tabIndex={-1}
          title={formError.title}
          variant="danger"
        />
      ) : null}

      <form noValidate className="flex flex-col gap-4" onSubmit={onSubmit}>
        <TextInput
          ref={emailInputRef}
          required
          autoComplete="email"
          disabled={submitting}
          error={emailError}
          id={RESET_EMAIL_ID}
          inputMode="email"
          label={t('emailLabel')}
          name="email"
          placeholder={t('emailPlaceholder')}
          type="email"
          value={email}
          onChange={event => onEmailChange(event.currentTarget.value)}
        />

        <Button
          fullWidth
          loading={submitting}
          loadingText={t('submitting')}
          type="submit"
          variant="primary"
        >
          {t('submit')}
        </Button>
      </form>
    </div>
  )
}

function ResetConfirmPanel({
  confirmPassword,
  confirmPasswordInputRef,
  errorAlertRef,
  formError,
  headingRef,
  newPassword,
  newPasswordInputRef,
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
  readonly confirmPasswordInputRef: RefObject<HTMLInputElement | null>
  readonly errorAlertRef: RefObject<HTMLDivElement | null>
  readonly formError: { readonly message: string; readonly title: string } | null
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly newPassword: string
  readonly newPasswordInputRef: RefObject<HTMLInputElement | null>
  readonly passwordErrors: { readonly confirmPassword?: string; readonly newPassword?: string }
  readonly showNewPassword: boolean
  readonly submitting: boolean
  readonly onConfirmPasswordChange: (value: string) => void
  readonly onNewPasswordChange: (value: string) => void
  readonly onRestart: () => void
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void
  readonly onToggleShowPassword: () => void
}) {
  const t = useTranslations('accountAuth.passwordReset.confirmForm')

  return (
    <div className="flex flex-col gap-4">
      <div className="space-y-1.5">
        <h1 ref={headingRef} className={ACCOUNT_HEADING_CLASS} id="reset-heading" tabIndex={-1}>
          {t('heading')}
        </h1>
        <p className="text-ink-secondary text-sm leading-relaxed text-pretty">{t('description')}</p>
      </div>

      {formError ? (
        <Alert
          ref={errorAlertRef}
          description={formError.message}
          tabIndex={-1}
          title={formError.title}
          variant="danger"
        />
      ) : null}

      <form noValidate className="flex flex-col gap-4" onSubmit={onSubmit}>
        <TextInput
          ref={newPasswordInputRef}
          required
          autoComplete="new-password"
          disabled={submitting}
          error={passwordErrors.newPassword}
          hint={t('newPasswordHint')}
          id={NEW_PASSWORD_ID}
          label={t('newPasswordLabel')}
          name="newPassword"
          type={showNewPassword ? 'text' : 'password'}
          value={newPassword}
          onChange={event => onNewPasswordChange(event.currentTarget.value)}
          suffix={
            <button
              aria-label={t('togglePasswordVisibility')}
              aria-pressed={showNewPassword}
              className="text-ink-muted hover:text-ink-primary focus-visible:outline-ring-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-3 focus-visible:outline-offset-2 disabled:cursor-not-allowed"
              disabled={submitting}
              type="button"
              onClick={onToggleShowPassword}
            >
              {showNewPassword ? (
                <EyeOff aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              ) : (
                <Eye aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              )}
            </button>
          }
        />

        <TextInput
          ref={confirmPasswordInputRef}
          required
          autoComplete="new-password"
          disabled={submitting}
          error={passwordErrors.confirmPassword}
          id={CONFIRM_PASSWORD_ID}
          label={t('confirmPasswordLabel')}
          name="confirmPassword"
          type={showNewPassword ? 'text' : 'password'}
          value={confirmPassword}
          onChange={event => onConfirmPasswordChange(event.currentTarget.value)}
        />

        <Button
          fullWidth
          loading={submitting}
          loadingText={t('submitting')}
          type="submit"
          variant="primary"
        >
          {t('submit')}
        </Button>

        <Button fullWidth disabled={submitting} type="button" variant="outline" onClick={onRestart}>
          {t('requestNewLink')}
        </Button>
      </form>
    </div>
  )
}

function PasswordResetViewContent({
  api,
  initialReturnTo = null,
  initialToken = null,
}: PasswordResetViewProps) {
  const t = useTranslations('accountAuth.passwordReset')
  const client = useAccountV2Client(api)
  const { clearSessionBoundary } = useSessionBoundary()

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
  const [focusRequest, setFocusRequest] = useState<{
    readonly seq: number
    readonly target: ResetFocusTarget
  } | null>(null)

  const mountedRef = useRef(true)
  const tokenRef = useRef<string | null>(initialToken?.trim() || null)
  const tokenGenerationRef = useRef(0)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const emailInputRef = useRef<HTMLInputElement>(null)
  const newPasswordInputRef = useRef<HTMLInputElement>(null)
  const confirmPasswordInputRef = useRef<HTMLInputElement>(null)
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
      headingRef.current?.focus()
    }
    prevStepKindRef.current = step.kind
  }, [step.kind])

  useEffect(() => {
    if (!focusRequest) {
      return
    }
    switch (focusRequest.target) {
      case 'email':
        emailInputRef.current?.focus()
        break
      case 'newPassword':
        newPasswordInputRef.current?.focus()
        break
      case 'confirmPassword':
        confirmPasswordInputRef.current?.focus()
        break
      case 'formError':
        errorAlertRef.current?.focus()
        break
      case 'heading':
        headingRef.current?.focus()
        break
    }
  }, [focusRequest])

  function requestFocus(target: ResetFocusTarget) {
    setFocusRequest(prev => ({ seq: (prev?.seq ?? 0) + 1, target }))
  }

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
        tokenGenerationRef.current += 1
        tokenRef.current = null
        setSubmitting(false)
        setFormError(null)
        setEmailError(undefined)
        setStep({
          kind: 'token_error',
          message: t('tokenError.queryRejectedMessage'),
          title: t('tokenError.queryRejectedTitle'),
        })
        return
      }
      const activeToken = initialToken?.trim() || extracted.token
      if (activeToken) {
        tokenGenerationRef.current += 1
        tokenRef.current = activeToken
        setSubmitting(false)
        setFormError(null)
        setEmailError(undefined)
        setPasswordErrors({})
        setStep({ kind: 'confirm' })
      }
    })
    return () => {
      cancelled = true
    }
  }, [hashRevision, initialToken, t])

  const safePreview = resolveSafeReturnPath(returnCandidate, { allowPrivate: false })
  const normalizedReturnTo = normalizeReturnToRequestInput(returnCandidate)

  function validateResetPasswordFields(): { confirmPassword?: string; newPassword?: string } {
    const errors: { confirmPassword?: string; newPassword?: string } = {}
    const policyError = validateNewPasswordPolicy(newPassword)
    if (policyError) {
      errors.newPassword = policyError
    }
    if (!confirmPassword) {
      errors.confirmPassword = t('validation.confirmRequired')
    } else if (confirmPassword !== newPassword) {
      errors.confirmPassword = t('validation.confirmMismatch')
    }
    return errors
  }

  async function handleRequestSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) {
      return
    }
    setFormError(null)
    const trimmed = email.trim()
    if (!trimmed) {
      setEmailError(t('validation.emailRequired'))
      requestFocus('email')
      return
    }
    if (!isValidAccountEmail(trimmed)) {
      setEmailError(t('validation.emailInvalid'))
      requestFocus('email')
      return
    }

    const requestGeneration = tokenGenerationRef.current
    setEmailError(undefined)
    setSubmitting(true)
    setLiveMessage(t('requestForm.liveSending'))

    try {
      await client.requestPasswordReset({
        email: trimmed,
        ...(normalizedReturnTo ? { returnTo: normalizedReturnTo } : {}),
      })
      if (!mountedRef.current || tokenGenerationRef.current !== requestGeneration) {
        return
      }
      setStep({ email: trimmed, kind: 'sent' })
      setLiveMessage(t('requestForm.liveSent'))
    } catch (error) {
      if (!mountedRef.current || tokenGenerationRef.current !== requestGeneration) {
        return
      }
      const normalized = normalizeAccountV2Error(error, 'password_reset_request')
      setFormError({ message: normalized.message, title: normalized.title })
      requestFocus('formError')
    } finally {
      if (mountedRef.current && tokenGenerationRef.current === requestGeneration) {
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
        kind: 'token_error',
        message: normalized.message,
        title: normalized.title,
      })
      return
    }
    if (normalized.code === 'invalid_password') {
      setPasswordErrors({ newPassword: normalized.message })
      requestFocus('newPassword')
      return
    }
    if (normalized.fieldErrors.newPassword) {
      setPasswordErrors({ newPassword: normalized.fieldErrors.newPassword })
      requestFocus('newPassword')
      return
    }
    setFormError({ message: normalized.message, title: normalized.title })
    requestFocus('formError')
  }

  async function handleConfirmSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) {
      return
    }

    const activeToken = tokenRef.current
    if (!activeToken) {
      setStep({
        kind: 'token_error',
        message: t('tokenError.missingMessage'),
        title: t('tokenError.queryRejectedTitle'),
      })
      return
    }

    setFormError(null)
    const nextErrors = validateResetPasswordFields()
    setPasswordErrors(nextErrors)
    if (nextErrors.newPassword) {
      requestFocus('newPassword')
      return
    }
    if (nextErrors.confirmPassword) {
      requestFocus('confirmPassword')
      return
    }

    const submitGeneration = tokenGenerationRef.current
    setSubmitting(true)
    setLiveMessage(t('confirmForm.liveSaving'))

    try {
      const result = await runSerializedSessionAuthMutation(async () => {
        const confirmed = await client.confirmPasswordReset({
          newPassword,
          token: activeToken,
          ...(normalizedReturnTo ? { returnTo: normalizedReturnTo } : {}),
        })
        // Password reset unconditionally clears the browser cookie and revokes server sessions;
        // commit the local boundary clear inside the same serialized slot so any subsequent
        // queued sign-in runs strictly after the reset's cookie deletion.
        recordCommittedSessionMutation()
        clearSessionBoundary()
        return confirmed
      })

      if (!mountedRef.current || submitGeneration !== tokenGenerationRef.current) {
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
      setLiveMessage(t('confirmForm.liveDone'))
    } catch (error) {
      if (mountedRef.current && submitGeneration === tokenGenerationRef.current) {
        handleConfirmError(error)
      }
    } finally {
      if (mountedRef.current && submitGeneration === tokenGenerationRef.current) {
        setSubmitting(false)
      }
    }
  }

  const loginBackHref = buildAuthPath({ returnTo: safePreview.path })

  return (
    <AccountShell liveMessage={liveMessage} routeLabel={t('routeLabel')} surface="public">
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-4">
        {step.kind === 'request' || step.kind === 'sent' ? (
          <div>
            <Link className={ACCOUNT_BACK_LINK_CLASS} href={loginBackHref}>
              <ArrowLeft aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              <span>{t('backToLogin')}</span>
            </Link>
          </div>
        ) : null}

        <Card padding="md">
          <section aria-labelledby="reset-heading">
            {step.kind === 'request' ? (
              <ResetRequestPanel
                email={email}
                emailError={emailError}
                emailInputRef={emailInputRef}
                errorAlertRef={errorAlertRef}
                formError={formError}
                headingRef={headingRef}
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
                <span className={accountBadgeClass('success')}>
                  <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
                  <span>{t('sent.badge')}</span>
                </span>
                <div className="space-y-1.5">
                  <h1
                    ref={headingRef}
                    className={ACCOUNT_HEADING_CLASS}
                    id="reset-heading"
                    tabIndex={-1}
                  >
                    {t('sent.heading')}
                  </h1>
                  <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
                    {t.rich('sent.description', {
                      email: step.email,
                      strong: renderStrongEmail,
                    })}
                  </p>
                  <p className="text-ink-muted text-xs leading-relaxed text-pretty">
                    {t('sent.note')}
                  </p>
                </div>
                <Link className={cn(ACCOUNT_OUTLINE_LINK_CLASS, 'w-full')} href={loginBackHref}>
                  {t('backToLoginPage')}
                </Link>
              </div>
            ) : null}

            {step.kind === 'confirm' ? (
              <ResetConfirmPanel
                confirmPassword={confirmPassword}
                confirmPasswordInputRef={confirmPasswordInputRef}
                errorAlertRef={errorAlertRef}
                formError={formError}
                headingRef={headingRef}
                newPassword={newPassword}
                newPasswordInputRef={newPasswordInputRef}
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
                <span className={accountBadgeClass('success')}>
                  <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
                  <span>{t('done.badge')}</span>
                </span>
                <div className="space-y-1.5">
                  <h1
                    ref={headingRef}
                    className={ACCOUNT_HEADING_CLASS}
                    id="reset-heading"
                    tabIndex={-1}
                  >
                    {t('done.heading')}
                  </h1>
                  <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
                    {t('done.description')}
                  </p>
                </div>
                {step.fallbackApplied ? (
                  <Alert description={t('done.fallbackNotice')} variant="info" />
                ) : null}
                <Link
                  className={cn(ACCOUNT_PRIMARY_LINK_CLASS, 'w-full')}
                  href={buildAuthPath({
                    fallback: step.fallbackApplied,
                    reason: 'password_reset',
                    returnTo: step.returnToPath,
                  })}
                >
                  {t('done.signInAction')}
                </Link>
              </div>
            ) : null}

            {step.kind === 'token_error' ? (
              <div className="flex flex-col gap-4">
                <span className={accountBadgeClass('danger')}>
                  <ShieldAlert aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
                  <span>{t('tokenError.badge')}</span>
                </span>
                <div className="space-y-1.5">
                  <h1
                    ref={headingRef}
                    className={ACCOUNT_HEADING_CLASS}
                    id="reset-heading"
                    tabIndex={-1}
                  >
                    {step.title}
                  </h1>
                  <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
                    {step.message}
                  </p>
                </div>
                <div className="flex flex-col gap-2.5 pt-1">
                  <Button
                    fullWidth
                    type="button"
                    variant="primary"
                    onClick={() => {
                      setFormError(null)
                      setPasswordErrors({})
                      setStep({ kind: 'request' })
                    }}
                  >
                    {t('tokenError.requestNewLink')}
                  </Button>
                  <Link className={cn(ACCOUNT_OUTLINE_LINK_CLASS, 'w-full')} href={loginBackHref}>
                    {t('backToLoginPage')}
                  </Link>
                </div>
              </div>
            ) : null}
          </section>
        </Card>
      </div>
    </AccountShell>
  )
}

export function PasswordResetView(props: PasswordResetViewProps) {
  return (
    <FeatureMessagesProvider messages={accountAuthMessages}>
      <PasswordResetViewContent {...props} />
    </FeatureMessagesProvider>
  )
}

export function PasswordResetRouteClient() {
  const searchParams = useSearchParams()
  return <PasswordResetView initialReturnTo={searchParams.get('returnTo')} />
}
