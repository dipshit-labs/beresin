import type {
  AuthorizedServiceAuthoringRecord,
  AuthorizedServiceRevisionSnapshot,
  ServiceAuthoringApiClient,
  WorkspaceDefaultPolicy,
} from '@/lib/api/service-authoring-v2'

import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NuqsTestingAdapter } from 'nuqs/adapters/testing'
import { describe, expect, it, vi } from 'vitest'

import {
  makeDynamicFieldNode,
  makeParagraphBlock,
  makeTextNode,
  resolveLexicalTermsPreview,
} from '@/features/service-authoring/lexical-terms'
import { ServiceAuthoringWorkspace } from '@/features/service-authoring/service-authoring-workspace'
import { ApiError } from '@/lib/api/problem'
import { CoreAppProviders, createAppQueryClient } from '@/providers'

import { requestFormBuilderMessages } from './messages/builder.id'

const WORKSPACE_ID = '01950f50-0000-7000-8000-000000000010'
const POLICY_ID = '01950f50-0000-7000-8000-000000000001'
const SERVICE_A_ID = '01950f50-0000-7000-8000-000000000101'
const SERVICE_B_ID = '01950f50-0000-7000-8000-000000000102'

const FIELD_TEXT_ID = '01950f50-0000-7000-8000-000000000201'
const FIELD_CHOICE_ID = '01950f50-0000-7000-8000-000000000202'
const FIELD_NUMBER_ID = '01950f50-0000-7000-8000-000000000203'
const FIELD_DATE_ID = '01950f50-0000-7000-8000-000000000204'
const FIELD_FILES_ID = '01950f50-0000-7000-8000-000000000205'

const OPT_STANDARD_ID = '01950f50-0000-7000-8000-000000000211'
const OPT_COMMERCIAL_ID = '01950f50-0000-7000-8000-000000000212'

const ADDON_PUBLIC_LINKED_ID = '01950f50-0000-7000-8000-000000000301'
const ADDON_PUBLIC_UNLINKED_ID = '01950f50-0000-7000-8000-000000000302'
const ADDON_QUOTE_ONLY_ID = '01950f50-0000-7000-8000-000000000303'

function collectStringValues(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(collectStringValues)
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap(collectStringValues)
  }
  return []
}

function buildWorkspaceDefault(): WorkspaceDefaultPolicy {
  return {
    currency: 'IDR',
    includedRevisionCount: 2,
    offeredUsageRights: 'Publikasi digital untuk 1 acara yang disepakati.',
    policyId: POLICY_ID,
    policyRevision: 1,
    privatePolicyGuidance: 'RAHASIA_POLICY_GUIDANCE: Evaluasi jadwal terlebih dahulu.',
    publicDesignerName: 'Nadia Studio',
    updatedAt: '2027-01-01T08:00:00Z',
    workspaceId: WORKSPACE_ID,
    termsDocument: {
      editor: 'lexical',
      schemaVersion: 1,
      root: {
        type: 'root',
        direction: 'ltr',
        format: '',
        indent: 0,
        version: 1,
        children: [
          makeParagraphBlock(
            [
              makeTextNode('Paket '),
              makeDynamicFieldNode('serviceName'),
              makeTextNode(' oleh '),
              makeDynamicFieldNode('publicDesignerName'),
              makeTextNode(' mulai '),
              makeDynamicFieldNode('basePrice'),
              makeTextNode(' estimasi '),
              makeDynamicFieldNode('estimatedTurnaroundWorkingDays'),
              makeTextNode(' dengan '),
              makeDynamicFieldNode('includedRevisionCount'),
              makeTextNode(' revisi.'),
            ],
            '01950f50-0000-7000-8000-000000000020',
          ),
        ],
      },
    },
  }
}

