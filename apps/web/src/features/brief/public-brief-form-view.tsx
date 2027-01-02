'use client'

import type { FormEvent } from 'react'

import type { BriefDraftRevision, SavedBriefAttachmentClaim } from './brief-draft-storage'
import type { BriefFormValues } from './brief-form-helpers'
import type {
  ApiTransport,
  BriefAttachmentClaim,
  BriefQuestion,
  BriefReceipt,
  PublicService,
} from '@/lib/api'

import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Info,
  Send,
  ShieldCheck,
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

import { PublicServiceShell } from '@/components/layouts'
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  FileDropzone,
  Select,
  Skeleton,
  SkeletonCard,
  Textarea,
  TextInput,
  useToast,
} from '@/components/ui'
import { DemoMagicLinkBanner } from '@/features/demo/demo-magic-link-banner'
import { resolveSafeAppUrl } from '@/features/demo/url-safety'
import { getApiClient, isApiError, normalizeApiError } from '@/lib/api'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import {
  MAX_ATTACHMENT_COUNT,
  MAX_ATTACHMENT_SIZE_BYTES,
  resolveAttachmentContentType,
} from '@/lib/file-validation'

import { BriefReturnNotice, SavedBriefAttachmentsSection } from './brief-draft-recovery'
import {
  applyAttachmentCheckpoint,
  ATTACHMENT_CLAIM_EXPIRY_BUFFER_MS,
  checkpointBriefAttachmentClaim,
  clearBriefDraftIfRevisionMatches,
  clearBriefSubmissionIdempotencyKeyIfMatches,
  consumeReturnedFromAuth,
  createDraftInstanceId,
  loadBriefDraft,
  mergeRestoredBriefValues,
  partitionAttachmentClaims,
  replaceAttachmentClaim,
  resolveBriefSubmissionIdempotencyKey,
  saveBriefDraft,
  subscribeBriefAttachmentCheckpoints,
  subscribeBriefDraftCompletions,
  toBriefAttachmentClaims,
  validateReplacementFile,
} from './brief-draft-storage'
import {
  createInitialBriefFormValues,
  formatBudgetHint,
  formatDesignerDisplayName,
  validateBriefFormValues,
} from './brief-form-helpers'

export interface PublicBriefFormViewProps {
  readonly api?: ApiTransport
  readonly designerSlug: string
  readonly serviceSlug: string
}

type ServiceLoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'not_found' }
  | {
      readonly code: string
      readonly message: string
      readonly status: 'error'
      readonly title: string
    }
  | { readonly data: PublicService; readonly status: 'ready' }

interface CachedAttachmentClaim {
  readonly claim: BriefAttachmentClaim
  readonly contentType: string
  readonly expiresAtIso: string
  readonly expiresAtMs: number
}

interface SubmittedAttachmentRef {
  readonly file?: File
  readonly fileId: string
  readonly source: 'fresh' | 'saved'
}

const EXPIRED_ATTACHMENTS_ERROR =
  'Beberapa lampiran tersimpan sudah kedaluwarsa. Unggah ulang atau hapus lampiran yang kedaluwarsa tanpa mengganti lampiran valid lainnya.'

const ATTACHMENT_INDEX_PATTERN = /(?:^|[/.])attachments[[./](\d+)\]?/i

function shouldClearSubmissionIdempotencyKey(error: unknown): boolean {
  if (!isApiError(error) || error.isNetworkError) {
    return false
  }
  return (
    error.code === 'idempotency_key_conflict' ||
    error.code === 'invalid_idempotency_key' ||
    error.status === 400 ||
    error.status === 404 ||
    error.status === 409 ||
    error.status === 422
  )
}

function addMatchingFileIds(
  text: string,
  submittedAttachments: readonly SubmittedAttachmentRef[],
  target: Set<string>,
) {
  for (const candidate of submittedAttachments) {
    if (text.includes(candidate.fileId)) {
      target.add(candidate.fileId)
    }
  }
}

function extractRejectedAttachmentIds(
  error: unknown,
  submittedAttachments: readonly SubmittedAttachmentRef[],
): ReadonlySet<string> {
  const rejected = new Set<string>()
  if (!isApiError(error) || submittedAttachments.length === 0) {
    return rejected
  }
  for (const fieldError of error.errors) {
    const indexMatch = ATTACHMENT_INDEX_PATTERN.exec(fieldError.pointer)
    const idx = indexMatch ? Number.parseInt(indexMatch[1] ?? '', 10) : -1
    const matched = idx >= 0 ? submittedAttachments[idx] : undefined
    if (matched) {
      rejected.add(matched.fileId)
    }
    addMatchingFileIds(fieldError.pointer, submittedAttachments, rejected)
    addMatchingFileIds(fieldError.message, submittedAttachments, rejected)
  }
  if (error.detail) {
    addMatchingFileIds(error.detail, submittedAttachments, rejected)
  }
  return rejected
}

const INTAKE_CLOSED_CODES = new Set([
  'intake_closed',
  'service_intake_closed',
  'workspace_intake_closed',
])

