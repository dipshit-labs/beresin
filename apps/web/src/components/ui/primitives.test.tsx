import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import {
  AgentStatusBadge,
  Button,
  buttonVariants,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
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

describe('Button and buttonVariants', () => {
  it('generates reusable CTA pill classes for link-based actions without duplicating button styles', () => {
    const classes = buttonVariants({ fullWidth: true, shape: 'pill', size: 'lg', variant: 'cta' })

    expect(classes).toContain('bg-action-cta-bg')
    expect(classes).toContain('text-action-cta-fg')
    expect(classes).toContain('hover:bg-action-cta-hover')
    expect(classes).toContain('active:bg-action-cta-active')
    expect(classes).toContain('rounded-full')
    expect(classes).toContain('px-6')
    expect(classes).toContain('w-full')
  })

  it('keeps default shape backward-compatible for workspace buttons while supporting cta and pill props', () => {
    const { rerender } = render(<Button>Simpan draf</Button>)
    const defaultButton = screen.getByRole('button', { name: 'Simpan draf' })
    expect(defaultButton.className).toContain('bg-brand-primary')
    expect(defaultButton.className).toContain('rounded-lg')
    expect(defaultButton.className).not.toContain('rounded-full')

    rerender(
      <Button shape="pill" size="md" variant="cta">
        Ajukan brief
      </Button>,
    )
    const ctaPillButton = screen.getByRole('button', { name: 'Ajukan brief' })
    expect(ctaPillButton.className).toContain('bg-action-cta-bg')
    expect(ctaPillButton.className).toContain('text-action-cta-fg')
    expect(ctaPillButton.className).toContain('rounded-full')
    expect(ctaPillButton.className).toContain('px-5')
  })
})

describe('Card bento and radius variants', () => {
  it('preserves rounded-xl default for workspace cards and applies hairline borders', () => {
    const { container } = render(<Card>Konten kartu</Card>)
    const card = container.firstElementChild as HTMLElement

    expect(card.className).toContain('rounded-xl')
    expect(card.className).toContain('border-border-hairline')
    expect(card.className).toContain('bg-surface-card')
  })

  it('supports bento-cobalt, bento-teal, inner-frame, and explicit radius overrides', () => {
    const { container, rerender } = render(<Card variant="bento-cobalt">Kartu cobalt</Card>)
    const cobaltCard = container.firstElementChild as HTMLElement
    expect(cobaltCard.className).toContain('bg-surface-wash-cobalt')
    expect(cobaltCard.className).toContain('rounded-3xl')

    rerender(
      <Card radius="2xl" variant="bento-teal">
        Kartu teal
      </Card>,
    )
    const tealCard = container.firstElementChild as HTMLElement
    expect(tealCard.className).toContain('bg-surface-wash-teal')
    expect(tealCard.className).toContain('rounded-2xl')
    expect(tealCard.className).not.toContain('rounded-3xl')

    rerender(<Card variant="inner-frame">Bingkai dalam</Card>)
    const innerFrame = container.firstElementChild as HTMLElement
    expect(innerFrame.className).toContain('bg-surface-card')
    expect(innerFrame.className).toContain('border-border-hairline')
    expect(innerFrame.className).toContain('rounded-2xl')
  })

  it('applies motion-safe hover lift only on interactive cards', () => {
    const { container, rerender } = render(<Card variant="interactive">Kartu interaktif</Card>)
    const interactiveCard = container.firstElementChild as HTMLElement
    expect(interactiveCard.className).toContain('motion-safe:hover:-translate-y-0.5')

    rerender(<Card variant="elevated">Kartu elevasi</Card>)
    const elevatedCard = container.firstElementChild as HTMLElement
    expect(elevatedCard.className).not.toContain('hover:-translate-y-0.5')
  })
})

describe('EmptyState tonal framing', () => {
  it('defaults to cobalt tone with rounded-2xl framing and supports teal and neutral tones', () => {
    const { container, rerender } = render(
      <EmptyState description="Belum ada permintaan masuk." title="Kotak masuk kosong" />,
    )
    const defaultEmpty = container.firstElementChild as HTMLElement
    expect(defaultEmpty).toHaveAttribute('data-tone', 'cobalt')
    expect(defaultEmpty.className).toContain('rounded-2xl')
    expect(defaultEmpty.className).toContain('bg-surface-wash-cobalt')

    rerender(
      <EmptyState
        description="Belum ada proyek aktif."
        title="Pelacak proyek kosong"
        tone="teal"
      />,
    )
    const tealEmpty = container.firstElementChild as HTMLElement
    expect(tealEmpty).toHaveAttribute('data-tone', 'teal')
    expect(tealEmpty.className).toContain('bg-surface-wash-teal')

    rerender(
      <EmptyState
        compact
        description="Tidak ada catatan tambahan."
        title="Belum ada catatan"
        tone="neutral"
      />,
    )
    const neutralCompact = container.firstElementChild as HTMLElement
    expect(neutralCompact).toHaveAttribute('data-tone', 'neutral')
    expect(neutralCompact.className).toContain('bg-surface-subtle/50')
    expect(neutralCompact.className).toContain('py-7')
  })
})
