'use client'

import type { WorkspaceDefaultConflictFieldKey } from './service-authoring-model'
import type {
  LexicalTermsDocument,
  ServiceAuthoringApiClient,
  WorkspaceDefaultPolicy,
  WorkspaceDefaultPolicyPatch,
  WorkspaceDefaultPolicyUpdateResult,
} from '@/lib/api/service-authoring-v2'

import { useForm } from '@tanstack/react-form'
import { useMutation } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Alert, Button, Dialog, Textarea, TextInput } from '@/components/ui'
import { normalizeServiceAuthoringError } from '@/lib/api/service-authoring-v2'

import {
  createBlockUuid,
  exceedsCodePointLimit,
  validateLexicalTermsDocument,
} from './lexical-terms'
import { LexicalTermsEditor } from './lexical-terms-editor'
import {
  applyServerFieldsToWorkspaceDefaultDraft,
  buildWorkspaceDefaultPolicyPatch,
  reconcileWorkspaceDefaultDraftWithLatest,
} from './service-authoring-model'

export interface WorkspaceDefaultPolicyDialogProps {
  readonly api: ServiceAuthoringApiClient
  readonly onClose: () => void
  readonly onUpdated: (result: WorkspaceDefaultPolicyUpdateResult) => void
  readonly open: boolean
  readonly workspaceDefault: WorkspaceDefaultPolicy
}

interface DefaultPolicyFormValues {
  readonly includedRevisionCount: number
  readonly offeredUsageRights: string
  readonly privatePolicyGuidance: string
  readonly publicDesignerName: string
  readonly termsDocument: LexicalTermsDocument
}

interface DialogErrorState {
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly isConflict: boolean
  readonly message: string
  readonly title: string
}

function toDefaultPolicyFormValues(policy: WorkspaceDefaultPolicy): DefaultPolicyFormValues {
  return {
    includedRevisionCount: policy.includedRevisionCount,
    offeredUsageRights: policy.offeredUsageRights,
    privatePolicyGuidance: policy.privatePolicyGuidance ?? '',
    publicDesignerName: policy.publicDesignerName,
    termsDocument: structuredClone(policy.termsDocument),
  }
}

function validateWorkspaceDefaultInputs(input: DefaultPolicyFormValues): DialogErrorState | null {
  if (!input.publicDesignerName.trim() || exceedsCodePointLimit(input.publicDesignerName, 120)) {
    return {
      isConflict: false,
      message: 'Nama publik desainer wajib diisi (maksimal 120 karakter).',
      title: 'Periksa isian bawaan ruang kerja',
      fieldErrors: {
        publicDesignerName: 'Nama publik desainer wajib diisi (maksimal 120 karakter).',
      },
    }
  }
  if (
    !Number.isInteger(input.includedRevisionCount) ||
    input.includedRevisionCount < 0 ||
    input.includedRevisionCount > 999
  ) {
    return {
      isConflict: false,
      message: 'Jumlah revisi bawaan harus antara 0 sampai 999.',
      title: 'Periksa isian bawaan ruang kerja',
      fieldErrors: {
        includedRevisionCount: 'Jumlah revisi bawaan harus antara 0 sampai 999.',
      },
    }
  }
  if (!input.offeredUsageRights.trim() || exceedsCodePointLimit(input.offeredUsageRights, 500)) {
    return {
      isConflict: false,
      message: 'Hak pakai bawaan wajib diisi (maksimal 500 karakter).',
      title: 'Periksa isian bawaan ruang kerja',
      fieldErrors: {
        offeredUsageRights: 'Hak pakai bawaan wajib diisi (maksimal 500 karakter).',
      },
    }
  }
  if (exceedsCodePointLimit(input.privatePolicyGuidance, 4000)) {
    return {
      isConflict: false,
      message: 'Panduan privat kebijakan maksimal 4000 karakter.',
      title: 'Periksa isian bawaan ruang kerja',
      fieldErrors: {
        privatePolicyGuidance: 'Panduan privat kebijakan maksimal 4000 karakter.',
      },
    }
  }
  const lexErr = validateLexicalTermsDocument(input.termsDocument)
  if (lexErr) {
    return {
      isConflict: false,
      message: lexErr.message,
      title: 'Dokumen ketentuan bawaan belum valid',
      fieldErrors: {
        termsDocument: lexErr.message,
      },
    }
  }
  return null
}

const WORKSPACE_DEFAULT_CONFLICT_LABELS: Readonly<
  Record<WorkspaceDefaultConflictFieldKey, string>
