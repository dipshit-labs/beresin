import type { ReactNode } from 'react'

import { render, screen } from '@testing-library/react'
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
    mockRouter.push.mockReset()
    mockRouter.replace.mockReset()
  })

  it('renders demo isolation notice, Enter Designer demo action, Try as Client link, and surfaces demo magic-link helper banner', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()
    const onDesignerEntered = vi.fn()

    renderWithToast(<DemoLauncherView api={api} onDesignerEntered={onDesignerEntered} />)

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
    expect(onDesignerEntered).toHaveBeenCalledWith('/workspace/services')

    // Designer session is now active on the transport
    const session = await api.getDesignerSession()
    expect(session.email).toBe('demo@beresin.app')
  })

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
})
