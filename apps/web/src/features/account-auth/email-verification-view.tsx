'use client'

import type { RefObject } from 'react'

import type { AccountSessionV2, AccountV2Transport } from '@/lib/api/account-v2'

import { useQueryClient } from '@tanstack/react-query'
import { cn } from 'cn'
import { ArrowLeft, CheckCircle2, Mail, RefreshCw, ShieldAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { Alert, Button, Card } from '@/components/ui'
import { accountAuthMessages } from '@/features/account/messages/auth.id'
import { markReturnedFromAuth } from '@/features/brief/brief-draft-storage'
import { isSessionExpiredError } from '@/lib/api'
import { normalizeAccountV2Error } from '@/lib/api/account-v2'
import { FeatureMessagesProvider, SESSION_QUERY_ROOT_KEY, useSessionBoundary } from '@/providers'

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
import {
  ACCOUNT_BACK_LINK_CLASS,
  ACCOUNT_HEADING_CLASS,
  ACCOUNT_OUTLINE_LINK_CLASS,
  ACCOUNT_PRIMARY_LINK_CLASS,
  accountBadgeClass,
} from './account-ui'
import {
  getCommittedSessionGeneration,
  isCommittedSessionGenerationCurrent,
  useAccountV2Client,
} from './use-account-v2-client'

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
      readonly message: string
      readonly mode: 'confirm_error'
      readonly title: string
    }
  | { readonly mode: 'unverified_session'; readonly session: AccountSessionV2 }
  | {
      readonly mode: 'already_verified_session'
      readonly resolvedReturnPath: string
      readonly session: AccountSessionV2
    }
  | { readonly mode: 'session_required' }
  | { readonly message: string; readonly mode: 'session_error'; readonly title: string }

const RESEND_DEFAULT_COOLDOWN_SECONDS = 30

interface InFlightConfirmationEntry {
  readonly authGen: number
  readonly promise: ReturnType<AccountV2Transport['confirmEmailVerification']>
}

const inFlightConfirmations = new WeakMap<
  AccountV2Transport,
  Map<string, InFlightConfirmationEntry>
>()

function confirmTokenOnce(
  client: AccountV2Transport,
  token: string,
  returnTo: string | undefined,
): InFlightConfirmationEntry {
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
  const authGen = getCommittedSessionGeneration()
  const promise = client.confirmEmailVerification({
    token,
    ...(returnTo ? { returnTo } : {}),
  })
  const entry: InFlightConfirmationEntry = { authGen, promise }
  map.set(key, entry)
  void promise
    .finally(() => {
      map?.delete(key)
    })
    .catch(() => {
      // Handled by caller.
    })
  return entry
}

async function resolveAuthorizedReturnForActiveSession(
  client: AccountV2Transport,
  rawReturn: string | null,
): Promise<string> {
  const normalizedReturn = normalizeReturnToRequestInput(rawReturn)
  if (!normalizedReturn) {
    return DASHBOARD_PATH
  }
  const publicPreview = resolveSafeReturnPath(normalizedReturn, { allowPrivate: false })
  if (!publicPreview.fallbackApplied) {
    return publicPreview.path
  }
  try {
    const resolved = await client.resolveReturnDestination(normalizedReturn)
    if (resolved && typeof resolved.path === 'string') {
      return resolveSafeReturnPath(resolved.path, { allowPrivate: true }).path
    }
    return DASHBOARD_PATH
  } catch {
    return DASHBOARD_PATH
  }
}

function getContinueCtaLabel(
  path: string,
  t: ReturnType<typeof useTranslations<'accountAuth.verification.confirmed'>>,
): string {
  if (parseBriefReturnPath(path)) {
    return t('continueBrief')
  }
  if (path === DASHBOARD_PATH) {
    return t('continueDashboard')
  }
  return t('continueDefault')
}

