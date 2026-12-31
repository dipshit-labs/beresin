'use client'

import type { FormEvent } from 'react'

import type { DesignerNavSection } from '@/components/layouts'

import Link from 'next/link'
import { useRef, useState } from 'react'

import { BrandMark } from '@/components/brand/brand-mark'
import {
  DEFAULT_DESIGNER_NAV_ITEMS,
  DesignerWorkspaceShell,
  GuestPortalShell,
  PublicServiceShell,
} from '@/components/layouts'
import {
  AgentStatusBadge,
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  CommissionStatusBadge,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  FileDropzone,
  ProjectStatusBadge,
  ProposalStatusBadge,
  Select,
  SkeletonCard,
  SkeletonText,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  TextInput,
  Toggle,
  useToast,
} from '@/components/ui'
import { formatDateId, formatDateRangeId, formatDateTimeWib, formatIdr } from '@/lib/format'
import {
  AGENT_RUN_STATUSES,
  COMMISSION_STATUSES,
  PROJECT_STATUSES,
  PROPOSAL_STATUSES,
} from '@/lib/status'

import { SharedV2FeedbackSection } from './shared-v2-feedback-section'

const USAGE_RIGHTS_OPTIONS = [
  { label: 'Penggunaan pribadi (tanpa biaya tambahan)', value: 'Personal' },
  { label: 'Penggunaan komersial (+50% dari harga dasar)', value: 'Commercial' },
] as const

const TIMEZONE_OPTIONS = [
  { label: 'WIB (UTC+7)', value: 'Asia/Jakarta' },
  { label: 'WITA (UTC+8)', value: 'Asia/Makassar' },
  { label: 'WIT (UTC+9)', value: 'Asia/Jayapura' },
] as const

const CURRENCY_OPTIONS = [
  { label: 'IDR (Rupiah)', value: 'IDR' },
  { label: 'USD (Dolar AS)', value: 'USD' },
] as const

const SAMPLE_NAV_ITEMS = DEFAULT_DESIGNER_NAV_ITEMS.map(item => {
  if (item.id === 'inbox') {
    return { ...item, badgeCount: 2 }
  }
  if (item.id === 'projects') {
    return { ...item, badgeCount: 2 }
  }
  return item
})

const SECTION_COPY: Record<DesignerNavSection, { description: string; title: string }> = {
  inbox: {
    description: 'Tinjau permintaan masuk, hasil analisis Commission Agent, dan draf proposal.',
    title: 'Kotak Masuk',
  },
  projects: {
    description: 'Pantau status proyek aktif, milestone, tinjauan formal, dan penyerahan akhir.',
    title: 'Pelacak Proyek',
  },
  services: {
    description: 'Kelola daftar layanan, harga dasar, estimasi pengerjaan, dan aturan layanan.',
    title: 'Layanan',
  },
  settings: {
    description: 'Atur jam kerja, batas kapasitas lunak, dan status penerimaan permintaan.',
    title: 'Pengaturan',
  },
}

const COLOR_SWATCHES = [
  { className: 'bg-ink', label: 'Ink', token: '--ink' },
  { className: 'bg-pine', label: 'Pine (Utama)', token: '--pine' },
  { className: 'bg-mist border border-border-subtle', label: 'Mist', token: '--mist' },
  {
    className: 'bg-canvas border border-border-strong',
    label: 'Canvas',
    token: '--surface-canvas',
  },
  {
    className: 'bg-surface-work border border-border-strong',
    label: 'Permukaan Kerja',
    token: '--surface-work',
  },
  {
    className: 'bg-paper border border-border-strong',
    label: 'Paper',
    token: '--paper',
  },
] as const

interface SharedFormErrors {
  basePrice?: string
  city?: string
  email?: string
  timezone?: string
}

const CURRENCY_DISPLAY = {
  IDR: { placeholder: '450000', prefix: 'Rp', zeroLabel: 'Rp0' },
  USD: { placeholder: '150', prefix: '$', zeroLabel: '$0' },
} as const

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/

