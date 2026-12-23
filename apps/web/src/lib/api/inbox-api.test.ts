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
})
