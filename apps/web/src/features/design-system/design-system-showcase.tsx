'use client'

import type { DesignerNavSection } from '@/components/layouts'

import Link from 'next/link'
import { useState } from 'react'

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

const USAGE_RIGHTS_OPTIONS = [
  { label: 'Penggunaan pribadi (tanpa biaya tambahan)', value: 'Personal' },
  { label: 'Penggunaan komersial (+50% dari harga dasar)', value: 'Commercial' },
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
    description: 'Atur jam kerja, batas kapasitas lunak, dan buka/tutup penerimaan permintaan.',
    title: 'Pengaturan',
  },
}

const COLOR_SWATCHES = [
  { className: 'bg-brand-navy', label: 'Brand Navy', token: '--brand-navy' },
  { className: 'bg-brand-primary', label: 'Brand Primary', token: '--brand-primary' },
  { className: 'bg-brand-accent', label: 'Brand Accent', token: '--brand-accent' },
  {
    className: 'bg-surface-canvas border border-border-strong',
    label: 'Canvas',
    token: '--surface-canvas',
  },
  {
    className: 'bg-surface-card border border-border-strong',
    label: 'Card',
    token: '--surface-card',
  },
  {
    className: 'bg-surface-subtle border border-border-strong',
    label: 'Subtle',
    token: '--surface-subtle',
  },
] as const