function buildServiceRecord(
  wsDefault: WorkspaceDefaultPolicy,
  overrides: Partial<AuthorizedServiceAuthoringRecord> = {},
): AuthorizedServiceAuthoringRecord {
  const resolved = resolveLexicalTermsPreview(wsDefault.termsDocument, {
    serviceRevision: 1,
    sourcePolicyRef: { id: SERVICE_A_ID, kind: 'ServicePolicy', revision: 1 },
    source: {
      baseEstimatedTurnaroundWorkingDays: 5,
      basePrice: { amount: 500_000, currency: 'IDR' },
      includedRevisionCount: wsDefault.includedRevisionCount,
      publicDesignerName: wsDefault.publicDesignerName,
      serviceName: overrides.name ?? 'Poster Konser A3',
    },
  })
  if (!resolved.ok) throw new Error('Fixture terms failed')

  return {
    name: 'Poster Konser A3',
    archivedAt: null,
    createdAt: '2027-01-01T08:00:00Z',
    serviceAgentGuidance: 'RAHASIA_SERVICE_AGENT_GUIDANCE',
    serviceId: SERVICE_A_ID,
    serviceIntakeOpen: true,
    serviceRevision: 1,
    slug: 'poster-konser-a3',
    summary: 'Ilustrasi utama dan tata letak poster konser siap cetak A3.',
    updatedAt: '2027-01-01T08:30:00Z',
    workspaceId: WORKSPACE_ID,
    workspaceIntakeOpen: true,
    effectivePolicy: {
      effectivePolicyRef: { id: SERVICE_A_ID, kind: 'ServicePolicy', revision: 1 },
      includedRevisionCount: wsDefault.includedRevisionCount,
      offeredUsageRights: wsDefault.offeredUsageRights,
      privatePolicyGuidance: wsDefault.privatePolicyGuidance,
      resolvedTerms: resolved.value,
      serviceOverridePolicyRevision: null,
      termsDocument: wsDefault.termsDocument,
      fieldSources: {
        includedRevisionCount: 'workspace_default',
        offeredUsageRights: 'workspace_default',
        privatePolicyGuidance: 'workspace_default',
        termsDocument: 'workspace_default',
      },
      workspaceDefaultPolicyRef: {
        id: POLICY_ID,
        kind: 'ServicePolicy',
        revision: wsDefault.policyRevision,
      },
    },
    policyConfiguration: {
      includedRevisionCount: { mode: 'inherit' },
      offeredUsageRights: { mode: 'inherit' },
      privatePolicyGuidance: { mode: 'inherit' },
      termsDocument: { mode: 'inherit' },
    },
    pricingBasis: {
      agentGuidance: 'RAHASIA_SERVICE_AGENT_GUIDANCE',
      baseEstimatedTurnaroundWorkingDays: 5,
      basePrice: { amount: 500_000, currency: 'IDR' },
      effectivePolicyRef: { id: SERVICE_A_ID, kind: 'ServicePolicy', revision: 1 },
      serviceId: SERVICE_A_ID,
      serviceRevision: 1,
      addOnGroups: [
        {
          groupId: '01950f50-0000-7000-8000-000000000401',
          label: 'Tambahan produksi',
          required: false,
          selectionMode: 'multiple',
          options: [
            {
              additionalTurnaround: { enabled: true, workingDaysPerUnit: 2 },
              addOnId: ADDON_PUBLIC_LINKED_ID,
              agentGuidance: 'RAHASIA_LINKED_ADDON_GUIDANCE',
              defaultQuantity: 1,
              label: 'File sumber layer PSD/AI',
              linkedFormChoice: { fieldId: FIELD_CHOICE_ID, optionId: OPT_COMMERCIAL_ID },
              maxQuantity: 1,
              unitRule: { kind: 'fixed', unitAmount: { amount: 150_000, currency: 'IDR' } },
              visibility: 'client_selectable',
            },
            {
              additionalTurnaround: { enabled: false },
              addOnId: ADDON_PUBLIC_UNLINKED_ID,
              defaultQuantity: 1,
              label: 'Variasi ukuran banner cetak',
              maxQuantity: 2,
              unitRule: { kind: 'fixed', unitAmount: { amount: 100_000, currency: 'IDR' } },
              visibility: 'client_selectable',
            },
            {
              additionalTurnaround: { enabled: false },
              addOnId: ADDON_QUOTE_ONLY_ID,
              agentGuidance: 'RAHASIA_QUOTE_ONLY_GUIDANCE',
              defaultQuantity: 1,
              label: 'RAHASIA_OPSI_QUOTE_ONLY',
              maxQuantity: 1,
              unitRule: { kind: 'fixed', unitAmount: { amount: 250_000, currency: 'IDR' } },
              visibility: 'quote_only',
            },
          ],
        },
      ],
    },
    requestForm: {
      schemaVersion: 2,
      serviceId: SERVICE_A_ID,
      serviceRevision: 1,
      fields: [
        {
          answerType: 'text',
          description: 'Judul singkat acara atau proyek.',
          fieldId: FIELD_TEXT_ID,
          label: 'Judul proyek',
          presentation: { placeholder: 'Konser Akustik Sore', textStyle: 'short_text' },
          required: true,
        },
        {
          answerType: 'choice',
          fieldId: FIELD_CHOICE_ID,
          label: 'Kebutuhan file akhir',
          required: true,
          selectionMode: 'single',
          options: [
            { label: 'PDF siap cetak saja', optionId: OPT_STANDARD_ID },
            {
              label: 'Sertakan file layer terbuka',
              linkedAddOnId: ADDON_PUBLIC_LINKED_ID,
              optionId: OPT_COMMERCIAL_ID,
            },
          ],
        },
        {
          answerType: 'number',
          constraints: { integerOnly: true, max: 10, min: 1 },
          fieldId: FIELD_NUMBER_ID,
          label: 'Jumlah varian poster',
          presentation: { placeholder: '2', unitLabel: 'poster' },
          required: false,
        },
        {
          answerType: 'date',
          constraints: { maxDate: '2027-06-30', minDate: '2027-01-10' },
          fieldId: FIELD_DATE_ID,
          label: 'Tanggal acara',
          presentation: { placeholder: 'YYYY-MM-DD' },
          required: false,
        },
        {
          answerType: 'files',
          fieldId: FIELD_FILES_ID,
          label: 'Referensi gaya visual',
          presentation: { helpText: 'Maksimal 2 file referensi.' },
          required: false,
          constraints: {
            allowedContentTypes: ['image/png', 'image/jpeg', 'application/pdf'],
            maxFiles: 2,
            maxSizeBytes: 5_000_000,
          },
        },
      ],
    },
    ...overrides,
  }
}

