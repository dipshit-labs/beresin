'use client'

import type { DraftFormState, DraftListItem } from './inbox-helpers'
import type { Draft, UsageRights } from '@/lib/api'

import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Edit3,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Select,
  Textarea,
  TextInput,
} from '@/components/ui'

import { remapArrayFieldErrors, swapArrayFieldErrors } from './inbox-helpers'

const USAGE_RIGHTS_OPTIONS: readonly { readonly label: string; readonly value: UsageRights }[] = [
  { label: 'Pribadi (non-komersial)', value: 'Personal' },
  { label: 'Komersial', value: 'Commercial' },
]

export interface DraftEditorPanelProps {
  readonly busy: boolean
  readonly draft?: Draft
  readonly editorRevision: number
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly form: DraftFormState
  readonly formError: {
    readonly code: string
    readonly message: string
    readonly title: string
  } | null
  readonly isDirty: boolean
  readonly onDismissFormError: () => void
  readonly onFieldErrorsChange: (next: Record<string, string>) => void
  readonly onFormChange: (next: DraftFormState) => void
  readonly onReloadCommission: () => void
  readonly onSave: () => void
  readonly readOnly: boolean
  readonly saving: boolean
  readonly workspaceCurrency: string
}

interface EditableListSectionProps {
  readonly addLabel: string
  readonly disabled: boolean
  readonly emptyText: string
  readonly errorPrefix: string
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly itemAriaPrefix: string
  readonly items: readonly DraftListItem[]
  readonly label: string
  readonly onChange: (nextItems: DraftListItem[], nextErrors: Record<string, string>) => void
  readonly placeholder: string
}

