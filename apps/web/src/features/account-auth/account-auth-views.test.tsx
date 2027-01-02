import type { ReactNode } from 'react'

import type { AccountV2Transport } from '@/lib/api/account-v2'

import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsTestingAdapter } from 'nuqs/adapters/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accountAuthMessages } from '@/features/account/messages/auth.id'
import { ApiError } from '@/lib/api'
import {
  CoreAppProviders,
  createAppQueryClient,
  createSessionScopedKey,
  useSessionBoundary,
} from '@/providers'

import { AccountEntryView } from './account-entry-view'
import { ClientDashboardView } from './client-dashboard-view'
import { EmailVerificationView } from './email-verification-view'
import { PasswordResetView } from './password-reset-view'
import { beginAccountAuthIntent } from './use-account-v2-client'

const mockRouter = { push: vi.fn(), replace: vi.fn() }

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => new URLSearchParams(),
}))

function createStubAccountTransport(
  overrides: Partial<AccountV2Transport> = {},
): AccountV2Transport {
  return {
    confirmEmailVerification: vi.fn(),
    confirmPasswordReset: vi.fn(),
    getSession: vi.fn(),
    registerPasswordAccount: vi.fn(),
    requestPasswordReset: vi.fn(),
    resendEmailVerification: vi.fn(),
    resolveReturnDestination: vi.fn(),
    signInWithPassword: vi.fn(),
    signOut: vi.fn(),
    ...overrides,
  }
}

