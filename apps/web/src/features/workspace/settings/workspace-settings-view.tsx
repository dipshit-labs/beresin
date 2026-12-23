'use client'

import type { FormEvent } from 'react'

import type { CalendarExceptionDraft, WorkingPeriodDraft } from './settings-helpers'

import { Save } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Select,
  Textarea,
  TextInput,
  Toggle,
  useToast,
} from '@/components/ui'
import { useWorkspace } from '@/features/workspace/workspace-context'
import { WorkspaceFrame } from '@/features/workspace/workspace-frame'
import { normalizeApiError } from '@/lib/api'
import {
  isoToDatetimeLocalValue,
  moneyAmountToInputString,
  SUPPORTED_CURRENCY_OPTIONS,
  SUPPORTED_TIME_ZONE_OPTIONS,
} from '@/lib/catalog-helpers'

import { CalendarExceptionsEditor } from './calendar-exceptions-editor'
import { validateWorkspaceSettingsForm } from './settings-helpers'
import { WorkingHoursEditor } from './working-hours-editor'

function buildTimeZoneOptions(currentTimeZone: string) {
  const exists = SUPPORTED_TIME_ZONE_OPTIONS.some(option => option.value === currentTimeZone)
  if (exists || !currentTimeZone) {
    return SUPPORTED_TIME_ZONE_OPTIONS
  }
  return [{ label: currentTimeZone, value: currentTimeZone }, ...SUPPORTED_TIME_ZONE_OPTIONS]
}

function buildCurrencyOptions(currentCurrency: string) {
  const exists = SUPPORTED_CURRENCY_OPTIONS.some(option => option.value === currentCurrency)
  if (exists || !currentCurrency) {
    return SUPPORTED_CURRENCY_OPTIONS
  }
  return [{ label: currentCurrency, value: currentCurrency }, ...SUPPORTED_CURRENCY_OPTIONS]
}

