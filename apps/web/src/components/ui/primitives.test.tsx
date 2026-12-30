import type { FormEvent } from 'react'

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { BrandMark } from '@/components/brand/brand-mark'
import { GuestPortalShell, PublicServiceShell } from '@/components/layouts'

import {
  AgentStatusBadge,
  Alert,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  FileDropzone,
  ProjectStatusBadge,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  TextInput,
  ToastProvider,
  Toggle,
  useToast,
} from './index'

describe('Shared npm cn class merging on UI components', () => {
  it('lets custom token overrides win on Button while preserving responsive, focus, and disabled utilities', () => {
    render(
      <Button
        className="bg-surface-card text-ink-primary hover:bg-surface-hover font-display rounded-full px-5 sm:px-6"
        variant="primary"
      >
        Simpan
      </Button>,
    )

    const button = screen.getByRole('button', { name: 'Simpan' })
    const classes = button.className.split(/\s+/)

    // Overridden base and hover tokens must be replaced, not duplicated
    expect(classes).toContain('bg-surface-card')
    expect(classes).not.toContain('bg-brand-primary')
    expect(classes).toContain('hover:bg-surface-hover')
    expect(classes).not.toContain('hover:bg-brand-primary-hover')
    expect(classes).toContain('text-ink-primary')
    expect(classes).not.toContain('text-brand-primary-foreground')
    expect(classes).toContain('rounded-full')
    expect(classes).not.toContain('rounded-lg')
    expect(classes).toContain('px-5')
    expect(classes).not.toContain('px-4')
    expect(classes).toContain('font-display')

    // Unrelated responsive, focus-visible, and disabled utilities must survive
    expect(classes).toContain('sm:px-6')
    expect(classes).toContain('focus-visible:outline-ring-focus')
    expect(classes).toContain('disabled:opacity-55')
    expect(classes).toContain('disabled:cursor-not-allowed')
  })

  it('resolves custom surface and border token overrides on Card without dropping responsive padding', () => {
    render(
      <Card
        className="border-feedback-danger-border bg-surface-private p-3"
        data-testid="private-card"
        padding="md"
        variant="default"
      >
        Catatan privat
      </Card>,
    )

    const card = screen.getByTestId('private-card')
    const classes = card.className.split(/\s+/)

    expect(classes).toContain('bg-surface-private')
    expect(classes).not.toContain('bg-surface-card')
    expect(classes).toContain('border-feedback-danger-border')
    expect(classes).not.toContain('border-border-subtle')
    expect(classes).toContain('p-3')
    expect(classes).not.toContain('p-5')
    expect(classes).toContain('sm:p-6')
  })
})

