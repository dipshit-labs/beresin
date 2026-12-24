import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ApiError,
  createHttpApiTransport,
  createMockApiTransport,
  MOCK_CLARIFICATION_COMMISSION_ID,
  MOCK_FAILED_ANALYSIS_COMMISSION_ID,
  MOCK_LIVE_POLLING_COMMISSION_ID,
  MOCK_OVER_CAPACITY_COMMISSION_ID,
  MOCK_PROPOSAL_COMMISSION_ID,
  normalizeApiError,
  parseProblemResponse,
} from './index'

describe('D3 HTTP transport & Problem capacity parsing', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('uses credentials: include and cache: no-store for D3 designer endpoints and preserves AbortError', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ items: [] }), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            revision: 2,
            terms: { amount: 500_000, currency: 'IDR' },
            validityHours: 72,
          }),
          {
            headers: { 'content-type': 'application/json' },
            status: 200,
          },
        ),
      )
      .mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))

    const client = createHttpApiTransport({ fetchImpl: fetchMock })
    const controller = new AbortController()

    const inbox = await client.listInboxCommissions({ signal: controller.signal })
    expect(inbox.items).toStrictEqual([])
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/v1/designer/inbox',
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'include',
        method: 'GET',
        signal: controller.signal,
      }),
    )

    const saved = await client.saveCommissionDraft(MOCK_PROPOSAL_COMMISSION_ID, {
      draftRevision: 1,
      terms: { amount: 500_000, currency: 'IDR' },
      validityHours: 72,
    })
    expect(saved.revision).toBe(2)
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `/api/v1/designer/commissions/${MOCK_PROPOSAL_COMMISSION_ID}/draft`,
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'include',
        method: 'PUT',
      }),
    )

    await expect(
      client.getCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('parses RFC 9457 capacity_confirmation_required problem capacity payload and normalizes D3 codes', async () => {
    const response = new Response(
      JSON.stringify({
        type: 'https://beresin.app/problems/capacity',
        capacity: { overlappingHolds: 1, overlappingProjects: 2, softLimit: 2 },
        code: 'capacity_confirmation_required',
        detail: 'Capacity soft limit exceeded',
        status: 409,
        title: 'Conflict',
      }),
      {
        headers: { 'content-type': 'application/problem+json' },
        status: 409,
      },
    )

    const error = await parseProblemResponse(response)
    expect(error.status).toBe(409)
    expect(error.code).toBe('capacity_confirmation_required')
    expect(error.capacity).toStrictEqual({
      overlappingHolds: 1,
      overlappingProjects: 2,
      softLimit: 2,
    })
    expect(error.problem?.capacity).toStrictEqual(error.capacity)

    expect(normalizeApiError(error, 'proposal').message).toContain('batas kapasitas lunak')
    expect(
      normalizeApiError(
        new ApiError({ code: 'stale_draft', status: 409, title: 'Conflict' }),
        'draft',
      ).message,
    ).toContain('Revisi Draf sudah diperbarui')
    expect(
      normalizeApiError(
        new ApiError({ code: 'draft_currency_mismatch', status: 409, title: 'Conflict' }),
        'draft',
      ).message,
    ).toContain('Mata uang Draf berbeda')
  })
})

