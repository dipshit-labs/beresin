import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '@/components/ui'
import { WorkspaceGuard } from '@/features/workspace/workspace-guard'
import { createMockApiTransport } from '@/lib/api'

import { WorkspaceSettingsView } from './workspace-settings-view'

const mockRouter = { replace: vi.fn() }

vi.mock('next/navigation', () => ({
  usePathname: () => '/workspace/settings',
  useRouter: () => mockRouter,
}))

describe('WorkspaceSettingsView', () => {
  it('saves updated global intake, disabled capacity soft limit (null), and currency warning', async () => {
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    const updateSpy = vi.spyOn(api, 'updateWorkspace')
    const user = userEvent.setup()

    render(
      <ToastProvider>
        <WorkspaceGuard api={api}>
          <WorkspaceSettingsView />
        </WorkspaceGuard>
      </ToastProvider>,
    )

    expect(
      await screen.findByRole('heading', { name: 'Pengaturan Ruang Kerja' }),
    ).toBeInTheDocument()

    const intakeSwitch = screen.getByRole('switch', { name: 'Buka penerimaan permintaan baru' })
    expect(intakeSwitch).toHaveAttribute('aria-checked', 'true')
    await user.click(intakeSwitch)
    expect(intakeSwitch).toHaveAttribute('aria-checked', 'false')

    const capacitySwitch = screen.getByRole('switch', {
      name: 'Aktifkan peringatan batas kapasitas',
    })
    await user.click(capacitySwitch)
    expect(screen.getByText(/Batas kapasitas dinonaktifkan/i)).toBeInTheDocument()

    const currencySelect = screen.getByRole('combobox', { name: 'Mata uang katalog' })
    await user.click(currencySelect)
    await user.click(await screen.findByRole('option', { name: /USD/i }))
    expect(screen.getByText('Perhatian saat mengganti mata uang ruang kerja')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Simpan pengaturan' }))

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1)
    })

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        capacitySoftLimit: null,
        currency: 'USD',
        intakeOpen: false,
      }),
    )

    expect(await screen.findByText('Pengaturan ruang kerja tersimpan')).toBeInTheDocument()
  })

  it('prevents saving when working hours overlap on the same day', async () => {
    const api = createMockApiTransport({ initiallyAuthenticated: true })
    const updateSpy = vi.spyOn(api, 'updateWorkspace')
    const user = userEvent.setup()

    render(
      <ToastProvider>
        <WorkspaceGuard api={api}>
          <WorkspaceSettingsView />
        </WorkspaceGuard>
      </ToastProvider>,
    )

    expect(
      await screen.findByRole('heading', { name: 'Pengaturan Ruang Kerja' }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Tambah jam kerja' }))
    await user.click(screen.getByRole('button', { name: 'Simpan pengaturan' }))

    expect(await screen.findByText(/tidak boleh saling tumpang tindih/i)).toBeInTheDocument()
    expect(updateSpy).not.toHaveBeenCalled()

    // Removing the colliding row clears stale index-based workingHours errors immediately
    const removeButtons = screen.getAllByRole('button', { name: /Hapus jadwal Senin/i })
    const lastRemove = removeButtons.at(-1)
    expect(lastRemove).toBeDefined()
    if (lastRemove) {
      await user.click(lastRemove)
    }
    expect(screen.queryByText(/tidak boleh saling tumpang tindih/i)).not.toBeInTheDocument()
  })
})
