import { useQuery, useQueryClient } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useTranslations } from 'next-intl'
import { NuqsTestingAdapter } from 'nuqs/adapters/testing'
import { describe, expect, it, vi } from 'vitest'

import { accountFeedbackMessages } from '@/features/account/messages/feedback.id'
import { SharedV2FeedbackSection } from '@/features/design-system/shared-v2-feedback-section'
import { serviceFeedbackMessages } from '@/features/service-authoring/messages/feedback.id'
import { commonMessages } from '@/i18n/messages/common.id'
import { ApiError } from '@/lib/api/problem'

import {
  ANONYMOUS_SESSION_SCOPE,
  CoreAppProviders,
  createAppQueryClient,
  createSessionScopedKey,
  FeatureMessagesProvider,
  shouldRetryHttpV2Query,
  useHttpV2Transport,
  useSessionBoundary,
} from './index'

function SessionIsolationHarness() {
  const queryClient = useQueryClient()
  const { activateSessionScope, clearSessionBoundary, lastExpiryEvent, sessionScope } =
    useSessionBoundary()
  const transport = useHttpV2Transport()

  const cachedData = queryClient.getQueryData<{ readonly label: string }>(
    createSessionScopedKey(sessionScope, 'workspace', 'summary'),
  )

  const sessionProbeQuery = useQuery({
    enabled: false,
    queryKey: createSessionScopedKey(sessionScope, 'workspace', 'probe'),
    queryFn: () => transport.get<{ readonly ok: boolean }>('/workspace/services'),
  })

  return (
    <div>
      <p data-testid="session-scope">{sessionScope}</p>
      <p data-testid="cached-label">{cachedData?.label ?? 'empty'}</p>
      <p data-testid="expiry-code">{lastExpiryEvent?.code ?? 'none'}</p>
      <button
        type="button"
        onClick={() => {
          activateSessionScope('acct-A')
          queryClient.setQueryData(createSessionScopedKey('acct-A', 'workspace', 'summary'), {
            label: 'Studio Akun A',
          })
        }}
      >
        Masuk Akun A
      </button>
      <button
        type="button"
        onClick={() => {
          activateSessionScope('acct-B')
          queryClient.setQueryData(createSessionScopedKey('acct-B', 'workspace', 'summary'), {
            label: 'Studio Akun B',
          })
        }}
      >
        Pindah Akun B
      </button>
      <button
        type="button"
        onClick={() => {
          void sessionProbeQuery.refetch()
        }}
      >
        Picu 401
      </button>
      <button
        type="button"
        onClick={() => {
          clearSessionBoundary()
        }}
      >
        Keluar Sesi
      </button>
    </div>
  )
}

function NestedMessagesProbe() {
  const t = useTranslations('nestedScope')
  return (
    <p data-testid="nested-messages">
      {t('outer.label')} / {t('inner.label')}
    </p>
  )
}

function collectStringValues(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value]
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectStringValues)
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap(collectStringValues)
  }
  return []
}

