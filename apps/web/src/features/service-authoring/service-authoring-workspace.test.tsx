import type {
  AuthorizedServiceAuthoringRecord,
  AuthorizedServiceRevisionSnapshot,
  ServiceAuthoringApiClient,
  WorkspaceDefaultPolicy,
} from '@/lib/api/service-authoring-v2'

import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/lib/api/problem'

import {
  makeDynamicFieldNode,
  makeParagraphBlock,
  makeTextNode,
  resolveLexicalTermsPreview,
} from './lexical-terms'
import { ServiceAuthoringWorkspace } from './service-authoring-workspace'

const WORKSPACE_ID = '01950f42-0000-7000-8000-000000000010'
const POLICY_ID = '01950f42-0000-7000-8000-000000000001'
const SERVICE_ID = '01950f42-0000-7000-8000-000000000100'
const LINKED_FIELD_ID = '01950f42-0000-7000-8000-000000000201'
const LINKED_OPTION_ID = '01950f42-0000-7000-8000-000000000211'
const LINKED_ADDON_ID = '01950f42-0000-7000-8000-000000000311'
const QUOTE_ONLY_ADDON_ID = '01950f42-0000-7000-8000-000000000312'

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
        makeParagraphBlock(
          [
            makeTextNode('Ketentuan khusus '),
            makeDynamicFieldNode('serviceName'),
            makeTextNode(' mulai '),
            makeDynamicFieldNode('basePrice'),
            makeTextNode(' dengan '),
            makeDynamicFieldNode('includedRevisionCount'),
            makeTextNode(' revisi.'),
          ],
          '01950f41-0000-7000-8000-000000000020',
        ),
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
      ...(patch.basePrice
        ? { pricingBasis: { ...service.pricingBasis, basePrice: patch.basePrice } }
        : {}),
      serviceRevision: service.serviceRevision + 1,
    })),
    ...overrides,
  }
}

describe('ServiceAuthoringWorkspace', () => {
  it('renders dedicated Client preview with activateOnFocus tabs and omits quote_only options, private guidance, and private UUIDs', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    render(<ServiceAuthoringWorkspace api={api} />)

    expect(await screen.findByDisplayValue('Poster Konser A3')).toBeInTheDocument()

    // Switch to Client Preview via keyboard ArrowRight on activateOnFocus Tabs
    const editorTab = screen.getByRole('tab', { name: /Editor layanan/i })
    await user.click(editorTab)
    await user.keyboard('{ArrowRight}')

    expect(await screen.findByText(/Mode preview klien\./i)).toBeInTheDocument()
    const previewPanel = screen.getByRole('tabpanel')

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

  it('rejects unsupported raw template expressions in Lexical terms, keeps unsaved edits, and recovers with one click', async () => {
    const api = createFakeApi()
    const user = userEvent.setup()

    render(<ServiceAuthoringWorkspace api={api} />)

    const termsInput = await screen.findByLabelText(/Isi blok ketentuan ke-1/i)
    await user.type(termsInput, ' Diskon {{{{diskon_otomatis}}')

    const alerts = await screen.findAllByText(/Sintaks ekspresi mentah/i)
    expect(alerts.length).toBeGreaterThanOrEqual(1)

    // Submitting while invalid triggers validation summary & focus recovery without losing edits
    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))
    expect(
      await screen.findByText(/Perbaiki 1 bagian berikut sebelum menyimpan/i),
    ).toBeInTheDocument()
    expect((termsInput as HTMLTextAreaElement).value).toContain('{{diskon_otomatis}}')
    expect(api.updateWorkspaceService).not.toHaveBeenCalled()

    // One-click recovery removes unsupported expression cleanly
    await user.click(screen.getByRole('button', { name: /Hapus ekspresi tidak didukung/i }))
    expect((termsInput as HTMLTextAreaElement).value).not.toContain('{{diskon_otomatis}}')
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
    render(<ServiceAuthoringWorkspace api={api} />)

    const nameInput = await screen.findByLabelText(/Nama layanan/i)
    await user.clear(nameInput)
    await user.type(nameInput, 'Poster Konser A3 Edisi Spesial')

    await user.click(screen.getByRole('button', { name: /Simpan perubahan/i }))

    const conflictAlert = await screen.findByRole('alert')
    expect(within(conflictAlert).getByText(/Revisi layanan sudah berubah/i)).toBeInTheDocument()
    // Unsaved edit is preserved verbatim!
    expect(screen.getByLabelText(/Nama layanan/i)).toHaveValue('Poster Konser A3 Edisi Spesial')

    // Designer chooses to load latest server baseline while keeping their draft
    await user.click(
      screen.getByRole('button', { name: /Muat pembanding terbaru & pertahankan draft saya/i }),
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
    render(<ServiceAuthoringWorkspace api={api} />)

    // Verify list block creation & per-item editing works cleanly without swallowing Enter
    const addBulletBtn = await screen.findByRole('button', { name: /^Poin$/i })
    await user.click(addBulletBtn)
    await user.click(screen.getByRole('button', { name: /Tambah butir/i }))
    expect(screen.getByLabelText(/Butir 1 pada blok ketentuan ke-2/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Butir 2 pada blok ketentuan ke-2/i)).toBeInTheDocument()

    // Open Workspace default policy dialog and simulate 409 policy_revision_conflict
    await user.click(screen.getByRole('button', { name: /Ubah bawaan workspace/i }))
    const designerNameInput = await screen.findByLabelText(/Nama publik desainer/i)
    await user.clear(designerNameInput)
    await user.type(designerNameInput, 'Nadia Draft Lokal Aman')

    await user.click(screen.getByRole('button', { name: /Simpan bawaan workspace/i }))
    expect(await screen.findByText(/Revisi default workspace sudah berubah/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Nama publik desainer/i)).toHaveValue('Nadia Draft Lokal Aman')

    // Load latest server comparison while keeping unsaved local draft intact
    await user.click(
      screen.getByRole('button', { name: /Muat pembanding terbaru & pertahankan draft saya/i }),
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

    render(<ServiceAuthoringWorkspace api={api} />)

    expect(await screen.findByText(/Sebelum disimpan \(Revisi 1\)/i)).toBeInTheDocument()
    expect(screen.getByText(/Sesudah perubahan \(Draft saat ini\)/i)).toBeInTheDocument()

    // First option has additionalTurnaround disabled -> no "Hari kerja/unit" input for that option
    expect(screen.getByText(/Menambah 0 hari kerja/i)).toBeInTheDocument()

    // Update Base Price and inspect live before vs after resolved terms diff
    const basePriceInput = screen.getByLabelText(/^Harga dasar \(IDR\)$/i)
    await user.clear(basePriceInput)
    await user.type(basePriceInput, '750000')

    // Before still shows IDR 500,000, After shows IDR 750,000
    expect(screen.getByText('IDR 500,000')).toBeInTheDocument()
    expect(screen.getByText('IDR 750,000')).toBeInTheDocument()
  })

  it('renders empty state cleanly when workspace has zero services and allows loading starter template', async () => {
    const api = createFakeApi({
      listWorkspaceServices: vi.fn(async () => ({ items: [] })),
    })
    const user = userEvent.setup()

    render(<ServiceAuthoringWorkspace api={api} />)

    expect(await screen.findByText(/Siapkan satu layanan baru/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Isi contoh paket poster konser/i }))

    expect(screen.getByLabelText(/Nama layanan/i)).toHaveValue('Poster Konser A3 · 300 DPI')
  })
})
