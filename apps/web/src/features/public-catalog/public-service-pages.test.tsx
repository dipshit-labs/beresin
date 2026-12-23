import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { createMockApiTransport, MOCK_DESIGNER_SLUG } from '@/lib/api'

import { PublicDesignerCatalogView } from './public-designer-catalog-view'
import { PublicServiceDetailView } from './public-service-detail-view'

describe('Unauthenticated public Service pages (QR target)', () => {
  it('renders public designer catalog with dynamic currency and keeps services visible when global intake is closed', async () => {
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    await api.updateWorkspace({ currency: 'USD', intakeOpen: false })

    render(<PublicDesignerCatalogView api={api} designerSlug={MOCK_DESIGNER_SLUG} />)

    expect(await screen.findByText('Ilustrasi Avatar Karakter')).toBeInTheDocument()
    expect(screen.getByText('Penerimaan permintaan sedang ditutup')).toBeInTheDocument()
    expect(screen.queryByText('Paket Stiker Komunitas (Arsip)')).not.toBeInTheDocument()
    expect(screen.getAllByText(/US\$/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/Mata uang bawaan: IDR/i)).not.toBeInTheDocument()
    expect(screen.getByText('Mata uang katalog: USD')).toBeInTheDocument()
  })

  it('renders open service detail with gallery, policy summary, brief questions, and active CTA', async () => {
    const api = createMockApiTransport()
    const user = userEvent.setup()

    render(
      <PublicServiceDetailView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="ilustrasi-avatar"
      />,
    )

    expect(
      await screen.findByRole('heading', { name: 'Ilustrasi Avatar Karakter' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Rp 350.000')).toBeInTheDocument()
    expect(screen.getByText('5 hari kerja')).toBeInTheDocument()
    expect(
      screen.getByText(/Apakah ilustrasi ini untuk penggunaan pribadi atau komersial/i),
    ).toBeInTheDocument()

    const ctaButton = screen.getByRole('button', { name: 'Ajukan brief' })
    expect(ctaButton).toBeEnabled()
    await user.click(ctaButton)
    expect(
      await screen.findByRole('dialog', { name: 'Ajukan brief untuk Ilustrasi Avatar Karakter' }),
    ).toBeInTheDocument()
  })

  it('shows closed intake banner and disables CTA without hiding service details when service intake is closed', async () => {
    const api = createMockApiTransport()

    render(
      <PublicServiceDetailView
        api={api}
        designerSlug={MOCK_DESIGNER_SLUG}
        serviceSlug="poster-acara"
      />,
    )

    expect(
      await screen.findByRole('heading', { name: 'Desain Poster & Key Visual Acara' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Penerimaan brief untuk layanan ini sedang ditutup'),
    ).toBeInTheDocument()
    expect(screen.getByText('Rp 1.200.000')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Penerimaan sedang ditutup' })).toBeDisabled()
  })
})
