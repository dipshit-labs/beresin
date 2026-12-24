import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import { ApiError, createMockApiTransport } from '@/lib/api'

import { WorkspaceFrame } from './workspace-frame'
import { WorkspaceGuard } from './workspace-guard'

const mockRouter = { replace: vi.fn() }

vi.mock('next/navigation', () => ({
  usePathname: () => '/workspace/services',
  useRouter: () => mockRouter,
}))

describe('WorkspaceGuard and WorkspaceFrame', () => {
  it('redirects to /login with next parameter when session check returns 401', async () => {
    const api = createMockApiTransport({ initiallyAuthenticated: false })
    const onRedirectToLogin = vi.fn()

    render(
      <ToastProvider>
        <WorkspaceGuard api={api} onRedirectToLogin={onRedirectToLogin}>
          <p>Konten privat</p>
        </WorkspaceGuard>
      </ToastProvider>,
    )

    await waitFor(() => {
      expect(onRedirectToLogin).toHaveBeenCalledWith('/login?next=%2Fworkspace%2Fservices')
    })
    expect(screen.queryByText('Konten privat')).not.toBeInTheDocument()
  })

  it('shows ErrorState with retry on 503 outage instead of redirecting to /login', async () => {
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const getDesignerSession = vi
      .fn(baseApi.getDesignerSession)
      .mockRejectedValueOnce(
        new ApiError({
          code: 'upstream_unavailable',
          isNetworkError: true,
          status: 503,
          title: 'Service Unavailable',
        }),
      )
      .mockImplementationOnce(() => baseApi.getDesignerSession())

    const wrappedApi = { ...baseApi, getDesignerSession }
    const onRedirectToLogin = vi.fn()
    const user = userEvent.setup()

    render(
      <ToastProvider>
        <WorkspaceGuard api={wrappedApi} onRedirectToLogin={onRedirectToLogin}>
          <p>Konten ruang kerja aktif</p>
        </WorkspaceGuard>
      </ToastProvider>,
    )

    expect(await screen.findByText('Koneksi ke server terganggu')).toBeInTheDocument()
    expect(onRedirectToLogin).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Coba lagi' }))
    expect(await screen.findByText('Konten ruang kerja aktif')).toBeInTheDocument()
  })

  it('renders WorkspaceFrame with live intake status and supports signing out', async () => {
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    const onRedirectToLogin = vi.fn()
    const user = userEvent.setup()

    render(
      <ToastProvider>
        <WorkspaceGuard api={api} onRedirectToLogin={onRedirectToLogin}>
          <WorkspaceFrame activeSection="services" pageTitle="Katalog Layanan">
            <p>Daftar layanan</p>
          </WorkspaceFrame>
        </WorkspaceGuard>
      </ToastProvider>,
    )

    expect(await screen.findByRole('heading', { name: 'Katalog Layanan' })).toBeInTheDocument()
    expect(screen.getAllByText('Penerimaan dibuka').length).toBeGreaterThan(0)

    const signOutButtons = screen.getAllByRole('button', { name: 'Keluar' })
    const firstSignOut = signOutButtons[0]
    expect(firstSignOut).toBeDefined()
    if (firstSignOut) {
      await user.click(firstSignOut)
    }

    await waitFor(() => {
      expect(onRedirectToLogin).toHaveBeenCalledWith('/login')
    })
  })

  it('shows sync error state when Workspace ID does not match the Designer session', async () => {
    const baseApi = createMockApiTransport({ initiallyAuthenticated: true })
    const mismatchedApi = {
      ...baseApi,
      getWorkspace: async () => {
        const ws = await baseApi.getWorkspace()
        return { ...ws, id: '99999999-0000-4000-8000-000000000099' }
      },
    }

    render(
      <ToastProvider>
        <WorkspaceGuard api={mismatchedApi}>
          <p>Konten privat</p>
        </WorkspaceGuard>
      </ToastProvider>,
    )

    expect(await screen.findByText('Sesi ruang kerja tidak sinkron')).toBeInTheDocument()
    expect(screen.queryByText('Konten privat')).not.toBeInTheDocument()
  })
})
