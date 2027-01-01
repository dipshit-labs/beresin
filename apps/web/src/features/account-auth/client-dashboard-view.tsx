'use client'

import type { AccountV2Transport } from '@/lib/api/account-v2'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { cn } from 'cn'
import { ArrowRight, CheckCircle2, FileText, LogOut, Mail, ShieldAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Skeleton,
  SkeletonCard,
} from '@/components/ui'
import { accountAuthMessages } from '@/features/account/messages/auth.id'
import { isSessionExpiredError } from '@/lib/api'
import { normalizeAccountV2Error } from '@/lib/api/account-v2'
import {
  ANONYMOUS_SESSION_SCOPE,
  createSessionScopedKey,
  FeatureMessagesProvider,
  useSessionBoundary,
} from '@/providers'

import { buildAuthPath, DASHBOARD_PATH } from './account-return'
import { AccountShell } from './account-shell'
import {
  ACCOUNT_HEADING_CLASS,
  ACCOUNT_OUTLINE_LINK_CLASS,
  ACCOUNT_PRIMARY_LINK_CLASS,
  accountBadgeClass,
} from './account-ui'
import {
  beginAccountAuthIntent,
  isLatestAccountAuthIntent,
  recordCommittedSessionMutation,
  runSerializedSessionAuthMutation,
  useAccountV2Client,
} from './use-account-v2-client'

export interface ClientDashboardViewProps {
  readonly api?: AccountV2Transport
  readonly initialFallback?: boolean
  readonly onNavigate?: (destination: string) => void
}