describe('D3 mock inbox state transitions', () => {
  it('progresses Queued -> Running -> Completed on polling and Running -> Failed cleanly', async () => {
    const mock = createMockApiTransport({ initiallyAuthenticated: true })

    // Live polling scenario: Queued -> Running -> Running -> Completed
    const poll1 = await mock.getCommissionAnalysis(MOCK_LIVE_POLLING_COMMISSION_ID)
    expect(poll1.status).toBe('Queued')

    const poll2 = await mock.getCommissionAnalysis(MOCK_LIVE_POLLING_COMMISSION_ID)
    expect(poll2.status).toBe('Running')
    expect(poll2.toolCalls.map(t => t.toolName)).toStrictEqual(['ReadBrief', 'ReadServicePolicy'])

    const poll3 = await mock.getCommissionAnalysis(MOCK_LIVE_POLLING_COMMISSION_ID)
    expect(poll3.status).toBe('Running')
    expect(poll3.toolCalls).toHaveLength(5)

    const poll4 = await mock.getCommissionAnalysis(MOCK_LIVE_POLLING_COMMISSION_ID)
    expect(poll4.status).toBe('Completed')
    expect(poll4.toolCalls.map(t => t.toolName)).toContain('CalculateQuote')
    expect(poll4.toolCalls.map(t => t.toolName)).toContain('CheckCapacity')

    const detailAfterComplete = await mock.getDesignerCommission(MOCK_LIVE_POLLING_COMMISSION_ID)
    expect(detailAfterComplete.draft?.revision).toBe(1)
    expect(detailAfterComplete.draft?.aiSnapshot?.runId).toBe(poll4.id)

    // Failed analysis scenario: Running -> Failed without blocking manual Draft save
    const failedRun = await mock.getCommissionAnalysis(MOCK_FAILED_ANALYSIS_COMMISSION_ID)
    expect(failedRun.status).toBe('Failed')
    expect(failedRun.failure?.message).toBeDefined()

    const manualDraft = await mock.saveCommissionDraft(MOCK_FAILED_ANALYSIS_COMMISSION_ID, {
      draftRevision: 0,
      validityHours: 72,
      terms: {
        amount: 900_000,
        currency: 'IDR',
        deliverables: ['PNG resolusi tinggi'],
        includedRevisions: 2,
        milestoneLabels: ['Sketsa', 'Final'],
        scope: 'Maskot burung hantu untuk aplikasi belajar anak.',
        terms: 'Ketentuan standar.',
        usageRights: 'Commercial',
      },
    })
    expect(manualDraft.revision).toBe(1)
  })

  it('enforces over-capacity confirmation, stale_draft, bypass clarification, rerun/apply, close, and private download', async () => {
    const mock = createMockApiTransport({ initiallyAuthenticated: true })

    // Over-capacity commission requires confirmOverCapacity: true
    await expect(
      mock.sendProposalVersion(MOCK_OVER_CAPACITY_COMMISSION_ID, {
        confirmOverCapacity: false,
        draftRevision: 1,
      }),
    ).rejects.toMatchObject({
      capacity: { overlappingHolds: 1, overlappingProjects: 2, softLimit: 2 },
      code: 'capacity_confirmation_required',
      status: 409,
    })

    const sent = await mock.sendProposalVersion(MOCK_OVER_CAPACITY_COMMISSION_ID, {
      confirmOverCapacity: true,
      draftRevision: 1,
    })
    expect(sent.status).toBe('Valid')
    expect(sent.version).toBe(1)

    // Stale draft check
    await expect(
      mock.saveCommissionDraft(MOCK_OVER_CAPACITY_COMMISSION_ID, {
        draftRevision: 99,
        terms: { currency: 'IDR' },
      }),
    ).rejects.toMatchObject({ code: 'stale_draft', status: 409 })

    // Close commission moves to Closed and releases active Hold
    await mock.closeCommission(MOCK_OVER_CAPACITY_COMMISSION_ID)
    const closedDetail = await mock.getDesignerCommission(MOCK_OVER_CAPACITY_COMMISSION_ID)
    expect(closedDetail.status).toBe('Closed')
    expect(closedDetail.hold?.status).toBe('Released')

    // Bypass clarification
    const bypassed = await mock.bypassCommissionClarification(MOCK_CLARIFICATION_COMMISSION_ID)
    expect(bypassed.status).toBe('Bypassed')

    // Re-run analysis on existing Draft creates separate candidate without overwriting Draft
    const beforeRerun = await mock.getDesignerCommission(MOCK_PROPOSAL_COMMISSION_ID)
    const originalSnapshotRunId = beforeRerun.draft?.aiSnapshot?.runId
    const rerun = await mock.rerunCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID)
    expect(rerun.status).toBe('Queued')
    await mock.getCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID)
    await mock.getCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID)
    await mock.getCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID)
    const completedRerun = await mock.getCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID)
    expect(completedRerun.status).toBe('Completed')
    expect(completedRerun.candidate?.runId).toBe(completedRerun.id)

    const appliedDraft = await mock.applyCommissionRecommendation(MOCK_PROPOSAL_COMMISSION_ID, {
      draftRevision: 1,
      runId: completedRerun.id,
    })
    expect(appliedDraft.revision).toBe(2)
    expect(appliedDraft.aiSnapshot?.runId).toBe(originalSnapshotRunId)

    // Designer can download private brief attachment with XML-safe SVG preview
    const download = await mock.getCommissionFileDownload(
      MOCK_PROPOSAL_COMMISSION_ID,
      '26000000-0000-4000-8000-000000000001',
    )
    expect(download.url).toContain('data:image/svg+xml')
  })

  it('propagates AbortError thrown while reading an HTTP error response body', async () => {
    const controller = new AbortController()
    const abortingResponse = {
      headers: new Headers({ 'content-type': 'application/problem+json' }),
      json: vi.fn(() => Promise.reject(new DOMException('Aborted during body read', 'AbortError'))),
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
    } as unknown as Response

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(abortingResponse)
    const client = createHttpApiTransport({ fetchImpl: fetchMock })

    await expect(
      client.getCommissionAnalysis(MOCK_PROPOSAL_COMMISSION_ID, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('recalculates mock Capacity overlaps dynamically from saved Draft dates', async () => {
    const fixedNow = Date.parse('2026-12-24T04:00:00Z')
    const mock = createMockApiTransport({ initiallyAuthenticated: true, now: () => fixedNow })

    const current = await mock.getDesignerCommission(MOCK_OVER_CAPACITY_COMMISSION_ID)
    expect(current.draft).toBeDefined()

    // Move Sinta's schedule 30..35 days ahead (outside all active Projects and Holds)
    const movedDraft = await mock.saveCommissionDraft(MOCK_OVER_CAPACITY_COMMISSION_ID, {
      draftRevision: current.draft!.revision,
      validityHours: 72,
      terms: {
        ...current.draft!.terms,
        deliveryDate: '2027-01-28',
        startDate: '2027-01-23',
      },
    })

    // Sending without confirmOverCapacity succeeds because 0 commitments overlap the new dates
    const sent = await mock.sendProposalVersion(MOCK_OVER_CAPACITY_COMMISSION_ID, {
      confirmOverCapacity: false,
      draftRevision: movedDraft.revision,
    })
    expect(sent.status).toBe('Valid')
  })

  it('synchronizes Commission state bidirectionally between Designer Inbox and Guest Portal in mock mode', async () => {
    const mock = createMockApiTransport({ initiallyAuthenticated: true })

    // 1. Client submits new Brief -> Designer saves Draft & sends Proposal -> Guest sees & accepts -> Designer sees Agreed + Locked Hold
    const receipt = await mock.submitBrief('demo-studio', 'ilustrasi-avatar', {
      answers: [{ questionKey: 'tujuan-penggunaan', value: 'Pribadi' }],
      clientEmail: 'aldi@example.com',
      clientName: 'Aldi Nugroho',
      description: 'Avatar editorial baru untuk profil kreator.',
    })
    const token = new URL(`https://beresin.local${receipt.demoVerificationUrl!}`).searchParams.get(
      'token',
    )!
    await mock.verifyGuestClient(receipt.commissionId, { token })

    const saved = await mock.saveCommissionDraft(receipt.commissionId, {
      draftRevision: 0,
      validityHours: 72,
      terms: {
        amount: 350_000,
        currency: 'IDR',
        deliverables: ['PNG 2048x2048'],
        deliveryDate: '2027-02-10',
        includedRevisions: 2,
        milestoneLabels: ['Sketsa', 'Final'],
        scope: 'Avatar setengah badan satu karakter.',
        startDate: '2027-02-05',
        terms: '',
        usageRights: 'Personal',
      },
    })
    const sent = await mock.sendProposalVersion(receipt.commissionId, {
      confirmOverCapacity: false,
      draftRevision: saved.revision,
    })

    const guestView = await mock.getGuestCommission(receipt.commissionId)
    expect(guestView.activeProposalVersion?.id).toBe(sent.id)

    const accepted = await mock.acceptProposalVersion(receipt.commissionId, sent.id)
    const designerAfterAccept = await mock.getDesignerCommission(receipt.commissionId)
    expect(designerAfterAccept.status).toBe('Agreed')
    expect(designerAfterAccept.hold?.status).toBe('Locked')
    expect(designerAfterAccept.projectId).toBe(accepted.project.id)

    // 2. Designer closes Dina's Commission -> Guest sees Closed & cannot accept
    await mock.verifyGuestClient(MOCK_PROPOSAL_COMMISSION_ID, { token: 'demo-token-proposal-v1' })
    await mock.closeCommission(MOCK_PROPOSAL_COMMISSION_ID)
    const closedGuest = await mock.getGuestCommission(MOCK_PROPOSAL_COMMISSION_ID)
    expect(closedGuest.status).toBe('Closed')
    expect(closedGuest.activeProposalVersion).toBeUndefined()

    // 3. Designer bypasses Clarification -> Guest sees Bypassed & cannot reply
    await mock.verifyGuestClient(MOCK_CLARIFICATION_COMMISSION_ID, {
      token: 'demo-token-clarification-v1',
    })
    await mock.bypassCommissionClarification(MOCK_CLARIFICATION_COMMISSION_ID)
    const bypassedGuest = await mock.getGuestCommission(MOCK_CLARIFICATION_COMMISSION_ID)
    expect(bypassedGuest.clarification?.status).toBe('Bypassed')
  })

  it('propagates Guest Proposal decline and Clarification reply back into Designer Inbox in mock mode', async () => {
    const mock = createMockApiTransport({ initiallyAuthenticated: true })

    // Guest declines Dina's active proposal -> Designer Inbox shows latestProposalDecline & Released Hold
    await mock.verifyGuestClient(MOCK_PROPOSAL_COMMISSION_ID, { token: 'demo-token-proposal-v1' })
    const guestDina = await mock.getGuestCommission(MOCK_PROPOSAL_COMMISSION_ID)
    const activeId = guestDina.activeProposalVersion!.id
    await mock.declineProposalVersion(MOCK_PROPOSAL_COMMISSION_ID, activeId, {
      decision: 'RequestChanges',
      note: 'Mohon sesuaikan latar belakang menjadi biru muda.',
    })

    const designerDina = await mock.getDesignerCommission(MOCK_PROPOSAL_COMMISSION_ID)
    expect(designerDina.hold?.status).toBe('Released')
    expect(designerDina.proposalVersions[0]?.status).toBe('Declined')
    expect(designerDina.proposalVersions[0]?.decline?.note).toContain('biru muda')

    // Guest replies to Clarification -> Designer sees Answered & Queued resumed analysis
    await mock.verifyGuestClient(MOCK_CLARIFICATION_COMMISSION_ID, {
      token: 'demo-token-clarification-v1',
    })
    const guestClar = await mock.getGuestCommission(MOCK_CLARIFICATION_COMMISSION_ID)
    await mock.replyToCommissionClarification(MOCK_CLARIFICATION_COMMISSION_ID, {
      clarificationId: guestClar.clarification!.id,
      answers: [
        {
          answer: 'Untuk media sosial dan cetak stiker.',
          questionId: guestClar.clarification!.questions[0]!.questionId,
        },
      ],
    })
    const designerClar = await mock.getDesignerCommission(MOCK_CLARIFICATION_COMMISSION_ID)
    expect(designerClar.clarification?.status).toBe('Answered')
    expect(designerClar.analysis.status).toBe('Queued')
  })
})