function createFakeApi(
  servicesList?: readonly AuthorizedServiceAuthoringRecord[],
  overrides: Partial<ServiceAuthoringApiClient> = {},
): ServiceAuthoringApiClient {
  const wsDefault = buildWorkspaceDefault()
  const items = servicesList ?? [buildServiceRecord(wsDefault)]
  const primary = items[0]!

  return {
    getPublicServiceDetail: vi.fn<ServiceAuthoringApiClient['getPublicServiceDetail']>(),
    createWorkspaceService: vi.fn<ServiceAuthoringApiClient['createWorkspaceService']>(
      async payload => ({
        ...primary,
        name: payload.name,
        serviceRevision: 1,
        slug: payload.slug,
        summary: payload.summary,
        requestForm: {
          fields: payload.requestFormConfig.fields,
          schemaVersion: 2,
          serviceId: primary.serviceId,
          serviceRevision: 1,
        },
      }),
    ),
    getWorkspaceDefaultPolicy: vi.fn<ServiceAuthoringApiClient['getWorkspaceDefaultPolicy']>(
      async () => wsDefault,
    ),
    getWorkspaceService: vi.fn<ServiceAuthoringApiClient['getWorkspaceService']>(
      async id => items.find(s => s.serviceId === id) ?? primary,
    ),
    getWorkspaceServiceRevision: vi.fn<ServiceAuthoringApiClient['getWorkspaceServiceRevision']>(
      async (): Promise<AuthorizedServiceRevisionSnapshot> => ({
        name: primary.name,
        effectivePolicy: primary.effectivePolicy,
        isLatestRevision: false,
        latestServiceRevision: 2,
        policyConfiguration: primary.policyConfiguration,
        pricingBasis: primary.pricingBasis,
        recordedAt: primary.updatedAt,
        requestForm: primary.requestForm,
        serviceAgentGuidance: primary.serviceAgentGuidance,
        serviceId: primary.serviceId,
        serviceIntakeOpen: primary.serviceIntakeOpen,
        serviceRevision: 1,
        slug: primary.slug,
        summary: primary.summary,
        workspaceId: primary.workspaceId,
      }),
    ),
    listWorkspaceServices: vi.fn<ServiceAuthoringApiClient['listWorkspaceServices']>(async () => ({
      items,
    })),
    updateWorkspaceDefaultPolicy:
      vi.fn<ServiceAuthoringApiClient['updateWorkspaceDefaultPolicy']>(),
    updateWorkspaceService: vi.fn<ServiceAuthoringApiClient['updateWorkspaceService']>(
      async (serviceId, patch) => {
        const target = items.find(s => s.serviceId === serviceId) ?? primary
        return {
          ...target,
          ...(patch.name ? { name: patch.name } : {}),
          ...(patch.addOnGroups
            ? { pricingBasis: { ...target.pricingBasis, addOnGroups: patch.addOnGroups } }
            : {}),
          ...(patch.requestFormConfig
            ? {
                requestForm: {
                  fields: patch.requestFormConfig.fields,
                  schemaVersion: 2,
                  serviceId: target.serviceId,
                  serviceRevision: target.serviceRevision + 1,
                },
              }
            : {}),
          serviceRevision: target.serviceRevision + 1,
        }
      },
    ),
    ...overrides,
  }
}

