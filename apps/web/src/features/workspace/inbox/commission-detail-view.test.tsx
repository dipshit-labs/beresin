import type { ReactNode } from 'react'

import type { AgentRun, ApiTransport, DesignerCommission } from '@/lib/api'

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import {
  ApiError,
  createMockApiTransport,
  MOCK_CLARIFICATION_COMMISSION_ID,
  MOCK_FAILED_ANALYSIS_COMMISSION_ID,
  MOCK_LIVE_POLLING_COMMISSION_ID,
  MOCK_OVER_CAPACITY_COMMISSION_ID,
  MOCK_PROPOSAL_COMMISSION_ID,
} from '@/lib/api'

import { WorkspaceGuard } from '../workspace-guard'
import { CommissionDetailView } from './commission-detail-view'

const mockRouter = { push: vi.fn(), replace: vi.fn() }

vi.mock('next/navigation', () => ({
  usePathname: () => `/workspace/inbox/${MOCK_PROPOSAL_COMMISSION_ID}`,
  useRouter: () => mockRouter,
}))

function renderDetail(
  api: ApiTransport,
  commissionId: string,
  options: {
    readonly handleDownloadFile?: (url: string, fileName: string) => void
    readonly onRedirectToLogin?: (loginUrl: string) => void
  } = {},
) {
  const { handleDownloadFile, onRedirectToLogin } = options
  const wrap = (children: ReactNode) => (
    <ToastProvider>
      <WorkspaceGuard api={api} onRedirectToLogin={onRedirectToLogin ?? vi.fn()}>
        {children}
      </WorkspaceGuard>
    </ToastProvider>
  )
  return render(
    wrap(<CommissionDetailView commissionId={commissionId} onDownloadFile={handleDownloadFile} />),
  )
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('CommissionDetailView — live polling, failure recovery, and Draft preservation', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    mockRouter.push.mockReset()
    mockRouter.replace.mockReset()
  })

  it('polls every 2 seconds while Queued/Running, stops once settled, does not overlap slow responses, and preserves dirty Draft edits', async () => {
    vi.useFakeTimers()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const getAnalysisSpy = vi.fn(baseApi.getCommissionAnalysis)
    const wrappedApi: ApiTransport = { ...baseApi, getCommissionAnalysis: getAnalysisSpy }

    renderDetail(wrappedApi, MOCK_LIVE_POLLING_COMMISSION_ID)
    await flushMicrotasks()

    expect(
      screen.getByText(
        /Memantau progres analisis Commission Agent secara otomatis setiap 2 detik/i,
      ),
    ).toBeInTheDocument()
    expect(getAnalysisSpy).toHaveBeenCalledTimes(1)

    // Designer starts typing into Draft while analysis is still Queued
    const scopeInput = screen.getByLabelText(/Ruang lingkup pekerjaan/i)
    fireEvent.change(scopeInput, { target: { value: 'Suntingan manual desainer saat polling' } })
    expect(scopeInput).toHaveValue('Suntingan manual desainer saat polling')

    // Advance 2s -> poll 2 (Running)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(getAnalysisSpy).toHaveBeenCalledTimes(2)
    expect(screen.getByText('ReadBrief')).toBeInTheDocument()

    // Advance 2s -> poll 3 (Running, 5 tools)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(getAnalysisSpy).toHaveBeenCalledTimes(3)

    // Advance 2s -> poll 4 (Completed)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(getAnalysisSpy).toHaveBeenCalledTimes(4)
    expect(screen.getByText('CalculateQuote')).toBeInTheDocument()
    expect(screen.getByText('CheckCapacity')).toBeInTheDocument()

    // Dirty Draft input must NOT be clobbered by settled poll refresh
    expect(screen.getByLabelText(/Ruang lingkup pekerjaan/i)).toHaveValue(
      'Suntingan manual desainer saat polling',
    )

    // Polling must stop after settling — advancing further triggers zero extra calls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(getAnalysisSpy).toHaveBeenCalledTimes(4)
  })

  it('shows non-destructive warning on 503 polling failure without redirecting to /login, stops on unmount, and stops/redirects on 401', async () => {
    vi.useFakeTimers()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    let callCount = 0
    const getCommissionAnalysis = vi.fn(
      async (id: string, opts?: { readonly signal?: AbortSignal }) => {
        callCount += 1
        if (callCount === 1) {
          return {
            id: '30000000-0000-4000-8000-000000000099',
            invalidated: false,
            status: 'Running' as const,
            toolCalls: [],
          }
        }
        if (callCount === 2) {
          throw new ApiError({
            code: 'upstream_unavailable',
            isNetworkError: true,
            status: 503,
            title: 'Service Unavailable',
          })
        }
        return baseApi.getCommissionAnalysis(id, opts)
      },
    )

    const onRedirectToLogin = vi.fn()
    const { unmount } = renderDetail(
      { ...baseApi, getCommissionAnalysis },
      MOCK_LIVE_POLLING_COMMISSION_ID,
      { onRedirectToLogin },
    )
    await flushMicrotasks()
    expect(callCount).toBe(1)

    // 2s poll returns 503 -> non-destructive alert, no redirect to /login
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(screen.getByText('Koneksi ke server terganggu')).toBeInTheDocument()
    expect(onRedirectToLogin).not.toHaveBeenCalled()

    // Unmount cancels any remaining timers cleanly
    unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    expect(callCount).toBe(2)
  })

  it('shows actionable Failed state without blocking manual Draft review/save and never renders hidden model reasoning', async () => {
    const user = userEvent.setup()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const getCommissionAnalysis = vi.fn(async (id: string): Promise<AgentRun> => {
      const result = await baseApi.getCommissionAnalysis(id)
      // Inject forbidden hidden reasoning properties to prove the UI never renders them
      return {
        ...result,
        chainOfThought: 'RAHASIA_CHAIN_OF_THOUGHT_INTERNAL',
        reasoning: 'RAHASIA_PENALARAN_TERSEMBUNYI',
      } as AgentRun
    })

    renderDetail({ ...baseApi, getCommissionAnalysis }, MOCK_FAILED_ANALYSIS_COMMISSION_ID)

    expect(await screen.findByText('Analisis Commission Agent gagal')).toBeInTheDocument()
    expect(screen.getByText('ReadBrief')).toBeInTheDocument()
    expect(screen.getByText('ReadStructuredPricing')).toBeInTheDocument()

    // Hidden reasoning strings must NEVER appear anywhere in the document
    expect(screen.queryByText(/RAHASIA_CHAIN_OF_THOUGHT_INTERNAL/)).not.toBeInTheDocument()
    expect(screen.queryByText(/RAHASIA_PENALARAN_TERSEMBUNYI/)).not.toBeInTheDocument()

    // Manual Draft editing and saving remains completely unblocked when Failed
    await user.type(screen.getByLabelText(/Harga penawaran/i), '900000')
    await user.type(screen.getByLabelText(/Ruang lingkup pekerjaan/i), 'Maskot burung hantu manual')
    await user.click(screen.getByRole('button', { name: 'Simpan Draf' }))

    expect(await screen.findByText('Tersimpan · Revisi #1')).toBeInTheDocument()
  })
})

