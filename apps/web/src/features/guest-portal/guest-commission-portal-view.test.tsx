import type { ReactNode } from 'react'

import type { GuestCommission } from '@/lib/api'

import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import {
  ApiError,
  createMockApiTransport,
  MOCK_CLARIFICATION_COMMISSION_ID,
  MOCK_EXPIRED_TOKEN,
  MOCK_PROPOSAL_COMMISSION_ID,
  MOCK_PROPOSAL_TOKEN,
} from '@/lib/api'

import { GuestCommissionPortalView } from './guest-commission-portal-view'

const mockRouter = { push: vi.fn(), replace: vi.fn() }

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}))

function renderWithToast(ui: ReactNode) {
  return render(<ToastProvider>{ui}</ToastProvider>)
}

describe('GuestCommissionPortalView', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    mockRouter.push.mockReset()
    mockRouter.replace.mockReset()
  })

  it.each(['on load', 'on an open portal'])('redeems an emailed fragment link %s', async when => {
    const api = createMockApiTransport()
    const originalPath = window.location.pathname
    const path = `/commissions/${MOCK_PROPOSAL_COMMISSION_ID}`
    const fragment = '#token=demo-token-proposal-v1'
    window.history.replaceState(null, '', when === 'on load' ? path + fragment : path)

    try {
      renderWithToast(
        <GuestCommissionPortalView api={api} commissionId={MOCK_PROPOSAL_COMMISSION_ID} />,
      )
      if (when === 'on an open portal') {
        await screen.findByRole('button', { name: 'Kirim ulang tautan verifikasi' })
        window.location.hash = fragment
      }

      expect(await screen.findByRole('button', { name: 'Terima Proposal' })).toBeInTheDocument()
      expect(window.location.hash).toBe('')
    } finally {
      window.history.replaceState(null, '', originalPath)
    }
  })

  it('shows progress while a new fragment link replaces an expired link in the same tab', async () => {
    const api = createMockApiTransport()
    const originalPath = window.location.pathname
    const path = `/commissions/${MOCK_PROPOSAL_COMMISSION_ID}`
    const verify = api.verifyGuestClient.bind(api)
    const pendingVerification = Promise.withResolvers<void>()
    vi.spyOn(api, 'verifyGuestClient').mockImplementation(async (id, input) => {
      if (input.token === MOCK_PROPOSAL_TOKEN) {
        await pendingVerification.promise
      }
      await verify(id, input)
    })
    window.history.replaceState(null, '', `${path}#token=${MOCK_EXPIRED_TOKEN}`)

    try {
      renderWithToast(
        <GuestCommissionPortalView api={api} commissionId={MOCK_PROPOSAL_COMMISSION_ID} />,
      )
      expect(await screen.findByText(/telah kedaluwarsa \(berlaku 15 menit\)/i)).toBeInTheDocument()
      window.location.hash = `token=${MOCK_PROPOSAL_TOKEN}`

      expect(await screen.findByText('Memverifikasi tautan akses Anda…')).toBeInTheDocument()
      expect(screen.queryByText(/telah kedaluwarsa \(berlaku 15 menit\)/i)).not.toBeInTheDocument()
      pendingVerification.resolve()

      expect(await screen.findByRole('button', { name: 'Terima Proposal' })).toBeInTheDocument()
      expect(window.location.hash).toBe('')
    } finally {
      window.history.replaceState(null, '', originalPath)
    }
  })

  it('renders original Brief, private attachment download with retry on failure, Proposal Version with dynamic currency, and accepts Proposal via ConfirmDialog', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_PROPOSAL_COMMISSION_ID],
    })
    const onDownloadFile = vi.fn()

    // Override active proposal currency to USD to verify dynamic currency formatting (no hardcoded Rp)
    const baseCommission = await api.getGuestCommission(MOCK_PROPOSAL_COMMISSION_ID)
    const usdCommission: GuestCommission = {
      ...baseCommission,
      activeProposalVersion: baseCommission.activeProposalVersion
        ? {
            ...baseCommission.activeProposalVersion,
            terms: {
              ...baseCommission.activeProposalVersion.terms,
              amount: 24_500,
              currency: 'USD',
              extraRevisionPrice: 3500,
            },
          }
        : undefined,
    }
    vi.spyOn(api, 'getGuestCommission').mockResolvedValueOnce(usdCommission)

    renderWithToast(
      <GuestCommissionPortalView
        api={api}
        commissionId={MOCK_PROPOSAL_COMMISSION_ID}
        onDownloadFile={onDownloadFile}
      />,
    )

    expect(
      await screen.findByRole('heading', { name: 'Ilustrasi Avatar Karakter' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Dina Maharani')).toBeInTheDocument()
    expect(screen.getByText('referensi-palet-dina.png')).toBeInTheDocument()
    expect(screen.getByText('Proposal Versi 1')).toBeInTheDocument()
    expect(screen.getAllByText(/US\$/).length).toBeGreaterThan(0)
    expect(screen.getByText('Mata uang: USD')).toBeInTheDocument()
    expect(screen.getByText('Sketsa')).toBeInTheDocument()
    expect(screen.getByText('Satu berkas PNG 2048 × 2048 piksel')).toBeInTheDocument()

    // Attachment download error -> retry succeeds
    const downloadSpy = vi.spyOn(api, 'getCommissionFileDownload').mockRejectedValueOnce(
      new ApiError({
        code: 'storage_unavailable',
        detail: 'Tautan unduh kedaluwarsa.',
        status: 503,
        title: 'Service Unavailable',
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Unduh referensi-palet-dina.png' }))
    expect(await screen.findByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
    downloadSpy.mockRestore()

    await user.click(screen.getByRole('button', { name: 'Coba lagi' }))
    await waitFor(() => {
      expect(onDownloadFile).toHaveBeenCalledWith(
        expect.stringContaining('data:image/svg+xml'),
        'referensi-palet-dina.png',
      )
    })

    // Accept Proposal via ConfirmDialog
    await user.click(screen.getByRole('button', { name: 'Terima Proposal' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Terima Proposal Versi 1?' }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Terima & sepakati Proposal' }))
    expect(
      await screen.findByRole('heading', { name: 'Kesepakatan & Progres Proyek' }),
    ).toBeInTheDocument()
    expect(screen.getAllByText('Belum dimulai').length).toBeGreaterThanOrEqual(4)
  })

  it('enforces required note for RequestChanges and records Decline/RequestChanges cleanly', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_PROPOSAL_COMMISSION_ID],
    })

    renderWithToast(
      <GuestCommissionPortalView api={api} commissionId={MOCK_PROPOSAL_COMMISSION_ID} />,
    )

    expect(await screen.findByText('Proposal Versi 1')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tolak / Minta perubahan' }))

    expect(
      await screen.findByRole('dialog', { name: /Tolak atau minta perubahan/i }),
    ).toBeInTheDocument()

    // Default choice is RequestChanges: submitting empty note must show validation error
    await user.click(screen.getByRole('button', { name: 'Kirim permintaan perubahan' }))
    expect(screen.getByText(/Tuliskan catatan perubahan yang Anda inginkan/i)).toBeInTheDocument()

    await user.type(
      screen.getByLabelText(/Catatan perubahan untuk desainer/i),
      'Mohon percepat jadwal pengiriman 2 hari lebih awal.',
    )
    await user.click(screen.getByRole('button', { name: 'Kirim permintaan perubahan' }))

    expect(
      await screen.findByText('Permintaan perubahan untuk Proposal v1 telah dicatat'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Proposal Versi 1')).not.toBeInTheDocument()
  })

  it('submits Clarification reply and ignores stale GET responses via requestVersionRef race guard', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_CLARIFICATION_COMMISSION_ID],
    })

    renderWithToast(
      <GuestCommissionPortalView api={api} commissionId={MOCK_CLARIFICATION_COMMISSION_ID} />,
    )

    expect(
      await screen.findByRole('heading', { name: 'Klarifikasi Menunggu Jawaban Anda' }),
    ).toBeInTheDocument()

    // Empty submission warns user
    await user.click(screen.getByRole('button', { name: 'Kirim jawaban klarifikasi' }))
    expect(screen.getByText('Jawaban klarifikasi belum diisi')).toBeInTheDocument()

    // Simulate a slow refresh GET that resolves AFTER clarification reply completes
    let resolveSlowRefresh!: (value: GuestCommission) => void
    const staleSnapshot = await api.getGuestCommission(MOCK_CLARIFICATION_COMMISSION_ID)
    vi.spyOn(api, 'getGuestCommission').mockImplementationOnce(
      () =>
        new Promise<GuestCommission>(resolve => {
          resolveSlowRefresh = resolve
        }),
    )

    // Kick off slow refresh
    await user.click(screen.getByRole('button', { name: 'Muat ulang' }))

    // Meanwhile fill and submit clarification reply
    const answerInputs = screen.getAllByPlaceholderText('Tuliskan jawaban Anda di sini')
    await user.type(answerInputs[0]!, 'Untuk promosi Instagram dan kemasan gelas kopi.')
    await user.click(screen.getByRole('button', { name: 'Kirim jawaban klarifikasi' }))

    expect(await screen.findByText('Klarifikasi Telah Dijawab')).toBeInTheDocument()

    // Now resolve the stale GET returning Pending clarification — it MUST NOT overwrite Answered,
    // AND the header refresh button must clear its loading state cleanly!
    await act(async () => {
      resolveSlowRefresh(staleSnapshot)
    })

    expect(screen.getByText('Klarifikasi Telah Dijawab')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Kirim jawaban klarifikasi' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeEnabled()
  })

  it('preserves unsent Clarification answers on transient 503 refresh failure and distinguishes Closed commission from Bypassed clarification', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_CLARIFICATION_COMMISSION_ID],
    })

    const { unmount } = renderWithToast(
      <GuestCommissionPortalView api={api} commissionId={MOCK_CLARIFICATION_COMMISSION_ID} />,
    )

    expect(
      await screen.findByRole('heading', { name: 'Klarifikasi Menunggu Jawaban Anda' }),
    ).toBeInTheDocument()

    const firstTextarea = screen.getAllByPlaceholderText('Tuliskan jawaban Anda di sini')[0]!
    await user.type(firstTextarea, 'Draf jawaban yang belum dikirim')

    vi.spyOn(api, 'getGuestCommission').mockRejectedValueOnce(
      new ApiError({
        code: 'service_unavailable',
        detail: 'Server sementara sibuk.',
        status: 503,
        title: 'Service Unavailable',
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Muat ulang' }))
    expect(await screen.findByText('Koneksi ke server terganggu')).toBeInTheDocument()
    // ClarificationPanel stayed mounted with unsent draft intact
    expect(firstTextarea).toHaveValue('Draf jawaban yang belum dikirim')

    unmount()

    // Closed commission with Pending clarification must NOT say "Klarifikasi Dilewati Desainer"
    const baseClarification = await api.getGuestCommission(MOCK_CLARIFICATION_COMMISSION_ID)
    vi.spyOn(api, 'getGuestCommission').mockResolvedValueOnce({
      ...baseClarification,
      status: 'Closed',
    })

    renderWithToast(
      <GuestCommissionPortalView api={api} commissionId={MOCK_CLARIFICATION_COMMISSION_ID} />,
    )

    expect(
      await screen.findByRole('heading', { name: 'Klarifikasi Tidak Lagi Dapat Dijawab' }),
    ).toBeInTheDocument()
    expect(screen.queryByText('Klarifikasi Dilewati Desainer')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Kirim jawaban klarifikasi' }),
    ).not.toBeInTheDocument()
  })

  it('ticks Proposal validity countdown and automatically transitions both card and header badges to expired state when time runs out', async () => {
    vi.useFakeTimers()
    const baseNow = Date.parse('2026-12-24T00:00:00Z')
    vi.setSystemTime(baseNow)

    const api = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_PROPOSAL_COMMISSION_ID],
      now: () => Date.now(),
    })

    // Proposal expires in 2 seconds
    const commission = await api.getGuestCommission(MOCK_PROPOSAL_COMMISSION_ID)
    vi.spyOn(api, 'getGuestCommission').mockResolvedValueOnce({
      ...commission,
      activeProposalVersion: commission.activeProposalVersion
        ? {
            ...commission.activeProposalVersion,
            expiresAt: new Date(baseNow + 2000).toISOString(),
          }
        : undefined,
    })

    renderWithToast(
      <GuestCommissionPortalView api={api} commissionId={MOCK_PROPOSAL_COMMISSION_ID} />,
    )

    await act(async () => {
      await Promise.resolve()
    })

    expect(screen.getByText('2 detik')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Terima Proposal' })).toBeEnabled()

    // Advance 3 seconds -> countdown hits expired, both header & card ProposalStatusBadge switch to Expired
    await act(async () => {
      vi.advanceTimersByTime(3000)
    })

    expect(screen.getByText('Proposal sudah kedaluwarsa')).toBeInTheDocument()
    expect(screen.getAllByText('Kedaluwarsa').length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText('Berlaku')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Terima Proposal' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Tolak / Minta perubahan' })).toBeDisabled()
  })
})