function BriefServiceAside({ service }: { readonly service: PublicService }) {
  const currency = service.startingPrice.currency

  return (
    <Card className="space-y-4" padding="lg" variant="elevated">
      <div className="space-y-1">
        <p className="text-ink-muted text-xs font-medium tracking-wide uppercase">
          Ringkasan layanan
        </p>
        <p className="text-ink-primary text-base font-semibold tracking-tight">{service.title}</p>
        <p className="text-ink-primary text-xl font-semibold tracking-tight tabular-nums">
          Mulai {formatMoneyAmount(service.startingPrice.amount, currency)}
        </p>
      </div>

      <dl className="border-border-subtle space-y-2.5 border-y py-3.5 text-sm">
        <div className="flex items-center justify-between gap-2">
          <dt className="text-ink-secondary flex items-center gap-1.5">
            <Clock aria-hidden="true" className="text-ink-muted size-4 shrink-0" />
            <span>Estimasi</span>
          </dt>
          <dd className="text-ink-primary font-semibold tabular-nums">
            {service.estimatedTurnaroundDays} hari kerja
          </dd>
        </div>

        <div className="flex items-center justify-between gap-2">
          <dt className="text-ink-secondary flex items-center gap-1.5">
            <ShieldCheck aria-hidden="true" className="text-ink-muted size-4 shrink-0" />
            <span>Revisi termasuk</span>
          </dt>
          <dd className="text-ink-primary font-semibold tabular-nums">
            {service.policySummary.includedRevisions} kali
          </dd>
        </div>

        <div className="flex items-center justify-between gap-2">
          <dt className="text-ink-secondary">Mata uang</dt>
          <dd className="text-ink-primary font-mono text-xs font-semibold">{currency}</dd>
        </div>
      </dl>

      <div className="bg-surface-subtle/70 border-border-subtle space-y-1.5 rounded-xl border p-3.5 text-xs">
        <p className="text-ink-primary flex items-center gap-1.5 font-semibold">
          <Info aria-hidden="true" className="text-brand-primary size-3.5 shrink-0" />
          <span>Alur setelah kirim brief</span>
        </p>
        <ol className="text-ink-secondary list-decimal space-y-1 ps-4 leading-relaxed">
          <li>Brief dicatat sebagai permintaan (belum mengonfirmasi pemesanan).</li>
          <li>Anda menerima tautan verifikasi sekali pakai (15 menit) lewat email.</li>
          <li>Desainer meninjau brief lalu mengirim Proposal resmi untuk Anda setujui.</li>
        </ol>
      </div>
    </Card>
  )
}

function getClosedBannerDescription(
  service: PublicService,
  intakeClosedDuringSubmit: boolean,
): string {
  if (intakeClosedDuringSubmit) {
    return 'Desainer baru saja menutup penerimaan permintaan saat Anda mengisi formulir. Pengiriman dinonaktifkan untuk sementara waktu.'
  }
  if (!service.workspaceIntakeOpen) {
    return 'Desainer sedang menutup penerimaan permintaan baru di seluruh ruang kerjanya.'
  }
  return 'Layanan ini sedang tidak menerima permintaan baru sementara waktu.'
}

function shouldClearUploadClaims(error: unknown): boolean {
  return (
    isApiError(error) &&
    (error.code === 'brief_upload_claim_expired' || error.code === 'brief_upload_claim_invalid')
  )
}

function isIntakeClosedError(error: unknown): boolean {
  return (
    isApiError(error) &&
    error.code !== 'idempotency_key_conflict' &&
    (error.status === 409 || INTAKE_CLOSED_CODES.has(error.code))
  )
}

function CustomBriefQuestionField({
  disabled,
  error,
  index,
  onChange,
  question,
  value,
}: {
  readonly disabled: boolean
  readonly error?: string
  readonly index: number
  readonly question: BriefQuestion
  readonly value: string
  readonly onChange: (value: string) => void
}) {
  const fieldId = `brief-question-${question.key}`
  const label = `${index + 1}. ${question.prompt}`

  if (question.type === 'single_choice') {
    return (
      <Select
        disabled={disabled}
        error={error}
        id={fieldId}
        label={label}
        name={`answers.${question.key}`}
        options={question.options.map(option => ({ label: option, value: option }))}
        placeholder="Pilih salah satu jawaban"
        required={question.required}
        value={value || null}
        onValueChange={nextValue => onChange(nextValue ?? '')}
      />
    )
  }

  if (question.type === 'long_text') {
    return (
      <Textarea
        disabled={disabled}
        error={error}
        id={fieldId}
        label={label}
        name={`answers.${question.key}`}
        placeholder="Tuliskan detail jawaban Anda di sini"
        required={question.required}
        rows={3}
        value={value}
        onChange={event => onChange(event.target.value)}
      />
    )
  }

  return (
    <TextInput
      disabled={disabled}
      error={error}
      id={fieldId}
      label={label}
      name={`answers.${question.key}`}
      placeholder="Jawaban singkat Anda"
      required={question.required}
      value={value}
      onChange={event => onChange(event.target.value)}
    />
  )
}

function BriefSubmissionConfirmation({
  clientEmail,
  designerSlug,
  receipt,
  service,
}: {
  readonly clientEmail: string
  readonly designerSlug: string
  readonly receipt: BriefReceipt
  readonly service: PublicService
}) {
  const safeCommissionUrl =
    resolveSafeAppUrl(receipt.commissionUrl) ?? `/commissions/${receipt.commissionId}`

  return (
    <div className="space-y-6">
      <Card padding="lg" variant="elevated">
        <div className="space-y-5">
          <div className="flex items-start gap-3">
            <div className="bg-feedback-success-bg text-feedback-success-icon border-feedback-success-border mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full border">
              <CheckCircle2 aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 className="text-ink-primary text-lg font-semibold tracking-tight text-balance">
                Brief Anda telah diterima
              </h2>
              <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
                Permintaan untuk <strong className="text-ink-primary">{service.title}</strong> sudah
                dicatat dan akan ditinjau oleh desainer.
              </p>
            </div>
          </div>

          <Alert
            description="Mengirim brief belum mengonfirmasi pemesanan dan belum mengunci jadwal pengerjaan. Pemesanan baru resmi setelah desainer mengirim Proposal dan Anda menyetujuinya."
            title="Belum menjadi pemesanan resmi"
            variant="info"
          />

          <dl className="border-border-subtle bg-surface-subtle/50 grid grid-cols-1 gap-3 rounded-xl border p-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-ink-muted text-xs">ID Referensi Komisi</dt>
              <dd className="text-ink-primary mt-0.5 font-mono text-xs break-all">
                {receipt.commissionId}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted text-xs">Email Verifikasi</dt>
              <dd className="text-ink-primary mt-0.5 break-all">{clientEmail}</dd>
            </div>
          </dl>

          {receipt.demoVerificationUrl ? (
            <DemoMagicLinkBanner url={receipt.demoVerificationUrl} />
          ) : (
            <p className="text-ink-secondary text-sm leading-relaxed text-pretty">
              Periksa kotak masuk dan folder spam untuk tautan verifikasi sekali pakai. Jika email
              belum tiba, buka halaman portal komisi di bawah dan minta tautan baru.
            </p>
          )}

          <div className="border-border-subtle flex flex-wrap items-center gap-3 border-t pt-4">
            <Link
              className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
              href={safeCommissionUrl}
            >
              <span>Buka halaman portal komisi</span>
              <ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            </Link>

            <Link
              className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center rounded-lg border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
              href={`/designers/${designerSlug}/services/${service.slug}`}
            >
              Kembali ke detail layanan
            </Link>
          </div>
        </div>
      </Card>
    </div>
  )
}

