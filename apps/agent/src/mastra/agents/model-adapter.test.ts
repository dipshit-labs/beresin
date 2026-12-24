import type { MastraLanguageModel } from '@mastra/core/agent'
import type { MastraModelConfig } from '@mastra/core/llm'

import type { CommissionScope, ScopedBrief } from '../../db/scoped-repository.ts'
import type { CommissionReadPort } from '../tools/commission-tools.ts'
import type { CommissionModelAdapter } from './model-adapter.ts'

import { Agent } from '@mastra/core/agent'
import { describe, expect, it } from 'vitest'

import { validateAnalysisResult } from '../../contracts/messages.ts'
import { DataUnavailableError, InvalidRecommendationError } from '../../errors.ts'
import {
  commissionRequestContextSchema,
  createCommissionRequestContext,
} from '../request-context.ts'
import { createCommissionTools } from '../tools/commission-tools.ts'
import { createToolCallCollector, runWithToolCallObserver } from '../tools/tool-call-recorder.ts'
import {
  createCommissionModelAdapter,
  createMastraDraftSource,
  createStubCommissionModelAdapter,
} from './model-adapter.ts'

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

function validDraftObject(overrides: Partial<Suggestion> = {}): Suggestion {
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

type Suggestion = Awaited<ReturnType<Parameters<typeof createCommissionModelAdapter>[0]>>
type Model = Extract<
  Exclude<MastraModelConfig, MastraLanguageModel>,
  { specificationVersion: 'v3' }
>
type Content = Awaited<ReturnType<Model['doGenerate']>>['content']

function responseContext(repo = createRepo(SCOPE), scope = SCOPE) {
  return {
    referenceTime: REFERENCE_TIME,
    requestContext: createCommissionRequestContext(scope, REFERENCE_TIME),
    scope,
    tools: createCommissionTools({
      createRepository: actualScope => {
        expect(actualScope).toEqual(scope)
        return repo
      },
    }),
  }
}

function liveAdapter(
  tools: ReturnType<typeof createCommissionTools>,
  produce: (prompt: string) => Content,
): CommissionModelAdapter {
  const model: Model = {
    modelId: 'test',
    provider: 'local',
    specificationVersion: 'v3',
    supportedUrls: {},
    async doGenerate({ prompt }) {
      const content = produce(JSON.stringify(prompt))
      return {
        content,
        warnings: [],
        finishReason: {
          raw: undefined,
          unified: content.some(c => c.type === 'tool-call') ? 'tool-calls' : 'stop',
        },
        usage: {
          inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
          outputTokens: { reasoning: 0, text: 1, total: 1 },
        },
      }
    },
    async doStream() {
      throw new Error('Test model only supports generate')
    },
  }
  return createCommissionModelAdapter(
    createMastraDraftSource(
      new Agent({
        id: 'commission-agent',
        name: 'Commission agent test',
        instructions: 'Draft a Commission recommendation.',
        model,
        requestContextSchema: commissionRequestContextSchema,
        tools,
      }),
    ),
  )
}

describe('Commission Draft analysis', () => {
  it('lets the model choose scoped catalog and schedule reads but ignores model dates and prices', async () => {
    const scope = {
      ...SCOPE,
      clarificationId: '60000000-0000-4000-8000-000000000001',
      replyRevision: 1,
    }
    const repo = createRepo(scope, {}, { overload: true })
    repo.readClarificationReply = async () => ({
      answeredAt: '2027-01-05T03:00:00Z',
      answers: [{ answer: 'Promosi digital saja.', questionId: 'q1' }],
      clarificationId: scope.clarificationId,
      questions: [{ question: 'Usage?', questionId: 'q1', topic: 'UsageRights' }],
      replyRevision: 1,
      status: 'Answered',
    })
    const ctx = responseContext(repo, scope)
    const collector = createToolCallCollector()
    let initialPrompt = ''
    const adapter = liveAdapter(ctx.tools, prompt => {
      if (!prompt.includes('"role":"tool"')) {
        initialPrompt = prompt
        return [
          'ReadStructuredPricing',
          'ReadWorkingHours',
          'ReadWorkload',
          'ReadClarificationReply',
        ].map((toolName, i) => ({
          type: 'tool-call',
          input: '{}',
          toolCallId: `read-${i}`,
          toolName,
        }))
      }
      expect(prompt).toContain(ADD_ON_ID)
      expect(prompt).toContain('Format media sosial')
      expect(prompt).toContain('Promosi digital saja.')
      expect(prompt).toContain('Asia/Jakarta')
      expect(prompt).toContain('2027-01-27')
      return [
        {
          type: 'text',
          text: JSON.stringify({
            ...validDraftObject(),
            preferredDeadline: '2027-06-15',
            proposedDeliveryDate: '2027-06-15',
            proposedStartDate: '2027-06-01',
            totalAmount: 1,
          }),
        },
      ]
    })
    const result = await runWithToolCallObserver(collector, () => adapter.analyze(ctx))
    expect(initialPrompt).toContain('sketsa-referensi.png (image/png, 204800 bytes)')
    expect(initialPrompt).toContain('Attachments (count: 1, text metadata only')
    expect(initialPrompt).toContain('Tujuan penggunaan?')
    expect(initialPrompt).not.toContain('"type":"image"')
    expect(initialPrompt).not.toContain('"type":"file"')
    validateAnalysisResult(result)
    expect(result.quote).toEqual({
      addOns: [{ id: ADD_ON_ID, amount: 150_000, label: 'Format media sosial' }],
      baseAmount: 800_000,
      currency: 'IDR',
      rushFeeAmount: 160_000,
      totalAmount: 1_350_000,
      usageRightsAmount: 240_000,
    })
    expect(result.schedule).toMatchObject({
      capacity: { exceedsSoftLimit: true },
      preferredDeadline: '2027-01-15',
      proposedDeliveryDate: '2027-01-15',
      proposedStartDate: '2027-01-05',
    })
    expect(result.schedule.capacity.overlappingCommitments).toHaveLength(3)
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
    const records = collector.getRecords()
    expect(records.filter(r => r.toolName === 'ReadStructuredPricing')).toHaveLength(2)
    expect(records.filter(r => r.toolName === 'ReadWorkingHours')).toHaveLength(2)
    expect(records.filter(r => r.toolName === 'ReadWorkload')).toHaveLength(2)
    expect(records.find(r => r.toolName === 'ReadClarificationReply')).toMatchObject({
      outputSummary: { kind: 'ReplyMetadata', recordCount: 1 },
      status: 'Succeeded',
    })
    expect(
      records
        .filter(r => r.toolName === 'CheckCapacity' || r.toolName === 'CalculateQuote')
        .map(r => [r.toolName, r.status, r.warningCodes]),
    ).toEqual([
      ['CheckCapacity', 'Succeeded', ['CapacityExceeded', 'RushDeadline']],
      ['CalculateQuote', 'Succeeded', ['RushDeadline']],
    ])
  })

  it('uses English deterministic warnings and unknowns for an English Brief', async () => {
    const ctx = responseContext(
      createRepo(
        SCOPE,
        {
          answers: [],
          description:
            'I need a character mascot illustration for our coffee shop launch and social media promotion.',
        },
        { overload: true },
      ),
    )
    const result = await liveAdapter(ctx.tools, prompt => {
      expect(prompt).toContain('in English')
      return [
        {
          type: 'text',
          text: JSON.stringify(
            validDraftObject({
              milestoneLabels: [],
              selectedAddOnIds: [],
              summary: 'Draft recommendation for a coffee shop mascot illustration.',
              unknowns: [],
              usageRights: { kind: 'Unknown' },
            }),
          ),
        },
      ]
    }).analyze(ctx)
    expect(result.quote).toMatchObject({ totalAmount: null, usageRightsAmount: null })
    expect(result.unknowns).toEqual([
      { description: expect.stringContaining('Usage rights'), topic: 'UsageRights' },
    ])
    expect(result.warnings.find(w => w.code === 'CapacityExceeded')?.message).toContain(
      'active commitments overlap',
    )
    expect(result.recommendation.usageRights.terms).toContain('Usage rights')
    expect(result.recommendation.milestoneLabels).toEqual([
      'Konsep maskot',
      'Sketsa',
      'Pewarnaan',
      'Penyerahan',
    ])
  })

  it('keeps Commission-specific stub overrides in the same pricing pipeline', async () => {
    const result = await createStubCommissionModelAdapter({
      overridesByCommissionId: {
        [SCOPE.commissionId]: {
          exclusions: ['Berkas sumber berlapis'],
          selectedAddOnIds: [ADD_ON_ID],
          unknowns: [{ description: 'Dimensi belum jelas.', topic: 'Deliverables' }],
          usageRights: 'Personal',
        },
      },
    }).analyze(responseContext())
    expect(result.quote.totalAmount).toBe(1_110_000)
    expect(result.recommendation.scope.exclusions).toEqual(['Berkas sumber berlapis'])
    expect(result.unknowns).toEqual([
      { description: 'Dimensi belum jelas.', topic: 'Deliverables' },
    ])
  })

  it('rejects fabricated catalog IDs before calculating the quote', async () => {
    const ctx = responseContext()
    const collector = createToolCallCollector()
    const adapter = createCommissionModelAdapter(() =>
      validDraftObject({ selectedAddOnIds: ['99999999-9999-4999-8999-999999999999'] }),
    )
    await expect(
      runWithToolCallObserver(collector, () => adapter.analyze(ctx)),
    ).rejects.toBeInstanceOf(InvalidRecommendationError)
    expect(collector.getRecords().some(r => r.toolName === 'CalculateQuote')).toBe(false)
  })

  it.each(['', 'PRIVATE_MALFORMED_DRAFT', '{"summary":1,"hidden":"PRIVATE_MALFORMED_DRAFT"}'])(
    'maps invalid SDK structured output to a safe domain error',
    async text => {
      const ctx = responseContext()
      const result = liveAdapter(ctx.tools, () => (text ? [{ type: 'text', text }] : [])).analyze(
        ctx,
      )
      await expect(result).rejects.toBeInstanceOf(InvalidRecommendationError)
      await expect(result).rejects.toHaveProperty(
        'message',
        'Claude did not return a valid structured Draft',
      )
      await expect(result).rejects.not.toHaveProperty('cause')
    },
  )

  it.each(['missingBrief', 'missingPolicy', 'missingPricing'] as const)(
    'reports missing scoped data before invoking generation: %s',
    async missing => {
      const ctx = responseContext(createRepo(SCOPE, {}, { [missing]: true }))
      const adapter = createCommissionModelAdapter(() => {
        throw new Error('Unexpected model call')
      })
      await expect(adapter.analyze(ctx)).rejects.toBeInstanceOf(DataUnavailableError)
    },
  )

  it('does not turn provider failures into bad Drafts', async () => {
    const ctx = responseContext()
    const failure = new Error('provider unavailable')
    const adapter = createCommissionModelAdapter(
      createMastraDraftSource({
        generate: async () => {
          throw failure
        },
      }),
    )
    await expect(adapter.analyze(ctx)).rejects.toBe(failure)
  })
})
