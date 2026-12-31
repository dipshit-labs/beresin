'use client'

import type { FormEvent } from 'react'

import { useForm } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { parseAsStringLiteral, useQueryState } from 'nuqs'
import { Suspense, useMemo, useRef, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  TextInput,
  useToast,
} from '@/components/ui'
import { accountFeedbackMessages } from '@/features/account/messages/feedback.id'
import { serviceFeedbackMessages } from '@/features/service-authoring/messages/feedback.id'
import { createHttpV2Transport } from '@/lib/api/http-v2-transport'
import { classifyHttpV2Problem } from '@/lib/api/v2-problem'
import {
  ANONYMOUS_SESSION_SCOPE,
  createSessionScopedKey,
  FeatureMessagesProvider,
  useSessionBoundary,
} from '@/providers'

const PREVIEW_FLOWS = ['account', 'service'] as const
type PreviewFlow = (typeof PREVIEW_FLOWS)[number]

const ACCOUNT_OUTCOMES = [
  'sign_in_200',
  'network_503',
  'registration_disabled_503',
  'session_expired_401',
] as const
type AccountOutcome = (typeof ACCOUNT_OUTCOMES)[number]

const SERVICE_OUTCOMES = [
  'save_200',
  'revision_conflict_409',
  'slug_conflict_409',
  'network_503',
] as const
type ServiceOutcome = (typeof SERVICE_OUTCOMES)[number]

const CURRENCY_OPTIONS = [
  { label: 'IDR (Rupiah)', value: 'IDR' },
  { label: 'USD (Dolar AS)', value: 'USD' },
] as const

const ACCOUNT_OUTCOME_OPTIONS = [
  { label: 'Masuk sesi berhasil (200)', value: 'sign_in_200' },
  { label: 'Gangguan sementara (503, dapat dipulihkan)', value: 'network_503' },
  {
    label: 'Pendaftaran publik ditutup (503 registration_disabled)',
    value: 'registration_disabled_503',
  },
  { label: 'Sesi kedaluwarsa (401, bersihkan cache sesi)', value: 'session_expired_401' },
] as const

const SERVICE_OUTCOME_OPTIONS = [
  { label: 'Simpan layanan berhasil (200)', value: 'save_200' },
  {
    label: 'Konflik revisi layanan (409 service_revision_conflict)',
    value: 'revision_conflict_409',
  },
  { label: 'Konflik slug layanan (409 service_slug_conflict)', value: 'slug_conflict_409' },
  { label: 'Gangguan sementara (503, dapat dipulihkan)', value: 'network_503' },
] as const

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+\.[^\s@]+$/
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

interface ControlledAccountAuthResponse {
  readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
  readonly session: {
    readonly accountId: string
    readonly emailVerified: boolean
    readonly workspaceId?: string
  }
  readonly sessionExpiresAt: string
}

interface ControlledServiceSaveResponse {
  readonly basePrice: { readonly amount: number; readonly currency: string }
  readonly name: string
  readonly serviceId: string
  readonly serviceRevision: number
  readonly slug: string
}

interface SubmissionFeedback {
  readonly detail: string
  readonly isRecoverable: boolean
  readonly title: string
  readonly variant: 'danger' | 'success' | 'warning'
}

function formatPriceByCurrency(amount: number, currency: string): string {
  if (currency === 'IDR') {
    return `Rp${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(amount)}`
  }
  return new Intl.NumberFormat('id-ID', {
    currency,
    maximumFractionDigits: 0,
    style: 'currency',
  }).format(amount)
}

function firstErrorString(errors: readonly unknown[]): string | undefined {
  const first = errors.find(item => typeof item === 'string' && item.length > 0)
  return typeof first === 'string' ? first : undefined
}

function createJsonResponse(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/json',
      vary: 'Cookie',
    },
  })
}