describe('Dialog and ConfirmDialog (Base UI)', () => {
  it('opens Dialog, closes on Escape, and restores focus to the opener trigger', async () => {
    const user = userEvent.setup()

    function DialogHarness() {
      const [open, setOpen] = useState(false)
      return (
        <div>
          <Button onClick={() => setOpen(true)}>Buka kapasitas</Button>
          <Dialog open={open} title="Ringkasan Kapasitas" onClose={() => setOpen(false)}>
            <p>Detail kapasitas jadwal.</p>
          </Dialog>
        </div>
      )
    }

    render(<DialogHarness />)

    const opener = screen.getByRole('button', { name: 'Buka kapasitas' })
    await user.click(opener)

    expect(screen.getByRole('dialog', { name: 'Ringkasan Kapasitas' })).toBeInTheDocument()
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('dialog', { name: 'Ringkasan Kapasitas' })).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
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

describe('Form controls: labels, hints, field errors, separate facts, and focus recovery', () => {
  it('keeps both error and hint rendered and linked via aria-describedby without dangling IDs', () => {
    render(
      <div>
        <TextInput
          error="Kata sandi minimal 12 karakter."
          hint="Gunakan kombinasi huruf dan angka."
          id="password-field"
          label="Kata sandi"
          type="password"
        />
        <Textarea
          error="Ringkasan terlalu pendek."
          hint="Jelaskan hasil akhir yang diterima klien."
          id="summary-field"
          label="Ringkasan layanan"
        />
        <Select
          error="Pilih zona waktu studio."
          hint="Zona waktu tampil terpisah dari lokasi."
          id="tz-field"
          label="Zona waktu"
          options={[{ label: 'WIB (UTC+7)', value: 'Asia/Jakarta' }]}
        />
      </div>,
    )

    const password = screen.getByLabelText('Kata sandi')
    expect(password).toHaveAttribute('aria-invalid', 'true')
    expect(password).toHaveAccessibleDescription(
      'Kata sandi minimal 12 karakter. Gunakan kombinasi huruf dan angka.',
    )

    const summary = screen.getByLabelText('Ringkasan layanan')
    expect(summary).toHaveAttribute('aria-invalid', 'true')
    expect(summary).toHaveAccessibleDescription(
      'Ringkasan terlalu pendek. Jelaskan hasil akhir yang diterima klien.',
    )

    const timezone = screen.getByRole('combobox', { name: 'Zona waktu' })
    expect(timezone).toHaveAttribute('aria-invalid', 'true')
    expect(timezone).toHaveAccessibleDescription(
      'Pilih zona waktu studio. Zona waktu tampil terpisah dari lokasi.',
    )
  })

  it('edits separate facts independently, recovers focus to the first invalid control, and preserves user input', async () => {
    const user = userEvent.setup()

    function SeparateFactsForm() {
      const [location, setLocation] = useState('')
      const [timezone, setTimezone] = useState<string | null>(null)
      const [errors, setErrors] = useState<{ location?: string; timezone?: string }>({})
      const [submitted, setSubmitted] = useState(false)

      const locationRef = useRef<HTMLInputElement>(null)
      const timezoneRef = useRef<HTMLButtonElement>(null)

      function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const nextErrors: { location?: string; timezone?: string } = {}
        if (!location.trim()) {
          nextErrors.location = 'Isi lokasi studio.'
        }
        if (!timezone) {
          nextErrors.timezone = 'Pilih zona waktu.'
        }
        setErrors(nextErrors)
        if (nextErrors.location) {
          locationRef.current?.focus()
          return
        }
        if (nextErrors.timezone) {
          timezoneRef.current?.focus()
          return
        }
        setSubmitted(true)
      }

      return (
        <form noValidate onSubmit={handleSubmit}>
          <TextInput
            ref={locationRef}
            error={errors.location}
            label="Lokasi"
            value={location}
            onChange={event => setLocation(event.target.value)}
          />
          <Select
            error={errors.timezone}
            label="Zona waktu"
            placeholder="Pilih zona waktu"
            triggerRef={timezoneRef}
            value={timezone}
            onValueChange={setTimezone}
            options={[
              { label: 'WIB (UTC+7)', value: 'Asia/Jakarta' },
              { label: 'WITA (UTC+8)', value: 'Asia/Makassar' },
            ]}
          />
          <Button type="submit">Simpan profil</Button>
          {submitted ? <p role="status">{`${location}, ${timezone}`}</p> : null}
        </form>
      )
    }

    render(<SeparateFactsForm />)

    const submit = screen.getByRole('button', { name: 'Simpan profil' })
    const locationInput = screen.getByLabelText('Lokasi')
    const timezoneTrigger = screen.getByRole('combobox', { name: 'Zona waktu' })

    // First invalid submit focuses Lokasi
    await user.click(submit)
    expect(locationInput).toHaveFocus()
    expect(screen.getByText('Isi lokasi studio.')).toBeInTheDocument()

    // User enters location with punctuation/text preserved untouched
    await user.type(locationInput, 'Bandung · Studio Barat')
    await user.click(submit)
    expect(timezoneTrigger).toHaveFocus()
    expect(locationInput).toHaveValue('Bandung · Studio Barat')

    // User selects timezone independently without altering location
    await user.click(timezoneTrigger)
    await user.click(await screen.findByRole('option', { name: 'WIB (UTC+7)' }))
    await user.click(submit)

    expect(screen.getByRole('status')).toHaveTextContent('Bandung · Studio Barat, Asia/Jakarta')
  })

  it('maintains Tab keyboard order across shared controls and supports Checkbox/Toggle error focus recovery', async () => {
    const user = userEvent.setup()

    function KeyboardOrderHarness() {
      const checkboxRef = useRef<HTMLSpanElement>(null)
      const toggleRef = useRef<HTMLSpanElement>(null)
      const [tz, setTz] = useState<string | null>(null)

      return (
        <div>
          <TextInput label="Nama studio" />
          <Select
            label="Zona waktu"
            placeholder="Pilih zona waktu"
            value={tz}
            onValueChange={setTz}
            options={[
              { label: 'WIB (UTC+7)', value: 'Asia/Jakarta' },
              { label: 'WITA (UTC+8)', value: 'Asia/Makassar' },
            ]}
          />
          <Checkbox
            controlRef={checkboxRef}
            description="Menampilkan rincian di pratinjau klien."
            error="Setujui aturan layanan."
            label="Setuju aturan"
          />
          <Toggle
            controlRef={toggleRef}
            description="Buka atau tutup permintaan baru."
            error="Aktifkan minimal satu layanan sebelum membuka penerimaan."
            label="Buka penerimaan"
          />
          <Button onClick={() => checkboxRef.current?.focus()}>Fokus checkbox</Button>
          <Button onClick={() => toggleRef.current?.focus()}>Fokus toggle</Button>
        </div>
      )
    }

    render(<KeyboardOrderHarness />)

    const nameInput = screen.getByLabelText('Nama studio')
    const tzTrigger = screen.getByRole('combobox', { name: 'Zona waktu' })
    const checkbox = screen.getByRole('checkbox', { name: 'Setuju aturan' })
    const toggle = screen.getByRole('switch', { name: 'Buka penerimaan' })

    // Verify sequential Tab traversal across all controls
    await user.tab()
    expect(nameInput).toHaveFocus()
    await user.tab()
    expect(tzTrigger).toHaveFocus()

    // Select an option via keyboard on Select
    await user.keyboard('{Enter}')
    const wibOption = await screen.findByRole('option', { name: 'WIB (UTC+7)' })
    await user.click(wibOption)
    expect(tzTrigger).toHaveTextContent('WIB (UTC+7)')

    await user.tab()
    expect(checkbox).toHaveFocus()
    expect(checkbox).toHaveAttribute('aria-invalid', 'true')
    expect(checkbox).toHaveAccessibleDescription(
      'Setujui aturan layanan. Menampilkan rincian di pratinjau klien.',
    )

    await user.tab()
    expect(toggle).toHaveFocus()
    expect(toggle).toHaveAttribute('aria-invalid', 'true')
    expect(toggle).toHaveAccessibleDescription(
      'Aktifkan minimal satu layanan sebelum membuka penerimaan. Buka atau tutup permintaan baru.',
    )
    expect(toggle.className).toContain('border-feedback-danger-icon')

    // Verify programmatic focus recovery via controlRef on Checkbox and Toggle
    await user.click(screen.getByRole('button', { name: 'Fokus checkbox' }))
    expect(checkbox).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Fokus toggle' }))
    expect(toggle).toHaveFocus()
  })
})

describe('Pending, empty, alert, and error recovery states', () => {
  it('exposes aria-busy and loadingText on pending Button while keeping it disabled', () => {
    render(
      <Button loading loadingText="Mengirim tautan…">
        Kirim tautan
      </Button>,
    )

    const button = screen.getByRole('button', { name: 'Mengirim tautan…' })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
  })

  it('renders EmptyState, ErrorState retry recovery, and focusable Alert banner', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    const onDismiss = vi.fn()

    function FeedbackHarness() {
      const alertRef = useRef<HTMLDivElement>(null)
      return (
        <div>
          <Button onClick={() => alertRef.current?.focus()}>Fokus ke galat</Button>
          <Alert
            ref={alertRef}
            description="Periksa ulang kolom yang ditandai sebelum menyimpan."
            tabIndex={-1}
            title="Validasi gagal"
            variant="danger"
            onDismiss={onDismiss}
          />
          <EmptyState
            action={<Button size="sm">Buat layanan</Button>}
            description="Belum ada layanan aktif."
            title="Katalog masih kosong"
          />
          <ErrorState
            description="Koneksi ke server terputus."
            errorCode="upstream_timeout"
            title="Gagal memuat layanan"
            onRetry={onRetry}
          />
        </div>
      )
    }

    render(<FeedbackHarness />)

    await user.click(screen.getByRole('button', { name: 'Fokus ke galat' }))
    const alerts = screen.getAllByRole('alert')
    expect(alerts[0]).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Tutup pemberitahuan' }))
    expect(onDismiss).toHaveBeenCalledTimes(1)

    expect(screen.getByRole('heading', { name: 'Katalog masih kosong' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Coba lagi' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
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

describe('BrandMark and authored copy separator hygiene', () => {
  it('renders one shared brand mark SVG across wordmark and logo variants', () => {
    const { container } = render(
      <div>
        <BrandMark variant="wordmark" />
        <BrandMark inverted variant="logo" />
      </div>,
    )

    const images = container.querySelectorAll('img')
    expect(images).toHaveLength(2)
    for (const img of images) {
      expect(img.getAttribute('src')).toContain('/brand/beresin-mark.svg')
    }
    expect(screen.getByText('beresin')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Logo Beresin' })).toBeInTheDocument()
  })

  it('omits decorative middle dots from shared controls and layout shells', () => {
    const { container } = render(
      <div>
        <FileDropzone />
        <PublicServiceShell title="Poster Konser A3">
          <p>Konten layanan</p>
        </PublicServiceShell>
        <GuestPortalShell
          designerName="Nala Visual"
          referenceLabel="KOMISI #01"
          serviceTitle="Poster Konser A3"
        >
          <p>Konten portal</p>
        </GuestPortalShell>
      </div>,
    )

    expect(container.textContent).not.toContain('·')
    expect(container.textContent).not.toContain('•')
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
