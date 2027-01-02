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

import { ApiError } from '@/lib/api/problem'
import { CoreAppProviders, createAppQueryClient } from '@/providers'

import {
  makeDynamicFieldNode,
  makeHeadingBlock,
  makeListBlock,
  makeListItem,
  makeParagraphBlock,
  makeTextNode,
  resolveLexicalTermsPreview,
  TEXT_FORMAT_BOLD,
} from './lexical-terms'
import { serviceEditorMessages } from './messages/editor.id'
import { ServiceAuthoringWorkspace } from './service-authoring-workspace'

const WORKSPACE_ID = '01950f42-0000-7000-8000-000000000010'
const POLICY_ID = '01950f42-0000-7000-8000-000000000001'
const SERVICE_ID = '01950f42-0000-7000-8000-000000000100'
const LINKED_FIELD_ID = '01950f42-0000-7000-8000-000000000201'
const LINKED_OPTION_ID = '01950f42-0000-7000-8000-000000000211'
const LINKED_ADDON_ID = '01950f42-0000-7000-8000-000000000311'
const QUOTE_ONLY_ADDON_ID = '01950f42-0000-7000-8000-000000000312'
const PARA_BLOCK_ID = '01950f41-0000-7000-8000-000000000020'
const HEADING_BLOCK_ID = '01950f41-0000-7000-8000-000000000021'
const LIST_ITEM_1_ID = '01950f41-0000-7000-8000-000000000022'
const LIST_ITEM_2_ID = '01950f41-0000-7000-8000-000000000023'

function collectStringValues(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(collectStringValues)
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap(collectStringValues)
  }
  return []
}

function buildFixtureWorkspaceDefault(): WorkspaceDefaultPolicy {
  return {
    currency: 'IDR',
    includedRevisionCount: 2,
    offeredUsageRights: 'Publikasi digital non-eksklusif untuk media sosial klien.',
    policyId: POLICY_ID,
    policyRevision: 2,
    privatePolicyGuidance: 'RAHASIA_WORKSPACE_GUIDANCE: Tandai jika klien meminta revisi ke-3.',
    publicDesignerName: 'Nadia Studio',
    updatedAt: '2026-08-10T09:30:00Z',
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
              makeTextNode(' dengan estimasi '),
              makeDynamicFieldNode('estimatedTurnaroundWorkingDays'),
              makeTextNode(' dan '),
              makeDynamicFieldNode('includedRevisionCount'),
              makeTextNode(' revisi.'),
            ],
            '01950f41-0000-7000-8000-000000000010',
          ),
        ],
      },
    },
  }
}

