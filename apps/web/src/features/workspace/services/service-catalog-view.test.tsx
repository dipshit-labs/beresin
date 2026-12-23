import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import { WorkspaceGuard } from '@/features/workspace/workspace-guard'
import { createMockApiTransport } from '@/lib/api'

import { ServiceCatalogView } from './service-catalog-view'

const mockRouter = { replace: vi.fn() }

vi.mock('next/navigation', () => ({
  usePathname: () => '/workspace/services',
  useRouter: () => mockRouter,
}))

describe('ServiceCatalogView', () => {
  it('lists active and archived services, creates a new service, validates sample uploads without PDF, and archives via ConfirmDialog', async () => {
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    const createSpy = vi.spyOn(api, 'createService')
    const archiveSpy = vi.spyOn(api, 'archiveService')
    const user = userEvent.setup()

    render(
      <ToastProvider>
        <WorkspaceGuard api={api}>
          <ServiceCatalogView />
        </WorkspaceGuard>
      </ToastProvider>,
    )

    expect(await screen.findByText('Ilustrasi Avatar Karakter')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /Diarsipkan/i }))
    expect(await screen.findByText('Paket Stiker Komunitas (Arsip)')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /Aktif/i }))
    await user.click(screen.getByRole('button', { name: 'Tambah layanan' }))

    await user.type(screen.getByLabelText(/Nama layanan/i), 'Ilustrasi Sampul Buku')
    await user.type(
      screen.getByLabelText(/Deskripsi layanan/i),
      'Ilustrasi sampul depan siap cetak untuk novel indie.',
    )
    await user.type(screen.getByLabelText(/^Harga dasar/i), '650000')

    await user.click(screen.getByRole('button', { name: 'Buat layanan' }))

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledTimes(1)
    })
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        basePrice: 650_000,
        slug: 'ilustrasi-sampul-buku',
        title: 'Ilustrasi Sampul Buku',
      }),
    )

    expect(await screen.findByText('Layanan berhasil dibuat')).toBeInTheDocument()

    // Sample upload rejects PDF and accepts PNG via 2-step flow
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')
    expect(fileInput).not.toBeNull()
    const inputEl = fileInput as HTMLInputElement

    const pdfFile = new File(['%PDF-1.4'], 'portofolio.pdf', { type: 'application/pdf' })
    fireEvent.change(inputEl, { target: { files: [pdfFile] } })
    expect(await screen.findByText(/Gunakan format PNG, JPG, atau WebP\./i)).toBeInTheDocument()

    const pngFile = new File(['png-content'], 'sampul-01.png', { type: 'image/png' })
    fireEvent.change(inputEl, { target: { files: [pngFile] } })
    expect(await screen.findByText('sampul-01.png')).toBeInTheDocument()

    // Back to list and soft-archive the newly created service via ConfirmDialog
    await user.click(screen.getByRole('button', { name: 'Kembali ke daftar layanan' }))
    expect(await screen.findByText('Ilustrasi Sampul Buku')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Arsipkan layanan Ilustrasi Sampul Buku' }))
    expect(
      await screen.findByRole('alertdialog', { name: 'Arsipkan "Ilustrasi Sampul Buku"?' }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Arsipkan layanan' }))

    await waitFor(() => {
      expect(archiveSpy).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByText('Ilustrasi Sampul Buku')).not.toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /Diarsipkan/i }))
    expect(await screen.findByText('Ilustrasi Sampul Buku')).toBeInTheDocument()
  })
})
