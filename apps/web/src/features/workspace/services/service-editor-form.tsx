'use client'

import type { FormEvent } from 'react'

import type { ServiceFormState } from './service-form-helpers'
import type { ApiTransport, Service, ServicePatch, Workspace } from '@/lib/api'

import { ArrowLeft, Save } from 'lucide-react'
import { useState } from 'react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Textarea,
  TextInput,
  Toggle,
  useToast,
} from '@/components/ui'
import { normalizeApiError } from '@/lib/api'
import { parseInputToMoneyAmount, slugifyText } from '@/lib/catalog-helpers'
import { formatDateTimeWib } from '@/lib/format'

import { FeeFieldEditor } from './fee-field-editor'
import { ServiceAddOnsEditor } from './service-addons-editor'
import {
  buildMinimalServicePatch,
  buildValidatedServicePayload,
  createInitialServiceFormState,
} from './service-form-helpers'
import { ServiceMilestonesEditor } from './service-milestones-editor'
import { ServicePolicyEditor } from './service-policy-editor'
import { ServiceQuestionsEditor } from './service-questions-editor'
import { ServiceSamplesEditor } from './service-samples-editor'

export interface ServiceEditorFormProps {
  readonly api: ApiTransport
  readonly onBack: () => void
  readonly onSaved: (service: Service, isNew: boolean) => void
  readonly service: Service | null
  readonly workspace: Workspace
}