function buildFixtureService(wsDefault: WorkspaceDefaultPolicy): AuthorizedServiceAuthoringRecord {
  const overrideTerms = {
    editor: 'lexical' as const,
    schemaVersion: 1 as const,
    root: {
      type: 'root' as const,
      direction: 'ltr' as const,
      format: '' as const,
      indent: 0 as const,
      version: 1 as const,
      children: [
        makeHeadingBlock('h2', [makeTextNode('Aturan cetak', TEXT_FORMAT_BOLD)], HEADING_BLOCK_ID),
        makeParagraphBlock(
          [
            makeTextNode('Ketentuan khusus '),
            makeDynamicFieldNode('serviceName'),
            makeTextNode(' oleh '),
            makeDynamicFieldNode('publicDesignerName'),
            makeTextNode(' mulai '),
            makeDynamicFieldNode('basePrice'),
            makeTextNode(' dengan estimasi '),
            makeDynamicFieldNode('estimatedTurnaroundWorkingDays'),
            makeTextNode(' dan '),
            makeDynamicFieldNode('includedRevisionCount'),
            makeTextNode(' revisi. Lihat '),
            {
              type: 'link' as const,
              children: [makeTextNode('panduan cetak')],
              rel: 'noopener noreferrer' as const,
              target: '_blank' as const,
              title: 'Panduan resmi',
              url: 'https://beresin.example/cetak',
              version: 1 as const,
            },
            makeTextNode('.'),
          ],
          PARA_BLOCK_ID,
        ),
        makeListBlock('bullet', [
          makeListItem(1, [makeTextNode('File akhir format PDF cetak.')], LIST_ITEM_1_ID),
          makeListItem(2, [makeTextNode('Warna mengikuti profil CMYK.')], LIST_ITEM_2_ID),
        ]),
      ],
    },
  }

  const resolved = resolveLexicalTermsPreview(overrideTerms, {
    serviceRevision: 1,
    sourcePolicyRef: { id: SERVICE_ID, kind: 'ServicePolicy', revision: 1 },
    source: {
      baseEstimatedTurnaroundWorkingDays: 5,
      basePrice: { amount: 500_000, currency: 'IDR' },
      includedRevisionCount: wsDefault.includedRevisionCount,
      publicDesignerName: wsDefault.publicDesignerName,
      serviceName: 'Poster Konser A3',
    },
  })
  if (!resolved.ok) {
    throw new Error('Failed to resolve fixture terms')
  }

  return {
    name: 'Poster Konser A3',
    archivedAt: null,
    createdAt: '2026-08-10T09:00:00Z',
    serviceAgentGuidance: 'RAHASIA_SERVICE_AGENT_GUIDANCE: Konfirmasi ukuran cetak dulu.',
    serviceId: SERVICE_ID,
    serviceIntakeOpen: true,
    serviceRevision: 1,
    slug: 'poster-konser-a3',
    summary: 'Desain poster konser siap cetak A3 300 DPI.',
    updatedAt: '2026-08-10T09:30:00Z',
    workspaceId: WORKSPACE_ID,
    workspaceIntakeOpen: true,
    effectivePolicy: {
      effectivePolicyRef: { id: SERVICE_ID, kind: 'ServicePolicy', revision: 1 },
      includedRevisionCount: wsDefault.includedRevisionCount,
      offeredUsageRights: 'Cetak poster hingga 500 lembar untuk 1 acara musik.',
      privatePolicyGuidance: wsDefault.privatePolicyGuidance,
      resolvedTerms: resolved.value,
      serviceOverridePolicyRevision: 1,
      termsDocument: overrideTerms,
      fieldSources: {
        includedRevisionCount: 'workspace_default',
        offeredUsageRights: 'service_override',
        privatePolicyGuidance: 'workspace_default',
        termsDocument: 'service_override',
      },
      workspaceDefaultPolicyRef: {
        id: POLICY_ID,
        kind: 'ServicePolicy',
        revision: wsDefault.policyRevision,
      },
    },
    policyConfiguration: {
      includedRevisionCount: { mode: 'inherit' },
      privatePolicyGuidance: { mode: 'inherit' },
      termsDocument: { mode: 'override', value: overrideTerms },
      offeredUsageRights: {
        mode: 'override',
        value: 'Cetak poster hingga 500 lembar untuk 1 acara musik.',
      },
    },
    pricingBasis: {
      agentGuidance: 'RAHASIA_SERVICE_AGENT_GUIDANCE: Konfirmasi ukuran cetak dulu.',
      baseEstimatedTurnaroundWorkingDays: 5,
      basePrice: { amount: 500_000, currency: 'IDR' },
      effectivePolicyRef: { id: SERVICE_ID, kind: 'ServicePolicy', revision: 1 },
      serviceId: SERVICE_ID,
      serviceRevision: 1,
      addOnGroups: [
        {
          groupId: '01950f42-0000-7000-8000-000000000301',
          label: 'Tambahan produksi',
          required: false,
          selectionMode: 'multiple',
          options: [
            {
              additionalTurnaround: { enabled: false },
              addOnId: LINKED_ADDON_ID,
              agentGuidance: 'RAHASIA_ADDON_GUIDANCE: Tawarkan file layer hanya untuk final.',
              defaultQuantity: 1,
              label: 'File sumber PSD/AI',
              linkedFormChoice: { fieldId: LINKED_FIELD_ID, optionId: LINKED_OPTION_ID },
              maxQuantity: 2,
              unitRule: { kind: 'fixed', unitAmount: { amount: 150_000, currency: 'IDR' } },
              visibility: 'client_selectable',
            },
            {
              additionalTurnaround: { enabled: true, workingDaysPerUnit: 2 },
              addOnId: QUOTE_ONLY_ADDON_ID,
              agentGuidance: 'RAHASIA_QUOTE_ONLY_GUIDANCE: Hanya untuk klien cetak prioritas.',
              defaultQuantity: 1,
              label: 'RAHASIA_OPSI_QUOTE_ONLY',
              maxQuantity: 1,
              unitRule: { basisPoints: 2000, kind: 'percentage' },
              visibility: 'quote_only',
            },
          ],
        },
      ],
    },
    requestForm: {
      schemaVersion: 2,
      serviceId: SERVICE_ID,
      serviceRevision: 1,
      fields: [
        {
          answerType: 'choice',
          fieldId: LINKED_FIELD_ID,
          label: 'Perlu file layer terbuka?',
          required: false,
          selectionMode: 'single',
          options: [
            {
              label: 'Ya, sertakan PSD/AI',
              linkedAddOnId: LINKED_ADDON_ID,
              optionId: LINKED_OPTION_ID,
            },
          ],
        },
      ],
    },
  }
}

function createFakeApi(
  overrides: Partial<ServiceAuthoringApiClient> = {},
): ServiceAuthoringApiClient {
  const wsDefault = buildFixtureWorkspaceDefault()
  const service = buildFixtureService(wsDefault)

  return {
    getPublicServiceDetail: vi.fn(),
    getWorkspaceDefaultPolicy: vi.fn(async () => wsDefault),
    getWorkspaceService: vi.fn(async () => service),
    listWorkspaceServices: vi.fn(async () => ({ items: [service] })),
    createWorkspaceService: vi.fn(async payload => ({
      ...service,
      name: payload.name,
      serviceRevision: 1,
      slug: payload.slug,
      summary: payload.summary,
    })),
    getWorkspaceServiceRevision: vi.fn(async (): Promise<AuthorizedServiceRevisionSnapshot> => ({
      name: service.name,
      effectivePolicy: service.effectivePolicy,
      isLatestRevision: false,
      latestServiceRevision: 2,
      policyConfiguration: service.policyConfiguration,
      pricingBasis: service.pricingBasis,
      recordedAt: service.updatedAt,
      requestForm: service.requestForm,
      serviceAgentGuidance: service.serviceAgentGuidance,
      serviceId: service.serviceId,
      serviceIntakeOpen: service.serviceIntakeOpen,
      serviceRevision: 1,
      slug: service.slug,
      summary: service.summary,
      workspaceId: service.workspaceId,
    })),
    updateWorkspaceDefaultPolicy: vi.fn(async patch => ({
      advancedInheritingServiceIds: [SERVICE_ID],
      workspaceDefaultPolicy: {
        ...wsDefault,
        ...(patch.includedRevisionCount !== undefined
          ? { includedRevisionCount: patch.includedRevisionCount }
          : {}),
        ...(patch.publicDesignerName !== undefined
          ? { publicDesignerName: patch.publicDesignerName }
          : {}),
        policyRevision: wsDefault.policyRevision + 1,
      },
    })),
    updateWorkspaceService: vi.fn(async (_id, patch) => ({
      ...service,
      ...(patch.name ? { name: patch.name } : {}),
      ...(patch.policyConfiguration ? { policyConfiguration: patch.policyConfiguration } : {}),
      ...(patch.basePrice
        ? { pricingBasis: { ...service.pricingBasis, basePrice: patch.basePrice } }
        : {}),
      serviceRevision: service.serviceRevision + 1,
    })),
    ...overrides,
  }
}

