import type {
  AuthorizedServiceAuthoringRecord,
  AuthorizedServiceRevisionSnapshot,
  ServiceAuthoringApiClient,
  WorkspaceDefaultPolicy,
} from '@/lib/api/service-authoring-v2'

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

  it('restores deleted field with its raw invalid inputs without clobbering later edits and invalidates undo on service switch or save', async () => {
    const wsDefault = buildWorkspaceDefault()
    const serviceA = buildServiceRecord(wsDefault, { name: 'Layanan A', serviceId: SERVICE_A_ID })
    const serviceB = buildServiceRecord(wsDefault, {
      name: 'Layanan B',
      serviceId: SERVICE_B_ID,
      slug: 'layanan-b',
    })
    const api = createFakeApi([serviceA, serviceB])
    const user = userEvent.setup()

    renderFormWorkspace(api)
    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()

    // Enter raw invalid number bound on field 03, then delete field 03
    await user.click(screen.getByRole('button', { name: /^03 Jumlah varian poster/i }))
    const minInput = screen.getByLabelText(/Nilai minimal/i)
    await user.clear(minInput)
    await user.type(minInput, '1e500')
    expect(minInput).toHaveValue('1e500')

    await user.click(screen.getByRole('button', { name: /Hapus Jumlah varian poster/i }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: /Hapus pertanyaan/i }))
    expect(screen.getByText(/Daftar pertanyaan \(4\)/i)).toBeInTheDocument()

    // Edit an unrelated field (Judul proyek) AFTER deletion
    const labelInput = screen.getByLabelText(/Label pertanyaan/i)
    await user.clear(labelInput)
    await user.type(labelInput, 'Judul proyek tetap terjaga')

    // Click Urungkan -> restores deleted field AND its raw '1e500', while preserving the unrelated edit!
    await user.click(screen.getByRole('button', { name: /Urungkan/i }))
    expect(screen.getByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Nilai minimal/i)).toHaveValue('1e500')
    expect(
      screen.getByRole('button', { name: /^01 Judul proyek tetap terjaga/i }),
    ).toBeInTheDocument()

    // Save is still blocked because restored '1e500' raw input is active
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    expect(
      await screen.findByText(/Perbaiki 1 bagian berikut sebelum menyimpan/i),
    ).toBeInTheDocument()
    expect(api.updateWorkspaceService).not.toHaveBeenCalled()

    // Delete Tanggal acara, then switch to Service B -> undo banner must be invalidated
    await user.click(screen.getByRole('button', { name: /Hapus Tanggal acara/i }))
    const secondDialog = await screen.findByRole('alertdialog')
    await user.click(within(secondDialog).getByRole('button', { name: /Hapus pertanyaan/i }))
    expect(screen.getByRole('button', { name: /Urungkan/i })).toBeInTheDocument()

    const serviceNav = screen.getByRole('navigation', { name: /Daftar layanan ruang kerja/i })
    await user.click(within(serviceNav).getByRole('button', { name: /Layanan B/i }))
    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Urungkan/i })).not.toBeInTheDocument()
  })

  it('supports standalone Add-on maxQuantity stepper and shows neutral incomplete estimate when required group is unselected', async () => {
    const wsDefault = buildWorkspaceDefault()
    const baseService = buildServiceRecord(wsDefault)
    const serviceWithRequiredGroup: AuthorizedServiceAuthoringRecord = {
      ...baseService,
      pricingBasis: {
        ...baseService.pricingBasis,
        addOnGroups: [
          ...baseService.pricingBasis.addOnGroups.map(group => ({
            ...group,
            options: group.options.map(opt =>
              opt.addOnId === ADDON_PUBLIC_UNLINKED_ID
                ? {
                    ...opt,
                    additionalTurnaround: { enabled: true, workingDaysPerUnit: 1 },
                    maxQuantity: 3,
                  }
                : opt,
            ),
          })),
          {
            groupId: '01950f50-0000-7000-8000-000000000199',
            label: 'Paket ukuran cetak wajib',
            required: true,
            selectionMode: 'single',
            options: [
              {
                additionalTurnaround: { enabled: false },
                addOnId: '01950f50-0000-7000-8000-000000000198',
                defaultQuantity: 1,
                label: 'Standar A3',
                maxQuantity: 1,
                unitRule: { kind: 'fixed', unitAmount: { amount: 0, currency: 'IDR' } },
                visibility: 'client_selectable',
              },
            ],
          },
        ],
      },
    }
    const api = createFakeApi([serviceWithRequiredGroup])
    const user = userEvent.setup()

    renderFormWorkspace(api, '?mode=form&tab=preview')
    const previewPanel = await screen.findByRole('tabpanel')

    // Select optional standalone Add-on (maxQuantity: 3, Rp100.000/unit, +1 day/unit) while required group is unselected
    await user.click(
      within(previewPanel).getByRole('checkbox', { name: 'Variasi ukuran banner cetak' }),
    )
    expect(within(previewPanel).getByText(/Estimasi belum lengkap/i)).toBeInTheDocument()
    expect(within(previewPanel).queryByText(/^Total estimasi$/)).not.toBeInTheDocument()

    // Select the required standalone option -> estimate becomes valid (Rp500k + Rp100k = Rp600k, 6 hari kerja)
    await user.click(within(previewPanel).getByRole('checkbox', { name: 'Standar A3' }))
    expect(within(previewPanel).getByText(/^Total estimasi$/)).toBeInTheDocument()
    expect(within(previewPanel).getByText(/Rp600\.000/)).toBeInTheDocument()
    expect(within(previewPanel).getByText(/6 hari kerja/)).toBeInTheDocument()

    // Increase standalone Add-on quantity from 1 -> 2 -> 3 (capped at maxQuantity=3)
    const incBtn = within(previewPanel).getByRole('button', {
      name: /Tambah jumlah Variasi ukuran banner cetak/i,
    })
    await user.click(incBtn)
    await user.click(incBtn)
    expect(incBtn).toBeDisabled()
    expect(within(previewPanel).getByText(/Rp800\.000/)).toBeInTheDocument()
    expect(within(previewPanel).getByText(/8 hari kerja/)).toBeInTheDocument()
    expect(within(previewPanel).getByText(/Variasi ukuran banner cetak x3/i)).toBeInTheDocument()
  })

  it('preserves custom slug touched state across service <-> form mode switches for a new unsaved service', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    renderFormWorkspace(api, '?mode=service')
    expect(await screen.findByLabelText(/Nama layanan/i)).toBeInTheDocument()

    // Start new unsaved service
    await user.click(screen.getByRole('button', { name: /Buat layanan baru/i }))

    const nameInput = screen.getByLabelText(/Nama layanan/i)
    const slugInput = screen.getByLabelText(/Slug tautan layanan/i)
    await user.type(nameInput, 'Paket Logo')
    await user.clear(slugInput)
    await user.type(slugInput, 'slug-kustom-saya')
    expect(slugInput).toHaveValue('slug-kustom-saya')

    // Switch to Form brief and back to Harga dan aturan
    const modeNav = screen.getByRole('navigation', { name: /Bagian pengaturan layanan/i })
    await user.click(within(modeNav).getByRole('button', { name: /Form brief/i }))
    expect(await screen.findByText(/Daftar pertanyaan \(0\)/i)).toBeInTheDocument()

    await user.click(within(modeNav).getByRole('button', { name: /Harga dan aturan/i }))
    const nameInputAfter = await screen.findByLabelText(/Nama layanan/i)
    await user.type(nameInputAfter, ' Premium')
    expect(screen.getByLabelText(/Slug tautan layanan/i)).toHaveValue('slug-kustom-saya')
  })

  it('resets Client preview answers and simulated file quota when switching active service', async () => {
    const wsDefault = buildWorkspaceDefault()
    const serviceA = buildServiceRecord(wsDefault, { name: 'Layanan A', serviceId: SERVICE_A_ID })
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
            fieldId: '01950f50-0000-7000-8000-000000000288',
            label: 'Nama acara B',
            presentation: { textStyle: 'short_text' },
            required: false,
          },
        ],
      },
    })
    const api = createFakeApi([serviceA, serviceB])
    const user = userEvent.setup()

    renderFormWorkspace(api, '?mode=form&tab=preview')
    const previewPanel = await screen.findByRole('tabpanel')

    // Fill text answer and add 2 files under Service A
    const fieldAInput = within(previewPanel).getByLabelText(/Judul proyek/i)
    await user.type(fieldAInput, 'Jawaban khusus layanan A')
    const addGeneralBtn = within(previewPanel).getByRole('button', {
      name: /Tambah contoh lampiran umum/i,
    })
    await user.click(addGeneralBtn)
    await user.click(addGeneralBtn)
    expect(
      within(previewPanel).getByText(/Kuota upload gabungan: 2 dari 5 file/i),
    ).toBeInTheDocument()

    // Switch to Service B while preview tab stays open
    const serviceNav = screen.getByRole('navigation', { name: /Daftar layanan ruang kerja/i })
    await user.click(within(serviceNav).getByRole('button', { name: /Layanan B/i }))

    const fieldBInput = await within(previewPanel).findByLabelText(/Nama acara B/i)
    expect(fieldBInput).toHaveValue('')
    expect(
      within(previewPanel).getByText(/Kuota upload gabungan: 0 dari 5 file/i),
    ).toBeInTheDocument()
  })

  it('preserves raw-only invalid edits in 409 conflict reconciliation until designer explicitly applies server values', async () => {
    const wsDefault = buildWorkspaceDefault()
    const baseService = buildServiceRecord(wsDefault)
    const serverUpdated: AuthorizedServiceAuthoringRecord = {
      ...baseService,
      serviceRevision: 2,
      requestForm: {
        ...baseService.requestForm,
        serviceRevision: 2,
        fields: baseService.requestForm.fields.map(field =>
          field.fieldId === FIELD_TEXT_ID
            ? { ...field, label: 'Judul proyek versi server' }
            : field,
        ),
      },
    }

    const api = createFakeApi([baseService], {
      getWorkspaceService: vi.fn(async () => serverUpdated),
      updateWorkspaceService: vi.fn(async () => {
        throw new ApiError({
          code: 'service_revision_conflict',
          detail: 'Stale expectedServiceRevision',
          status: 409,
          title: 'Conflict',
        })
      }),
    })
    const user = userEvent.setup()

    renderFormWorkspace(api, '?mode=service')
    const nameInput = await screen.findByLabelText(/Nama layanan/i)

    // Edit service name locally (leaving addOnGroupsAndForm untouched structurally) and trigger 409 conflict
    await user.clear(nameInput)
    await user.type(nameInput, 'Poster Konser A3 Lokal')
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    expect(
      await screen.findByRole('button', {
        name: /Muat pembanding terbaru dan pertahankan draf kamu/i,
      }),
    ).toBeInTheDocument()

    // Switch to Form brief and enter raw-only invalid bound '1e500' via a single change event
    // so structured requestFormConfig stays identical to originRecord
    const modeNav = screen.getByRole('navigation', { name: /Bagian pengaturan layanan/i })
    await user.click(within(modeNav).getByRole('button', { name: /Form brief/i }))
    await user.click(screen.getByRole('button', { name: /^03 Jumlah varian poster/i }))
    const minInput = screen.getByLabelText(/Nilai minimal/i)
    fireEvent.change(minInput, { target: { value: '1e500' } })
    expect(minInput).toHaveValue('1e500')

    // Load comparison keeping draft -> raw-only edit must NOT be silently cleared
    await user.click(
      screen.getByRole('button', {
        name: /Muat pembanding terbaru dan pertahankan draf kamu/i,
      }),
    )
    expect(
      await screen.findByRole('button', { name: /Pertahankan draf saya untuk bidang bentrok/i }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText(/Nilai minimal/i)).toHaveValue('1e500')

    // Choosing Pertahankan draf saya keeps '1e500' intact
    await user.click(
      screen.getByRole('button', { name: /Pertahankan draf saya untuk bidang bentrok/i }),
    )
    expect(screen.getByLabelText(/Nilai minimal/i)).toHaveValue('1e500')
  })

  it('consumes pending validation focus once and does not replay it when re-selecting the field later', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    renderFormWorkspace(api)
    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()

    // Clear label on Question A, trigger validation error, click issue link to focus label input
    const labelInput = screen.getByLabelText(/Label pertanyaan/i)
    await user.clear(labelInput)
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))

    const issueLink = await screen.findByRole('button', {
      name: /Isi label pertanyaan ke-1/i,
    })
    await user.click(issueLink)
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/Label pertanyaan/i))
    })

    // Select Question B, then re-select Question A -> focus must stay on Question A's list button
    await user.click(screen.getByRole('button', { name: /^02 Kebutuhan file akhir/i }))
    const fieldAButton = screen.getByRole('button', { name: /^01 Pertanyaan tanpa label/i })
    await user.click(fieldAButton)
    expect(document.activeElement).toBe(fieldAButton)
  })

  it('clears multiple raw bounds atomically on ChoiceFieldEditor mode switch and clears validation error immediately on valid fix', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    renderFormWorkspace(api)
    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()

    // Add a multiple_choice field and put invalid raw values in BOTH minSelections and maxSelections
    await user.click(screen.getByRole('button', { name: /^Pilihan ganda$/i }))
    const minSelInput = screen.getByLabelText(/Minimal pilihan/i)
    const maxSelInput = screen.getByLabelText(/Maksimal pilihan/i)
    await user.type(minSelInput, 'abc')
    await user.type(maxSelInput, 'xyz')

    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    expect(
      await screen.findByText(/Perbaiki 2 bagian berikut sebelum menyimpan/i),
    ).toBeInTheDocument()

    // Switch mode multiple -> single -> back to multiple: BOTH raw keys must be gone and validation cleared
    const modeSelect = screen.getByLabelText(/Mode pilihan/i)
    await user.selectOptions(modeSelect, 'single')
    expect(
      screen.queryByText(/Perbaiki \d+ bagian berikut sebelum menyimpan/i),
    ).not.toBeInTheDocument()

    await user.selectOptions(modeSelect, 'multiple')
    expect(screen.getByLabelText(/Minimal pilihan/i)).toHaveValue('')
    expect(screen.getByLabelText(/Maksimal pilihan/i)).toHaveValue('')

    // Save now succeeds without stale minSelections blocking it
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    expect(await screen.findByText(/Revisi aktif sekarang 2/i)).toBeInTheDocument()

    // Also verify valid correction of invalid raw number bound clears validation error immediately
    await user.click(screen.getByRole('button', { name: /^03 Jumlah varian poster/i }))
    const minNumInput = screen.getByLabelText(/Nilai minimal/i)
    await user.clear(minNumInput)
    await user.type(minNumInput, '1e500')
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    expect(
      await screen.findByText(/Perbaiki 1 bagian berikut sebelum menyimpan/i),
    ).toBeInTheDocument()

    await user.clear(minNumInput)
    await user.type(minNumInput, '2')
    expect(
      screen.queryByText(/Perbaiki 1 bagian berikut sebelum menyimpan/i),
    ).not.toBeInTheDocument()
  })

  it('enforces single-selection group exclusivity across linked form choice and standalone Add-on in both orders', async () => {
    const wsDefault = buildWorkspaceDefault()
    const baseService = buildServiceRecord(wsDefault)
    const serviceWithMixedSingleGroup: AuthorizedServiceAuthoringRecord = {
      ...baseService,
      pricingBasis: {
        ...baseService.pricingBasis,
        addOnGroups: [
          {
            groupId: '01950f50-0000-7000-8000-000000000401',
            label: 'Paket file keluaran',
            required: false,
            selectionMode: 'single',
            options: [
              {
                additionalTurnaround: { enabled: true, workingDaysPerUnit: 2 },
                addOnId: ADDON_PUBLIC_LINKED_ID,
                defaultQuantity: 1,
                label: 'File sumber layer PSD/AI',
                linkedFormChoice: { fieldId: FIELD_CHOICE_ID, optionId: OPT_COMMERCIAL_ID },
                maxQuantity: 1,
                unitRule: { kind: 'fixed', unitAmount: { amount: 150_000, currency: 'IDR' } },
                visibility: 'client_selectable',
              },
              {
                additionalTurnaround: { enabled: true, workingDaysPerUnit: 1 },
                addOnId: ADDON_PUBLIC_UNLINKED_ID,
                defaultQuantity: 1,
                label: 'Paket cetak resolusi tinggi',
                maxQuantity: 1,
                unitRule: { kind: 'fixed', unitAmount: { amount: 100_000, currency: 'IDR' } },
                visibility: 'client_selectable',
              },
            ],
          },
        ],
      },
    }

    const api = createFakeApi([serviceWithMixedSingleGroup])
    const user = userEvent.setup()

    renderFormWorkspace(api, '?mode=form&tab=preview')
    const previewPanel = await screen.findByRole('tabpanel')

    const linkedRadio = within(previewPanel).getByLabelText(/Sertakan file layer terbuka/i)
    const standaloneCheckbox = within(previewPanel).getByRole('checkbox', {
      name: 'Paket cetak resolusi tinggi',
    })

    // Order 1: select linked option A (+Rp150k, +2 days) -> then select standalone option B (+Rp100k, +1 day)
    await user.click(linkedRadio)
    expect(linkedRadio).toBeChecked()
    expect(within(previewPanel).getByText(/Rp650\.000/)).toBeInTheDocument()
    expect(within(previewPanel).queryByText(/Estimasi belum lengkap/i)).not.toBeInTheDocument()

    await user.click(standaloneCheckbox)
    expect(standaloneCheckbox).toBeChecked()
    expect(linkedRadio).not.toBeChecked()
    expect(within(previewPanel).getByText(/^Total estimasi$/)).toBeInTheDocument()
    expect(within(previewPanel).getByText(/Rp600\.000/)).toBeInTheDocument()
    expect(within(previewPanel).getByText(/6 hari kerja/)).toBeInTheDocument()
    expect(within(previewPanel).queryByText(/Estimasi belum lengkap/i)).not.toBeInTheDocument()

    // Order 2: with standalone option B selected -> select linked option A again -> B clears, estimate stays valid
    await user.click(linkedRadio)
    expect(linkedRadio).toBeChecked()
    expect(standaloneCheckbox).not.toBeChecked()
    expect(within(previewPanel).getByText(/^Total estimasi$/)).toBeInTheDocument()
    expect(within(previewPanel).getByText(/Rp650\.000/)).toBeInTheDocument()
    expect(within(previewPanel).getByText(/7 hari kerja/)).toBeInTheDocument()
    expect(within(previewPanel).queryByText(/Estimasi belum lengkap/i)).not.toBeInTheDocument()
  })

  it('reopens field inspector and focuses the invalid control when clicking a validation link while revision impact panel is open', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    renderFormWorkspace(api)
    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()

    // Clear label on the already-selected Question A, then switch right pane to Cek perubahan revisi
    const labelInput = screen.getByLabelText(/Label pertanyaan/i)
    await user.clear(labelInput)
    await user.click(screen.getByRole('button', { name: /Cek perubahan revisi/i }))
    expect(screen.queryByLabelText(/Label pertanyaan/i)).not.toBeInTheDocument()
    expect(screen.getByText(/Cek dampak perubahan revisi/i)).toBeInTheDocument()

    // Attempt save -> click validation issue link for already-selected Question A
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    const issueLink = await screen.findByRole('button', {
      name: /Isi label pertanyaan ke-1/i,
    })
    await user.click(issueLink)

    // Inspector reopens, revision panel closes, and label input receives focus
    const reopenedLabelInput = await screen.findByLabelText(/Label pertanyaan/i)
    expect(screen.queryByText(/Cek dampak perubahan revisi/i)).not.toBeInTheDocument()
    await waitFor(() => {
      expect(document.activeElement).toBe(reopenedLabelInput)
    })

    // Confirm one-shot focus consumption still holds when switching away and back
    await user.click(screen.getByRole('button', { name: /^02 Kebutuhan file akhir/i }))
    const fieldAButton = screen.getByRole('button', { name: /^01 Pertanyaan tanpa label/i })
    await user.click(fieldAButton)
    expect(document.activeElement).toBe(fieldAButton)
  })

  it('moves keyboard reorder focus to an enabled button at first and last indices while preserving direction in the middle', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    renderFormWorkspace(api)
    expect(await screen.findByText(/Daftar pertanyaan \(5\)/i)).toBeInTheDocument()

    // Move index 1 (Kebutuhan file akhir) UP to index 0 -> move-up becomes disabled, focus moves to enabled move-down
    const moveUpSecond = screen.getByRole('button', {
      name: /Naikkan urutan Kebutuhan file akhir/i,
    })
    moveUpSecond.focus()
    await user.keyboard('{Enter}')
    const moveDownNowFirst = screen.getByRole('button', {
      name: /Turunkan urutan Kebutuhan file akhir/i,
    })
    expect(moveDownNowFirst).toBeEnabled()
    expect(document.activeElement).toBe(moveDownNowFirst)

    // Move index 0 DOWN to index 1 (middle) -> direction stays 'down'
    await user.keyboard('{Enter}')
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: /Turunkan urutan Kebutuhan file akhir/i }),
    )

    // Move index 3 (Tanggal acara) DOWN to last index 4 -> move-down becomes disabled, focus moves to enabled move-up
    const moveDownFourth = screen.getByRole('button', { name: /Turunkan urutan Tanggal acara/i })
    moveDownFourth.focus()
    await user.keyboard('{Enter}')
    const moveUpNowLast = screen.getByRole('button', { name: /Naikkan urutan Tanggal acara/i })
    expect(moveUpNowLast).toBeEnabled()
    expect(document.activeElement).toBe(moveUpNowLast)
  })

  it('enforces maxSelections on multiple_choice preview and does not clear unrelated standalone single-group selection when an addition is rejected', async () => {
    const wsDefault = buildWorkspaceDefault()
    const baseService = buildServiceRecord(wsDefault)
    const multiFieldId = '01950f50-0000-7000-8000-000000000250'
    const optAId = '01950f50-0000-7000-8000-000000000351'
    const optBId = '01950f50-0000-7000-8000-000000000352'
    const optCId = '01950f50-0000-7000-8000-000000000353'
    const addOnAId = '01950f50-0000-7000-8000-000000000451'
    const addOnBId = '01950f50-0000-7000-8000-000000000452'
    const addOnCId = '01950f50-0000-7000-8000-000000000453'
    const standaloneSingleId = '01950f50-0000-7000-8000-000000000454'

    const serviceWithMaxSelections: AuthorizedServiceAuthoringRecord = {
      ...baseService,
      pricingBasis: {
        ...baseService.pricingBasis,
        addOnGroups: [
          {
            groupId: '01950f50-0000-7000-8000-000000000450',
            label: 'Ekstra format ganda',
            required: false,
            selectionMode: 'multiple',
            options: [
              {
                additionalTurnaround: { enabled: false },
                addOnId: addOnAId,
                defaultQuantity: 1,
                label: 'Ekstra format A',
                linkedFormChoice: { fieldId: multiFieldId, optionId: optAId },
                maxQuantity: 1,
                unitRule: { kind: 'fixed', unitAmount: { amount: 100_000, currency: 'IDR' } },
                visibility: 'client_selectable',
              },
              {
                additionalTurnaround: { enabled: false },
                addOnId: addOnBId,
                defaultQuantity: 1,
                label: 'Ekstra format B',
                linkedFormChoice: { fieldId: multiFieldId, optionId: optBId },
                maxQuantity: 1,
                unitRule: { kind: 'fixed', unitAmount: { amount: 150_000, currency: 'IDR' } },
                visibility: 'client_selectable',
              },
            ],
          },
          {
            groupId: '01950f50-0000-7000-8000-000000000460',
            label: 'Lisensi tunggal',
            required: false,
            selectionMode: 'single',
            options: [
              {
                additionalTurnaround: { enabled: false },
                addOnId: addOnCId,
                defaultQuantity: 1,
                label: 'Lisensi komersial tertaut',
                linkedFormChoice: { fieldId: multiFieldId, optionId: optCId },
                maxQuantity: 1,
                unitRule: { kind: 'fixed', unitAmount: { amount: 200_000, currency: 'IDR' } },
                visibility: 'client_selectable',
              },
              {
                additionalTurnaround: { enabled: false },
                addOnId: standaloneSingleId,
                defaultQuantity: 1,
                label: 'Lisensi cetak mandiri',
                maxQuantity: 1,
                unitRule: { kind: 'fixed', unitAmount: { amount: 75_000, currency: 'IDR' } },
                visibility: 'client_selectable',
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
            answerType: 'choice',
            constraints: { maxSelections: 1 },
            fieldId: multiFieldId,
            label: 'Pilih satu kebutuhan tambahan',
            required: false,
            selectionMode: 'multiple',
            options: [
              { label: 'Opsi A', linkedAddOnId: addOnAId, optionId: optAId },
              { label: 'Opsi B', linkedAddOnId: addOnBId, optionId: optBId },
              { label: 'Opsi C', linkedAddOnId: addOnCId, optionId: optCId },
            ],
          },
        ],
      },
    }

    const api = createFakeApi([serviceWithMaxSelections])
    const user = userEvent.setup()

    renderFormWorkspace(api, '?mode=form&tab=preview')
    const previewPanel = await screen.findByRole('tabpanel')

    const checkboxA = within(previewPanel).getByRole('checkbox', { name: 'Opsi A' })
    const checkboxB = within(previewPanel).getByRole('checkbox', { name: 'Opsi B' })
    const checkboxC = within(previewPanel).getByRole('checkbox', { name: 'Opsi C' })
    const standaloneLicense = within(previewPanel).getByRole('checkbox', {
      name: 'Lisensi cetak mandiri',
    })

    // 1. Select Opsi A (+Rp100k -> Rp600k), then try selecting Opsi B -> rejected by maxSelections: 1
    await user.click(checkboxA)
    expect(checkboxA).toBeChecked()
    expect(within(previewPanel).getByText(/Rp600\.000/)).toBeInTheDocument()

    await user.click(checkboxB)
    expect(checkboxA).toBeChecked()
    expect(checkboxB).not.toBeChecked()
    expect(within(previewPanel).getByText(/Rp600\.000/)).toBeInTheDocument()

    // 2. Boundary case: select standalone single-group option (+Rp75k -> Rp675k), then click Opsi C (linked to same single group)
    // Because maxSelections: 1 is already full with unrelated Opsi A, Opsi C is rejected AND standaloneLicense must stay checked!
    await user.click(standaloneLicense)
    expect(standaloneLicense).toBeChecked()
    expect(within(previewPanel).getByText(/Rp675\.000/)).toBeInTheDocument()

    await user.click(checkboxC)
    expect(checkboxC).not.toBeChecked()
    expect(checkboxA).toBeChecked()
    expect(standaloneLicense).toBeChecked()
    expect(within(previewPanel).getByText(/Rp675\.000/)).toBeInTheDocument()

    // 3. Uncheck Opsi A, then select Opsi B -> succeeds (+Rp150k + Rp75k = Rp725k)
    await user.click(checkboxA)
    expect(checkboxA).not.toBeChecked()
    await user.click(checkboxB)
    expect(checkboxB).toBeChecked()
    expect(within(previewPanel).getByText(/Rp725\.000/)).toBeInTheDocument()
  })
})
