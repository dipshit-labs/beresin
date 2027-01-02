import type { ReactNode } from 'react'

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import { ApiError, createMockApiTransport, MOCK_DESIGNER_SLUG } from '@/lib/api'

import { loadBriefDraft, markReturnedFromAuth, saveBriefDraft } from './brief-draft-storage'
import { PublicBriefFormView } from './public-brief-form-view'

function renderWithToast(ui: ReactNode) {
  return render(<ToastProvider>{ui}</ToastProvider>)
}

describe('PublicBriefFormView', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    window.sessionStorage.clear()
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
      await screen.findByRole('heading', {
        name: /Ajukan brief untuk Ilustrasi Editorial Kustom/i,
      }),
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
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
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
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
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

  it('restores recoverable Brief data and valid attachment claims after auth return without auto-submitting or replacing unaffected files', async () => {
    const user = userEvent.setup()
    const now = Date.now()
    const api = createMockApiTransport()

    // Reserve a real mock attachment claim before auth interruption so the valid claim survives intact
    const validFile = new File(['%PDF-1.7'], 'moodboard.pdf', { type: 'application/pdf' })
    const validReservation = await api.createBriefUpload(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot', {
      contentType: 'application/pdf',
      fileName: 'moodboard.pdf',
      sizeBytes: validFile.size,
    })
    await api.uploadFileToPresignedUrl(validReservation.upload, validFile)

    const submitSpy = vi.spyOn(api, 'submitBrief')
    const createUploadSpy = vi.spyOn(api, 'createBriefUpload')

    saveBriefDraft(
      MOCK_DESIGNER_SLUG,
      'ilustrasi-maskot',
      {
        answers: {},
        budgetInput: '450000',
        clientEmail: 'raka@example.org',
        clientName: 'Raka Mahendra',
        description: 'Poster konser akustik ukuran A3 300 DPI dengan palet hangat.',
        preferredDeadline: '2027-01-20',
      },
      [
        {
          claimExpiresAt: new Date(now + 20 * 60 * 1000).toISOString(),
          claimToken: validReservation.claimToken,
          contentType: 'application/pdf',
          fileId: validReservation.upload.fileId,
          fileName: 'moodboard.pdf',
          sizeBytes: 180_000,
        },
        {
          claimExpiresAt: new Date(now - 60 * 1000).toISOString(),
          claimToken: 'expired-claim-to-replace',
          contentType: 'image/png',
          fileId: 'file-expired-only',
          fileName: 'sketsa-awal.png',
          sizeBytes: 90_000,
        },
      ],
    )
    markReturnedFromAuth(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    // Brief fields & saved attachments restored, ZERO auto-submit on return
    expect(await screen.findByText('Draf brief dipulihkan')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Raka Mahendra')).toBeInTheDocument()
    expect(
      screen.getByDisplayValue('Poster konser akustik ukuran A3 300 DPI dengan palet hangat.'),
    ).toBeInTheDocument()
    expect(screen.getByText('moodboard.pdf')).toBeInTheDocument()
    expect(screen.getByText('Siap dipakai')).toBeInTheDocument()
    expect(screen.getByText('sketsa-awal.png')).toBeInTheDocument()
    expect(screen.getByText('Kedaluwarsa')).toBeInTheDocument()
    expect(submitSpy).not.toHaveBeenCalled()

    // Replace ONLY the expired file; moodboard.pdf stays untouched
    const replaceInput = screen.getByLabelText('Unggah ulang sketsa-awal.png')
    const freshPng = new File(['fresh-png'], 'sketsa-baru.png', { type: 'image/png' })
    await user.upload(replaceInput, freshPng)

    expect(await screen.findByText('sketsa-baru.png')).toBeInTheDocument()
    expect(createUploadSpy).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    expect(await screen.findByText('Brief Anda telah diterima')).toBeInTheDocument()

    // Unaffected valid claim is forwarded as-is alongside the replaced claim
    expect(submitSpy).toHaveBeenCalledWith(
      MOCK_DESIGNER_SLUG,
      'ilustrasi-maskot',
      expect.objectContaining({
        attachments: [
          {
            claimToken: validReservation.claimToken,
            fileId: validReservation.upload.fileId,
          },
          expect.objectContaining({ claimToken: expect.any(String), fileId: expect.any(String) }),
        ],
      }),
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    )
  })

  it('persists newly uploaded attachment claims into sessionStorage when submission is interrupted (e.g. 401) so returning preserves them without re-uploading', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()
    const createUploadSpy = vi.spyOn(api, 'createBriefUpload')
    const submitSpy = vi.spyOn(api, 'submitBrief').mockRejectedValueOnce(
      new ApiError({
        code: 'unauthorized',
        detail: 'A valid Account session is required.',
        status: 401,
        title: 'Unauthorized',
      }),
    )

    const firstRender = renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Nadia')
    await user.type(screen.getByLabelText(/Alamat email/i), 'nadia@example.org')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Maskot studio ilustrasi')

    const fileInput = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    const pngFile = new File(['png-bytes'], 'referensi-utama.png', { type: 'image/png' })
    await user.upload(fileInput, [pngFile])

    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    expect(await screen.findByText('Siap dipakai')).toBeInTheDocument()
    expect(createUploadSpy).toHaveBeenCalledTimes(1)
    firstRender.unmount()

    // Return after auth -> saved attachment is restored and submitted without re-uploading
    markReturnedFromAuth(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')
    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    expect(await screen.findByText('Draf brief dipulihkan')).toBeInTheDocument()
    expect(screen.getByText('referensi-utama.png')).toBeInTheDocument()
    expect(screen.getByText('Siap dipakai')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    expect(await screen.findByText('Brief Anda telah diterima')).toBeInTheDocument()
    expect(createUploadSpy).toHaveBeenCalledTimes(1)
    expect(submitSpy).toHaveBeenCalledTimes(2)
  })

  it('retains unuploaded files when a later upload fails so retry uploads the failed file and submits both claims', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()
    const origCreateUpload = api.createBriefUpload.bind(api)
    let bAttempts = 0
    const createUploadSpy = vi
      .spyOn(api, 'createBriefUpload')
      .mockImplementation(async (designer, service, payload) => {
        if (payload.fileName === 'b.png') {
          bAttempts += 1
          if (bAttempts === 1) {
            throw new ApiError({
              code: 'service_unavailable',
              detail: 'Temporary upload outage.',
              status: 503,
              title: 'Service Unavailable',
            })
          }
        }
        return origCreateUpload(designer, service, payload)
      })
    const submitSpy = vi.spyOn(api, 'submitBrief')

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Rina')
    await user.type(screen.getByLabelText(/Alamat email/i), 'rina@example.org')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Maskot untuk dua varian stiker')

    const fileInput = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    const fileA = new File(['aaa'], 'a.png', { type: 'image/png' })
    const fileB = new File(['bbb'], 'b.png', { type: 'image/png' })
    await user.upload(fileInput, [fileA, fileB])

    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))

    // A is promoted to saved attachments, while failed B stays selected in the dropzone
    expect(await screen.findByText('Siap dipakai')).toBeInTheDocument()
    expect(screen.getByText('a.png')).toBeInTheDocument()
    expect(screen.getByText('b.png')).toBeInTheDocument()
    expect(submitSpy).not.toHaveBeenCalled()

    // Retry uploads ONLY B and submits BOTH A and B claims
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    expect(await screen.findByText('Brief Anda telah diterima')).toBeInTheDocument()
    expect(createUploadSpy).toHaveBeenCalledTimes(3) // A (1st), B fail (2nd), B retry (3rd)
    expect(submitSpy).toHaveBeenCalledWith(
      MOCK_DESIGNER_SLUG,
      'ilustrasi-maskot',
      expect.objectContaining({
        attachments: [
          expect.objectContaining({ claimToken: expect.any(String), fileId: expect.any(String) }),
          expect.objectContaining({ claimToken: expect.any(String), fileId: expect.any(String) }),
        ],
      }),
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    )
  })

  it('renders a stable error target and focuses the replacement input after a saved claim expires while idle', async () => {
    const user = userEvent.setup()
    let currentNow = Date.parse('2026-12-24T00:00:00Z')
    vi.spyOn(Date, 'now').mockImplementation(() => currentNow)
    const api = createMockApiTransport({ now: () => currentNow })

    saveBriefDraft(
      MOCK_DESIGNER_SLUG,
      'ilustrasi-maskot',
      {
        answers: {},
        budgetInput: '',
        clientEmail: 'dina@example.org',
        clientName: 'Dina',
        description: 'Ilustrasi karakter bergaya hangat untuk avatar kanal.',
        preferredDeadline: '',
      },
      [
        {
          claimExpiresAt: new Date(currentNow + 60_000).toISOString(),
          claimToken: 'initially-valid-claim',
          contentType: 'image/png',
          fileId: 'file-expires-idle',
          fileName: 'idle-expire.png',
          sizeBytes: 12_000,
        },
      ],
    )

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    expect(await screen.findByText('idle-expire.png')).toBeInTheDocument()
    expect(screen.getByText('Siap dipakai')).toBeInTheDocument()
    expect(screen.queryByLabelText('Unggah ulang idle-expire.png')).not.toBeInTheDocument()

    // Claim expires while the form sits idle (upload slots remain: 1 of 5 saved)
    currentNow += 90_000
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))

    const replaceInput = await screen.findByLabelText('Unggah ulang idle-expire.png')
    const errorNode = document.getElementById('brief-saved-attachments-error')
    expect(errorNode).not.toBeNull()
    expect(replaceInput).toHaveAttribute('aria-describedby', 'brief-saved-attachments-error')
    expect(replaceInput).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => {
      expect(replaceInput).toHaveFocus()
    })
  })

  it('rechecks saved claims after new uploads settle and preserves fresh uploads if a saved claim expired mid-upload', async () => {
    const user = userEvent.setup()
    let currentNow = Date.parse('2026-12-24T00:00:00Z')
    vi.spyOn(Date, 'now').mockImplementation(() => currentNow)
    const api = createMockApiTransport({ now: () => currentNow })
    const origCreateUpload = api.createBriefUpload.bind(api)

    vi.spyOn(api, 'createBriefUpload').mockImplementation(async (designer, service, payload) => {
      currentNow += 25_000
      return origCreateUpload(designer, service, payload)
    })
    const submitSpy = vi.spyOn(api, 'submitBrief')

    saveBriefDraft(
      MOCK_DESIGNER_SLUG,
      'ilustrasi-maskot',
      {
        answers: {},
        budgetInput: '',
        clientEmail: 'dina@example.org',
        clientName: 'Dina',
        description: 'Ilustrasi karakter bergaya hangat untuk avatar kanal.',
        preferredDeadline: '',
      },
      [
        {
          // 20s left -> passes 15s initial buffer, expires after 25s new upload
          claimExpiresAt: new Date(currentNow + 20_000).toISOString(),
          claimToken: 'saved-expiring-mid-upload',
          contentType: 'image/png',
          fileId: 'file-saved-20s',
          fileName: 'saved-20s.png',
          sizeBytes: 12_000,
        },
      ],
    )

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    expect(await screen.findByText('saved-20s.png')).toBeInTheDocument()
    const fileInput = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    await user.upload(fileInput, [new File(['fresh'], 'new-upload.png', { type: 'image/png' })])

    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))

    expect(await screen.findByLabelText('Unggah ulang saved-20s.png')).toBeInTheDocument()
    expect(screen.getByText('new-upload.png')).toBeInTheDocument()
    expect(submitSpy).not.toHaveBeenCalled()
  })

  it('invalidates only targeted rejected saved claims on brief_upload_claim_invalid and makes generic rejected claims replaceable', async () => {
    const user = userEvent.setup()
    const now = Date.now()
    const api = createMockApiTransport()

    // Reserve a real claim for the unaffected file so retry succeeds cleanly
    const keepFile = new File(['%PDF-1.7'], 'keep.pdf', { type: 'application/pdf' })
    const keepRes = await api.createBriefUpload(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot', {
      contentType: 'application/pdf',
      fileName: 'keep.pdf',
      sizeBytes: keepFile.size,
    })
    await api.uploadFileToPresignedUrl(keepRes.upload, keepFile)

    const submitSpy = vi.spyOn(api, 'submitBrief').mockRejectedValueOnce(
      new ApiError({
        code: 'brief_upload_claim_invalid',
        detail: 'Claim at /attachments/1 is invalid.',
        errors: [{ message: 'Invalid claim', pointer: '/attachments/1' }],
        status: 422,
        title: 'Unprocessable Entity',
      }),
    )

    saveBriefDraft(
      MOCK_DESIGNER_SLUG,
      'ilustrasi-maskot',
      {
        answers: {},
        budgetInput: '',
        clientEmail: 'raka@example.org',
        clientName: 'Raka',
        description: 'Ilustrasi karakter dengan dua lampiran tersimpan.',
        preferredDeadline: '',
      },
      [
        {
          claimExpiresAt: new Date(now + 20 * 60 * 1000).toISOString(),
          claimToken: keepRes.claimToken,
          contentType: 'application/pdf',
          fileId: keepRes.upload.fileId,
          fileName: 'keep.pdf',
          sizeBytes: keepFile.size,
        },
        {
          claimExpiresAt: new Date(now + 20 * 60 * 1000).toISOString(),
          claimToken: 'stale-server-rejected-claim',
          contentType: 'image/png',
          fileId: 'file-rejected-only',
          fileName: 'rejected.png',
          sizeBytes: 90_000,
        },
      ],
    )

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    expect(await screen.findByText('keep.pdf')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))

    // Only rejected.png becomes replaceable; keep.pdf stays valid
    const replaceRejected = await screen.findByLabelText('Unggah ulang rejected.png')
    expect(screen.queryByLabelText('Unggah ulang keep.pdf')).not.toBeInTheDocument()
    expect(screen.getByText('Siap dipakai')).toBeInTheDocument()

    await user.upload(replaceRejected, new File(['fresh-ok'], 'fixed.png', { type: 'image/png' }))
    expect(await screen.findByText('fixed.png')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    expect(await screen.findByText('Brief Anda telah diterima')).toBeInTheDocument()
    expect(submitSpy).toHaveBeenCalledTimes(2)
  })

  it('tracks concurrent expired-attachment replacements independently without re-enabling row A when row B starts', async () => {
    const user = userEvent.setup()
    const now = Date.now()
    const api = createMockApiTransport()
    const origCreateUpload = api.createBriefUpload.bind(api)

    let releaseA!: () => void
    let releaseB!: () => void
    vi.spyOn(api, 'createBriefUpload').mockImplementation(async (designer, service, payload) => {
      const res = await origCreateUpload(designer, service, payload)
      if (payload.fileName === 'replace-a.png') {
        await new Promise<void>(resolve => {
          releaseA = resolve
        })
      } else if (payload.fileName === 'replace-b.png') {
        await new Promise<void>(resolve => {
          releaseB = resolve
        })
      }
      return res
    })

    saveBriefDraft(
      MOCK_DESIGNER_SLUG,
      'ilustrasi-maskot',
      {
        answers: {},
        budgetInput: '',
        clientEmail: 'raka@example.org',
        clientName: 'Raka',
        description: 'Dua lampiran kedaluwarsa yang diganti bersamaan.',
        preferredDeadline: '',
      },
      [
        {
          claimExpiresAt: new Date(now - 60_000).toISOString(),
          claimToken: 'expired-a',
          contentType: 'image/png',
          fileId: 'file-exp-a',
          fileName: 'exp-a.png',
          sizeBytes: 10_000,
        },
        {
          claimExpiresAt: new Date(now - 60_000).toISOString(),
          claimToken: 'expired-b',
          contentType: 'image/png',
          fileId: 'file-exp-b',
          fileName: 'exp-b.png',
          sizeBytes: 10_000,
        },
      ],
    )

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    const inputA = await screen.findByLabelText('Unggah ulang exp-a.png')
    const inputB = screen.getByLabelText('Unggah ulang exp-b.png')

    await user.upload(inputA, new File(['a1'], 'replace-a.png', { type: 'image/png' }))
    expect(inputA).toBeDisabled()
    expect(inputB).toBeEnabled()

    // Starting B must NOT re-enable A
    await user.upload(inputB, new File(['b1'], 'replace-b.png', { type: 'image/png' }))
    expect(inputA).toBeDisabled()
    expect(inputB).toBeDisabled()

    // Completing A must NOT clear B's disabled state
    releaseA()
    expect(await screen.findByText('replace-a.png')).toBeInTheDocument()
    expect(inputB).toBeDisabled()

    releaseB()
    expect(await screen.findByText('replace-b.png')).toBeInTheDocument()
  })

  it('clears the submitted draft after unmount when revision matches (including after claim checkpoints) and preserves newer edits on remount', async () => {
    const user = userEvent.setup()

    // Case 1: submitBrief succeeds after unmount (after checkpointing A & B) -> draft is cleared
    const api1 = createMockApiTransport()
    let resolveSubmit1!: (value: {
      readonly commissionId: string
      readonly commissionUrl: string
    }) => void
    vi.spyOn(api1, 'submitBrief').mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveSubmit1 = resolve
        }),
    )

    const view1 = renderWithToast(
      <PublicBriefFormView
        api={api1}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Sari')
    await user.type(screen.getByLabelText(/Alamat email/i), 'sari@example.org')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Maskot untuk kafe kopi lokal')

    const input1 = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    await user.upload(input1, [
      new File(['a'], 'ref-a.png', { type: 'image/png' }),
      new File(['b'], 'ref-b.png', { type: 'image/png' }),
    ])

    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    await waitFor(() => {
      expect(api1.submitBrief).toHaveBeenCalledTimes(1)
    })
    // Both claims were checkpointed before submitBrief settled
    expect(loadBriefDraft(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')?.attachments).toHaveLength(2)

    // Unmount while submitBrief is pending
    view1.unmount()

    resolveSubmit1({
      commissionId: '20000000-0000-4000-8000-000000001111',
      commissionUrl: '/commissions/20000000-0000-4000-8000-000000001111',
    })

    await waitFor(() => {
      expect(loadBriefDraft(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')).toBeNull()
    })

    // Case 2: user returns and edits draft on a new mount before old submitBrief resolves -> newer draft kept
    const api2 = createMockApiTransport()
    let resolveSubmit2!: (value: {
      readonly commissionId: string
      readonly commissionUrl: string
    }) => void
    let submit2Promise!: Promise<{
      readonly commissionId: string
      readonly commissionUrl: string
    }>
    vi.spyOn(api2, 'submitBrief').mockImplementationOnce(() => {
      submit2Promise = new Promise(resolve => {
        resolveSubmit2 = resolve
      })
      return submit2Promise
    })

    const view2a = renderWithToast(
      <PublicBriefFormView
        api={api2}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Budi')
    await user.type(screen.getByLabelText(/Alamat email/i), 'budi@example.org')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Versi awal brief')
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    await waitFor(() => {
      expect(api2.submitBrief).toHaveBeenCalledTimes(1)
    })
    view2a.unmount()

    // New mount restores and edits the draft (advancing contentRevision)
    const view2b = renderWithToast(
      <PublicBriefFormView
        api={api2}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    const descInput = await screen.findByLabelText(/Deskripsi proyek/i)
    await user.type(descInput, ' revisi terbaru')
    await waitFor(() => {
      expect(loadBriefDraft(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')?.values.description).toContain(
        'revisi terbaru',
      )
    })

    // Old submitBrief resolves late -> must NOT delete newer edited draft
    await act(async () => {
      resolveSubmit2({
        commissionId: '20000000-0000-4000-8000-000000002222',
        commissionUrl: '/commissions/20000000-0000-4000-8000-000000002222',
      })
      await submit2Promise
    })

    expect(loadBriefDraft(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')?.values.description).toContain(
      'revisi terbaru',
    )
    view2b.unmount()
  })

  it('checkpoints upload A before unmount when upload B is pending and fails, restoring A on return without auto-submit', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()
    const origCreateUpload = api.createBriefUpload.bind(api)

    let failB!: (err: Error) => void
    let bStarted!: () => void
    const bStartedPromise = new Promise<void>(resolve => {
      bStarted = resolve
    })

    vi.spyOn(api, 'createBriefUpload').mockImplementation(async (designer, service, payload) => {
      if (payload.fileName === 'b-fail.png') {
        bStarted()
        return new Promise((_, reject) => {
          failB = reject
        })
      }
      return origCreateUpload(designer, service, payload)
    })
    const submitSpy = vi.spyOn(api, 'submitBrief')

    const firstView = renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Lina')
    await user.type(screen.getByLabelText(/Alamat email/i), 'lina@example.org')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Ilustrasi maskot teh melati')

    const fileInput = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    await user.upload(fileInput, [
      new File(['aaa'], 'a-done.png', { type: 'image/png' }),
      new File(['bbb'], 'b-fail.png', { type: 'image/png' }),
    ])

    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    await bStartedPromise

    // User leaves page (unmounts) while B is still pending, then B fails
    firstView.unmount()
    failB(
      new ApiError({
        code: 'service_unavailable',
        detail: 'Upload B failed.',
        status: 503,
        title: 'Service Unavailable',
      }),
    )

    // Returning to Brief restores A's valid claim without auto-submitting
    markReturnedFromAuth(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')
    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )

    expect(await screen.findByText('Draf brief dipulihkan')).toBeInTheDocument()
    expect(screen.getByText('a-done.png')).toBeInTheDocument()
    expect(screen.getByText('Siap dipakai')).toBeInTheDocument()
    expect(submitSpy).not.toHaveBeenCalled()
  })

  it('syncs a late upload B checkpoint into the restored active form before a field edit, and keeps explicit removal of A removed', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()
    const origCreateUpload = api.createBriefUpload.bind(api)

    let releaseB!: () => void
    let bStarted!: () => void
    const bStartedPromise = new Promise<void>(resolve => {
      bStarted = resolve
    })
    let bUploadPromise!: Promise<Awaited<ReturnType<typeof origCreateUpload>>>

    vi.spyOn(api, 'createBriefUpload').mockImplementation(async (designer, service, payload) => {
      const res = await origCreateUpload(designer, service, payload)
      if (payload.fileName === 'b-late.png') {
        bStarted()
        bUploadPromise = new Promise(resolve => {
          releaseB = () => resolve(res)
        })
        return bUploadPromise
      }
      return res
    })

    const firstView = renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Nala')
    await user.type(screen.getByLabelText(/Alamat email/i), 'nala@example.org')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Maskot studio ilustrasi')

    const input1 = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    await user.upload(input1, [
      new File(['aaa'], 'a-first.png', { type: 'image/png' }),
      new File(['bbb'], 'b-late.png', { type: 'image/png' }),
    ])
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    await bStartedPromise

    // User leaves while B is still pending -> returns and restores [A]
    firstView.unmount()

    const restoredView = renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByText('a-first.png')).toBeInTheDocument()
    expect(screen.queryByText('b-late.png')).not.toBeInTheDocument()

    // Upload B finishes late and checkpoints into the active draft
    await act(async () => {
      releaseB()
      await bUploadPromise
      await Promise.resolve()
    })

    expect(await screen.findByText('b-late.png')).toBeInTheDocument()

    // Next field edit must retain BOTH A and B in UI and sessionStorage
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), ' versi 2')
    await waitFor(() => {
      expect(
        loadBriefDraft(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')?.attachments.map(
          item => item.fileName,
        ),
      ).toStrictEqual(['a-first.png', 'b-late.png'])
    })
    expect(screen.getByText('a-first.png')).toBeInTheDocument()
    expect(screen.getByText('b-late.png')).toBeInTheDocument()

    // Explicitly removing A keeps A removed across subsequent edits
    await user.click(screen.getByRole('button', { name: 'Hapus a-first.png' }))
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), ' final')
    await waitFor(() => {
      expect(
        loadBriefDraft(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')?.attachments.map(
          item => item.fileName,
        ),
      ).toStrictEqual(['b-late.png'])
    })
    expect(screen.queryByText('a-first.png')).not.toBeInTheDocument()
    restoredView.unmount()
  })

  it('replaces expired A-old checkpoint in storage when refreshing file A while B is checkpointed', async () => {
    const user = userEvent.setup()
    let currentNow = Date.parse('2026-12-24T00:00:00Z')
    vi.spyOn(Date, 'now').mockImplementation(() => currentNow)

    const api = createMockApiTransport({ now: () => currentNow })
    const origCreateUpload = api.createBriefUpload.bind(api)
    let uploadSeq = 0
    vi.spyOn(api, 'createBriefUpload').mockImplementation(async (designer, service, payload) => {
      uploadSeq += 1
      const res = await origCreateUpload(designer, service, payload)
      if (uploadSeq === 1) {
        return { ...res, claimExpiresAt: new Date(currentNow + 20_000).toISOString() }
      }
      if (uploadSeq === 2) {
        currentNow += 25_000
        return { ...res, claimExpiresAt: new Date(currentNow + 600_000).toISOString() }
      }
      return { ...res, claimExpiresAt: new Date(currentNow + 600_000).toISOString() }
    })
    let submitCalled!: () => void
    const submitCalledPromise = new Promise<void>(resolve => {
      submitCalled = resolve
    })
    vi.spyOn(api, 'submitBrief').mockImplementationOnce(() => {
      submitCalled()
      return new Promise(() => {
        // Leave pending to inspect storage right after refresh pass
      })
    })

    const firstView = renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Tono')
    await user.type(screen.getByLabelText(/Alamat email/i), 'tono@example.org')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Maskot untuk kafe kopi')

    const input = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    await user.upload(input, [
      new File(['aaa'], 'a-refresh.png', { type: 'image/png' }),
      new File(['bbb'], 'b-keep.png', { type: 'image/png' }),
    ])

    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    await submitCalledPromise
    firstView.unmount()

    // Storage and restore contain ONLY [A-refreshed, B] with zero expired A-old claim
    const restoredDraft = loadBriefDraft(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')
    expect(restoredDraft?.attachments).toHaveLength(2)
    expect(restoredDraft?.attachments.map(item => item.fileName)).toStrictEqual([
      'a-refresh.png',
      'b-keep.png',
    ])

    renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByText('a-refresh.png')).toBeInTheDocument()
    expect(screen.getByText('b-keep.png')).toBeInTheDocument()
    expect(screen.queryByText('Kedaluwarsa')).not.toBeInTheDocument()
  })

  it('advances and persists contentRevision when selecting new files so late upload checkpoints and stale submitBrief cannot exceed 5 attachments or clear the draft', async () => {
    const user = userEvent.setup()
    const now = Date.now()

    // Case 1: 4 saved attachments + upload B pending from Mount 1 -> remount -> user picks C -> late B rejected
    const api1 = createMockApiTransport()
    const origCreateUpload1 = api1.createBriefUpload.bind(api1)
    let releaseB!: () => void
    let bStarted!: () => void
    const bStartedPromise = new Promise<void>(resolve => {
      bStarted = resolve
    })
    let bUploadPromise!: Promise<Awaited<ReturnType<typeof origCreateUpload1>>>

    vi.spyOn(api1, 'createBriefUpload').mockImplementation(async (designer, service, payload) => {
      const res = await origCreateUpload1(designer, service, payload)
      if (payload.fileName === 'b-abandoned.png') {
        bStarted()
        bUploadPromise = new Promise(resolve => {
          releaseB = () => resolve(res)
        })
        return bUploadPromise
      }
      return res
    })

    const fourSaved = [1, 2, 3, 4].map(num => ({
      claimExpiresAt: new Date(now + 20 * 60 * 1000).toISOString(),
      claimToken: `tok-saved-${num}`,
      contentType: 'image/png',
      fileId: `file-saved-${num}`,
      fileName: `saved-${num}.png`,
      sizeBytes: 10_000,
    }))
    saveBriefDraft(
      MOCK_DESIGNER_SLUG,
      'ilustrasi-maskot',
      {
        answers: {},
        budgetInput: '',
        clientEmail: 'nala@example.org',
        clientName: 'Nala',
        description: 'Brief dengan empat lampiran tersimpan.',
        preferredDeadline: '',
      },
      fourSaved,
      { contentRevision: 1, draftInstanceId: 'draft-4-plus-b' },
    )

    const mount1 = renderWithToast(
      <PublicBriefFormView
        api={api1}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByText('saved-4.png')).toBeInTheDocument()
    const dropInput1 = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    await user.upload(dropInput1, [new File(['bbb'], 'b-abandoned.png', { type: 'image/png' })])
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    await bStartedPromise
    mount1.unmount()

    // Remount -> 4 saved attachments restored -> user selects C in the 5th slot
    const mount2 = renderWithToast(
      <PublicBriefFormView
        api={api1}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByText('saved-4.png')).toBeInTheDocument()
    const dropInput2 = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    await user.upload(dropInput2, [new File(['ccc'], 'c-new.png', { type: 'image/png' })])
    expect(screen.getByText('c-new.png')).toBeInTheDocument()

    // Late abandoned upload B finishes -> must be rejected from both UI and sessionStorage
    await act(async () => {
      releaseB()
      await bUploadPromise
      await Promise.resolve()
    })

    expect(screen.queryByText('b-abandoned.png')).not.toBeInTheDocument()
    expect(
      loadBriefDraft(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')?.attachments.map(
        item => item.fileName,
      ),
    ).toStrictEqual(['saved-1.png', 'saved-2.png', 'saved-3.png', 'saved-4.png'])
    // Dropzone & C's removal control remain visible and interactive (total <= 5)
    expect(screen.getByText('c-new.png')).toBeInTheDocument()
    const removeCBtn = screen.getByRole('button', { name: 'Hapus berkas c-new.png' })
    expect(removeCBtn).toBeInTheDocument()
    await user.click(removeCBtn)
    expect(screen.queryByText('c-new.png')).not.toBeInTheDocument()
    mount2.unmount()

    // Case 2: stale submitBrief resolving after user selects C on remount must NOT clear the draft
    window.sessionStorage.clear()
    const api2 = createMockApiTransport()
    let resolveStaleSubmit!: (value: {
      readonly commissionId: string
      readonly commissionUrl: string
    }) => void
    let staleSubmitPromise!: Promise<{
      readonly commissionId: string
      readonly commissionUrl: string
    }>
    vi.spyOn(api2, 'submitBrief').mockImplementationOnce(() => {
      staleSubmitPromise = new Promise(resolve => {
        resolveStaleSubmit = resolve
      })
      return staleSubmitPromise
    })

    const m2a = renderWithToast(
      <PublicBriefFormView
        api={api2}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Dina')
    await user.type(screen.getByLabelText(/Alamat email/i), 'dina@example.org')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Brief dengan seleksi file baru')
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    await waitFor(() => {
      expect(api2.submitBrief).toHaveBeenCalledTimes(1)
    })
    m2a.unmount()

    // Remount and select a new file C (without editing text) -> advances & flushes contentRevision
    const m2b = renderWithToast(
      <PublicBriefFormView
        api={api2}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByDisplayValue('Brief dengan seleksi file baru')).toBeInTheDocument()
    const dropInput3 = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    await user.upload(dropInput3, [new File(['ccc'], 'c-fresh.png', { type: 'image/png' })])

    await act(async () => {
      resolveStaleSubmit({
        commissionId: '20000000-0000-4000-8000-000000003333',
        commissionUrl: '/commissions/20000000-0000-4000-8000-000000003333',
      })
      await staleSubmitPromise
    })

    expect(loadBriefDraft(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')?.values.description).toBe(
      'Brief dengan seleksi file baru',
    )
    m2b.unmount()
  })

  it('persists and reuses the same UUIDv4 Idempotency-Key across remount retries for identical payloads and rotates on field or attachment changes', async () => {
    const user = userEvent.setup()
    const uuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

    const api = createMockApiTransport()
    const origSubmitBrief = api.submitBrief.bind(api)
    const observedKeys: (string | undefined)[] = []
    let releaseFirstResponse!: () => void
    let firstCallPromise!: Promise<Awaited<ReturnType<typeof origSubmitBrief>>>
    let firstCallStarted!: () => void
    const firstCallStartedPromise = new Promise<void>(resolve => {
      firstCallStarted = resolve
    })
    let callCount = 0

    vi.spyOn(api, 'submitBrief').mockImplementation(async (designer, service, payload, options) => {
      callCount += 1
      observedKeys.push(options?.idempotencyKey)
      const receipt = await origSubmitBrief(designer, service, payload, options)
      if (callCount === 1) {
        firstCallStarted()
        firstCallPromise = new Promise(resolve => {
          releaseFirstResponse = () => resolve(receipt)
        })
        return firstCallPromise
      }
      return receipt
    })

    // 1. Submit attachment-free Brief -> pending -> unmount -> remount & retry -> same key & same commissionId
    const mount1 = renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Raka')
    await user.type(screen.getByLabelText(/Alamat email/i), 'raka@example.org')
    await user.type(
      screen.getByLabelText(/Deskripsi proyek/i),
      'Maskot tanpa lampiran untuk uji retry',
    )
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    await firstCallStartedPromise

    mount1.unmount()

    const mount2 = renderWithToast(
      <PublicBriefFormView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(
      await screen.findByDisplayValue('Maskot tanpa lampiran untuk uji retry'),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))

    expect(
      await screen.findByRole('heading', { name: 'Brief Anda telah diterima' }),
    ).toBeInTheDocument()
    const retryCommissionId = screen.getByText(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    ).textContent

    let firstReceipt!: Awaited<ReturnType<typeof origSubmitBrief>>
    await act(async () => {
      releaseFirstResponse()
      firstReceipt = await firstCallPromise
    })

    expect(observedKeys).toHaveLength(2)
    expect(observedKeys[0]).toMatch(uuidV4Pattern)
    expect(observedKeys[1]).toBe(observedKeys[0])
    expect(retryCommissionId).toBe(firstReceipt.commissionId)
    mount2.unmount()

    // 2. Changing a field or attachment claim before retry sends a NEW UUIDv4 key
    window.sessionStorage.clear()
    const api2 = createMockApiTransport()
    const origSubmit2 = api2.submitBrief.bind(api2)
    const keys2: (string | undefined)[] = []
    let failOnce = true
    vi.spyOn(api2, 'submitBrief').mockImplementation(
      async (designer, service, payload, options) => {
        keys2.push(options?.idempotencyKey)
        if (failOnce) {
          failOnce = false
          throw new ApiError({
            code: 'service_unavailable',
            detail: 'Transient failure.',
            status: 503,
            title: 'Service Unavailable',
          })
        }
        return origSubmit2(designer, service, payload, options)
      },
    )

    const mount3 = renderWithToast(
      <PublicBriefFormView
        api={api2}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Sinta')
    await user.type(screen.getByLabelText(/Alamat email/i), 'sinta@example.org')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Brief awal sebelum edit')
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    await waitFor(() => {
      expect(keys2).toHaveLength(1)
    })

    // Add an attachment claim (changes payload) -> must rotate to a new Idempotency-Key
    const fileInput = screen.getByLabelText(/^Unggah referensi proyek$/i, {
      selector: 'input',
    }) as HTMLInputElement
    await user.upload(fileInput, [new File(['img'], 'new-ref.png', { type: 'image/png' })])
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))

    expect(
      await screen.findByRole('heading', { name: 'Brief Anda telah diterima' }),
    ).toBeInTheDocument()
    expect(keys2).toHaveLength(2)
    expect(keys2[0]).toMatch(uuidV4Pattern)
    expect(keys2[1]).toMatch(uuidV4Pattern)
    expect(keys2[1]).not.toBe(keys2[0])
    mount3.unmount()
  })

  it('transitions a restored form to the confirmation receipt when an earlier pending submitBrief succeeds with a matching revision, while preserving newer edits', async () => {
    const user = userEvent.setup()

    // Case 1: Matching revision on remount -> receives receipt immediately and cannot resurrect draft
    const api1 = createMockApiTransport()
    let resolveSubmit1!: (value: {
      readonly commissionId: string
      readonly commissionUrl: string
    }) => void
    let submit1Promise!: Promise<{
      readonly commissionId: string
      readonly commissionUrl: string
    }>
    vi.spyOn(api1, 'submitBrief').mockImplementationOnce(() => {
      submit1Promise = new Promise(resolve => {
        resolveSubmit1 = resolve
      })
      return submit1Promise
    })

    const m1a = renderWithToast(
      <PublicBriefFormView
        api={api1}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Ayu')
    await user.type(screen.getByLabelText(/Alamat email/i), 'ayu@example.org')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Maskot bunga teratai')
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    await waitFor(() => {
      expect(api1.submitBrief).toHaveBeenCalledTimes(1)
    })
    m1a.unmount()

    const m1b = renderWithToast(
      <PublicBriefFormView
        api={api1}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByDisplayValue('Maskot bunga teratai')).toBeInTheDocument()

    // Earlier submission succeeds while restored form has matching draft identity & revision
    const receipt1 = {
      commissionId: '20000000-0000-4000-8000-000000004444',
      commissionUrl: '/commissions/20000000-0000-4000-8000-000000004444',
    }
    await act(async () => {
      resolveSubmit1(receipt1)
      await submit1Promise
    })

    expect(screen.getByRole('heading', { name: 'Brief Anda telah diterima' })).toBeInTheDocument()
    expect(screen.getByText(receipt1.commissionId)).toBeInTheDocument()
    expect(screen.queryByLabelText(/Deskripsi proyek/i)).not.toBeInTheDocument()
    expect(loadBriefDraft(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')).toBeNull()
    m1b.unmount()

    // Case 2: Remount edits description (advancing contentRevision) -> late receipt is ignored and draft preserved
    window.sessionStorage.clear()
    const api2 = createMockApiTransport()
    let resolveSubmit2!: (value: {
      readonly commissionId: string
      readonly commissionUrl: string
    }) => void
    let submit2Promise!: Promise<{
      readonly commissionId: string
      readonly commissionUrl: string
    }>
    vi.spyOn(api2, 'submitBrief').mockImplementationOnce(() => {
      submit2Promise = new Promise(resolve => {
        resolveSubmit2 = resolve
      })
      return submit2Promise
    })

    const m2a = renderWithToast(
      <PublicBriefFormView
        api={api2}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    expect(await screen.findByLabelText(/Nama lengkap/i)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Nama lengkap/i), 'Bayu')
    await user.type(screen.getByLabelText(/Alamat email/i), 'bayu@example.org')
    await user.type(screen.getByLabelText(/Deskripsi proyek/i), 'Maskot versi satu')
    await user.click(screen.getByRole('button', { name: 'Kirim brief' }))
    await waitFor(() => {
      expect(api2.submitBrief).toHaveBeenCalledTimes(1)
    })
    m2a.unmount()

    const m2b = renderWithToast(
      <PublicBriefFormView
        api={api2}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-maskot"
      />,
    )
    const descField = await screen.findByDisplayValue('Maskot versi satu')
    await user.type(descField, ' diperbarui')

    await act(async () => {
      resolveSubmit2({
        commissionId: '20000000-0000-4000-8000-000000005555',
        commissionUrl: '/commissions/20000000-0000-4000-8000-000000005555',
      })
      await submit2Promise
    })

    expect(
      screen.queryByRole('heading', { name: 'Brief Anda telah diterima' }),
    ).not.toBeInTheDocument()
    expect(screen.getByDisplayValue('Maskot versi satu diperbarui')).toBeInTheDocument()
    expect(loadBriefDraft(MOCK_DESIGNER_SLUG, 'ilustrasi-maskot')?.values.description).toBe(
      'Maskot versi satu diperbarui',
    )
    m2b.unmount()
  })
})