function ConfirmedPanel({
  fallbackApplied,
  headingRef,
  onContinue,
  returnToPath,
  sessionActive,
}: {
  readonly fallbackApplied: boolean
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly returnToPath: string
  readonly sessionActive: boolean
  readonly onContinue: () => void
}) {
  const t = useTranslations('accountAuth.verification.confirmed')
  const isBrief = Boolean(parseBriefReturnPath(returnToPath))
  const ctaLabel = getContinueCtaLabel(returnToPath, t)
  const description = sessionActive
    ? isBrief
      ? t('descriptionActiveBrief')
      : t('descriptionActiveDefault')
    : t('descriptionInactive')

  return (
    <div className="flex flex-col gap-4">
      <span className={accountBadgeClass('success')}>
        <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
        <span>{t('badge')}</span>
      </span>

      <div className="space-y-1.5">
        <h1 ref={headingRef} className={ACCOUNT_HEADING_CLASS} id="verify-heading" tabIndex={-1}>
          {t('heading')}
        </h1>
        <p className="text-ink-secondary text-sm leading-relaxed text-pretty">{description}</p>
      </div>

      {fallbackApplied ? <Alert description={t('fallbackNotice')} variant="info" /> : null}

      {sessionActive ? (
        <Button fullWidth type="button" variant="primary" onClick={onContinue}>
          {ctaLabel}
        </Button>
      ) : (
        <Link
          className={cn(ACCOUNT_PRIMARY_LINK_CLASS, 'w-full')}
          href={buildAuthPath({
            fallback: fallbackApplied,
            reason: 'verified',
            returnTo: returnToPath,
          })}
        >
          {t('signInAction')}
        </Link>
      )}
    </div>
  )
}