function BriefLoadFallbackView({
  designerSlug,
  displayName,
  loadState,
  onRetry,
}: {
  readonly designerSlug: string
  readonly displayName: string
  readonly loadState: Exclude<ServiceLoadState, { readonly status: 'ready' }>
  readonly onRetry: () => void
}) {
  if (loadState.status === 'loading') {
    return (
      <PublicServiceShell
        designerHandle={designerSlug}
        designerName={displayName}
        footerMeta={null}
      >
        <div className="space-y-6">
          <Skeleton className="h-5 w-48" />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-8">
              <SkeletonCard />
              <SkeletonCard />
            </div>
            <div className="lg:col-span-4">
              <SkeletonCard />
            </div>
          </div>
        </div>
      </PublicServiceShell>
    )
  }

  if (loadState.status === 'not_found') {
    return (
      <PublicServiceShell
        designerHandle={designerSlug}
        designerName={displayName}
        footerMeta={null}
      >
        <EmptyState
          description="Layanan yang Anda tuju tidak ditemukan atau sudah diarsipkan oleh desainer."
          icon={<FileText aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.75} />}
          title="Layanan tidak ditemukan"
          action={
            <Link
              className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center rounded-lg px-4 py-2 text-sm font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
              href={`/designers/${designerSlug}`}
            >
              Lihat katalog desainer
            </Link>
          }
        />
      </PublicServiceShell>
    )
  }

  return (
    <PublicServiceShell designerHandle={designerSlug} designerName={displayName} footerMeta={null}>
      <ErrorState
        description={loadState.message}
        errorCode={loadState.code}
        title={loadState.title}
        onRetry={onRetry}
      />
    </PublicServiceShell>
  )
}

function BriefCustomQuestionsCard({
  answers,
  disabled,
  fieldErrors,
  onChangeAnswer,
  questions,
}: {
  readonly answers: Readonly<Record<string, string>>
  readonly disabled: boolean
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly questions: readonly BriefQuestion[]
  readonly onChangeAnswer: (questionKey: string, value: string) => void
}) {
  if (questions.length === 0) {
    return null
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pertanyaan Khusus Layanan</CardTitle>
        <CardDescription>
          Pertanyaan tambahan dari desainer untuk memperjelas cakupan layanan ini.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {questions.map((question, index) => (
          <CustomBriefQuestionField
            key={question.key}
            disabled={disabled}
            error={fieldErrors[`answers.${question.key}`]}
            index={index}
            question={question}
            value={answers[question.key] ?? ''}
            onChange={nextValue => onChangeAnswer(question.key, nextValue)}
          />
        ))}
      </CardContent>
    </Card>
  )
}

function BriefSubmitBar({
  effectiveIntakeOpen,
  submitting,
  uploadProgressLabel,
}: {
  readonly effectiveIntakeOpen: boolean
  readonly submitting: boolean
  readonly uploadProgressLabel: string | null
}) {
  return (
    <div className="border-border-subtle bg-surface-card flex flex-col gap-3 rounded-2xl border p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-0.5">
        <p className="text-ink-primary text-sm font-medium">
          {uploadProgressLabel ?? 'Siap mengirim brief Anda?'}
        </p>
        <p className="text-ink-muted text-xs text-pretty">
          Mengirim brief tidak langsung mengonfirmasi pemesanan atau mengenakan biaya.
        </p>
      </div>

      <Button
        className="shrink-0"
        disabled={!effectiveIntakeOpen}
        leftIcon={<Send aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />}
        loading={submitting}
        type="submit"
      >
        {effectiveIntakeOpen ? 'Kirim brief' : 'Penerimaan sedang ditutup'}
      </Button>
    </div>
  )
}

