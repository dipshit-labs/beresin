import type { CommissionScope, ScopedBrief } from '../../db/scoped-repository.ts'
import type { CommissionReadPort } from '../tools/commission-tools.ts'
import type { ClaudeDraftOutput, CommissionAgentLike } from './claude-model-adapter.ts'

import { describe, expect, it, vi } from 'vitest'

import { validateAnalysisResult } from '../../contracts/messages.ts'
import {
  DataUnavailableError,
  InvalidRecommendationError,
  ModelUnavailableError,
} from '../../errors.ts'
import { createCommissionRequestContext } from '../request-context.ts'
import { createCommissionTools } from '../tools/commission-tools.ts'
import { createToolCallCollector, runWithToolCallObserver } from '../tools/tool-call-recorder.ts'
import { createClaudeCommissionModelAdapter } from './claude-model-adapter.ts'

const SCOPE: CommissionScope = {
  briefVersion: 1,
  commissionId: '20000000-0000-4000-8000-000000000002',
  runId: '30000000-0000-4000-8000-000000000002',
  workspaceId: '10000000-0000-4000-8000-000000000001',
}

const REFERENCE_TIME = new Date('2027-01-05T03:00:00Z')
const ADD_ON_ID = '90000000-0000-4000-8000-000000000001'

function createRepo(
  scope: CommissionScope,
  briefOverrides: Partial<ScopedBrief> = {},
  options: {
    missingBrief?: boolean
    missingPolicy?: boolean
    missingPricing?: boolean
    overload?: boolean
  } = {},
): CommissionReadPort {
  return {
    scope,
    readBrief: async () =>
      options.missingBrief
        ? null
        : {
            budgetAmount: 1_500_000,
            budgetCurrency: 'IDR',
            clientName: 'Bagas Wijaya',
            commissionId: scope.commissionId,
            description: 'Maskot untuk promosi pembukaan kedai kopi.',
            preferredDeadline: '2027-01-15',
            serviceTitle: 'Ilustrasi Maskot Brand',
            submittedAt: '2027-01-05T02:00:00.000Z',
            version: 1,
            workspaceId: scope.workspaceId,
            answers: [
              {
                type: 'single_choice',
                prompt: 'Tujuan penggunaan?',
                questionKey: 'tujuan-penggunaan',
                value: 'Komersial',
              },
            ],
            attachments: [
              {
                contentType: 'image/png',
                fileId: '70000000-0000-4000-8000-000000000001',
                fileName: 'sketsa-referensi.png',
                position: 0,
                sizeBytes: 204_800,
              },
            ],
            ...briefOverrides,
          },
    readClarificationReply: async () => null,
    readServicePolicy: async () =>
      options.missingPolicy
        ? null
        : {
            defaultMilestoneLabels: ['Konsep maskot', 'Sketsa', 'Pewarnaan', 'Penyerahan'],
            extraRevisionPrice: 150_000,
            includedRevisions: 2,
            policySource: 'serviceSpecific',
            terms: 'Hak pakai komersial wajib dikonfirmasi.',
          },
    readStructuredPricing: async () =>
      options.missingPricing
        ? null
        : {
            addOns: [{ id: ADD_ON_ID, label: 'Format media sosial', price: 150_000 }],
            basePrice: 800_000,
            commercialUsageFee: { type: 'percentage', basisPoints: 3000 },
            currency: 'IDR',
            estimatedTurnaroundDays: 10,
            rushFee: { type: 'percentage', basisPoints: 2000 },
          },
    readWorkingHours: async () => ({
      calendarExceptions: [],
      capacitySoftLimit: 2,
      timeZone: 'Asia/Jakarta',
      workingHours: [
        { dayOfWeek: 'monday', endTime: '17:00', startTime: '09:00' },
        { dayOfWeek: 'tuesday', endTime: '17:00', startTime: '09:00' },
        { dayOfWeek: 'wednesday', endTime: '17:00', startTime: '09:00' },
        { dayOfWeek: 'thursday', endTime: '17:00', startTime: '09:00' },
        { dayOfWeek: 'friday', endTime: '17:00', startTime: '09:00' },
      ],
    }),
    readWorkload: async () =>
      options.overload
        ? [
            {
              commissionId: '20000000-0000-4000-8000-000000000011',
              endDate: '2027-01-21',
              kind: 'Project',
              startDate: '2027-01-12',
            },
            {
              commissionId: '20000000-0000-4000-8000-000000000012',
              endDate: '2027-01-26',
              kind: 'Project',
              startDate: '2027-01-12',
            },
            {
              commissionId: '20000000-0000-4000-8000-000000000013',
              endDate: '2027-01-27',
              kind: 'Hold',
              startDate: '2027-01-14',
            },
          ]
        : [],
  }
}

