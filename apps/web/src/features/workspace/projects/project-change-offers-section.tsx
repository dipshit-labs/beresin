'use client'

import type { ApiTransport, ChangeOffer, Project } from '@/lib/api'

import { AlertTriangle, Calendar, RefreshCw, Scale, Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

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
  useToast,
} from '@/components/ui'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { cn } from '@/lib/cn'
import { formatDateId, formatDateTimeWib } from '@/lib/format'

import {
  CHANGE_OFFER_STATUS_LABELS,
  getPendingChangeOffer,
  validateChangeOfferForm,
} from './project-helpers'

export interface ProjectChangeOffersSectionProps {
  readonly api: ApiTransport
  readonly onChangeOfferCreated: (offer: ChangeOffer) => void
  readonly onReloadProject: () => void | Promise<void>
  readonly onUnauthorized: () => void | Promise<void>
  readonly project: Project
  readonly readOnly: boolean
}

function ChangeOfferStatusPill({ status }: { readonly status: ChangeOffer['status'] }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
        status === 'Accepted'
          ? 'border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg'
          : status === 'Declined'
            ? 'border-feedback-danger-border bg-feedback-danger-bg text-feedback-danger-fg'
            : 'border-brand-primary-border bg-brand-primary-soft text-brand-primary',
      )}
    >
      {CHANGE_OFFER_STATUS_LABELS[status]}
    </span>
  )
}

