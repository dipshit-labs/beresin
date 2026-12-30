import type { ReactNode } from 'react'

import type { CachedProjectUploadEntry } from './project-helpers'
import type { ApiTransport, Project } from '@/lib/api'

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import {
  ApiError,
  createMockApiTransport,
  MOCK_COMPLETED_PROJECT_ID,
  MOCK_FINAL_DELIVERY_PROJECT_ID,
  MOCK_IN_PROGRESS_PROJECT_ID,
  MOCK_IN_REVIEW_PROJECT_ID,
  MOCK_TODO_PROJECT_ID,
} from '@/lib/api'

import { WorkspaceGuard } from '../workspace-guard'
import { ProjectDetailView } from './project-detail-view'
import { uploadProjectFilesWithCache, validateChangeOfferForm } from './project-helpers'

const mockRouter = { push: vi.fn(), replace: vi.fn() }

vi.mock('next/navigation', () => ({
  usePathname: () => `/workspace/projects/${MOCK_IN_PROGRESS_PROJECT_ID}`,
  useRouter: () => mockRouter,
}))

function renderDetail(
  api: ApiTransport,
  projectId: string,
  onDownloadFile?: (url: string, fileName: string) => void,
) {
  const wrap = (children: ReactNode) => (
    <ToastProvider>
      <WorkspaceGuard api={api} onRedirectToLogin={vi.fn()}>
        {children}
      </WorkspaceGuard>
    </ToastProvider>
  )
  return render(wrap(<ProjectDetailView projectId={projectId} onDownloadFile={onDownloadFile} />))
}

