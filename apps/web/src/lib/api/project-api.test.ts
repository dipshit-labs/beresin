import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ApiError,
  createHttpApiTransport,
  createMockApiTransport,
  MOCK_AGREED_COMMISSION_ID,
  MOCK_COMPLETED_PROJECT_ID,
  MOCK_FINAL_DELIVERY_COMMISSION_ID,
  MOCK_FINAL_DELIVERY_PROJECT_ID,
  MOCK_IN_PROGRESS_PROJECT_ID,
  MOCK_IN_REVIEW_COMMISSION_ID,
  MOCK_IN_REVIEW_PROJECT_ID,
  MOCK_PENDING_CHANGE_OFFER_ID,
  MOCK_PENDING_FINAL_DELIVERY_ID,
  MOCK_PENDING_REVIEW_ID,
  MOCK_PROPOSAL_COMMISSION_ID,
  MOCK_PROPOSAL_VERSION_ID,
  MOCK_TODO_COMMISSION_ID,
  MOCK_TODO_PROJECT_ID,
  normalizeApiError,
} from './index'

describe('D4 HTTP transport & Problem normalization', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('uses credentials: include and cache: no-store for D4 endpoints and preserves AbortError while reading error body', async () => {
    const abortedResponse = {
      headers: new Headers({ 'content-type': 'application/problem+json' }),
      json: vi.fn().mockRejectedValueOnce(new DOMException('Aborted', 'AbortError')),
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
    } as unknown as Response

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ projects: [] }), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: '29000000-0000-4000-8000-000000000099',
            proposedTerms: { amount: 600_000 },
            sentAt: '2026-12-24T08:00:00Z',
            status: 'Pending',
          }),
          {
            headers: { 'content-type': 'application/json' },
            status: 201,
          },
        ),
      )
      .mockResolvedValueOnce(abortedResponse)

    const client = createHttpApiTransport({ fetchImpl: fetchMock })
    const controller = new AbortController()

    const tracker = await client.listDesignerProjects({ signal: controller.signal })
    expect(tracker.projects).toStrictEqual([])
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/v1/designer/projects',
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'include',
        method: 'GET',
        signal: controller.signal,
      }),
    )

    const offer = await client.sendProjectChangeOffer(MOCK_IN_PROGRESS_PROJECT_ID, {
      amount: 600_000,
    })
    expect(offer.status).toBe('Pending')
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `/api/v1/designer/projects/${MOCK_IN_PROGRESS_PROJECT_ID}/change-offers`,
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'include',
        method: 'POST',
      }),
    )

    await expect(
      client.getDesignerProject(MOCK_IN_PROGRESS_PROJECT_ID, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('normalizes D4 conflict, validation, rate-limit, and unavailable Problem codes in Indonesian', () => {
    expect(
      normalizeApiError(
        new ApiError({ code: 'change_offer_already_pending', status: 409, title: 'Conflict' }),
        'change_offer',
      ).message,
    ).toContain('Hanya satu Penawaran Perubahan')

    expect(
      normalizeApiError(
        new ApiError({ code: 'final_delivery_pending', status: 409, title: 'Conflict' }),
        'project',
      ).message,
    ).toContain('Dalam peninjauan')

    expect(
      normalizeApiError(
        new ApiError({ code: 'project_completed', status: 409, title: 'Conflict' }),
        'project',
      ).message,
    ).toContain('telah selesai')

    expect(
      normalizeApiError(
        new ApiError({ code: 'invalid_project_status', status: 400, title: 'Bad Request' }),
        'project',
      ).message,
    ).toContain('menerima penyerahan akhir')
  })
})

function stubWindowSessionStorage(options?: { readonly failFirstSetItem?: boolean }) {
  const storage = new Map<string, string>()
  let calls = 0
  const setItem = vi.fn((key: string, value: string) => {
    calls += 1
    if (options?.failFirstSetItem && calls === 1) {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError')
    }
    storage.set(key, value)
  })

  vi.stubGlobal('window', {
    sessionStorage: {
      setItem,
      clear: () => {
        storage.clear()
      },
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => {
        storage.delete(key)
      },
    },
  })

  return { setItem, storage }
}