function renderFormWorkspace(
  api: ServiceAuthoringApiClient,
  searchParams = '?mode=form',
  onUrlUpdate?: (update: unknown) => void,
) {
  const queryClient = createAppQueryClient()
  return render(
    <NuqsTestingAdapter hasMemory searchParams={searchParams} onUrlUpdate={onUrlUpdate}>
      <CoreAppProviders queryClient={queryClient}>
        <ServiceAuthoringWorkspace api={api} />
      </CoreAppProviders>
    </NuqsTestingAdapter>,
  )
}

describe('RequestFormBuilder integration in ServiceAuthoringWorkspace', () => {
  it('supports CRUD across all 7 field types, keyboard reorder keeping stable fieldId, delete confirmation with undo, and keeps 5 system fields outside the builder', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    const { container } = renderFormWorkspace(api)

    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()
    // Zero decorative punctuation in authored UI
    expect(container.textContent).not.toMatch(/[\u00B7\u2022\u2014\u2013]/)

    // Toggle collapsible 5 core system fields outside builder
    await user.click(screen.getByRole('button', { name: /Lihat 5 field inti/i }))
    expect(screen.getByText('Deskripsi proyek')).toBeInTheDocument()
    expect(screen.getByText('Target tanggal selesai')).toBeInTheDocument()
    expect(screen.getByText('Perkiraan anggaran')).toBeInTheDocument()
    expect(screen.getByText('Lampiran umum brief')).toBeInTheDocument()
    expect(screen.getByText('Identitas akun dan revisi layanan')).toBeInTheDocument()

    // Add missing two variants (long_text and multiple_choice) so all 7 field types exist
    await user.click(screen.getByRole('button', { name: /^Teks panjang$/i }))
    await user.click(screen.getByRole('button', { name: /^Pilihan ganda$/i }))
    expect(screen.getByText(/Daftar pertanyaan \(7\)/i)).toBeInTheDocument()

    // Keyboard reorder: move first field down and verify focus stays on moved button
    const moveDownBtn = screen.getByRole('button', { name: /Turunkan urutan Judul proyek/i })
    moveDownBtn.focus()
    await user.keyboard('{Enter}')
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: /Turunkan urutan Judul proyek/i }),
    )

    // Delete a field via ConfirmDialog (role="alertdialog"), then restore with Urungkan
    await user.click(screen.getByRole('button', { name: /Hapus Tanggal acara/i }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: /Hapus pertanyaan/i }))
    expect(screen.getByText(/Daftar pertanyaan \(6\)/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Urungkan/i }))
    expect(screen.getByText(/Daftar pertanyaan \(7\)/i)).toBeInTheDocument()

    // Check revision compatibility panel (compatible reorder + optional fields added)
    await user.click(screen.getByRole('button', { name: /Cek perubahan revisi/i }))
    expect(screen.getByText(/Perubahan kompatibel dengan draf berjalan/i)).toBeInTheDocument()
    expect(screen.getByText(/Urutan pertanyaan "Judul proyek" dipindahkan/i)).toBeInTheDocument()

    // Save and verify PATCH sends ordered fields with stable fieldId preserved
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    expect(await screen.findByText(/Revisi aktif sekarang 2/i)).toBeInTheDocument()

    const updateSpy = vi.mocked(api.updateWorkspaceService)
    expect(updateSpy).toHaveBeenCalledTimes(1)
    const sentPatch = updateSpy.mock.calls[0]![1]
    expect(sentPatch.expectedServiceRevision).toBe(1)
    expect(sentPatch.requestFormConfig?.fields).toHaveLength(7)
    // Judul proyek kept its exact stable UUID even after moving to index 1
    expect(sentPatch.requestFormConfig?.fields[1]?.fieldId).toBe(FIELD_TEXT_ID)
  })

  it('preserves raw invalid constraint inputs across Builder <-> Client preview, blocks save, and recovers focus post-commit', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    renderFormWorkspace(api)
    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()

    // Select number field and enter non-finite raw text
    await user.click(screen.getByRole('button', { name: /^03 Jumlah varian poster/i }))
    const minInput = screen.getByLabelText(/Nilai minimal/i)
    await user.clear(minInput)
    await user.type(minInput, '1e500')
    expect(minInput).toHaveValue('1e500')

    // Switch Builder -> Client preview -> Builder; raw invalid text must stay intact
    await user.click(screen.getByRole('tab', { name: /Pratinjau klien/i }))
    expect(await screen.findByText(/Mode pratinjau klien untuk form brief/i)).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: /Builder form/i }))
    expect(screen.getByLabelText(/Nilai minimal/i)).toHaveValue('1e500')

    // Attempt save -> blocked with validation summary focused
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    const summary = await screen.findByText(/Perbaiki 1 bagian berikut sebelum menyimpan/i)
    expect(summary).toBeInTheDocument()
    expect(api.updateWorkspaceService).not.toHaveBeenCalled()

    // Click issue button -> focuses the exact invalid input
    await user.click(
      screen.getByRole('button', {
        name: /Nilai minimal "Jumlah varian poster" harus berupa angka valid/i,
      }),
    )
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/Nilai minimal/i))
    })
  })

  it('renders Client preview with linked public Add-ons exactly once, enforces shared 5-file limit non-mutatingly, and leaks zero private data or UUIDs', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    renderFormWorkspace(api)
    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()

    // Open choice field in Builder: quote_only Add-on must NEVER appear as a linkable option
    await user.click(screen.getByRole('button', { name: /^02 Kebutuhan file akhir/i }))
    const linkSelects = screen.getAllByLabelText(/Tautkan ke add-on publik/i)
    expect(linkSelects[0]!.textContent).not.toContain('RAHASIA_OPSI_QUOTE_ONLY')
    expect(linkSelects[0]!.textContent).toContain('Variasi ukuran banner cetak')

    // Switch to Client preview
    await user.click(screen.getByRole('tab', { name: /Pratinjau klien/i }))
    const previewPanel = await screen.findByRole('tabpanel')

    // Zero private options, private guidance, or internal UUIDs anywhere in preview DOM
    const html = previewPanel.innerHTML
    for (const forbidden of [
      'RAHASIA_OPSI_QUOTE_ONLY',
      'RAHASIA_LINKED_ADDON_GUIDANCE',
      'RAHASIA_QUOTE_ONLY_GUIDANCE',
      'RAHASIA_SERVICE_AGENT_GUIDANCE',
      'RAHASIA_POLICY_GUIDANCE',
      WORKSPACE_ID,
      POLICY_ID,
      SERVICE_A_ID,
      FIELD_TEXT_ID,
      FIELD_CHOICE_ID,
      OPT_COMMERCIAL_ID,
      ADDON_PUBLIC_LINKED_ID,
      ADDON_QUOTE_ONLY_ID,
    ]) {
      expect(html).not.toContain(forbidden)
    }

    // Linked Add-on appears under the form choice (NOT duplicated in standalone Add-ons)
    expect(within(previewPanel).getByText(/File sumber layer PSD\/AI/i)).toBeInTheDocument()
    // Unlinked public Add-on appears in standalone Add-ons
    expect(within(previewPanel).getByText('Variasi ukuran banner cetak')).toBeInTheDocument()

    // Select the linked choice option -> estimate adds +Rp150.000 and +2 hari kerja ONCE (Rp650.000 / 7 hari kerja)
    await user.click(within(previewPanel).getByLabelText(/Sertakan file layer terbuka/i))
    expect(within(previewPanel).getByText(/Rp650\.000/)).toBeInTheDocument()
    expect(within(previewPanel).getByText(/7 hari kerja/)).toBeInTheDocument()

    // Simulate shared 5-file limit: 2 contextual + 3 general = 5/5, 6th file button disabled
    const addContextualBtn = within(previewPanel).getByRole('button', {
      name: /Tambah contoh file untuk Referensi gaya visual/i,
    })
    const addGeneralBtn = within(previewPanel).getByRole('button', {
      name: /Tambah contoh lampiran umum/i,
    })
    await user.click(addContextualBtn)
    await user.click(addContextualBtn)
    expect(addContextualBtn).toBeDisabled()

    await user.click(addGeneralBtn)
    await user.click(addGeneralBtn)
    await user.click(addGeneralBtn)
    expect(addGeneralBtn).toBeDisabled()
    expect(
      within(previewPanel).getByText(/Kuota upload gabungan: 5 dari 5 file/i),
    ).toBeInTheDocument()

    // Submit button is strictly disabled and zero mutating API calls occurred
    expect(
      within(previewPanel).getByRole('button', { name: /Kirim brief \(nonaktif di pratinjau\)/i }),
    ).toBeDisabled()
    expect(api.updateWorkspaceService).not.toHaveBeenCalled()
    expect(api.createWorkspaceService).not.toHaveBeenCalled()
  })

  it('rejects stale/quote_only Add-on links and recovers with one-click Lepas tautan', async () => {
    const wsDefault = buildWorkspaceDefault()
    const baseService = buildServiceRecord(wsDefault)
    const brokenService: AuthorizedServiceAuthoringRecord = {
      ...baseService,
      requestForm: {
        ...baseService.requestForm,
        fields: baseService.requestForm.fields.map(f =>
          f.fieldId === FIELD_CHOICE_ID && f.answerType === 'choice'
            ? {
                ...f,
                options: f.options.map(o =>
                  o.optionId === OPT_STANDARD_ID ? { ...o, linkedAddOnId: ADDON_QUOTE_ONLY_ID } : o,
                ),
              }
            : f,
        ),
      },
    }
    const api = createFakeApi([brokenService])
    const user = userEvent.setup()

    renderFormWorkspace(api)
    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()

    // Attempt save -> blocked by stale/private link
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    expect(
      await screen.findByText(/Perbaiki \d+ bagian berikut sebelum menyimpan/i),
    ).toBeInTheDocument()
    expect(api.updateWorkspaceService).not.toHaveBeenCalled()

    // Navigate to broken choice field and click Lepas tautan
    await user.click(screen.getByRole('button', { name: /^02 Kebutuhan file akhir/i }))
    await user.click(screen.getByRole('button', { name: /^Lepas tautan$/i }))

    // Save now succeeds
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    expect(await screen.findByText(/Revisi aktif sekarang 2/i)).toBeInTheDocument()
  })

  it('gates validation details and 409 conflict diff out of Client preview DOM, reconciles 409 without overwriting server edits, and preserves draft on 401', async () => {
    const wsDefault = buildWorkspaceDefault()
    const serviceRev1 = buildServiceRecord(wsDefault)
    const serviceRev2ServerName: AuthorizedServiceAuthoringRecord = {
      ...serviceRev1,
      name: 'Poster Konser A3 Edisi Server',
      serviceAgentGuidance: 'RAHASIA_SERVER_CONFLICT_GUIDANCE',
      serviceRevision: 2,
    }

    let saveAttempt = 0
    const api = createFakeApi([serviceRev1], {
      getWorkspaceService: vi.fn<ServiceAuthoringApiClient['getWorkspaceService']>(
        async () => serviceRev2ServerName,
      ),
      updateWorkspaceService: vi.fn<ServiceAuthoringApiClient['updateWorkspaceService']>(
        async (_id, patch) => {
          saveAttempt += 1
          if (saveAttempt === 1) {
            throw new ApiError({
              code: 'service_revision_conflict',
              detail: 'Stale expectedServiceRevision',
              status: 409,
              title: 'Conflict',
            })
          }
          if (saveAttempt === 2) {
            throw new ApiError({
              code: 'unauthorized',
              detail: 'Session expired',
              status: 401,
              title: 'Unauthorized',
            })
          }
          return {
            ...serviceRev2ServerName,
            serviceRevision: 3,
            requestForm: {
              fields: patch.requestFormConfig?.fields ?? serviceRev2ServerName.requestForm.fields,
              schemaVersion: 2,
              serviceId: SERVICE_A_ID,
              serviceRevision: 3,
            },
          }
        },
      ),
    })

    const user = userEvent.setup()
    renderFormWorkspace(api)
    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()

    // Edit field label locally
    const labelInput = screen.getByLabelText(/Label pertanyaan/i)
    await user.clear(labelInput)
    await user.type(labelInput, 'Judul proyek revisi lokal')

    // First save hits 409 -> unsaved edit preserved
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    const conflictAlert = await screen.findByRole('alert')
    expect(conflictAlert).toHaveTextContent(/Revisi layanan sudah berubah/i)
    expect(screen.getByLabelText(/Label pertanyaan/i)).toHaveValue('Judul proyek revisi lokal')

    // Load comparison keeping draft -> server's concurrent name edit is adopted, local form edit preserved
    await user.click(
      screen.getByRole('button', { name: /Muat pembanding terbaru dan pertahankan draf kamu/i }),
    )
    expect(
      await screen.findByText(/Pembanding terbaru dari server \(Revisi 2\)/i),
    ).toBeInTheDocument()
    expect(screen.getByText('RAHASIA_SERVER_CONFLICT_GUIDANCE')).toBeInTheDocument()

    // Switch to Client preview -> private conflict card MUST be hidden from preview DOM!
    await user.click(screen.getByRole('tab', { name: /Pratinjau klien/i }))
    expect(screen.queryByText('RAHASIA_SERVER_CONFLICT_GUIDANCE')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Kembali ke Builder form/i })).toBeInTheDocument()

    // Return to Builder form -> second save hits 401 -> unsaved draft stays intact!
    await user.click(screen.getByRole('button', { name: /Kembali ke Builder form/i }))
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    const unauthAlert = await screen.findByRole('alert')
    expect(unauthAlert).toHaveTextContent(/Perlu masuk kembali/i)
    expect(screen.getByLabelText(/Label pertanyaan/i)).toHaveValue('Judul proyek revisi lokal')

    // Third save succeeds on revision 3 using expectedServiceRevision: 2
    await user.click(screen.getByRole('button', { name: /Coba simpan lagi/i }))
    expect(await screen.findByText(/Revisi aktif sekarang 3/i)).toBeInTheDocument()
    const thirdPatch = vi.mocked(api.updateWorkspaceService).mock.calls[2]![1]
    expect(thirdPatch.expectedServiceRevision).toBe(2)
  })

  it('ignores stale async save completion after switching to another Service and enforces hydration gate', async () => {
    const wsDefault = buildWorkspaceDefault()
    const serviceA = buildServiceRecord(wsDefault, {
      name: 'Layanan A',
      serviceId: SERVICE_A_ID,
      slug: 'layanan-a',
    })
    const serviceB = buildServiceRecord(wsDefault, {
      name: 'Layanan B',
      serviceId: SERVICE_B_ID,
      slug: 'layanan-b',
      requestForm: {
        schemaVersion: 2,
        serviceId: SERVICE_B_ID,
        serviceRevision: 1,
        fields: [
          {
            answerType: 'text',
            fieldId: '01950f50-0000-7000-8000-000000000299',
            label: 'Pertanyaan khusus B',
            presentation: { textStyle: 'short_text' },
            required: false,
          },
        ],
      },
    })

    let resolveList!: (val: { readonly items: readonly AuthorizedServiceAuthoringRecord[] }) => void
    const listPromise = new Promise<{
      readonly items: readonly AuthorizedServiceAuthoringRecord[]
    }>(res => {
      resolveList = res
    })

    let resolveSaveA!: (val: AuthorizedServiceAuthoringRecord) => void
    const saveAPromise = new Promise<AuthorizedServiceAuthoringRecord>(res => {
      resolveSaveA = res
    })

    const api = createFakeApi([serviceA, serviceB], {
      listWorkspaceServices: vi.fn(() => listPromise),
      updateWorkspaceService: vi.fn(() => saveAPromise),
    })

    const user = userEvent.setup()
    renderFormWorkspace(api)

    // Hydration gate: loading skeleton stays visible until both queries resolve
    expect(screen.getByText(/Memuat konfigurasi layanan/i)).toBeInTheDocument()

    await act(async () => {
      resolveList({ items: [serviceA, serviceB] })
      await Promise.resolve()
    })

    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()

    // Edit Service A and start slow save
    const labelInput = screen.getByLabelText(/Label pertanyaan/i)
    await user.clear(labelInput)
    await user.type(labelInput, 'Label sementara A')
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))

    // Switch to Service B while Service A save is still in-flight
    const serviceNav = screen.getByRole('navigation', { name: /Daftar layanan ruang kerja/i })
    await user.click(within(serviceNav).getByRole('button', { name: /Layanan B/i }))
    expect(await screen.findByDisplayValue('Pertanyaan khusus B')).toBeInTheDocument()

    // Resolve slow Service A save -> must NOT overwrite Service B's form draft!
    await act(async () => {
      resolveSaveA({ ...serviceA, serviceRevision: 2 })
      await Promise.resolve()
    })

    expect(screen.getByDisplayValue('Pertanyaan khusus B')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('Label sementara A')).not.toBeInTheDocument()
  })

  it('omits detailed private validation errors from Client preview while in form mode and returns to Builder form', async () => {
    const wsDefault = buildWorkspaceDefault()
    const baseService = buildServiceRecord(wsDefault)
    const invalidQuoteOnlyService: AuthorizedServiceAuthoringRecord = {
      ...baseService,
      pricingBasis: {
        ...baseService.pricingBasis,
        addOnGroups: baseService.pricingBasis.addOnGroups.map(group => ({
          ...group,
          options: group.options.map(opt =>
            opt.addOnId === ADDON_QUOTE_ONLY_ID ? { ...opt, maxQuantity: 0 } : opt,
          ),
        })),
      },
    }
    const api = createFakeApi([invalidQuoteOnlyService])
    const user = userEvent.setup()

    renderFormWorkspace(api, '?mode=form&tab=preview')
    expect(await screen.findByText(/Mode pratinjau klien untuk form brief/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Ada 1 bagian yang perlu diperbaiki sebelum menyimpan/i)
    // Private quote_only option label MUST NOT leak into Client preview validation alert
    expect(alert.textContent).not.toContain('RAHASIA_OPSI_QUOTE_ONLY')
    expect(
      within(alert).getByRole('button', { name: /Kembali ke Builder form/i }),
    ).toBeInTheDocument()
  })

  it('contains zero decorative middle dots, substitute bullets, or em/en dashes in authored builder messages', () => {
    const strings = collectStringValues(requestFormBuilderMessages)
    expect(strings.length).toBeGreaterThan(20)
    for (const value of strings) {
      expect(value).not.toMatch(/[\u00B7\u2022\u2014\u2013]/)
    }
  })
})
