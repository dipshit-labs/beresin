import type { ReactNode } from 'react'

import type { ApiTransport } from '@/lib/api'

import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import {
  ApiError,
  createMockApiTransport,
  MOCK_IN_PROGRESS_PROJECT_ID,
  MOCK_TODO_PROJECT_ID,
} from '@/lib/api'

import { DesignerInboxView } from '../inbox/designer-inbox-view'
import { WorkspaceGuard } from '../workspace-guard'
import { ProjectTrackerBoardView } from './project-tracker-board-view'

const mockRouter = { push: vi.fn(), replace: vi.fn() }

vi.mock('next/navigation', () => ({
  usePathname: () => '/workspace/projects',
  useRouter: () => mockRouter,
}))

function renderInWorkspace(api: ApiTransport, ui: ReactNode, onRedirectToLogin = vi.fn()) {
  return render(
    <ToastProvider>
      <WorkspaceGuard api={api} onRedirectToLogin={onRedirectToLogin}>
        {ui}
      </WorkspaceGuard>
    </ToastProvider>,
  )
}

describe('ProjectTrackerBoardView', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    mockRouter.push.mockReset()
    mockRouter.replace.mockReset()
  })

  it('renders four fixed columns, enriched card metadata, detail links, and moves project status via keyboard-accessible Select', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })

    renderInWorkspace(api, <ProjectTrackerBoardView />)

    const todoColumn = await screen.findByRole('region', { name: 'Kolom To Do' })
    const inProgressColumn = screen.getByRole('region', { name: 'Kolom In Progress' })
    const inReviewColumn = screen.getByRole('region', { name: 'Kolom In Review' })
    const completedColumn = screen.getByRole('region', { name: 'Kolom Completed' })

    expect(within(todoColumn).getByText('Nadia Kusuma')).toBeInTheDocument()
    expect(within(todoColumn).getByText('1/4 selesai')).toBeInTheDocument()
    expect(within(inProgressColumn).getByText('Raka Pratama')).toBeInTheDocument()
    expect(within(inProgressColumn).getByText('Batas revisi tercapai')).toBeInTheDocument()
    expect(within(inReviewColumn).getByText('Tari Anindita')).toBeInTheDocument()
    expect(within(inReviewColumn).getByText('Tinjauan formal menunggu')).toBeInTheDocument()
    expect(within(inReviewColumn).getByText('Penawaran perubahan aktif')).toBeInTheDocument()
    expect(within(inReviewColumn).getByText('Fajar Nugroho')).toBeInTheDocument()
    expect(within(inReviewColumn).getByText('Menunggu penerimaan akhir')).toBeInTheDocument()
    expect(within(completedColumn).getByText('Ayu Kartika')).toBeInTheDocument()

    const detailLink = within(todoColumn).getByRole('link', {
      name: /Buka detail proyek Nadia Kusuma/i,
    })
    expect(detailLink).toHaveAttribute('href', `/workspace/projects/${MOCK_TODO_PROJECT_ID}`)

    // Move Nadia Kusuma from To Do -> In Progress via Select
    const statusTrigger = within(todoColumn).getByRole('combobox', {
      name: 'Status proyek Nadia Kusuma',
    })
    await user.click(statusTrigger)
    await user.click(await screen.findByRole('option', { name: 'Sedang dikerjakan (In Progress)' }))

    expect(await within(inProgressColumn).findByText('Nadia Kusuma')).toBeInTheDocument()
    expect(within(todoColumn).queryByText('Nadia Kusuma')).not.toBeInTheDocument()
  })

  it('links directly from DesignerInboxView Agreed/Completed rows to /workspace/projects/[projectId]', async () => {
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    renderInWorkspace(api, <DesignerInboxView />)

    const rakaProjectLink = await screen.findByRole('link', {
      name: /Buka proyek Raka Pratama/i,
    })
    expect(rakaProjectLink).toHaveAttribute(
      'href',
      `/workspace/projects/${MOCK_IN_PROGRESS_PROJECT_ID}`,
    )
  })

  it('handles EmptyState, ErrorState retry, and 401 refreshWorkspace 503 fallback without hanging on skeleton', async () => {
    const user = userEvent.setup()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const listDesignerProjects = vi
      .fn(baseApi.listDesignerProjects)
      .mockRejectedValueOnce(
        new ApiError({
          code: 'upstream_unavailable',
          isNetworkError: true,
          status: 503,
          title: 'Service Unavailable',
        }),
      )
      .mockResolvedValueOnce({ projects: [] })

    const { unmount } = renderInWorkspace(
      { ...baseApi, listDesignerProjects },
      <ProjectTrackerBoardView />,
    )

    expect(await screen.findByText('Koneksi ke server terganggu')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Coba lagi' }))
    expect(await screen.findByText('Belum ada proyek aktif maupun selesai')).toBeInTheDocument()

    unmount()

    // 401 -> refreshWorkspace fails with 503 -> falls back to retryable ErrorState without redirect
    const getWorkspace = vi
      .fn(baseApi.getWorkspace)
      .mockImplementationOnce(() => baseApi.getWorkspace())
      .mockRejectedValueOnce(
        new ApiError({
          code: 'upstream_unavailable',
          isNetworkError: true,
          status: 503,
          title: 'Service Unavailable',
        }),
      )
    const unauthorizedProjects = vi.fn(baseApi.listDesignerProjects).mockRejectedValueOnce(
      new ApiError({
        code: 'unauthorized',
        status: 401,
        title: 'Unauthorized',
      }),
    )

    const onRedirectToLogin = vi.fn()
    renderInWorkspace(
      { ...baseApi, getWorkspace, listDesignerProjects: unauthorizedProjects },
      <ProjectTrackerBoardView />,
      onRedirectToLogin,
    )

    expect(await screen.findByText('Sesi berakhir')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeEnabled()
    expect(onRedirectToLogin).not.toHaveBeenCalled()
  })

  it('surfaces 401 on card detail enrichment via refreshWorkspace, degrades gracefully on per-card 503, and prevents stale refresh from overwriting status update', async () => {
    const user = userEvent.setup()

    // 1. 401 on detail enrichment -> calls refreshWorkspace and shows retryable ErrorState on 503
    const authApi = createMockApiTransport({ initiallyAuthenticated: true })
    const getWorkspace = vi
      .fn(authApi.getWorkspace)
      .mockImplementationOnce(() => authApi.getWorkspace())
      .mockRejectedValueOnce(
        new ApiError({
          code: 'upstream_unavailable',
          isNetworkError: true,
          status: 503,
          title: 'Service Unavailable',
        }),
      )
    const getDesignerProject401 = vi.fn(authApi.getDesignerProject).mockRejectedValueOnce(
      new ApiError({
        code: 'unauthorized',
        status: 401,
        title: 'Unauthorized',
      }),
    )

    const { unmount } = renderInWorkspace(
      { ...authApi, getDesignerProject: getDesignerProject401, getWorkspace },
      <ProjectTrackerBoardView />,
    )
    expect(await screen.findByText('Sesi berakhir')).toBeInTheDocument()
    unmount()

    // 2. Per-card 503 degrades only that card while keeping board usable + stale refresh does not overwrite status change
    const boardApi = createMockApiTransport({ initiallyAuthenticated: true })
    let resolveSlowRefresh:
      | ((value: Awaited<ReturnType<ApiTransport['listDesignerProjects']>>) => void)
      | null = null
    const baseList = await boardApi.listDesignerProjects()
    const listDesignerProjects = vi
      .fn(boardApi.listDesignerProjects)
      .mockResolvedValueOnce(baseList)
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveSlowRefresh = resolve
          }),
      )
    const getDesignerProject = vi
      .fn(boardApi.getDesignerProject)
      .mockRejectedValueOnce(
        new ApiError({
          code: 'service_unavailable',
          status: 503,
          title: 'Service Unavailable',
        }),
      )
      .mockImplementation((id, opts) => boardApi.getDesignerProject(id, opts))

    renderInWorkspace(
      { ...boardApi, getDesignerProject, listDesignerProjects },
      <ProjectTrackerBoardView />,
    )

    const todoColumn = await screen.findByRole('region', { name: 'Kolom To Do' })
    const inProgressColumn = screen.getByRole('region', { name: 'Kolom In Progress' })
    expect(within(todoColumn).getByText('Nadia Kusuma')).toBeInTheDocument()

    // Start a slow refresh
    await user.click(screen.getByRole('button', { name: 'Muat ulang' }))

    // Meanwhile move Nadia Kusuma from To Do -> In Progress
    await user.click(
      within(todoColumn).getByRole('combobox', { name: 'Status proyek Nadia Kusuma' }),
    )
    await user.click(await screen.findByRole('option', { name: 'Sedang dikerjakan (In Progress)' }))
    expect(await within(inProgressColumn).findByText('Nadia Kusuma')).toBeInTheDocument()

    // Now resolve the stale refresh returning Nadia in To Do -> MUST NOT overwrite In Progress!
    await act(async () => {
      resolveSlowRefresh?.(baseList)
    })
    expect(within(inProgressColumn).getByText('Nadia Kusuma')).toBeInTheDocument()
    expect(within(todoColumn).queryByText('Nadia Kusuma')).not.toBeInTheDocument()
  })

  it('syncs stale tracker entry status from newer Project detail and allows independent per-project status updates', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })

    // Simulate list returning In Review while detail already shows Completed for Tari
    const baseList = await api.listDesignerProjects()
    const tariEntry = baseList.projects.find(p => p.clientName === 'Tari Anindita')!
    const tariDetail = await api.getDesignerProject(tariEntry.id)
    const completedTariDetail = {
      ...tariDetail,
      status: 'Completed' as const,
    }

    let resolveNadiaUpdate!: (
      value: Awaited<ReturnType<ApiTransport['updateProjectStatus']>>,
    ) => void
    const nadiaDetail = await api.getDesignerProject(MOCK_TODO_PROJECT_ID)
    const updateProjectStatus = vi
      .fn(api.updateProjectStatus)
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveNadiaUpdate = resolve
          }),
      )
      .mockImplementation((id, payload) => api.updateProjectStatus(id, payload))

    const getDesignerProject = vi
      .fn(api.getDesignerProject)
      .mockImplementation(async (id, opts) => {
        if (id === tariEntry.id) {
          return completedTariDetail
        }
        return api.getDesignerProject(id, opts)
      })

    renderInWorkspace(
      { ...api, getDesignerProject, updateProjectStatus },
      <ProjectTrackerBoardView />,
    )

    const completedColumn = await screen.findByRole('region', { name: 'Kolom Completed' })
    const inReviewColumn = screen.getByRole('region', { name: 'Kolom In Review' })
    const todoColumn = screen.getByRole('region', { name: 'Kolom To Do' })
    const inProgressColumn = screen.getByRole('region', { name: 'Kolom In Progress' })

    // Tari moved into Completed column based on fresher detail response
    expect(within(completedColumn).getByText('Tari Anindita')).toBeInTheDocument()
    expect(within(inReviewColumn).queryByText('Tari Anindita')).not.toBeInTheDocument()

    // Start updating Nadia (stays pending), then independently update Raka while Nadia is in flight
    await user.click(
      within(todoColumn).getByRole('combobox', { name: 'Status proyek Nadia Kusuma' }),
    )
    await user.click(await screen.findByRole('option', { name: 'Sedang dikerjakan (In Progress)' }))

    await user.click(
      within(inProgressColumn).getByRole('combobox', { name: 'Status proyek Raka Pratama' }),
    )
    await user.click(await screen.findByRole('option', { name: 'Dalam peninjauan (In Review)' }))

    expect(await within(inReviewColumn).findByText('Raka Pratama')).toBeInTheDocument()
    expect(updateProjectStatus).toHaveBeenCalledTimes(2)

    await act(async () => {
      resolveNadiaUpdate({ ...nadiaDetail, status: 'In Progress' })
    })
    expect(await within(inProgressColumn).findByText('Nadia Kusuma')).toBeInTheDocument()
  })

  it('renders tracker list immediately even when one card detail stalls and keeps Muat ulang enabled', async () => {
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    const getDesignerProject = vi
      .fn(api.getDesignerProject)
      .mockImplementation((projectId, opts) => {
        if (projectId === MOCK_TODO_PROJECT_ID) {
          return new Promise(() => {})
        }
        return api.getDesignerProject(projectId, opts)
      })

    renderInWorkspace({ ...api, getDesignerProject }, <ProjectTrackerBoardView />)

    // Board renders immediately with all cards and enabled reload button despite Nadia's stalled detail request
    expect(await screen.findByText('Nadia Kusuma')).toBeInTheDocument()
    const inProgressColumn = screen.getByRole('region', { name: 'Kolom In Progress' })
    expect(within(inProgressColumn).getByText('Raka Pratama')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeEnabled()
    // Other cards enrich independently (Raka's revision limit badge appears)
    expect(await within(inProgressColumn).findByText('Batas revisi tercapai')).toBeInTheDocument()
  })

  it('does not overwrite newer reloaded Project terms/badges when an earlier status PATCH resolves late', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })

    const tariBeforeOffer = await api.getDesignerProject('25000000-0000-4000-8000-000000000013')
    const tariAfterOffer = {
      ...tariBeforeOffer,
      changeOffers: tariBeforeOffer.changeOffers.map(offer => ({
        ...offer,
        decidedAt: '2026-12-25T03:30:00Z',
        status: 'Accepted' as const,
      })),
      currentTerms: {
        ...tariBeforeOffer.currentTerms,
        amount: 525_000,
        deliveryDate: '2027-01-20',
      },
    }

    let detailPhase: 'before' | 'after' = 'before'
    const getDesignerProject = vi
      .fn(api.getDesignerProject)
      .mockImplementation(async (projectId, opts) => {
        if (projectId === tariBeforeOffer.id) {
          return detailPhase === 'before' ? tariBeforeOffer : tariAfterOffer
        }
        return api.getDesignerProject(projectId, opts)
      })

    let resolveDelayedStatus!: (value: typeof tariBeforeOffer) => void
    const updateProjectStatus = vi.fn(api.updateProjectStatus).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveDelayedStatus = resolve
        }),
    )

    renderInWorkspace(
      { ...api, getDesignerProject, updateProjectStatus },
      <ProjectTrackerBoardView />,
    )

    const inReviewColumn = await screen.findByRole('region', { name: 'Kolom In Review' })
    expect(await within(inReviewColumn).findByText('Penawaran perubahan aktif')).toBeInTheDocument()

    // 1. Start status PATCH on Tari (captures pre-reload snapshot)
    await user.click(
      within(inReviewColumn).getByRole('combobox', { name: 'Status proyek Tari Anindita' }),
    )
    await user.click(await screen.findByRole('option', { name: 'Sedang dikerjakan (In Progress)' }))

    // 2. Client accepts Change Offer on server & Designer clicks Muat ulang -> board shows Rp 525.000 & no pending offer badge
    detailPhase = 'after'
    await user.click(screen.getByRole('button', { name: 'Muat ulang' }))
    await waitFor(() => {
      expect(
        within(inReviewColumn).queryByText('Penawaran perubahan aktif'),
      ).not.toBeInTheDocument()
    })
    expect(within(inReviewColumn).getByText(/525\.000/)).toBeInTheDocument()

    // 3. Delayed status PATCH resolves with older pre-offer snapshot -> MUST NOT restore pending-offer badge or old amount!
    await act(async () => {
      resolveDelayedStatus({ ...tariBeforeOffer, status: 'In Progress' })
    })

    await waitFor(() => {
      expect(screen.queryByText('Penawaran perubahan aktif')).not.toBeInTheDocument()
    })
    expect(screen.getAllByText(/525\.000/).length).toBeGreaterThanOrEqual(1)
  })
})
