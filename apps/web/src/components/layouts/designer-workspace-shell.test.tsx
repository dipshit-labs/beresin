import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { DesignerWorkspaceShell } from './designer-workspace-shell'

describe('DesignerWorkspaceShell mobile navigation drawer (Base UI Dialog)', () => {
  it('opens a modal dialog drawer, switches section, and closes cleanly', async () => {
    const user = userEvent.setup()
    const onSelectSection = vi.fn()

    render(
      <DesignerWorkspaceShell
        activeSection="inbox"
        pageTitle="Kotak Masuk"
        workspaceName="Studio Nala Visual"
        onSelectSection={onSelectSection}
      >
        <p>Konten kotak masuk</p>
      </DesignerWorkspaceShell>,
    )

    const menuTrigger = screen.getByRole('button', { name: 'Buka menu navigasi' })
    await user.click(menuTrigger)

    const dialog = await screen.findByRole('dialog', { name: 'Menu navigasi ruang kerja' })
    expect(dialog).toBeInTheDocument()

    const projectsButton = within(dialog).getByRole('button', { name: 'Pelacak Proyek' })
    await user.click(projectsButton)

    expect(onSelectSection).toHaveBeenCalledWith('projects')
    expect(
      screen.queryByRole('dialog', { name: 'Menu navigasi ruang kerja' }),
    ).not.toBeInTheDocument()
  })

  it('closes the mobile drawer on Escape and restores focus to the trigger', async () => {
    const user = userEvent.setup()

    render(
      <DesignerWorkspaceShell activeSection="inbox" pageTitle="Kotak Masuk">
        <p>Konten kotak masuk</p>
      </DesignerWorkspaceShell>,
    )

    const menuTrigger = screen.getByRole('button', { name: 'Buka menu navigasi' })
    await user.click(menuTrigger)

    expect(
      await screen.findByRole('dialog', { name: 'Menu navigasi ruang kerja' }),
    ).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(
      screen.queryByRole('dialog', { name: 'Menu navigasi ruang kerja' }),
    ).not.toBeInTheDocument()
    expect(menuTrigger).toHaveFocus()
  })
})