export function PublicBriefFormView({ api, designerSlug, serviceSlug }: PublicBriefFormViewProps) {
  const client = api ?? getApiClient()
  const { toast } = useToast()

  const [loadState, setLoadState] = useState<ServiceLoadState>({ status: 'loading' })
  const [reloadCount, setReloadCount] = useState(0)
  const [values, setValues] = useState<BriefFormValues>(() => createInitialBriefFormValues([]))
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [savedAttachments, setSavedAttachments] = useState<readonly SavedBriefAttachmentClaim[]>([])
  const [returnedFromAuth, setReturnedFromAuth] = useState(false)
  const [replacingFileIds, setReplacingFileIds] = useState<ReadonlySet<string>>(() => new Set())
  const [expiredFocusSeq, setExpiredFocusSeq] = useState(0)
  const [draftHydrated, setDraftHydrated] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<{
    readonly code: string
    readonly message: string
    readonly title: string
  } | null>(null)
  const [intakeClosedDuringSubmit, setIntakeClosedDuringSubmit] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [uploadProgressLabel, setUploadProgressLabel] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<BriefReceipt | null>(null)

  const formRef = useRef<HTMLFormElement>(null)
  const firstExpiredInputRef = useRef<HTMLInputElement>(null)
  const mountedRef = useRef(true)
  const mountIdRef = useRef(createDraftInstanceId())
  const draftHydratedRef = useRef(false)
  const submittedRef = useRef(false)
  const submitLockRef = useRef(false)
  const valuesRef = useRef<BriefFormValues>(values)
  const savedAttachmentsRef = useRef<readonly SavedBriefAttachmentClaim[]>([])
  const replacingIdsRef = useRef<Set<string>>(new Set())
  const uploadedClaimsRef = useRef<Map<File, CachedAttachmentClaim>>(new Map())
  const draftRevisionRef = useRef<BriefDraftRevision>({
    contentRevision: 0,
    draftInstanceId: createDraftInstanceId(),
  })

  function bumpContentRevision() {
    draftRevisionRef.current = {
      ...draftRevisionRef.current,
      contentRevision: draftRevisionRef.current.contentRevision + 1,
    }
  }

  function updateValues(updater: (prev: BriefFormValues) => BriefFormValues) {
    const next = updater(valuesRef.current)
    valuesRef.current = next
    setValues(next)
  }

  function updateSavedAttachments(
    updater: (prev: readonly SavedBriefAttachmentClaim[]) => readonly SavedBriefAttachmentClaim[],
  ) {
    const next = updater(savedAttachmentsRef.current)
    savedAttachmentsRef.current = next
    setSavedAttachments(next)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    return subscribeBriefAttachmentCheckpoints(designerSlug, serviceSlug, event => {
      if (!mountedRef.current || !draftHydratedRef.current || submittedRef.current) {
        return
      }
      if (event.sourceId && event.sourceId === mountIdRef.current) {
        return
      }
      if (
        event.revision.draftInstanceId !== draftRevisionRef.current.draftInstanceId ||
        event.revision.contentRevision !== draftRevisionRef.current.contentRevision
      ) {
        return
      }
      updateSavedAttachments(prev =>
        applyAttachmentCheckpoint(prev, event.claim, event.replacedFileId),
      )
    })
  }, [designerSlug, serviceSlug])

  useEffect(() => {
    return subscribeBriefDraftCompletions(designerSlug, serviceSlug, event => {
      if (!mountedRef.current || !draftHydratedRef.current || submittedRef.current) {
        return
      }
      if (event.sourceId && event.sourceId === mountIdRef.current) {
        return
      }
      if (
        event.revision.draftInstanceId !== draftRevisionRef.current.draftInstanceId ||
        event.revision.contentRevision !== draftRevisionRef.current.contentRevision
      ) {
        return
      }
      submittedRef.current = true
      uploadedClaimsRef.current.clear()
      updateSavedAttachments(() => [])
      setSelectedFiles([])
      setFieldErrors({})
      setSubmitError(null)
      setReturnedFromAuth(false)
      setReceipt(event.receipt)
    })
  }, [designerSlug, serviceSlug])

  useEffect(() => {
    if (expiredFocusSeq > 0) {
      firstExpiredInputRef.current?.focus()
    }
  }, [expiredFocusSeq])

  useEffect(() => {
    let cancelled = false

    async function fetchService() {
      try {
        const data = await client.getPublicService(designerSlug, serviceSlug)
        if (cancelled) {
          return
        }
        const restoredDraft = loadBriefDraft(designerSlug, serviceSlug)
        draftRevisionRef.current = {
          contentRevision: restoredDraft?.contentRevision ?? (restoredDraft ? 1 : 0),
          draftInstanceId: restoredDraft?.draftInstanceId ?? createDraftInstanceId(),
        }
        const restoredValues = mergeRestoredBriefValues(
          data.briefQuestions,
          restoredDraft?.values ?? null,
        )
        valuesRef.current = restoredValues
        setValues(restoredValues)
        const restoredAttachments = restoredDraft?.attachments ?? []
        savedAttachmentsRef.current = restoredAttachments
        setSavedAttachments(restoredAttachments)
        if (consumeReturnedFromAuth(designerSlug, serviceSlug)) {
          setReturnedFromAuth(true)
        }
        draftHydratedRef.current = true
        setDraftHydrated(true)
        setLoadState({ data, status: 'ready' })
        setIntakeClosedDuringSubmit(false)
      } catch (error) {
        if (cancelled) {
          return
        }
        if (isApiError(error) && error.status === 404) {
          setLoadState({ status: 'not_found' })
          return
        }
        const normalized = normalizeApiError(error, 'brief')
        setLoadState({
          code: normalized.code,
          message: normalized.message,
          status: 'error',
          title: normalized.title,
        })
      }
    }

    void fetchService()
    return () => {
      cancelled = true
    }
  }, [client, designerSlug, reloadCount, serviceSlug])

  useEffect(() => {
    if (!draftHydrated || receipt || submittedRef.current) {
      return
    }
    saveBriefDraft(designerSlug, serviceSlug, values, savedAttachments, draftRevisionRef.current)
  }, [designerSlug, draftHydrated, receipt, savedAttachments, serviceSlug, values])

  const displayName = formatDesignerDisplayName(designerSlug)

  if (loadState.status !== 'ready') {
    return (
      <BriefLoadFallbackView
        designerSlug={designerSlug}
        displayName={displayName}
        loadState={loadState}
        onRetry={() => {
          setLoadState({ status: 'loading' })
          setReloadCount(count => count + 1)
        }}
      />
    )
  }

  const service = loadState.data
  const effectiveIntakeOpen =
    service.workspaceIntakeOpen && service.serviceIntakeOpen && !intakeClosedDuringSubmit
  const currency = service.startingPrice.currency

  function focusFirstInvalidField(errors: Readonly<Record<string, string>>) {
    const firstKey = Object.keys(errors)[0]
    if (!firstKey || !formRef.current) {
      return
    }
    const selectorMap: Readonly<Record<string, string>> = {
      'budget.amount': 'input[name="budgetAmount"]',
      clientEmail: 'input[name="clientEmail"]',
      clientName: 'input[name="clientName"]',
      description: 'textarea[name="description"]',
      preferredDeadline: 'input[name="preferredDeadline"]',
    }
    const selector = selectorMap[firstKey] ?? `[name="${firstKey}"]`
    const target = formRef.current.querySelector<HTMLElement>(selector)
    target?.focus()
  }

  function updateField<K extends keyof Omit<BriefFormValues, 'answers'>>(
    key: K,
    nextValue: BriefFormValues[K],
  ) {
    if (submittedRef.current) {
      return
    }
    bumpContentRevision()
    updateValues(prev => ({ ...prev, [key]: nextValue }))
    const errorKey = key === 'budgetInput' ? 'budget.amount' : key
    if (fieldErrors[errorKey]) {
      setFieldErrors(prev => {
        const next = { ...prev }
        delete next[errorKey]
        return next
      })
    }
  }

  function updateAnswer(questionKey: string, nextValue: string) {
    if (submittedRef.current) {
      return
    }
    bumpContentRevision()
    updateValues(prev => ({
      ...prev,
      answers: { ...prev.answers, [questionKey]: nextValue },
    }))
    const errorKey = `answers.${questionKey}`
    if (fieldErrors[errorKey]) {
      setFieldErrors(prev => {
        const next = { ...prev }
        delete next[errorKey]
        return next
      })
    }
  }

  async function uploadBriefFile(
    file: File,
    contentType: NonNullable<ReturnType<typeof resolveAttachmentContentType>>,
  ) {
    const reservation = await client.createBriefUpload(designerSlug, serviceSlug, {
      contentType,
      fileName: file.name,
      sizeBytes: file.size,
    })
    const normalizedFileType = file.type.trim().toLowerCase()
    const uploadBody =
      normalizedFileType === contentType ? file : file.slice(0, file.size, contentType)
    await client.uploadFileToPresignedUrl(reservation.upload, uploadBody)
    return reservation
  }

  async function reserveAndUploadReference(
    file: File,
    index: number,
    submissionRevision: BriefDraftRevision,
  ): Promise<CachedAttachmentClaim> {
    const contentType = resolveAttachmentContentType(file)
    if (!contentType) {
      throw new Error(`Format lampiran "${file.name}" tidak didukung.`)
    }

    if (mountedRef.current) {
      setUploadProgressLabel(`Mengunggah referensi ${index + 1} dari ${selectedFiles.length}…`)
    }

    const reservation = await uploadBriefFile(file, contentType)
    const claim: BriefAttachmentClaim = {
      claimToken: reservation.claimToken,
      fileId: reservation.upload.fileId,
    }
    const parsedExpiry = Date.parse(reservation.claimExpiresAt)
    const expiresAtMs = Number.isNaN(parsedExpiry) ? Date.now() + 10 * 60 * 1000 : parsedExpiry
    const entry: CachedAttachmentClaim = {
      claim,
      contentType,
      expiresAtIso: reservation.claimExpiresAt,
      expiresAtMs,
    }
    const previousFileId = uploadedClaimsRef.current.get(file)?.claim.fileId
    uploadedClaimsRef.current.set(file, entry)
    checkpointBriefAttachmentClaim(
      designerSlug,
      serviceSlug,
      {
        claimExpiresAt: entry.expiresAtIso,
        claimToken: entry.claim.claimToken,
        contentType: entry.contentType,
        fileId: entry.claim.fileId,
        fileName: file.name,
        sizeBytes: file.size,
      },
      submissionRevision,
      {
        ...(previousFileId ? { replacedFileId: previousFileId } : {}),
        sourceId: mountIdRef.current,
      },
    )
    return entry
  }

  async function uploadSelectedReferences(
    submissionRevision: BriefDraftRevision,
  ): Promise<readonly { readonly claim: BriefAttachmentClaim; readonly file: File }[]> {
    const entries: {
      readonly entry: CachedAttachmentClaim
      readonly file: File
      readonly index: number
    }[] = []

    for (let index = 0; index < selectedFiles.length; index += 1) {
      const file = selectedFiles[index]
      if (!file) {
        continue
      }

      const cached = uploadedClaimsRef.current.get(file)
      if (cached && cached.expiresAtMs - ATTACHMENT_CLAIM_EXPIRY_BUFFER_MS > Date.now()) {
        entries.push({ entry: cached, file, index })
        continue
      }

      const fresh = await reserveAndUploadReference(file, index, submissionRevision)
      entries.push({ entry: fresh, file, index })
    }

    const uploads: { readonly claim: BriefAttachmentClaim; readonly file: File }[] = []
    for (const item of entries) {
      if (item.entry.expiresAtMs - ATTACHMENT_CLAIM_EXPIRY_BUFFER_MS <= Date.now()) {
        const refreshed = await reserveAndUploadReference(item.file, item.index, submissionRevision)
        uploads.push({ claim: refreshed.claim, file: item.file })
      } else {
        uploads.push({ claim: item.entry.claim, file: item.file })
      }
    }

    return uploads
  }

  async function replaceExpiredSavedAttachment(targetFileId: string, file: File): Promise<void> {
    if (replacingIdsRef.current.has(targetFileId)) {
      return
    }
    const validation = validateReplacementFile(file)
    if (!validation.contentType) {
      setFieldErrors(prev => ({
        ...prev,
        attachments: validation.error ?? 'Lampiran tidak valid.',
      }))
      return
    }
    const { contentType } = validation

    replacingIdsRef.current.add(targetFileId)
    setReplacingFileIds(new Set(replacingIdsRef.current))
    setFieldErrors(prev => {
      const next = { ...prev }
      delete next.attachments
      return next
    })
    try {
      const reservation = await uploadBriefFile(file, contentType)

      if (!mountedRef.current) {
        return
      }
      const targetExists = savedAttachmentsRef.current.some(item => item.fileId === targetFileId)
      if (!targetExists) {
        setSubmitError({
          code: 'attachment_target_missing',
          title: 'Lampiran asal tidak ditemukan',
          message:
            'Lampiran asal sudah berubah atau dihapus sebelum unggahan pengganti selesai, jadi penggantian tidak diterapkan.',
        })
        return
      }

      const replacement: SavedBriefAttachmentClaim = {
        claimExpiresAt: reservation.claimExpiresAt,
        claimToken: reservation.claimToken,
        contentType,
        fileId: reservation.upload.fileId,
        fileName: file.name,
        sizeBytes: file.size,
      }
      if (!mountedRef.current || submittedRef.current) {
        return
      }
      bumpContentRevision()
      updateSavedAttachments(prev => replaceAttachmentClaim(prev, targetFileId, replacement))
      saveBriefDraft(
        designerSlug,
        serviceSlug,
        valuesRef.current,
        savedAttachmentsRef.current,
        draftRevisionRef.current,
      )
      toast({
        description: `Lampiran ${file.name} diperbarui tanpa mengganti lampiran valid lainnya.`,
        title: 'Lampiran diperbarui',
        variant: 'success',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      const normalized = normalizeApiError(error, 'upload')
      setSubmitError({
        code: normalized.code,
        message: normalized.message,
        title: normalized.title,
      })
    } finally {
      replacingIdsRef.current.delete(targetFileId)
      if (mountedRef.current) {
        setReplacingFileIds(new Set(replacingIdsRef.current))
      }
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!effectiveIntakeOpen || submitLockRef.current || submittedRef.current) {
      return
    }

    setSubmitError(null)
    const { expired: expiredSaved } = partitionAttachmentClaims(savedAttachmentsRef.current)
    if (expiredSaved.length > 0) {
      setFieldErrors(prev => ({
        ...prev,
        attachments: EXPIRED_ATTACHMENTS_ERROR,
      }))
      setExpiredFocusSeq(prev => prev + 1)
      return
    }

    const validated = validateBriefFormValues(values, service.briefQuestions, currency)
    if (!validated.submission) {
      setFieldErrors({ ...validated.errors })
      focusFirstInvalidField(validated.errors)
      return
    }

    setFieldErrors({})
    submitLockRef.current = true
    setSubmitting(true)

    const submissionRevision: BriefDraftRevision = { ...draftRevisionRef.current }
    saveBriefDraft(
      designerSlug,
      serviceSlug,
      values,
      savedAttachmentsRef.current,
      submissionRevision,
    )

    let submittedAttachments: readonly SubmittedAttachmentRef[] = []
    let activeSubmissionKey: {
      readonly idempotencyKey: string
      readonly payloadKey: string
    } | null = null

    try {
      const freshUploads = await uploadSelectedReferences(submissionRevision)
      if (!mountedRef.current || submittedRef.current) {
        return
      }

      const { expired: expiredAfterUpload, valid: validAfterUpload } = partitionAttachmentClaims(
        savedAttachmentsRef.current,
      )
      if (expiredAfterUpload.length > 0) {
        persistUploadedClaimsOnInterrupt()
        setFieldErrors(prev => ({
          ...prev,
          attachments: EXPIRED_ATTACHMENTS_ERROR,
        }))
        setExpiredFocusSeq(prev => prev + 1)
        return
      }

      submittedAttachments = [
        ...validAfterUpload.map(
          item => ({ fileId: item.fileId, source: 'saved' }) satisfies SubmittedAttachmentRef,
        ),
        ...freshUploads.map(
          item =>
            ({
              file: item.file,
              fileId: item.claim.fileId,
              source: 'fresh',
            }) satisfies SubmittedAttachmentRef,
        ),
      ]

      const attachmentClaims: BriefAttachmentClaim[] = [
        ...toBriefAttachmentClaims(validAfterUpload),
        ...freshUploads.map(item => item.claim),
      ]

      setUploadProgressLabel('Mengirim brief ke desainer…')
      const finalSubmission = validateBriefFormValues(
        values,
        service.briefQuestions,
        currency,
        attachmentClaims,
      ).submission
      if (!finalSubmission) {
        return
      }

      activeSubmissionKey = resolveBriefSubmissionIdempotencyKey(
        designerSlug,
        serviceSlug,
        finalSubmission,
      )
      const createdReceipt = await client.submitBrief(designerSlug, serviceSlug, finalSubmission, {
        idempotencyKey: activeSubmissionKey.idempotencyKey,
      })
      clearBriefSubmissionIdempotencyKeyIfMatches(
        designerSlug,
        serviceSlug,
        activeSubmissionKey.idempotencyKey,
        activeSubmissionKey.payloadKey,
      )
      // Clear durable draft storage even if the view unmounted while submitBrief was pending,
      // but only when the stored draft still matches this submission's revision.
      clearBriefDraftIfRevisionMatches(designerSlug, serviceSlug, submissionRevision, {
        receipt: createdReceipt,
        sourceId: mountIdRef.current,
      })
      if (!mountedRef.current) {
        return
      }

      submittedRef.current = true
      uploadedClaimsRef.current.clear()
      updateSavedAttachments(() => [])
      setSelectedFiles([])
      setReturnedFromAuth(false)
      setReceipt(createdReceipt)
      toast({
        description: 'Brief berhasil dikirim. Periksa email Anda untuk tautan verifikasi portal.',
        title: 'Brief diterima',
        variant: 'success',
      })
    } catch (error) {
      if (activeSubmissionKey && shouldClearSubmissionIdempotencyKey(error)) {
        clearBriefSubmissionIdempotencyKeyIfMatches(
          designerSlug,
          serviceSlug,
          activeSubmissionKey.idempotencyKey,
          activeSubmissionKey.payloadKey,
        )
      }
      if (!mountedRef.current) {
        return
      }
      handleBriefSubmitError(error, submittedAttachments)
    } finally {
      submitLockRef.current = false
      if (mountedRef.current) {
        setSubmitting(false)
        setUploadProgressLabel(null)
      }
    }
  }

  function persistUploadedClaimsOnInterrupt() {
    if (uploadedClaimsRef.current.size === 0) {
      return
    }
    const promoted: SavedBriefAttachmentClaim[] = []
    const promotedFiles = new Set<File>()
    const now = Date.now()
    for (const [file, entry] of uploadedClaimsRef.current.entries()) {
      if (entry.expiresAtMs - ATTACHMENT_CLAIM_EXPIRY_BUFFER_MS > now) {
        promoted.push({
          claimExpiresAt: entry.expiresAtIso,
          claimToken: entry.claim.claimToken,
          contentType: entry.contentType,
          fileId: entry.claim.fileId,
          fileName: file.name,
          sizeBytes: file.size,
        })
        promotedFiles.add(file)
      }
    }
    if (promoted.length === 0) {
      return
    }
    updateSavedAttachments(prev => {
      const existingIds = new Set(prev.map(item => item.fileId))
      const additions = promoted.filter(item => !existingIds.has(item.fileId))
      return additions.length > 0 ? [...prev, ...additions] : prev
    })
    setSelectedFiles(prev => prev.filter(file => !promotedFiles.has(file)))
    for (const file of promotedFiles) {
      uploadedClaimsRef.current.delete(file)
    }
  }

  function invalidateRejectedClaims(
    error: unknown,
    submittedAttachments: readonly SubmittedAttachmentRef[],
  ): boolean {
    const identifiedIds = extractRejectedAttachmentIds(error, submittedAttachments)
    const hasSpecificTargets = identifiedIds.size > 0
    const rejectedIds = hasSpecificTargets
      ? identifiedIds
      : new Set(submittedAttachments.map(item => item.fileId))

    if (!hasSpecificTargets) {
      uploadedClaimsRef.current.clear()
    } else {
      for (const item of submittedAttachments) {
        if (item.source === 'fresh' && item.file && rejectedIds.has(item.fileId)) {
          uploadedClaimsRef.current.delete(item.file)
        }
      }
      persistUploadedClaimsOnInterrupt()
    }
    saveBriefDraft(
      designerSlug,
      serviceSlug,
      values,
      savedAttachmentsRef.current,
      draftRevisionRef.current,
    )

    const rejectedSavedIds = new Set(
      submittedAttachments
        .filter(item => item.source === 'saved' && rejectedIds.has(item.fileId))
        .map(item => item.fileId),
    )
    if (rejectedSavedIds.size === 0) {
      return false
    }

    const expiredIso = new Date(0).toISOString()
    updateSavedAttachments(prev =>
      prev.map(item =>
        rejectedSavedIds.has(item.fileId) ? { ...item, claimExpiresAt: expiredIso } : item,
      ),
    )
    return true
  }

  function handleBriefSubmitError(
    error: unknown,
    submittedAttachments: readonly SubmittedAttachmentRef[],
  ) {
    const normalized = normalizeApiError(error, 'brief')
    if (isIntakeClosedError(error)) {
      setIntakeClosedDuringSubmit(true)
    }
    let invalidatedSavedClaims = false
    if (shouldClearUploadClaims(error)) {
      invalidatedSavedClaims = invalidateRejectedClaims(error, submittedAttachments)
    } else {
      persistUploadedClaimsOnInterrupt()
    }
    const nextFieldErrors = invalidatedSavedClaims
      ? {
          ...normalized.fieldErrors,
          attachments: normalized.fieldErrors.attachments ?? EXPIRED_ATTACHMENTS_ERROR,
        }
      : normalized.fieldErrors
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors)
      if (
        invalidatedSavedClaims &&
        !Object.keys(normalized.fieldErrors).some(k => k !== 'attachments')
      ) {
        setExpiredFocusSeq(prev => prev + 1)
      } else {
        focusFirstInvalidField(nextFieldErrors)
      }
    }
    setSubmitError({
      code: normalized.code,
      message: normalized.message,
      title: normalized.title,
    })
  }

  const closedBanner = !effectiveIntakeOpen ? (
    <Alert
      description={getClosedBannerDescription(service, intakeClosedDuringSubmit)}
      title="Penerimaan brief untuk layanan ini sedang ditutup"
      variant="warning"
    />
  ) : undefined

  const aside = <BriefServiceAside service={service} />
  const briefPath = `/designers/${designerSlug}/services/${service.slug}/brief`
  const authReturnHref = `/auth?returnTo=${encodeURIComponent(briefPath)}`
  const { expired: expiredSavedAttachments, valid: validSavedAttachments } =
    partitionAttachmentClaims(savedAttachments)
  const remainingDropzoneSlots = Math.max(0, MAX_ATTACHMENT_COUNT - savedAttachments.length)

  return (
    <PublicServiceShell
      aside={aside}
      banner={closedBanner}
      designerHandle={designerSlug}
      designerName={displayName}
      footerMeta={`Mata uang layanan: ${currency}`}
      intakeOpen={effectiveIntakeOpen}
      subtitle="Ceritakan kebutuhan proyek Anda secara singkat. Anda tidak perlu membuat akun untuk mengajukan brief."
      title={`Ajukan brief untuk ${service.title}`}
      headerActions={
        <div className="flex flex-wrap items-center gap-2">
          <Link
            className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-9 items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
            href={authReturnHref}
          >
            Masuk akun
          </Link>
          <Link
            className="border-border-strong bg-surface-card text-ink-primary hover:bg-surface-subtle focus-visible:outline-ring-focus inline-flex min-h-9 items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
            href="/demo"
          >
            Peluncur Demo
          </Link>
        </div>
      }
    >
      <div className="space-y-6">
        <div>
          <Link
            className="text-ink-secondary hover:text-ink-primary focus-visible:outline-ring-focus inline-flex items-center gap-1.5 rounded-xs text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
            href={`/designers/${designerSlug}/services/${service.slug}`}
          >
            <ArrowLeft aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <span>Kembali ke detail layanan</span>
          </Link>
        </div>

        {receipt ? (
          <BriefSubmissionConfirmation
            clientEmail={values.clientEmail.trim()}
            designerSlug={designerSlug}
            receipt={receipt}
            service={service}
          />
        ) : (
          <form ref={formRef} noValidate className="space-y-6" onSubmit={e => void handleSubmit(e)}>
            {returnedFromAuth ? (
              <BriefReturnNotice
                expiredCount={expiredSavedAttachments.length}
                validCount={validSavedAttachments.length}
              />
            ) : null}

            <Alert
              description="Mengirim brief belum mengonfirmasi pemesanan dan belum mengunci jadwal kerja desainer. Kesepakatan baru berlaku setelah Anda menerima Proposal resmi."
              title="Mengirim brief belum mengonfirmasi pemesanan"
              variant="info"
            />

            {submitError ? (
              <Alert
                description={submitError.message}
                title={submitError.title}
                variant="danger"
                onDismiss={() => setSubmitError(null)}
              />
            ) : null}

            <Card>
              <CardHeader>
                <CardTitle>Identitas Kontak</CardTitle>
                <CardDescription>
                  Email ini digunakan untuk mengirim tautan verifikasi portal komisi privat Anda.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextInput
                  required
                  autoComplete="name"
                  disabled={!effectiveIntakeOpen || submitting}
                  error={fieldErrors.clientName}
                  label="Nama lengkap"
                  name="clientName"
                  placeholder="Contoh: Dina Maharani"
                  value={values.clientName}
                  onChange={event => updateField('clientName', event.target.value)}
                />
                <TextInput
                  required
                  autoComplete="email"
                  disabled={!effectiveIntakeOpen || submitting}
                  error={fieldErrors.clientEmail}
                  inputMode="email"
                  label="Alamat email"
                  name="clientEmail"
                  placeholder="nama@contoh.com"
                  type="email"
                  value={values.clientEmail}
                  onChange={event => updateField('clientEmail', event.target.value)}
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Detail Kebutuhan Proyek</CardTitle>
                <CardDescription>
                  Jelaskan konsep, gaya visual, dimensi/format, serta penggunaan akhir yang
                  diharapkan.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Textarea
                  required
                  disabled={!effectiveIntakeOpen || submitting}
                  error={fieldErrors.description}
                  hint="Semakin jelas konteks penggunaan (pribadi/komersial) dan target hasilnya, semakin cepat desainer menyusun Proposal."
                  label="Deskripsi proyek"
                  name="description"
                  placeholder="Contoh: Ilustrasi setengah badan satu karakter bergaya editorial dengan palet hangat untuk avatar kanal YouTube pribadi."
                  rows={5}
                  value={values.description}
                  onChange={event => updateField('description', event.target.value)}
                />

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <TextInput
                    disabled={!effectiveIntakeOpen || submitting}
                    error={fieldErrors.preferredDeadline}
                    hint="Opsional. Bukan janji tanggal selesai tetap sebelum Proposal disepakati."
                    label="Tenggat waktu pilihan (opsional)"
                    name="preferredDeadline"
                    type="date"
                    value={values.preferredDeadline}
                    onChange={event => updateField('preferredDeadline', event.target.value)}
                    prefix={
                      <Calendar aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                    }
                  />

                  <TextInput
                    disabled={!effectiveIntakeOpen || submitting}
                    error={fieldErrors['budget.amount']}
                    hint={formatBudgetHint(currency)}
                    inputMode="decimal"
                    label={`Anggaran pilihan (${currency}, opsional)`}
                    name="budgetAmount"
                    placeholder={currency === 'IDR' ? '500000' : '150'}
                    prefix={<span className="font-mono text-xs font-medium">{currency}</span>}
                    value={values.budgetInput}
                    onChange={event => updateField('budgetInput', event.target.value)}
                  />
                </div>
              </CardContent>
            </Card>

            <BriefCustomQuestionsCard
              answers={values.answers}
              disabled={!effectiveIntakeOpen || submitting}
              fieldErrors={fieldErrors}
              questions={service.briefQuestions}
              onChangeAnswer={updateAnswer}
            />

            <Card>
              <CardHeader>
                <CardTitle>Lampiran Referensi (Opsional)</CardTitle>
                <CardDescription>
                  Unggah moodboard, sketsa kasar, atau panduan merek. Lampiran tetap bersifat privat
                  dan hanya terlihat oleh Anda serta desainer.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <SavedBriefAttachmentsSection
                  disabled={!effectiveIntakeOpen || submitting}
                  errorId="brief-saved-attachments-error"
                  firstExpiredInputRef={firstExpiredInputRef}
                  hasError={Boolean(fieldErrors.attachments)}
                  replacingFileIds={replacingFileIds}
                  savedAttachments={savedAttachments}
                  onRemove={fileId => {
                    if (submittedRef.current) {
                      return
                    }
                    bumpContentRevision()
                    updateSavedAttachments(prev => prev.filter(entry => entry.fileId !== fileId))
                    saveBriefDraft(
                      designerSlug,
                      serviceSlug,
                      valuesRef.current,
                      savedAttachmentsRef.current,
                      draftRevisionRef.current,
                    )
                  }}
                  onReplace={(fileId, file) => void replaceExpiredSavedAttachment(fileId, file)}
                />

                {fieldErrors.attachments ? (
                  <p
                    className="text-feedback-danger-fg text-xs font-medium"
                    id="brief-saved-attachments-error"
                  >
                    {fieldErrors.attachments}
                  </p>
                ) : null}

                {remainingDropzoneSlots > 0 ? (
                  <FileDropzone
                    disabled={!effectiveIntakeOpen || submitting}
                    files={selectedFiles}
                    label="Unggah referensi proyek"
                    maxFiles={remainingDropzoneSlots}
                    maxSizeBytes={MAX_ATTACHMENT_SIZE_BYTES}
                    onFilesChange={nextFiles => {
                      if (submittedRef.current) {
                        return
                      }
                      bumpContentRevision()
                      setSelectedFiles(nextFiles)
                      const nextSet = new Set(nextFiles)
                      for (const file of uploadedClaimsRef.current.keys()) {
                        if (!nextSet.has(file)) {
                          uploadedClaimsRef.current.delete(file)
                        }
                      }
                      saveBriefDraft(
                        designerSlug,
                        serviceSlug,
                        valuesRef.current,
                        savedAttachmentsRef.current,
                        draftRevisionRef.current,
                      )
                    }}
                  />
                ) : null}
              </CardContent>
            </Card>

            <BriefSubmitBar
              effectiveIntakeOpen={effectiveIntakeOpen}
              submitting={submitting}
              uploadProgressLabel={uploadProgressLabel}
            />
          </form>
        )}
      </div>
    </PublicServiceShell>
  )
}
