import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import {
  ApiError,
  createMockApiTransport,
  MOCK_EXPIRED_TOKEN,
  MOCK_PROPOSAL_COMMISSION_ID,
  MOCK_PROPOSAL_TOKEN,
  MOCK_RATE_LIMIT_COMMISSION_ID,
  MOCK_USED_TOKEN,
} from '@/lib/api'

import { GuestCommissionPortalView } from './guest-commission-portal-view'
import { GuestVerificationView } from './guest-verification-view'

const mockRouter = { push: vi.fn(), replace: vi.fn() }

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}))

describe('GuestVerificationView and unauthenticated portal protection', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    mockRouter.push.mockReset()
    mockRouter.replace.mockReset()
  })

  it('redeems single-use token only once under React StrictMode and redirects to private commission portal', async () => {
    const api = createMockApiTransport()
    const verifySpy = vi.spyOn(api, 'verifyGuestClient')
    const onVerified = vi.fn()

    globalThis.window.history.replaceState(
      null,
      '',
      `/commissions/${MOCK_PROPOSAL_COMMISSION_ID}/verify?token=${MOCK_PROPOSAL_TOKEN}`,
    )

    render(
      <StrictMode>
        <GuestVerificationView
          api={api}
          commissionId={MOCK_PROPOSAL_COMMISSION_ID}
          token={MOCK_PROPOSAL_TOKEN}
          onVerified={onVerified}
        />
      </StrictMode>,
    )

    await waitFor(() => {
      expect(onVerified).toHaveBeenCalledWith(`/commissions/${MOCK_PROPOSAL_COMMISSION_ID}`)
    })

    // Critical single-use protection: StrictMode double-effect must NOT call POST /verify twice
    expect(verifySpy).toHaveBeenCalledTimes(1)
    // Token scrubbed from browser address bar
    expect(globalThis.window.location.search).toBe('')
  })

  it('handles expired and used tokens with friendly Indonesian message and allows resending magic link', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()

    const { rerender } = render(
      <GuestVerificationView
        api={api}
        commissionId={MOCK_PROPOSAL_COMMISSION_ID}
        token={MOCK_EXPIRED_TOKEN}
      />,
    )

    expect(await screen.findByText(/telah kedaluwarsa \(berlaku 15 menit\)/i)).toBeInTheDocument()

    // Resend produces privacy-safe confirmation + demo helper banner in demo mode
    await user.click(screen.getByRole('button', { name: /Kirim ulang tautan verifikasi/i }))
    expect(await screen.findByText('Permintaan kirim ulang diterima')).toBeInTheDocument()
    expect(screen.getByText('Tautan verifikasi demo baru tersedia')).toBeInTheDocument()

    // Used token renders distinct friendly guidance
    rerender(
      <GuestVerificationView
        api={api}
        commissionId={MOCK_PROPOSAL_COMMISSION_ID}
        token={MOCK_USED_TOKEN}
      />,
    )
    expect(
      await screen.findByText(/hanya dapat digunakan satu kali dan sudah dipakai/i),
    ).toBeInTheDocument()
  })

  it('handles 429 rate limit on resend with Retry-After seconds', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()

    render(
      <GuestVerificationView
        api={api}
        commissionId={MOCK_RATE_LIMIT_COMMISSION_ID}
        reason="unauthenticated"
      />,
    )

    await user.click(screen.getByRole('button', { name: /Kirim ulang tautan verifikasi/i }))
    expect(await screen.findByText(/Tunggu 30 detik sebelum mencoba lagi/i)).toBeInTheDocument()
  })

  it('prompts verification without revealing ANY private Commission details on unauthenticated visit', async () => {
    const api = createMockApiTransport()

    render(
      <ToastProvider>
        <GuestCommissionPortalView api={api} commissionId={MOCK_PROPOSAL_COMMISSION_ID} />
      </ToastProvider>,
    )

    expect(
      await screen.findByRole('heading', {
        name: 'Verifikasi diperlukan untuk membuka portal ini',
      }),
    ).toBeInTheDocument()

    // Zero private data leaked from the seeded commission
    expect(screen.queryByText('Ilustrasi Avatar Karakter')).not.toBeInTheDocument()
    expect(screen.queryByText('Dina Maharani')).not.toBeInTheDocument()
    expect(screen.queryByText('dina.demo@example.com')).not.toBeInTheDocument()
    expect(screen.queryByText(/350\.000/)).not.toBeInTheDocument()
    expect(screen.queryByText('referensi-palet-dina.png')).not.toBeInTheDocument()
  })

  it('evicts WeakMap dedupe entry on transient 503 failure so user can retry verification safely', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()
    const verifySpy = vi.spyOn(api, 'verifyGuestClient').mockRejectedValueOnce(
      new ApiError({
        code: 'service_unavailable',
        detail: 'Server sementara tidak tersedia.',
        status: 503,
        title: 'Service Unavailable',
      }),
    )
    const onVerified = vi.fn()

    render(
      <GuestVerificationView
        api={api}
        commissionId={MOCK_PROPOSAL_COMMISSION_ID}
        token={MOCK_PROPOSAL_TOKEN}
        onVerified={onVerified}
      />,
    )

    const retryButton = await screen.findByRole('button', { name: /Coba verifikasi lagi/i })
    await user.click(retryButton)

    await waitFor(() => {
      expect(onVerified).toHaveBeenCalledWith(`/commissions/${MOCK_PROPOSAL_COMMISSION_ID}`)
    })
    expect(verifySpy).toHaveBeenCalledTimes(2)
  })
})
