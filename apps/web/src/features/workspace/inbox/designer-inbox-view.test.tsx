import type { ReactNode } from 'react'

import type { ApiTransport } from '@/lib/api'

import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import { ApiError, createMockApiTransport, MOCK_PROPOSAL_COMMISSION_ID } from '@/lib/api'

import { WorkspaceGuard } from '../workspace-guard'
import { DesignerInboxView } from './designer-inbox-view'

const mockRouter = { push: vi.fn(), replace: vi.fn() }

vi.mock('next/navigation', () => ({
  usePathname: () => '/workspace/inbox',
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

describe('DesignerInboxView', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    mockRouter.push.mockReset()
    mockRouter.replace.mockReset()
  })

  it('renders separate Commission lifecycle and Agent status badges, decline notices, filters, and detail links', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport({ initiallyAuthenticated: true })

    renderInWorkspace(api, <DesignerInboxView />)

    const list = await screen.findByRole('list', { name: 'Daftar komisi kotak masuk' })
    expect(within(list).getByText('Dina Maharani')).toBeInTheDocument()
    expect(within(list).getByText('Bagas Wijaya')).toBeInTheDocument()
    expect(within(list).getByText('Sinta Lestari')).toBeInTheDocument()

    // Separate semantic badges rendered for Commission lifecycle vs Agent run
    expect(list.querySelectorAll('[data-status-family="commission"]').length).toBeGreaterThan(0)
    expect(list.querySelectorAll('[data-status-family="agent"]').length).toBeGreaterThan(0)

    // Client decline / RequestChanges notice surfaced on Dina's item
    expect(within(list).getByText('Klien meminta perubahan')).toBeInTheDocument()

    // Detail link points to canonical /workspace/inbox/[commissionId]
    const dinaLink = screen.getByRole('link', {
      name: /Tinjau komisi Dina Maharani/i,
    })
    expect(dinaLink).toHaveAttribute('href', `/workspace/inbox/${MOCK_PROPOSAL_COMMISSION_ID}`)

    // Filter by lifecycle tab "Disepakati"
    await user.click(screen.getByRole('tab', { name: /Disepakati/i }))
    expect(screen.getByText('Raka Pratama')).toBeInTheDocument()
    expect(screen.queryByText('Dina Maharani')).not.toBeInTheDocument()

    // Search with no match shows reset filter empty state
    const searchInput = screen.getByLabelText('Cari nama klien atau layanan')
    await user.type(searchInput, 'nama-tidak-ada-xyz')
    expect(screen.getByText('Tidak ada hasil yang cocok')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Reset filter' }))
    expect(screen.getByText('Dina Maharani')).toBeInTheDocument()
  })

  it('shows EmptyState when inbox is empty and ErrorState with retry on 503 without redirecting', async () => {
    const user = userEvent.setup()
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const listInboxCommissions = vi
      .fn(baseApi.listInboxCommissions)
      .mockRejectedValueOnce(
        new ApiError({
          code: 'upstream_unavailable',
          isNetworkError: true,
          status: 503,
          title: 'Service Unavailable',
        }),
      )
      .mockResolvedValueOnce({ items: [] })

    const onRedirectToLogin = vi.fn()
    renderInWorkspace(
      { ...baseApi, listInboxCommissions },
      <DesignerInboxView />,
      onRedirectToLogin,
    )

    expect(await screen.findByText('Koneksi ke server terganggu')).toBeInTheDocument()
    expect(onRedirectToLogin).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Coba lagi' }))
    expect(await screen.findByText('Belum ada permintaan masuk')).toBeInTheDocument()
  })

  it('transitions to retryable ErrorState when 401 refreshWorkspace fails with 503 instead of hanging on skeleton', async () => {
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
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
    const listInboxCommissions = vi.fn(baseApi.listInboxCommissions).mockRejectedValueOnce(
      new ApiError({
        code: 'unauthorized',
        status: 401,
        title: 'Unauthorized',
      }),
    )

    renderInWorkspace({ ...baseApi, getWorkspace, listInboxCommissions }, <DesignerInboxView />)

    expect(await screen.findByText('Sesi berakhir')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeEnabled()
  })

  it('renders Inbox immediately even when optional project lookup stalls and propagates 401 from project lookup', async () => {
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })

    // 1. Stalled listDesignerProjects must NOT block rendering commissions or Muat ulang
    const stalledProjects = vi.fn(
      () => new Promise<Awaited<ReturnType<ApiTransport['listDesignerProjects']>>>(() => {}),
    )
    const { unmount } = renderInWorkspace(
      { ...baseApi, listDesignerProjects: stalledProjects },
      <DesignerInboxView />,
    )

    expect(await screen.findByText('Dina Maharani')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeEnabled()
    unmount()

    // 2. 401 from listDesignerProjects triggers refreshWorkspace and ErrorState on 503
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

    renderInWorkspace(
      { ...baseApi, getWorkspace, listDesignerProjects: unauthorizedProjects },
      <DesignerInboxView />,
    )

    expect(await screen.findByText('Sesi berakhir')).toBeInTheDocument()
  })

  it('displays session ErrorState immediately on project lookup 401 even when refreshWorkspace stalls', async () => {
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const stalledRefreshWorkspace = vi
      .fn(baseApi.getWorkspace)
      .mockImplementationOnce(() => baseApi.getWorkspace())
      .mockImplementationOnce(() => new Promise(() => {}))
    const unauthorizedProjects = vi.fn(baseApi.listDesignerProjects).mockRejectedValueOnce(
      new ApiError({
        code: 'unauthorized',
        status: 401,
        title: 'Unauthorized',
      }),
    )

    renderInWorkspace(
      {
        ...baseApi,
        getWorkspace: stalledRefreshWorkspace,
        listDesignerProjects: unauthorizedProjects,
      },
      <DesignerInboxView />,
    )

    // Session error renders immediately without waiting for stalled getWorkspace()
    expect(await screen.findByText('Sesi berakhir')).toBeInTheDocument()
  })
})