> = {
  includedRevisionCount: 'Jumlah revisi bawaan',
  offeredUsageRights: 'Hak pakai bawaan ruang kerja',
  privatePolicyGuidance: 'Panduan privat aturan bawaan',
  publicDesignerName: 'Nama publik desainer',
  termsDocument: 'Dokumen ketentuan bawaan ruang kerja',
}

function LatestServerComparisonBox({
  adoptedFields,
  collidingFields,
  latest,
  onDismiss,
  onKeepDraftForColliding,
  onUseServerForColliding,
}: {
  readonly adoptedFields: readonly WorkspaceDefaultConflictFieldKey[]
  readonly collidingFields: readonly WorkspaceDefaultConflictFieldKey[]
  readonly latest: WorkspaceDefaultPolicy
  readonly onDismiss: () => void
  readonly onKeepDraftForColliding: () => void
  readonly onUseServerForColliding: () => void
}) {
  return (
    <div
      className="border-brand-primary-border bg-surface-canvas text-ink-secondary mb-4 space-y-2 rounded-xl border p-3.5 text-xs"
      role="status"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink-primary font-semibold">
          Pembanding terbaru dari server (Revisi {latest.policyRevision})
        </p>
        {collidingFields.length === 0 ? (
          <Button size="sm" variant="outline" onClick={onDismiss}>
            Tutup pembanding
          </Button>
        ) : null}
      </div>
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <dt className="text-ink-muted text-[11px]">Nama publik desainer</dt>
          <dd className="text-ink-primary font-semibold">{latest.publicDesignerName}</dd>
        </div>
        <div>
          <dt className="text-ink-muted text-[11px]">Revisi bawaan</dt>
          <dd className="text-ink-primary font-semibold tabular-nums">
            {latest.includedRevisionCount}
          </dd>
        </div>
      </dl>
      <div>
        <p className="text-ink-muted text-[11px]">Hak pakai terbaru</p>
        <p className="text-pretty">{latest.offeredUsageRights}</p>
      </div>
      <div>
        <p className="text-ink-muted text-[11px]">Panduan privat terbaru</p>
        <p className="text-pretty">{latest.privatePolicyGuidance ?? 'Kosong'}</p>
      </div>
      {adoptedFields.length > 0 ? (
        <p className="text-ink-secondary text-pretty">
          Perubahan server pada bidang lain sudah diselaraskan otomatis ke formulir agar tidak
          tertimpa saat menyimpan ulang.
        </p>
      ) : null}
      {collidingFields.length > 0 ? (
        <div className="border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg space-y-2 rounded-lg border p-2.5">
          <p className="font-semibold">
            Bidang berikut berubah di kedua sisi. Pilih cara penyelesaian sebelum menyimpan ulang:
          </p>
          <ul className="list-disc space-y-0.5 pl-4">
            {collidingFields.map(fieldKey => (
              <li key={fieldKey}>{WORKSPACE_DEFAULT_CONFLICT_LABELS[fieldKey]}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" variant="outline" onClick={onKeepDraftForColliding}>
              Pertahankan draf saya untuk bidang bentrok
            </Button>
            <Button size="sm" variant="outline" onClick={onUseServerForColliding}>
              Pakai versi server untuk bidang bentrok
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-ink-muted text-pretty">
          Draf kamu tetap dipertahankan di formulir di bawah. Tekan Simpan lagi jika ingin menyimpan
          perubahanmu di atas revisi {latest.policyRevision}.
        </p>
      )}
    </div>
  )
}

export function WorkspaceDefaultPolicyDialog({
  api,
  onClose,
  onUpdated,
  open,
  workspaceDefault,
}: WorkspaceDefaultPolicyDialogProps) {
  const [formBaseline, setFormBaseline] = useState<DefaultPolicyFormValues>(() =>
    toDefaultPolicyFormValues(workspaceDefault),
  )
  const [errorBanner, setErrorBanner] = useState<DialogErrorState | null>(null)
  const [serverDefault, setServerDefault] = useState<WorkspaceDefaultPolicy>(workspaceDefault)
  const [comparisonLatest, setComparisonLatest] = useState<WorkspaceDefaultPolicy | null>(null)
  const [collidingFields, setCollidingFields] = useState<WorkspaceDefaultConflictFieldKey[]>([])
  const [adoptedFields, setAdoptedFields] = useState<WorkspaceDefaultConflictFieldKey[]>([])
  const [errorFocusTick, setErrorFocusTick] = useState(0)

  const errorAlertRef = useRef<HTMLDivElement>(null)
  const serverDefaultRef = useRef<WorkspaceDefaultPolicy>(serverDefault)
  serverDefaultRef.current = serverDefault

  useEffect(() => {
    if (errorFocusTick > 0) {
      errorAlertRef.current?.focus()
    }
  }, [errorFocusTick])

  const saveMutation = useMutation({
    mutationFn: ({
      idempotencyKey,
      patch,
    }: {
      readonly idempotencyKey: string
      readonly patch: WorkspaceDefaultPolicyPatch
    }) => api.updateWorkspaceDefaultPolicy(patch, { idempotencyKey }),
  })

  const form = useForm({
    defaultValues: formBaseline,
    onSubmit: async ({ value }) => {
      if (collidingFields.length > 0) {
        setErrorBanner({
          fieldErrors: {},
          isConflict: false,
          title: 'Konfirmasi bidang yang bentrok terlebih dahulu',
          message:
            'Pilih apakah ingin memakai versi server atau mempertahankan drafmu pada bidang yang bentrok sebelum menyimpan ulang.',
        })
        setErrorFocusTick(tick => tick + 1)
        return
      }

      const validationErr = validateWorkspaceDefaultInputs(value)
      if (validationErr) {
        setErrorBanner(validationErr)
        setErrorFocusTick(tick => tick + 1)
        return
      }

      const trimmedGuidance = value.privatePolicyGuidance.trim()
      const patch = buildWorkspaceDefaultPolicyPatch(serverDefault, {
        includedRevisionCount: value.includedRevisionCount,
        offeredUsageRights: value.offeredUsageRights,
        privatePolicyGuidance: trimmedGuidance ? trimmedGuidance : null,
        publicDesignerName: value.publicDesignerName,
        termsDocument: value.termsDocument,
      })

      if (!patch) {
        onClose()
        return
      }

      setErrorBanner(null)
      try {
        const result = await saveMutation.mutateAsync({
          idempotencyKey: createBlockUuid(),
          patch,
        })
        setServerDefault(result.workspaceDefaultPolicy)
        const nextBaseline = toDefaultPolicyFormValues(result.workspaceDefaultPolicy)
        setFormBaseline(nextBaseline)
        form.reset(nextBaseline)
        setComparisonLatest(null)
        setCollidingFields([])
        setAdoptedFields([])
        onUpdated(result)
        onClose()
      } catch (error) {
        const normalized = normalizeServiceAuthoringError(error)
        setErrorBanner({
          fieldErrors: normalized.fieldErrors,
          isConflict: normalized.isConflict,
          message: normalized.message,
          title: normalized.title,
        })
        setErrorFocusTick(tick => tick + 1)
      }
    },
  })

  const reloadMutation = useMutation({
    mutationFn: async (mode: 'compare_keep_draft' | 'replace_with_latest') => {
      const originDefault = serverDefaultRef.current
      const latest = await api.getWorkspaceDefaultPolicy()
      return { latest, mode, originDefault }
    },
    onError: error => {
      const normalized = normalizeServiceAuthoringError(error)
      setErrorBanner({
        fieldErrors: normalized.fieldErrors,
        isConflict: normalized.isConflict,
        message: normalized.message,
        title: normalized.title,
      })
      setErrorFocusTick(tick => tick + 1)
    },
    onSuccess: ({ latest, mode, originDefault }) => {
      setServerDefault(latest)
      if (mode === 'replace_with_latest') {
        const nextBaseline = toDefaultPolicyFormValues(latest)
        setFormBaseline(nextBaseline)
        form.reset(nextBaseline)
        setComparisonLatest(null)
        setCollidingFields([])
        setAdoptedFields([])
      } else {
        const reconciled = reconcileWorkspaceDefaultDraftWithLatest(
          originDefault,
          latest,
          form.state.values,
        )
        setFormBaseline(reconciled.mergedDraft)
        form.reset(reconciled.mergedDraft)
        setCollidingFields([...reconciled.collidingFields])
        setAdoptedFields([...reconciled.adoptedServerFields])
        setComparisonLatest(latest)
      }
      setErrorBanner(null)
      onUpdated({ advancedInheritingServiceIds: [], workspaceDefaultPolicy: latest })
    },
  })

  const saving = saveMutation.isPending
  const reloading = reloadMutation.isPending

  const termsServerError =
    Object.entries(errorBanner?.fieldErrors ?? {}).find(([key]) =>
      key.startsWith('termsDocument'),
    )?.[1] ?? null

  return (
    <Dialog
      closeDisabled={saving}
      description="Perubahan di sini otomatis memperbarui layanan yang mewarisi bawaan ruang kerja. Aturan yang diatur khusus pada layanan tetap bertahan."
      open={open}
      size="lg"
      title={`Aturan bawaan ruang kerja (Revisi ${serverDefault.policyRevision})`}
      onClose={onClose}
      footer={
        <>
          <Button disabled={saving} variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button
            loading={saving}
            loadingText="Menyimpan..."
            variant="primary"
            onClick={() => void form.handleSubmit()}
          >
            Simpan bawaan ruang kerja
          </Button>
        </>
      }
    >
      {comparisonLatest ? (
        <LatestServerComparisonBox
          adoptedFields={adoptedFields}
          collidingFields={collidingFields}
          latest={comparisonLatest}
          onDismiss={() => {
            setComparisonLatest(null)
            setAdoptedFields([])
          }}
          onKeepDraftForColliding={() => {
            setCollidingFields([])
            setErrorBanner(null)
          }}
          onUseServerForColliding={() => {
            const nextDraft = applyServerFieldsToWorkspaceDefaultDraft(
              form.state.values,
              comparisonLatest,
              collidingFields,
            )
            setFormBaseline(nextDraft)
            form.reset(nextDraft)
            setCollidingFields([])
            setErrorBanner(null)
          }}
        />
      ) : null}

      {errorBanner ? (
        <Alert
          ref={errorAlertRef}
          className="mb-4"
          description={errorBanner.message}
          tabIndex={-1}
          title={errorBanner.title}
          variant={errorBanner.isConflict ? 'warning' : 'danger'}
          action={
            errorBanner.isConflict ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={reloading}
                  leftIcon={<RefreshCw aria-hidden="true" className="size-3.5" />}
                  size="sm"
                  variant="outline"
                  onClick={() => reloadMutation.mutate('compare_keep_draft')}
                >
                  {reloading ? 'Memuat...' : 'Muat pembanding terbaru dan pertahankan draf kamu'}
                </Button>
                <Button
                  disabled={reloading}
                  size="sm"
                  variant="outline"
                  onClick={() => reloadMutation.mutate('replace_with_latest')}
                >
                  Ganti isian dengan revisi terbaru
                </Button>
              </div>
            ) : undefined
          }
        />
      ) : null}

      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <form.Field name="publicDesignerName">
            {field => (
              <TextInput
                disabled={saving}
                error={errorBanner?.fieldErrors.publicDesignerName}
                id="ws-default-designer-name"
                label="Nama publik desainer"
                type="text"
                value={field.state.value}
                onChange={event => field.handleChange(event.target.value)}
              />
            )}
          </form.Field>

          <form.Field name="includedRevisionCount">
            {field => (
              <TextInput
                className="tabular-nums"
                disabled={saving}
                error={errorBanner?.fieldErrors.includedRevisionCount}
                id="ws-default-revisions"
                inputMode="numeric"
                label="Jumlah revisi bawaan (0 sampai 999)"
                max={999}
                min={0}
                type="number"
                value={field.state.value}
                onChange={event => {
                  const parsed = Number.parseInt(event.target.value, 10)
                  field.handleChange(Number.isFinite(parsed) ? parsed : 0)
                }}
              />
            )}
          </form.Field>
        </div>

        <form.Field name="offeredUsageRights">
          {field => (
            <Textarea
              className="min-h-20 resize-y"
              disabled={saving}
              error={errorBanner?.fieldErrors.offeredUsageRights}
              id="ws-default-usage-rights"
              label="Hak pakai bawaan ruang kerja"
              rows={2}
              value={field.state.value}
              onChange={event => field.handleChange(event.target.value)}
            />
          )}
        </form.Field>

        <form.Field name="termsDocument">
          {field => (
            <div>
              <p className="text-ink-primary mb-1.5 text-sm font-medium">
                Dokumen ketentuan bawaan ruang kerja
              </p>
              <LexicalTermsEditor
                disabled={saving}
                document={field.state.value}
                idPrefix="ws-default-terms"
                serverError={termsServerError}
                onChange={nextDoc => field.handleChange(nextDoc)}
              />
            </div>
          )}
        </form.Field>

        <form.Field name="privatePolicyGuidance">
          {field => (
            <Textarea
              className="min-h-18 resize-y"
              disabled={saving}
              error={errorBanner?.fieldErrors.privatePolicyGuidance}
              id="ws-default-private-guidance"
              label="Panduan privat aturan bawaan (kosongkan untuk hapus)"
              rows={2}
              value={field.state.value}
              onChange={event => field.handleChange(event.target.value)}
            />
          )}
        </form.Field>
      </div>
    </Dialog>
  )
}