describe('Project helpers — exact MoneyAmount & upload guardrails', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('validates Change Offer MoneyAmount with exact decimal scaling for IDR and non-IDR currencies', () => {
    const baseTerms: Project['currentTerms'] = {
      amount: 350_000,
      currency: 'IDR',
      deliverables: ['PNG'],
      includedRevisions: 2,
      milestoneLabels: ['Sketsa'],
      scope: 'Lingkup awal',
      terms: 'Standar',
      usageRights: 'Personal',
    }

    // IDR rejects decimal digits
    expect(
      validateChangeOfferForm(
        { amountInput: '450000.5', deliveryDateInput: '', scopeInput: '' },
        baseTerms,
      ).errors.amount,
    ).toBeDefined()

    // IDR parses integer exactly
    expect(
      validateChangeOfferForm(
        { amountInput: '450000', deliveryDateInput: '2026-12-30', scopeInput: '' },
        baseTerms,
      ).payload,
    ).toStrictEqual({ amount: 450_000, deliveryDate: '2026-12-30' })

    // USD scales exact integer minor units without float error (150.25 -> 15025) and rejects 3 decimals
    const usdTerms = { ...baseTerms, amount: 12_000, currency: 'USD' }
    expect(
      validateChangeOfferForm(
        { amountInput: '150.25', deliveryDateInput: '', scopeInput: '' },
        usdTerms,
      ).payload,
    ).toStrictEqual({ amount: 15_025 })

    expect(
      validateChangeOfferForm(
        { amountInput: '150.255', deliveryDateInput: '', scopeInput: '' },
        usdTerms,
      ).errors.amount,
    ).toBeDefined()
  })

  it('slices octet-stream PDF to resolved MIME and re-verifies cached reservations against Date.now() before returning fileIds', async () => {
    vi.useFakeTimers()
    const baseNow = Date.parse('2026-12-24T08:00:00Z')
    vi.setSystemTime(baseNow)

    const api = createMockApiTransport({
      initiallyAuthenticated: true,
      now: () => Date.now(),
    })

    const uploadedBodies: Blob[] = []
    let uploadCall = 0
    const createProjectUpload = vi
      .spyOn(api, 'createProjectUpload')
      .mockImplementation(async (_projectId, payload) => {
        uploadCall += 1
        // First reservation expires in 20s; subsequent reservations expire in 60s
        const ttlMs = uploadCall === 1 ? 20_000 : 60_000
        return {
          expiresAt: new Date(Date.now() + ttlMs).toISOString(),
          fileId: `26900000-0000-4000-8000-00000000000${uploadCall}`,
          headers: { 'Content-Type': payload.contentType },
          url: `https://mock-r2.beresin.local/projects/test/${uploadCall}`,
        }
      })
    vi.spyOn(api, 'uploadFileToPresignedUrl').mockImplementation(async (_upload, body) => {
      uploadedBodies.push(body)
      // Simulate slow upload of second file that pushes the first file past the 15s expiry buffer
      if (uploadedBodies.length === 2) {
        vi.advanceTimersByTime(10_000)
      }
    })

    const pdfFile = new File(['%PDF-1.4'], 'lampiran.pdf', { type: 'application/octet-stream' })
    const pngFile = new File(['png-bytes'], 'sketsa.png', { type: 'image/png' })
    const cache = new WeakMap<File, CachedProjectUploadEntry>()

    const fileIds = await uploadProjectFilesWithCache({
      api,
      cache,
      files: [pdfFile, pngFile],
      projectId: MOCK_IN_PROGRESS_PROJECT_ID,
      now: () => Date.now(),
    })

    // First upload wrapped octet-stream PDF into application/pdf via file.slice
    expect(uploadedBodies[0]?.type).toBe('application/pdf')
    expect(uploadedBodies[1]?.type).toBe('image/png')
    // File 1 was refreshed during pre-submit TTL recheck -> 3 upload reservations total
    expect(createProjectUpload).toHaveBeenCalledTimes(3)
    expect(fileIds).toStrictEqual([
      '26900000-0000-4000-8000-000000000003',
      '26900000-0000-4000-8000-000000000002',
    ])
  })

  it('re-verifies the whole batch synchronously after slow later refreshes and throws retryable 422 if still expired after bounded passes', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse('2026-12-24T08:00:00Z'))

    const api = createMockApiTransport({
      initiallyAuthenticated: true,
      now: () => Date.now(),
    })

    let callCount = 0
    vi.spyOn(api, 'createProjectUpload').mockImplementation(async (_projectId, payload) => {
      callCount += 1
      return {
        expiresAt: new Date(Date.now() + 20_000).toISOString(),
        fileId: `26900000-0000-4000-8000-0000000000${String(callCount).padStart(2, '0')}`,
        headers: { 'Content-Type': payload.contentType },
        url: `https://mock-r2.beresin.local/projects/test/${callCount}`,
      }
    })
    // Every upload takes 10s -> with 20s TTL and 15s buffer, uploading file 2 always expires file 1
    vi.spyOn(api, 'uploadFileToPresignedUrl').mockImplementation(async () => {
      vi.advanceTimersByTime(10_000)
    })

    const fileA = new File(['a'], 'a.png', { type: 'image/png' })
    const fileB = new File(['b'], 'b.png', { type: 'image/png' })
    const cache = new WeakMap<File, CachedProjectUploadEntry>()

    await expect(
      uploadProjectFilesWithCache({
        api,
        cache,
        files: [fileA, fileB],
        projectId: MOCK_IN_PROGRESS_PROJECT_ID,
        now: () => Date.now(),
      }),
    ).rejects.toMatchObject({ code: 'upload_incomplete', status: 422 })
  })
})