export function ServiceEditorForm({
  api,
  onBack,
  onSaved,
  service,
  workspace,
}: ServiceEditorFormProps) {
  const { toast } = useToast()
  const isArchived = service !== null && service.archivedAt !== null
  const currency = service?.currency ?? workspace.currency

  const [formState, setFormState] = useState<ServiceFormState>(() =>
    createInitialServiceFormState(service, workspace),
  )
  const [saving, setSaving] = useState(false)
  const [sampleBusy, setSampleBusy] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<{ message: string; title: string } | null>(null)

  const parsedBasePrice = parseInputToMoneyAmount(formState.basePriceInput, currency)
  const isMutationLocked = saving || sampleBusy

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isArchived || isMutationLocked) {
      return
    }

    setFormError(null)
    const { errors, payload } = buildValidatedServicePayload(formState, currency)
    setFieldErrors(errors)

    if (!payload) {
      setFormError({
        message: 'Periksa kembali kolom yang ditandai sebelum menyimpan layanan.',
        title: 'Beberapa isian layanan belum valid',
      })
      return
    }

    if (service) {
      const patch: ServicePatch = buildMinimalServicePatch(service, payload)
      if (Object.keys(patch).length === 0) {
        toast({
          description: 'Semua detail layanan sudah sesuai dengan data tersimpan.',
          title: 'Tidak ada perubahan',
          variant: 'info',
        })
        return
      }

      setSaving(true)
      try {
        const updated = await api.updateService(service.id, patch)
        onSaved(updated, false)
        toast({
          description: `Perubahan pada "${updated.title}" telah disimpan.`,
          title: 'Layanan diperbarui',
          variant: 'success',
        })
      } catch (error) {
        const normalized = normalizeApiError(error, 'service')
        setFieldErrors(normalized.fieldErrors)
        setFormError({
          message: normalized.message,
          title: normalized.title,
        })
      } finally {
        setSaving(false)
      }
      return
    }

    setSaving(true)
    try {
      const created = await api.createService(payload)
      onSaved(created, true)
      toast({
        description: 'Layanan baru tersimpan. Anda sekarang dapat mengunggah contoh karya publik.',
        title: 'Layanan berhasil dibuat',
        variant: 'success',
      })
    } catch (error) {
      const normalized = normalizeApiError(error, 'service')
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          leftIcon={<ArrowLeft aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
          size="sm"
          variant="outline"
          onClick={onBack}
        >
          Kembali ke daftar layanan
        </Button>

        <span className="text-ink-muted font-mono text-xs">
          Mata uang ruang kerja: <strong className="text-ink-primary">{currency}</strong>
        </span>
      </div>

      {isArchived ? (
        <Alert
          description={`Layanan ini diarsipkan pada ${formatDateTimeWib(service.archivedAt)}. Layanan arsip tidak tampil di katalog publik dan tidak dapat diubah lagi.`}
          title="Mode baca saja (Layanan diarsipkan)"
          variant="warning"
        />
      ) : null}

      <form noValidate className="space-y-6" onSubmit={handleSubmit}>
        {formError ? (
          <Alert description={formError.message} title={formError.title} variant="danger" />
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Informasi Utama &amp; Status Penerimaan</CardTitle>
            <CardDescription>
              Judul, slug URL publik, deskripsi, harga dasar, dan estimasi hari kerja.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextInput
                required
                disabled={isArchived}
                error={fieldErrors.title}
                label="Nama layanan"
                name="title"
                placeholder="Contoh: Ilustrasi Avatar Karakter"
                value={formState.title}
                onChange={event => {
                  const nextTitle = event.currentTarget.value
                  setFormState(prev => ({
                    ...prev,
                    slug: prev.slugTouched ? prev.slug : slugifyText(nextTitle),
                    title: nextTitle,
                  }))
                }}
              />

              <TextInput
                required
                disabled={isArchived}
                error={fieldErrors.slug}
                hint={`Tautan publik: /designers/${workspace.designerSlug}/services/${formState.slug || 'slug-layanan'}`}
                label="Slug layanan"
                name="slug"
                placeholder="ilustrasi-avatar"
                value={formState.slug}
                onChange={event => {
                  const nextSlug = event.currentTarget.value
                  setFormState(prev => ({
                    ...prev,
                    slug: nextSlug,
                    slugTouched: true,
                  }))
                }}
              />
            </div>

            <Textarea
              required
              disabled={isArchived}
              error={fieldErrors.description}
              label="Deskripsi layanan"
              name="description"
              placeholder="Jelaskan hasil karya yang didapatkan klien, gaya visual, dan ruang lingkup dasarnya."
              rows={3}
              value={formState.description}
              onChange={event => {
                const nextDescription = event.currentTarget.value
                setFormState(prev => ({ ...prev, description: nextDescription }))
              }}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextInput
                required
                disabled={isArchived}
                error={fieldErrors.basePrice}
                hint={`Harga mulai dalam ${currency} tanpa konversi kurs.`}
                inputMode="decimal"
                label={`Harga dasar (${currency})`}
                name="basePrice"
                placeholder={currency === 'IDR' ? '350000' : '50'}
                prefix={<span className="font-mono text-xs">{currency}</span>}
                value={formState.basePriceInput}
                onChange={event => {
                  const nextPrice = event.currentTarget.value
                  setFormState(prev => ({ ...prev, basePriceInput: nextPrice }))
                }}
              />

              <TextInput
                required
                disabled={isArchived}
                error={fieldErrors.estimatedTurnaroundDays}
                hint="Perkiraan jumlah hari kerja, bukan janji tanggal selesai tetap."
                inputMode="numeric"
                label="Estimasi pengerjaan (hari kerja)"
                min={1}
                name="estimatedTurnaroundDays"
                suffix={<span className="text-xs">hari kerja</span>}
                type="number"
                value={formState.estimatedTurnaroundInput}
                onChange={event => {
                  const nextDays = event.currentTarget.value
                  setFormState(prev => ({ ...prev, estimatedTurnaroundInput: nextDays }))
                }}
              />
            </div>

            <div className="border-border-subtle bg-surface-subtle/40 rounded-xl border p-4">
              <Toggle
                checked={formState.intakeOpen}
                disabled={isArchived}
                label="Buka penerimaan brief untuk layanan ini"
                name="serviceIntakeOpen"
                onCheckedChange={checked =>
                  setFormState(prev => ({ ...prev, intakeOpen: checked }))
                }
                description={
                  workspace.intakeOpen
                    ? 'Jika dimatikan, halaman layanan tetap dapat dibuka tetapi tombol pengajuan brief dinonaktifkan.'
                    : 'Penerimaan global ruang kerja sedang ditutup. Klien baru dapat mengirim brief setelah penerimaan global dan layanan sama-sama dibuka.'
                }
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Biaya Hak Pakai Komersial &amp; Pengerjaan Cepat</CardTitle>
            <CardDescription>
              Penggunaan pribadi selalu bernilai 0. Biaya persentase dihitung terpisah dari harga
              dasar layanan (tidak termasuk add-on).
            </CardDescription>
          </CardHeader>

          <CardContent className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <FeeFieldEditor
              basePriceAmount={parsedBasePrice}
              currency={currency}
              description="Dikenakan saat klien memilih atau membutuhkan lisensi penggunaan komersial."
              disabled={isArchived}
              draft={formState.commercialUsageFee}
              error={fieldErrors.commercialUsageFee}
              idPrefix="commercial-fee"
              label="Biaya penggunaan komersial"
              onChange={next => setFormState(prev => ({ ...prev, commercialUsageFee: next }))}
            />

            <FeeFieldEditor
              allowDisable
              basePriceAmount={parsedBasePrice}
              currency={currency}
              description="Dikenakan bila tenggat yang diminta klien lebih cepat dari proyeksi jam kerja."
              disabled={isArchived}
              draft={formState.rushFee}
              enableLabel="Aktifkan biaya pengerjaan cepat (rush fee)"
              error={fieldErrors.rushFee}
              idPrefix="rush-fee"
              label="Biaya pengerjaan cepat (opsional)"
              onChange={next => setFormState(prev => ({ ...prev, rushFee: next }))}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Add-on Berharga Tetap</CardTitle>
            <CardDescription>
              Tambahan opsional yang dapat dipilih klien dengan tarif tetap dalam {currency}.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <ServiceAddOnsEditor
              addOns={formState.addOns}
              currency={currency}
              disabled={isArchived}
              errors={fieldErrors}
              onChange={next => setFormState(prev => ({ ...prev, addOns: next }))}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Aturan Layanan (Service Policy)</CardTitle>
            <CardDescription>
              Pilih secara eksplisit apakah layanan memakai aturan bawaan ruang kerja atau aturan
              khusus layanan ini.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <ServicePolicyEditor
              currency={currency}
              disabled={isArchived}
              draft={formState.policy}
              errors={fieldErrors}
              workspaceDefaultPolicy={workspace.defaultServicePolicy}
              onChange={next => setFormState(prev => ({ ...prev, policy: next }))}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Label Milestone Bawaan</CardTitle>
            <CardDescription>
              Urutan tahapan proyek bawaan yang akan dipakai saat Proposal disepakati menjadi
              Proyek.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <ServiceMilestonesEditor
              disabled={isArchived}
              items={formState.defaultMilestones}
              onChange={next => setFormState(prev => ({ ...prev, defaultMilestones: next }))}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pertanyaan Khusus Brief (Maks. 3)</CardTitle>
            <CardDescription>
              Tampil bersama kolom brief standar untuk menggali detail penting sejak awal.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <ServiceQuestionsEditor
              disabled={isArchived}
              errors={fieldErrors}
              questions={formState.briefQuestions}
              onChange={next => setFormState(prev => ({ ...prev, briefQuestions: next }))}
            />
          </CardContent>
        </Card>

        {!isArchived ? (
          <div className="border-border-subtle bg-surface-card sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-4 shadow-sm">
            <p className="text-ink-secondary text-xs">
              {service
                ? 'Perubahan harga dan aturan berlaku untuk brief dan draf baru.'
                : 'Setelah layanan dibuat, Anda dapat langsung mengunggah contoh karya publik.'}
            </p>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={onBack}>
                Batal
              </Button>
              <Button
                disabled={sampleBusy}
                loading={saving}
                loadingText={service ? 'Menyimpan perubahan…' : 'Membuat layanan…'}
                type="submit"
                leftIcon={
                  <Save aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                }
              >
                {service ? 'Simpan perubahan' : 'Buat layanan'}
              </Button>
            </div>
          </div>
        ) : null}
      </form>

      <Card>
        <CardHeader>
          <CardTitle>Contoh Karya Publik</CardTitle>
          <CardDescription>
            Tampil pada halaman layanan publik (target QR). Mendukung gambar PNG, JPG, atau WebP
            hingga 10 MB per berkas.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <ServiceSamplesEditor
            api={api}
            disabled={isArchived || saving}
            service={service}
            onBusyChange={setSampleBusy}
            onServiceUpdated={updated => onSaved(updated, false)}
          />
        </CardContent>
      </Card>
    </div>
  )
}