function ChangeOfferHistoryList({
  changeOffers,
  currency,
}: {
  readonly changeOffers: readonly ChangeOffer[]
  readonly currency: string
}) {
  if (changeOffers.length === 0) {
    return (
      <p className="text-ink-muted text-xs">
        Belum ada Penawaran Perubahan yang dikirim untuk proyek ini.
      </p>
    )
  }

  return (
    <div className="space-y-2.5">
      <h3 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
        Riwayat Penawaran Perubahan
      </h3>
      <ol aria-label="Riwayat penawaran perubahan" className="space-y-3">
        {[...changeOffers].reverse().map(offer => (
          <li
            key={offer.id}
            className="border-border-subtle bg-surface-card space-y-2.5 rounded-xl border p-4 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ChangeOfferStatusPill status={offer.status} />
              <span className="text-ink-muted text-xs">
                Dikirim {formatDateTimeWib(offer.sentAt, { style: 'medium' })}
              </span>
            </div>

            <dl className="border-border-subtle bg-surface-subtle/50 grid grid-cols-1 gap-3 rounded-lg border p-3 text-xs sm:grid-cols-3">
              {offer.proposedTerms.amount !== undefined ? (
                <div>
                  <dt className="text-ink-muted">Total harga diajukan</dt>
                  <dd className="text-ink-primary mt-0.5 font-semibold tabular-nums">
                    {formatMoneyAmount(offer.proposedTerms.amount, currency)}
                  </dd>
                </div>
              ) : null}

              {offer.proposedTerms.deliveryDate ? (
                <div>
                  <dt className="text-ink-muted flex items-center gap-1">
                    <Calendar aria-hidden="true" className="size-3 shrink-0" />
                    <span>Tanggal baru</span>
                  </dt>
                  <dd className="text-ink-primary mt-0.5 font-medium">
                    {formatDateId(offer.proposedTerms.deliveryDate)}
                  </dd>
                </div>
              ) : null}

              {offer.proposedTerms.scope ? (
                <div className="sm:col-span-3">
                  <dt className="text-ink-muted">Ruang lingkup diajukan</dt>
                  <dd className="text-ink-primary mt-0.5 leading-relaxed whitespace-pre-line">
                    {offer.proposedTerms.scope}
                  </dd>
                </div>
              ) : null}
            </dl>

            {offer.decidedAt ? (
              <p className="text-ink-muted text-xs">
                Diputuskan klien pada {formatDateTimeWib(offer.decidedAt, { style: 'medium' })}
              </p>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  )
}

function RevisionLimitWarningAlert({ project }: { readonly project: Project }) {
  const terms = project.currentTerms
  const description =
    terms.extraRevisionPrice !== undefined
      ? `Proyek ini telah menggunakan ${project.usedRevisions} dari ${terms.includedRevisions} revisi termasuk (tarif revisi tambahan: ${formatMoneyAmount(terms.extraRevisionPrice, terms.currency)}). Pertimbangkan mengirim Penawaran Perubahan untuk tambahan revisi, ruang lingkup, atau waktu pengerjaan. Anda tetap dapat melakukan revisi goodwill secara bebas.`
      : `Proyek ini telah menggunakan ${project.usedRevisions} dari ${terms.includedRevisions} revisi termasuk. Pertimbangkan mengirim Penawaran Perubahan jika ada tambahan revisi, ruang lingkup, atau jadwal.`

  return (
    <Alert
      description={description}
      title={`Batas revisi termasuk tercapai (${project.usedRevisions}/${terms.includedRevisions})`}
      variant="warning"
    />
  )
}

interface ChangeOfferFormPanelProps {
  readonly amountInput: string
  readonly deliveryDateInput: string
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly isFormBlocked: boolean
  readonly onAmountChange: (value: string) => void
  readonly onDeliveryDateChange: (value: string) => void
  readonly onDismissSubmitError: () => void
  readonly onReloadProject: () => void | Promise<void>
  readonly onScopeChange: (value: string) => void
  readonly onSubmit: () => void
  readonly pendingOffer?: ChangeOffer
  readonly scopeInput: string
  readonly submitError: {
    readonly code: string
    readonly message: string
    readonly title: string
  } | null
  readonly submitting: boolean
  readonly terms: Project['currentTerms']
}

function ChangeOfferFormPanel({
  amountInput,
  deliveryDateInput,
  fieldErrors,
  isFormBlocked,
  onAmountChange,
  onDeliveryDateChange,
  onDismissSubmitError,
  onReloadProject,
  onScopeChange,
  onSubmit,
  pendingOffer,
  scopeInput,
  submitError,
  submitting,
  terms,
}: ChangeOfferFormPanelProps) {
  const amountHint =
    terms.currency === 'IDR'
      ? 'Masukkan total harga akhir dalam rupiah bulat (bukan selisih). Kosongkan jika tidak berubah.'
      : `Masukkan total harga akhir dalam ${terms.currency} (bukan selisih). Kosongkan jika tidak berubah.`
  const dateHint = terms.deliveryDate
    ? `Saat ini: ${formatDateId(terms.deliveryDate)}. Kosongkan jika tidak berubah.`
    : 'Kosongkan jika tanggal tetap fleksibel.'

  return (
    <div className="border-border-subtle bg-surface-subtle/40 space-y-4 rounded-2xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-ink-primary text-sm font-semibold">Buat Penawaran Perubahan Manual</h3>
        <span className="text-ink-muted text-xs">
          Ketentuan aktif: {formatMoneyAmount(terms.amount, terms.currency)} &middot;{' '}
          {terms.deliveryDate ? formatDateId(terms.deliveryDate) : 'Tanggal fleksibel'}
        </span>
      </div>

      {submitError ? (
        <Alert
          description={submitError.message}
          title={submitError.title}
          variant="danger"
          onDismiss={onDismissSubmitError}
          action={
            submitError.code === 'change_offer_already_pending' ||
            submitError.code === 'change_offer_pending' ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void onReloadProject()}
                leftIcon={
                  <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                }
              >
                Muat ulang proyek
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {fieldErrors.form ? (
        <Alert description={fieldErrors.form} title="Isian belum lengkap" variant="danger" />
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextInput
          disabled={isFormBlocked || submitting}
          error={fieldErrors.amount}
          hint={amountHint}
          id="change-offer-amount"
          inputMode="decimal"
          label={`Harga total baru (${terms.currency})`}
          placeholder={`Saat ini: ${formatMoneyAmount(terms.amount, terms.currency)}`}
          value={amountInput}
          onChange={event => onAmountChange(event.target.value)}
        />

        <TextInput
          disabled={isFormBlocked || submitting}
          error={fieldErrors.deliveryDate}
          hint={dateHint}
          id="change-offer-delivery-date"
          label="Tanggal pengiriman baru"
          min={terms.startDate}
          type="date"
          value={deliveryDateInput}
          onChange={event => onDeliveryDateChange(event.target.value)}
        />
      </div>

      <Textarea
        disabled={isFormBlocked || submitting}
        error={fieldErrors.scope}
        hint="Kosongkan jika ruang lingkup tidak berubah."
        id="change-offer-scope"
        label="Ruang lingkup baru"
        placeholder={`Saat ini: ${terms.scope}`}
        rows={3}
        value={scopeInput}
        onChange={event => onScopeChange(event.target.value)}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-ink-muted flex items-center gap-1.5 text-xs">
          <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
          <span>Kesepakatan awal tetap tersimpan terpisah sebagai catatan asli.</span>
        </p>

        <Button
          disabled={isFormBlocked || submitting}
          leftIcon={<Send aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
          loading={submitting}
          variant="primary"
          onClick={onSubmit}
        >
          {pendingOffer ? 'Menunggu respons penawaran aktif' : 'Kirim Penawaran Perubahan'}
        </Button>
      </div>
    </div>
  )
}

export function ProjectChangeOffersSection({
  api,
  onChangeOfferCreated,
  onReloadProject,
  onUnauthorized,
  project,
  readOnly,
}: ProjectChangeOffersSectionProps) {
  const { toast } = useToast()
  const [amountInput, setAmountInput] = useState('')
  const [scopeInput, setScopeInput] = useState('')
  const [deliveryDateInput, setDeliveryDateInput] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<{
    readonly code: string
    readonly message: string
    readonly title: string
  } | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const submitLockRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const pendingOffer = getPendingChangeOffer(project)
  const terms = project.currentTerms
  const isFormBlocked = readOnly || Boolean(pendingOffer)

  function clearFieldError(field: 'amount' | 'deliveryDate' | 'scope') {
    if (!fieldErrors[field] && !fieldErrors.form) {
      return
    }
    setFieldErrors(prev => {
      const next = { ...prev }
      delete next[field]
      delete next.form
      return next
    })
  }

  async function handleSubmit() {
    if (submitLockRef.current || isFormBlocked) {
      return
    }
    setSubmitError(null)
    const validated = validateChangeOfferForm({ amountInput, deliveryDateInput, scopeInput }, terms)
    if (!validated.payload) {
      setFieldErrors({ ...validated.errors })
      return
    }

    setFieldErrors({})
    submitLockRef.current = true
    setSubmitting(true)

    try {
      const created = await api.sendProjectChangeOffer(project.id, validated.payload)
      if (!mountedRef.current) {
        return
      }
      setAmountInput('')
      setScopeInput('')
      setDeliveryDateInput('')
      onChangeOfferCreated(created)
      toast({
        title: 'Penawaran Perubahan terkirim',
        variant: 'success',
        description:
          'Penawaran Perubahan telah dikirim ke portal klien. Ketentuan aktif tetap berlaku sampai klien menyetujuinya.',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && error.status === 401) {
        await onUnauthorized()
        if (!mountedRef.current) {
          return
        }
      }
      const normalized = normalizeApiError(error, 'change_offer')
      if (Object.keys(normalized.fieldErrors).length > 0) {
        setFieldErrors(normalized.fieldErrors)
      }
      setSubmitError({
        code: normalized.code,
        message: normalized.message,
        title: normalized.title,
      })
    } finally {
      submitLockRef.current = false
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  return (
    <Card padding="lg">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Scale
              aria-hidden="true"
              className="text-brand-primary size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Penawaran Perubahan (Change Offer)</CardTitle>
          </div>
          <span className="text-ink-muted font-mono text-xs tabular-nums">
            {project.changeOffers.length} riwayat
          </span>
        </div>
        <CardDescription>
          Ajukan penyesuaian harga total, ruang lingkup, atau tanggal pengiriman secara manual.
          Ketentuan aktif tetap berlaku hingga klien menyetujuinya.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        {project.revisionLimitReached && !readOnly ? (
          <RevisionLimitWarningAlert project={project} />
        ) : null}

        {pendingOffer ? (
          <Alert
            description="Hanya satu Penawaran Perubahan yang dapat menunggu keputusan klien pada satu waktu. Anda dapat mengajukan penawaran baru setelah klien menerima atau menolak penawaran yang sedang aktif."
            title="Satu Penawaran Perubahan sedang menunggu keputusan klien"
            variant="info"
          />
        ) : null}

        {!readOnly ? (
          <ChangeOfferFormPanel
            amountInput={amountInput}
            deliveryDateInput={deliveryDateInput}
            fieldErrors={fieldErrors}
            isFormBlocked={isFormBlocked}
            pendingOffer={pendingOffer}
            scopeInput={scopeInput}
            submitError={submitError}
            submitting={submitting}
            terms={terms}
            onAmountChange={value => {
              setAmountInput(value)
              clearFieldError('amount')
            }}
            onDeliveryDateChange={value => {
              setDeliveryDateInput(value)
              clearFieldError('deliveryDate')
            }}
            onDismissSubmitError={() => setSubmitError(null)}
            onReloadProject={onReloadProject}
            onScopeChange={value => {
              setScopeInput(value)
              clearFieldError('scope')
            }}
            onSubmit={() => void handleSubmit()}
          />
        ) : null}

        <ChangeOfferHistoryList changeOffers={project.changeOffers} currency={terms.currency} />
      </CardContent>
    </Card>
  )
}