describe('ProjectDetailView', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('updates milestones, uploads progress update, posts comment without changing usedRevisions, and requests formal review', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })

    renderDetail(api, MOCK_IN_PROGRESS_PROJECT_ID)

    // Soft warning shown because usedRevisions (2) >= includedRevisions (2)
    expect(await screen.findByText(/Kuota revisi termasuk tercapai \(2\/2\)/i)).toBeInTheDocument()

    // Link back to Inbox Commission detail
    expect(screen.getByRole('link', { name: 'Detail Komisi di Inbox' })).toHaveAttribute(
      'href',
      '/workspace/inbox/20000000-0000-4000-8000-000000000011',
    )

    // Update milestone "Finalisasi cetak" -> Done
    const milestoneSelect = screen.getByRole('combobox', {
      name: 'Status milestone Finalisasi cetak',
    })
    await user.click(milestoneSelect)
    await user.click(await screen.findByRole('option', { name: 'Selesai' }))
    expect(await screen.findByText('2/3 selesai')).toBeInTheDocument()

    // Upload routine progress update (PDF with octet-stream MIME)
    const workFileInput = document.getElementById('work-version-files') as HTMLInputElement
    const pdfFile = new File(['%PDF-1.4 demo'], 'revisi-v3.pdf', {
      type: 'application/octet-stream',
    })
    await user.upload(workFileInput, pdfFile)
    expect(workFileInput.value).toBe('')
    expect(screen.getByText('revisi-v3.pdf')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Catatan progres untuk klien'), {
      target: { value: 'Penyesuaian line-up artis tambahan sesuai masukan.' },
    })
    await user.click(screen.getByRole('button', { name: 'Bagikan versi karya' }))
    expect(await screen.findByText('Versi #3')).toBeInTheDocument()

    // Comment on Versi #3 does NOT change usedRevisions (stays 2/2)
    fireEvent.change(screen.getByLabelText('Tambah komentar untuk Versi #3'), {
      target: { value: 'Komentar diskusi rutin dari desainer.' },
    })
    const commentButtons = screen.getAllByRole('button', { name: 'Kirim komentar' })
    await user.click(commentButtons[0]!)
    expect(await screen.findByText('Komentar diskusi rutin dari desainer.')).toBeInTheDocument()
    expect(screen.getByText('2/2')).toBeInTheDocument()

    // Request formal review via ConfirmDialog
    const reviewButtons = screen.getAllByRole('button', { name: 'Minta tinjauan formal' })
    await user.click(reviewButtons[0]!)
    expect(
      await screen.findByRole('alertdialog', {
        name: 'Minta tinjauan formal untuk Versi #3?',
      }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Kirim permintaan tinjauan' }))
    expect(await screen.findByText('Menunggu tinjauan klien')).toBeInTheDocument()
  })

  it('submits manual Change Offer (locking second offer) and submits Final Delivery moving Project to In Review (not Completed)', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })

    renderDetail(api, MOCK_IN_PROGRESS_PROJECT_ID)

    // Submit manual Change Offer
    const amountInput = await screen.findByLabelText(/Harga total baru/i)
    fireEvent.change(amountInput, { target: { value: '1850000' } })
    fireEvent.change(screen.getByLabelText('Ruang lingkup baru'), {
      target: { value: 'Tambahan adaptasi story 1080×1920.' },
    })
    await user.click(screen.getByRole('button', { name: 'Kirim Penawaran Perubahan' }))

    // After creating 1 pending offer, form locks and displays 1-pending explanation
    expect(
      await screen.findByText('Satu Penawaran Perubahan sedang menunggu keputusan klien'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Menunggu respons penawaran aktif' })).toBeDisabled()

    // Submit Final Delivery -> moves project to In Review (NOT Completed)
    const finalFileInput = document.getElementById('final-delivery-files') as HTMLInputElement
    const finalPng = new File(['final-png-data'], 'poster-final-ok.png', { type: 'image/png' })
    await user.upload(finalFileInput, finalPng)
    await user.click(screen.getByRole('button', { name: 'Kirim penyerahan akhir' }))
    expect(
      await screen.findByRole('alertdialog', {
        name: 'Kirim berkas penyerahan akhir ke klien?',
      }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ya, kirim penyerahan akhir' }))

    expect(
      await screen.findByText('Menunggu persetujuan akhir dari klien (Dalam peninjauan)'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Proyek telah selesai')).not.toBeInTheDocument()
  })

  it('enforces single pending Change Offer and handles server 409 conflict + read-only Completed archive', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })

    // Project with existing pending Change Offer disables new offer creation
    const { unmount } = renderDetail(api, MOCK_IN_REVIEW_PROJECT_ID)
    expect(
      await screen.findByText('Satu Penawaran Perubahan sedang menunggu keputusan klien'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Menunggu respons penawaran aktif' })).toBeDisabled()
    unmount()

    // Server 409 conflict on parallel Change Offer shows clear message and reload action
    const sendSpy = vi.spyOn(api, 'sendProjectChangeOffer').mockRejectedValueOnce(
      new ApiError({
        code: 'change_offer_already_pending',
        status: 409,
        title: 'Conflict',
      }),
    )
    const { unmount: unmountTodo } = renderDetail(api, MOCK_TODO_PROJECT_ID)
    const amountInput = await screen.findByLabelText(/Harga total baru/i)
    fireEvent.change(amountInput, { target: { value: '1250000' } })
    await user.click(screen.getByRole('button', { name: 'Kirim Penawaran Perubahan' }))
    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledTimes(1)
    })
    expect(await screen.findByText(/Hanya satu Penawaran Perubahan/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Muat ulang proyek' })).toBeInTheDocument()
    unmountTodo()

    // Completed project renders read-only archive without mutation forms
    renderDetail(api, MOCK_COMPLETED_PROJECT_ID)
    expect(await screen.findByText('Proyek telah selesai')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Bagikan versi karya' })).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Kirim Penawaran Perubahan' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Kirim penyerahan akhir' })).not.toBeInTheDocument()
  })

  it('renders non-IDR USD currency dynamically without hardcoded Rp', async () => {
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    const baseProject = await api.getDesignerProject(MOCK_TODO_PROJECT_ID)
    vi.spyOn(api, 'getDesignerProject').mockResolvedValueOnce({
      ...baseProject,
      currentTerms: {
        ...baseProject.currentTerms,
        amount: 25_000,
        currency: 'USD',
        extraRevisionPrice: 2500,
      },
    })

    renderDetail(api, MOCK_TODO_PROJECT_ID)
    await act(async () => {
      await Promise.resolve()
    })

    expect((await screen.findAllByText(/US\$/)).length).toBeGreaterThan(0)
    expect(screen.getByText('USD')).toBeInTheDocument()
  })

  it('preserves concurrently acknowledged milestone updates when an earlier status response arrives late and deduplicates returned comments', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    const baseProject = await api.getDesignerProject(MOCK_IN_PROGRESS_PROJECT_ID)

    let resolveStatusUpdate!: (value: Project) => void
    vi.spyOn(api, 'updateProjectStatus').mockImplementationOnce(
      () =>
        new Promise<Project>(resolve => {
          resolveStatusUpdate = resolve
        }),
    )

    const existingComment = baseProject.workVersions[1]!.comments[0]!
    vi.spyOn(api, 'createDesignerWorkVersionComment').mockResolvedValueOnce(existingComment)

    renderDetail(api, MOCK_IN_PROGRESS_PROJECT_ID)
    await screen.findByText('1/3 selesai')

    // Start status change (slow response capturing pre-milestone snapshot)
    await user.click(screen.getByRole('combobox', { name: 'Ubah status kolom proyek' }))
    await user.click(await screen.findByRole('option', { name: 'Dalam peninjauan (In Review)' }))

    // Meanwhile complete a milestone (acknowledged before slow status response arrives)
    await user.click(screen.getByRole('combobox', { name: 'Status milestone Finalisasi cetak' }))
    await user.click(await screen.findByRole('option', { name: 'Selesai' }))
    expect(await screen.findByText('2/3 selesai')).toBeInTheDocument()

    // Resolve slow status response carrying stale milestone status -> milestone stays 2/3 selesai
    await act(async () => {
      resolveStatusUpdate({ ...baseProject, status: 'In Review' })
    })
    expect(screen.getByText('2/3 selesai')).toBeInTheDocument()

    // Delayed duplicate comment response does not create a second entry
    fireEvent.change(screen.getByLabelText('Tambah komentar untuk Versi #2'), {
      target: { value: 'Duplikat' },
    })
    await user.click(screen.getAllByRole('button', { name: 'Kirim komentar' })[0]!)
    await waitFor(() => {
      expect(screen.getAllByText(existingComment.body)).toHaveLength(1)
    })
  })

  it('blocks Final Delivery upload form while a delivery is Pending, validates Change Offer deliveryDate against startDate, and reconciles/invalidates cached uploads on uncertain POST errors', async () => {
    const user = userEvent.setup()

    // 1. Pending Final Delivery hides upload form while preserving pending file download list
    const pendingDeliveryApi = createMockApiTransport({ initiallyAuthenticated: true })
    const { unmount } = renderDetail(pendingDeliveryApi, MOCK_FINAL_DELIVERY_PROJECT_ID)

    expect(
      await screen.findByText('Menunggu persetujuan akhir dari klien (Dalam peninjauan)'),
    ).toBeInTheDocument()
    expect(screen.getByText('key-visual-digital-1080x1350.png')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Kirim penyerahan akhir' })).not.toBeInTheDocument()
    expect(screen.queryByText('Unggah Ulang Penyerahan Akhir')).not.toBeInTheDocument()
    unmount()

    // 2. Change Offer form sets min=startDate and blocks deliveryDate earlier than startDate
    const todoApi = createMockApiTransport({ initiallyAuthenticated: true })
    const sendOfferSpy = vi.spyOn(todoApi, 'sendProjectChangeOffer')
    const { unmount: unmountTodo } = renderDetail(todoApi, MOCK_TODO_PROJECT_ID)

    const dateInput = (await screen.findByLabelText('Tanggal pengiriman baru')) as HTMLInputElement
    expect(dateInput.min).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    fireEvent.change(dateInput, { target: { value: '2020-01-01' } })
    await user.click(screen.getByRole('button', { name: 'Kirim Penawaran Perubahan' }))
    expect(
      await screen.findByText(
        /Tanggal pengiriman tidak boleh lebih awal dari tanggal mulai proyek/,
      ),
    ).toBeInTheDocument()
    expect(sendOfferSpy).not.toHaveBeenCalled()
    unmountTodo()

    // 3. Uncertain POST error after file upload: invalidates cache when not committed so retry reserves fresh ID,
    //    and recovers cleanly when reconciliation finds the silently committed version on server
    const retryApi = createMockApiTransport({ initiallyAuthenticated: true })
    const createUploadSpy = vi.spyOn(retryApi, 'createProjectUpload')
    const createVersionSpy = vi
      .spyOn(retryApi, 'createProjectWorkVersion')
      .mockRejectedValueOnce(
        new ApiError({
          code: 'upstream_unavailable',
          isNetworkError: true,
          status: 503,
          title: 'Service Unavailable',
        }),
      )
      .mockImplementationOnce(async (projectId, payload) => {
        const committed = await retryApi.getDesignerProject(projectId)
        const version = {
          id: '27000000-0000-4000-8000-999999999901',
          comments: [],
          createdAt: '2026-12-25T03:00:00Z',
          note: payload.note ?? 'Unggahan retry',
          reviews: [],
          versionNumber: committed.workVersions.length + 1,
          files: (payload.fileIds ?? []).map(fileId => ({
            id: fileId,
            contentType: 'image/png' as const,
            fileName: 'uji-reconcile.png',
            sizeBytes: 12,
          })),
        }
        vi.spyOn(retryApi, 'getDesignerProject').mockResolvedValueOnce({
          ...committed,
          workVersions: [...committed.workVersions, version],
        })
        throw new ApiError({
          code: 'upstream_unavailable',
          isNetworkError: true,
          status: 503,
          title: 'Service Unavailable',
        })
      })

    renderDetail(retryApi, MOCK_TODO_PROJECT_ID)
    await screen.findByLabelText('Catatan progres untuk klien')

    const fileInput = document.getElementById('work-version-files') as HTMLInputElement
    const file = new File([new Uint8Array(12)], 'uji-reconcile.png', { type: 'image/png' })
    await user.upload(fileInput, file)

    // Attempt 1 fails with lost network response & NOT committed -> cache invalidated
    await user.click(screen.getByRole('button', { name: 'Bagikan versi karya' }))
    expect(await screen.findByText('Pembaruan belum dapat dikirim')).toBeInTheDocument()
    expect(createUploadSpy).toHaveBeenCalledTimes(1)

    // Attempt 2 must reserve a NEW fileId (createUploadSpy called a 2nd time) and recover silently committed version
    await user.click(screen.getByRole('button', { name: 'Bagikan versi karya' }))
    expect(await screen.findByText('Pembaruan progres sudah tersimpan')).toBeInTheDocument()
    expect(createUploadSpy).toHaveBeenCalledTimes(2)
    expect(createVersionSpy).toHaveBeenCalledTimes(2)
  })

  it('recovers focus to the comment textarea on empty and server-rejected submissions', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })

    renderDetail(api, MOCK_IN_REVIEW_PROJECT_ID)

    const commentTextarea = await screen.findByLabelText('Tambah komentar untuk Versi #2')
    const submitButtons = screen.getAllByRole('button', { name: 'Kirim komentar' })

    // Empty submission focuses the comment textarea and links the inline error
    await user.click(submitButtons[0]!)
    expect(commentTextarea).toHaveFocus()
    expect(commentTextarea).toHaveAttribute('aria-invalid', 'true')
    expect(commentTextarea).toHaveAccessibleDescription('Tuliskan isi komentar sebelum mengirim.')

    // Server-rejected comment also returns focus to the re-enabled textarea with error linked
    vi.spyOn(api, 'createDesignerWorkVersionComment').mockRejectedValueOnce(
      new ApiError({
        code: 'service_unavailable',
        status: 503,
        title: 'Service Unavailable',
      }),
    )
    await user.type(commentTextarea, 'Cek ulang warna latar.')
    await user.click(submitButtons[0]!)

    await waitFor(() => {
      expect(commentTextarea).toHaveAttribute('aria-invalid', 'true')
      expect(commentTextarea).toHaveFocus()
    })
  })
})
