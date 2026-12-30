'use client'

import type {
  LexicalTermsDocument,
  ServiceAuthoringApiClient,
  WorkspaceDefaultPolicy,
  WorkspaceDefaultPolicyUpdateResult,
} from '@/lib/api/service-authoring-v2'

import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { RefreshCw, X } from 'lucide-react'
import { useState } from 'react'

import { normalizeServiceAuthoringError } from '@/lib/api/service-authoring-v2'

import { exceedsCodePointLimit, validateLexicalTermsDocument } from './lexical-terms'
import { LexicalTermsEditor } from './lexical-terms-editor'
import { buildWorkspaceDefaultPolicyPatch } from './service-authoring-model'

export interface WorkspaceDefaultPolicyDialogProps {
  readonly api: ServiceAuthoringApiClient
  readonly onClose: () => void
  readonly onUpdated: (result: WorkspaceDefaultPolicyUpdateResult) => void
  readonly open: boolean
  readonly workspaceDefault: WorkspaceDefaultPolicy
}

interface DialogErrorState {
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly isConflict: boolean
  readonly message: string
  readonly title: string
}

function validateWorkspaceDefaultInputs(input: {
  readonly includedRevisionCount: number
  readonly offeredUsageRights: string
  readonly privatePolicyGuidance: string
  readonly publicDesignerName: string
  readonly termsDocument: LexicalTermsDocument
}): DialogErrorState | null {
  if (!input.publicDesignerName.trim() || exceedsCodePointLimit(input.publicDesignerName, 120)) {
    return {
      fieldErrors: {},
      isConflict: false,
      message: 'Nama publik desainer wajib diisi (maksimal 120 karakter).',
      title: 'Periksa isian bawaan workspace',
    }
  }
  if (
    !Number.isInteger(input.includedRevisionCount) ||
    input.includedRevisionCount < 0 ||
    input.includedRevisionCount > 999
  ) {
    return {
      fieldErrors: {},
      isConflict: false,
      message: 'Jumlah revisi bawaan harus antara 0 sampai 999.',
      title: 'Periksa isian bawaan workspace',
    }
  }
  if (!input.offeredUsageRights.trim() || exceedsCodePointLimit(input.offeredUsageRights, 500)) {
    return {
      fieldErrors: {},
      isConflict: false,
      message: 'Hak pakai bawaan wajib diisi (maksimal 500 karakter).',
      title: 'Periksa isian bawaan workspace',
    }
  }
  if (exceedsCodePointLimit(input.privatePolicyGuidance, 4000)) {
    return {
      fieldErrors: {},
      isConflict: false,
      message: 'Panduan privat kebijakan maksimal 4000 karakter.',
      title: 'Periksa isian bawaan workspace',
    }
  }
  const lexErr = validateLexicalTermsDocument(input.termsDocument)
  if (lexErr) {
    return {
      fieldErrors: {},
      isConflict: false,
      message: lexErr.message,
      title: 'Dokumen ketentuan bawaan belum valid',
    }
  }
  return null
}