export function DesignSystemShowcase() {
  const { toast } = useToast()

  const [email, setEmail] = useState('')
  const [city, setCity] = useState('Bandung')
  const [timezone, setTimezone] = useState<string | null>('Asia/Jakarta')
  const [currency, setCurrency] = useState<string | null>('IDR')
  const [basePrice, setBasePrice] = useState('450000')
  const [turnaroundDays, setTurnaroundDays] = useState('5')
  const [briefTitle, setBriefTitle] = useState('Poster Konser A3, 300 DPI')
  const [briefDescription, setBriefDescription] = useState(
    'Butuh ilustrasi poster konser musik independen untuk cetak A3 dan unggahan media sosial.',
  )
  const [usageRights, setUsageRights] = useState<string | null>('Commercial')
  const [agreeTerms, setAgreeTerms] = useState(true)
  const [intakeOpen, setIntakeOpen] = useState(true)
  const [files, setFiles] = useState<File[]>([])
  const [detailDialogOpen, setDetailDialogOpen] = useState(false)
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false)
  const [workspaceSection, setWorkspaceSection] = useState<DesignerNavSection>('inbox')
  const [formErrors, setFormErrors] = useState<SharedFormErrors>({})
  const [formStatus, setFormStatus] = useState<'idle' | 'saved'>('idle')
  const [statusAnnouncement, setStatusAnnouncement] = useState('')

  const emailRef = useRef<HTMLInputElement>(null)
  const cityRef = useRef<HTMLInputElement>(null)
  const timezoneTriggerRef = useRef<HTMLButtonElement>(null)
  const basePriceRef = useRef<HTMLInputElement>(null)

  const currentSectionCopy = SECTION_COPY[workspaceSection]
  const currencyDisplay = currency === 'USD' ? CURRENCY_DISPLAY.USD : CURRENCY_DISPLAY.IDR

  function invalidateFormSuccess() {
    if (formStatus !== 'idle') {
      setFormStatus('idle')
    }
    if (statusAnnouncement) {
      setStatusAnnouncement('')
    }
  }

  function handleFormFieldChange(field?: keyof SharedFormErrors) {
    invalidateFormSuccess()
    if (field && formErrors[field]) {
      setFormErrors(prev => ({ ...prev, [field]: undefined }))
    }
  }

  function handleSharedFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const nextErrors: SharedFormErrors = {}
    const trimmedEmail = email.trim()
    if (!trimmedEmail || !EMAIL_PATTERN.test(trimmedEmail)) {
      nextErrors.email = 'Masukkan alamat email yang valid agar tautan verifikasi bisa dikirim.'
    }
    if (!city.trim()) {
      nextErrors.city = 'Isi nama kota atau wilayah studiomu.'
    }
    if (!timezone) {
      nextErrors.timezone = 'Pilih zona waktu yang sesuai.'
    }
    const parsedPrice = Number(basePrice)
    if (!basePrice.trim() || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      nextErrors.basePrice = `Masukkan harga dasar lebih besar dari ${currencyDisplay.zeroLabel}.`
    }

    setFormErrors(nextErrors)

    const orderedFields: readonly [keyof SharedFormErrors, HTMLElement | null][] = [
      ['email', emailRef.current],
      ['city', cityRef.current],
      ['timezone', timezoneTriggerRef.current],
      ['basePrice', basePriceRef.current],
    ]

    for (const [key, element] of orderedFields) {
      if (nextErrors[key]) {
        invalidateFormSuccess()
        element?.focus()
        return
      }
    }

    setFormStatus('saved')
    setStatusAnnouncement(
      'Formulir tervalidasi. Seluruh isian valid dan siap dikirim ke alur fitur terkait.',
    )
  }

  return (
    <div className="bg-surface-canvas text-ink-primary min-h-screen">
      <header className="border-border-subtle bg-surface-card/92 sticky top-0 z-30 border-b backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              aria-label="Kembali ke beranda"
              className="focus-visible:outline-ring-focus rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
              href="/"
            >
              <BrandMark size="sm" />
            </Link>
            <span aria-hidden="true" className="bg-border-strong h-4 w-px shrink-0" />
            <span className="text-ink-primary truncate text-sm font-semibold">
              Sistem Desain Beresin
            </span>
          </div>

          <span className="border-brand-primary-border bg-brand-primary-soft text-brand-primary hidden rounded-full border px-2.5 py-1 text-xs font-medium sm:inline-flex">
            Token bersama
          </span>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-8 sm:px-6 lg:px-8">
        {/* 1. Design Tokens & Formatting */}
        <section className="space-y-4">
          <div>
            <h1 className="font-display text-ink-primary text-2xl font-bold tracking-[-0.03em] text-balance sm:text-3xl">
              1. Token desain dan format Bahasa Indonesia
            </h1>
            <p className="text-ink-secondary mt-1 text-sm leading-relaxed text-pretty">
              Palet kertas hangat dan hijau hutan dari identitas Beresin, tipografi Nunito dan
              Figtree, serta format nominal Rupiah dan tanggal zona waktu WIB.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Palet merek dan permukaan</CardTitle>
                <CardDescription>
                  Satu set token Tailwind v4 di <code>globals.css</code> untuk warna, radius,
                  bayangan, dan tipografi.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {COLOR_SWATCHES.map(swatch => (
                    <div
                      key={swatch.token}
                      className="border-border-subtle bg-surface-subtle/50 rounded-lg border p-2.5"
                    >
                      <div className={`h-11 w-full rounded-md ${swatch.className}`} />
                      <p className="text-ink-primary mt-2 text-xs font-semibold">{swatch.label}</p>
                      <p className="text-ink-muted font-mono text-[11px]">{swatch.token}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Format IDR dan tanggal WIB</CardTitle>
                <CardDescription>
                  Helper terstandar Bahasa Indonesia dengan angka tabular.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="border-border-subtle flex items-center justify-between gap-2 border-b pb-2">
                  <span className="text-ink-secondary">Harga dasar</span>
                  <span className="text-ink-primary font-mono font-semibold tabular-nums">
                    {formatIdr(450_000)}
                  </span>
                </div>
                <div className="border-border-subtle flex items-center justify-between gap-2 border-b pb-2">
                  <span className="text-ink-secondary">Tenggat</span>
                  <span className="text-ink-primary font-medium">{formatDateId('2026-12-30')}</span>
                </div>
                <div className="border-border-subtle flex items-center justify-between gap-2 border-b pb-2">
                  <span className="text-ink-secondary">Rentang jadwal</span>
                  <span className="text-ink-primary font-medium">
                    {formatDateRangeId('2026-12-24', '2026-12-30')}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink-secondary">Dikirim pada</span>
                  <span className="text-ink-primary font-medium">
                    {formatDateTimeWib('2026-12-23T10:08:00Z', { style: 'medium' })}
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>

        {/* 2. Four Status Badge Families */}
        <section className="space-y-4">
          <div>
            <h2 className="font-display text-ink-primary text-xl font-bold tracking-[-0.025em]">
              2. Pemisahan 4 keluarga status
            </h2>
            <p className="text-ink-secondary mt-1 text-sm leading-relaxed text-pretty">
              Masing-masing keluarga dibedakan melalui warna semantik, bentuk bingkai, ikon, dan
              label keluarga sesuai kontrak API.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Eksekusi agen (AgentRunStatus)</CardTitle>
                <CardDescription>
                  Pil garis putus-putus dengan prefix monospasi <code>AGEN</code> dan ikon status
                  teknis.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {AGENT_RUN_STATUSES.map(status => (
                  <AgentStatusBadge key={status} status={status} />
                ))}
                <AgentStatusBadge invalidated status="Completed" />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Siklus komisi (CommissionStatus)</CardTitle>
                <CardDescription>
                  Lencana lunak berbingkai solid dengan indikator titik geometris.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {COMMISSION_STATUSES.map(status => (
                  <CommissionStatusBadge key={status} status={status} />
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Versi proposal (ProposalVersion.status)</CardTitle>
                <CardDescription>
                  Tag dokumen berbingkai tegas 1,5px dengan nomor versi dan ikon penawaran.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {PROPOSAL_STATUSES.map((status, index) => (
                  <ProposalStatusBadge key={status} status={status} version={index + 1} />
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Status papan proyek (ProjectStatus)</CardTitle>
                <CardDescription>
                  Pil papan proyek dengan cincin progres dari awal hingga selesai.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {PROJECT_STATUSES.map(status => (
                  <ProjectStatusBadge key={status} showCategory status={status} />
                ))}
              </CardContent>
            </Card>
          </div>
        </section>

        {/* 3. Core UI Primitives */}
        <section className="space-y-4">
          <div>
            <h2 className="font-display text-ink-primary text-xl font-bold tracking-[-0.025em]">
              3. Komponen UI inti dan pola formulir bersama
            </h2>
            <p className="text-ink-secondary mt-1 text-sm leading-relaxed text-pretty">
              Kontrol Base UI bersama untuk formulir akun dan layanan. Fakta yang diubah terpisah
              memakai kontrol berlabel sendiri dengan pemulihan fokus saat validasi gagal.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Buttons, Dialog, Toast */}
            <Card>
              <CardHeader>
                <CardTitle>Tombol, dialog, dan notifikasi toast</CardTitle>
                <CardDescription>
                  Variasi tombol Base UI, kondisi menunggu, dialog informasi, modal konfirmasi, dan
                  antrean toast.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary">Kirim proposal</Button>
                  <Button variant="secondary">Simpan draf</Button>
                  <Button variant="outline">Tinjau brief</Button>
                  <Button variant="ghost">Lewati</Button>
                  <Button variant="danger">Tutup komisi</Button>
                  <Button loading loadingText="Menyimpan…" variant="primary">
                    Simpan perubahan
                  </Button>
                </div>

                <div className="border-border-subtle flex flex-wrap gap-2 border-t pt-4">
                  <Button size="sm" variant="outline" onClick={() => setDetailDialogOpen(true)}>
                    Buka dialog standar
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => setConfirmDialogOpen(true)}>
                    Buka dialog konfirmasi
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      toast({
                        description: 'Draf proposal diperbarui tanpa memesan kapasitas jadwal.',
                        title: 'Draf tersimpan',
                        variant: 'success',
                      })
                    }
                  >
                    Tampilkan toast sukses
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      toast({
                        title: 'Peringatan kapasitas',
                        variant: 'warning',
                        description:
                          'Jadwal yang dipilih beririsan dengan 2 proyek aktif. Konfirmasi diperlukan sebelum mengirim.',
                      })
                    }
                  >
                    Tampilkan toast peringatan
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Shared Form Controls with Separate Facts & Focus Recovery */}
            <Card>
              <CardHeader>
                <CardTitle>Kontrol formulir dan pemulihan fokus</CardTitle>
                <CardDescription>
                  Uji validasi dengan menekan tombol Periksa validasi formulir tanpa mengisi email
                  untuk melihat pesan galat dan perpindahan fokus otomatis.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div aria-atomic="true" aria-live="polite" className="sr-only" role="status">
                  {statusAnnouncement}
                </div>
                <form noValidate className="space-y-4" onSubmit={handleSharedFormSubmit}>
                  <TextInput
                    ref={emailRef}
                    required
                    autoComplete="email"
                    error={formErrors.email}
                    hint="Gunakan email aktif untuk menerima tautan verifikasi."
                    label="Email akun"
                    name="accountEmail"
                    placeholder="nama@studio.id"
                    type="email"
                    value={email}
                    onChange={event => {
                      setEmail(event.target.value)
                      handleFormFieldChange('email')
                    }}
                  />

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <TextInput
                      ref={cityRef}
                      required
                      error={formErrors.city}
                      hint="Kota atau wilayah studiomu."
                      label="Lokasi"
                      name="studioLocation"
                      placeholder="Bandung"
                      value={city}
                      onChange={event => {
                        setCity(event.target.value)
                        handleFormFieldChange('city')
                      }}
                    />

                    <Select
                      required
                      error={formErrors.timezone}
                      hint="Dipilih terpisah dari nama lokasi."
                      label="Zona waktu"
                      name="studioTimezone"
                      options={TIMEZONE_OPTIONS}
                      triggerRef={timezoneTriggerRef}
                      value={timezone}
                      onValueChange={nextValue => {
                        setTimezone(nextValue)
                        handleFormFieldChange('timezone')
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <TextInput
                      ref={basePriceRef}
                      required
                      error={formErrors.basePrice}
                      inputMode="numeric"
                      label="Harga dasar"
                      name="serviceBasePrice"
                      placeholder={currencyDisplay.placeholder}
                      prefix={currencyDisplay.prefix}
                      value={basePrice}
                      onChange={event => {
                        setBasePrice(event.target.value)
                        handleFormFieldChange('basePrice')
                      }}
                    />

                    <Select
                      label="Mata uang"
                      name="serviceCurrency"
                      options={CURRENCY_OPTIONS}
                      value={currency}
                      onValueChange={nextValue => {
                        setCurrency(nextValue)
                        handleFormFieldChange('basePrice')
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <TextInput
                      inputMode="numeric"
                      label="Estimasi pengerjaan"
                      name="turnaroundDays"
                      suffix="hari kerja"
                      value={turnaroundDays}
                      onChange={event => {
                        setTurnaroundDays(event.target.value)
                        handleFormFieldChange()
                      }}
                    />

                    <Select
                      label="Hak penggunaan"
                      options={USAGE_RIGHTS_OPTIONS}
                      value={usageRights}
                      onValueChange={nextValue => {
                        setUsageRights(nextValue)
                        handleFormFieldChange()
                      }}
                    />
                  </div>

                  <TextInput
                    hint="Gunakan judul ringkas agar mudah dicari di kotak masuk."
                    label="Judul layanan"
                    placeholder="Poster Konser A3, 300 DPI"
                    value={briefTitle}
                    onChange={event => {
                      setBriefTitle(event.target.value)
                      handleFormFieldChange()
                    }}
                  />

                  <Textarea
                    showCount
                    hint="Jelaskan hasil akhir, ukuran berkas, dan batas revisi."
                    label="Ringkasan layanan"
                    maxLength={300}
                    rows={3}
                    value={briefDescription}
                    onChange={event => {
                      setBriefDescription(event.target.value)
                      handleFormFieldChange()
                    }}
                  />

                  <div className="border-border-subtle space-y-3 border-t pt-3">
                    <Checkbox
                      checked={agreeTerms}
                      description="Termasuk 2 kali revisi minor dan penyerahan berkas akhir resolusi tinggi."
                      label="Saya telah membaca aturan layanan dan jadwal estimasi"
                      onCheckedChange={checked => {
                        setAgreeTerms(checked)
                        handleFormFieldChange()
                      }}
                    />
                    <Toggle
                      checked={intakeOpen}
                      description="Menutup penerimaan akan menghentikan permintaan baru tanpa mengganggu proyek aktif."
                      label="Buka penerimaan permintaan baru"
                      onCheckedChange={checked => {
                        setIntakeOpen(checked)
                        handleFormFieldChange()
                      }}
                    />
                  </div>

                  {formStatus === 'saved' ? (
                    <Alert
                      description="Seluruh isian valid dan siap dikirim ke alur fitur terkait."
                      role="region"
                      title="Formulir tervalidasi"
                      variant="success"
                    />
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button type="submit" variant="primary">
                      Periksa validasi formulir
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setEmail('')
                        setTimezone(null)
                        setFormErrors({})
                        invalidateFormSuccess()
                      }}
                    >
                      Atur ulang contoh
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>

            {/* Tabs & Alerts */}
            <Card>
              <CardHeader>
                <CardTitle>Tab dan pemberitahuan (Alert)</CardTitle>
                <CardDescription>
                  Gunakan tombol panah kiri dan kanan pada tab untuk menguji navigasi keyboard.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Tabs defaultValue="brief">
                  <TabsList aria-label="Bagian detail komisi">
                    <TabsTrigger value="brief">Brief Asli</TabsTrigger>
                    <TabsTrigger value="agent">Hasil Agen</TabsTrigger>
                    <TabsTrigger value="proposal">Riwayat Proposal</TabsTrigger>
                  </TabsList>
                  <TabsContent value="brief">
                    <Alert
                      description="Brief asli klien tersimpan permanen dan tidak berubah meskipun draf diedit desainer."
                      title="Brief terverifikasi"
                      variant="info"
                    />
                  </TabsContent>
                  <TabsContent value="agent">
                    <Alert
                      description="Terdapat 2 proyek aktif yang beririsan pada 24 sampai 30 Desember 2026. Pengiriman proposal tetap diizinkan setelah konfirmasi eksplisit."
                      title="Kapasitas mendekati batas lunak"
                      variant="warning"
                    />
                  </TabsContent>
                  <TabsContent value="proposal">
                    <Alert
                      description="Klien menerima Proposal v2 pada 23 Desember 2026, 17.08 WIB."
                      title="Kesepakatan tercatat"
                      variant="success"
                    />
                  </TabsContent>
                </Tabs>

                <Alert
                  description="Analisis agen gagal terhubung ke layanan pekerja. Kamu tetap bisa menyusun draf secara manual."
                  title="Analisis otomatis tidak tersedia"
                  variant="danger"
                />
              </CardContent>
            </Card>

            {/* File Dropzone Shell */}
            <Card>
              <CardHeader>
                <CardTitle>Unggah lampiran referensi</CardTitle>
                <CardDescription>
                  Validasi sisi klien untuk format PNG, JPG, WebP, atau PDF, batas 10 MB per berkas,
                  dan maksimal 5 berkas.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <FileDropzone
                  files={files}
                  onFilesChange={setFiles}
                  onValidationErrors={errors => {
                    if (errors.length > 0) {
                      toast({
                        description: errors[0]?.message,
                        title: 'Validasi berkas',
                        variant: 'danger',
                      })
                    }
                  }}
                />
              </CardContent>
            </Card>
          </div>

          {/* Skeleton, Empty, Error States */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="space-y-4">
              <SkeletonCard />
              <Card padding="sm">
                <SkeletonText lines={3} />
              </Card>
            </div>

            <EmptyState
              description="Belum ada permintaan masuk di kotak masukmu. Bagikan tautan halaman layanan publik agar klien bisa mengirim brief."
              title="Belum ada permintaan masuk"
              action={
                <Button size="sm" variant="primary">
                  Tambah layanan pertama
                </Button>
              }
            />

            <ErrorState
              description="Tidak bisa memuat data komisi dari server. Perubahan yang belum terkonfirmasi tidak akan ditampilkan sebagai selesai."
              errorCode="network_unreachable"
              title="Gagal memuat data komisi"
              onRetry={() =>
                toast({
                  description: 'Mencoba memuat ulang data contoh…',
                  title: 'Memuat ulang',
                  variant: 'info',
                })
              }
            />
          </div>
        </section>

        {/* 4. Responsive Layout Shells */}
        <section className="space-y-4">
          <Tabs defaultValue="designer">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="font-display text-ink-primary text-xl font-bold tracking-[-0.025em]">
                  4. Kerangka tata letak responsif
                </h2>
                <p className="text-ink-secondary mt-1 text-sm leading-relaxed text-pretty">
                  Tiga layout shell utama untuk halaman layanan publik, portal klien privat, dan
                  ruang kerja desainer.
                </p>
              </div>

              <TabsList aria-label="Pilih pratinjau kerangka tata letak">
                <TabsTrigger value="designer">Ruang Kerja Desainer</TabsTrigger>
                <TabsTrigger value="public">Halaman Layanan Publik</TabsTrigger>
                <TabsTrigger value="guest">Portal Klien Privat</TabsTrigger>
              </TabsList>
            </div>

            <TabsContent value="designer">
              <DesignerWorkspaceShell
                contained
                activeSection={workspaceSection}
                designerEmail="desainer-demo@beresin.example"
                intakeOpen={intakeOpen}
                navItems={SAMPLE_NAV_ITEMS}
                pageDescription={currentSectionCopy.description}
                pageTitle={currentSectionCopy.title}
                workspaceName="Studio Nala Visual"
                onSelectSection={setWorkspaceSection}
                headerActions={
                  <Button size="sm" variant="primary">
                    Aksi utama
                  </Button>
                }
              >
                <Card>
                  <CardHeader>
                    <CardTitle>Area konten: {currentSectionCopy.title}</CardTitle>
                    <CardDescription>
                      Pilih menu sidebar di desktop atau bar navigasi di layar sempit untuk
                      berpindah antar Kotak Masuk, Pelacak Proyek, Layanan, dan Pengaturan.
                    </CardDescription>
                  </CardHeader>
                  <CardFooter>
                    <AgentStatusBadge status="WaitingClarification" />
                    <CommissionStatusBadge status="Open" />
                  </CardFooter>
                </Card>
              </DesignerWorkspaceShell>
            </TabsContent>

            <TabsContent value="public">
              <div className="border-border-subtle overflow-hidden rounded-2xl border">
                <PublicServiceShell
                  className="min-h-[480px]"
                  designerHandle="nalavisual"
                  designerName="Nala Visual"
                  intakeOpen={intakeOpen}
                  subtitle="Halaman tujuan publik yang menampilkan katalog layanan, harga mulai, dan aturan layanan sebelum klien mengajukan brief."
                  title="Poster Konser A3, 300 DPI"
                  aside={
                    <Card>
                      <CardHeader>
                        <CardTitle>Ringkasan layanan</CardTitle>
                        <CardDescription>Estimasi pengerjaan 5 hari kerja</CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        <p className="text-ink-primary font-mono text-2xl font-semibold tabular-nums">
                          {formatIdr(450_000)}
                        </p>
                        <Button fullWidth variant="primary">
                          Ajukan brief layanan ini
                        </Button>
                      </CardContent>
                    </Card>
                  }
                >
                  <Card>
                    <CardHeader>
                      <CardTitle>Contoh sampel dan aturan layanan</CardTitle>
                      <CardDescription>
                        Slot utama dua kolom pada desktop dan satu kolom rapi di layar ponsel.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <SkeletonText lines={4} />
                    </CardContent>
                  </Card>
                </PublicServiceShell>
              </div>
            </TabsContent>

            <TabsContent value="guest">
              <div className="border-border-subtle overflow-hidden rounded-2xl border">
                <GuestPortalShell
                  className="min-h-[480px]"
                  designerName="Nala Visual"
                  referenceLabel="KOMISI #DEMO-01"
                  serviceTitle="Poster Konser A3, 300 DPI"
                  banner={
                    <Alert
                      description="Tautan verifikasi sekali pakai berlaku 15 menit dan tidak memerlukan akun klien."
                      title="Mode pratinjau portal klien tamu"
                      variant="info"
                    />
                  }
                  statusBar={
                    <>
                      <CommissionStatusBadge status="Open" />
                      <ProposalStatusBadge status="Valid" version={1} />
                    </>
                  }
                  summary={
                    <Card>
                      <CardHeader>
                        <CardTitle>Ringkasan penawaran</CardTitle>
                        <CardDescription>
                          Berlaku hingga 26 Desember 2026, 17.00 WIB
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        <p className="text-ink-primary font-mono text-xl font-semibold tabular-nums">
                          {formatIdr(675_000)}
                        </p>
                        <Button fullWidth variant="primary">
                          Setujui proposal
                        </Button>
                      </CardContent>
                    </Card>
                  }
                >
                  <Card>
                    <CardHeader>
                      <CardTitle>Konten portal privat</CardTitle>
                      <CardDescription>
                        Menampung pertanyaan klarifikasi, penawaran proposal aktif, hingga pelacakan
                        milestone proyek pada satu URL yang stabil.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <SkeletonText lines={4} />
                    </CardContent>
                  </Card>
                </GuestPortalShell>
              </div>
            </TabsContent>
          </Tabs>
        </section>

        {/* 5. Shared HTTP v2 Providers, Transport & Indonesian Feedback */}
        <SharedV2FeedbackSection />
      </main>

      <Dialog
        description="Dialog standar mendukung fokus otomatis, tombol Escape, dan pemulihan fokus saat ditutup."
        open={detailDialogOpen}
        title="Ringkasan Aturan Kapasitas"
        onClose={() => setDetailDialogOpen(false)}
        footer={
          <Button variant="primary" onClick={() => setDetailDialogOpen(false)}>
            Mengerti
          </Button>
        }
      >
        <p>
          Beresin menghitung proyek aktif dan reservasi jadwal (Hold) yang beririsan dengan rentang
          tanggal usulan. Peringatan muncul ketika jumlahnya melebihi batas lunak, tanpa memblokir
          keputusan desainer.
        </p>
      </Dialog>

      <ConfirmDialog
        confirmLabel="Tutup komisi"
        confirmVariant="danger"
        description="Komisi yang ditutup sebelum kesepakatan tidak bisa menerima proposal baru, namun riwayatnya tetap tersimpan untuk audit."
        open={confirmDialogOpen}
        title="Tutup permintaan ini?"
        onClose={() => setConfirmDialogOpen(false)}
        onConfirm={() => {
          setConfirmDialogOpen(false)
          toast({
            description: 'Aksi konfirmasi contoh dijalankan tanpa mengubah data server.',
            title: 'Konfirmasi diterima',
            variant: 'info',
          })
        }}
      />
    </div>
  )
}