function validDraftObject(overrides: Partial<ClaudeDraftOutput> = {}): ClaudeDraftOutput {
  return {
    milestoneLabels: ['Konsep maskot', 'Sketsa', 'Pewarnaan', 'Penyerahan'],
    selectedAddOnIds: [ADD_ON_ID],
    summary: 'Rekomendasi draf maskot komersial untuk pembukaan kedai kopi.',
    scope: {
      deliverables: ['Satu PNG maskot resolusi tinggi'],
      description: 'Ilustrasi maskot untuk promosi kedai kopi.',
      exclusions: ['Berkas sumber berlapis'],
    },
    unknowns: [
      {
        description: 'Belum jelas apakah promosi mencakup iklan berbayar.',
        topic: 'UsageRights',
      },
    ],
    usageRights: {
      kind: 'Commercial',
      terms: 'Promosi digital kedai kopi.',
    },
    ...overrides,
  }
}

describe('createClaudeCommissionModelAdapter', () => {
  it('passes a text-only prompt with Brief and attachment metadata and reuses matching tool calls', async () => {
    const tools = createCommissionTools({
      createRepository: scope => createRepo(scope, {}, { overload: true }),
    })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)
    const collector = createToolCallCollector()

    const generate = vi.fn<CommissionAgentLike['generate']>(async (prompt, options) => {
      expect(typeof prompt).toBe('string')
      expect(prompt).toContain('sketsa-referensi.png')
      expect(prompt).toContain('image/png')
      expect(prompt).toContain('1')
      expect(prompt).toContain('Tujuan penggunaan?')
      expect(options.runId).toBe(SCOPE.runId)
      expect(options.requestContext).toBe(requestContext)
      expect(options.structuredOutput.jsonPromptInjection).toBe('auto')
      expect(options.maxSteps).toBeGreaterThanOrEqual(4)

      await tools.ReadBrief.execute!({}, { requestContext })
      await tools.ReadServicePolicy.execute!({}, { requestContext })
      await tools.ReadStructuredPricing.execute!({}, { requestContext })
      await tools.CalculateQuote.execute!(
        {
          preferredDeadline: '2027-01-15',
          selectedAddOnIds: [ADD_ON_ID],
          usageRights: 'Commercial',
        },
        { requestContext },
      )
      await tools.CheckCapacity.execute!({ preferredDeadline: '2027-01-15' }, { requestContext })

      return { object: validDraftObject() }
    })

    const adapter = createClaudeCommissionModelAdapter({ agent: { generate } })
    const result = await runWithToolCallObserver(collector, () =>
      adapter.analyze({ referenceTime: REFERENCE_TIME, requestContext, scope: SCOPE, tools }),
    )

    expect(validateAnalysisResult(result)).toEqual(result)
    expect(result.quote).toEqual({
      addOns: [{ id: ADD_ON_ID, amount: 150_000, label: 'Format media sosial' }],
      baseAmount: 800_000,
      currency: 'IDR',
      rushFeeAmount: 160_000,
      totalAmount: 1_350_000,
      usageRightsAmount: 240_000,
    })
    expect(result.schedule.capacity.overlappingCommitments).toHaveLength(3)
    expect(result.schedule.capacity.exceedsSoftLimit).toBe(true)
    expect(result.recommendation.revisions).toEqual({
      extraRevisionPrice: 150_000,
      includedRevisions: 2,
    })
    expect(result.recommendation.servicePolicyTerms).toBe('Hak pakai komersial wajib dikonfirmasi.')
    expect(result.warnings.map(w => w.code)).toEqual([
      'CapacityExceeded',
      'RushDeadline',
      'BriefGap',
    ])

    // Should reuse agent's matching CalculateQuote & CheckCapacity without duplicating them
    const calcQuoteCalls = collector.getRecords().filter(r => r.toolName === 'CalculateQuote')
    const checkCapCalls = collector.getRecords().filter(r => r.toolName === 'CheckCapacity')
    expect(calcQuoteCalls).toHaveLength(1)
    expect(checkCapCalls).toHaveLength(1)
  })

  it('recomputes deterministically when agent omits or mismatches quote/capacity tool calls', async () => {
    const tools = createCommissionTools({
      createRepository: scope => createRepo(scope, {}, { overload: false }),
    })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)
    const collector = createToolCallCollector()

    const generate = vi.fn<CommissionAgentLike['generate']>(async () => {
      // Agent called CalculateQuote with Personal instead of Commercial, and skipped CheckCapacity
      await tools.CalculateQuote.execute!(
        {
          preferredDeadline: '2027-01-15',
          selectedAddOnIds: [],
          usageRights: 'Personal',
        },
        { requestContext },
      )
      return {
        object: validDraftObject({
          selectedAddOnIds: [ADD_ON_ID],
          unknowns: [],
          usageRights: { kind: 'Commercial', terms: 'Commercial use.' },
        }),
      }
    })

    const adapter = createClaudeCommissionModelAdapter({ agent: { generate } })
    const result = await runWithToolCallObserver(collector, () =>
      adapter.analyze({ referenceTime: REFERENCE_TIME, requestContext, scope: SCOPE, tools }),
    )

    // Must reflect deterministic Commercial + add-on quote, not agent's mismatched Personal call
    expect(result.quote.usageRightsAmount).toBe(240_000)
    expect(result.quote.totalAmount).toBe(1_350_000)
    // Must not contain CapacityExceeded when overload is false
    expect(result.schedule.capacity.exceedsSoftLimit).toBe(false)
    expect(result.warnings.map(w => w.code)).not.toContain('CapacityExceeded')
    expect(collector.getRecords().filter(r => r.toolName === 'CalculateQuote')).toHaveLength(2)
    expect(collector.getRecords().filter(r => r.toolName === 'CheckCapacity')).toHaveLength(1)
  })

  it('recomputes CheckCapacity when agent supplies shifted proposedStartDate or proposedDeliveryDate', async () => {
    const tools = createCommissionTools({
      createRepository: scope => createRepo(scope, {}, { overload: true }),
    })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)
    const collector = createToolCallCollector()

    const generate = vi.fn<CommissionAgentLike['generate']>(async () => {
      // Agent tries to shift the window into the future to avoid overlapping commitments
      await tools.CheckCapacity.execute!(
        {
          preferredDeadline: '2027-01-15',
          proposedDeliveryDate: '2027-06-15',
          proposedStartDate: '2027-06-01',
        },
        { requestContext },
      )
      return {
        object: validDraftObject({
          selectedAddOnIds: [],
          unknowns: [],
          usageRights: { kind: 'Personal', terms: 'Pribadi.' },
        }),
      }
    })

    const adapter = createClaudeCommissionModelAdapter({ agent: { generate } })
    const result = await runWithToolCallObserver(collector, () =>
      adapter.analyze({ referenceTime: REFERENCE_TIME, requestContext, scope: SCOPE, tools }),
    )

    expect(result.schedule.capacity.exceedsSoftLimit).toBe(true)
    expect(result.schedule.capacity.overlappingCommitments).toHaveLength(3)
    expect(result.warnings.map(w => w.code)).toContain('CapacityExceeded')
    expect(collector.getRecords().filter(r => r.toolName === 'CheckCapacity')).toHaveLength(2)
  })

  it('uses English deterministic warnings and unknowns for an English Brief', async () => {
    const tools = createCommissionTools({
      createRepository: scope =>
        createRepo(
          scope,
          {
            answers: [],
            description:
              'I need a character mascot illustration for our coffee shop launch and social media promotion.',
          },
          { overload: true },
        ),
    })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)

    const generate = vi.fn<CommissionAgentLike['generate']>(async prompt => {
      expect(prompt).toContain('English')
      return {
        object: validDraftObject({
          selectedAddOnIds: [],
          summary: 'Draft recommendation for a coffee shop mascot illustration.',
          unknowns: [],
          usageRights: { kind: 'Unknown' },
        }),
      }
    })

    const adapter = createClaudeCommissionModelAdapter({ agent: { generate } })
    const result = await adapter.analyze({
      referenceTime: REFERENCE_TIME,
      requestContext,
      scope: SCOPE,
      tools,
    })

    expect(result.quote.usageRightsAmount).toBeNull()
    expect(result.quote.totalAmount).toBeNull()
    expect(result.unknowns).toHaveLength(1)
    expect(result.unknowns[0]?.topic).toBe('UsageRights')
    expect(result.unknowns[0]?.description).toContain('Usage rights')
    expect(result.warnings.find(w => w.code === 'CapacityExceeded')?.message).toContain(
      'active commitments overlap',
    )
    expect(result.recommendation.usageRights.terms).toContain('Usage rights')
  })

  it('rejects fabricated add-on IDs and missing/invalid structured output', async () => {
    const tools = createCommissionTools({
      createRepository: scope => createRepo(scope),
    })
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)

    const fabricatedAdapter = createClaudeCommissionModelAdapter({
      agent: {
        generate: async () => ({
          object: validDraftObject({
            selectedAddOnIds: ['99999999-9999-4999-8999-999999999999'],
          }),
        }),
      },
    })

    await expect(
      fabricatedAdapter.analyze({
        referenceTime: REFERENCE_TIME,
        requestContext,
        scope: SCOPE,
        tools,
      }),
    ).rejects.toBeInstanceOf(InvalidRecommendationError)

    const missingObjectAdapter = createClaudeCommissionModelAdapter({
      agent: {
        generate: async () => ({ object: undefined }),
      },
    })

    await expect(
      missingObjectAdapter.analyze({
        referenceTime: REFERENCE_TIME,
        requestContext,
        scope: SCOPE,
        tools,
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('root:'),
    })
  })

  it('throws DataUnavailableError when Brief, policy, or pricing is missing and preserves provider errors', async () => {
    const requestContext = createCommissionRequestContext(SCOPE, REFERENCE_TIME)
    const generate = vi.fn<CommissionAgentLike['generate']>(async () => ({
      object: validDraftObject(),
    }))
    const adapter = createClaudeCommissionModelAdapter({ agent: { generate } })

    const missingBriefTools = createCommissionTools({
      createRepository: scope => createRepo(scope, {}, { missingBrief: true }),
    })
    await expect(
      adapter.analyze({
        referenceTime: REFERENCE_TIME,
        requestContext,
        scope: SCOPE,
        tools: missingBriefTools,
      }),
    ).rejects.toBeInstanceOf(DataUnavailableError)

    const missingPolicyTools = createCommissionTools({
      createRepository: scope => createRepo(scope, {}, { missingPolicy: true }),
    })
    await expect(
      adapter.analyze({
        referenceTime: REFERENCE_TIME,
        requestContext,
        scope: SCOPE,
        tools: missingPolicyTools,
      }),
    ).rejects.toBeInstanceOf(DataUnavailableError)

    const missingPricingTools = createCommissionTools({
      createRepository: scope => createRepo(scope, {}, { missingPricing: true }),
    })
    await expect(
      adapter.analyze({
        referenceTime: REFERENCE_TIME,
        requestContext,
        scope: SCOPE,
        tools: missingPricingTools,
      }),
    ).rejects.toBeInstanceOf(DataUnavailableError)

    expect(generate).not.toHaveBeenCalled()

    const providerError = new ModelUnavailableError('rate limited', { retryable: true })
    const failingAdapter = createClaudeCommissionModelAdapter({
      agent: {
        generate: async () => {
          throw providerError
        },
      },
    })
    const validTools = createCommissionTools({
      createRepository: scope => createRepo(scope),
    })

    await expect(
      failingAdapter.analyze({
        referenceTime: REFERENCE_TIME,
        requestContext,
        scope: SCOPE,
        tools: validTools,
      }),
    ).rejects.toBe(providerError)
  })
})