function LatestServerComparisonBox({
  latest,
  onDismiss,
}: {
  readonly latest: WorkspaceDefaultPolicy
  readonly onDismiss: () => void
}) {
  return (
    <div
      className="mb-4 space-y-1.5 rounded-lg border border-(--m04-accent-border) bg-(--m04-bg-public) p-3.5 text-xs text-(--m04-ink-secondary)"
      role="status"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-(--m04-ink-primary)">
          Pembanding terbaru dari server (Revisi {latest.policyRevision})
        </p>
        <button className="m04-btn min-h-7 px-2 py-0.5 text-xs" type="button" onClick={onDismiss}>
          Tutup pembanding
        </button>
      </div>
      <p>
        Nama publik desainer{' '}
        <strong className="text-(--m04-ink-primary)">{latest.publicDesignerName}</strong> · Revisi
        bawaan{' '}
        <strong className="m04-tabular text-(--m04-ink-primary)">
          {latest.includedRevisionCount}
        </strong>
      </p>
      <p>Hak pakai terbaru: {latest.offeredUsageRights}</p>
      <p className="text-(--m04-ink-muted)">
        Draft kamu tetap dipertahankan di formulir di bawah. Tekan Simpan lagi jika ingin menyimpan
        perubahanmu di atas revisi {latest.policyRevision}.
      </p>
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
  const [publicDesignerName, setPublicDesignerName] = useState(workspaceDefault.publicDesignerName)
  const [includedRevisionCount, setIncludedRevisionCount] = useState(
    workspaceDefault.includedRevisionCount,
  )
  const [offeredUsageRights, setOfferedUsageRights] = useState(workspaceDefault.offeredUsageRights)
  const [termsDocument, setTermsDocument] = useState<LexicalTermsDocument>(
    structuredClone(workspaceDefault.termsDocument),
  )
  const [privatePolicyGuidance, setPrivatePolicyGuidance] = useState<string>(
    workspaceDefault.privatePolicyGuidance ?? '',
  )
  const [saving, setSaving] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [errorBanner, setErrorBanner] = useState<DialogErrorState | null>(null)
  const [serverDefault, setServerDefault] = useState<WorkspaceDefaultPolicy>(workspaceDefault)
  const [comparisonLatest, setComparisonLatest] = useState<WorkspaceDefaultPolicy | null>(null)

  const termsServerError =
    Object.entries(errorBanner?.fieldErrors ?? {}).find(([key]) =>
      key.startsWith('termsDocument'),
    )?.[1] ?? null

  async function handleReloadLatest(mode: 'compare_keep_draft' | 'replace_with_latest') {
    setReloading(true)
    try {
      const latest = await api.getWorkspaceDefaultPolicy()
      setServerDefault(latest)
      if (mode === 'replace_with_latest') {
        setPublicDesignerName(latest.publicDesignerName)
        setIncludedRevisionCount(latest.includedRevisionCount)
        setOfferedUsageRights(latest.offeredUsageRights)
        setTermsDocument(structuredClone(latest.termsDocument))
        setPrivatePolicyGuidance(latest.privatePolicyGuidance ?? '')
        setComparisonLatest(null)
      } else {
        setComparisonLatest(latest)
      }
      setErrorBanner(null)
      onUpdated({ advancedInheritingServiceIds: [], workspaceDefaultPolicy: latest })
    } catch (error) {
      const normalized = normalizeServiceAuthoringError(error)
      setErrorBanner({
        fieldErrors: normalized.fieldErrors,
        isConflict: normalized.isConflict,
        message: normalized.message,
        title: normalized.title,
      })
    } finally {
      setReloading(false)
    }
  }

  async function handleSave() {
    const validationErr = validateWorkspaceDefaultInputs({
      includedRevisionCount,
      offeredUsageRights,
      privatePolicyGuidance,
      publicDesignerName,
      termsDocument,
    })
    if (validationErr) {
      setErrorBanner(validationErr)
      return
    }

    const patch = buildWorkspaceDefaultPolicyPatch(serverDefault, {
      includedRevisionCount,
      offeredUsageRights,
      privatePolicyGuidance: privatePolicyGuidance.trim() ? privatePolicyGuidance.trim() : null,
      publicDesignerName,
      termsDocument,
    })

    if (!patch) {
      onClose()
      return
    }

    setSaving(true)
    setErrorBanner(null)
    try {
      const result = await api.updateWorkspaceDefaultPolicy(patch)
      setServerDefault(result.workspaceDefaultPolicy)
      setComparisonLatest(null)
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
    } finally {
      setSaving(false)
    }
  }

  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={nextOpen => {
        if (!nextOpen) onClose()
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-50 bg-(--m04-overlay) backdrop-blur-[1px]" />
        <BaseDialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4">
          <BaseDialog.Popup className="m04-sheet my-auto max-h-[90dvh] w-full max-w-2xl overflow-y-auto p-5 shadow-xl focus:outline-none sm:p-6">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <BaseDialog.Title className="m04-display text-lg font-bold text-(--m04-ink-primary)">
                  Aturan bawaan workspace (Revisi {serverDefault.policyRevision})
                </BaseDialog.Title>
                <BaseDialog.Description className="mt-1 text-sm text-(--m04-ink-secondary)">
                  Perubahan di sini otomatis memperbarui layanan yang mewarisi bawaan workspace.
                  Aturan yang diatur khusus pada layanan tetap bertahan.
                </BaseDialog.Description>
              </div>
              <BaseDialog.Close
                aria-label="Tutup dialog aturan bawaan workspace"
                className="m04-btn min-h-8 min-w-8 px-2 py-1"
              >
                <X aria-hidden="true" className="size-4" />
              </BaseDialog.Close>
            </div>

            {comparisonLatest ? (
              <LatestServerComparisonBox
                latest={comparisonLatest}
                onDismiss={() => setComparisonLatest(null)}
              />
            ) : null}

            {errorBanner ? (
              <div
                className="mb-4 space-y-2 rounded-lg border border-(--m04-danger-border) bg-(--m04-danger-bg) p-3.5 text-sm text-(--m04-danger-fg)"
                role="alert"
              >
                <p className="font-semibold">{errorBanner.title}</p>
                <p>{errorBanner.message}</p>
                {errorBanner.isConflict ? (
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="m04-btn min-h-8 bg-white px-3 py-1 text-xs"
                      disabled={reloading}
                      type="button"
                      onClick={() => void handleReloadLatest('compare_keep_draft')}
                    >
                      <RefreshCw aria-hidden="true" className="size-3.5" />
                      <span>
                        {reloading
                          ? 'Memuat...'
                          : 'Muat pembanding terbaru & pertahankan draft saya'}
                      </span>
                    </button>
                    <button
                      className="m04-btn min-h-8 bg-white px-3 py-1 text-xs"
                      disabled={reloading}
                      type="button"
                      onClick={() => void handleReloadLatest('replace_with_latest')}
                    >
                      <span>Ganti isian dengan revisi terbaru</span>
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    className="mb-1 block text-xs font-semibold text-(--m04-ink-primary)"
                    htmlFor="ws-default-designer-name"
                  >
                    Nama publik desainer
                  </label>
                  <input
                    className="m04-input"
                    disabled={saving}
                    id="ws-default-designer-name"
                    maxLength={120}
                    type="text"
                    value={publicDesignerName}
                    onChange={event => setPublicDesignerName(event.target.value)}
                  />
                </div>
                <div>
                  <label
                    className="mb-1 block text-xs font-semibold text-(--m04-ink-primary)"
                    htmlFor="ws-default-revisions"
                  >
                    Jumlah revisi bawaan (0 sampai 999)
                  </label>
                  <input
                    className="m04-input m04-tabular"
                    disabled={saving}
                    id="ws-default-revisions"
                    inputMode="numeric"
                    max={999}
                    min={0}
                    type="number"
                    value={includedRevisionCount}
                    onChange={event => {
                      const parsed = Number.parseInt(event.target.value, 10)
                      setIncludedRevisionCount(Number.isFinite(parsed) ? parsed : 0)
                    }}
                  />
                </div>
              </div>

              <div>
                <label
                  className="mb-1 block text-xs font-semibold text-(--m04-ink-primary)"
                  htmlFor="ws-default-usage-rights"
                >
                  Hak pakai bawaan workspace
                </label>
                <textarea
                  className="m04-input min-h-20 resize-y"
                  disabled={saving}
                  id="ws-default-usage-rights"
                  maxLength={500}
                  rows={2}
                  value={offeredUsageRights}
                  onChange={event => setOfferedUsageRights(event.target.value)}
                />
              </div>

              <div>
                <p className="mb-1.5 text-xs font-semibold text-(--m04-ink-primary)">
                  Dokumen ketentuan bawaan workspace
                </p>
                <LexicalTermsEditor
                  disabled={saving}
                  document={termsDocument}
                  idPrefix="ws-default-terms"
                  serverError={termsServerError}
                  onChange={setTermsDocument}
                />
              </div>

              <div>
                <label
                  className="mb-1 block text-xs font-semibold text-(--m04-ink-primary)"
                  htmlFor="ws-default-private-guidance"
                >
                  Panduan privat kebijakan bawaan (kosongkan untuk hapus)
                </label>
                <textarea
                  className="m04-input min-h-18 resize-y"
                  disabled={saving}
                  id="ws-default-private-guidance"
                  maxLength={4000}
                  rows={2}
                  value={privatePolicyGuidance}
                  onChange={event => setPrivatePolicyGuidance(event.target.value)}
                />
              </div>
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-(--m04-border-hairline) pt-4">
              <BaseDialog.Close className="m04-btn" disabled={saving}>
                Batal
              </BaseDialog.Close>
              <button
                className="m04-btn m04-btn-primary"
                disabled={saving}
                type="button"
                onClick={() => void handleSave()}
              >
                {saving ? 'Menyimpan...' : 'Simpan bawaan workspace'}
              </button>
            </div>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}