export function DesignSystemShowcase() {
  const { toast } = useToast()

  const [briefTitle, setBriefTitle] = useState('Ilustrasi Karakter Maskot Kampanye')
  const [briefDescription, setBriefDescription] = useState(
    'Butuh ilustrasi karakter full-body untuk kebutuhan poster dan media sosial.',
  )
  const [usageRights, setUsageRights] = useState('Commercial')
  const [agreeTerms, setAgreeTerms] = useState(true)
  const [intakeOpen, setIntakeOpen] = useState(true)
  const [files, setFiles] = useState<File[]>([])
  const [detailDialogOpen, setDetailDialogOpen] = useState(false)
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false)
  const [workspaceSection, setWorkspaceSection] = useState<DesignerNavSection>('inbox')
  const [activeLayoutPreview, setActiveLayoutPreview] = useState<'designer' | 'public' | 'guest'>(
    'designer',
  )

  const currentSectionCopy = SECTION_COPY[workspaceSection]

  return (
    <div className="bg-surface-canvas text-ink-primary min-h-screen">
      <header className="border-border-subtle bg-surface-card/90 sticky top-0 z-30 border-b backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <Link
              aria-label="Kembali ke beranda"
              className="focus-visible:outline-ring-focus rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
              href="/"
            >
              <BrandMark size="sm" />
            </Link>
            <span aria-hidden="true" className="bg-border-strong h-4 w-px" />
            <span className="text-ink-primary text-sm font-semibold">Pratinjau Sistem Desain</span>
          </div>

          <span className="border-brand-primary-border bg-brand-primary-soft text-brand-primary rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium">
            Issue #10 · D0
          </span>
        </div>
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-8 sm:px-6 lg:px-8">
        {/* 1. Design Tokens & Formatting */}
        <section className="space-y-4">
          <div>
            <h1 className="text-ink-primary text-2xl font-semibold tracking-tight">
              1. Token Desain &amp; Format Bahasa Indonesia
            </h1>
            <p className="text-ink-secondary mt-1 text-sm">
              Palet warna dari aset merek Beresin, permukaan netral adaptif (terang/gelap), serta
              format nominal IDR dan tanggal zona waktu WIB.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Palet Merek &amp; Permukaan</CardTitle>
                <CardDescription>
                  Token CSS v4 di <code>globals.css</code> untuk konsistensi warna, radius, dan
                  tipografi.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {COLOR_SWATCHES.map(swatch => (
                    <div
                      key={swatch.token}
                      className="border-border-subtle bg-surface-subtle/40 rounded-lg border p-2.5"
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
                <CardTitle>Format IDR &amp; Tanggal WIB</CardTitle>
                <CardDescription>Helper terstandar tanpa pengalih bahasa (i18n).</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="border-border-subtle flex items-center justify-between gap-2 border-b pb-2">
                  <span className="text-ink-secondary">Harga dasar</span>
                  <span className="text-ink-primary font-mono font-semibold">
                    {formatIdr(750_000)}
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
            <h2 className="text-ink-primary text-xl font-semibold tracking-tight">
              2. Pemisahan 4 Keluarga Status
            </h2>
            <p className="text-ink-secondary mt-1 text-sm">
              Masing-masing keluarga dibedakan melalui warna semantik, bentuk bingkai,
              ikon/indikator, dan label keluarga yang jelas sesuai kontrak API.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Eksekusi Agen (AgentRunStatus)</CardTitle>
                <CardDescription>
                  Pil garis putus-putus + prefix monospasi <code>AGEN</code> dan ikon status teknis.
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
                <CardTitle>Siklus Komisi (CommissionStatus)</CardTitle>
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
                <CardTitle>Versi Proposal (ProposalVersion.status)</CardTitle>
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
                <CardTitle>Status Papan Proyek (ProjectStatus)</CardTitle>
                <CardDescription>
                  Pil papan proyek dengan cincin progres 0% hingga selesai.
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
            <h2 className="text-ink-primary text-xl font-semibold tracking-tight">
              3. Komponen UI Inti Aksesibel
            </h2>
            <p className="text-ink-secondary mt-1 text-sm">
              Seluruh komponen mendukung navigasi keyboard, indikator fokus jelas, serta label dan
              pesan validasi Bahasa Indonesia.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Buttons, Dialog, Toast */}
            <Card>
              <CardHeader>
                <CardTitle>Tombol, Dialog &amp; Notifikasi Toast</CardTitle>
                <CardDescription>
                  Variasi tombol, dialog informasi, modal konfirmasi, serta antrean toast.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary">Kirim proposal</Button>
                  <Button variant="secondary">Simpan draf</Button>
                  <Button variant="outline">Tinjau brief</Button>
                  <Button variant="ghost">Lewati</Button>
                  <Button variant="danger">Tutup komisi</Button>
                  <Button loading loadingText="Memproses..." variant="primary">
                    Kirim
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
                        title: 'Draf tersimpan',
                        variant: 'success',
                        description:
                          'Draf proposal berhasil diperbarui tanpa memesan kapasitas jadwal.',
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

            {/* Form Controls */}
            <Card>
              <CardHeader>
                <CardTitle>Kontrol Formulir</CardTitle>
                <CardDescription>
                  Input teks, textarea dengan penghitung karakter, select, checkbox, dan toggle.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <TextInput
                  required
                  hint="Gunakan judul ringkas agar mudah dicari di kotak masuk."
                  label="Judul permintaan"
                  placeholder="Contoh: Ilustrasi karakter untuk kemasan kopi"
                  value={briefTitle}
                  onChange={event => setBriefTitle(event.target.value)}
                />

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <TextInput
                    error="Nominal harus lebih besar dari Rp 0."
                    label="Perkiraan anggaran (contoh galat)"
                    placeholder="750000"
                    prefix="Rp"
                  />

                  <Select
                    label="Hak penggunaan"
                    options={USAGE_RIGHTS_OPTIONS}
                    value={usageRights}
                    onChange={event => setUsageRights(event.target.value)}
                  />
                </div>

                <Textarea
                  showCount
                  hint="Jelaskan tujuan penggunaan, gaya visual, dan referensi utama."
                  label="Ringkasan brief"
                  maxLength={300}
                  rows={3}
                  value={briefDescription}
                  onChange={event => setBriefDescription(event.target.value)}
                />

                <div className="border-border-subtle space-y-3 border-t pt-3">
                  <Checkbox
                    checked={agreeTerms}
                    description="Termasuk 2 kali revisi minor dan penyerahan berkas akhir resolusi tinggi."
                    label="Saya telah membaca aturan layanan dan jadwal estimasi"
                    onChange={event => setAgreeTerms(event.target.checked)}
                  />
                  <Toggle
                    checked={intakeOpen}
                    description="Menutup penerimaan akan menghentikan permintaan baru tanpa mengganggu proyek aktif."
                    label="Buka penerimaan permintaan baru"
                    onCheckedChange={setIntakeOpen}
                  />
                </div>
              </CardContent>
            </Card>

            {/* Tabs & Alerts */}
            <Card>
              <CardHeader>
                <CardTitle>Tab &amp; Pemberitahuan (Alert)</CardTitle>
                <CardDescription>
                  Gunakan tombol panah kiri/kanan pada tab untuk menguji navigasi keyboard.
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
                      description="Terdapat 2 proyek aktif yang beririsan dengan rentang 24–30 Desember 2026. Pengiriman proposal tetap diizinkan setelah konfirmasi eksplisit."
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
                  description="Analisis agen gagal terhubung ke layanan pekerja. Anda tetap dapat menyusun draf secara manual."
                  title="Analisis otomatis tidak tersedia"
                  variant="danger"
                />
              </CardContent>
            </Card>

            {/* File Dropzone Shell */}
            <Card>
              <CardHeader>
                <CardTitle>File Dropzone Shell</CardTitle>
                <CardDescription>
                  Validasi sisi klien untuk format PNG/JPG/WebP/PDF, batas 10 MB per berkas, dan
                  maksimal 5 berkas (tanpa unggah ke API).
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
              description="Belum ada permintaan masuk di kotak masuk Anda. Bagikan tautan halaman layanan publik agar klien dapat mengirim brief."
              title="Belum ada permintaan masuk"
              action={
                <Button size="sm" variant="primary">
                  Tambah layanan pertama
                </Button>
              }
            />

            <ErrorState
              description="Tidak dapat memuat data komisi dari server. Perubahan yang belum terkonfirmasi tidak akan ditampilkan sebagai selesai."
              errorCode="network_unreachable"
              title="Gagal memuat data komisi"
              onRetry={() =>
                toast({
                  description: 'Mencoba memuat ulang data contoh...',
                  title: 'Memuat ulang',
                  variant: 'info',
                })
              }
            />
          </div>
        </section>

        {/* 4. Responsive Layout Shells */}
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-ink-primary text-xl font-semibold tracking-tight">
                4. Kerangka Tata Letak Responsif
              </h2>
              <p className="text-ink-secondary mt-1 text-sm">
                Tiga layout shell utama untuk halaman publik layanan (QR), portal klien tamu privat,
                dan ruang kerja desainer.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant={activeLayoutPreview === 'designer' ? 'primary' : 'outline'}
                onClick={() => setActiveLayoutPreview('designer')}
              >
                Ruang Kerja Desainer
              </Button>
              <Button
                size="sm"
                variant={activeLayoutPreview === 'public' ? 'primary' : 'outline'}
                onClick={() => setActiveLayoutPreview('public')}
              >
                Halaman Layanan Publik
              </Button>
              <Button
                size="sm"
                variant={activeLayoutPreview === 'guest' ? 'primary' : 'outline'}
                onClick={() => setActiveLayoutPreview('guest')}
              >
                Portal Klien Privat
              </Button>
            </div>
          </div>

          {activeLayoutPreview === 'designer' ? (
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
                  <CardTitle>Area Konten: {currentSectionCopy.title}</CardTitle>
                  <CardDescription>
                    Klik menu sidebar (desktop) atau bar navigasi atas/drawer (mobile) untuk
                    berpindah antar Kotak Masuk, Pelacak Proyek, Layanan, dan Pengaturan.
                  </CardDescription>
                </CardHeader>
                <CardFooter>
                  <AgentStatusBadge status="WaitingClarification" />
                  <CommissionStatusBadge status="Open" />
                </CardFooter>
              </Card>
            </DesignerWorkspaceShell>
          ) : null}

          {activeLayoutPreview === 'public' ? (
            <div className="border-border-subtle overflow-hidden rounded-2xl border">
              <PublicServiceShell
                className="min-h-[480px]"
                designerHandle="nalavisual"
                designerName="Nala Visual"
                intakeOpen={intakeOpen}
                subtitle="Halaman tujuan QR yang menampilkan katalog layanan, harga mulai, dan aturan layanan sebelum klien mengajukan brief."
                title="Ilustrasi Karakter & Maskot"
                aside={
                  <Card>
                    <CardHeader>
                      <CardTitle>Ringkasan Layanan</CardTitle>
                      <CardDescription>Estimasi pengerjaan 5 hari kerja</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <p className="text-ink-primary font-mono text-2xl font-semibold">
                        {formatIdr(750_000)}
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
                    <CardTitle>Contoh Sampel &amp; Aturan Layanan</CardTitle>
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
          ) : null}

          {activeLayoutPreview === 'guest' ? (
            <div className="border-border-subtle overflow-hidden rounded-2xl border">
              <GuestPortalShell
                className="min-h-[480px]"
                designerName="Nala Visual"
                referenceLabel="KOMISI #DEMO-01"
                serviceTitle="Ilustrasi Karakter Maskot Kampanye"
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
                      <CardTitle>Ringkasan Penawaran</CardTitle>
                      <CardDescription>Berlaku hingga 26 Desember 2026, 17.00 WIB</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <p className="text-ink-primary font-mono text-xl font-semibold">
                        {formatIdr(1_125_000)}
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
                    <CardTitle>Konten Portal Privat</CardTitle>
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
          ) : null}
        </section>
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
        confirmLabel="Ya, tutup komisi"
        confirmVariant="danger"
        description="Komisi yang ditutup sebelum kesepakatan tidak dapat menerima proposal baru, namun riwayatnya tetap tersimpan untuk audit."
        open={confirmDialogOpen}
        title="Tutup permintaan ini?"
        onClose={() => setConfirmDialogOpen(false)}
        onConfirm={() => {
          setConfirmDialogOpen(false)
          toast({
            description: 'Aksi konfirmasi contoh dijalankan (tidak mengubah data backend).',
            title: 'Konfirmasi diterima',
            variant: 'info',
          })
        }}
      />
    </div>
  )
}