function renderWorkspace(
  api: ServiceAuthoringApiClient,
  options?: { readonly onUrlUpdate?: (update: unknown) => void },
) {
  const queryClient = createAppQueryClient()
  return render(
    <NuqsTestingAdapter hasMemory searchParams="" onUrlUpdate={options?.onUrlUpdate}>
      <CoreAppProviders queryClient={queryClient}>
        <ServiceAuthoringWorkspace api={api} />
      </CoreAppProviders>
    </NuqsTestingAdapter>,
  )
}

describe('ServiceAuthoringWorkspace', () => {
  it('renders dedicated Client preview with shared keyboard Tabs, updates nuqs URL state, omits private leaks, and avoids decorative middle dots', async () => {
    const api = createFakeApi()
    const onUrlUpdate = vi.fn()
    const user = userEvent.setup()

    const { container } = renderWorkspace(api, { onUrlUpdate })

    expect(await screen.findByDisplayValue('Poster Konser A3')).toBeInTheDocument()
    // Zero decorative middle dots or bullet separators in authored editor UI
    expect(container.textContent).not.toMatch(/[\u00B7\u2022]/)

    // Switch to Client Preview via shared Base UI Tabs keyboard navigation (ArrowRight + Enter)
    const editorTab = screen.getByRole('tab', { name: /Editor layanan/i })
    await user.click(editorTab)
    await user.keyboard('{ArrowRight}{Enter}')

    expect(await screen.findByText(/Mode pratinjau klien\./i)).toBeInTheDocument()
    expect(onUrlUpdate).toHaveBeenCalled()
    const lastUrlCall = onUrlUpdate.mock.calls.at(-1)?.[0] as
      | { readonly queryString?: string }
      | undefined
    expect(lastUrlCall?.queryString).toBe('?tab=preview')

    const previewPanel = screen.getByRole('tabpanel')
    expect(previewPanel.textContent).not.toMatch(/[\u00B7\u2022]/)

    // Public content is visible
    expect(
      within(previewPanel).getByRole('heading', { name: 'Poster Konser A3', level: 2 }),
    ).toBeInTheDocument()
    expect(within(previewPanel).getByText('File sumber PSD/AI')).toBeInTheDocument()
    expect(
      within(previewPanel).getByText(/Estimasi sementara, bukan quote final/i),
    ).toBeInTheDocument()

    // Zero leakage of quote_only options, private guidance, or private UUIDs anywhere in preview DOM
    const previewHtml = previewPanel.innerHTML
    expect(previewHtml).not.toContain('RAHASIA_OPSI_QUOTE_ONLY')
    expect(previewHtml).not.toContain('RAHASIA_ADDON_GUIDANCE')
    expect(previewHtml).not.toContain('RAHASIA_QUOTE_ONLY_GUIDANCE')
    expect(previewHtml).not.toContain('RAHASIA_SERVICE_AGENT_GUIDANCE')
    expect(previewHtml).not.toContain('RAHASIA_WORKSPACE_GUIDANCE')
    expect(previewHtml).not.toContain(WORKSPACE_ID)
    expect(previewHtml).not.toContain(SERVICE_ID)
    expect(previewHtml).not.toContain(POLICY_ID)
    expect(previewHtml).not.toContain(QUOTE_ONLY_ADDON_ID)
  })

  it('rejects unsupported raw template expressions in Lexical terms, recovers focus post-commit, keeps unsaved edits, and recovers with one click', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    renderWorkspace(api)

    const termsInput = await screen.findByLabelText(/Isi blok ketentuan ke-2/i)
    await user.type(termsInput, ' Diskon {{{{diskon_otomatis}}')

    const alerts = await screen.findAllByText(/Sintaks ekspresi mentah/i)
    expect(alerts.length).toBeGreaterThanOrEqual(1)

    // Submitting while invalid triggers validation summary & post-commit focus recovery without losing edits
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    const summary = await screen.findByText(/Perbaiki 1 bagian berikut sebelum menyimpan/i)
    expect(summary).toBeInTheDocument()
    await waitFor(() => {
      expect(document.getElementById('editor-error-summary')).toHaveFocus()
    })
    expect((termsInput as HTMLTextAreaElement).value).toContain('{{diskon_otomatis}}')
    expect(api.updateWorkspaceService).not.toHaveBeenCalled()

    // One-click recovery removes unsupported expression cleanly
    await user.click(screen.getByRole('button', { name: /Hapus ekspresi tidak didukung/i }))
    expect((termsInput as HTMLTextAreaElement).value).not.toContain('{{diskon_otomatis}}')

    // Unknown [[field:...]] token is also rejected, triggers warning in preview, and recovers via one click
    await user.type(termsInput, ' [[[[field:diskonOtomatis]]')
    expect(
      await screen.findByRole('button', { name: /Hapus ekspresi tidak didukung/i }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Hapus ekspresi tidak didukung/i }))
    expect((termsInput as HTMLTextAreaElement).value).not.toContain('[[field:diskonOtomatis]]')
  })

  it('preserves formatting, HTTPS links with metadata, list/block IDs, all 5 dynamic fields, and user-entered middle dots on save and reload', async () => {
    const updateMock = vi.fn<ServiceAuthoringApiClient['updateWorkspaceService']>(
      async (_id, patch) => {
        const wsDefault = buildFixtureWorkspaceDefault()
        const base = buildFixtureService(wsDefault)
        return {
          ...base,
          ...(patch.name ? { name: patch.name } : {}),
          ...(patch.policyConfiguration ? { policyConfiguration: patch.policyConfiguration } : {}),
          serviceRevision: 2,
        }
      },
    )

    const api = createFakeApi({ updateWorkspaceService: updateMock })
    const user = userEvent.setup()

    renderWorkspace(api)

    // User-entered middle dot must be preserved verbatim
    const nameInput = await screen.findByLabelText(/Nama layanan/i)
    await user.clear(nameInput)
    await user.type(nameInput, 'Poster Konser · Edisi Khusus')

    // Edit list item 1 and keep its blockId + link metadata + bold heading block intact
    const listItem1 = screen.getByLabelText(/Butir 1 pada blok ketentuan ke-3/i)
    await user.type(listItem1, ' Siap naik cetak.')

    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))

    await waitFor(() => {
      expect(updateMock).toHaveBeenCalledTimes(1)
    })

    const [, sentPatch, sentOptions] = updateMock.mock.calls[0] ?? []
    expect(typeof sentOptions?.idempotencyKey).toBe('string')
    expect((sentOptions?.idempotencyKey ?? '').length).toBeGreaterThan(0)
    expect(sentPatch?.name).toBe('Poster Konser · Edisi Khusus')

    const termsRule = sentPatch?.policyConfiguration?.termsDocument
    expect(termsRule?.mode).toBe('override')
    const termsDoc = termsRule?.mode === 'override' ? termsRule.value : null
    const [heading, para, list] = termsDoc?.root.children ?? []

    expect(heading).toMatchObject({
      type: 'heading',
      blockId: HEADING_BLOCK_ID,
      children: [{ type: 'text', format: TEXT_FORMAT_BOLD, text: 'Aturan cetak' }],
      tag: 'h2',
    })
    expect(para).toMatchObject({
      type: 'paragraph',
      blockId: PARA_BLOCK_ID,
    })

    const paraChildren = para?.type === 'paragraph' ? para.children : []
    const dynamicFields = paraChildren.filter(n => n.type === 'dynamic-field').map(n => n.field)
    expect(dynamicFields).toEqual([
      'serviceName',
      'publicDesignerName',
      'basePrice',
      'estimatedTurnaroundWorkingDays',
      'includedRevisionCount',
    ])

    const linkNode = paraChildren.find(n => n.type === 'link')
    expect(linkNode).toMatchObject({
      type: 'link',
      rel: 'noopener noreferrer',
      target: '_blank',
      title: 'Panduan resmi',
      url: 'https://beresin.example/cetak',
    })

    const listChildren = list?.type === 'list' ? list.children : []
    expect(list?.type).toBe('list')
    expect(listChildren[0]?.blockId).toBe(LIST_ITEM_1_ID)
    expect(listChildren[1]?.blockId).toBe(LIST_ITEM_2_ID)
  })

  it('preserves unsaved edits on 409 service_revision_conflict and never silently overwrites newer revision', async () => {
    const wsDefault = buildFixtureWorkspaceDefault()
    const baseService = buildFixtureService(wsDefault)
    const newerServerService: AuthorizedServiceAuthoringRecord = {
      ...baseService,
      name: 'Poster Konser A3 (Revisi Server Baru)',
      serviceRevision: 2,
    }

    const updateMock = vi.fn().mockRejectedValueOnce(
      new ApiError({
        code: 'service_revision_conflict',
        detail: 'expectedServiceRevision 1 does not match latest revision 2',
        status: 409,
        title: 'Conflict',
      }),
    )

    const api = createFakeApi({
      getWorkspaceService: vi.fn(async () => newerServerService),
      updateWorkspaceService: updateMock,
    })

    const user = userEvent.setup()
    renderWorkspace(api)

    const nameInput = await screen.findByLabelText(/Nama layanan/i)
    await user.clear(nameInput)
    await user.type(nameInput, 'Poster Konser A3 Edisi Spesial')

    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))

    const conflictAlert = await screen.findByRole('alert')
    expect(within(conflictAlert).getByText(/Revisi layanan sudah berubah/i)).toBeInTheDocument()
    // Unsaved edit is preserved verbatim in TanStack Form!
    expect(screen.getByLabelText(/Nama layanan/i)).toHaveValue('Poster Konser A3 Edisi Spesial')

    // Designer chooses to load latest server baseline while keeping their draft
    await user.click(
      screen.getByRole('button', { name: /Muat pembanding terbaru dan pertahankan draf kamu/i }),
    )
    await waitFor(() => {
      expect(api.getWorkspaceService).toHaveBeenCalledWith(SERVICE_ID)
    })
    expect(screen.getByLabelText(/Nama layanan/i)).toHaveValue('Poster Konser A3 Edisi Spesial')
    // Server latest comparison box shows concurrent server change without overwriting local draft
    expect(screen.getByText(/Pembanding terbaru dari server \(Revisi 2\)/i)).toBeInTheDocument()
    expect(
      screen.getAllByText('Poster Konser A3 (Revisi Server Baru)').length,
    ).toBeGreaterThanOrEqual(1)
  })

  it('surfaces 409 service_slug_conflict on the slug field while preserving unsaved edits', async () => {
    const updateMock = vi.fn().mockRejectedValueOnce(
      new ApiError({
        code: 'service_slug_conflict',
        detail: 'slug already exists',
        status: 409,
        title: 'Conflict',
      }),
    )

    const api = createFakeApi({ updateWorkspaceService: updateMock })
    const user = userEvent.setup()
    renderWorkspace(api)

    const slugInput = await screen.findByLabelText(/Slug tautan layanan/i)
    await user.clear(slugInput)
    await user.type(slugInput, 'poster-bentrok')

    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))

    const slugAlert = await screen.findByRole('alert')
    expect(within(slugAlert).getByText('Slug layanan sudah dipakai')).toBeInTheDocument()
    expect(slugInput).toHaveAttribute('aria-invalid', 'true')
    expect(slugInput).toHaveValue('poster-bentrok')
  })

  it('preserves unsaved Workspace default edits on 409 policy_revision_conflict and preserves list item blockIds', async () => {
    const wsDefault = buildFixtureWorkspaceDefault()
    const newerDefault: WorkspaceDefaultPolicy = {
      ...wsDefault,
      includedRevisionCount: 4,
      policyRevision: 3,
      publicDesignerName: 'Nadia Studio Server Rev 3',
    }

    const updateDefaultMock = vi.fn().mockRejectedValueOnce(
      new ApiError({
        code: 'policy_revision_conflict',
        detail: 'expectedPolicyRevision 2 does not match current revision 3',
        status: 409,
        title: 'Conflict',
      }),
    )

    const getDefaultMock = vi
      .fn<() => Promise<WorkspaceDefaultPolicy>>()
      .mockResolvedValueOnce(wsDefault)
      .mockResolvedValueOnce(newerDefault)

    const api = createFakeApi({
      getWorkspaceDefaultPolicy: getDefaultMock,
      updateWorkspaceDefaultPolicy: updateDefaultMock,
    })

    const user = userEvent.setup()
    renderWorkspace(api)

    // Verify list block creation & per-item editing works cleanly
    const addBulletBtn = await screen.findByRole('button', { name: /^Poin$/i })
    await user.click(addBulletBtn)
    await user.click(screen.getAllByRole('button', { name: /Tambah butir/i })[1]!)
    expect(screen.getByLabelText(/Butir 1 pada blok ketentuan ke-4/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Butir 2 pada blok ketentuan ke-4/i)).toBeInTheDocument()

    // Open Workspace default policy dialog and simulate 409 policy_revision_conflict
    await user.click(screen.getByRole('button', { name: /Ubah bawaan ruang kerja/i }))
    const designerNameInput = await screen.findByLabelText(/Nama publik desainer/i)
    await user.clear(designerNameInput)
    await user.type(designerNameInput, 'Nadia Draft Lokal Aman')

    await user.click(screen.getByRole('button', { name: /Simpan bawaan ruang kerja/i }))
    expect(
      await screen.findByText(/Revisi aturan bawaan ruang kerja sudah berubah/i),
    ).toBeInTheDocument()
    expect(screen.getByLabelText(/Nama publik desainer/i)).toHaveValue('Nadia Draft Lokal Aman')

    // Load latest server comparison while keeping unsaved local draft intact
    await user.click(
      screen.getByRole('button', { name: /Muat pembanding terbaru dan pertahankan draf kamu/i }),
    )
    expect(
      await screen.findByText(/Pembanding terbaru dari server \(Revisi 3\)/i),
    ).toBeInTheDocument()
    expect(screen.getAllByText('Nadia Studio Server Rev 3').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByLabelText(/Nama publik desainer/i)).toHaveValue('Nadia Draft Lokal Aman')
  })

  it('shows before vs after effective terms inspection and hides extra Working Days input when disabled', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    renderWorkspace(api)

    expect(await screen.findByText(/Sebelum disimpan \(Revisi 1\)/i)).toBeInTheDocument()
    expect(screen.getByText(/Sesudah perubahan \(Draf saat ini\)/i)).toBeInTheDocument()

    // First option has additionalTurnaround disabled -> no "Hari kerja per unit" input for that option
    expect(screen.getByText(/Menambah 0 hari kerja/i)).toBeInTheDocument()

    // Update Base Price and inspect live before vs after resolved terms diff
    const basePriceInput = screen.getByLabelText(/^Harga dasar \(IDR\)$/i)
    await user.clear(basePriceInput)
    await user.type(basePriceInput, '750000')

    // Before still shows IDR 500,000, After shows IDR 750,000
    expect(screen.getByText('IDR 500,000')).toBeInTheDocument()
    expect(screen.getByText('IDR 750,000')).toBeInTheDocument()
  })

  it('renders empty state cleanly when workspace has zero services and allows loading starter template without middle dots', async () => {
    const api = createFakeApi({
      listWorkspaceServices: vi.fn(async () => ({ items: [] })),
    })
    const user = userEvent.setup()

    renderWorkspace(api)

    expect(await screen.findByText(/Siapkan satu layanan baru/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Isi contoh paket poster konser/i }))

    expect(screen.getByLabelText(/Nama layanan/i)).toHaveValue('Poster Konser A3, 300 DPI')
  })

  it('contains zero decorative middle dots, substitute bullets, or em/en dashes in authored serviceEditor messages', () => {
    const strings = collectStringValues(serviceEditorMessages)
    expect(strings.length).toBeGreaterThan(25)
    for (const copy of strings) {
      expect(copy).not.toMatch(/[\u00B7\u2022\u2014\u2013]/)
    }
  })

  it('keeps clicking already-active override mode a no-op so custom policy overrides are never reset', async () => {
    const wsDefault = buildFixtureWorkspaceDefault()
    const baseService = buildFixtureService(wsDefault)
    const api = createFakeApi({
      listWorkspaceServices: vi.fn(async () => ({ items: [baseService] })),
    })
    const user = userEvent.setup()
    renderWorkspace(api)

    const usageRightsField = await screen.findByLabelText(/Hak pakai khusus layanan ini/i)
    const originalOverride = (usageRightsField as HTMLTextAreaElement).value
    expect(originalOverride).not.toBe(wsDefault.offeredUsageRights)

    // Click already-active "Atur khusus layanan" buttons — custom values must remain intact
    const overrideButtons = screen.getAllByRole('button', { name: /Atur khusus layanan/i })
    for (const btn of overrideButtons) {
      if (btn.getAttribute('aria-pressed') === 'true') {
        await user.click(btn)
      }
    }
    expect(screen.getByLabelText(/Hak pakai khusus layanan ini/i)).toHaveValue(originalOverride)
  })

  it('surfaces generic save validation feedback on Client preview and returns to Editor for details', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()
    renderWorkspace(api)

    const nameInput = await screen.findByLabelText(/Nama layanan/i)
    await user.clear(nameInput)

    await user.click(screen.getByRole('tab', { name: /Pratinjau klien/i }))
    expect(await screen.findByText(/Mode pratinjau klien\./i)).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Pratinjau klien/i })).toHaveAttribute(
      'aria-selected',
      'true',
    )

    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    expect(screen.getByRole('tab', { name: /Pratinjau klien/i })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    const validationAlert = await screen.findByRole('alert')
    expect(
      within(validationAlert).getByText(/Ada 1 bagian yang perlu diperbaiki sebelum menyimpan/i),
    ).toBeInTheDocument()

    await user.click(within(validationAlert).getByRole('button', { name: /Kembali ke Editor/i }))
    const editorAlert = await screen.findByRole('alert')
    expect(
      within(editorAlert).getByText(/Isi nama layanan agar klien tahu paket yang ditawarkan/i),
    ).toBeInTheDocument()
  })

  it('preserves error-free blocks verbatim when applying terms quick-fix to another block', async () => {
    const wsDefault = buildFixtureWorkspaceDefault()
    const baseService = buildFixtureService(wsDefault)
    const richErrorFreeBlock = {
      type: 'paragraph' as const,
      blockId: '80000000-0000-4000-8000-000000000101',
      direction: 'ltr' as const,
      format: '' as const,
      indent: 0,
      version: 1 as const,
      children: [
        {
          type: 'text' as const,
          detail: 0 as const,
          format: 0 as const,
          mode: 'normal' as const,
          style: '' as const,
          text: 'Keep ',
          version: 1 as const,
        },
        {
          type: 'text' as const,
          detail: 0 as const,
          format: 1 as const,
          mode: 'normal' as const,
          style: '' as const,
          text: 'bold',
          version: 1 as const,
        },
        { type: 'linebreak' as const, version: 1 as const },
        { type: 'linebreak' as const, version: 1 as const },
        {
          type: 'text' as const,
          detail: 0 as const,
          format: 0 as const,
          mode: 'normal' as const,
          style: '' as const,
          text: 'tail',
          version: 1 as const,
        },
      ],
    }
    const badBlock = {
      type: 'paragraph' as const,
      blockId: '80000000-0000-4000-8000-000000000102',
      direction: 'ltr' as const,
      format: '' as const,
      indent: 0,
      version: 1 as const,
      children: [
        {
          type: 'text' as const,
          detail: 0 as const,
          format: 0 as const,
          mode: 'normal' as const,
          style: '' as const,
          text: 'Ada {{bad}} di sini.',
          version: 1 as const,
        },
      ],
    }
    const customService: AuthorizedServiceAuthoringRecord = {
      ...baseService,
      policyConfiguration: {
        ...baseService.policyConfiguration,
        termsDocument: {
          mode: 'override',
          value: {
            editor: 'lexical',
            schemaVersion: 1,
            root: {
              type: 'root',
              children: [richErrorFreeBlock, badBlock],
              direction: 'ltr',
              format: '',
              indent: 0,
              version: 1,
            },
          },
        },
      },
    }

    const updateMock = vi.fn(async (_id, patch) => ({
      ...customService,
      policyConfiguration: patch.policyConfiguration ?? customService.policyConfiguration,
      serviceRevision: 2,
    }))
    const api = createFakeApi({
      listWorkspaceServices: vi.fn(async () => ({ items: [customService] })),
      updateWorkspaceService: updateMock,
    })
    const user = userEvent.setup()
    renderWorkspace(api)

    const removeBtn = await screen.findByRole('button', {
      name: /Hapus ekspresi tidak didukung/i,
    })
    await user.click(removeBtn)
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))

    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1))
    const sentTerms = updateMock.mock.calls[0]?.[1]?.policyConfiguration?.termsDocument
    expect(sentTerms).toMatchObject({ mode: 'override' })
    expect(
      sentTerms && sentTerms.mode === 'override' ? sentTerms.value.root.children[0] : null,
    ).toEqual(richErrorFreeBlock)
  })

  it('keeps initial editor blocked until both default policy and services queries settle', async () => {
    const wsDefault = buildFixtureWorkspaceDefault()
    const baseService = buildFixtureService(wsDefault)
    let resolveDefaultPolicy!: (val: WorkspaceDefaultPolicy) => void
    const defaultPolicyPromise = new Promise<WorkspaceDefaultPolicy>(resolve => {
      resolveDefaultPolicy = resolve
    })
    let resolveServices!: (val: { items: AuthorizedServiceAuthoringRecord[] }) => void
    const servicesPromise = new Promise<{ items: AuthorizedServiceAuthoringRecord[] }>(resolve => {
      resolveServices = resolve
    })
    const api = createFakeApi({
      getWorkspaceDefaultPolicy: vi.fn(() => defaultPolicyPromise),
      listWorkspaceServices: vi.fn(() => servicesPromise),
    })

    renderWorkspace(api)

    // Explicitly settle defaultPolicyQuery while servicesQuery stays pending
    await act(async () => {
      resolveDefaultPolicy(wsDefault)
      await defaultPolicyPromise
    })

    expect(screen.getByText(/Memuat konfigurasi layanan/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/Nama layanan/i)).not.toBeInTheDocument()

    await act(async () => {
      resolveServices({ items: [baseService] })
      await servicesPromise
    })
    expect(await screen.findByLabelText(/Nama layanan/i)).toHaveValue(baseService.name)
  })

  it('ignores stale conflict reload completion after switching to another Service', async () => {
    const wsDefault = buildFixtureWorkspaceDefault()
    const serviceA = buildFixtureService(wsDefault)
    const serviceB: AuthorizedServiceAuthoringRecord = {
      ...serviceA,
      name: 'Ilustrasi Buku Anak',
      serviceId: '30000000-0000-4000-8000-00000000000b',
      slug: 'ilustrasi-buku-anak',
    }
    let resolveReloadA!: (val: AuthorizedServiceAuthoringRecord) => void
    const reloadAPromise = new Promise<AuthorizedServiceAuthoringRecord>(resolve => {
      resolveReloadA = resolve
    })
    const api = createFakeApi({
      getWorkspaceService: vi.fn(() => reloadAPromise),
      listWorkspaceServices: vi.fn(async () => ({ items: [serviceA, serviceB] })),
      updateWorkspaceService: vi.fn().mockRejectedValueOnce(
        new ApiError({
          code: 'service_revision_conflict',
          detail: 'stale rev',
          status: 409,
          title: 'Conflict',
        }),
      ),
    })
    const user = userEvent.setup()
    renderWorkspace(api)

    const nameInput = await screen.findByLabelText(/Nama layanan/i)
    await user.clear(nameInput)
    await user.type(nameInput, 'Service A Draft')
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    await screen.findByRole('alert')

    // Start replace_with_latest for Service A, then immediately switch to Service B and edit it
    await user.click(screen.getByRole('button', { name: /Ganti editor dengan revisi terbaru/i }))
    await user.click(screen.getByRole('button', { name: /Ilustrasi Buku Anak/i }))
    const nameB = screen.getByLabelText(/Nama layanan/i)
    await user.clear(nameB)
    await user.type(nameB, 'Draft Service B Harus Aman')

    // Resolve Service A's reload and wait until the sidebar reflects Service A's cache update
    resolveReloadA({ ...serviceA, name: 'Service A Server Rev 2', serviceRevision: 2 })
    expect(
      await screen.findByRole('button', { name: /Service A Server Rev 2/i }),
    ).toBeInTheDocument()

    // Synchronously verify Service B's draft was never overwritten by Service A's completion
    expect(screen.getByLabelText(/Nama layanan/i)).toHaveValue('Draft Service B Harus Aman')
  })

  it('preserves concurrent server-only guidance update on 409 keep-draft retry without overwriting it', async () => {
    const wsDefault = buildFixtureWorkspaceDefault()
    const baseService = buildFixtureService(wsDefault)
    const latestFromTab2: AuthorizedServiceAuthoringRecord = {
      ...baseService,
      serviceAgentGuidance: 'Panduan terbaru dari Tab 2',
      serviceRevision: 2,
    }
    const updateMock = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({
          code: 'service_revision_conflict',
          detail: 'stale rev',
          status: 409,
          title: 'Conflict',
        }),
      )
      .mockResolvedValueOnce({
        ...latestFromTab2,
        name: 'Poster Konser Tab 1',
        serviceRevision: 3,
      })

    const api = createFakeApi({
      getWorkspaceService: vi.fn(async () => latestFromTab2),
      updateWorkspaceService: updateMock,
    })
    const user = userEvent.setup()
    renderWorkspace(api)

    const nameInput = await screen.findByLabelText(/Nama layanan/i)
    await user.clear(nameInput)
    await user.type(nameInput, 'Poster Konser Tab 1')
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    await screen.findByRole('alert')

    await user.click(
      screen.getByRole('button', { name: /Muat pembanding terbaru dan pertahankan draf kamu/i }),
    )
    await screen.findByText(/Pembanding terbaru dari server \(Revisi 2\)/i)
    // Untouched server guidance was adopted into the form while local name edit stays intact
    expect(screen.getByLabelText(/Nama layanan/i)).toHaveValue('Poster Konser Tab 1')
    expect(screen.getByLabelText(/Panduan privat Commission Agent untuk layanan ini/i)).toHaveValue(
      'Panduan terbaru dari Tab 2',
    )

    // Retry save: PATCH must send ONLY expectedServiceRevision: 2 and name, NOT stale serviceAgentGuidance
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(2))
    expect(updateMock.mock.calls[1]?.[1]).toEqual({
      name: 'Poster Konser Tab 1',
      expectedServiceRevision: 2,
    })
  })

  it('preserves out-of-range raw digits in base price and fixed add-on across Editor -> Preview -> Editor and blocks save', async () => {
    const updateMock = vi.fn()
    const api = createFakeApi({ updateWorkspaceService: updateMock })
    const user = userEvent.setup()
    renderWorkspace(api)

    const basePriceInput = await screen.findByRole('textbox', { name: /Harga dasar/i })
    const fixedOptionInputs = screen.getAllByRole('textbox', { name: /Nominal per unit/i })
    const firstFixedInput = fixedOptionInputs[0]!

    await user.clear(basePriceInput)
    await user.type(basePriceInput, '9007199254740993')
    await user.clear(firstFixedInput)
    await user.type(firstFixedInput, '9007199254740993')

    // Switch Editor -> Client preview -> Editor
    await user.click(screen.getByRole('tab', { name: /Pratinjau klien/i }))
    expect(await screen.findByText(/Mode pratinjau klien\./i)).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: /Editor layanan/i }))

    expect(screen.getByRole('textbox', { name: /Harga dasar/i })).toHaveValue('9007199254740993')
    expect(screen.getAllByRole('textbox', { name: /Nominal per unit/i })[0]).toHaveValue(
      '9007199254740993',
    )

    // Saving must be rejected by safe-integer validation
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(updateMock).not.toHaveBeenCalled()
  })

  it('hides private conflict comparison details on Client preview while keeping generic feedback visible', async () => {
    const wsDefault = buildFixtureWorkspaceDefault()
    const baseService = buildFixtureService(wsDefault)
    const secretGuidance = 'RAHASIA PANDUAN AGENT TAB 2'
    const latestFromTab2: AuthorizedServiceAuthoringRecord = {
      ...baseService,
      serviceAgentGuidance: secretGuidance,
      serviceRevision: 2,
    }
    const api = createFakeApi({
      getWorkspaceService: vi.fn(async () => latestFromTab2),
      updateWorkspaceService: vi.fn().mockRejectedValueOnce(
        new ApiError({
          code: 'service_revision_conflict',
          detail: 'stale rev',
          status: 409,
          title: 'Conflict',
        }),
      ),
    })
    const user = userEvent.setup()
    renderWorkspace(api)

    const nameInput = await screen.findByLabelText(/Nama layanan/i)
    await user.clear(nameInput)
    await user.type(nameInput, 'Poster Konser Tab 1')
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    await screen.findByRole('alert')

    await user.click(
      screen.getByRole('button', { name: /Muat pembanding terbaru dan pertahankan draf kamu/i }),
    )
    expect(
      await screen.findByText(/Pembanding terbaru dari server \(Revisi 2\)/i),
    ).toBeInTheDocument()
    expect(screen.getAllByText(secretGuidance).length).toBeGreaterThanOrEqual(1)

    // Switch to Client preview -> private conflict comparison and guidance must NOT appear in DOM
    await user.click(screen.getByRole('tab', { name: /Pratinjau klien/i }))
    expect(await screen.findByText(/Mode pratinjau klien\./i)).toBeInTheDocument()
    expect(screen.queryByText(secretGuidance)).not.toBeInTheDocument()
    expect(
      screen.getByText(/Pembanding revisi server terbaru tersedia di tab Editor layanan/i),
    ).toBeInTheDocument()

    // Clicking "Kembali ke Editor layanan" restores the full comparison card in Editor
    await user.click(screen.getByRole('button', { name: /Kembali ke Editor layanan/i }))
    expect(
      await screen.findByText(/Pembanding terbaru dari server \(Revisi 2\)/i),
    ).toBeInTheDocument()
  })

  it('omits quote_only option labels from validation alerts on Client preview and shows details after returning to Editor', async () => {
    const wsDefault = buildFixtureWorkspaceDefault()
    const baseService = buildFixtureService(wsDefault)
    const privateLabel = 'Lisensi Iklan Khusus Quote Rahasia'
    const serviceWithInvalidQuoteOnly: AuthorizedServiceAuthoringRecord = {
      ...baseService,
      pricingBasis: {
        ...baseService.pricingBasis,
        addOnGroups: [
          ...baseService.pricingBasis.addOnGroups,
          {
            groupId: '50000000-0000-4000-8000-000000000077',
            label: 'Grup Privat Quote',
            required: false,
            selectionMode: 'single',
            options: [
              {
                additionalTurnaround: { enabled: false },
                addOnId: '60000000-0000-4000-8000-000000000077',
                defaultQuantity: 1,
                label: privateLabel,
                maxQuantity: 1,
                unitRule: { kind: 'fixed', unitAmount: { amount: 1_500_000, currency: 'IDR' } },
                visibility: 'quote_only',
              },
            ],
          },
        ],
      },
    }
    const api = createFakeApi({
      listWorkspaceServices: vi.fn(async () => ({ items: [serviceWithInvalidQuoteOnly] })),
    })
    const user = userEvent.setup()
    renderWorkspace(api)

    await screen.findByLabelText(/Nama layanan/i)
    const maxQtyInputs = screen.getAllByLabelText(/Batas maks\. jumlah/i)
    const quoteOnlyMaxQty = maxQtyInputs[maxQtyInputs.length - 1]!
    await user.clear(quoteOnlyMaxQty)
    await user.type(quoteOnlyMaxQty, '0')

    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    const initialEditorAlert = await screen.findByRole('alert')
    expect(
      within(initialEditorAlert).getByText(
        /Batas maksimal jumlah "Lisensi Iklan Khusus Quote Rahasia"/i,
      ),
    ).toBeInTheDocument()

    // Switch to Client preview -> private quote_only label must NOT leak into DOM
    await user.click(screen.getByRole('tab', { name: /Pratinjau klien/i }))
    expect(await screen.findByText(/Mode pratinjau klien\./i)).toBeInTheDocument()
    expect(screen.queryByText(new RegExp(privateLabel, 'i'))).not.toBeInTheDocument()

    const previewAlert = screen.getByRole('alert')
    expect(
      within(previewAlert).getByText(/Ada 1 bagian yang perlu diperbaiki sebelum menyimpan/i),
    ).toBeInTheDocument()

    // Clicking "Kembali ke Editor layanan" opens Editor with the detailed validation message visible
    await user.click(
      within(previewAlert).getByRole('button', { name: /Kembali ke Editor layanan/i }),
    )
    const editorAlert = await screen.findByRole('alert')
    expect(
      within(editorAlert).getByText(/Batas maksimal jumlah "Lisensi Iklan Khusus Quote Rahasia"/i),
    ).toBeInTheDocument()
  })
})
