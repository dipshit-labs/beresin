import type { ReactNode } from 'react'

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import {
  ApiError,
  createMockApiTransport,
  MOCK_FINAL_DELIVERY_COMMISSION_ID,
  MOCK_IN_REVIEW_COMMISSION_ID,
} from '@/lib/api'

import { GuestCommissionPortalView } from './guest-commission-portal-view'

const mockRouter = { push: vi.fn(), replace: vi.fn() }

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}))

function renderWithToast(ui: ReactNode) {
  return render(<ToastProvider>{ui}</ToastProvider>)
}

describe('GuestCommissionPortalView — Post-Agreement Project sections (D4)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    mockRouter.push.mockReset()
    mockRouter.replace.mockReset()
  })

  it('never leaks private Project data when unauthenticated (401/403)', async () => {
    const api = createMockApiTransport({ initiallyVerifiedCommissionIds: [] })

    renderWithToast(
      <GuestCommissionPortalView api={api} commissionId={MOCK_IN_REVIEW_COMMISSION_ID} />,
    )

    expect(await screen.findByText(/Verifikasi akses/i)).toBeInTheDocument()
    expect(screen.queryByText('avatar-pewarnaan-v2.png')).not.toBeInTheDocument()
    expect(
      screen.queryByText('Penawaran Perubahan Menunggu Keputusan Anda'),
    ).not.toBeInTheDocument()
  })

  it('supports routine comments without changing revision count, Change Offer comparison & acceptance, Formal Review Request changes + soft warning, and preserves unsent drafts on 503 refresh', async () => {
    const user = userEvent.setup()
    const onDownloadFile = vi.fn()
    const api = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_IN_REVIEW_COMMISSION_ID],
    })

    renderWithToast(
      <GuestCommissionPortalView
        api={api}
        commissionId={MOCK_IN_REVIEW_COMMISSION_ID}
        onDownloadFile={onDownloadFile}
      />,
    )

    // Active Agreement vs Pending Change Offer side-by-side comparison
    expect(
      await screen.findByText('Penawaran Perubahan Menunggu Keputusan Anda'),
    ).toBeInTheDocument()
    expect(screen.getByText('Ketentuan Aktif Saat Ini')).toBeInTheDocument()
    expect(screen.getByText('Usulan Perubahan Baru')).toBeInTheDocument()
    expect(screen.getAllByText(/Rp 350\.000/).length).toBeGreaterThan(0)
    expect(screen.getByText(/Rp 525\.000/)).toBeInTheDocument()

    // Download private work version file with retry
    const downloadSpy = vi.spyOn(api, 'getCommissionFileDownload').mockRejectedValueOnce(
      new ApiError({
        code: 'storage_unavailable',
        status: 503,
        title: 'Service Unavailable',
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Unduh avatar-pewarnaan-v2.png' }))
    expect(await screen.findByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
    downloadSpy.mockRestore()
    await user.click(screen.getByRole('button', { name: 'Coba lagi' }))
    await waitFor(() => {
      expect(onDownloadFile).toHaveBeenCalledWith(
        expect.stringContaining('data:image/svg+xml'),
        'avatar-pewarnaan-v2.png',
      )
    })

    // Type draft review note, then trigger transient 503 refresh -> draft stays intact & Muat ulang re-enables
    const reviewNoteInput = screen.getByLabelText(/Catatan keputusan tinjauan Versi #2/i)
    await user.type(reviewNoteInput, 'Mohon cerahkan sedikit warna latar pastelnya.')

    vi.spyOn(api, 'getGuestCommission').mockRejectedValueOnce(
      new ApiError({
        code: 'service_unavailable',
        status: 503,
        title: 'Service Unavailable',
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Muat ulang' }))
    expect(await screen.findByText('Koneksi ke server terganggu')).toBeInTheDocument()
    expect(reviewNoteInput).toHaveValue('Mohon cerahkan sedikit warna latar pastelnya.')
    expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeEnabled()

    // Post routine comment -> usedRevisions remains 1/2
    await user.type(
      screen.getByLabelText('Komentar pada Versi #2'),
      'Terima kasih, progres kacamata sudah pas.',
    )
    const commentButtons = screen.getAllByRole('button', { name: 'Kirim komentar' })
    await user.click(commentButtons[0]!)
    expect(await screen.findByText('Terima kasih, progres kacamata sudah pas.')).toBeInTheDocument()
    expect(screen.getByText('Revisi terpakai: 1/2')).toBeInTheDocument()

    // Formal Review: Request changes increments usedRevisions 1/2 -> 2/2 and triggers soft warning
    await user.click(screen.getByRole('button', { name: 'Minta perubahan' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Minta perubahan untuk Versi #2?' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ya, kirim permintaan perubahan' }))
    expect(
      await screen.findByText(/Batas revisi termasuk telah tercapai \(2\/2\)/i),
    ).toBeInTheDocument()

    // Accept Change Offer via ConfirmDialog -> active terms update to Rp 525.000 while original Agreement remains distinct
    await user.click(screen.getByRole('button', { name: 'Terima perubahan' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Terima Penawaran Perubahan?' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ya, terima perubahan' }))
    expect(await screen.findByText('Penawaran Perubahan diterima')).toBeInTheDocument()
    expect(screen.getAllByText(/Rp 525\.000/).length).toBeGreaterThan(0)
    expect(screen.getByText('Ketentuan Kesepakatan Awal (Agreement Asli)')).toBeInTheDocument()
    expect(screen.getByText(/Rp 350\.000/)).toBeInTheDocument()
  })

  it('supports Declining a Change Offer without altering active terms and explicit Final Delivery acceptance marking Project & Commission Completed', async () => {
    const user = userEvent.setup()

    // 1. Decline Change Offer keeps active terms unchanged
    const declineApi = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_IN_REVIEW_COMMISSION_ID],
    })
    const { unmount } = renderWithToast(
      <GuestCommissionPortalView api={declineApi} commissionId={MOCK_IN_REVIEW_COMMISSION_ID} />,
    )
    await screen.findByText('Penawaran Perubahan Menunggu Keputusan Anda')
    await user.click(screen.getByRole('button', { name: 'Tolak perubahan' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Tolak Penawaran Perubahan?' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ya, tolak perubahan' }))
    expect(await screen.findByText('Penawaran Perubahan ditolak')).toBeInTheDocument()
    expect(screen.getAllByText(/Rp 350\.000/).length).toBeGreaterThan(0)
    unmount()

    // 2. Explicit Final Delivery acceptance marks Project & Commission Completed and disables mutations
    const deliveryApi = createMockApiTransport({
      initiallyAuthenticated: true,
      initiallyVerifiedCommissionIds: [MOCK_FINAL_DELIVERY_COMMISSION_ID],
    })
    renderWithToast(
      <GuestCommissionPortalView
        api={deliveryApi}
        commissionId={MOCK_FINAL_DELIVERY_COMMISSION_ID}
      />,
    )

    expect(await screen.findByText('Menunggu penerimaan akhir Anda')).toBeInTheDocument()
    expect(screen.getByText('key-visual-final-cmyk-a2.pdf')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Terima hasil akhir' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Terima hasil akhir proyek ini?' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ya, terima hasil akhir & selesaikan' }))

    expect(await screen.findByText('Proyek & Komisi Selesai')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Terima hasil akhir' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Kirim komentar' })).not.toBeInTheDocument()
  })

  it('validates required note on Formal Review and records Approve without incrementing usedRevisions or completing the Project', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_IN_REVIEW_COMMISSION_ID],
    })

    renderWithToast(
      <GuestCommissionPortalView api={api} commissionId={MOCK_IN_REVIEW_COMMISSION_ID} />,
    )

    await screen.findByText('Tinjauan Formal Menunggu Keputusan Anda')

    // Clicking Setujui or Minta perubahan with whitespace-only note shows validation error
    const noteInput = screen.getByLabelText(/Catatan keputusan tinjauan Versi #2/i)
    await user.type(noteInput, '   ')
    await user.click(screen.getByRole('button', { name: 'Setujui versi ini' }))
    expect(screen.getByText(/Tuliskan catatan singkat persetujuan/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Minta perubahan' }))
    expect(screen.getByText(/Tuliskan catatan perubahan yang dibutuhkan/i)).toBeInTheDocument()

    // Enter valid note and approve via ConfirmDialog
    await user.clear(noteInput)
    await user.type(noteInput, 'Warna dan ekspresi karakter sudah sesuai harapan.')
    await user.click(screen.getByRole('button', { name: 'Setujui versi ini' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Setujui Versi #2?' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ya, setujui versi ini' }))

    expect(await screen.findByText('Disetujui klien')).toBeInTheDocument()
    // Revision count stayed 1/2 and project is NOT Completed
    expect(screen.getByText('Revisi terpakai: 1/2')).toBeInTheDocument()
    expect(screen.queryByText('Proyek & Komisi Selesai')).not.toBeInTheDocument()
  })

  it('closes open Final Delivery and Change Offer confirmation dialogs when an in-flight refresh replaces the target entity ID', async () => {
    const user = userEvent.setup()

    // 1. Final Delivery replaced while dialog is open -> dialog closes and never accepts replacement
    const deliveryApi = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_FINAL_DELIVERY_COMMISSION_ID],
    })
    const acceptDeliverySpy = vi.spyOn(deliveryApi, 'acceptProjectFinalDelivery')
    const baseDeliveryComm = await deliveryApi.getGuestCommission(MOCK_FINAL_DELIVERY_COMMISSION_ID)
    let resolveDeliveryRefresh!: (value: typeof baseDeliveryComm) => void
    vi.spyOn(deliveryApi, 'getGuestCommission')
      .mockResolvedValueOnce(baseDeliveryComm)
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveDeliveryRefresh = resolve
          }),
      )

    const { unmount } = renderWithToast(
      <GuestCommissionPortalView
        api={deliveryApi}
        commissionId={MOCK_FINAL_DELIVERY_COMMISSION_ID}
      />,
    )
    await screen.findByText('Menunggu penerimaan akhir Anda')

    // Start refresh, then open confirmation dialog for delivery A
    await user.click(screen.getByRole('button', { name: 'Muat ulang' }))
    await user.click(screen.getByRole('button', { name: 'Terima hasil akhir' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Terima hasil akhir proyek ini?' }),
    ).toBeInTheDocument()

    // Refresh completes with replacement delivery B
    await act(async () => {
      resolveDeliveryRefresh({
        ...baseDeliveryComm,
        project: {
          ...baseDeliveryComm.project!,
          finalDelivery: {
            ...baseDeliveryComm.project!.finalDelivery!,
            id: '2a000000-0000-4000-8000-999999999999',
          },
        },
      })
    })

    await waitFor(() => {
      expect(
        screen.queryByRole('alertdialog', { name: 'Terima hasil akhir proyek ini?' }),
      ).not.toBeInTheDocument()
    })
    expect(acceptDeliverySpy).not.toHaveBeenCalled()
    unmount()

    // 2. Change Offer replaced while dialog is open -> dialog closes and never submits replacement
    const offerApi = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_IN_REVIEW_COMMISSION_ID],
    })
    const decideOfferSpy = vi.spyOn(offerApi, 'decideProjectChangeOffer')
    const baseOfferComm = await offerApi.getGuestCommission(MOCK_IN_REVIEW_COMMISSION_ID)
    let resolveOfferRefresh!: (value: typeof baseOfferComm) => void
    vi.spyOn(offerApi, 'getGuestCommission')
      .mockResolvedValueOnce(baseOfferComm)
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveOfferRefresh = resolve
          }),
      )

    renderWithToast(
      <GuestCommissionPortalView api={offerApi} commissionId={MOCK_IN_REVIEW_COMMISSION_ID} />,
    )
    await screen.findByText('Penawaran Perubahan Menunggu Keputusan Anda')

    await user.click(screen.getByRole('button', { name: 'Muat ulang' }))
    await user.click(screen.getByRole('button', { name: 'Terima perubahan' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Terima Penawaran Perubahan?' }),
    ).toBeInTheDocument()

    await act(async () => {
      resolveOfferRefresh({
        ...baseOfferComm,
        project: {
          ...baseOfferComm.project!,
          changeOffers: [
            {
              ...baseOfferComm.project!.changeOffers[0]!,
              id: '29000000-0000-4000-8000-999999999999',
              proposedTerms: { amount: 999_000 },
            },
          ],
        },
      })
    })

    await waitFor(() => {
      expect(
        screen.queryByRole('alertdialog', { name: 'Terima Penawaran Perubahan?' }),
      ).not.toBeInTheDocument()
    })
    expect(decideOfferSpy).not.toHaveBeenCalled()
  })

  it('deduplicates delayed comment responses and preserves acknowledged comments across older decision snapshots', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_IN_REVIEW_COMMISSION_ID],
    })
    const baseComm = await api.getGuestCommission(MOCK_IN_REVIEW_COMMISSION_ID)
    const targetVersion = baseComm.project!.workVersions[1]!
    const existingComment = targetVersion.comments[0]!

    // Returning an already-present comment ID must not create duplicate entries
    vi.spyOn(api, 'createGuestWorkVersionComment').mockResolvedValueOnce(existingComment)

    // Decision snapshot without a newly added comment must preserve already-acknowledged comment
    const newComment = {
      id: '27200000-0000-4000-8000-999999999991',
      authorRole: 'client' as const,
      body: 'Komentar klien yang sudah diakui',
      createdAt: '2026-12-25T02:00:00Z',
    }
    vi.spyOn(api, 'createGuestWorkVersionComment').mockResolvedValueOnce(newComment)
    vi.spyOn(api, 'decideProjectChangeOffer').mockResolvedValueOnce({
      ...baseComm.project!,
      changeOffers: baseComm.project!.changeOffers.map(offer => ({
        ...offer,
        decidedAt: '2026-12-25T02:01:00Z',
        status: 'Declined',
      })),
    })

    renderWithToast(
      <GuestCommissionPortalView api={api} commissionId={MOCK_IN_REVIEW_COMMISSION_ID} />,
    )
    await screen.findByText('Penawaran Perubahan Menunggu Keputusan Anda')

    const commentInput = screen.getByLabelText('Komentar pada Versi #2')
    await user.type(commentInput, 'Duplikat')
    await user.click(screen.getAllByRole('button', { name: 'Kirim komentar' })[0]!)
    await waitFor(() => {
      expect(screen.getAllByText(existingComment.body)).toHaveLength(1)
    })

    await user.type(commentInput, 'Komentar klien yang sudah diakui')
    await user.click(screen.getAllByRole('button', { name: 'Kirim komentar' })[0]!)
    expect(await screen.findByText('Komentar klien yang sudah diakui')).toBeInTheDocument()

    // Decline Change Offer returns snapshot predating newComment -> newComment stays visible
    await user.click(screen.getByRole('button', { name: 'Tolak perubahan' }))
    await user.click(screen.getByRole('button', { name: 'Ya, tolak perubahan' }))
    expect(await screen.findByText('Penawaran Perubahan ditolak')).toBeInTheDocument()
    expect(screen.getByText('Komentar klien yang sudah diakui')).toBeInTheDocument()
  })

  it('preserves acknowledged Change Offer acceptance and updated terms when an older Formal Review response arrives late', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_IN_REVIEW_COMMISSION_ID],
    })
    const baseComm = await api.getGuestCommission(MOCK_IN_REVIEW_COMMISSION_ID)
    const baseProject = baseComm.project!

    // Simulate Review decision returning a stale snapshot that still shows Change Offer Pending & old amount 450.000
    let resolveDelayedReview!: (value: typeof baseProject) => void
    vi.spyOn(api, 'decideProjectReview').mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveDelayedReview = resolve
        }),
    )

    renderWithToast(
      <GuestCommissionPortalView api={api} commissionId={MOCK_IN_REVIEW_COMMISSION_ID} />,
    )
    await screen.findByText('Penawaran Perubahan Menunggu Keputusan Anda')

    // 1. Start Formal Review Request changes (delayed response)
    await user.type(
      screen.getByLabelText(/Catatan keputusan tinjauan Versi #2/i),
      'Mohon koreksi bayangan.',
    )
    await user.click(screen.getByRole('button', { name: 'Minta perubahan' }))
    await user.click(screen.getByRole('button', { name: 'Ya, kirim permintaan perubahan' }))

    // 2. While review is in flight, accept the pending Change Offer (resolves immediately -> Rp 525.000)
    fireEvent.click(screen.getByRole('button', { name: 'Terima perubahan', hidden: true }))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Ya, terima perubahan', hidden: true }),
    )
    expect(await screen.findByText('Penawaran Perubahan diterima')).toBeInTheDocument()
    expect(
      screen.queryByText('Penawaran Perubahan Menunggu Keputusan Anda'),
    ).not.toBeInTheDocument()

    // 3. Delayed Review response resolves carrying pre-offer-acceptance snapshot (Pending offer & amount 350.000)
    const staleReviewSnapshot = {
      ...baseProject,
      revisionLimitReached: true,
      usedRevisions: 2,
      workVersions: baseProject.workVersions.map(version => ({
        ...version,
        reviews: version.reviews.map(review =>
          review.status === 'Pending'
            ? {
                ...review,
                decidedAt: '2026-12-25T03:00:00Z',
                decisionNote: 'Mohon koreksi bayangan.',
                status: 'Changes Requested' as const,
              }
            : review,
        ),
      })),
    }

    await act(async () => {
      resolveDelayedReview(staleReviewSnapshot)
    })

    // Both decisions must be preserved: Change Offer stays Accepted (Rp 525.000, no pending offer card) AND revision count is 2/2
    expect(
      screen.queryByText('Penawaran Perubahan Menunggu Keputusan Anda'),
    ).not.toBeInTheDocument()
    expect(screen.getAllByText(/525\.000/).length).toBeGreaterThanOrEqual(1)
    expect(await screen.findByText('Revisi terpakai: 2/2')).toBeInTheDocument()
  })

  it('recovers focus to formal-review and comment textareas when validation or server submission fails', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({
      initiallyVerifiedCommissionIds: [MOCK_IN_REVIEW_COMMISSION_ID],
    })

    renderWithToast(
      <GuestCommissionPortalView api={api} commissionId={MOCK_IN_REVIEW_COMMISSION_ID} />,
    )

    const reviewNoteTextarea = await screen.findByLabelText(/Catatan keputusan tinjauan Versi #2/i)
    await user.click(screen.getByRole('button', { name: 'Minta perubahan' }))
    expect(reviewNoteTextarea).toHaveFocus()
    expect(reviewNoteTextarea).toHaveAttribute('aria-invalid', 'true')

    const commentTextarea = screen.getByLabelText('Komentar pada Versi #2')
    const commentButtons = screen.getAllByRole('button', { name: 'Kirim komentar' })
    await user.click(commentButtons[0]!)
    expect(commentTextarea).toHaveFocus()
    expect(commentTextarea).toHaveAttribute('aria-invalid', 'true')
    expect(commentTextarea).toHaveAccessibleDescription('Tuliskan komentar sebelum mengirim.')

    vi.spyOn(api, 'createGuestWorkVersionComment').mockRejectedValueOnce(
      new ApiError({
        code: 'service_unavailable',
        status: 503,
        title: 'Service Unavailable',
      }),
    )
    await user.type(commentTextarea, 'Catatan uji galat server.')
    await user.click(commentButtons[0]!)

    await waitFor(() => {
      expect(commentTextarea).toHaveAttribute('aria-invalid', 'true')
      expect(commentTextarea).toHaveFocus()
    })
  })
})