function createProblemJsonResponse(
  status: number,
  code: string,
  title: string,
  detail?: string,
  errors?: readonly { readonly message: string; readonly pointer: string }[],
): Response {
  return new Response(
    JSON.stringify({
      type: 'about:blank',
      code,
      ...(detail ? { detail } : {}),
      ...(errors ? { errors } : {}),
      status,
      title,
    }),
    {
      status,
      headers: {
        'cache-control': 'no-store',
        'content-type': 'application/problem+json',
        vary: 'Cookie',
      },
    },
  )
}

function createControlledAccountFetch(outcome: AccountOutcome): typeof fetch {
  return async () => {
    if (outcome === 'network_503') {
      return createProblemJsonResponse(
        503,
        'upstream_unavailable',
        'Service Unavailable',
        'Server Beresin tidak dapat dijangkau.',
      )
    }

    if (outcome === 'registration_disabled_503') {
      return createProblemJsonResponse(
        503,
        'registration_disabled',
        'Service Unavailable',
        'Public password registration is disabled.',
      )
    }

    if (outcome === 'session_expired_401') {
      return createProblemJsonResponse(401, 'unauthorized', 'Unauthorized')
    }

    const payload: ControlledAccountAuthResponse = {
      returnTo: { fallbackApplied: false, path: '/workspace/inbox' },
      sessionExpiresAt: '2027-01-05T00:00:00Z',
      session: {
        accountId: '20000000-0000-4000-8000-000000000002',
        emailVerified: true,
        workspaceId: '20000000-0000-4000-8000-000000000003',
      },
    }
    return createJsonResponse(payload, 200)
  }
}

function createControlledServiceFetch(
  outcome: ServiceOutcome,
  draft: {
    readonly name: string
    readonly basePrice: number
    readonly currency: string
    readonly slug: string
  },
): typeof fetch {
  return async () => {
    if (outcome === 'network_503') {
      return createProblemJsonResponse(
        503,
        'upstream_unavailable',
        'Service Unavailable',
        'Server Beresin tidak dapat dijangkau.',
      )
    }

    if (outcome === 'revision_conflict_409') {
      return createProblemJsonResponse(
        409,
        'service_revision_conflict',
        'Conflict',
        'Expected service revision does not match the latest revision.',
      )
    }

    if (outcome === 'slug_conflict_409') {
      return createProblemJsonResponse(409, 'service_slug_conflict', 'Conflict', undefined, [
        {
          message: 'Slug ini sudah dipakai layanan lain di ruang kerja ini.',
          pointer: '/slug',
        },
      ])
    }

    const payload: ControlledServiceSaveResponse = {
      name: draft.name,
      basePrice: { amount: draft.basePrice, currency: draft.currency },
      serviceId: '01950f42-0000-7000-8000-000000000100',
      serviceRevision: 2,
      slug: draft.slug,
    }
    return createJsonResponse(payload, 200)
  }
}