function EditableListSection({
  addLabel,
  disabled,
  emptyText,
  errorPrefix,
  fieldErrors,
  itemAriaPrefix,
  items,
  label,
  onChange,
  placeholder,
}: EditableListSectionProps) {
  function handleAdd() {
    const nextItem: DraftListItem = {
      id: `${errorPrefix}-${Date.now()}-${items.length}`,
      value: '',
    }
    onChange([...items, nextItem], { ...fieldErrors })
  }

  function handleItemChange(index: number, value: string) {
    const nextItems = items.map((item, idx) => (idx === index ? { ...item, value } : item))
    const nextErrors = { ...fieldErrors }
    delete nextErrors[`${errorPrefix}.${index}`]
    onChange(nextItems, nextErrors)
  }

  function handleMove(index: number, delta: -1 | 1) {
    const target = index + delta
    if (target < 0 || target >= items.length) {
      return
    }
    const nextItems = [...items]
    const currentItem = nextItems[index]
    const targetItem = nextItems[target]
    if (!currentItem || !targetItem) {
      return
    }
    nextItems[index] = targetItem
    nextItems[target] = currentItem
    onChange(nextItems, swapArrayFieldErrors(fieldErrors, errorPrefix, index, target))
  }

  function handleRemove(index: number) {
    const nextItems = items.filter((_, idx) => idx !== index)
    onChange(nextItems, remapArrayFieldErrors(fieldErrors, errorPrefix, index))
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-ink-primary text-sm font-medium">{label}</span>
        {!disabled ? (
          <Button
            leftIcon={<Plus aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />}
            size="sm"
            variant="outline"
            onClick={handleAdd}
          >
            {addLabel}
          </Button>
        ) : null}
      </div>

      {items.length === 0 ? (
        <p className="border-border-subtle bg-surface-subtle/40 text-ink-muted rounded-xl border border-dashed px-3.5 py-3 text-xs">
          {emptyText}
        </p>
      ) : (
        <ol className="space-y-2">
          {items.map((item, index) => (
            <li
              key={item.id}
              className="border-border-subtle bg-surface-subtle/35 flex flex-col gap-2 rounded-xl border p-2.5 sm:flex-row sm:items-start"
            >
              <span className="bg-surface-card text-ink-muted border-border-subtle mt-1.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-[11px] font-semibold tabular-nums">
                {index + 1}
              </span>

              <div className="min-w-0 flex-1">
                <TextInput
                  aria-label={`${itemAriaPrefix} ${index + 1}`}
                  disabled={disabled}
                  error={fieldErrors[`${errorPrefix}.${index}`]}
                  placeholder={placeholder}
                  value={item.value}
                  onChange={event => handleItemChange(index, event.currentTarget.value)}
                />
              </div>

              {!disabled ? (
                <div className="flex shrink-0 items-center justify-end gap-1 sm:pt-1">
                  <Button
                    aria-label={`Geser ${itemAriaPrefix} ${index + 1} ke atas`}
                    disabled={index === 0}
                    size="sm"
                    variant="ghost"
                    onClick={() => handleMove(index, -1)}
                    leftIcon={
                      <ArrowUp
                        aria-hidden="true"
                        className="size-3.5 shrink-0"
                        strokeWidth={1.75}
                      />
                    }
                  >
                    <span className="sr-only">Naik</span>
                  </Button>
                  <Button
                    aria-label={`Geser ${itemAriaPrefix} ${index + 1} ke bawah`}
                    disabled={index === items.length - 1}
                    size="sm"
                    variant="ghost"
                    onClick={() => handleMove(index, 1)}
                    leftIcon={
                      <ArrowDown
                        aria-hidden="true"
                        className="size-3.5 shrink-0"
                        strokeWidth={1.75}
                      />
                    }
                  >
                    <span className="sr-only">Turun</span>
                  </Button>
                  <Button
                    aria-label={`Hapus ${itemAriaPrefix} ${index + 1}`}
                    size="sm"
                    variant="ghost"
                    onClick={() => handleRemove(index)}
                    leftIcon={
                      <Trash2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                    }
                  >
                    <span className="sr-only">Hapus</span>
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function DraftStatusIndicator({
  draft,
  isDirty,
  saving,
}: {
  readonly draft?: Draft
  readonly isDirty: boolean
  readonly saving: boolean
}) {
  if (saving) {
    return <span className="text-ink-muted text-xs font-medium">Menyimpan…</span>
  }
  if (isDirty) {
    return (
      <span className="border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg rounded-full border px-2.5 py-0.5 text-[11px] font-medium">
        Belum disimpan
      </span>
    )
  }
  if (draft) {
    return (
      <span className="border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium">
        <CheckCircle2 aria-hidden="true" className="size-3 shrink-0" strokeWidth={2} />
        <span>Tersimpan · Revisi #{draft.revision}</span>
      </span>
    )
  }
  return (
    <span className="border-border-subtle bg-surface-subtle text-ink-muted rounded-full border px-2.5 py-0.5 text-[11px] font-medium">
      Draf baru
    </span>
  )
}

function getDraftFooterMessage(draft: Draft | undefined, isDirty: boolean): string {
  if (isDirty) {
    return 'Ada perubahan yang belum disimpan pada Draf.'
  }
  if (draft) {
    return `Revisi #${draft.revision} siap ditinjau atau dikirim sebagai Proposal.`
  }
  return 'Simpan Draf terlebih dahulu sebelum mengirim Proposal.'
}

export function DraftEditorPanel({
  busy,
  draft,
  editorRevision,
  fieldErrors,
  form,
  formError,
  isDirty,
  onDismissFormError,
  onFieldErrorsChange,
  onFormChange,
  onReloadCommission,
  onSave,
  readOnly,
  saving,
  workspaceCurrency,
}: DraftEditorPanelProps) {
  const inputsDisabled = readOnly || busy
  const currencyMismatch = form.currency !== workspaceCurrency
  const hasNewerServerRevision =
    !readOnly && draft !== undefined && draft.revision !== editorRevision
  const showReloadOnError =
    formError !== null &&
    (formError.code === 'stale_draft' || formError.code === 'draft_currency_mismatch')
  const amountPlaceholder = form.currency === 'IDR' ? '350000' : '150.00'
  const extraPricePlaceholder = form.currency === 'IDR' ? '75000' : '25.00'

  function updateField<K extends keyof DraftFormState>(
    key: K,
    value: DraftFormState[K],
    errorKey?: string,
  ) {
    onFormChange({ ...form, [key]: value })
    if (errorKey && fieldErrors[errorKey]) {
      const nextErrors = { ...fieldErrors }
      delete nextErrors[errorKey]
      onFieldErrorsChange(nextErrors)
    }
  }

  return (
    <Card className="h-full" variant="elevated">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Edit3
              aria-hidden="true"
              className="text-brand-primary size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Editor Draf Proposal</CardTitle>
          </div>

          <div className="flex items-center gap-2">
            <DraftStatusIndicator draft={draft} isDirty={isDirty} saving={saving} />
          </div>
        </div>
        <CardDescription>
          Draf bersifat privat bagi desainer dan belum menahan kapasitas maupun mengirim penawaran
          ke klien sebelum Anda klik Setujui &amp; kirim Proposal.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {formError ? (
          <Alert
            description={formError.message}
            title={formError.title}
            variant="danger"
            onDismiss={onDismissFormError}
            action={
              showReloadOnError ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onReloadCommission}
                  leftIcon={
                    <RefreshCw
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  }
                >
                  Muat ulang data
                </Button>
              ) : undefined
            }
          />
        ) : null}

        {hasNewerServerRevision ? (
          <Alert
            description={`Server memiliki Draf Revisi #${draft.revision} yang lebih baru dari suntingan Anda (berbasis revisi #${editorRevision}). Muat ulang untuk menyinkronkan revisi terbaru sebelum menimpa ketentuan.`}
            title="Revisi Draf terbaru tersedia di server"
            variant="info"
            action={
              <Button
                disabled={inputsDisabled}
                size="sm"
                variant="outline"
                onClick={onReloadCommission}
                leftIcon={
                  <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                }
              >
                Muat ulang data
              </Button>
            }
          />
        ) : null}

        {currencyMismatch && !readOnly ? (
          <Alert
            description={`API tidak mengonversi nominal secara otomatis. Sesuaikan mata uang ke ${workspaceCurrency} lalu periksa kembali nominal harga dan biaya revisi tambahan sebelum menyimpan.`}
            title={`Mata uang Draf (${form.currency}) berbeda dengan ruang kerja (${workspaceCurrency})`}
            variant="warning"
            action={
              <Button
                disabled={inputsDisabled}
                size="sm"
                variant="outline"
                onClick={() => updateField('currency', workspaceCurrency, 'terms.currency')}
              >
                Gunakan {workspaceCurrency}
              </Button>
            }
          />
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput
            disabled={inputsDisabled}
            error={fieldErrors['terms.amount']}
            hint={`Mata uang aktif: ${form.currency}`}
            inputMode="decimal"
            label={`Harga penawaran (${form.currency})`}
            name="draftAmount"
            placeholder={amountPlaceholder}
            value={form.amount}
            onChange={event => updateField('amount', event.currentTarget.value, 'terms.amount')}
          />

          <TextInput
            required
            disabled={inputsDisabled}
            error={fieldErrors.validityHours}
            hint="Bawaan 72 jam sejak Proposal dikirim."
            inputMode="numeric"
            label="Masa berlaku Proposal (jam)"
            name="draftValidityHours"
            placeholder="72"
            value={form.validityHours}
            onChange={event =>
              updateField('validityHours', event.currentTarget.value, 'validityHours')
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput
            disabled={inputsDisabled}
            error={fieldErrors['terms.startDate']}
            label="Tanggal mulai pengerjaan"
            name="draftStartDate"
            type="date"
            value={form.startDate}
            onChange={event =>
              updateField('startDate', event.currentTarget.value, 'terms.startDate')
            }
          />

          <TextInput
            disabled={inputsDisabled}
            error={fieldErrors['terms.deliveryDate']}
            label="Tanggal pengiriman dijanjikan"
            name="draftDeliveryDate"
            type="date"
            value={form.deliveryDate}
            onChange={event =>
              updateField('deliveryDate', event.currentTarget.value, 'terms.deliveryDate')
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput
            disabled={inputsDisabled}
            error={fieldErrors['terms.includedRevisions']}
            inputMode="numeric"
            label="Revisi termasuk"
            name="draftIncludedRevisions"
            placeholder="2"
            value={form.includedRevisions}
            onChange={event =>
              updateField('includedRevisions', event.currentTarget.value, 'terms.includedRevisions')
            }
          />

          <TextInput
            disabled={inputsDisabled}
            error={fieldErrors['terms.extraRevisionPrice']}
            hint="Opsional, dalam mata uang yang sama."
            inputMode="decimal"
            label={`Biaya revisi tambahan (${form.currency})`}
            name="draftExtraRevisionPrice"
            placeholder={extraPricePlaceholder}
            value={form.extraRevisionPrice}
            onChange={event =>
              updateField(
                'extraRevisionPrice',
                event.currentTarget.value,
                'terms.extraRevisionPrice',
              )
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            disabled={inputsDisabled}
            error={fieldErrors['terms.usageRights']}
            label="Hak penggunaan (Usage rights)"
            options={USAGE_RIGHTS_OPTIONS}
            placeholder="Pilih hak penggunaan"
            value={form.usageRights || null}
            onValueChange={next =>
              updateField('usageRights', (next ?? '') as '' | UsageRights, 'terms.usageRights')
            }
          />

          <TextInput
            disabled={inputsDisabled}
            error={fieldErrors['terms.usageRightsTerms']}
            label="Rincian lisensi hak pakai (opsional)"
            name="draftUsageRightsTerms"
            placeholder="Contoh: Publikasi media sosial dan cetak poster A2"
            value={form.usageRightsTerms}
            onChange={event =>
              updateField('usageRightsTerms', event.currentTarget.value, 'terms.usageRightsTerms')
            }
          />
        </div>

        <Textarea
          disabled={inputsDisabled}
          error={fieldErrors['terms.scope']}
          label="Ruang lingkup pekerjaan (Scope)"
          name="draftScope"
          placeholder="Jelaskan ruang lingkup pengerjaan secara ringkas dan terukur…"
          rows={3}
          value={form.scope}
          onChange={event => updateField('scope', event.currentTarget.value, 'terms.scope')}
        />

        <EditableListSection
          addLabel="Tambah hasil akhir"
          disabled={inputsDisabled}
          emptyText="Belum ada item hasil akhir. Tambahkan daftar berkas atau keluaran yang akan diserahkan."
          errorPrefix="terms.deliverables"
          fieldErrors={fieldErrors}
          itemAriaPrefix="Hasil akhir"
          items={form.deliverables}
          label="Hasil akhir (Deliverables)"
          placeholder="Contoh: Satu berkas PNG 2048 × 2048 piksel"
          onChange={(nextItems, nextErrors) => {
            onFormChange({ ...form, deliverables: nextItems })
            onFieldErrorsChange(nextErrors)
          }}
        />

        <EditableListSection
          addLabel="Tambah milestone"
          disabled={inputsDisabled}
          emptyText="Belum ada tahapan proyek. Tambahkan urutan milestone (mis. Sketsa, Pewarnaan, Penyerahan)."
          errorPrefix="terms.milestoneLabels"
          fieldErrors={fieldErrors}
          itemAriaPrefix="Milestone"
          items={form.milestoneLabels}
          label="Tahapan Proyek (Milestones)"
          placeholder="Contoh: Sketsa awal"
          onChange={(nextItems, nextErrors) => {
            onFormChange({ ...form, milestoneLabels: nextItems })
            onFieldErrorsChange(nextErrors)
          }}
        />

        <Textarea
          disabled={inputsDisabled}
          error={fieldErrors['terms.terms']}
          label="Ketentuan layanan tambahan"
          name="draftTerms"
          placeholder="Contoh: Waktu pengerjaan dihitung sejak Proposal diterima oleh klien."
          rows={3}
          value={form.terms}
          onChange={event => updateField('terms', event.currentTarget.value, 'terms.terms')}
        />
      </CardContent>

      {!readOnly ? (
        <CardFooter className="mt-2 flex-wrap justify-between gap-3">
          <p className="text-ink-muted text-xs">{getDraftFooterMessage(draft, isDirty)}</p>
          <Button
            disabled={busy || (!isDirty && Boolean(draft))}
            leftIcon={<Save aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
            loading={saving}
            loadingText="Menyimpan Draf…"
            variant="primary"
            onClick={onSave}
          >
            Simpan Draf
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  )
}