function renderWithAppProviders(
  ui: ReactNode,
  options: {
    readonly initialSessionScope?: string
    readonly queryClient?: ReturnType<typeof createAppQueryClient>
    readonly searchParams?: string
    readonly onUrlUpdate?: (event: { readonly queryString: string }) => void
  } = {},
) {
  const handleUrlUpdate = options.onUrlUpdate
  return render(
    <NuqsTestingAdapter searchParams={options.searchParams ?? ''} onUrlUpdate={handleUrlUpdate}>
      <CoreAppProviders
        initialSessionScope={options.initialSessionScope}
        queryClient={options.queryClient}
      >
        {ui}
      </CoreAppProviders>
    </NuqsTestingAdapter>,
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

describe('M01.6 Account auth views on shared #158 and #159 foundations', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    window.sessionStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('validates login fields with post-commit focus recovery, syncs shareable ?tab via nuqs without public signup, and enforces safe return fallback', async () => {
    const user = userEvent.setup()
    const onUrlUpdate = vi.fn()
    const signInWithPassword = vi.fn().mockResolvedValue({
      returnTo: { fallbackApplied: true, path: '/dashboard' },
      session: { accountId: '10000000-0000-4000-8000-000000000001', emailVerified: true },
      sessionExpiresAt: '2027-01-05T00:00:00Z',
    })
    const registerPasswordAccount = vi.fn()
    const onNavigate = vi.fn()
    const api = createStubAccountTransport({ registerPasswordAccount, signInWithPassword })

    renderWithAppProviders(
      <AccountEntryView
        api={api}
        initialReturnTo="https://evil.example/steal"
        onNavigate={onNavigate}
      />,
      { onUrlUpdate },
    )

    expect(screen.getByText(/Tujuan halaman sebelumnya tidak valid/i)).toBeInTheDocument()

    // Gated registration tab activates via keyboard and syncs non-sensitive ?tab=register via nuqs
    const loginTab = screen.getByRole('tab', { name: 'Masuk' })
    loginTab.focus()
    await user.keyboard('{ArrowRight}{Enter}')
    expect(await screen.findByTestId('registration-gated-panel')).toBeInTheDocument()
    expect(
      screen.getByText(/Pendaftaran akun baru dengan kata sandi belum dibuka untuk publik/i),
    ).toBeInTheDocument()
    expect(registerPasswordAccount).not.toHaveBeenCalled()
    expect(onUrlUpdate).toHaveBeenCalled()
    expect(onUrlUpdate.mock.calls.at(-1)?.[0]).toMatchObject({ queryString: '?tab=register' })

    await user.click(screen.getByRole('button', { name: 'Buka tab Masuk' }))
    const emailInput = screen.getByLabelText(/^Email/i)
    await waitFor(() => {
      expect(emailInput).toHaveFocus()
    })

    // Validation sets aria-invalid + aria-describedby with post-commit focus recovery and zero inline role="alert" spam
    await user.click(screen.getByRole('button', { name: 'Masuk' }))
    expect(screen.getByText('Masukkan alamat email akunmu.')).toBeInTheDocument()
    expect(emailInput).toHaveAttribute('aria-invalid', 'true')
    expect(emailInput).toHaveAttribute('aria-describedby', expect.stringContaining('error'))
    expect(screen.queryAllByRole('alert')).toHaveLength(0)
    await waitFor(() => {
      expect(emailInput).toHaveFocus()
    })

    await user.type(emailInput, 'client@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))

    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith('/dashboard?fallback=1')
    })
    expect(signInWithPassword).toHaveBeenCalledWith({
      email: 'client@example.org',
      password: 'sandi-aman-2027',
      returnTo: 'https://evil.example/steal',
    })
  })

  it('scrubs verification token from URL fragment, rejects query-only tokens, and confirms without auto-login when sessionActive is false', async () => {
    // Query-only token is scrubbed and rejected without calling confirm API
    window.history.replaceState(null, '', '/auth/email-verification?token=leaked-in-query')
    const confirmSpy = vi.fn()
    const queryView = renderWithAppProviders(
      <EmailVerificationView
        api={createStubAccountTransport({ confirmEmailVerification: confirmSpy })}
      />,
    )
    expect(
      await screen.findByRole('heading', { name: 'Tautan verifikasi tidak valid' }),
    ).toBeInTheDocument()
    expect(window.location.search).toBe('')
    expect(confirmSpy).not.toHaveBeenCalled()
    queryView.unmount()

    window.history.replaceState(
      null,
      '',
      '/auth/email-verification#token=secret-verify-tok-123&returnTo=%2Fdesigners%2Fdemo-studio%2Fservices%2Fposter-acara%2Fbrief',
    )

    const confirmEmailVerification = vi.fn().mockResolvedValue({
      sessionActive: false,
      verified: true,
      returnTo: {
        fallbackApplied: false,
        path: '/designers/demo-studio/services/poster-acara/brief',
      },
    })
    const api = createStubAccountTransport({ confirmEmailVerification })

    renderWithAppProviders(<EmailVerificationView api={api} />)

    expect(await screen.findByRole('heading', { name: 'Verifikasi selesai' })).toBeInTheDocument()
    expect(window.location.hash).toBe('')
    expect(window.location.search).toBe('')
    expect(document.body.textContent).not.toContain('secret-verify-tok-123')
    expect(
      screen.getByText(/Tautan verifikasi 24 jam tidak membuatmu otomatis masuk/i),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Masuk ke akun' })).toHaveAttribute(
      'href',
      expect.stringContaining('/auth?'),
    )
    expect(confirmEmailVerification).toHaveBeenCalledTimes(1)
    expect(confirmEmailVerification).toHaveBeenCalledWith({
      returnTo: '/designers/demo-studio/services/poster-acara/brief',
      token: 'secret-verify-tok-123',
    })
  })

  it('handles expired and invalid/wrong-purpose email verification tokens cleanly', async () => {
    window.history.replaceState(null, '', '/auth/email-verification#token=expired-verify')
    const expiredApi = createStubAccountTransport({
      confirmEmailVerification: vi.fn().mockRejectedValue(
        new ApiError({
          code: 'verification_token_expired',
          status: 422,
          title: 'Unprocessable Entity',
        }),
      ),
    })
    const expiredView = renderWithAppProviders(<EmailVerificationView api={expiredApi} />)
    expect(
      await screen.findByRole('heading', { name: 'Tautan verifikasi sudah kedaluwarsa' }),
    ).toBeInTheDocument()
    expect(window.location.hash).toBe('')
    expiredView.unmount()

    window.history.replaceState(null, '', '/auth/email-verification#token=wrong-purpose-reset')
    const invalidApi = createStubAccountTransport({
      confirmEmailVerification: vi.fn().mockRejectedValue(
        new ApiError({
          code: 'invalid_verification_token',
          status: 422,
          title: 'Unprocessable Entity',
        }),
      ),
    })
    renderWithAppProviders(<EmailVerificationView api={invalidApi} />)
    expect(
      await screen.findByRole('heading', { name: 'Tautan verifikasi tidak valid' }),
    ).toBeInTheDocument()
  })

  it('shows unverified resend screen, handles resend receipt, and transitions to verified state on 409 email_already_verified', async () => {
    const user = userEvent.setup()
    const getSession = vi.fn().mockResolvedValue({
      accountId: '10000000-0000-4000-8000-000000000001',
      emailVerified: false,
    })
    const resendEmailVerification = vi.fn().mockResolvedValue({
      expiresAt: '2026-12-31T00:00:00Z',
      purpose: 'email_verification',
    })
    const firstView = renderWithAppProviders(
      <EmailVerificationView
        api={createStubAccountTransport({ getSession, resendEmailVerification })}
      />,
    )

    expect(
      await screen.findByRole('heading', { name: 'Cek email untuk verifikasi akun' }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Kirim ulang tautan verifikasi/i }))
    expect(screen.getByRole('button', { name: /Kirim ulang dalam/i })).toBeDisabled()
    firstView.unmount()

    const resolveReturnDestination = vi
      .fn()
      .mockResolvedValue({ fallbackApplied: true, path: '/dashboard' })
    const alreadyVerifiedApi = createStubAccountTransport({
      getSession,
      resolveReturnDestination,
      resendEmailVerification: vi.fn().mockRejectedValue(
        new ApiError({
          code: 'email_already_verified',
          status: 409,
          title: 'Conflict',
        }),
      ),
    })
    renderWithAppProviders(
      <EmailVerificationView api={alreadyVerifiedApi} initialReturnTo="/workspace/inbox" />,
    )
    expect(
      await screen.findByRole('heading', { name: 'Cek email untuk verifikasi akun' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Kirim ulang tautan verifikasi/i }))
    expect(
      await screen.findByRole('heading', { name: 'Email akunmu sudah terverifikasi' }),
    ).toBeInTheDocument()
    expect(resolveReturnDestination).toHaveBeenCalledWith('/workspace/inbox')
    // Server-authorized return falls back to /dashboard when account lacks workspace access
    expect(screen.getByRole('link', { name: 'Buka Dashboard klien' })).toHaveAttribute(
      'href',
      '/dashboard',
    )
  })

  it('scrubs password reset token from fragment, validates NewPassword with focus recovery, revokes all sessions without auto-login, and handles expired tokens', async () => {
    const user = userEvent.setup()
    window.history.replaceState(
      null,
      '',
      '/auth/password-reset#token=secret-reset-tok-999&returnTo=%2Fdashboard',
    )

    const confirmPasswordReset = vi.fn().mockResolvedValue({
      passwordReset: true,
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      sessionsRevoked: true,
      signInRequired: true,
    })
    const api = createStubAccountTransport({ confirmPasswordReset })

    const happyView = renderWithAppProviders(<PasswordResetView api={api} />)

    expect(await screen.findByRole('heading', { name: 'Buat kata sandi baru' })).toBeInTheDocument()
    expect(window.location.hash).toBe('')
    expect(document.body.textContent).not.toContain('secret-reset-tok-999')

    const newPasswordInput = screen.getByLabelText(/^Kata sandi baru/i)
    const confirmPasswordInput = screen.getByLabelText(/^Ulangi kata sandi baru/i)

    await user.type(newPasswordInput, 'pendek')
    await user.type(confirmPasswordInput, 'pendek')
    await user.click(screen.getByRole('button', { name: 'Simpan kata sandi baru' }))
    expect(
      screen.getByText('Gunakan minimal 12 karakter untuk kata sandi baru.'),
    ).toBeInTheDocument()
    expect(newPasswordInput).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => {
      expect(newPasswordInput).toHaveFocus()
    })
    expect(confirmPasswordReset).not.toHaveBeenCalled()

    await user.clear(newPasswordInput)
    await user.clear(confirmPasswordInput)
    await user.type(newPasswordInput, 'sandi-baru-aman-2027')
    await user.type(confirmPasswordInput, 'sandi-baru-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Simpan kata sandi baru' }))

    expect(
      await screen.findByRole('heading', { name: 'Semua sesi aktif sudah dicabut' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Masuk ulang dengan kata sandi baru' }),
    ).toHaveAttribute('href', expect.stringContaining('reason=password_reset'))
    expect(document.body.textContent).not.toContain('secret-reset-tok-999')
    happyView.unmount()

    // Expired reset token branch
    window.history.replaceState(null, '', '/auth/password-reset#token=expired-reset-tok')
    const expiredResetApi = createStubAccountTransport({
      confirmPasswordReset: vi.fn().mockRejectedValue(
        new ApiError({
          code: 'password_reset_token_expired',
          status: 422,
          title: 'Unprocessable Entity',
        }),
      ),
    })
    renderWithAppProviders(<PasswordResetView api={expiredResetApi} />)
    expect(await screen.findByRole('heading', { name: 'Buat kata sandi baru' })).toBeInTheDocument()
    await user.type(screen.getByLabelText(/^Kata sandi baru/i), 'sandi-baru-aman-2027')
    await user.type(screen.getByLabelText(/^Ulangi kata sandi baru/i), 'sandi-baru-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Simpan kata sandi baru' }))
    expect(
      await screen.findByRole('heading', { name: 'Tautan reset sudah kedaluwarsa' }),
    ).toBeInTheDocument()
  })

  it('handles Dashboard 401 session expiry calmly and clears session-scoped TanStack Query cache on real DELETE /session sign-out', async () => {
    const user = userEvent.setup()
    const expiredQueryClient = createAppQueryClient()
    expiredQueryClient.setQueryData(createSessionScopedKey('acct-stale', 'commissions', 'list'), [
      { id: 'comm-1' },
    ])
    const expiredApi = createStubAccountTransport({
      getSession: vi
        .fn()
        .mockRejectedValue(
          new ApiError({ code: 'unauthorized', status: 401, title: 'Unauthorized' }),
        ),
    })

    const { unmount } = renderWithAppProviders(<ClientDashboardView api={expiredApi} />, {
      initialSessionScope: 'acct-stale',
      queryClient: expiredQueryClient,
    })
    expect(
      await screen.findByRole('heading', { name: 'Sesi akunmu sudah habis' }),
    ).toBeInTheDocument()
    expect(
      expiredQueryClient.getQueryData(createSessionScopedKey('acct-stale', 'commissions', 'list')),
    ).toBeUndefined()
    unmount()

    const activeQueryClient = createAppQueryClient()
    const onNavigate = vi.fn()
    const signOut = vi.fn().mockResolvedValue(undefined)
    const getSession = vi.fn().mockResolvedValue({
      accountId: '10000000-0000-4000-8000-000000000001',
      emailVerified: false,
    })
    const activeApi = createStubAccountTransport({ getSession, signOut })

    renderWithAppProviders(<ClientDashboardView api={activeApi} onNavigate={onNavigate} />, {
      queryClient: activeQueryClient,
    })
    expect(await screen.findByRole('heading', { name: 'Dashboard klien' })).toBeInTheDocument()
    expect(screen.getByText('Verifikasi email belum selesai')).toBeInTheDocument()
    expect(getSession).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Keluar' }))
    const confirmButtons = screen.getAllByRole('button', { name: 'Keluar' })
    const confirmButton = confirmButtons.at(-1)
    expect(confirmButton).toBeDefined()
    await user.click(confirmButton!)

    await waitFor(() => {
      expect(signOut).toHaveBeenCalledTimes(1)
      expect(onNavigate).toHaveBeenCalledWith('/auth?reason=signed_out')
    })
    expect(
      activeQueryClient.getQueryData(
        createSessionScopedKey('10000000-0000-4000-8000-000000000001', 'account-session'),
      ),
    ).toBeUndefined()
  })

  it('keeps authored accountAuth Indonesian messages free of middle dots, bullet substitutes, and em/en dashes', () => {
    const allStrings = collectStringValues(accountAuthMessages)
    expect(allStrings.length).toBeGreaterThan(30)
    for (const copy of allStrings) {
      expect(copy).not.toMatch(/[\u00B7\u2022\u2014\u2013]/)
    }
  })

  it('reconciles shared session scope after sign-in even when AccountEntryView unmounts, unless superseded by a newer auth operation', async () => {
    const user = userEvent.setup()
    let resolveFirstSignIn!: (value: {
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly session: { readonly accountId: string; readonly emailVerified: boolean }
      readonly sessionExpiresAt: string
    }) => void
    const firstSignInPromise = new Promise<{
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly session: { readonly accountId: string; readonly emailVerified: boolean }
      readonly sessionExpiresAt: string
    }>(resolve => {
      resolveFirstSignIn = resolve
    })

    const api = createStubAccountTransport({
      signInWithPassword: vi.fn().mockReturnValue(firstSignInPromise),
    })
    const queryClient = createAppQueryClient()
    queryClient.setQueryData(createSessionScopedKey('acct-a', 'account-session'), {
      accountId: 'acct-a',
      emailVerified: true,
    })

    function ScopeObserver() {
      const { sessionScope } = useSessionBoundary()
      return <output data-testid="observed-scope">{sessionScope}</output>
    }

    function Harness({ showEntry }: { readonly showEntry: boolean }) {
      return (
        <>
          <ScopeObserver />
          {showEntry ? <AccountEntryView api={api} /> : null}
        </>
      )
    }

    const { rerender } = renderWithAppProviders(<Harness showEntry />, {
      initialSessionScope: 'acct-a',
      queryClient,
    })

    await user.type(screen.getByLabelText(/^Email/i), 'b@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))

    // Unmount form before sign-in settles
    rerender(
      <NuqsTestingAdapter searchParams="">
        <CoreAppProviders initialSessionScope="acct-a" queryClient={queryClient}>
          <Harness showEntry={false} />
        </CoreAppProviders>
      </NuqsTestingAdapter>,
    )

    resolveFirstSignIn({
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      session: { accountId: 'acct-b', emailVerified: true },
      sessionExpiresAt: '2027-01-05T00:00:00Z',
    })

    await waitFor(() => {
      expect(screen.getByTestId('observed-scope')).toHaveTextContent('acct-b')
    })
    expect(
      queryClient.getQueryData(createSessionScopedKey('acct-a', 'account-session')),
    ).toBeUndefined()

    // Superseded in-flight sign-in skips stale navigation while serialized auth order keeps session consistent
    let resolveStaleSignIn!: (value: {
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly session: { readonly accountId: string; readonly emailVerified: boolean }
      readonly sessionExpiresAt: string
    }) => void
    const staleSignInPromise = new Promise<{
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly session: { readonly accountId: string; readonly emailVerified: boolean }
      readonly sessionExpiresAt: string
    }>(resolve => {
      resolveStaleSignIn = resolve
    })
    const staleNavigate = vi.fn()
    const staleApi = createStubAccountTransport({
      signInWithPassword: vi.fn().mockReturnValue(staleSignInPromise),
    })

    const staleView = renderWithAppProviders(
      <>
        <ScopeObserver />
        <AccountEntryView api={staleApi} onNavigate={staleNavigate} />
      </>,
      { initialSessionScope: 'acct-current' },
    )
    const emailInputs = screen.getAllByLabelText(/^Email/i)
    const pwInputs = screen.getAllByLabelText(/^Kata sandi/i)
    await user.type(emailInputs.at(-1)!, 'stale@example.org')
    await user.type(pwInputs.at(-1)!, 'sandi-aman-2027')
    await user.click(screen.getAllByRole('button', { name: 'Masuk' }).at(-1)!)

    // A newer user auth intent supersedes navigation from the earlier sign-in
    beginAccountAuthIntent()
    await act(async () => {
      resolveStaleSignIn({
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        session: { accountId: 'acct-committed', emailVerified: true },
        sessionExpiresAt: '2027-01-05T00:00:00Z',
      })
      await staleSignInPromise
    })

    expect(screen.getAllByTestId('observed-scope').at(-1)).toHaveTextContent('acct-committed')
    expect(staleNavigate).not.toHaveBeenCalled()
    staleView.unmount()
  })

  it('allows Go-validAccountEmail addresses with embedded U+00A0 to reach sign-in and password-reset APIs', async () => {
    const user = userEvent.setup()
    const nbspEmail = 'nala\u00A0studio@example.org'

    const signInWithPassword = vi.fn().mockResolvedValue({
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      session: { accountId: '10000000-0000-4000-8000-000000000099', emailVerified: true },
      sessionExpiresAt: '2027-01-05T00:00:00Z',
    })
    const entryView = renderWithAppProviders(
      <AccountEntryView
        api={createStubAccountTransport({ signInWithPassword })}
        onNavigate={vi.fn()}
      />,
    )
    await user.type(screen.getByLabelText(/^Email/i), nbspEmail)
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))
    await waitFor(() => {
      expect(signInWithPassword).toHaveBeenCalledWith(expect.objectContaining({ email: nbspEmail }))
    })
    entryView.unmount()

    const requestPasswordReset = vi.fn().mockResolvedValue({ accepted: true })
    renderWithAppProviders(
      <PasswordResetView api={createStubAccountTransport({ requestPasswordReset })} />,
    )
    await user.type(screen.getByLabelText(/^Email/i), nbspEmail)
    await user.click(screen.getByRole('button', { name: 'Kirim tautan reset' }))
    await waitFor(() => {
      expect(requestPasswordReset).toHaveBeenCalledWith(
        expect.objectContaining({ email: nbspEmail }),
      )
    })
  })

  it('ignores stale password-reset token A errors after replacement token B arrives via hashchange', async () => {
    const user = userEvent.setup()
    let rejectTokenA!: (error: Error) => void
    const confirmPasswordReset = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectTokenA = reject
          }),
      )
      .mockResolvedValueOnce({
        passwordReset: true,
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        sessionsRevoked: true,
        signInRequired: true,
      })

    window.history.replaceState(null, '', '/auth/password-reset#token=reset-token-A')
    renderWithAppProviders(
      <PasswordResetView api={createStubAccountTransport({ confirmPasswordReset })} />,
    )

    expect(await screen.findByRole('heading', { name: 'Buat kata sandi baru' })).toBeInTheDocument()
    await user.type(screen.getByLabelText(/^Kata sandi baru/i), 'sandi-baru-aman-2027')
    await user.type(screen.getByLabelText(/^Ulangi kata sandi baru/i), 'sandi-baru-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Simpan kata sandi baru' }))

    // Replacement token B arrives while token A's confirmation is still in-flight
    window.history.replaceState(null, '', '/auth/password-reset#token=reset-token-B')
    window.dispatchEvent(new HashChangeEvent('hashchange'))

    await waitFor(() => {
      expect(window.location.hash).toBe('')
      expect(screen.getByRole('button', { name: 'Simpan kata sandi baru' })).toBeEnabled()
    })

    // Token A rejects after token B is already active -> must NOT clear token B or show token error
    rejectTokenA(
      new ApiError({
        code: 'invalid_password_reset_token',
        status: 422,
        title: 'Unprocessable Entity',
      }),
    )

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Buat kata sandi baru' })).toBeInTheDocument()
    })
    expect(
      screen.queryByRole('heading', { name: 'Tautan reset tidak valid' }),
    ).not.toBeInTheDocument()

    // Submitting now uses replacement token B and succeeds
    await user.click(screen.getByRole('button', { name: 'Simpan kata sandi baru' }))
    expect(
      await screen.findByRole('heading', { name: 'Semua sesi aktif sudah dicabut' }),
    ).toBeInTheDocument()
    expect(confirmPasswordReset).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ token: 'reset-token-B' }),
    )
  })

  it('prevents delayed email verification from clearing a newer signed-in session while still reconciling on unmount and StrictMode dedup', async () => {
    const user = userEvent.setup()

    function ScopeObserver() {
      const { sessionScope } = useSessionBoundary()
      return <output data-testid="verify-scope">{sessionScope}</output>
    }

    // 1. Delayed verification for Account A resolves after Account B signs in -> scope B stays intact
    let resolveVerifyA!: (value: {
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly sessionActive: boolean
      readonly verified: boolean
    }) => void
    let verifyAPromise!: Promise<{
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly sessionActive: boolean
      readonly verified: boolean
    }>
    const confirmEmailVerification = vi.fn().mockImplementationOnce(() => {
      verifyAPromise = new Promise(resolve => {
        resolveVerifyA = resolve
      })
      return verifyAPromise
    })
    const signInWithPassword = vi.fn().mockResolvedValue({
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      session: { accountId: 'acct-b-newer', emailVerified: true },
      sessionExpiresAt: '2027-01-05T00:00:00Z',
    })
    const apiA = createStubAccountTransport({ confirmEmailVerification, signInWithPassword })
    const queryClient = createAppQueryClient()

    window.history.replaceState(null, '', '/auth/email-verification#token=verify-stale-a')
    const { rerender, unmount } = renderWithAppProviders(
      <>
        <ScopeObserver />
        <EmailVerificationView api={apiA} />
      </>,
      { initialSessionScope: 'anonymous', queryClient },
    )

    await waitFor(() => {
      expect(confirmEmailVerification).toHaveBeenCalledTimes(1)
    })

    // User leaves verification page and signs into Account B
    rerender(
      <NuqsTestingAdapter searchParams="">
        <CoreAppProviders initialSessionScope="anonymous" queryClient={queryClient}>
          <ScopeObserver />
          <AccountEntryView api={apiA} onNavigate={vi.fn()} />
        </CoreAppProviders>
      </NuqsTestingAdapter>,
    )

    await user.type(screen.getByLabelText(/^Email/i), 'b@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))

    await waitFor(() => {
      expect(screen.getByTestId('verify-scope')).toHaveTextContent('acct-b-newer')
    })

    // Delayed verification response (sessionActive: false) must NOT clear B's scope
    await act(async () => {
      resolveVerifyA({
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        sessionActive: false,
        verified: true,
      })
      await verifyAPromise
    })

    expect(screen.getByTestId('verify-scope')).toHaveTextContent('acct-b-newer')
    unmount()

    // 2. Unmount WITHOUT a newer auth operation still clears stale shared session scope
    let resolveUnmountedVerify!: (value: {
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly sessionActive: boolean
      readonly verified: boolean
    }) => void
    const unmountVerifySpy = vi.fn().mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveUnmountedVerify = resolve
        }),
    )
    const apiUnmount = createStubAccountTransport({
      confirmEmailVerification: unmountVerifySpy,
      getSession: vi
        .fn()
        .mockRejectedValue(
          new ApiError({ code: 'unauthorized', status: 401, title: 'Unauthorized' }),
        ),
    })
    const unmountQueryClient = createAppQueryClient()

    window.history.replaceState(null, '', '/auth/email-verification#token=verify-unmount-ok')
    const unmountHarness = renderWithAppProviders(
      <>
        <ScopeObserver />
        <EmailVerificationView api={apiUnmount} />
      </>,
      { initialSessionScope: 'acct-old-a', queryClient: unmountQueryClient },
    )
    await waitFor(() => {
      expect(unmountVerifySpy).toHaveBeenCalledTimes(1)
    })

    // Unmount EmailVerificationView while keeping provider alive
    unmountHarness.rerender(
      <NuqsTestingAdapter searchParams="">
        <CoreAppProviders initialSessionScope="acct-old-a" queryClient={unmountQueryClient}>
          <ScopeObserver />
        </CoreAppProviders>
      </NuqsTestingAdapter>,
    )

    resolveUnmountedVerify({
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      sessionActive: false,
      verified: true,
    })

    await waitFor(() => {
      expect(screen.getByTestId('verify-scope')).toHaveTextContent('anonymous')
    })
    unmountHarness.unmount()

    // 3. Remount / StrictMode dedup reuses the in-flight promise and authGen and still reconciles
    let resolveDedupVerify!: (value: {
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly sessionActive: boolean
      readonly verified: boolean
    }) => void
    const dedupVerifySpy = vi.fn().mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveDedupVerify = resolve
        }),
    )
    const apiDedup = createStubAccountTransport({
      confirmEmailVerification: dedupVerifySpy,
      getSession: vi
        .fn()
        .mockRejectedValue(
          new ApiError({ code: 'unauthorized', status: 401, title: 'Unauthorized' }),
        ),
    })
    const dedupQueryClient = createAppQueryClient()

    const dedupHarness = renderWithAppProviders(
      <>
        <ScopeObserver />
        <EmailVerificationView api={apiDedup} initialToken="verify-dedup-tok" />
      </>,
      { initialSessionScope: 'acct-dedup', queryClient: dedupQueryClient },
    )
    await waitFor(() => {
      expect(dedupVerifySpy).toHaveBeenCalledTimes(1)
    })

    // Remount with a new key while the first request is still in-flight
    dedupHarness.rerender(
      <NuqsTestingAdapter searchParams="">
        <CoreAppProviders initialSessionScope="acct-dedup" queryClient={dedupQueryClient}>
          <ScopeObserver />
          <EmailVerificationView key="remount" api={apiDedup} initialToken="verify-dedup-tok" />
        </CoreAppProviders>
      </NuqsTestingAdapter>,
    )

    resolveDedupVerify({
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      sessionActive: false,
      verified: true,
    })

    expect(await screen.findByRole('heading', { name: 'Verifikasi selesai' })).toBeInTheDocument()
    expect(dedupVerifySpy).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('verify-scope')).toHaveTextContent('anonymous')
    dedupHarness.unmount()
  })

  it('serializes overlapping sign-out and sign-in, ignores superseded sign-out callbacks, and avoids redirecting after unmount', async () => {
    const user = userEvent.setup()

    function ScopeObserver() {
      const { sessionScope } = useSessionBoundary()
      return <output data-testid="signout-scope">{sessionScope}</output>
    }

    // 1. Overlapping sign-out followed by sign-in: serialized request order + superseded sign-out skipped
    const callOrder: string[] = []
    let resolveSignOut!: () => void
    const signOut = vi.fn().mockImplementationOnce(() => {
      callOrder.push('signOut:start')
      return new Promise<void>(resolve => {
        resolveSignOut = () => {
          callOrder.push('signOut:end')
          resolve()
        }
      })
    })
    const signInWithPassword = vi.fn().mockImplementationOnce(async () => {
      callOrder.push('signIn:start')
      return {
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        session: { accountId: 'acct-b-signed-in', emailVerified: true },
        sessionExpiresAt: '2027-01-05T00:00:00Z',
      }
    })
    const getSession = vi.fn().mockResolvedValue({
      accountId: 'acct-a-signed-out',
      emailVerified: true,
    })
    const dashNavigate = vi.fn()
    const entryNavigate = vi.fn()
    const queryClient = createAppQueryClient()
    const api = createStubAccountTransport({ getSession, signInWithPassword, signOut })

    const overlapHarness = renderWithAppProviders(
      <>
        <ScopeObserver />
        <ClientDashboardView api={api} onNavigate={dashNavigate} />
      </>,
      { initialSessionScope: 'acct-a-signed-out', queryClient },
    )

    expect(await screen.findByRole('heading', { name: 'Dashboard klien' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keluar' }))
    await user.click(screen.getAllByRole('button', { name: 'Keluar' }).at(-1)!)
    await waitFor(() => {
      expect(signOut).toHaveBeenCalledTimes(1)
    })

    // User navigates to /auth while sign-out is still pending and submits sign-in for Account B
    overlapHarness.rerender(
      <NuqsTestingAdapter searchParams="">
        <CoreAppProviders initialSessionScope="acct-a-signed-out" queryClient={queryClient}>
          <ScopeObserver />
          <AccountEntryView api={api} onNavigate={entryNavigate} />
        </CoreAppProviders>
      </NuqsTestingAdapter>,
    )

    await user.type(screen.getByLabelText(/^Email/i), 'b@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))

    // Sign-in waits for sign-out to finish first (serialized cookie order)
    expect(signInWithPassword).not.toHaveBeenCalled()

    resolveSignOut()

    await waitFor(() => {
      expect(screen.getByTestId('signout-scope')).toHaveTextContent('acct-b-signed-in')
      expect(entryNavigate).toHaveBeenCalledWith('/dashboard')
    })
    expect(callOrder).toStrictEqual(['signOut:start', 'signOut:end', 'signIn:start'])
    expect(dashNavigate).not.toHaveBeenCalled()
    overlapHarness.unmount()

    // 2. Unmounted sign-out without newer auth op clears shared scope but does NOT redirect
    let resolveUnmountedSignOut!: () => void
    const unmountedSignOut = vi.fn().mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveUnmountedSignOut = resolve
        }),
    )
    const unmountedNavigate = vi.fn()
    const unmountedQueryClient = createAppQueryClient()
    const unmountedApi = createStubAccountTransport({
      getSession: vi.fn().mockResolvedValue({ accountId: 'acct-unmount', emailVerified: true }),
      signOut: unmountedSignOut,
    })

    const unmountHarness = renderWithAppProviders(
      <>
        <ScopeObserver />
        <ClientDashboardView api={unmountedApi} onNavigate={unmountedNavigate} />
      </>,
      { initialSessionScope: 'acct-unmount', queryClient: unmountedQueryClient },
    )
    expect(await screen.findByRole('heading', { name: 'Dashboard klien' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keluar' }))
    await user.click(screen.getAllByRole('button', { name: 'Keluar' }).at(-1)!)
    await waitFor(() => {
      expect(unmountedSignOut).toHaveBeenCalledTimes(1)
    })

    // User leaves /dashboard before DELETE /session finishes
    unmountHarness.rerender(
      <NuqsTestingAdapter searchParams="">
        <CoreAppProviders initialSessionScope="acct-unmount" queryClient={unmountedQueryClient}>
          <ScopeObserver />
        </CoreAppProviders>
      </NuqsTestingAdapter>,
    )

    resolveUnmountedSignOut()

    await waitFor(() => {
      expect(screen.getByTestId('signout-scope')).toHaveTextContent('anonymous')
    })
    expect(unmountedNavigate).not.toHaveBeenCalled()
    unmountHarness.unmount()
  })

  it('keeps Account B scope active when a queued password reset fails, and serializes valid reset with sign-in in both orders', async () => {
    const user = userEvent.setup()

    function ScopeObserver() {
      const { sessionScope } = useSessionBoundary()
      return <output data-testid="reset-queue-scope">{sessionScope}</output>
    }

    // 1. signIn B queued, then expired reset queued -> B succeeds and activates scope B; failed reset preserves B
    let resolveSignInB!: (value: {
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly session: { readonly accountId: string; readonly emailVerified: boolean }
      readonly sessionExpiresAt: string
    }) => void
    const signInBPromise = new Promise<{
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly session: { readonly accountId: string; readonly emailVerified: boolean }
      readonly sessionExpiresAt: string
    }>(resolve => {
      resolveSignInB = resolve
    })
    const signInWithPassword1 = vi.fn().mockReturnValue(signInBPromise)
    const confirmPasswordResetFail = vi.fn().mockRejectedValueOnce(
      new ApiError({
        code: 'password_reset_token_expired',
        status: 422,
        title: 'Unprocessable Entity',
      }),
    )
    const api1 = createStubAccountTransport({
      confirmPasswordReset: confirmPasswordResetFail,
      signInWithPassword: signInWithPassword1,
    })
    const qc1 = createAppQueryClient()

    const h1 = renderWithAppProviders(
      <>
        <ScopeObserver />
        <AccountEntryView api={api1} onNavigate={vi.fn()} />
      </>,
      { initialSessionScope: 'acct-initial', queryClient: qc1 },
    )
    await user.type(screen.getByLabelText(/^Email/i), 'b@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))
    await waitFor(() => {
      expect(signInWithPassword1).toHaveBeenCalledTimes(1)
    })

    // User navigates to password reset while signIn B is still pending and submits an expired token
    h1.rerender(
      <NuqsTestingAdapter searchParams="">
        <CoreAppProviders initialSessionScope="acct-initial" queryClient={qc1}>
          <ScopeObserver />
          <PasswordResetView api={api1} initialToken="expired-tok-queued" />
        </CoreAppProviders>
      </NuqsTestingAdapter>,
    )
    await user.type(screen.getByLabelText(/^Kata sandi baru/i), 'sandi-baru-aman-2027')
    await user.type(screen.getByLabelText(/^Ulangi kata sandi baru/i), 'sandi-baru-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Simpan kata sandi baru' }))

    // Reset waits behind signIn B
    expect(confirmPasswordResetFail).not.toHaveBeenCalled()

    await act(async () => {
      resolveSignInB({
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        session: { accountId: 'acct-b-kept', emailVerified: true },
        sessionExpiresAt: '2027-01-05T00:00:00Z',
      })
      await signInBPromise
    })

    expect(
      await screen.findByRole('heading', { name: 'Tautan reset sudah kedaluwarsa' }),
    ).toBeInTheDocument()
    expect(confirmPasswordResetFail).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('reset-queue-scope')).toHaveTextContent('acct-b-kept')
    h1.unmount()

    // 2. Valid reset queued, user unmounts and queues signIn B -> reset clears first, then signIn B activates B
    const order2: string[] = []
    let resolveReset2!: () => void
    const confirmPasswordReset2 = vi.fn().mockImplementationOnce(() => {
      order2.push('reset:start')
      return new Promise(resolve => {
        resolveReset2 = () => {
          order2.push('reset:end')
          resolve({
            passwordReset: true,
            returnTo: { fallbackApplied: false, path: '/dashboard' },
            sessionsRevoked: true,
            signInRequired: true,
          })
        }
      })
    })
    const signInWithPassword2 = vi.fn().mockImplementationOnce(async () => {
      order2.push('signIn:start')
      return {
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        session: { accountId: 'acct-b-after-reset', emailVerified: true },
        sessionExpiresAt: '2027-01-05T00:00:00Z',
      }
    })
    const api2 = createStubAccountTransport({
      confirmPasswordReset: confirmPasswordReset2,
      signInWithPassword: signInWithPassword2,
    })
    const qc2 = createAppQueryClient()

    const h2 = renderWithAppProviders(
      <>
        <ScopeObserver />
        <PasswordResetView api={api2} initialToken="valid-tok-first" />
      </>,
      { initialSessionScope: 'acct-a-before-reset', queryClient: qc2 },
    )
    await user.type(screen.getByLabelText(/^Kata sandi baru/i), 'sandi-baru-aman-2027')
    await user.type(screen.getByLabelText(/^Ulangi kata sandi baru/i), 'sandi-baru-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Simpan kata sandi baru' }))
    await waitFor(() => {
      expect(confirmPasswordReset2).toHaveBeenCalledTimes(1)
    })

    // User leaves reset page and signs into B while reset is still in-flight
    h2.rerender(
      <NuqsTestingAdapter searchParams="">
        <CoreAppProviders initialSessionScope="acct-a-before-reset" queryClient={qc2}>
          <ScopeObserver />
          <AccountEntryView api={api2} onNavigate={vi.fn()} />
        </CoreAppProviders>
      </NuqsTestingAdapter>,
    )
    await user.type(screen.getByLabelText(/^Email/i), 'b@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))
    expect(signInWithPassword2).not.toHaveBeenCalled()

    await act(async () => {
      resolveReset2()
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByTestId('reset-queue-scope')).toHaveTextContent('acct-b-after-reset')
    })
    expect(order2).toStrictEqual(['reset:start', 'reset:end', 'signIn:start'])
    h2.unmount()

    // 3. Valid reset running LAST after signIn B unconditionally clears boundary to match cookie deletion
    const confirmPasswordReset3 = vi.fn().mockResolvedValueOnce({
      passwordReset: true,
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      sessionsRevoked: true,
      signInRequired: true,
    })
    const signInWithPassword3 = vi.fn().mockResolvedValueOnce({
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      session: { accountId: 'acct-b-then-reset', emailVerified: true },
      sessionExpiresAt: '2027-01-05T00:00:00Z',
    })
    const api3 = createStubAccountTransport({
      confirmPasswordReset: confirmPasswordReset3,
      signInWithPassword: signInWithPassword3,
    })
    const qc3 = createAppQueryClient()

    const h3 = renderWithAppProviders(
      <>
        <ScopeObserver />
        <AccountEntryView api={api3} onNavigate={vi.fn()} />
      </>,
      { initialSessionScope: 'anonymous', queryClient: qc3 },
    )
    await user.type(screen.getByLabelText(/^Email/i), 'b@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))
    await waitFor(() => {
      expect(screen.getByTestId('reset-queue-scope')).toHaveTextContent('acct-b-then-reset')
    })

    h3.rerender(
      <NuqsTestingAdapter searchParams="">
        <CoreAppProviders initialSessionScope="anonymous" queryClient={qc3}>
          <ScopeObserver />
          <PasswordResetView api={api3} initialToken="valid-tok-last" />
        </CoreAppProviders>
      </NuqsTestingAdapter>,
    )
    await user.type(screen.getByLabelText(/^Kata sandi baru/i), 'sandi-baru-aman-2027')
    await user.type(screen.getByLabelText(/^Ulangi kata sandi baru/i), 'sandi-baru-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Simpan kata sandi baru' }))

    await waitFor(() => {
      expect(screen.getByTestId('reset-queue-scope')).toHaveTextContent('anonymous')
    })
    h3.unmount()
  })

  it('reconciles sessionActive: false verification via authoritative getSession without wiping an unrelated active account or racing a newer commit', async () => {
    const user = userEvent.setup()

    function ScopeObserver() {
      const { sessionScope } = useSessionBoundary()
      return <output data-testid="reconcile-scope">{sessionScope}</output>
    }

    // 1. Account B is active -> verifying Account A returns sessionActive: false -> getSession returns B -> B preserved
    const getSessionB = vi.fn().mockResolvedValue({
      accountId: 'acct-b-unrelated',
      emailVerified: true,
    })
    const confirmA = vi.fn().mockResolvedValue({
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      sessionActive: false,
      verified: true,
    })
    const h1 = renderWithAppProviders(
      <>
        <ScopeObserver />
        <EmailVerificationView
          initialToken="verify-a-while-b-active"
          api={createStubAccountTransport({
            confirmEmailVerification: confirmA,
            getSession: getSessionB,
          })}
        />
      </>,
      { initialSessionScope: 'acct-b-unrelated' },
    )
    expect(await screen.findByRole('heading', { name: 'Verifikasi selesai' })).toBeInTheDocument()
    expect(getSessionB).toHaveBeenCalledWith({ suppressSessionExpiryNotification: true })
    expect(screen.getByTestId('reconcile-scope')).toHaveTextContent('acct-b-unrelated')
    h1.unmount()

    // 2. getSession returns 401 -> clears stale boundary to anonymous
    const getSession401 = vi
      .fn()
      .mockRejectedValue(new ApiError({ code: 'unauthorized', status: 401, title: 'Unauthorized' }))
    const h2 = renderWithAppProviders(
      <>
        <ScopeObserver />
        <EmailVerificationView
          initialToken="verify-a-revoked-401"
          api={createStubAccountTransport({
            getSession: getSession401,
            confirmEmailVerification: vi.fn().mockResolvedValue({
              returnTo: { fallbackApplied: false, path: '/dashboard' },
              sessionActive: false,
              verified: true,
            }),
          })}
        />
      </>,
      { initialSessionScope: 'acct-a-revoked' },
    )
    expect(await screen.findByRole('heading', { name: 'Verifikasi selesai' })).toBeInTheDocument()
    expect(screen.getByTestId('reconcile-scope')).toHaveTextContent('anonymous')
    h2.unmount()

    // 3. Transient 503 on getSession does NOT blindly wipe active boundary
    const getSession503 = vi
      .fn()
      .mockRejectedValue(
        new ApiError({ code: 'service_unavailable', status: 503, title: 'Service Unavailable' }),
      )
    const h3 = renderWithAppProviders(
      <>
        <ScopeObserver />
        <EmailVerificationView
          initialToken="verify-a-transient-503"
          api={createStubAccountTransport({
            getSession: getSession503,
            confirmEmailVerification: vi.fn().mockResolvedValue({
              returnTo: { fallbackApplied: false, path: '/dashboard' },
              sessionActive: false,
              verified: true,
            }),
          })}
        />
      </>,
      { initialSessionScope: 'acct-b-transient' },
    )
    expect(await screen.findByRole('heading', { name: 'Verifikasi selesai' })).toBeInTheDocument()
    expect(screen.getByTestId('reconcile-scope')).toHaveTextContent('acct-b-transient')
    h3.unmount()

    // 4. Slow getSession rejecting with 401 AFTER a newer sign-in commits is ignored
    let rejectSlowGetSession!: (error: Error) => void
    let slowGetSessionPromise!: Promise<never>
    const slowGetSession = vi.fn().mockImplementationOnce(() => {
      slowGetSessionPromise = new Promise((_, reject) => {
        rejectSlowGetSession = reject
      })
      return slowGetSessionPromise
    })
    const signInC = vi.fn().mockResolvedValue({
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      session: { accountId: 'acct-c-newer', emailVerified: true },
      sessionExpiresAt: '2027-01-05T00:00:00Z',
    })
    const sharedApi = createStubAccountTransport({
      getSession: slowGetSession,
      signInWithPassword: signInC,
      confirmEmailVerification: vi.fn().mockResolvedValue({
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        sessionActive: false,
        verified: true,
      }),
    })
    const qc4 = createAppQueryClient()

    const h4 = renderWithAppProviders(
      <>
        <ScopeObserver />
        <EmailVerificationView api={sharedApi} initialToken="verify-slow-getsession" />
      </>,
      { initialSessionScope: 'acct-old', queryClient: qc4 },
    )
    await waitFor(() => {
      expect(slowGetSession).toHaveBeenCalledTimes(1)
    })

    // User leaves and signs into Account C before slow getSession settles
    h4.rerender(
      <NuqsTestingAdapter searchParams="">
        <CoreAppProviders initialSessionScope="acct-old" queryClient={qc4}>
          <ScopeObserver />
          <AccountEntryView api={sharedApi} onNavigate={vi.fn()} />
        </CoreAppProviders>
      </NuqsTestingAdapter>,
    )
    await user.type(screen.getByLabelText(/^Email/i), 'c@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))
    await waitFor(() => {
      expect(screen.getByTestId('reconcile-scope')).toHaveTextContent('acct-c-newer')
    })

    await act(async () => {
      rejectSlowGetSession(
        new ApiError({ code: 'unauthorized', status: 401, title: 'Unauthorized' }),
      )
      await slowGetSessionPromise.catch(() => undefined)
    })

    expect(screen.getByTestId('reconcile-scope')).toHaveTextContent('acct-c-newer')
    h4.unmount()
  })

  it('ignores stale password-reset request resolve and reject callbacks after a #token=B link installs the confirm form', async () => {
    const user = userEvent.setup()

    // Case 1: old request resolves after #token=B arrives -> confirm form stays active & enabled
    let resolveReq1!: (value: { readonly accepted: boolean }) => void
    let req1Promise!: Promise<{ readonly accepted: boolean }>
    const requestReset1 = vi.fn().mockImplementationOnce(() => {
      req1Promise = new Promise(resolve => {
        resolveReq1 = resolve
      })
      return req1Promise
    })

    window.history.replaceState(null, '', '/auth/password-reset')
    const v1 = renderWithAppProviders(
      <PasswordResetView
        api={createStubAccountTransport({ requestPasswordReset: requestReset1 })}
      />,
    )
    await user.type(screen.getByLabelText(/^Email/i), 'nala@example.org')
    await user.click(screen.getByRole('button', { name: 'Kirim tautan reset' }))
    await waitFor(() => {
      expect(requestReset1).toHaveBeenCalledTimes(1)
    })

    window.history.replaceState(null, '', '/auth/password-reset#token=reset-token-B')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(await screen.findByRole('heading', { name: 'Buat kata sandi baru' })).toBeInTheDocument()

    await act(async () => {
      resolveReq1({ accepted: true })
      await req1Promise
    })

    expect(screen.getByRole('heading', { name: 'Buat kata sandi baru' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Cek kotak masukmu' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Simpan kata sandi baru' })).toBeEnabled()
    v1.unmount()

    // Case 2: old request rejects after #token=C arrives -> confirm form stays active without stale error
    let rejectReq2!: (error: Error) => void
    let req2Promise!: Promise<never>
    const requestReset2 = vi.fn().mockImplementationOnce(() => {
      req2Promise = new Promise((_, reject) => {
        rejectReq2 = reject
      })
      return req2Promise
    })

    window.history.replaceState(null, '', '/auth/password-reset')
    const v2 = renderWithAppProviders(
      <PasswordResetView
        api={createStubAccountTransport({ requestPasswordReset: requestReset2 })}
      />,
    )
    await user.type(screen.getByLabelText(/^Email/i), 'nala@example.org')
    await user.click(screen.getByRole('button', { name: 'Kirim tautan reset' }))
    await waitFor(() => {
      expect(requestReset2).toHaveBeenCalledTimes(1)
    })

    window.history.replaceState(null, '', '/auth/password-reset#token=reset-token-C')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(await screen.findByRole('heading', { name: 'Buat kata sandi baru' })).toBeInTheDocument()

    await act(async () => {
      rejectReq2(
        new ApiError({ code: 'service_unavailable', status: 503, title: 'Service Unavailable' }),
      )
      await req2Promise.catch(() => undefined)
    })

    expect(screen.getByRole('heading', { name: 'Buat kata sandi baru' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Simpan kata sandi baru' })).toBeEnabled()
    v2.unmount()
  })

  it('reconciles sessionActive: false via fresh readGen even after a sign-in commits mid-verification, while ignoring reads superseded mid-getSession', async () => {
    const user = userEvent.setup()

    function ScopeObserver() {
      const { sessionScope } = useSessionBoundary()
      return <output data-testid="post-signin-reconcile-scope">{sessionScope}</output>
    }

    // 1. Anonymous verification starts -> sign-in to same account bumps generation -> confirm resolves sessionActive: false -> getSession returns 401 -> boundary cleared
    let resolveConfirm1!: (value: {
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly sessionActive: boolean
      readonly verified: boolean
    }) => void
    let confirm1Promise!: Promise<{
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly sessionActive: boolean
      readonly verified: boolean
    }>
    const confirm1 = vi.fn().mockImplementationOnce(() => {
      confirm1Promise = new Promise(resolve => {
        resolveConfirm1 = resolve
      })
      return confirm1Promise
    })
    const getSession401 = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({ code: 'unauthorized', status: 401, title: 'Unauthorized' }),
      )
    const signInSame = vi.fn().mockResolvedValueOnce({
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      session: { accountId: 'acct-same-revoked', emailVerified: false },
      sessionExpiresAt: '2027-01-05T00:00:00Z',
    })
    const api1 = createStubAccountTransport({
      confirmEmailVerification: confirm1,
      getSession: getSession401,
      signInWithPassword: signInSame,
    })
    const qc1 = createAppQueryClient()

    const h1 = renderWithAppProviders(
      <>
        <ScopeObserver />
        <EmailVerificationView api={api1} initialToken="anon-verify-revokes-same" />
        <AccountEntryView api={api1} onNavigate={vi.fn()} />
      </>,
      { initialSessionScope: 'anonymous', queryClient: qc1 },
    )
    await waitFor(() => {
      expect(confirm1).toHaveBeenCalledTimes(1)
    })

    // User signs into the same account while anonymous confirmation is still in-flight
    await user.type(screen.getByLabelText(/^Email/i), 'same@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))
    await waitFor(() => {
      expect(screen.getByTestId('post-signin-reconcile-scope')).toHaveTextContent(
        'acct-same-revoked',
      )
    })

    // Confirmation finishes and revokes sessions -> must still call getSession() and clear boundary on 401
    await act(async () => {
      resolveConfirm1({
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        sessionActive: false,
        verified: true,
      })
      await confirm1Promise
    })

    await waitFor(() => {
      expect(getSession401).toHaveBeenCalledWith({ suppressSessionExpiryNotification: true })
      expect(screen.getByTestId('post-signin-reconcile-scope')).toHaveTextContent('anonymous')
    })
    h1.unmount()

    // 2. Same timing, but getSession confirms an unrelated active account -> keeps that account active
    let resolveConfirm2!: (value: {
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly sessionActive: boolean
      readonly verified: boolean
    }) => void
    let confirm2Promise!: Promise<{
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly sessionActive: boolean
      readonly verified: boolean
    }>
    const confirm2 = vi.fn().mockImplementationOnce(() => {
      confirm2Promise = new Promise(resolve => {
        resolveConfirm2 = resolve
      })
      return confirm2Promise
    })
    const getSessionOther = vi.fn().mockResolvedValueOnce({
      accountId: 'acct-b-still-valid',
      emailVerified: true,
    })
    const signInOther = vi.fn().mockResolvedValueOnce({
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      session: { accountId: 'acct-b-still-valid', emailVerified: true },
      sessionExpiresAt: '2027-01-05T00:00:00Z',
    })
    const api2 = createStubAccountTransport({
      confirmEmailVerification: confirm2,
      getSession: getSessionOther,
      signInWithPassword: signInOther,
    })
    const qc2 = createAppQueryClient()

    const h2 = renderWithAppProviders(
      <>
        <ScopeObserver />
        <EmailVerificationView api={api2} initialToken="anon-verify-preserves-b" />
        <AccountEntryView api={api2} onNavigate={vi.fn()} />
      </>,
      { initialSessionScope: 'anonymous', queryClient: qc2 },
    )
    await waitFor(() => {
      expect(confirm2).toHaveBeenCalledTimes(1)
    })

    await user.type(screen.getByLabelText(/^Email/i), 'b@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))
    await waitFor(() => {
      expect(screen.getByTestId('post-signin-reconcile-scope')).toHaveTextContent(
        'acct-b-still-valid',
      )
    })

    await act(async () => {
      resolveConfirm2({
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        sessionActive: false,
        verified: true,
      })
      await confirm2Promise
    })

    await waitFor(() => {
      expect(getSessionOther).toHaveBeenCalledWith({ suppressSessionExpiryNotification: true })
    })
    expect(screen.getByTestId('post-signin-reconcile-scope')).toHaveTextContent(
      'acct-b-still-valid',
    )
    h2.unmount()

    // 3. Another sign-in commits WHILE getSession() is in flight -> stale 401 is discarded
    let resolveConfirm3!: (value: {
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly sessionActive: boolean
      readonly verified: boolean
    }) => void
    let confirm3Promise!: Promise<{
      readonly returnTo: { readonly fallbackApplied: boolean; readonly path: string }
      readonly sessionActive: boolean
      readonly verified: boolean
    }>
    const confirm3 = vi.fn().mockImplementationOnce(() => {
      confirm3Promise = new Promise(resolve => {
        resolveConfirm3 = resolve
      })
      return confirm3Promise
    })
    let rejectSlowGetSession3!: (error: Error) => void
    let slowGetSession3Promise!: Promise<never>
    const slowGetSession3 = vi.fn().mockImplementationOnce(() => {
      slowGetSession3Promise = new Promise((_, reject) => {
        rejectSlowGetSession3 = reject
      })
      return slowGetSession3Promise
    })
    const signIn3 = vi
      .fn()
      .mockResolvedValueOnce({
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        session: { accountId: 'acct-first-signin', emailVerified: false },
        sessionExpiresAt: '2027-01-05T00:00:00Z',
      })
      .mockResolvedValueOnce({
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        session: { accountId: 'acct-second-signin', emailVerified: true },
        sessionExpiresAt: '2027-01-05T00:00:00Z',
      })
    const api3 = createStubAccountTransport({
      confirmEmailVerification: confirm3,
      getSession: slowGetSession3,
      signInWithPassword: signIn3,
    })
    const qc3 = createAppQueryClient()

    const h3 = renderWithAppProviders(
      <>
        <ScopeObserver />
        <EmailVerificationView api={api3} initialToken="anon-verify-mid-getsession" />
        <AccountEntryView api={api3} onNavigate={vi.fn()} />
      </>,
      { initialSessionScope: 'anonymous', queryClient: qc3 },
    )
    await waitFor(() => {
      expect(confirm3).toHaveBeenCalledTimes(1)
    })

    await user.type(screen.getByLabelText(/^Email/i), 'first@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Masuk' }))
    await waitFor(() => {
      expect(screen.getByTestId('post-signin-reconcile-scope')).toHaveTextContent(
        'acct-first-signin',
      )
    })

    // Confirm settles -> starts getSession() at generation 1
    await act(async () => {
      resolveConfirm3({
        returnTo: { fallbackApplied: false, path: '/dashboard' },
        sessionActive: false,
        verified: true,
      })
      await confirm3Promise
    })
    await waitFor(() => {
      expect(slowGetSession3).toHaveBeenCalledTimes(1)
    })

    // Newer sign-in commits while getSession() is still pending -> generation 2
    await user.click(screen.getByRole('button', { name: 'Masuk' }))
    await waitFor(() => {
      expect(screen.getByTestId('post-signin-reconcile-scope')).toHaveTextContent(
        'acct-second-signin',
      )
    })

    // Stale getSession() rejects with 401 -> must NOT clear acct-second-signin
    await act(async () => {
      rejectSlowGetSession3(
        new ApiError({ code: 'unauthorized', status: 401, title: 'Unauthorized' }),
      )
      await slowGetSession3Promise.catch(() => undefined)
    })

    expect(screen.getByTestId('post-signin-reconcile-scope')).toHaveTextContent(
      'acct-second-signin',
    )
    h3.unmount()
  })

  it('ignores a stale resend 401 rejection after a replacement #token= link confirms verification', async () => {
    const user = userEvent.setup()

    function ScopeObserver() {
      const { sessionScope } = useSessionBoundary()
      return <output data-testid="resend-flow-scope">{sessionScope}</output>
    }

    let rejectResend!: (error: Error) => void
    let resendPromise!: Promise<never>
    const resendEmailVerification = vi.fn().mockImplementationOnce(() => {
      resendPromise = new Promise((_, reject) => {
        rejectResend = reject
      })
      return resendPromise
    })
    const confirmEmailVerification = vi.fn().mockResolvedValueOnce({
      returnTo: { fallbackApplied: false, path: '/dashboard' },
      sessionActive: true,
      verified: true,
    })

    window.history.replaceState(null, '', '/auth/email-verification')
    const view = renderWithAppProviders(
      <>
        <ScopeObserver />
        <EmailVerificationView
          api={createStubAccountTransport({
            confirmEmailVerification,
            resendEmailVerification,
            getSession: vi.fn().mockResolvedValue({
              accountId: 'acct-resend-race',
              emailVerified: false,
            }),
          })}
        />
      </>,
      { initialSessionScope: 'acct-resend-race' },
    )

    const resendBtn = await screen.findByRole('button', { name: 'Kirim ulang tautan verifikasi' })
    await user.click(resendBtn)
    await waitFor(() => {
      expect(resendEmailVerification).toHaveBeenCalledTimes(1)
    })

    // User opens a valid fragment verification link before the resend request settles
    window.history.replaceState(
      null,
      '',
      '/auth/email-verification#token=valid-fragment-replacement',
    )
    window.dispatchEvent(new HashChangeEvent('hashchange'))

    expect(await screen.findByRole('heading', { name: 'Verifikasi selesai' })).toBeInTheDocument()

    // Stale resend rejects with 401 after confirmation -> must NOT switch to session_required or wipe scope
    await act(async () => {
      rejectResend(new ApiError({ code: 'unauthorized', status: 401, title: 'Unauthorized' }))
      await resendPromise.catch(() => undefined)
    })

    expect(screen.getByRole('heading', { name: 'Verifikasi selesai' })).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Masuk untuk melanjutkan' }),
    ).not.toBeInTheDocument()
    expect(screen.getByTestId('resend-flow-scope')).toHaveTextContent('acct-resend-race')
    view.unmount()
  })
})