function ClientDashboardViewContent({
  api,
  initialFallback = false,
  onNavigate,
}: ClientDashboardViewProps) {
  const t = useTranslations('accountAuth.dashboard')
  const client = useAccountV2Client(api)
  const queryClient = useQueryClient()
  const { activateSessionScope, clearSessionBoundary, sessionScope } = useSessionBoundary()
  const router = useRouter()

  const [sessionEnded, setSessionEnded] = useState(false)
  const [signOutDialogOpen, setSignOutDialogOpen] = useState(false)
  const [signOutError, setSignOutError] = useState<{
    readonly message: string
    readonly title: string
  } | null>(null)
  const [liveMessage, setLiveMessage] = useState('')

  const expiredHeadingRef = useRef<HTMLHeadingElement>(null)
  const mountedRef = useRef(true)
  const wasExpiredRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const sessionQueryKey = createSessionScopedKey(sessionScope, 'account-session')
  const sessionQuery = useQuery({
    enabled: !sessionEnded,
    queryKey: sessionQueryKey,
    retry: false,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      try {
        return await client.getSession({
          signal,
          suppressSessionExpiryNotification: true,
        })
      } catch (error) {
        if (isSessionExpiredError(error)) {
          setSessionEnded(true)
          if (sessionScope !== ANONYMOUS_SESSION_SCOPE) {
            clearSessionBoundary()
          }
          setLiveMessage(t('expired.liveMessage'))
        }
        throw error
      }
    },
  })

  useEffect(() => {
    const resolvedSession = sessionQuery.data
    if (resolvedSession && resolvedSession.accountId !== sessionScope) {
      activateSessionScope(resolvedSession.accountId)
      queryClient.setQueryData(
        createSessionScopedKey(resolvedSession.accountId, 'account-session'),
        resolvedSession,
      )
    }
  }, [activateSessionScope, queryClient, sessionQuery.data, sessionScope])

  const sessionExpired =
    sessionEnded || (sessionQuery.isError && isSessionExpiredError(sessionQuery.error))

  useEffect(() => {
    if (sessionExpired && !wasExpiredRef.current) {
      expiredHeadingRef.current?.focus()
    }
    wasExpiredRef.current = sessionExpired
  }, [sessionExpired])

  function navigateTo(destination: string) {
    if (onNavigate) {
      onNavigate(destination)
    } else {
      router.push(destination)
    }
  }

  const signOutMutation = useMutation({
    mutationFn: () =>
      runSerializedSessionAuthMutation(async () => {
        try {
          await client.signOut()
          recordCommittedSessionMutation()
          clearSessionBoundary()
        } catch (error) {
          const normalized = normalizeAccountV2Error(error, 'sign_out')
          if (isSessionExpiredError(error) || normalized.status === 401) {
            recordCommittedSessionMutation()
            clearSessionBoundary()
          }
          throw error
        }
      }),
    onError: (error, _variables, context) => {
      if (!context || !mountedRef.current || !isLatestAccountAuthIntent(context.intentId)) {
        return
      }
      const normalized = normalizeAccountV2Error(error, 'sign_out')
      if (isSessionExpiredError(error) || normalized.status === 401) {
        setSignOutDialogOpen(false)
        setSessionEnded(true)
        navigateTo(buildAuthPath({ reason: 'session_expired' }))
        return
      }
      setSignOutDialogOpen(false)
      setSignOutError({
        message: normalized.message,
        title: normalized.title,
      })
    },
    onMutate: () => {
      const intentId = beginAccountAuthIntent()
      setSignOutError(null)
      setLiveMessage(t('signOutDialog.liveEnding'))
      return { intentId }
    },
    onSuccess: (_data, _variables, context) => {
      if (!context || !mountedRef.current || !isLatestAccountAuthIntent(context.intentId)) {
        return
      }
      setSignOutDialogOpen(false)
      setSessionEnded(true)
      setLiveMessage(t('signOutDialog.liveEnded'))
      navigateTo(buildAuthPath({ reason: 'signed_out' }))
    },
  })

  if (sessionExpired) {
    return (
      <AccountShell liveMessage={liveMessage} routeLabel={t('expired.routeLabel')} surface="public">
        <div className="mx-auto w-full max-w-[440px]">
          <Card padding="md">
            <section aria-labelledby="expired-heading" className="flex flex-col gap-4">
              <span className={accountBadgeClass('danger')}>
                <ShieldAlert aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
                <span>{t('expired.badge')}</span>
              </span>

              <div className="space-y-1.5">
                <h1
                  ref={expiredHeadingRef}
                  className={ACCOUNT_HEADING_CLASS}
                  id="expired-heading"
                  tabIndex={-1}
                >
                  {t('expired.heading')}
                </h1>
                <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
                  {t('expired.description')}
                </p>
              </div>

              <div className="flex flex-col gap-2.5 pt-1">
                <Link
                  className={cn(ACCOUNT_PRIMARY_LINK_CLASS, 'w-full')}
                  href={buildAuthPath({
                    reason: 'session_expired',
                    returnTo: DASHBOARD_PATH,
                  })}
                >
                  {t('actions.signInAgain')}
                </Link>
                <Link className={cn(ACCOUNT_OUTLINE_LINK_CLASS, 'w-full')} href="/">
                  {t('actions.backHome')}
                </Link>
              </div>
            </section>
          </Card>
        </div>
      </AccountShell>
    )
  }

  if (sessionQuery.isPending) {
    return (
      <AccountShell liveMessage={liveMessage} routeLabel={t('routeLabel')} surface="work">
        <div
          aria-busy="true"
          className="mx-auto flex w-full max-w-[1120px] flex-col gap-5"
          role="status"
        >
          <div className="space-y-1.5">
            <h1 className={ACCOUNT_HEADING_CLASS} tabIndex={-1}>
              {t('loading.heading')}
            </h1>
            <p className="text-ink-secondary text-sm">{t('loading.description')}</p>
          </div>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <SkeletonCard />
            </div>
            <div className="lg:col-span-4">
              <Skeleton className="h-36 w-full rounded-xl" />
            </div>
          </div>
        </div>
      </AccountShell>
    )
  }

  if (sessionQuery.isError || !sessionQuery.data) {
    const normalized = normalizeAccountV2Error(sessionQuery.error, 'session')
    return (
      <AccountShell liveMessage={liveMessage} routeLabel={t('routeLabel')} surface="work">
        <div className="mx-auto w-full max-w-[480px]">
          <ErrorState
            description={normalized.message}
            retryLabel={t('actions.retry')}
            title={normalized.title}
            onRetry={() => void sessionQuery.refetch()}
          />
        </div>
      </AccountShell>
    )
  }

  const session = sessionQuery.data
  const hasWorkspace = Boolean(session.workspaceId)

  return (
    <AccountShell
      liveMessage={liveMessage}
      routeLabel={t('routeLabel')}
      surface="work"
      headerRight={
        <>
          {hasWorkspace ? (
            <Link
              className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-hover focus-visible:outline-ring-focus inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap no-underline shadow-xs transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 sm:text-sm"
              href="/workspace/inbox"
            >
              <span>{t('actions.openWorkspace')}</span>
              <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            </Link>
          ) : null}
          <Button
            size="sm"
            type="button"
            variant="outline"
            onClick={() => setSignOutDialogOpen(true)}
            leftIcon={
              <LogOut aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            }
          >
            {t('actions.signOut')}
          </Button>
        </>
      }
    >
      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h1
              className="font-display text-ink-primary text-[1.75rem] leading-[1.15] font-bold tracking-[-0.025em] text-balance focus:outline-none"
              id="dashboard-heading"
              tabIndex={-1}
            >
              {t('heading')}
            </h1>
            <p className="text-ink-secondary text-sm">{t('subtitle')}</p>
          </div>
          <Link className={ACCOUNT_PRIMARY_LINK_CLASS} href="/">
            {t('actions.backHome')}
          </Link>
        </div>

        {initialFallback ? <Alert description={t('fallbackNotice')} variant="info" /> : null}

        {signOutError ? (
          <Alert description={signOutError.message} title={signOutError.title} variant="danger" />
        ) : null}

        {!session.emailVerified ? (
          <Alert
            description={t('unverifiedBanner.description')}
            role="status"
            title={t('unverifiedBanner.title')}
            variant="warning"
            action={
              <Link
                className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex min-h-9 items-center justify-center rounded-lg border border-transparent px-3.5 py-1.5 text-sm font-medium no-underline shadow-xs transition-colors focus-visible:outline-3 focus-visible:outline-offset-2"
                href="/auth/email-verification"
              >
                {t('actions.verifyEmail')}
              </Link>
            }
          />
        ) : null}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <Card className="lg:col-span-8" padding="md">
            <section aria-labelledby="commissions-heading">
              <div className="border-border-subtle flex items-center justify-between gap-2 border-b pb-3">
                <h2
                  className="font-display text-ink-primary text-base leading-snug font-bold tracking-[-0.02em]"
                  id="commissions-heading"
                >
                  {t('commissions.heading')}
                </h2>
                <span className="text-ink-muted text-xs tabular-nums">
                  {t('commissions.activeCount', { count: 0 })}
                </span>
              </div>
              <EmptyState
                className="border-0 bg-transparent px-2 py-6 shadow-none"
                description={t('commissions.emptyDescription')}
                title={t('commissions.emptyTitle')}
                icon={
                  <FileText aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
                }
              />
            </section>
          </Card>

          <Card className="flex flex-col gap-3 lg:col-span-4" padding="md">
            <aside className="flex flex-col gap-3">
              <h2 className="font-display text-ink-primary text-base leading-snug font-bold tracking-[-0.02em]">
                {t('accountStatus.heading')}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {session.emailVerified ? (
                  <span className={accountBadgeClass('success')}>
                    <CheckCircle2
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                      strokeWidth={2}
                    />
                    <span>{t('accountStatus.verifiedBadge')}</span>
                  </span>
                ) : (
                  <span className={accountBadgeClass('warning')}>
                    <Mail aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
                    <span>{t('accountStatus.unverifiedBadge')}</span>
                  </span>
                )}
              </div>
              <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
                {hasWorkspace
                  ? t('accountStatus.workspaceNote')
                  : t('accountStatus.clientOnlyNote')}
              </p>
            </aside>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        cancelLabel={t('signOutDialog.cancel')}
        confirmLabel={t('signOutDialog.confirm')}
        confirmVariant="danger"
        description={t('signOutDialog.description')}
        details={<p className="text-sm leading-relaxed">{t('signOutDialog.details')}</p>}
        loading={signOutMutation.isPending}
        open={signOutDialogOpen}
        title={t('signOutDialog.title')}
        onClose={() => setSignOutDialogOpen(false)}
        onConfirm={() => {
          if (!signOutMutation.isPending) {
            signOutMutation.mutate()
          }
        }}
      />
    </AccountShell>
  )
}

export function ClientDashboardView(props: ClientDashboardViewProps) {
  return (
    <FeatureMessagesProvider messages={accountAuthMessages}>
      <ClientDashboardViewContent {...props} />
    </FeatureMessagesProvider>
  )
}

export function ClientDashboardRouteClient() {
  const searchParams = useSearchParams()
  return <ClientDashboardView initialFallback={searchParams.get('fallback') === '1'} />
}
