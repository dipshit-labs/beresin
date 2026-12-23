import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import {
  AgentStatusBadge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  ProjectStatusBadge,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  ToastProvider,
  Toggle,
  useToast,
} from './index'

describe('Dialog and ConfirmDialog (Base UI)', () => {
  it('opens Dialog and closes on Escape key', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()

    render(
      <Dialog open title="Ringkasan Kapasitas" onClose={onClose}>
        <p>Detail kapasitas jadwal.</p>
      </Dialog>,
    )

    expect(screen.getByRole('dialog', { name: 'Ringkasan Kapasitas' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('blocks dismissal on ConfirmDialog while loading is true', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const onConfirm = vi.fn()

    render(
      <ConfirmDialog
        loading
        open
        description="Komisi akan ditutup permanen."
        title="Tutup komisi?"
        onClose={onClose}
        onConfirm={onConfirm}
      />,
    )

    expect(screen.getByRole('alertdialog', { name: 'Tutup komisi?' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tutup dialog' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Batal' })).toBeDisabled()

    await user.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('Tabs (Base UI)', () => {
  it('switches panels with ArrowRight keyboard navigation and keeps disabled tab non-activatable', async () => {
    const user = userEvent.setup()

    render(
      <Tabs defaultValue="brief">
        <TabsList aria-label="Detail komisi">
          <TabsTrigger value="brief">Brief Asli</TabsTrigger>
          <TabsTrigger disabled value="agent">
            Hasil Agen
          </TabsTrigger>
          <TabsTrigger value="proposal">Proposal</TabsTrigger>
        </TabsList>
        <TabsContent value="brief">Konten brief</TabsContent>
        <TabsContent value="agent">Konten agen</TabsContent>
        <TabsContent value="proposal">Konten proposal</TabsContent>
      </Tabs>,
    )

    const briefTab = screen.getByRole('tab', { name: 'Brief Asli' })
    briefTab.focus()
    expect(screen.getByText('Konten brief')).toBeInTheDocument()

    await user.keyboard('{ArrowRight}')
    const disabledTab = screen.getByRole('tab', { name: 'Hasil Agen' })
    expect(disabledTab).toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{Enter}')
    expect(screen.getByText('Konten brief')).toBeInTheDocument()

    await user.keyboard('{ArrowRight}')
    const proposalTab = screen.getByRole('tab', { name: 'Proposal' })
    expect(proposalTab).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByText('Konten proposal')).toBeInTheDocument()
  })
})

describe('Select (Base UI)', () => {
  it('renders placeholder initially and selects an option via popup', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()

    render(
      <Select
        label="Hak penggunaan"
        placeholder="Pilih hak penggunaan"
        onValueChange={onValueChange}
        options={[
          { label: 'Penggunaan pribadi', value: 'Personal' },
          { label: 'Penggunaan komersial', value: 'Commercial' },
        ]}
      />,
    )

    const trigger = screen.getByRole('combobox', { name: 'Hak penggunaan' })
    expect(trigger).toHaveTextContent('Pilih hak penggunaan')

    await user.click(trigger)
    const commercialOption = await screen.findByRole('option', { name: 'Penggunaan komersial' })
    await user.click(commercialOption)

    expect(onValueChange).toHaveBeenCalledWith('Commercial')
    expect(trigger).toHaveTextContent('Penggunaan komersial')
  })
})

describe('Checkbox and Toggle (Base UI)', () => {
  it('toggles Checkbox state and exposes mixed state when indeterminate', async () => {
    const user = userEvent.setup()
    const onCheckedChange = vi.fn()

    const { rerender } = render(
      <Checkbox indeterminate label="Pilih semua lampiran" onCheckedChange={onCheckedChange} />,
    )

    const checkbox = screen.getByRole('checkbox', { name: 'Pilih semua lampiran' })
    expect(checkbox).toHaveAttribute('aria-checked', 'mixed')

    rerender(<Checkbox label="Pilih semua lampiran" onCheckedChange={onCheckedChange} />)
    await user.click(checkbox)
    expect(onCheckedChange).toHaveBeenCalledWith(true)
    expect(checkbox).toHaveAttribute('aria-checked', 'true')
  })

  it('toggles Toggle switch and disables hidden form input when disabled', async () => {
    const user = userEvent.setup()

    function ToggleHarness() {
      const [checked, setChecked] = useState(false)
      return (
        <form>
          <Toggle
            checked={checked}
            label="Buka penerimaan"
            name="intakeOpen"
            onCheckedChange={setChecked}
          />
          <Toggle checked disabled label="Penerimaan terkunci" name="lockedIntake" />
        </form>
      )
    }

    const { container } = render(<ToggleHarness />)
    const activeSwitch = screen.getByRole('switch', { name: 'Buka penerimaan' })
    expect(activeSwitch).toHaveAttribute('aria-checked', 'false')

    await user.click(activeSwitch)
    expect(activeSwitch).toHaveAttribute('aria-checked', 'true')

    const lockedInput = container.querySelector<HTMLInputElement>('input[name="lockedIntake"]')
    expect(lockedInput).toBeDisabled()
  })
})

describe('Textarea character counter', () => {
  it('tracks live length for uncontrolled textareas with defaultValue', async () => {
    const user = userEvent.setup()

    render(<Textarea showCount defaultValue="Halo" label="Catatan" maxLength={100} />)

    expect(screen.getByText('4/100')).toBeInTheDocument()
    const field = screen.getByLabelText('Catatan')
    await user.type(field, ' dunia')
    expect(screen.getByText('10/100')).toBeInTheDocument()
  })
})

describe('ToastProvider and useToast (Base UI)', () => {
  it('adds and dismisses a toast notification', async () => {
    const user = userEvent.setup()

    function ToastTrigger() {
      const { toast } = useToast()
      return (
        <Button
          onClick={() =>
            toast({
              description: 'Draf proposal tersimpan tanpa reservasi kapasitas.',
              title: 'Draf tersimpan',
              variant: 'success',
            })
          }
        >
          Simpan draf
        </Button>
      )
    }

    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Simpan draf' }))
    expect(await screen.findByText('Draf tersimpan')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Tutup notifikasi' }))
    expect(screen.queryByText('Draf tersimpan')).not.toBeInTheDocument()
  })
})

describe('StatusBadge accessible text', () => {
  it('exposes visually hidden qualifiers without setting aria-label on generic spans', () => {
    const { container } = render(
      <div>
        <AgentStatusBadge invalidated status="Completed" />
        <ProjectStatusBadge status="In Progress" />
      </div>,
    )

    const agentBadge = container.querySelector('[data-status-family="agent"]')
    expect(agentBadge).not.toHaveAttribute('aria-label')
    expect(agentBadge).toHaveTextContent('Status AgenAnalisis selesai (tidak lagi berlaku)')

    const projectBadge = container.querySelector('[data-status-family="project"]')
    expect(projectBadge).not.toHaveAttribute('aria-label')
    expect(projectBadge).toHaveTextContent('Status proyek: Sedang dikerjakan')
  })
})