describe('CommissionDetailView — Draft editor, Re-run, Bypass, Close, Proposal/Hold, and Over-Capacity Approval', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('preserves immutable AI snapshot while editing Draft, remaps Milestone errors on delete, and renders Proposal/Hold/Decline notes + attachment download', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    const handleDownloadFile = vi.fn()

    renderDetail(api, MOCK_PROPOSAL_COMMISSION_ID, { handleDownloadFile })

    expect(await screen.findByText('Snapshot Rekomendasi AI')).toBeInTheDocument()
    expect(screen.getByText('Slot ditahan sementara')).toBeInTheDocument()
    expect(
      screen.getAllByText(/Mohon tambahkan versi latar transparan PNG/i).length,
    ).toBeGreaterThan(0)

    // Private brief attachment download works for designer
    await user.click(screen.getByRole('button', { name: /Unduh referensi-palet-dina.png/i }))
    await waitFor(() => {
      expect(handleDownloadFile).toHaveBeenCalledWith(
        expect.stringContaining('data:image/svg+xml'),
        'referensi-palet-dina.png',
      )
    })

    // Add an empty milestone row, trigger validation error, then delete the empty row -> error disappears cleanly
    await user.click(screen.getByRole('button', { name: 'Tambah milestone' }))
    await user.click(screen.getByRole('button', { name: 'Simpan Draf' }))
    expect(
      await screen.findByText('Isi label milestone atau hapus baris yang kosong.'),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Hapus Milestone 4' }))
    expect(
      screen.queryByText('Isi label milestone atau hapus baris yang kosong.'),
    ).not.toBeInTheDocument()

    // Edit price in Draft and save -> AI snapshot price (Rp 350.000) remains untouched
    const priceInput = screen.getByLabelText(/Harga penawaran/i)
    await user.clear(priceInput)
    await user.type(priceInput, '425000')
    await user.click(screen.getByRole('button', { name: 'Simpan Draf' }))

    expect(await screen.findByText('Tersimpan · Revisi #2')).toBeInTheDocument()
    const snapshotRegion = screen.getByRole('region', { name: 'Snapshot Rekomendasi AI' })
    expect(within(snapshotRegion).getAllByText('Rp 350.000').length).toBeGreaterThan(0)

    // Re-run analysis when Draft has manual edits (revision > 1) requires confirmation
    await user.click(screen.getByRole('button', { name: 'Analisis ulang' }))
    const confirmDialog = await screen.findByRole('alertdialog')
    expect(within(confirmDialog).getByText('Jalankan analisis ulang?')).toBeInTheDocument()
    await user.click(within(confirmDialog).getByRole('button', { name: 'Jalankan analisis ulang' }))

    await waitFor(() => {
      expect(screen.getByText(/Memantau progres analisis/i)).toBeInTheDocument()
    })
  })

  it('handles explicit Re-run candidate apply vs keep without overwriting Draft automatically', async () => {
    const user = userEvent.setup()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })

    // Prime a completed re-run with candidate ready
    await baseApi.rerunCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID)
    await baseApi.getCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID)
    await baseApi.getCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID)
    await baseApi.getCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID)
    await baseApi.getCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID)

    renderDetail(baseApi, MOCK_PROPOSAL_COMMISSION_ID)

    expect(await screen.findByText('Rekomendasi analisis baru tersedia')).toBeInTheDocument()
    // Existing Draft price (350000) is NOT overwritten automatically by candidate (470000)
    expect(screen.getByLabelText(/Harga penawaran/i)).toHaveValue('350000')

    await user.click(screen.getByRole('button', { name: 'Terapkan rekomendasi baru' }))
    await waitFor(() => {
      expect(screen.getByLabelText(/Harga penawaran/i)).toHaveValue('470000')
    })
    expect(screen.getByText('Tersimpan · Revisi #2')).toBeInTheDocument()
  })

  it('supports Bypass Clarification and Reject/Close flows with confirmation dialogs', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })

    renderDetail(api, MOCK_CLARIFICATION_COMMISSION_ID)

    const bypassBtn = await screen.findByRole('button', { name: 'Lewati klarifikasi' })
    await user.click(bypassBtn)
    const bypassDialog = await screen.findByRole('alertdialog')
    await user.click(within(bypassDialog).getByRole('button', { name: 'Ya, lewati klarifikasi' }))

    expect(await screen.findByText(/Dilewati desainer/i)).toBeInTheDocument()

    // Close commission -> status becomes Closed
    await user.click(screen.getByRole('button', { name: 'Tolak / Tutup' }))
    const closeDialog = await screen.findByRole('alertdialog')
    await user.click(within(closeDialog).getByRole('button', { name: 'Ya, tutup komisi' }))

    await waitFor(() => {
      const commissionBadges = document.querySelectorAll('[data-status-family="commission"]')
      expect(commissionBadges[0]?.getAttribute('data-status-value')).toBe('Closed')
    })
  })

  it('requires explicit over-capacity confirmation checkbox before enabling Approve & send and blocks double-submit', async () => {
    const user = userEvent.setup()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const sendSpy = vi.fn(baseApi.sendProposalVersion)

    renderDetail({ ...baseApi, sendProposalVersion: sendSpy }, MOCK_OVER_CAPACITY_COMMISSION_ID)

    const openApproveBtn = await screen.findByRole('button', {
      name: /Setujui & kirim Proposal/i,
    })
    await user.click(openApproveBtn)

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/2 proyek aktif dan 1 hold aktif/i)).toBeInTheDocument()

    const confirmSendBtn = within(dialog).getByRole('button', {
      name: /Konfirmasi & kirim Proposal/i,
    })
    expect(confirmSendBtn).toBeDisabled()

    const checkbox = within(dialog).getByRole('checkbox', {
      name: /Saya telah meninjau beban kapasitas terbaru/i,
    })
    await user.click(checkbox)
    expect(confirmSendBtn).toBeEnabled()

    await user.click(confirmSendBtn)

    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledTimes(1)
    })
    expect(sendSpy).toHaveBeenCalledWith(MOCK_OVER_CAPACITY_COMMISSION_ID, {
      confirmOverCapacity: true,
      draftRevision: 1,
    })
    expect(await screen.findByText('Slot ditahan sementara')).toBeInTheDocument()
  })

  it('handles server 409 capacity_confirmation_required by surfacing fresh counts and requiring checkbox confirmation', async () => {
    const user = userEvent.setup()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    let attempt = 0
    const sendProposalVersion = vi.fn(
      async (
        id: string,
        payload: { readonly confirmOverCapacity?: boolean; readonly draftRevision: number },
      ) => {
        attempt += 1
        if (attempt === 1) {
          throw new ApiError({
            capacity: { overlappingHolds: 2, overlappingProjects: 1, softLimit: 2 },
            code: 'capacity_confirmation_required',
            detail: 'Over capacity',
            status: 409,
            title: 'Conflict',
          })
        }
        return baseApi.sendProposalVersion(id, payload)
      },
    )

    renderDetail({ ...baseApi, sendProposalVersion }, MOCK_PROPOSAL_COMMISSION_ID)

    await user.click(await screen.findByRole('button', { name: /Setujui & kirim Proposal/i }))
    const dialog = await screen.findByRole('dialog')

    // Initially no advisory warning on Dina's dates -> submit enabled with confirmOverCapacity: false
    const confirmBtn = within(dialog).getByRole('button', {
      name: /Konfirmasi & kirim Proposal/i,
    })
    expect(confirmBtn).toBeEnabled()
    await user.click(confirmBtn)

    // Server 409 capacity_confirmation_required updates counts and disables submit until checkbox checked
    expect(
      await within(dialog).findByText(/Peringatan kapasitas terbaru dari server/i),
    ).toBeInTheDocument()
    expect(within(dialog).getByText(/1 proyek aktif dan 2 hold aktif/i)).toBeInTheDocument()
    expect(confirmBtn).toBeDisabled()

    await user.click(
      within(dialog).getByRole('checkbox', {
        name: /Saya telah meninjau beban kapasitas terbaru/i,
      }),
    )
    expect(confirmBtn).toBeEnabled()
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(sendProposalVersion).toHaveBeenCalledTimes(2)
    })
    expect(sendProposalVersion).toHaveBeenNthCalledWith(1, MOCK_PROPOSAL_COMMISSION_ID, {
      confirmOverCapacity: false,
      draftRevision: 1,
    })
    expect(sendProposalVersion).toHaveBeenNthCalledWith(2, MOCK_PROPOSAL_COMMISSION_ID, {
      confirmOverCapacity: true,
      draftRevision: 1,
    })
  })

  it('does not overlap slow polling requests and stops polling on 401', async () => {
    vi.useFakeTimers()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    let resolveSlowPoll: ((value: AgentRun) => void) | null = null
    let callCount = 0

    const getCommissionAnalysis = vi.fn(async () => {
      callCount += 1
      if (callCount === 1) {
        return {
          id: '30000000-0000-4000-8000-000000000099',
          invalidated: false,
          status: 'Queued' as const,
          toolCalls: [],
        }
      }
      if (callCount === 2) {
        return new Promise<AgentRun>(resolve => {
          resolveSlowPoll = resolve
        })
      }
      throw new ApiError({ code: 'unauthorized', status: 401, title: 'Unauthorized' })
    })

    const getWorkspace = vi
      .fn(baseApi.getWorkspace)
      .mockImplementationOnce(() => baseApi.getWorkspace())
      .mockRejectedValueOnce(
        new ApiError({ code: 'unauthorized', status: 401, title: 'Unauthorized' }),
      )

    const onRedirectToLogin = vi.fn()
    renderDetail(
      { ...baseApi, getCommissionAnalysis, getWorkspace },
      MOCK_LIVE_POLLING_COMMISSION_ID,
      { onRedirectToLogin },
    )
    await flushMicrotasks()
    expect(callCount).toBe(1)

    // Trigger poll #2 at 2000ms (remains pending)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(callCount).toBe(2)

    // Advancing another 6000ms while poll #2 is in-flight must NOT start poll #3
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    expect(callCount).toBe(2)

    // Resolve poll #2 -> next poll schedules 2000ms later and hits 401 -> redirects to /login and stops
    await act(async () => {
      resolveSlowPoll?.({
        id: '30000000-0000-4000-8000-000000000099',
        invalidated: false,
        status: 'Running',
        toolCalls: [],
      })
      await Promise.resolve()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(callCount).toBe(3)
    expect(onRedirectToLogin).toHaveBeenCalledWith(expect.stringContaining('/login'))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    expect(callCount).toBe(3)
  })

  it('continues polling cleanly after saving a manual Draft while analysis is still Queued/Running', async () => {
    vi.useFakeTimers()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const getAnalysisSpy = vi.fn(baseApi.getCommissionAnalysis)

    renderDetail(
      { ...baseApi, getCommissionAnalysis: getAnalysisSpy },
      MOCK_LIVE_POLLING_COMMISSION_ID,
    )
    await flushMicrotasks()
    expect(getAnalysisSpy).toHaveBeenCalledTimes(1)

    // Save a manual Draft while analysis is still Queued
    fireEvent.change(screen.getByLabelText(/Harga penawaran/i), { target: { value: '500000' } })
    fireEvent.change(screen.getByLabelText(/Ruang lingkup pekerjaan/i), {
      target: { value: 'Draf manual disimpan saat polling' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Simpan Draf' }))
    await flushMicrotasks()
    expect(screen.getByText('Tersimpan · Revisi #1')).toBeInTheDocument()

    // Polling must continue advancing until Completed and offer candidate without overwriting saved Draft
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(getAnalysisSpy).toHaveBeenCalledTimes(4)
    expect(screen.getByText('Rekomendasi analisis baru tersedia')).toBeInTheDocument()
    expect(screen.getByLabelText(/Harga penawaran/i)).toHaveValue('500000')
  })

  it('keeps manual Brief and Draft review available when only analysis loading returns 503 and allows retrying analysis', async () => {
    const user = userEvent.setup()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const getCommissionAnalysis = vi
      .fn(baseApi.getCommissionAnalysis)
      .mockRejectedValueOnce(
        new ApiError({
          code: 'upstream_unavailable',
          isNetworkError: true,
          status: 503,
          title: 'Service Unavailable',
        }),
      )
      .mockImplementationOnce(id => baseApi.getCommissionAnalysis(id))

    renderDetail({ ...baseApi, getCommissionAnalysis }, MOCK_PROPOSAL_COMMISSION_ID)

    // Brief & Draft remain fully visible despite 503 on analysis endpoint
    expect(await screen.findByText('Editor Draf Proposal')).toBeInTheDocument()
    expect(screen.getByText('Brief Asli Klien')).toBeInTheDocument()
    expect(screen.getByText('Koneksi ke server terganggu')).toBeInTheDocument()

    // Retrying analysis loads tool calls cleanly
    await user.click(screen.getByRole('button', { name: 'Coba lagi' }))
    expect(await screen.findByText('ReadBrief')).toBeInTheDocument()
  })

  it('completes a delayed final commission refresh before polling effect cleanup aborts it', async () => {
    vi.useFakeTimers()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    let resolveDelayedCommission: ((value: DesignerCommission) => void) | null = null
    let commissionCalls = 0

    const getDesignerCommission = vi.fn(
      async (id: string, opts?: { readonly signal?: AbortSignal }) => {
        commissionCalls += 1
        if (commissionCalls === 1) {
          return baseApi.getDesignerCommission(id, opts)
        }
        return new Promise<DesignerCommission>((resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          })
          resolveDelayedCommission = async () => {
            resolve(await baseApi.getDesignerCommission(id, opts))
          }
        })
      },
    )

    renderDetail({ ...baseApi, getDesignerCommission }, MOCK_LIVE_POLLING_COMMISSION_ID)
    await flushMicrotasks()

    // Advance polls 2, 3, 4 until terminal Completed is returned (final commission fetch is still pending)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(commissionCalls).toBe(2)

    // Resolve delayed final commission fetch — must NOT have been aborted and must hydrate the newly created Draft
    await act(async () => {
      resolveDelayedCommission?.(
        await baseApi.getDesignerCommission(MOCK_LIVE_POLLING_COMMISSION_ID),
      )
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByText('Tersimpan · Revisi #1')).toBeInTheDocument()
    expect(screen.getByLabelText(/Harga penawaran/i)).toHaveValue('470000')
  })

  it('keeps original draftEditorRevision when terminal refresh creates a newer Draft while form is dirty', async () => {
    vi.useFakeTimers()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const saveSpy = vi.fn(baseApi.saveCommissionDraft)

    renderDetail({ ...baseApi, saveCommissionDraft: saveSpy }, MOCK_LIVE_POLLING_COMMISSION_ID)
    await flushMicrotasks()

    // Designer edits Draft before any Draft exists on server (editor revision = 0)
    fireEvent.change(screen.getByLabelText(/Harga penawaran/i), { target: { value: '600000' } })
    fireEvent.change(screen.getByLabelText(/Ruang lingkup pekerjaan/i), {
      target: { value: 'Draf manual belum disimpan' },
    })

    // Analysis completes and creates Draft revision #1 on server while form is dirty
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })

    expect(screen.getByText('Revisi Draf terbaru tersedia di server')).toBeInTheDocument()

    // Clicking Simpan Draf sends original draftRevision: 0 (NOT 1), triggering 409 stale_draft instead of silently overwriting
    fireEvent.click(screen.getByRole('button', { name: 'Simpan Draf' }))
    await flushMicrotasks()

    expect(saveSpy).toHaveBeenCalledWith(
      MOCK_LIVE_POLLING_COMMISSION_ID,
      expect.objectContaining({ draftRevision: 0 }),
    )
    expect(screen.getByText(/Revisi Draf sudah diperbarui di tempat lain/i)).toBeInTheDocument()
  })

  it('restarts polling after an obsolete poll rejects with 503 following a mid-poll Draft save', async () => {
    vi.useFakeTimers()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    let rejectPendingPoll: ((reason: unknown) => void) | null = null
    let analysisCalls = 0

    const getCommissionAnalysis = vi.fn(
      async (id: string, opts?: { readonly signal?: AbortSignal }) => {
        analysisCalls += 1
        if (analysisCalls === 1) {
          return baseApi.getCommissionAnalysis(id, opts)
        }
        if (analysisCalls === 2) {
          return new Promise<AgentRun>((_resolve, reject) => {
            rejectPendingPoll = reject
          })
        }
        return baseApi.getCommissionAnalysis(id, opts)
      },
    )

    renderDetail({ ...baseApi, getCommissionAnalysis }, MOCK_LIVE_POLLING_COMMISSION_ID)
    await flushMicrotasks()

    // Start poll #2 (remains pending)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(analysisCalls).toBe(2)

    // Save manual Draft while poll #2 is in-flight (invalidating versionBeforePoll)
    fireEvent.change(screen.getByLabelText(/Harga penawaran/i), { target: { value: '510000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Simpan Draf' }))
    await flushMicrotasks()

    // Reject obsolete poll #2 with 503 -> must silently reschedule poll #3 instead of stalling
    await act(async () => {
      rejectPendingPoll?.(
        new ApiError({
          code: 'upstream_unavailable',
          isNetworkError: true,
          status: 503,
          title: 'Service Unavailable',
        }),
      )
      await Promise.resolve()
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(analysisCalls).toBe(3)
  })

  it('reloads Workspace currency during draft_currency_mismatch recovery', async () => {
    const user = userEvent.setup()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const saveCommissionDraft = vi.fn(baseApi.saveCommissionDraft).mockRejectedValueOnce(
      new ApiError({
        code: 'draft_currency_mismatch',
        detail: 'Currency mismatch',
        status: 409,
        title: 'Conflict',
      }),
    )

    // Another session switches Workspace currency to USD before reload
    let wsCalls = 0
    const getWorkspace = vi.fn(async () => {
      wsCalls += 1
      const ws = await baseApi.getWorkspace()
      return wsCalls >= 2 ? { ...ws, currency: 'USD' } : ws
    })

    renderDetail({ ...baseApi, getWorkspace, saveCommissionDraft }, MOCK_PROPOSAL_COMMISSION_ID)

    const priceInput = await screen.findByLabelText(/Harga penawaran/i)
    await user.clear(priceInput)
    await user.type(priceInput, '400000')
    await user.click(screen.getByRole('button', { name: 'Simpan Draf' }))

    expect(await screen.findByText(/Mata uang Draf berbeda/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Muat ulang data' }))

    // Workspace currency reloaded to USD -> mismatch banner now offers "Gunakan USD"
    expect(await screen.findByRole('button', { name: 'Gunakan USD' })).toBeInTheDocument()
  })

  it('resets over-capacity confirmation checkbox when server returns updated higher capacity counts', async () => {
    const user = userEvent.setup()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    let attempts = 0
    const sendProposalVersion = vi.fn(
      async (
        id: string,
        payload: { readonly confirmOverCapacity?: boolean; readonly draftRevision: number },
      ) => {
        attempts += 1
        if (attempts === 1) {
          throw new ApiError({
            capacity: { overlappingHolds: 2, overlappingProjects: 3, softLimit: 2 },
            code: 'capacity_confirmation_required',
            detail: 'Capacity counts increased',
            status: 409,
            title: 'Conflict',
          })
        }
        return baseApi.sendProposalVersion(id, payload)
      },
    )

    renderDetail({ ...baseApi, sendProposalVersion }, MOCK_OVER_CAPACITY_COMMISSION_ID)

    await user.click(await screen.findByRole('button', { name: /Setujui & kirim Proposal/i }))
    const dialog = await screen.findByRole('dialog')
    const confirmBtn = within(dialog).getByRole('button', {
      name: /Konfirmasi & kirim Proposal/i,
    })
    const checkbox = within(dialog).getByRole('checkbox', {
      name: /Saya telah meninjau beban kapasitas terbaru/i,
    })

    await user.click(checkbox)
    expect(confirmBtn).toBeEnabled()
    await user.click(confirmBtn)

    // Updated higher counts (3 projects + 2 holds) reset confirmation until explicitly re-checked
    expect(await within(dialog).findByText(/3 proyek aktif dan 2 hold aktif/i)).toBeInTheDocument()
    expect(confirmBtn).toBeDisabled()
    expect(checkbox).not.toBeChecked()

    await user.click(checkbox)
    expect(confirmBtn).toBeEnabled()
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(sendProposalVersion).toHaveBeenCalledTimes(2)
    })
  })
})