export function WorkspaceSettingsView() {
  const { api, setWorkspace, workspace } = useWorkspace()
  const { toast } = useToast()

  const [intakeOpen, setIntakeOpen] = useState(workspace.intakeOpen)
  const [currency, setCurrency] = useState(workspace.currency)
  const [timeZone, setTimeZone] = useState(workspace.timeZone)
  const [workingHours, setWorkingHours] = useState<WorkingPeriodDraft[]>(() =>
    workspace.workingHours.map((item, index) => ({
      id: `init-wh-${item.dayOfWeek}-${item.startTime}-${index}`,
      dayOfWeek: item.dayOfWeek,
      endTime: item.endTime,
      startTime: item.startTime,
    })),
  )
  const [exceptions, setExceptions] = useState<CalendarExceptionDraft[]>(() =>
    workspace.calendarExceptions.map((item, index) => ({
      id: `init-exc-${item.startsAt}-${index}`,
      endsAtLocal: isoToDatetimeLocalValue(item.endsAt),
      startsAtLocal: isoToDatetimeLocalValue(item.startsAt),
    })),
  )
  const [capacityLimitEnabled, setCapacityLimitEnabled] = useState(
    workspace.capacitySoftLimit !== null,
  )
  const [capacitySoftLimitInput, setCapacitySoftLimitInput] = useState(
    workspace.capacitySoftLimit !== null ? String(workspace.capacitySoftLimit) : '2',
  )
  const [includedRevisionsInput, setIncludedRevisionsInput] = useState(
    String(workspace.defaultServicePolicy.includedRevisions),
  )
  const [extraRevisionEnabled, setExtraRevisionEnabled] = useState(
    workspace.defaultServicePolicy.extraRevisionPrice !== undefined,
  )
  const [extraRevisionPriceInput, setExtraRevisionPriceInput] = useState(
    workspace.defaultServicePolicy.extraRevisionPrice !== undefined
      ? moneyAmountToInputString(
          workspace.defaultServicePolicy.extraRevisionPrice,
          workspace.currency,
        )
      : '',
  )
  const [policyTerms, setPolicyTerms] = useState(workspace.defaultServicePolicy.terms)

  const [saving, setSaving] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<{ message: string; title: string } | null>(null)

  const currencyOptions = useMemo(
    () => buildCurrencyOptions(workspace.currency),
    [workspace.currency],
  )
  const timeZoneOptions = useMemo(
    () => buildTimeZoneOptions(workspace.timeZone),
    [workspace.timeZone],
  )
  const currencyChanged = currency !== workspace.currency

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    const { errors, patch } = validateWorkspaceSettingsForm({
      capacityLimitEnabled,
      capacitySoftLimitInput,
      currency,
      exceptions,
      extraRevisionEnabled,
      extraRevisionPriceInput,
      includedRevisionsInput,
      intakeOpen,
      policyTerms,
      timeZone,
      workingHours,
    })
    setFieldErrors(errors)
    if (!patch) {
      setFormError({
        message: 'Periksa kembali kolom yang ditandai sebelum menyimpan pengaturan ruang kerja.',
        title: 'Beberapa pengaturan belum valid',
      })
      return
    }

    setSaving(true)
    try {
      const updated = await api.updateWorkspace(patch)
      setWorkspace(updated)
      toast({
        title: 'Pengaturan ruang kerja tersimpan',
        variant: 'success',
        description:
          'Perubahan mata uang, jadwal kerja, kapasitas, dan aturan layanan telah disimpan.',
      })
    } catch (error) {
      const normalized = normalizeApiError(error, 'workspace')
      setFieldErrors(normalized.fieldErrors)
      setFormError({
        message: normalized.message,
        title: normalized.title,
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <WorkspaceFrame
      activeSection="settings"
      pageDescription="Atur status penerimaan global, mata uang katalog, jadwal jam kerja, pengecualian kalender, batas kapasitas, dan aturan layanan bawaan."
      pageTitle="Pengaturan Ruang Kerja"
    >
      <form noValidate className="space-y-6" onSubmit={handleSubmit}>
        {formError ? (
          <Alert description={formError.message} title={formError.title} variant="danger" />
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Penerimaan Global &amp; Mata Uang</CardTitle>
            <CardDescription>
              Kendalikan apakah klien dapat mengirim permintaan brief baru di seluruh katalog Anda.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5">
            <div className="border-border-subtle bg-surface-subtle/40 rounded-xl border p-4">
              <Toggle
                checked={intakeOpen}
                description="Jika dimatikan, halaman layanan publik tetap tampil dengan penanda penerimaan ditutup. Komisi dan proyek yang sudah berjalan tidak terganggu."
                label="Buka penerimaan permintaan baru"
                name="intakeOpen"
                onCheckedChange={setIntakeOpen}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Select
                error={fieldErrors.currency}
                hint="Satu ruang kerja menggunakan satu mata uang tanpa konversi kurs otomatis."
                label="Mata uang katalog"
                name="currency"
                options={currencyOptions}
                value={currency}
                onValueChange={nextValue => {
                  if (nextValue) {
                    setCurrency(nextValue)
                  }
                }}
              />

              <Select
                error={fieldErrors.timeZone}
                hint="Dipakai untuk menafsirkan jam kerja mingguan dan tanggal lokal kapasitas."
                label="Zona waktu ruang kerja"
                name="timeZone"
                options={timeZoneOptions}
                value={timeZone}
                onValueChange={nextValue => {
                  if (nextValue) {
                    setTimeZone(nextValue)
                  }
                }}
              />
            </div>

            <Alert
              variant={currencyChanged ? 'warning' : 'info'}
              title={
                currencyChanged
                  ? 'Perhatian saat mengganti mata uang ruang kerja'
                  : 'Aturan mata uang ruang kerja'
              }
            >
              <p className="text-xs leading-relaxed">
                Perubahan mata uang berlaku untuk harga katalog dan perhitungan baru. Draf lama,
                anggaran pada brief masuk, versi proposal yang sudah dikirim, dan kesepakatan yang
                sudah terbentuk <strong>tidak dikonversi</strong> atau diubah label mata uangnya
                secara otomatis.
              </p>
            </Alert>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Batas Kapasitas Lunak</CardTitle>
            <CardDescription>
              Beresin memberi peringatan sebelum Anda mengirim proposal jika jumlah proyek aktif dan
              reservasi jadwal (Hold) yang tumpang tindih melebihi batas ini.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="border-border-subtle bg-surface-subtle/40 rounded-xl border p-4">
              <Toggle
                checked={capacityLimitEnabled}
                description="Matikan bila Anda tidak ingin menerima peringatan atau konfirmasi kapasitas saat mengirim proposal."
                label="Aktifkan peringatan batas kapasitas"
                name="capacityLimitEnabled"
                onCheckedChange={setCapacityLimitEnabled}
              />
            </div>

            {capacityLimitEnabled ? (
              <div className="max-w-xs">
                <TextInput
                  error={fieldErrors.capacitySoftLimit}
                  hint="Bawaan: 2. Peringatan muncul hanya jika beban tumpang tindih lebih besar dari angka ini (jumlah yang sama tidak memicu peringatan)."
                  inputMode="numeric"
                  label="Maksimal komitmen tumpang tindih tanpa peringatan"
                  min={1}
                  name="capacitySoftLimit"
                  type="number"
                  value={capacitySoftLimitInput}
                  onChange={event => setCapacitySoftLimitInput(event.currentTarget.value)}
                />
              </div>
            ) : (
              <p className="text-ink-muted text-xs">
                Batas kapasitas dinonaktifkan (<code>null</code>). Pengiriman proposal tidak akan
                meminta konfirmasi kapasitas.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Jam Kerja Mingguan</CardTitle>
            <CardDescription>
              Hari yang tidak dicantumkan dianggap hari libur rutin. Minimal satu periode wajib
              diisi meski penerimaan sedang ditutup.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <WorkingHoursEditor
              errors={fieldErrors}
              periods={workingHours}
              onChange={setWorkingHours}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pengecualian Kalender</CardTitle>
            <CardDescription>
              Catat jadwal cuti, hari libur nasional, atau waktu tidak tersedia yang tidak berulang.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <CalendarExceptionsEditor
              errors={fieldErrors}
              items={exceptions}
              onChange={setExceptions}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Aturan Layanan Bawaan</CardTitle>
            <CardDescription>
              Berlaku otomatis untuk setiap layanan yang memilih &ldquo;Gunakan aturan bawaan ruang
              kerja&rdquo;.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextInput
                error={fieldErrors['defaultServicePolicy.includedRevisions']}
                hint="Jumlah revisi minor yang sudah termasuk dalam harga layanan."
                inputMode="numeric"
                label="Kuota revisi termasuk"
                min={0}
                name="includedRevisions"
                type="number"
                value={includedRevisionsInput}
                onChange={event => setIncludedRevisionsInput(event.currentTarget.value)}
              />

              <div className="space-y-3">
                <Toggle
                  checked={extraRevisionEnabled}
                  label="Tetapkan tarif revisi tambahan"
                  name="extraRevisionEnabled"
                  size="sm"
                  onCheckedChange={setExtraRevisionEnabled}
                />

                {extraRevisionEnabled ? (
                  <TextInput
                    error={fieldErrors['defaultServicePolicy.extraRevisionPrice']}
                    inputMode="decimal"
                    label={`Biaya per revisi tambahan (${currency})`}
                    name="extraRevisionPrice"
                    placeholder={currency === 'IDR' ? '75000' : '15'}
                    prefix={<span className="font-mono text-xs">{currency}</span>}
                    value={extraRevisionPriceInput}
                    onChange={event => setExtraRevisionPriceInput(event.currentTarget.value)}
                  />
                ) : (
                  <p className="text-ink-muted text-xs">
                    Opsional. Jika tidak diatur, biaya revisi tambahan dibahas terpisah.
                  </p>
                )}
              </div>
            </div>

            <Textarea
              error={fieldErrors['defaultServicePolicy.terms']}
              hint="Ditampilkan ke klien sebagai informasi ketentuan umum dan tidak dipakai agen untuk menghitung harga otomatis."
              label="Ketentuan layanan bawaan"
              name="defaultPolicyTerms"
              placeholder="Contoh: Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien."
              rows={4}
              value={policyTerms}
              onChange={event => setPolicyTerms(event.currentTarget.value)}
            />
          </CardContent>
        </Card>

        <div className="border-border-subtle bg-surface-card sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-4 shadow-sm">
          <p className="text-ink-secondary text-xs">
            Perubahan akan langsung berlaku untuk tampilan halaman publik dan layanan baru.
          </p>
          <Button
            leftIcon={<Save aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
            loading={saving}
            loadingText="Menyimpan pengaturan…"
            type="submit"
          >
            Simpan pengaturan
          </Button>
        </div>
      </form>
    </WorkspaceFrame>
  )
}