function AccountFeedbackPanel() {
  const t = useTranslations('accountFeedback')
  const tCommon = useTranslations('common')
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const { activateSessionScope, clearSessionBoundary, lastExpiryEvent, sessionScope } =
    useSessionBoundary()

  const [outcome, setOutcome] = useState<AccountOutcome>('network_503')
  const [feedback, setFeedback] = useState<SubmissionFeedback | null>(null)
  const [statusAnnouncement, setStatusAnnouncement] = useState('')
  const emailRef = useRef<HTMLInputElement>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)

  const sessionQueryKey = useMemo(
    () => createSessionScopedKey(sessionScope, 'account', 'session-preview'),
    [sessionScope],
  )

  const sessionSummaryQuery = useQuery({
    enabled: sessionScope !== ANONYMOUS_SESSION_SCOPE,
    queryKey: sessionQueryKey,
    queryFn: async () => ({
      accountId: sessionScope,
      emailVerified: true,
    }),
  })

  const accountMutation = useMutation({
    mutationFn: async (input: {
      readonly email: string
      readonly note: string
      readonly selectedOutcome: AccountOutcome
    }) => {
      const transport = createHttpV2Transport({
        fetchImpl: createControlledAccountFetch(input.selectedOutcome),
        onSessionExpired: event => {
          clearSessionBoundary(event)
        },
      })

      if (input.selectedOutcome === 'registration_disabled_503') {
        return transport.post<ControlledAccountAuthResponse>('/accounts', {
          email: input.email,
        })
      }

      if (input.selectedOutcome === 'session_expired_401') {
        return transport.get<ControlledAccountAuthResponse>('/session')
      }

      return transport.post<ControlledAccountAuthResponse>(
        '/session/password',
        { email: input.email, returnTo: '/workspace/inbox' },
        { suppressSessionExpiryNotification: true },
      )
    },
    onError: error => {
      const problem = classifyHttpV2Problem(error)
      setStatusAnnouncement('')

      if (problem.category === 'registration_disabled') {
        setFeedback({
          detail: t('problems.registrationDisabledDetail'),
          isRecoverable: false,
          title: t('problems.registrationDisabledTitle'),
          variant: 'warning',
        })
        return
      }

      if (problem.category === 'session_expired') {
        setFeedback({
          detail: t('problems.sessionExpiredDetail'),
          isRecoverable: true,
          title: t('problems.sessionExpiredTitle'),
          variant: 'danger',
        })
        return
      }

      if (problem.category === 'credentials') {
        setFeedback({
          detail: t('problems.invalidCredentialsDetail'),
          isRecoverable: true,
          title: t('problems.invalidCredentialsTitle'),
          variant: 'danger',
        })
        return
      }

      setFeedback({
        detail: t('problems.networkRecoverableDetail'),
        isRecoverable: true,
        title: t('problems.networkRecoverableTitle'),
        variant: 'danger',
      })
    },
    onSuccess: result => {
      activateSessionScope(result.session.accountId)
      queryClient.setQueryData(
        createSessionScopedKey(result.session.accountId, 'account', 'session-preview'),
        result.session,
      )
      const detail = t('success.description', {
        accountId: result.session.accountId,
        returnPath: result.returnTo.path,
      })
      setFeedback({
        detail,
        isRecoverable: false,
        title: t('success.title'),
        variant: 'success',
      })
      setStatusAnnouncement(`${t('success.title')}. ${detail}`)
      toast({
        description: detail,
        title: t('success.title'),
        variant: 'success',
      })
    },
  })

  const form = useForm({
    defaultValues: {
      email: 'nala@studio-visual.id',
      note: 'Poster Konser A3, 300 DPI, kirim draf sketsa awal sebelum final.',
    },
    onSubmit: async ({ value }) => {
      accountMutation.mutate({
        email: value.email.trim(),
        note: value.note.trim(),
        selectedOutcome: outcome,
      })
    },
    onSubmitInvalid: ({ formApi }) => {
      setFeedback(null)
      setStatusAnnouncement('')
      if (firstErrorString(formApi.getFieldMeta('email')?.errors ?? [])) {
        emailRef.current?.focus()
        return
      }
      if (firstErrorString(formApi.getFieldMeta('note')?.errors ?? [])) {
        noteRef.current?.focus()
      }
    },
  })

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void form.handleSubmit()
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div aria-atomic="true" aria-live="polite" className="sr-only" role="status">
          {statusAnnouncement}
        </div>

        <div className="border-border-subtle bg-surface-subtle/60 rounded-xl border p-3 text-sm">
          {sessionScope !== ANONYMOUS_SESSION_SCOPE && sessionSummaryQuery.data ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-ink-primary">
                {t('sessionSummary.active', {
                  accountId: sessionSummaryQuery.data.accountId,
                  status: sessionSummaryQuery.data.emailVerified
                    ? t('sessionSummary.verified')
                    : t('sessionSummary.unverified'),
                })}
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  clearSessionBoundary()
                  setFeedback(null)
                  setStatusAnnouncement('')
                }}
              >
                {t('actions.clearSession')}
              </Button>
            </div>
          ) : (
            <p className="text-ink-secondary">
              {lastExpiryEvent ? t('sessionSummary.cacheCleared') : t('sessionSummary.anonymous')}
            </p>
          )}
        </div>

        <form noValidate className="space-y-4" onSubmit={handleSubmit}>
          <Select
            hint="Simulasi terkendali memakai contoh kontrak HTTP v2."
            label="Skenario pratinjau terkendali"
            name="accountOutcome"
            options={ACCOUNT_OUTCOME_OPTIONS}
            value={outcome}
            onValueChange={nextValue => {
              if (nextValue && ACCOUNT_OUTCOMES.includes(nextValue as AccountOutcome)) {
                setOutcome(nextValue as AccountOutcome)
                setFeedback(null)
                setStatusAnnouncement('')
              }
            }}
          />

          <form.Field
            name="email"
            validators={{
              onSubmit: ({ value }) => {
                const trimmed = value.trim()
                if (!trimmed) {
                  return t('validation.emailRequired')
                }
                if (!EMAIL_PATTERN.test(trimmed)) {
                  return t('validation.emailInvalid')
                }
                return undefined
              },
            }}
          >
            {field => (
              <TextInput
                ref={emailRef}
                required
                autoComplete="email"
                error={firstErrorString(field.state.meta.errors)}
                hint={t('fields.emailHint')}
                label={t('fields.emailLabel')}
                name={field.name}
                placeholder={t('fields.emailPlaceholder')}
                type="email"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={event => {
                  field.handleChange(event.target.value)
                }}
              />
            )}
          </form.Field>

          <form.Field
            name="note"
            validators={{
              onSubmit: ({ value }) => (!value.trim() ? t('validation.noteRequired') : undefined),
            }}
          >
            {field => (
              <Textarea
                ref={noteRef}
                required
                error={firstErrorString(field.state.meta.errors)}
                hint={t('fields.noteHint')}
                label={t('fields.noteLabel')}
                name={field.name}
                placeholder={t('fields.notePlaceholder')}
                rows={3}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={event => {
                  field.handleChange(event.target.value)
                }}
              />
            )}
          </form.Field>

          {feedback ? (
            <Alert
              description={feedback.detail}
              role={feedback.variant === 'success' ? 'region' : 'alert'}
              title={feedback.title}
              variant={feedback.variant}
              action={
                feedback.isRecoverable ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void form.handleSubmit()
                    }}
                  >
                    {t('actions.retry')}
                  </Button>
                ) : undefined
              }
            />
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button loading={accountMutation.isPending} type="submit" variant="primary">
              {t('actions.submit')}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                form.reset()
                setFeedback(null)
                setStatusAnnouncement('')
              }}
            >
              {tCommon('actions.reset')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

function ServiceFeedbackPanel() {
  const t = useTranslations('serviceFeedback')
  const tCommon = useTranslations('common')
  const { toast } = useToast()
  const { clearSessionBoundary } = useSessionBoundary()

  const [outcome, setOutcome] = useState<ServiceOutcome>('revision_conflict_409')
  const [feedback, setFeedback] = useState<SubmissionFeedback | null>(null)
  const [statusAnnouncement, setStatusAnnouncement] = useState('')

  const nameRef = useRef<HTMLInputElement>(null)
  const slugRef = useRef<HTMLInputElement>(null)
  const basePriceRef = useRef<HTMLInputElement>(null)
  const turnaroundRef = useRef<HTMLInputElement>(null)

  const serviceMutation = useMutation({
    mutationFn: async (input: {
      readonly name: string
      readonly basePrice: number
      readonly currency: string
      readonly selectedOutcome: ServiceOutcome
      readonly slug: string
      readonly turnaroundDays: number
    }) => {
      const transport = createHttpV2Transport({
        fetchImpl: createControlledServiceFetch(input.selectedOutcome, {
          name: input.name,
          basePrice: input.basePrice,
          currency: input.currency,
          slug: input.slug,
        }),
        onSessionExpired: event => {
          clearSessionBoundary(event)
        },
      })

      return transport.patch<ControlledServiceSaveResponse>(
        '/workspace/services/01950f42-0000-7000-8000-000000000100',
        {
          name: input.name,
          baseEstimatedTurnaroundWorkingDays: input.turnaroundDays,
          basePrice: { amount: input.basePrice, currency: input.currency },
          expectedServiceRevision: 1,
          slug: input.slug,
        },
        { idempotencyKey: '54A08B7D-2E82-4D65-B625-8D63AE309512' },
      )
    },
  })

  const form = useForm({
    defaultValues: {
      name: 'Poster Konser A3, 300 DPI',
      basePrice: '450000',
      currency: 'IDR',
      slug: 'poster-konser-a3',
      turnaroundDays: '5',
    },
    onSubmit: async ({ formApi, value }) => {
      try {
        const result = await serviceMutation.mutateAsync({
          name: value.name.trim(),
          basePrice: Number(value.basePrice),
          currency: value.currency,
          selectedOutcome: outcome,
          slug: value.slug.trim(),
          turnaroundDays: Number(value.turnaroundDays),
        })
        const formattedPrice = formatPriceByCurrency(
          result.basePrice.amount,
          result.basePrice.currency,
        )
        const detail = t('success.description', {
          formattedPrice,
          revision: result.serviceRevision,
          serviceName: result.name,
        })
        setFeedback({
          detail,
          isRecoverable: false,
          title: t('success.title'),
          variant: 'success',
        })
        setStatusAnnouncement(`${t('success.title')}. ${detail}`)
        toast({
          description: detail,
          title: t('success.title'),
          variant: 'success',
        })
      } catch (error) {
        const problem = classifyHttpV2Problem(error)
        setStatusAnnouncement('')

        if (problem.category === 'conflict' && problem.conflictKind === 'revision') {
          setFeedback({
            detail: t('problems.revisionConflictDetail'),
            isRecoverable: true,
            title: t('problems.revisionConflictTitle'),
            variant: 'warning',
          })
          return
        }

        if (problem.category === 'conflict' && problem.conflictKind === 'slug') {
          const slugError = problem.fieldErrors.slug ?? t('problems.slugConflictField')
          formApi.setFieldMeta('slug', prev => ({
            ...prev,
            errorMap: { ...prev.errorMap, onSubmit: slugError },
          }))
          setFeedback({
            detail: t('problems.slugConflictDetail'),
            isRecoverable: true,
            title: t('problems.slugConflictTitle'),
            variant: 'danger',
          })
          slugRef.current?.focus()
          return
        }

        if (problem.category === 'validation' && problem.code === 'currency_mismatch') {
          setFeedback({
            detail: t('problems.currencyMismatchDetail'),
            isRecoverable: true,
            title: t('problems.currencyMismatchTitle'),
            variant: 'danger',
          })
          return
        }

        setFeedback({
          detail: t('problems.networkRecoverableDetail'),
          isRecoverable: true,
          title: t('problems.networkRecoverableTitle'),
          variant: 'danger',
        })
      }
    },
    onSubmitInvalid: ({ formApi }) => {
      setFeedback(null)
      setStatusAnnouncement('')
      const orderedTargets: readonly [
        'name' | 'slug' | 'basePrice' | 'turnaroundDays',
        HTMLElement | null,
      ][] = [
        ['name', nameRef.current],
        ['slug', slugRef.current],
        ['basePrice', basePriceRef.current],
        ['turnaroundDays', turnaroundRef.current],
      ]
      for (const [key, element] of orderedTargets) {
        if (firstErrorString(formApi.getFieldMeta(key)?.errors ?? [])) {
          element?.focus()
          return
        }
      }
    },
  })

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void form.handleSubmit()
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div aria-atomic="true" aria-live="polite" className="sr-only" role="status">
          {statusAnnouncement}
        </div>

        <form noValidate className="space-y-4" onSubmit={handleSubmit}>
          <Select
            hint="Simulasi terkendali memakai contoh kontrak HTTP v2 layanan."
            label="Skenario pratinjau terkendali"
            name="serviceOutcome"
            options={SERVICE_OUTCOME_OPTIONS}
            value={outcome}
            onValueChange={nextValue => {
              if (nextValue && SERVICE_OUTCOMES.includes(nextValue as ServiceOutcome)) {
                setOutcome(nextValue as ServiceOutcome)
                setFeedback(null)
                setStatusAnnouncement('')
              }
            }}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <form.Field
              name="name"
              validators={{
                onSubmit: ({ value }) =>
                  value.trim().length < 3 ? t('validation.nameRequired') : undefined,
              }}
            >
              {field => (
                <TextInput
                  ref={nameRef}
                  required
                  error={firstErrorString(field.state.meta.errors)}
                  hint={t('fields.nameHint')}
                  label={t('fields.nameLabel')}
                  name={field.name}
                  placeholder={t('fields.namePlaceholder')}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={event => {
                    field.handleChange(event.target.value)
                  }}
                />
              )}
            </form.Field>

            <form.Field
              name="slug"
              validators={{
                onSubmit: ({ value }) => {
                  const trimmed = value.trim()
                  if (!trimmed) {
                    return t('validation.slugRequired')
                  }
                  if (!SLUG_PATTERN.test(trimmed)) {
                    return t('validation.slugInvalid')
                  }
                  return undefined
                },
              }}
            >
              {field => (
                <TextInput
                  ref={slugRef}
                  required
                  error={firstErrorString(field.state.meta.errors)}
                  hint={t('fields.slugHint')}
                  label={t('fields.slugLabel')}
                  name={field.name}
                  placeholder={t('fields.slugPlaceholder')}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={event => {
                    field.handleChange(event.target.value)
                  }}
                />
              )}
            </form.Field>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <form.Field name="currency">
              {currencyField => (
                <Select
                  hint={t('fields.currencyHint')}
                  label={t('fields.currencyLabel')}
                  name={currencyField.name}
                  options={CURRENCY_OPTIONS}
                  value={currencyField.state.value}
                  onValueChange={nextValue => {
                    if (nextValue) {
                      currencyField.handleChange(nextValue)
                    }
                  }}
                />
              )}
            </form.Field>

            <form.Subscribe selector={state => state.values.currency}>
              {selectedCurrency => (
                <form.Field
                  name="basePrice"
                  validators={{
                    onSubmit: ({ value }) => {
                      const parsed = Number(value)
                      if (
                        !value.trim() ||
                        !Number.isFinite(parsed) ||
                        !Number.isInteger(parsed) ||
                        parsed <= 0
                      ) {
                        return t('validation.basePriceInvalid')
                      }
                      return undefined
                    },
                  }}
                >
                  {field => (
                    <TextInput
                      ref={basePriceRef}
                      required
                      className="tabular-nums"
                      error={firstErrorString(field.state.meta.errors)}
                      hint={t('fields.basePriceHint')}
                      inputMode="numeric"
                      label={t('fields.basePriceLabel')}
                      name={field.name}
                      placeholder={t('fields.basePricePlaceholder')}
                      prefix={selectedCurrency === 'USD' ? '$' : 'Rp'}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={event => {
                        field.handleChange(event.target.value)
                      }}
                    />
                  )}
                </form.Field>
              )}
            </form.Subscribe>

            <form.Field
              name="turnaroundDays"
              validators={{
                onSubmit: ({ value }) => {
                  const parsed = Number(value)
                  if (!value.trim() || !Number.isInteger(parsed) || parsed < 1 || parsed > 60) {
                    return t('validation.turnaroundInvalid')
                  }
                  return undefined
                },
              }}
            >
              {field => (
                <TextInput
                  ref={turnaroundRef}
                  required
                  className="tabular-nums"
                  error={firstErrorString(field.state.meta.errors)}
                  hint={t('fields.turnaroundHint')}
                  inputMode="numeric"
                  label={t('fields.turnaroundLabel')}
                  name={field.name}
                  suffix={t('fields.turnaroundSuffix')}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={event => {
                    field.handleChange(event.target.value)
                  }}
                />
              )}
            </form.Field>
          </div>

          {feedback ? (
            <Alert
              description={feedback.detail}
              role={feedback.variant === 'success' ? 'region' : 'alert'}
              title={feedback.title}
              variant={feedback.variant}
              action={
                feedback.isRecoverable ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void form.handleSubmit()
                    }}
                  >
                    {t('actions.retry')}
                  </Button>
                ) : undefined
              }
            />
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button loading={serviceMutation.isPending} type="submit" variant="primary">
              {t('actions.submit')}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                form.reset()
                setFeedback(null)
                setStatusAnnouncement('')
              }}
            >
              {tCommon('actions.reset')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

function SharedV2FeedbackContent() {
  const [activeFlow, setActiveFlow] = useQueryState(
    'flow',
    parseAsStringLiteral(PREVIEW_FLOWS).withDefault('account'),
  )

  return (
    <section aria-labelledby="shared-v2-feedback-heading" className="scroll-mt-20 space-y-4">
      <Tabs
        value={activeFlow}
        onValueChange={nextValue => {
          if (PREVIEW_FLOWS.includes(nextValue as PreviewFlow)) {
            void setActiveFlow(nextValue as PreviewFlow)
          }
        }}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 flex-1">
            <h2
              className="font-display text-ink-primary text-xl font-bold tracking-[-0.025em]"
              id="shared-v2-feedback-heading"
            >
              5. Provider bersama, transport HTTP v2, dan umpan balik Bahasa Indonesia
            </h2>
            <p className="text-ink-secondary mt-1 text-sm leading-relaxed text-pretty">
              Pratinjau terkendali untuk alur Akun dan Layanan memakai next-intl per fitur, TanStack
              Query terisolasi per sesi, TanStack Form, dan pilihan tab URL non-sensitif lewat nuqs.
            </p>
          </div>

          <TabsList
            aria-label="Pilih pratinjau alur HTTP v2"
            className="shrink-0 self-start sm:self-auto"
          >
            <TabsTrigger value="account">Alur Akun</TabsTrigger>
            <TabsTrigger value="service">Alur Layanan</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="account">
          <FeatureMessagesProvider messages={accountFeedbackMessages}>
            <AccountFeedbackPanel />
          </FeatureMessagesProvider>
        </TabsContent>

        <TabsContent value="service">
          <FeatureMessagesProvider messages={serviceFeedbackMessages}>
            <ServiceFeedbackPanel />
          </FeatureMessagesProvider>
        </TabsContent>
      </Tabs>
    </section>
  )
}

export function SharedV2FeedbackSection() {
  return (
    <Suspense
      fallback={
        <section className="space-y-4">
          <h2 className="font-display text-ink-primary text-xl font-bold tracking-[-0.025em]">
            5. Provider bersama, transport HTTP v2, dan umpan balik Bahasa Indonesia
          </h2>
          <Card>
            <CardContent className="text-ink-secondary py-6 text-sm">
              Memuat pratinjau terkendali alur Akun dan Layanan...
            </CardContent>
          </Card>
        </section>
      }
    >
      <SharedV2FeedbackContent />
    </Suspense>
  )
}