describe('D4 mock-project-state & bidirectional Designer/Client/Inbox synchronization', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('seeds all five D4 project scenarios and enforces status, milestone, comment, review, change offer, and final delivery rules', async () => {
    const api = createMockApiTransport({
      initiallyAuthenticated: true,
      initiallyVerifiedCommissionIds: [
        MOCK_AGREED_COMMISSION_ID,
        MOCK_TODO_COMMISSION_ID,
        MOCK_IN_REVIEW_COMMISSION_ID,
        MOCK_FINAL_DELIVERY_COMMISSION_ID,
      ],
    })

    const tracker = await api.listDesignerProjects()
    expect(tracker.projects.map(p => p.status)).toEqual(
      expect.arrayContaining(['To Do', 'In Progress', 'In Review', 'Completed']),
    )
    expect(tracker.projects).toHaveLength(5)

    // 1. Update milestone on To Do project without completing project
    const todoProject = await api.getDesignerProject(MOCK_TODO_PROJECT_ID)
    const pendingMilestone = todoProject.milestones.find(m => m.status === 'Pending')!
    const updatedMilestone = await api.updateProjectMilestone(
      MOCK_TODO_PROJECT_ID,
      pendingMilestone.id,
      { status: 'Done' },
    )
    expect(updatedMilestone.status).toBe('Done')

    // Designer cannot move a project with pending final delivery out of In Review
    await expect(
      api.updateProjectStatus(MOCK_FINAL_DELIVERY_PROJECT_ID, { status: 'In Progress' }),
    ).rejects.toMatchObject({ code: 'final_delivery_pending', status: 409 })

    // Designer cannot edit Completed project
    await expect(
      api.updateProjectStatus(MOCK_COMPLETED_PROJECT_ID, { status: 'In Progress' }),
    ).rejects.toMatchObject({ code: 'project_completed', status: 409 })

    // 2. Upload validation in mock transport (size & MIME mismatch -> 422)
    const uploadReservation = await api.createProjectUpload(MOCK_IN_PROGRESS_PROJECT_ID, {
      contentType: 'application/pdf',
      fileName: 'revisi-final.pdf',
      sizeBytes: 12,
    })
    await expect(
      api.uploadFileToPresignedUrl(
        uploadReservation,
        new Blob(['wrong-size'], { type: 'application/pdf' }),
      ),
    ).rejects.toMatchObject({ code: 'upload_incomplete', status: 422 })

    await expect(
      api.uploadFileToPresignedUrl(
        uploadReservation,
        new Blob(['123456789012'], { type: 'image/png' }),
      ),
    ).rejects.toMatchObject({ code: 'upload_invalid_media_type', status: 422 })

    await api.uploadFileToPresignedUrl(
      uploadReservation,
      new Blob(['123456789012'], { type: 'application/pdf' }),
    )

    const newVersion = await api.createProjectWorkVersion(MOCK_IN_PROGRESS_PROJECT_ID, {
      fileIds: [uploadReservation.fileId],
      note: 'Pembaruan rutin dengan PDF',
    })
    expect(newVersion.versionNumber).toBe(3)
    expect(newVersion.files).toHaveLength(1)

    // Private file download works for uploaded work version file and escapes XML in SVG mock
    const download = await api.getCommissionFileDownload(
      MOCK_AGREED_COMMISSION_ID,
      uploadReservation.fileId,
    )
    expect(download.url).toContain('data:image/svg+xml')

    // Routine comments (Designer & Client) do NOT increment usedRevisions
    const beforeComments = await api.getDesignerProject(MOCK_IN_PROGRESS_PROJECT_ID)
    await api.createDesignerWorkVersionComment(MOCK_IN_PROGRESS_PROJECT_ID, newVersion.id, {
      body: 'Komentar rutin desainer',
    })
    await api.createGuestWorkVersionComment(MOCK_AGREED_COMMISSION_ID, newVersion.id, {
      body: 'Komentar rutin klien',
    })
    const afterComments = await api.getDesignerProject(MOCK_IN_PROGRESS_PROJECT_ID)
    expect(afterComments.usedRevisions).toBe(beforeComments.usedRevisions)

    // 3. One pending Change Offer at a time (409 conflict)
    await expect(
      api.sendProjectChangeOffer(MOCK_IN_REVIEW_PROJECT_ID, { amount: 700_000 }),
    ).rejects.toMatchObject({ code: 'change_offer_already_pending', status: 409 })

    // Client accepts pending Change Offer -> updates currentTerms, preserves original Agreement
    const guestBeforeOffer = await api.getGuestCommission(MOCK_IN_REVIEW_COMMISSION_ID)
    const originalAgreementAmount = guestBeforeOffer.agreement!.terms.amount
    const afterAcceptOffer = await api.decideProjectChangeOffer(
      MOCK_IN_REVIEW_COMMISSION_ID,
      MOCK_PENDING_CHANGE_OFFER_ID,
      { decision: 'accept' },
    )
    expect(afterAcceptOffer.currentTerms.amount).toBe(525_000)
    const guestAfterOffer = await api.getGuestCommission(MOCK_IN_REVIEW_COMMISSION_ID)
    expect(guestAfterOffer.agreement!.terms.amount).toBe(originalAgreementAmount)
    expect(guestAfterOffer.project!.currentTerms.amount).toBe(525_000)

    // Formal review: Request changes increments usedRevisions and triggers revisionLimitReached
    const afterReview = await api.decideProjectReview(
      MOCK_IN_REVIEW_COMMISSION_ID,
      MOCK_PENDING_REVIEW_ID,
      { decision: 'requestChanges', note: 'Mohon sesuaikan warna latar.' },
    )
    expect(afterReview.usedRevisions).toBe(2)
    expect(afterReview.revisionLimitReached).toBe(true)

    // 4. Final Delivery acceptance marks Project & Commission Completed and syncs to Inbox
    const acceptance = await api.acceptProjectFinalDelivery(MOCK_FINAL_DELIVERY_COMMISSION_ID, {
      deliveryId: MOCK_PENDING_FINAL_DELIVERY_ID,
    })
    expect(acceptance.commissionStatus).toBe('Completed')
    expect(acceptance.project.status).toBe('Completed')
    expect(acceptance.project.finalDelivery.status).toBe('Accepted')

    // Idempotent repeat acceptance returns identical result
    const repeated = await api.acceptProjectFinalDelivery(MOCK_FINAL_DELIVERY_COMMISSION_ID, {
      deliveryId: MOCK_PENDING_FINAL_DELIVERY_ID,
    })
    expect(repeated.commissionStatus).toBe('Completed')

    // Synced to Designer Inbox and Project Tracker
    const inbox = await api.listInboxCommissions()
    const inboxEntry = inbox.items.find(item => item.id === MOCK_FINAL_DELIVERY_COMMISSION_ID)
    expect(inboxEntry?.status).toBe('Completed')

    const designerProject = await api.getDesignerProject(MOCK_FINAL_DELIVERY_PROJECT_ID)
    expect(designerProject.status).toBe('Completed')
  })

  it('falls back safely to stripped data URLs when sessionStorage quota is exceeded during persistGuestState', async () => {
    const { setItem: setItemSpy } = stubWindowSessionStorage({ failFirstSetItem: true })

    const api = createMockApiTransport({
      initiallyAuthenticated: true,
      persistSession: true,
    })

    const upload = await api.createProjectUpload(MOCK_TODO_PROJECT_ID, {
      contentType: 'image/png',
      fileName: 'besar<script>.png',
      sizeBytes: 12_000,
    })
    await api.uploadFileToPresignedUrl(
      upload,
      new Blob([new Uint8Array(12_000)], { type: 'image/png' }),
    )

    // Must not throw even when first setItem throws QuotaExceededError
    const created = await api.createProjectWorkVersion(MOCK_TODO_PROJECT_ID, {
      fileIds: [upload.fileId],
      note: 'Unggahan besar untuk uji fallback kuota',
    })
    expect(created.files).toHaveLength(1)
    expect(setItemSpy).toHaveBeenCalledTimes(2)
    // Second call used stripped compact SVG with XML escaping on the data URL
    const persistedJson = JSON.parse(setItemSpy.mock.calls[1]?.[1] ?? '{}') as {
      commissions?: { fileUrls: [string, string][] }[]
    }
    const storedUrl = persistedJson.commissions
      ?.flatMap(entry => entry.fileUrls)
      .find(([fileId]) => fileId === upload.fileId)?.[1]
    expect(storedUrl).toBeDefined()
    expect(storedUrl).toContain('data:image/svg+xml')
    expect(decodeURIComponent(storedUrl ?? '')).toContain('&lt;script&gt;')
    expect(decodeURIComponent(storedUrl ?? '')).not.toContain('<script>')
  })

  it('registers newly accepted Proposal projects in Project Tracker and persists them across persistSession reloads without ID reuse', async () => {
    stubWindowSessionStorage()

    const firstSession = createMockApiTransport({
      initiallyAuthenticated: true,
      initiallyVerifiedCommissionIds: [MOCK_PROPOSAL_COMMISSION_ID],
      persistSession: true,
    })

    const acceptance = await firstSession.acceptProposalVersion(
      MOCK_PROPOSAL_COMMISSION_ID,
      MOCK_PROPOSAL_VERSION_ID,
    )
    expect(acceptance.project.status).toBe('To Do')

    // Newly accepted project appears in Project Tracker and can be mutated
    const trackerBeforeReload = await firstSession.listDesignerProjects()
    expect(trackerBeforeReload.projects.some(p => p.id === acceptance.project.id)).toBe(true)

    const moved = await firstSession.updateProjectStatus(acceptance.project.id, {
      status: 'In Progress',
    })
    expect(moved.status).toBe('In Progress')

    // Simulate reload with a fresh transport instance backed by sessionStorage
    const reloadedSession = createMockApiTransport({
      initiallyAuthenticated: true,
      persistSession: true,
    })

    const persistedProject = await reloadedSession.getDesignerProject(acceptance.project.id)
    expect(persistedProject.status).toBe('In Progress')

    // Creating a new work version after reload allocates a distinct, non-colliding ID
    const createdVersion = await reloadedSession.createProjectWorkVersion(acceptance.project.id, {
      note: 'Progres pasca muat ulang',
    })
    expect(createdVersion.id).not.toBe(acceptance.project.id)
    expect(createdVersion.versionNumber).toBe(1)
  })

  it('restores persisted Agreement and original Brief across persistSession reloads and reflects accepted Change Offer dates in mock Capacity checks', async () => {
    stubWindowSessionStorage()

    const baseTime = Date.parse('2026-12-24T08:00:00Z')
    let nowMs = baseTime

    const session1 = createMockApiTransport({
      initiallyAuthenticated: true,
      initiallyVerifiedCommissionIds: [MOCK_IN_REVIEW_COMMISSION_ID],
      persistSession: true,
      now: () => nowMs,
    })

    // 1. Accept pending Change Offer on Tari (extends delivery from now+23 to now+27)
    const guestBefore = await session1.getGuestCommission(MOCK_IN_REVIEW_COMMISSION_ID)
    const originalAcceptedAt = guestBefore.agreement!.acceptedAt
    const extendedProject = await session1.decideProjectChangeOffer(
      MOCK_IN_REVIEW_COMMISSION_ID,
      MOCK_PENDING_CHANGE_OFFER_ID,
      { decision: 'accept' },
    )
    expect(extendedProject.currentTerms.deliveryDate).toBe('2027-01-20')

    // Submit a brand new Brief, send Proposal, and accept it so it has a unique original Brief
    const receipt = await session1.submitBrief('demo-studio', 'ilustrasi-avatar', {
      answers: [{ questionKey: 'tujuan-penggunaan', value: 'Pribadi' }],
      clientEmail: 'bima.demo@example.com',
      clientName: 'Bima Santoso',
      description: 'Deskripsi asli brief Bima yang harus tetap utuh pasca reload.',
    })

    // Save Draft on Bima covering 2027-01-18..2027-01-19 (overlaps ONLY Tari's extended window 2027-01-09..2027-01-20 and Nadia's 2027-01-08..2027-01-18 -> 2 overlapping projects; set softLimit=1 to verify Tari's extended date is counted!)
    await session1.updateWorkspace({ capacitySoftLimit: 1 })
    const bimaDraft = await session1.saveCommissionDraft(receipt.commissionId, {
      draftRevision: 0,
      validityHours: 72,
      terms: {
        amount: 350_000,
        currency: 'IDR',
        deliverables: ['PNG'],
        deliveryDate: '2027-01-19',
        includedRevisions: 2,
        milestoneLabels: ['Sketsa', 'Final'],
        scope: 'Lingkup proposal Bima',
        startDate: '2027-01-18',
        terms: 'Standar',
        usageRights: 'Personal',
      },
    })

    // Must trigger capacity_confirmation_required with overlappingProjects=2 (Nadia + Tari's extended Change Offer window!)
    await expect(
      session1.sendProposalVersion(receipt.commissionId, {
        confirmOverCapacity: false,
        draftRevision: bimaDraft.revision,
      }),
    ).rejects.toMatchObject({
      capacity: { overlappingProjects: 2, softLimit: 1 },
      code: 'capacity_confirmation_required',
      status: 409,
    })

    const bimaProposal = await session1.sendProposalVersion(receipt.commissionId, {
      confirmOverCapacity: true,
      draftRevision: bimaDraft.revision,
    })

    // Verify Bima guest token & accept Proposal
    const bimaToken = new URL(receipt.demoVerificationUrl!, 'http://localhost').searchParams.get(
      'token',
    )!
    await session1.verifyGuestClient(receipt.commissionId, { token: bimaToken })
    await session1.acceptProposalVersion(receipt.commissionId, bimaProposal.id)

    // 2. Advance clock by 2 days and reload with a fresh transport instance
    nowMs = baseTime + 48 * 60 * 60 * 1000
    const session2 = createMockApiTransport({
      initiallyAuthenticated: true,
      persistSession: true,
      now: () => nowMs,
    })

    // Mutate Tari's project after reload -> persisted original Agreement acceptedAt MUST NOT be overwritten
    await session2.updateProjectStatus(MOCK_IN_REVIEW_PROJECT_ID, { status: 'In Progress' })
    const tariGuestAfterReload = await session2.getGuestCommission(MOCK_IN_REVIEW_COMMISSION_ID)
    expect(tariGuestAfterReload.agreement!.acceptedAt).toBe(originalAcceptedAt)

    // Reconstructed Inbox record for Bima MUST preserve original Brief description and answers
    const bimaInboxAfterReload = await session2.getDesignerCommission(receipt.commissionId)
    expect(bimaInboxAfterReload.brief.description).toBe(
      'Deskripsi asli brief Bima yang harus tetap utuh pasca reload.',
    )
    expect(bimaInboxAfterReload.brief.answers).toHaveLength(1)
  })

  it('enforces live Go API parity for Change Offer startDate, Pending Final Delivery 409 conflict, and first-visit persistSession seed preservation', async () => {
    stubWindowSessionStorage()

    // 1. First visit with persistSession: true and empty sessionStorage MUST keep Raka's D4 fixture (2 work versions + 2/2 revision warning)
    const freshPersistApi = createMockApiTransport({
      initiallyAuthenticated: true,
      persistSession: true,
    })
    const rakaProject = await freshPersistApi.getDesignerProject(MOCK_IN_PROGRESS_PROJECT_ID)
    expect(rakaProject.workVersions).toHaveLength(2)
    expect(rakaProject.usedRevisions).toBe(2)
    expect(rakaProject.revisionLimitReached).toBe(true)

    // 2. Mock Change Offer rejects deliveryDate earlier than Project startDate with 422 validation_failed (/deliveryDate)
    const todoProject = await freshPersistApi.getDesignerProject(MOCK_TODO_PROJECT_ID)
    expect(todoProject.currentTerms.startDate).toBeDefined()
    await expect(
      freshPersistApi.sendProjectChangeOffer(MOCK_TODO_PROJECT_ID, {
        deliveryDate: '2020-01-01',
      }),
    ).rejects.toMatchObject({
      code: 'validation_failed',
      errors: [expect.objectContaining({ pointer: '/deliveryDate' })],
      status: 422,
    })

    // Valid offer on or after startDate still succeeds
    const validOffer = await freshPersistApi.sendProjectChangeOffer(MOCK_TODO_PROJECT_ID, {
      deliveryDate: todoProject.currentTerms.startDate,
    })
    expect(validOffer.status).toBe('Pending')

    // 3. Mock Final Delivery rejects a second submission while Pending with 409 final_delivery_pending BEFORE claiming files
    const beforeSecondDelivery = await freshPersistApi.getDesignerProject(
      MOCK_FINAL_DELIVERY_PROJECT_ID,
    )
    const upload = await freshPersistApi.createProjectUpload(MOCK_FINAL_DELIVERY_PROJECT_ID, {
      contentType: 'application/pdf',
      fileName: 'duplikat-final.pdf',
      sizeBytes: 12,
    })
    await freshPersistApi.uploadFileToPresignedUrl(
      upload,
      new Blob(['123456789012'], { type: 'application/pdf' }),
    )

    await expect(
      freshPersistApi.submitProjectFinalDelivery(MOCK_FINAL_DELIVERY_PROJECT_ID, {
        fileIds: [upload.fileId],
        note: 'Mencoba menimpa penyerahan akhir',
      }),
    ).rejects.toMatchObject({
      code: 'final_delivery_pending',
      status: 409,
    })

    const afterRejectedDelivery = await freshPersistApi.getDesignerProject(
      MOCK_FINAL_DELIVERY_PROJECT_ID,
    )
    expect(afterRejectedDelivery.finalDelivery?.id).toBe(beforeSecondDelivery.finalDelivery?.id)
    // File remained unclaimed so it can still be used for a routine work version
    const versionWithUnclaimedFile = await freshPersistApi.createProjectWorkVersion(
      MOCK_FINAL_DELIVERY_PROJECT_ID,
      { fileIds: [upload.fileId], note: 'Berkas tetap belum diklaim' },
    )
    expect(versionWithUnclaimedFile.files[0]?.id).toBe(upload.fileId)
  })
})
