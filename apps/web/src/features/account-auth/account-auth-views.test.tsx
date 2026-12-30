import type { AccountV2Transport } from '@/lib/api/account-v2'

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api'

import { AccountEntryView } from './account-entry-view'
import { ClientDashboardView } from './client-dashboard-view'
import { EmailVerificationView } from './email-verification-view'
import { PasswordResetView } from './password-reset-view'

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

describe('M01.6 Account auth views', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    window.sessionStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('validates login fields with focus recovery, shows gated registration via keyboard ArrowRight without public signup, and enforces safe return fallback', async () => {
    const user = userEvent.setup()
    const signInWithPassword = vi.fn().mockResolvedValue({
      returnTo: { fallbackApplied: true, path: '/dashboard' },
      session: { accountId: '10000000-0000-4000-8000-000000000001', emailVerified: true },
      sessionExpiresAt: '2027-01-05T00:00:00Z',
    })
    const registerPasswordAccount = vi.fn()
    const onNavigate = vi.fn()
    const api = createStubAccountTransport({ registerPasswordAccount, signInWithPassword })

    render(
      <AccountEntryView
        api={api}
        initialReturnTo="https://evil.example/steal"
        onNavigate={onNavigate}
      />,
    )

    expect(screen.getByText(/Tujuan halaman sebelumnya tidak valid/i)).toBeInTheDocument()

    // Gated registration tab activates on keyboard ArrowRight and shows closed message without public signup
    const loginTab = screen.getByRole('tab', { name: 'Login' })
    loginTab.focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByTestId('registration-gated-panel')).toBeInTheDocument()
    expect(
      screen.getByText(/Pendaftaran akun baru dengan kata sandi belum dibuka untuk publik/i),
    ).toBeInTheDocument()
    expect(registerPasswordAccount).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Masuk ke tab Login' }))
    const emailInput = screen.getByLabelText(/^Email$/i)
    expect(emailInput).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Login' }))
    expect(screen.getByText('Masukkan alamat email akunmu.')).toBeInTheDocument()
    expect(emailInput).toHaveFocus()

    await user.type(emailInput, 'client@example.org')
    await user.type(screen.getByLabelText(/^Kata sandi$/i), 'sandi-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Login' }))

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
    const queryView = render(
      <EmailVerificationView
        api={createStubAccountTransport({ confirmEmailVerification: confirmSpy })}
      />,
    )
    expect(
      await screen.findByRole('heading', { name: 'Link verifikasi tidak valid' }),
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

    render(<EmailVerificationView api={api} />)

    expect(await screen.findByRole('heading', { name: 'Verifikasi selesai' })).toBeInTheDocument()
    expect(window.location.hash).toBe('')
    expect(window.location.search).toBe('')
    expect(document.body.textContent).not.toContain('secret-verify-tok-123')
    expect(
      screen.getByText(/Link verifikasi 24 jam tidak membuatmu otomatis login/i),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Login ke akun' })).toHaveAttribute(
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
    const expiredView = render(<EmailVerificationView api={expiredApi} />)
    expect(
      await screen.findByRole('heading', { name: 'Link verifikasi sudah kedaluwarsa' }),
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
    render(<EmailVerificationView api={invalidApi} />)
    expect(
      await screen.findByRole('heading', { name: 'Link verifikasi tidak valid' }),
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
    const firstView = render(
      <EmailVerificationView
        api={createStubAccountTransport({ getSession, resendEmailVerification })}
      />,
    )

    expect(
      await screen.findByRole('heading', { name: 'Cek email untuk verifikasi akun' }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Kirim ulang link verifikasi/i }))
    expect(screen.getByRole('button', { name: /Kirim ulang dalam/i })).toBeDisabled()
    firstView.unmount()

    const alreadyVerifiedApi = createStubAccountTransport({
      getSession,
      resendEmailVerification: vi.fn().mockRejectedValue(
        new ApiError({
          code: 'email_already_verified',
          status: 409,
          title: 'Conflict',
        }),
      ),
    })
    render(<EmailVerificationView api={alreadyVerifiedApi} initialReturnTo="/workspace/inbox" />)
    expect(
      await screen.findByRole('heading', { name: 'Cek email untuk verifikasi akun' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Kirim ulang link verifikasi/i }))
    expect(
      await screen.findByRole('heading', { name: 'Email akunmu sudah terverifikasi' }),
    ).toBeInTheDocument()
    // Private client-only preview never links directly to /workspace/inbox without server authorization
    expect(screen.getByRole('link', { name: 'Buka Dashboard Klien' })).toHaveAttribute(
      'href',
      '/dashboard',
    )
  })

  it('scrubs password reset token from fragment, validates NewPassword, revokes all sessions without auto-login, and handles expired/invalid tokens', async () => {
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

    const happyView = render(<PasswordResetView api={api} />)

    expect(await screen.findByRole('heading', { name: 'Buat kata sandi baru' })).toBeInTheDocument()
    expect(window.location.hash).toBe('')
    expect(document.body.textContent).not.toContain('secret-reset-tok-999')

    await user.type(screen.getByLabelText('Kata sandi baru'), 'pendek')
    await user.type(screen.getByLabelText('Ulangi kata sandi baru'), 'pendek')
    await user.click(screen.getByRole('button', { name: 'Simpan kata sandi baru' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/minimal 12 karakter/i)
    expect(confirmPasswordReset).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText('Kata sandi baru'))
    await user.clear(screen.getByLabelText('Ulangi kata sandi baru'))
    await user.type(screen.getByLabelText('Kata sandi baru'), 'sandi-baru-aman-2027')
    await user.type(screen.getByLabelText('Ulangi kata sandi baru'), 'sandi-baru-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Simpan kata sandi baru' }))

    expect(
      await screen.findByRole('heading', { name: 'Semua sesi aktif sudah dicabut' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Login ulang dengan kata sandi baru' }),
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
    render(<PasswordResetView api={expiredResetApi} />)
    expect(await screen.findByRole('heading', { name: 'Buat kata sandi baru' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Kata sandi baru'), 'sandi-baru-aman-2027')
    await user.type(screen.getByLabelText('Ulangi kata sandi baru'), 'sandi-baru-aman-2027')
    await user.click(screen.getByRole('button', { name: 'Simpan kata sandi baru' }))
    expect(
      await screen.findByRole('heading', { name: 'Link reset sudah kedaluwarsa' }),
    ).toBeInTheDocument()
  })

  it('handles Dashboard 401 session expiry calmly and surfaces honest error if DELETE /session returns 405', async () => {
    const user = userEvent.setup()
    const expiredApi = createStubAccountTransport({
      getSession: vi
        .fn()
        .mockRejectedValue(
          new ApiError({ code: 'unauthorized', status: 401, title: 'Unauthorized' }),
        ),
    })

    const { unmount } = render(<ClientDashboardView api={expiredApi} />)
    expect(
      await screen.findByRole('heading', { name: 'Sesi akunmu sudah habis' }),
    ).toBeInTheDocument()
    unmount()

    const activeApi = createStubAccountTransport({
      getSession: vi.fn().mockResolvedValue({
        accountId: '10000000-0000-4000-8000-000000000001',
        emailVerified: false,
      }),
      signOut: vi
        .fn()
        .mockRejectedValue(
          new ApiError({ code: 'unexpected_error', status: 405, title: 'Method Not Allowed' }),
        ),
    })

    render(<ClientDashboardView api={activeApi} />)
    expect(await screen.findByRole('heading', { name: 'Dashboard Klien' })).toBeInTheDocument()
    expect(screen.getByText('Verifikasi email belum selesai')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Keluar' }))
    const confirmButtons = screen.getAllByRole('button', { name: 'Keluar' })
    const confirmButton = confirmButtons.at(-1)
    expect(confirmButton).toBeDefined()
    await user.click(confirmButton!)

    expect(
      await screen.findByText(/Fitur keluar sesi belum aktif di server saat ini/i),
    ).toBeInTheDocument()
  })
})