describe('Shared application providers, session isolation, and Indonesian feedback', () => {
  it('disables aggressive retries for 401, 403, 404, 409, 422, and 503 registration_disabled while allowing one retry for transient 503', () => {
    for (const status of [400, 401, 403, 404, 409, 422, 429]) {
      expect(shouldRetryHttpV2Query(0, new ApiError({ code: 'err', status, title: 'Error' }))).toBe(
        false,
      )
    }

    expect(
      shouldRetryHttpV2Query(
        0,
        new ApiError({ code: 'registration_disabled', status: 503, title: 'Disabled' }),
      ),
    ).toBe(false)

    expect(
      shouldRetryHttpV2Query(
        0,
        new ApiError({
          code: 'upstream_unavailable',
          isNetworkError: true,
          status: 503,
          title: 'Unavailable',
        }),
      ),
    ).toBe(true)

    expect(
      shouldRetryHttpV2Query(
        1,
        new ApiError({
          code: 'upstream_unavailable',
          isNetworkError: true,
          status: 503,
          title: 'Unavailable',
        }),
      ),
    ).toBe(false)
  })

  it('isolates TanStack Query cache across Account switches, clears cache on active 401, and ignores stale or anonymous 401s', async () => {
    const user = userEvent.setup()
    const queryClient = createAppQueryClient()

    let resolveStale401: ((res: Response) => void) | undefined
    const fetchMock = vi
      .fn<typeof fetch>()
      // 1. Anonymous 401 should NOT set lastExpiryEvent
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: 'unauthorized',
            status: 401,
            title: 'Unauthorized',
          }),
          { headers: { 'content-type': 'application/problem+json' }, status: 401 },
        ),
      )
      // 2. Stale in-flight request from Account A that resolves 401 AFTER switching to Account B
      .mockImplementationOnce(
        () =>
          new Promise<Response>(resolve => {
            resolveStale401 = resolve
          }),
      )
      // 3. Active Account B 401 that SHOULD clear Account B's session cache
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: 'unauthorized',
            status: 401,
            title: 'Unauthorized',
          }),
          { headers: { 'content-type': 'application/problem+json' }, status: 401 },
        ),
      )

    render(
      <CoreAppProviders fetchImpl={fetchMock} queryClient={queryClient}>
        <SessionIsolationHarness />
      </CoreAppProviders>,
    )

    // Anonymous probe receiving 401 does not fire a spurious expiry event
    await user.click(screen.getByRole('button', { name: 'Picu 401' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
    expect(screen.getByTestId('expiry-code')).toHaveTextContent('none')

    // Sign in as Account A and start an in-flight request
    await user.click(screen.getByRole('button', { name: 'Masuk Akun A' }))
    expect(screen.getByTestId('session-scope')).toHaveTextContent('acct-A')
    expect(
      queryClient.getQueryData(createSessionScopedKey('acct-A', 'workspace', 'summary')),
    ).toStrictEqual({ label: 'Studio Akun A' })

    await user.click(screen.getByRole('button', { name: 'Picu 401' }))
    await waitFor(() => {
      expect(resolveStale401).toBeDefined()
    })

    // Switch to Account B BEFORE Account A's 401 resolves -> Account A cache is removed immediately
    await user.click(screen.getByRole('button', { name: 'Pindah Akun B' }))
    expect(screen.getByTestId('session-scope')).toHaveTextContent('acct-B')
    expect(
      queryClient.getQueryData(createSessionScopedKey('acct-A', 'workspace', 'summary')),
    ).toBeUndefined()

    // Now Account A's stale 401 arrives -> MUST NOT wipe Account B's active session or cache
    resolveStale401?.(
      new Response(
        JSON.stringify({
          type: 'about:blank',
          code: 'unauthorized',
          status: 401,
          title: 'Unauthorized',
        }),
        { headers: { 'content-type': 'application/problem+json' }, status: 401 },
      ),
    )
    await waitFor(() => {
      expect(screen.getByTestId('session-scope')).toHaveTextContent('acct-B')
    })
    expect(screen.getByTestId('expiry-code')).toHaveTextContent('none')
    expect(
      queryClient.getQueryData(createSessionScopedKey('acct-B', 'workspace', 'summary')),
    ).toStrictEqual({ label: 'Studio Akun B' })

    // Active Account B 401 clears Account B's session scope and cache
    await user.click(screen.getByRole('button', { name: 'Picu 401' }))
    await waitFor(() => {
      expect(screen.getByTestId('session-scope')).toHaveTextContent(ANONYMOUS_SESSION_SCOPE)
    })
    expect(screen.getByTestId('expiry-code')).toHaveTextContent('unauthorized')
    expect(
      queryClient.getQueryData(createSessionScopedKey('acct-B', 'workspace', 'summary')),
    ).toBeUndefined()
  })

  it('deep-merges nested FeatureMessagesProvider namespaces without clobbering sibling keys', () => {
    render(
      <CoreAppProviders>
        <FeatureMessagesProvider messages={{ nestedScope: { outer: { label: 'Luar' } } }}>
          <FeatureMessagesProvider messages={{ nestedScope: { inner: { label: 'Dalam' } } }}>
            <NestedMessagesProbe />
          </FeatureMessagesProvider>
        </FeatureMessagesProvider>
      </CoreAppProviders>,
    )

    expect(screen.getByTestId('nested-messages')).toHaveTextContent('Luar / Dalam')
  })

  it('demonstrates Indonesian Account and Service feedback with feature-scoped next-intl, TanStack Form validation/focus recovery, recoverable failure preserving input, and non-sensitive nuqs URL state', async () => {
    const user = userEvent.setup()
    const onUrlUpdate = vi.fn()

    render(
      <NuqsTestingAdapter searchParams="" onUrlUpdate={onUrlUpdate}>
        <CoreAppProviders>
          <SharedV2FeedbackSection />
        </CoreAppProviders>
      </NuqsTestingAdapter>,
    )

    // 1. Account flow: recoverable 503 failure preserves user-entered text
    const noteInput = screen.getByLabelText(/Catatan draf brief yang sedang dikerjakan/i)
    await user.clear(noteInput)
    await user.type(noteInput, 'Sampul Zine Musik Indie, PDF cetak, revisi 2 kali.')

    await user.click(screen.getByRole('button', { name: 'Lanjutkan' }))

    await waitFor(() => {
      expect(screen.getByText('Gagal mengirim ke server')).toBeInTheDocument()
    })
    expect(noteInput).toHaveValue('Sampul Zine Musik Indie, PDF cetak, revisi 2 kali.')
    expect(screen.getByRole('button', { name: 'Coba kirim ulang' })).toBeInTheDocument()

    // 2. Account flow: invalid email moves focus back to Email akun with accessible error
    const emailInput = screen.getByLabelText(/Email akun/i)
    await user.clear(emailInput)
    await user.type(emailInput, 'bukan-email')
    await user.click(screen.getByRole('button', { name: 'Lanjutkan' }))

    await waitFor(() => {
      expect(emailInput).toHaveAttribute('aria-invalid', 'true')
      expect(emailInput).toHaveFocus()
    })

    // 3. Switch to Service flow via nuqs shareable non-sensitive URL param (?flow=service)
    await user.click(screen.getByRole('tab', { name: 'Alur Layanan' }))
    await waitFor(() => {
      expect(screen.getByText('Simpan pengaturan layanan')).toBeInTheDocument()
    })
    expect(onUrlUpdate).toHaveBeenCalled()
    const lastUrlCall = onUrlUpdate.mock.calls.at(-1)?.[0] as
      | { readonly queryString?: string }
      | undefined
    expect(lastUrlCall?.queryString).toBe('?flow=service')

    // 4. Service flow: TanStack Form complex field validation + focus recovery
    const slugInput = screen.getByLabelText(/Slug layanan/i)
    await user.clear(slugInput)
    await user.type(slugInput, 'INVALID SLUG!')
    await user.click(screen.getByRole('button', { name: 'Simpan layanan' }))

    await waitFor(() => {
      expect(slugInput).toHaveAttribute('aria-invalid', 'true')
      expect(slugInput).toHaveFocus()
    })

    // 5. Service flow: fix slug and trigger 409 service_revision_conflict -> preserves edited service name
    const nameInput = screen.getByLabelText(/Nama layanan/i)
    await user.clear(nameInput)
    await user.type(nameInput, 'Paket Stiker Ekspresi 12 Pose')
    await user.clear(slugInput)
    await user.type(slugInput, 'paket-stiker-ekspresi-12')
    await user.click(screen.getByRole('button', { name: 'Simpan layanan' }))

    await waitFor(() => {
      expect(screen.getByText('Revisi layanan sudah berubah')).toBeInTheDocument()
    })
    expect(nameInput).toHaveValue('Paket Stiker Ekspresi 12 Pose')
    expect(slugInput).toHaveValue('paket-stiker-ekspresi-12')
    expect(screen.getByRole('button', { name: 'Coba simpan ulang' })).toBeInTheDocument()
  })

  it('contains zero decorative middle dots, substitute bullet separators, or em/en dashes in authored feature messages', () => {
    const allStrings = [
      ...collectStringValues(commonMessages),
      ...collectStringValues(accountFeedbackMessages),
      ...collectStringValues(serviceFeedbackMessages),
    ]

    expect(allStrings.length).toBeGreaterThan(20)
    for (const copy of allStrings) {
      expect(copy).not.toMatch(/[\u00B7\u2022\u2014\u2013]/)
    }
  })
})
