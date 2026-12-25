import type { ReactNode } from 'react'

import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import { createMockApiTransport, MOCK_DESIGNER_SLUG } from '@/lib/api'

import { DemoLauncherView } from './demo-launcher-view'
import { DemoMagicLinkBanner } from './demo-magic-link-banner'
import { resolveSafeAppUrl } from './url-safety'

const mockRouter = { push: vi.fn(), replace: vi.fn() }

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}))

function renderWithToast(ui: ReactNode) {
  return render(<ToastProvider>{ui}</ToastProvider>)
}

describe('DemoLauncherView', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    mockRouter.push.mockReset()
    mockRouter.replace.mockReset()
  })

  it('renders demo isolation notice, Enter Designer demo action, Try as Client link, and surfaces demo magic-link helper banner in mock mode', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()
    const onDesignerEntered = vi.fn()

    renderWithToast(
      <DemoLauncherView showMockShortcuts api={api} onDesignerEntered={onDesignerEntered} />,
    )

    expect(
      await screen.findByRole('heading', { name: 'Peluncur Demo Beresin' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Lingkungan demo interaktif tanpa pendaftaran')).toBeInTheDocument()

    // Try as Client link points to public demo catalog
    const clientLink = screen.getByRole('link', { name: /Coba sebagai Klien/i })
    expect(clientLink).toHaveAttribute('href', `/designers/${MOCK_DESIGNER_SLUG}`)

    // Generate demo portal magic link and check subtle helper banner
    await user.click(screen.getByRole('button', { name: /Buat tautan demo Proposal aktif/i }))
    expect(
      await screen.findByText('Tautan demo portal Klien (Proposal aktif siap ditinjau)'),
    ).toBeInTheDocument()
    const openMagicLink = screen.getByRole('link', { name: /Buka tautan verifikasi/i })
    expect(openMagicLink).toHaveAttribute('href', expect.stringContaining('/verify?token='))

    // Enter Designer demo starts session and triggers navigation
    await user.click(screen.getByRole('button', { name: /Masuk sebagai Desainer demo/i }))
    expect(onDesignerEntered).toHaveBeenCalledWith('/workspace/inbox')

    // Designer session is now active on the transport
    const session = await api.getDesignerSession()
    expect(session.email).toBe('demo@beresin.app')
  })

  it('hides hardcoded mock fixture shortcuts when showMockShortcuts is false (live mode)', async () => {
    const api = createMockApiTransport()
    renderWithToast(<DemoLauncherView api={api} showMockShortcuts={false} />)

    expect(
      await screen.findByRole('heading', { name: 'Peluncur Demo Beresin' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Masuk sebagai Desainer demo/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Coba sebagai Klien/i })).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Buat tautan demo Proposal aktif/i }),
    ).not.toBeInTheDocument()
  })

  it.each([false, true])(
    'reports the disabled reset schedule (mock shortcuts: %s)',
    async showMockShortcuts => {
      const api = createMockApiTransport()
      vi.spyOn(api, 'getDemoLauncher').mockResolvedValue({
        clientUrl: '/designers/demo-studio',
        designerUrl: '/login?demo=1',
        nextResetAt: null,
      })
      renderWithToast(<DemoLauncherView api={api} showMockShortcuts={showMockShortcuts} />)

      expect(
        await screen.findByText('Reset otomatis ruang kerja demo dinonaktifkan.'),
      ).toBeInTheDocument()
      expect(screen.queryByText(/jadwal reset otomatis.*berikutnya/i)).not.toBeInTheDocument()
    },
  )

  it('rejects unsafe schemes and unexpected cross-origin URLs in DemoMagicLinkBanner and resolveSafeAppUrl', () => {
    expect(resolveSafeAppUrl('/commissions/abc/verify?token=1')).toBe(
      '/commissions/abc/verify?token=1',
    )
    expect(
      resolveSafeAppUrl(
        'https://beresin.app/commissions/abc/verify?token=1',
        'https://beresin.app',
      ),
    ).toBe('/commissions/abc/verify?token=1')
    expect(resolveSafeAppUrl('javascript:alert(1)')).toBeNull()
    expect(resolveSafeAppUrl('//evil.example/commissions/abc')).toBeNull()
    expect(
      resolveSafeAppUrl(
        'https://evil.example/commissions/abc/verify?token=1',
        'https://beresin.app',
      ),
    ).toBeNull()

    const { container } = render(
      <DemoMagicLinkBanner url="https://evil.example/commissions/abc/verify?token=1" />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('associates copy-success state strictly with the copied URL and ignores stale clipboard resolutions', async () => {
    const user = userEvent.setup()
    let resolveFirstCopy!: () => void
    const writeText = vi.fn().mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveFirstCopy = resolve
        }),
    )
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const { rerender } = render(
      <DemoMagicLinkBanner url="/commissions/1/verify?token=first-token" />,
    )

    await user.click(screen.getByRole('button', { name: 'Salin tautan' }))
    // URL changes before the first clipboard write resolves
    rerender(<DemoMagicLinkBanner url="/commissions/1/verify?token=second-token" />)

    await act(async () => {
      resolveFirstCopy()
    })

    expect(screen.getByRole('button', { name: 'Salin tautan' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tautan disalin' })).not.toBeInTheDocument()
  })
})
