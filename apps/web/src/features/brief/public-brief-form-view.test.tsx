import type { ReactNode } from 'react'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import { ApiError, createMockApiTransport, MOCK_DESIGNER_SLUG } from '@/lib/api'

import { PublicBriefFormView } from './public-brief-form-view'

function renderWithToast(ui: ReactNode) {
  return render(<ToastProvider>{ui}</ToastProvider>)
}

describe('PublicBriefFormView', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('submits required/optional fields, custom questions, and reference uploads (copying FileList before clearing) and renders demo magic-link banner', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    // Add all 3 custom question types on a fresh open service in USD to verify exact minor-unit budget scaling
    await api.updateWorkspace({ currency: 'USD', intakeOpen: true })
    await api.createService({
      basePrice: 12_000,
      commercialUsageFee: { type: 'fixed', amount: 5000 },
      description: 'Ilustrasi editorial kustom untuk publikasi digital.',
      estimatedTurnaroundDays: 6,
      intakeOpen: true,
      policySelection: { source: 'workspaceDefault' },
      rushFee: null,
      slug: 'editorial-kustom',
      title: 'Ilustrasi Editorial Kustom',
      briefQuestions: [
        {
          key: 'gaya-warna',
          type: 'short_text',
          prompt: 'Nuansa warna utama yang diinginkan?',
          required: true,
        },
        {
          key: 'catatan-tambahan',
          type: 'long_text',
          prompt: 'Ceritakan referensi suasana atau cerita visualnya.',
          required: false,
        },
        {
          key: 'tujuan-pakai',
          type: 'single_choice',
          options: ['Pribadi', 'Komersial'],
          prompt: 'Tujuan penggunaan ilustrasi?',
          required: true,
        },
      ],
    })

    const submitSpy = vi.spyOn(api, 'submitBrief')

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="editorial-kustom"
      />,
    )

    expect(
      await screen.findByRole('heading', { name: /Ajukan brief · Ilustrasi Editorial Kustom/i }),
    ).toBeInTheDocument()
    expect(screen.getByText('Mengirim brief belum mengonfirmasi pemesanan')).toBeInTheDocument()
    expect(screen.getByText('Mata uang layanan: USD')).toBeInTheDocument()

    // Validate on submit without disabling button
    const submitBtn = screen.getByRole('button', { name: 'Kirim brief' })
    expect(submitBtn).toBeEnabled()
    await user.click(submitBtn)
    expect(screen.getByText('Masukkan nama lengkap atau nama panggilan Anda.')).toBeInTheDocument()

    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Sari Wulandari')
    await user.type(screen.getByLabelText(/Alamat email/i), 'sari@example.com')
    await user.type(
      screen.getByLabelText(/Deskripsi proyek/i),
      'Ilustrasi editorial ukuran poster digital dengan gaya hangat.',
    )

    // Date and exact string-scaled budget (150.25 USD -> 15025 cents)
    const deadlineInput = screen.getByLabelText(/Tenggat waktu pilihan/i)
    fireEvent.change(deadlineInput, { target: { value: '2026-12-30' } })
    await user.type(screen.getByLabelText(/Anggaran pilihan/i), '150.25')

    // Answer custom questions (short_text, long_text, single_choice)
    await user.type(screen.getByLabelText(/Nuansa warna utama/i), 'Biru navy dan krem')
    await user.type(screen.getByLabelText(/Ceritakan referensi suasana/i), 'Suasana sore santai')
    await user.click(screen.getByRole('combobox', { name: /Tujuan penggunaan ilustrasi/i }))
    await user.click(await screen.findByRole('option', { name: 'Komersial' }))

    // Attach 2 valid files (PNG + PDF) and reject an unsupported file / >10MB file
    const fileInput = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    const pngFile = new File(['png-bytes'], 'moodboard.png', { type: 'image/png' })
    const pdfFile = new File(['%PDF-1.7'], 'panduan.pdf', { type: 'application/pdf' })
    const oversizedFile = new File(['x'], 'terlalu-besar.jpg', { type: 'image/jpeg' })
    Object.defineProperty(oversizedFile, 'size', { value: 10_500_000 })

    await user.upload(fileInput, [pngFile, pdfFile, oversizedFile])
    expect(fileInput.value).toBe('')
    expect(screen.getByText('moodboard.png')).toBeInTheDocument()
    expect(screen.getByText('panduan.pdf')).toBeInTheDocument()
    expect(screen.getByText(/melebihi batas ukuran/i)).toBeInTheDocument()

    await user.click(submitBtn)

    expect(await screen.findByText('Brief Anda telah diterima')).toBeInTheDocument()
    expect(screen.getByText('Tautan verifikasi mode demo tersedia')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Buka tautan verifikasi/i })).toHaveAttribute(
      'href',
      expect.stringContaining('/verify?token='),
    )

    expect(submitSpy).toHaveBeenCalledWith(
      MOCK_DESIGNER_SLUG,
      'editorial-kustom',
      expect.objectContaining({
        budget: { amount: 15_025, currency: 'USD' },
        clientEmail: 'sari@example.com',
        clientName: 'Sari Wulandari',
        preferredDeadline: '2026-12-30',
        answers: [
          { questionKey: 'gaya-warna', value: 'Biru navy dan krem' },
          { questionKey: 'catatan-tambahan', value: 'Suasana sore santai' },
          { questionKey: 'tujuan-pakai', value: 'Komersial' },
        ],
        attachments: [
          expect.objectContaining({ claimToken: expect.any(String), fileId: expect.any(String) }),
          expect.objectContaining({ claimToken: expect.any(String), fileId: expect.any(String) }),
        ],
      }),
    )
  })

  it('guides guests back to the existing portal when the receipt has no inline link', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()
    vi.spyOn(api, 'submitBrief').mockResolvedValueOnce({
      commissionId: '20000000-0000-4000-8000-000000009999',
      commissionUrl: '/commissions/20000000-0000-4000-8000-000000009999',
    })

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Budi')
    await user.type(screen.getByLabelText(/Alamat email/i), 'budi@example.com')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Maskot kedai teh')
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))

    expect(await screen.findByText('Brief Anda telah diterima')).toBeInTheDocument()
    expect(screen.queryByText('Tautan verifikasi mode demo tersedia')).not.toBeInTheDocument()
    expect(screen.getByText(/Jika email belum tiba/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Buka halaman portal komisi' })).toHaveAttribute(
      'href',
      '/commissions/20000000-0000-4000-8000-000000009999',
    )
  })

  it('disables form submission when Service intake is closed', async () => {
    const api = createMockApiTransport()

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="poster-acara"
      />,
    )

    expect(
      await screen.findByText('Penerimaan brief untuk layanan ini sedang ditutup'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Penerimaan sedang ditutup' })).toBeDisabled()
  })

  it('handles 409 intake closed mid-fill by disabling submit and showing a clear error', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()
    vi.spyOn(api, 'submitBrief').mockRejectedValueOnce(
      new ApiError({
        code: 'service_intake_closed',
        detail: 'Intake ditutup.',
        status: 409,
        title: 'Conflict',
      }),
    )

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Rina')
    await user.type(screen.getByLabelText(/Alamat email/i), 'rina@example.com')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Maskot brand kopi')
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Penerimaan sedang ditutup' })).toBeDisabled()
    })
    expect(
      screen.getByText('Penerimaan brief untuk layanan ini sedang ditutup'),
    ).toBeInTheDocument()
  })

  it('preserves exact single_choice option whitespace and uploads octet-stream PDF via resolved MIME type', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    await api.createService({
      basePrice: 300_000,
      commercialUsageFee: { type: 'fixed', amount: 100_000 },
      description: 'Layanan uji opsi spasi dan unggahan octet-stream.',
      estimatedTurnaroundDays: 3,
      intakeOpen: true,
      policySelection: { source: 'workspaceDefault' },
      rushFee: null,
      slug: 'uji-spasi-mime',
      title: 'Layanan Uji Spasi & MIME',
      briefQuestions: [
        {
          key: 'pilihan-spasi',
          type: 'single_choice',
          options: [' Pribadi ', 'Komersial'],
          prompt: 'Pilih lisensi',
          required: true,
        },
      ],
    })
    const submitSpy = vi.spyOn(api, 'submitBrief')

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="uji-spasi-mime"
      />,
    )

    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Nadia')
    await user.type(screen.getByLabelText(/Alamat email/i), 'nadia@example.com')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Ilustrasi karakter sederhana')
    await user.click(screen.getByRole('combobox', { name: /Pilih lisensi/i }))
    await user.click(await screen.findByRole('option', { name: /Pribadi/i }))

    const fileInput = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    const octetPdf = new File(['%PDF-1.7 fallback'], 'referensi.pdf', {
      type: 'application/octet-stream',
    })
    await user.upload(fileInput, [octetPdf])
    expect(screen.getByText('referensi.pdf')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    expect(await screen.findByText('Brief Anda telah diterima')).toBeInTheDocument()
    expect(submitSpy).toHaveBeenCalledWith(
      MOCK_DESIGNER_SLUG,
      'uji-spasi-mime',
      expect.objectContaining({
        answers: [{ questionKey: 'pilihan-spasi', value: ' Pribadi ' }],
      }),
    )
  })

  it('rechecks cached attachment claims against current time and refreshes claims that expire mid-upload', async () => {
    const user = userEvent.setup()
    let currentNow = Date.parse('2026-12-24T00:00:00Z')
    vi.spyOn(Date, 'now').mockImplementation(() => currentNow)

    const api = createMockApiTransport({ now: () => currentNow })
    const origCreateUpload = api.createBriefUpload.bind(api)
    let reserveCount = 0
    const createUploadSpy = vi
      .spyOn(api, 'createBriefUpload')
      .mockImplementation(async (designer, service, payload) => {
        reserveCount += 1
        const res = await origCreateUpload(designer, service, payload)
        if (reserveCount === 1) {
          // First upload claim expires in 20s (valid initially, expires after 25s advance)
          return { ...res, claimExpiresAt: new Date(currentNow + 20_000).toISOString() }
        }
        if (reserveCount === 2) {
          // Second file upload takes 25s, aging out file 1's claim before submit
          currentNow += 25_000
          return { ...res, claimExpiresAt: new Date(currentNow + 600_000).toISOString() }
        }
        return { ...res, claimExpiresAt: new Date(currentNow + 600_000).toISOString() }
      })

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Tono')
    await user.type(screen.getByLabelText(/Alamat email/i), 'tono@example.com')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Maskot untuk kafe')

    const fileInput = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    const fileA = new File(['aaa'], 'a.png', { type: 'image/png' })
    const fileB = new File(['bbb'], 'b.png', { type: 'image/png' })
    await user.upload(fileInput, [fileA, fileB])

    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    expect(await screen.findByText('Brief Anda telah diterima')).toBeInTheDocument()
    // File A (1st), File B (2nd, advances clock +25s), File A refreshed before submit (3rd)
    expect(createUploadSpy).toHaveBeenCalledTimes(3)
  })
})