function UnverifiedResendPanel({
  cooldownSeconds,
  headingRef,
  onResend,
  resendError,
  resendSuccess,
  resending,
  safeReturnPath,
}: {
  readonly cooldownSeconds: number
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly resendError: { readonly message: string; readonly title: string } | null
  readonly resending: boolean
  readonly resendSuccess: string | null
  readonly safeReturnPath: string
  readonly onResend: () => void
}) {
  const t = useTranslations('accountAuth.verification.unverified')
  const buttonLabel =
    cooldownSeconds > 0 ? t('cooldownAction', { seconds: cooldownSeconds }) : t('resendAction')

  return (
    <div className="flex flex-col gap-4">
      <span className={accountBadgeClass('warning')}>
        <Mail aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
        <span>{t('badge')}</span>
      </span>

      <div className="space-y-1.5">
        <h1 ref={headingRef} className={ACCOUNT_HEADING_CLASS} id="verify-heading" tabIndex={-1}>
          {t('heading')}
        </h1>
        <p className="text-ink-secondary text-sm leading-relaxed text-pretty">{t('description')}</p>
        <p className="text-ink-muted text-xs leading-relaxed text-pretty">{t('note')}</p>
      </div>

      {resendSuccess ? <Alert description={resendSuccess} variant="success" /> : null}

      {resendError ? (
        <Alert description={resendError.message} title={resendError.title} variant="danger" />
      ) : null}

      <div className="flex flex-col gap-2.5 pt-1">
        <Button
          fullWidth
          className="tabular-nums"
          disabled={cooldownSeconds > 0}
          leftIcon={<RefreshCw aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
          loading={resending}
          loadingText={t('resendingAction')}
          type="button"
          variant="primary"
          onClick={onResend}
        >
          {buttonLabel}
        </Button>
        <Link
          className={cn(ACCOUNT_OUTLINE_LINK_CLASS, 'w-full')}
          href={buildAuthPath({ returnTo: safeReturnPath })}
        >
          {t('switchAccountAction')}
        </Link>
      </div>
    </div>
  )
}

function VerificationCardBody({
  cooldownSeconds,
  headingRef,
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
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly isBrief: boolean
  readonly resendError: { readonly message: string; readonly title: string } | null
  readonly resending: boolean
  readonly resendSuccess: string | null
  readonly safeReturnPath: string
  readonly state: VerificationViewState
  readonly onContinueAfterConfirm: (returnToPath: string, fallbackApplied: boolean) => void
  readonly onResend: () => void
}) {
  const t = useTranslations('accountAuth.verification')
  const tConfirmed = useTranslations('accountAuth.verification.confirmed')

  switch (state.mode) {
    case 'loading':
    case 'confirming':
      return (
        <div aria-busy="true" className="flex flex-col gap-3" role="status">
          <h1 ref={headingRef} className={ACCOUNT_HEADING_CLASS} id="verify-heading" tabIndex={-1}>
            {state.mode === 'confirming'
              ? t('loading.confirmingHeading')
              : t('loading.statusHeading')}
          </h1>
          <p className="text-ink-secondary text-sm leading-relaxed">{t('loading.description')}</p>
        </div>
      )

    case 'confirmed':
      return (
        <ConfirmedPanel
          fallbackApplied={state.fallbackApplied}
          headingRef={headingRef}
          returnToPath={state.returnToPath}
          sessionActive={state.sessionActive}
          onContinue={() => onContinueAfterConfirm(state.returnToPath, state.fallbackApplied)}
        />
      )

    case 'confirm_error':
      return (
        <div className="flex flex-col gap-4">
          <span className={accountBadgeClass('danger')}>
            <ShieldAlert aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
            <span>{t('confirmError.badge')}</span>
          </span>
          <div className="space-y-1.5">
            <h1
              ref={headingRef}
              className={ACCOUNT_HEADING_CLASS}
              id="verify-heading"
              tabIndex={-1}
            >
              {state.title}
            </h1>
            <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
              {state.message}
            </p>
          </div>
          <p className="text-ink-muted text-xs leading-relaxed">{t('confirmError.draftNote')}</p>
          <div className="flex flex-col gap-2.5 pt-1">
            <Link
              className={cn(ACCOUNT_PRIMARY_LINK_CLASS, 'w-full')}
              href={buildAuthPath({ returnTo: safeReturnPath })}
            >
              {t('confirmError.signInToResend')}
            </Link>
            {isBrief ? (
              <Link className={cn(ACCOUNT_OUTLINE_LINK_CLASS, 'w-full')} href={safeReturnPath}>
                {t('confirmError.backToDraft')}
              </Link>
            ) : null}
          </div>
        </div>
      )

    case 'unverified_session':
      return (
        <UnverifiedResendPanel
          cooldownSeconds={cooldownSeconds}
          headingRef={headingRef}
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
          <span className={accountBadgeClass('success')}>
            <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
            <span>{t('alreadyVerified.badge')}</span>
          </span>
          <div className="space-y-1.5">
            <h1
              ref={headingRef}
              className={ACCOUNT_HEADING_CLASS}
              id="verify-heading"
              tabIndex={-1}
            >
              {t('alreadyVerified.heading')}
            </h1>
            <p className="text-ink-secondary text-sm leading-relaxed">
              {t('alreadyVerified.description')}
            </p>
          </div>
          <Link
            className={cn(ACCOUNT_PRIMARY_LINK_CLASS, 'w-full')}
            href={state.resolvedReturnPath}
          >
            {getContinueCtaLabel(state.resolvedReturnPath, tConfirmed)}
          </Link>
        </div>
      )

    case 'session_required':
      return (
        <div className="flex flex-col gap-4">
          <span className={accountBadgeClass('warning')}>{t('sessionRequired.badge')}</span>
          <div className="space-y-1.5">
            <h1
              ref={headingRef}
              className={ACCOUNT_HEADING_CLASS}
              id="verify-heading"
              tabIndex={-1}
            >
              {t('sessionRequired.heading')}
            </h1>
            <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
              {t('sessionRequired.description')}
            </p>
          </div>
          <Link
            className={cn(ACCOUNT_PRIMARY_LINK_CLASS, 'w-full')}
            href={buildAuthPath({ reason: 'session_expired', returnTo: safeReturnPath })}
          >
            {t('sessionRequired.signInAction')}
          </Link>
        </div>
      )

    case 'session_error':
      return (
        <div className="flex flex-col gap-4">
          <Alert description={state.message} title={state.title} variant="danger" />
          <h1
            ref={headingRef}
            className="font-display text-ink-primary text-xl leading-snug font-bold tracking-[-0.02em] focus:outline-none"
            id="verify-heading"
            tabIndex={-1}
          >
            {t('sessionError.heading')}
          </h1>
          <Button
            fullWidth
            type="button"
            variant="outline"
            onClick={() => globalThis.window.location.reload()}
          >
            {t('sessionError.reloadAction')}
          </Button>
        </div>
      )
  }
}

function EmailVerificationViewContent({
  api,
  initialReturnTo = null,
  initialToken = null,
  onNavigate,
}: EmailVerificationViewProps) {
  const t = useTranslations('accountAuth.verification')
  const client = useAccountV2Client(api)
  const queryClient = useQueryClient()
  const { activateSessionScope, clearSessionBoundary } = useSessionBoundary()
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
  const flowGenerationRef = useRef(0)
  const headingRef = useRef<HTMLHeadingElement>(null)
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
        flowGenerationRef.current += 1
        pendingUrlTokenRef.current = null
        setResending(false)
        setResendError(null)
        setResendSuccess(null)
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
      headingRef.current?.focus()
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

    async function reconcileSessionAfterInactiveConfirmation() {
      const readGen = getCommittedSessionGeneration()
      try {
        const currentSession = await client.getSession({
          suppressSessionExpiryNotification: true,
        })
        if (!isCommittedSessionGenerationCurrent(readGen)) {
          return
        }
        if (currentSession?.accountId) {
          activateSessionScope(currentSession.accountId)
          void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_ROOT_KEY })
        }
      } catch (error) {
        if (!isCommittedSessionGenerationCurrent(readGen)) {
          return
        }
        if (isSessionExpiredError(error)) {
          clearSessionBoundary()
        } else {
          void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_ROOT_KEY })
        }
      }
    }

    async function confirmToken(activeToken: string, rawReturn: string | null) {
      setState({ mode: 'confirming' })
      const normalizedReturnTo = normalizeReturnToRequestInput(rawReturn)
      try {
        const { authGen, promise } = confirmTokenOnce(client, activeToken, normalizedReturnTo)
        const result = await promise
        if (result.sessionActive) {
          if (isCommittedSessionGenerationCurrent(authGen)) {
            void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_ROOT_KEY })
          }
        } else {
          await reconcileSessionAfterInactiveConfirmation()
        }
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
          result.sessionActive ? t('confirmed.liveActive') : t('confirmed.liveInactive'),
        )
      } catch (error) {
        if (cancelled || !mountedRef.current) {
          return
        }
        const normalized = normalizeAccountV2Error(error, 'verify_confirm')
        setState({
          message: normalized.message,
          mode: 'confirm_error',
          title: normalized.title,
        })
      }
    }

    async function loadSession(rawReturn: string | null) {
      try {
        const session = await client.getSession({ suppressSessionExpiryNotification: true })
        if (cancelled || !mountedRef.current) {
          return
        }
        activateSessionScope(session.accountId)
        if (session.emailVerified) {
          const resolvedReturnPath = await resolveAuthorizedReturnForActiveSession(
            client,
            rawReturn,
          )
          if (cancelled || !mountedRef.current) {
            return
          }
          setState({ mode: 'already_verified_session', resolvedReturnPath, session })
        } else {
          setState({ mode: 'unverified_session', session })
        }
      } catch (error) {
        if (cancelled || !mountedRef.current) {
          return
        }
        if (isSessionExpiredError(error)) {
          clearSessionBoundary()
          setState({ mode: 'session_required' })
          return
        }
        const normalized = normalizeAccountV2Error(error, 'session')
        setState({ message: normalized.message, mode: 'session_error', title: normalized.title })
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
          message: t('confirmError.queryRejectedMessage'),
          mode: 'confirm_error',
          title: t('confirmError.queryRejectedTitle'),
        })
        return
      }
      if (token) {
        await confirmToken(token, rawReturn)
        pendingUrlTokenRef.current = null
      } else {
        await loadSession(rawReturn)
      }
    }

    void run()
    return () => {
      cancelled = true
      flowGenerationRef.current += 1
    }
  }, [
    activateSessionScope,
    clearSessionBoundary,
    client,
    hashRevision,
    initialReturnTo,
    initialToken,
    queryClient,
    t,
  ])

  function navigateTo(destination: string) {
    if (onNavigate) {
      onNavigate(destination)
    } else {
      router.push(destination)
    }
  }

  async function handleResendError(error: unknown, requestFlowGen: number) {
    if (!mountedRef.current || flowGenerationRef.current !== requestFlowGen) {
      return
    }
    const normalized = normalizeAccountV2Error(error, 'verify_resend')
    if (isSessionExpiredError(error) || normalized.status === 401) {
      clearSessionBoundary()
      setState({ mode: 'session_required' })
      setLiveMessage(normalized.message)
      return
    }
    if (normalized.code === 'email_already_verified') {
      void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_ROOT_KEY })
      const resolvedReturnPath = await resolveAuthorizedReturnForActiveSession(
        client,
        returnCandidate,
      )
      if (!mountedRef.current || flowGenerationRef.current !== requestFlowGen) {
        return
      }
      setState(prev =>
        prev.mode === 'unverified_session'
          ? {
              mode: 'already_verified_session',
              resolvedReturnPath,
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
  }

  async function handleResendVerification() {
    if (resending || cooldownSeconds > 0) {
      return
    }
    const requestFlowGen = flowGenerationRef.current
    setResending(true)
    setResendError(null)
    setResendSuccess(null)
    setLiveMessage(t('unverified.liveResending'))

    const safeReturn = resolveSafeReturnPath(returnCandidate)
    try {
      await client.resendEmailVerification({
        ...(returnCandidate ? { returnTo: safeReturn.path } : {}),
      })
      if (!mountedRef.current || flowGenerationRef.current !== requestFlowGen) {
        return
      }
      const successMessage = t('unverified.resendSuccess')
      setResendSuccess(successMessage)
      setLiveMessage(successMessage)
      setCooldownSeconds(RESEND_DEFAULT_COOLDOWN_SECONDS)
    } catch (error) {
      if (mountedRef.current && flowGenerationRef.current === requestFlowGen) {
        await handleResendError(error, requestFlowGen)
      }
    } finally {
      if (mountedRef.current && flowGenerationRef.current === requestFlowGen) {
        setResending(false)
      }
    }
  }

  const safePreview = resolveSafeReturnPath(returnCandidate, { allowPrivate: false })
  const briefTarget = parseBriefReturnPath(safePreview.path)
  const backHref = briefTarget ? safePreview.path : DASHBOARD_PATH
  const backLabel = briefTarget ? t('backToBrief') : t('backToDashboard')

  return (
    <AccountShell liveMessage={liveMessage} routeLabel={t('routeLabel')} surface="public">
      <div className="mx-auto flex w-full max-w-[440px] flex-col gap-4">
        {state.mode === 'unverified_session' || state.mode === 'already_verified_session' ? (
          <div>
            <Link className={ACCOUNT_BACK_LINK_CLASS} href={backHref}>
              <ArrowLeft aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              <span>{backLabel}</span>
            </Link>
          </div>
        ) : null}

        <Card padding="md">
          <section aria-labelledby="verify-heading">
            <VerificationCardBody
              cooldownSeconds={cooldownSeconds}
              headingRef={headingRef}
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
        </Card>
      </div>
    </AccountShell>
  )
}

export function EmailVerificationView(props: EmailVerificationViewProps) {
  return (
    <FeatureMessagesProvider messages={accountAuthMessages}>
      <EmailVerificationViewContent {...props} />
    </FeatureMessagesProvider>
  )
}

export function EmailVerificationRouteClient() {
  const searchParams = useSearchParams()
  return <EmailVerificationView initialReturnTo={searchParams.get('returnTo')} />
}
