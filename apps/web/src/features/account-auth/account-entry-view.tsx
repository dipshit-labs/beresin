'use client'

import type { FormEvent, RefObject } from 'react'

import type { AccountV2Transport } from '@/lib/api/account-v2'

import { useQueryClient } from '@tanstack/react-query'
import { cn } from 'cn'
import { ArrowLeft, Eye, EyeOff, Lock } from 'lucide-react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { parseAsStringLiteral, useQueryState } from 'nuqs'
import { useEffect, useMemo, useRef, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TextInput,
} from '@/components/ui'
import { accountAuthMessages } from '@/features/account/messages/auth.id'
import { markReturnedFromAuth, summarizeBriefDraft } from '@/features/brief/brief-draft-storage'
import { normalizeAccountV2Error } from '@/lib/api/account-v2'
import { FeatureMessagesProvider, SESSION_QUERY_ROOT_KEY, useSessionBoundary } from '@/providers'

import {
  buildDashboardReturnUrl,
  DASHBOARD_PATH,
  isValidAccountEmail,
  normalizeReturnToRequestInput,
  parseBriefReturnPath,
  resolveSafeReturnPath,
} from './account-return'
import { AccountShell } from './account-shell'
import {
  ACCOUNT_BACK_LINK_CLASS,
  ACCOUNT_HEADING_CLASS,
  ACCOUNT_OUTLINE_LINK_CLASS,
  accountBadgeClass,
} from './account-ui'
import {
  beginAccountAuthIntent,
  isLatestAccountAuthIntent,
  recordCommittedSessionMutation,
  runSerializedSessionAuthMutation,
  useAccountV2Client,
} from './use-account-v2-client'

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

const AUTH_TAB_VALUES = ['login', 'register'] as const

type LoginFocusTarget = 'email' | 'formError' | 'password'

const EMAIL_INPUT_ID = 'account-login-email'
const PASSWORD_INPUT_ID = 'account-login-password'

function getReasonBannerConfig(
  reason: AuthEntryReason | null,
  t: ReturnType<typeof useTranslations<'accountAuth.entry'>>,
): { readonly message: string; readonly variant: 'info' | 'success' | 'warning' } | null {
  switch (reason) {
    case 'session_expired':
      return { message: t('reasons.sessionExpired'), variant: 'warning' }
    case 'signed_out':
      return { message: t('reasons.signedOut'), variant: 'info' }
    case 'verified':
      return { message: t('reasons.verified'), variant: 'success' }
    case 'password_reset':
      return { message: t('reasons.passwordReset'), variant: 'success' }
    case 'unverified':
      return { message: t('reasons.unverified'), variant: 'warning' }
    default:
      return null
  }
}

function BriefContextStrip({ validAttachmentCount }: { readonly validAttachmentCount: number }) {
  const t = useTranslations('accountAuth.entry.briefStrip')

  return (
    <div className="border-border-subtle bg-surface-subtle border-b px-5 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
        <span>{t('title')}</span>
        {validAttachmentCount > 0 ? (
          <span className="text-feedback-success-fg text-xs font-semibold tabular-nums">
            {t('filesReady', { count: validAttachmentCount })}
          </span>
        ) : null}
      </div>
      <p className="text-ink-secondary mt-0.5 text-xs leading-relaxed">{t('description')}</p>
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
  const t = useTranslations('accountAuth.entry.gatedRegistration')

  return (
    <div className="flex flex-col gap-4" data-testid="registration-gated-panel">
      <span className={accountBadgeClass('warning')}>
        <Lock aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
        <span>{t('badge')}</span>
      </span>

      <div className="space-y-2 text-sm leading-relaxed">
        <p className="text-ink-primary font-semibold">{t('lead')}</p>
        <p className="text-ink-secondary text-pretty">{t('secondary')}</p>
        <p className="text-ink-muted text-xs">{t('draftNote')}</p>
      </div>

      <div className="flex flex-col gap-2.5 pt-1">
        <Button fullWidth type="button" variant="primary" onClick={onSwitchToLogin}>
          {t('switchToLogin')}
        </Button>
        <Link className={cn(ACCOUNT_OUTLINE_LINK_CLASS, 'w-full')} href={forgotHref}>
          {t('resetAction')}
        </Link>
      </div>
    </div>
  )
}

interface LoginFormPanelProps {
  readonly email: string
  readonly emailInputRef: RefObject<HTMLInputElement | null>
  readonly errorAlertRef: RefObject<HTMLDivElement | null>
  readonly fieldErrors: { readonly email?: string; readonly password?: string }
  readonly forgotHref: string
  readonly formError: { readonly message: string; readonly title: string } | null
  readonly onEmailChange: (value: string) => void
  readonly onPasswordChange: (value: string) => void
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void
  readonly onToggleShowPassword: () => void
  readonly password: string
  readonly passwordInputRef: RefObject<HTMLInputElement | null>
  readonly showPassword: boolean
  readonly submitting: boolean
}

function LoginFormPanel({
  email,
  emailInputRef,
  errorAlertRef,
  fieldErrors,
  forgotHref,
  formError,
  onEmailChange,
  onPasswordChange,
  onSubmit,
  onToggleShowPassword,
  password,
  passwordInputRef,
  showPassword,
  submitting,
}: LoginFormPanelProps) {
  const t = useTranslations('accountAuth.entry.loginForm')

  return (
    <div className="flex flex-col gap-4">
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
          error={fieldErrors.email}
          id={EMAIL_INPUT_ID}
          inputMode="email"
          label={t('emailLabel')}
          name="email"
          placeholder={t('emailPlaceholder')}
          type="email"
          value={email}
          onChange={event => onEmailChange(event.currentTarget.value)}
        />

        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-ink-primary text-sm font-medium" htmlFor={PASSWORD_INPUT_ID}>
              {t('passwordLabel')}
              <span aria-hidden="true" className="text-feedback-danger-icon ms-0.5">
                *
              </span>
            </label>
            <Link
              className="text-brand-primary focus-visible:outline-ring-focus rounded-sm px-1 py-0.5 text-xs font-semibold no-underline hover:underline focus-visible:outline-3 focus-visible:outline-offset-2"
              href={forgotHref}
            >
              {t('forgotPassword')}
            </Link>
          </div>

          <TextInput
            ref={passwordInputRef}
            required
            autoComplete="current-password"
            disabled={submitting}
            error={fieldErrors.password}
            id={PASSWORD_INPUT_ID}
            name="password"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={event => onPasswordChange(event.currentTarget.value)}
            suffix={
              <button
                aria-label={t('togglePasswordVisibility')}
                aria-pressed={showPassword}
                className="text-ink-muted hover:text-ink-primary focus-visible:outline-ring-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-3 focus-visible:outline-offset-2 disabled:cursor-not-allowed"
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
            }
          />
        </div>

        <Button
          fullWidth
          className="mt-1"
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

function AccountEntryViewContent({
  api,
  initialFallback = false,
  initialReason = null,
  initialReturnTo = null,
  initialTab = 'login',
  onNavigate,
}: AccountEntryViewProps) {
  const t = useTranslations('accountAuth.entry')
  const client = useAccountV2Client(api)
  const queryClient = useQueryClient()
  const { activateSessionScope } = useSessionBoundary()
  const router = useRouter()

  const hasRawReturnInput = Boolean(initialReturnTo?.trim())
  const rawReturnCandidate = normalizeReturnToRequestInput(initialReturnTo)
  const safeReturnPreview = resolveSafeReturnPath(initialReturnTo)
  const briefTarget = useMemo(
    () => parseBriefReturnPath(safeReturnPreview.path),
    [safeReturnPreview.path],
  )

  const tabParser = useMemo(
    () => parseAsStringLiteral(AUTH_TAB_VALUES).withDefault(initialTab),
    [initialTab],
  )
  const [activeTab, setActiveTab] = useQueryState('tab', tabParser)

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
  const [focusRequest, setFocusRequest] = useState<{
    readonly seq: number
    readonly target: LoginFocusTarget
  } | null>(null)
  const [validBriefAttachmentCount, setValidBriefAttachmentCount] = useState(0)

  const mountedRef = useRef(true)
  const emailInputRef = useRef<HTMLInputElement>(null)
  const passwordInputRef = useRef<HTMLInputElement>(null)
  const errorAlertRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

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

  useEffect(() => {
    if (!focusRequest) {
      return
    }
    if (focusRequest.target === 'email') {
      emailInputRef.current?.focus()
    } else if (focusRequest.target === 'password') {
      passwordInputRef.current?.focus()
    } else {
      errorAlertRef.current?.focus()
    }
  }, [focusRequest])

  function requestFocus(target: LoginFocusTarget) {
    setFocusRequest(prev => ({ seq: (prev?.seq ?? 0) + 1, target }))
  }

  function navigateTo(destination: string) {
    if (onNavigate) {
      onNavigate(destination)
    } else {
      router.push(destination)
    }
  }

  function validateLoginFields(): { email?: string; password?: string } {
    const errors: { email?: string; password?: string } = {}
    const trimmedEmail = email.trim()

    if (!trimmedEmail) {
      errors.email = t('validation.emailRequired')
    } else if (!isValidAccountEmail(trimmedEmail)) {
      errors.email = t('validation.emailInvalid')
    }

    if (!password) {
      errors.password = t('validation.passwordRequired')
    } else if ([...password].length > 128) {
      errors.password = t('validation.passwordMax')
    }

    return errors
  }

  async function handleLoginSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) {
      return
    }

    setFormError(null)
    const nextErrors = validateLoginFields()
    setFieldErrors(nextErrors)

    if (nextErrors.email) {
      requestFocus('email')
      return
    }
    if (nextErrors.password) {
      requestFocus('password')
      return
    }

    setSubmitting(true)
    setLiveMessage(t('loginForm.liveChecking'))
    const authIntentId = beginAccountAuthIntent()

    try {
      const result = await runSerializedSessionAuthMutation(async () => {
        const signedIn = await client.signInWithPassword({
          email: email.trim(),
          password,
          ...(rawReturnCandidate ? { returnTo: rawReturnCandidate } : {}),
        })
        // Reconcile the shared root session boundary inside the serialized slot as soon as the
        // server commits the session cookie, even if this form unmounted while in-flight.
        recordCommittedSessionMutation()
        activateSessionScope(signedIn.session.accountId)
        void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_ROOT_KEY })
        return signedIn
      })

      if (!mountedRef.current || !isLatestAccountAuthIntent(authIntentId)) {
        return
      }

      const verifiedDestination = resolveSafeReturnPath(result.returnTo.path)
      const fallbackTriggered =
        hasRawReturnInput &&
        (result.returnTo.fallbackApplied ||
          verifiedDestination.fallbackApplied ||
          safeReturnPreview.fallbackApplied)

      const returnBriefTarget = parseBriefReturnPath(verifiedDestination.path)
      if (returnBriefTarget) {
        markReturnedFromAuth(returnBriefTarget.designerSlug, returnBriefTarget.serviceSlug)
      }

      const finalTarget =
        verifiedDestination.path === DASHBOARD_PATH && fallbackTriggered
          ? buildDashboardReturnUrl(true)
          : verifiedDestination.path

      setLiveMessage(t('loginForm.liveSuccess'))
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
      requestFocus('formError')
    } finally {
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  const showInvalidReturnNotice =
    initialFallback || Boolean(hasRawReturnInput && safeReturnPreview.fallbackApplied)
  const reasonBanner = getReasonBannerConfig(initialReason, t)
  const forgotHref =
    rawReturnCandidate && !safeReturnPreview.fallbackApplied
      ? `/auth/password-reset?returnTo=${encodeURIComponent(safeReturnPreview.path)}`
      : '/auth/password-reset'
  const backHref = briefTarget
    ? `/designers/${briefTarget.designerSlug}/services/${briefTarget.serviceSlug}/brief`
    : '/'
  const backLabel = briefTarget ? t('backToBrief') : t('backToHome')

  return (
    <AccountShell liveMessage={liveMessage} routeLabel={t('routeLabel')} surface="public">
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-4">
        <div>
          <Link className={ACCOUNT_BACK_LINK_CLASS} href={backHref}>
            <ArrowLeft aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <span>{backLabel}</span>
          </Link>
        </div>

        {showInvalidReturnNotice ? (
          <Alert description={t('invalidReturnNotice')} role="status" variant="info" />
        ) : null}

        {reasonBanner ? (
          <Alert description={reasonBanner.message} role="status" variant={reasonBanner.variant} />
        ) : null}

        <Card className="overflow-hidden" padding="none">
          <section aria-labelledby="auth-entry-heading">
            {briefTarget ? (
              <BriefContextStrip validAttachmentCount={validBriefAttachmentCount} />
            ) : null}

            <div className="flex flex-col gap-5 p-5 sm:p-6">
              <div className="space-y-1">
                <h1 className={ACCOUNT_HEADING_CLASS} id="auth-entry-heading" tabIndex={-1}>
                  {activeTab === 'register' ? t('headingRegister') : t('headingLogin')}
                </h1>
                <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
                  {activeTab === 'register' ? t('subtitleRegister') : t('subtitleLogin')}
                </p>
              </div>

              <Tabs
                value={activeTab}
                onValueChange={nextValue => {
                  if (nextValue === 'login' || nextValue === 'register') {
                    void setActiveTab(nextValue)
                    setFormError(null)
                  }
                }}
              >
                <TabsList aria-label={t('tabs.ariaLabel')} className="grid w-full grid-cols-2">
                  <TabsTrigger className="min-h-9 w-full justify-center" value="login">
                    {t('tabs.login')}
                  </TabsTrigger>
                  <TabsTrigger className="min-h-9 w-full justify-center" value="register">
                    {t('tabs.register')}
                  </TabsTrigger>
                </TabsList>

                <TabsContent className="pt-1" value="login">
                  <LoginFormPanel
                    email={email}
                    emailInputRef={emailInputRef}
                    errorAlertRef={errorAlertRef}
                    fieldErrors={fieldErrors}
                    forgotHref={forgotHref}
                    formError={formError}
                    password={password}
                    passwordInputRef={passwordInputRef}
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
                </TabsContent>

                <TabsContent className="pt-1" value="register">
                  <GatedRegistrationPanel
                    forgotHref={forgotHref}
                    onSwitchToLogin={() => {
                      void setActiveTab('login')
                      requestFocus('email')
                    }}
                  />
                </TabsContent>
              </Tabs>
            </div>
          </section>
        </Card>
      </div>
    </AccountShell>
  )
}

export function AccountEntryView(props: AccountEntryViewProps) {
  return (
    <FeatureMessagesProvider messages={accountAuthMessages}>
      <AccountEntryViewContent {...props} />
    </FeatureMessagesProvider>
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

  return (
    <AccountEntryView
      initialFallback={searchParams.get('fallback') === '1'}
      initialReason={parseReasonParam(searchParams.get('reason'))}
      initialReturnTo={searchParams.get('returnTo')}
    />
  )
}
