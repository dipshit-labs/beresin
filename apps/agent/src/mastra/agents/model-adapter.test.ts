import type { MastraLanguageModel } from '@mastra/core/agent'
import type { MastraModelConfig } from '@mastra/core/llm'

import type {
  CommissionScope,
  ScopedBrief,
  ScopedClarificationReply,
} from '../../db/scoped-repository.ts'
import type { CommissionReadPort } from '../tools/commission-tools.ts'
import type {
  CommissionAnalysisOutcome,
  CommissionModelAdapter,
  ModelDecision,
} from './model-adapter.ts'

import { Agent } from '@mastra/core/agent'
import { describe, expect, it, vi } from 'vitest'

import { validateAnalysisResult } from '../../contracts/messages.ts'
import {
  DataUnavailableError,
  InputUnavailableError,
  InvalidRecommendationError,
} from '../../errors/stage-errors.ts'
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
const NEXT_ADD_ON_ID = '90000000-0000-4000-8000-000000000010'
const BOUND_SCOPE = {
  ...SCOPE,
  clarificationId: '60000000-0000-4000-8000-000000000001',
  replyRevision: 1,
}
const REPLY: ScopedClarificationReply = {
  answeredAt: '2027-01-05T03:00:00Z',
  answers: [{ answer: 'Personal digital use only.', questionId: 'q1' }],
  clarificationId: BOUND_SCOPE.clarificationId,
  replyRevision: BOUND_SCOPE.replyRevision,
  status: 'Answered',
  questions: [
    { question: 'Where will you use the artwork?', questionId: 'q1', topic: 'UsageRights' },
  ],
}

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

async function useChangingCatalog(repo: CommissionReadPort) {
  const pricing = (await repo.readStructuredPricing())!
  repo.readStructuredPricing = vi
    .fn(async () => ({
      ...pricing,
      addOns: [{ id: NEXT_ADD_ON_ID, label: 'New catalog entry', price: 200_000 }],
      basePrice: 1_000_000,
    }))
    .mockResolvedValueOnce(pricing)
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

type Suggestion = Extract<ModelDecision, { kind: 'Draft' }>['draft']
type Model = Extract<
  Exclude<MastraModelConfig, MastraLanguageModel>,
  { specificationVersion: 'v3' }
>
type Content = Awaited<ReturnType<Model['doGenerate']>>['content']

function readCall(toolName: string): Content {
  return [{ type: 'tool-call', input: '{}', toolCallId: `call-${toolName}`, toolName }]
}

function draftContent(overrides?: Partial<Suggestion>, envelope = true): Content {
  const draft = validDraftObject(overrides)
  return [{ type: 'text', text: JSON.stringify(envelope ? { decision: 'Draft', draft } : draft) }]
}

function expectCompleted(outcome: CommissionAnalysisOutcome) {
  expect(outcome.kind).toBe('Completed')
  if (outcome.kind !== 'Completed') {
    throw new Error(`Expected Completed outcome, got ${outcome.kind}`)
  }
  return outcome.result
}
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
  produce: (prompt: string, signal: AbortSignal | undefined) => Content | Promise<Content>,
): CommissionModelAdapter {
  const model: Model = {
    modelId: 'test',
    provider: 'local',
    specificationVersion: 'v3',
    supportedUrls: {},
    async doGenerate({ prompt, abortSignal }) {
      const content = await produce(JSON.stringify(prompt), abortSignal)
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

function expectClarificationNeeded(
  outcome: CommissionAnalysisOutcome,
): Extract<CommissionAnalysisOutcome, { kind: 'ClarificationNeeded' }> {
  expect(outcome.kind).toBe('ClarificationNeeded')
  if (outcome.kind !== 'ClarificationNeeded') {
    throw new Error(`Expected ClarificationNeeded outcome, got ${outcome.kind}`)
  }
  return outcome
}

describe('Commission Draft analysis', () => {
  it('lets the model choose scoped catalog and schedule reads but ignores model dates and prices', async () => {
    const repo = createRepo(BOUND_SCOPE, {}, { overload: true })
    await useChangingCatalog(repo)
    repo.readClarificationReply = vi.fn(async () => REPLY)
    const ctx = responseContext(repo, BOUND_SCOPE)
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
      expect(prompt).toContain('Personal digital use only.')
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
    const result = expectCompleted(
      await runWithToolCallObserver(collector, () => adapter.analyze(ctx)),
    )
    expect(repo.readStructuredPricing).toHaveBeenCalledTimes(1)
    expect(repo.readClarificationReply).toHaveBeenCalledTimes(1)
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
    const replyRecords = records.filter(r => r.toolName === 'ReadClarificationReply')
    expect(replyRecords).toHaveLength(2)
    for (const record of replyRecords) {
      expect(record).toMatchObject({
        outputSummary: { kind: 'ReplyMetadata', recordCount: 1 },
        status: 'Succeeded',
      })
    }
    expect(JSON.stringify(replyRecords)).not.toContain('Personal digital use only.')
    expect(
      records
        .filter(r => r.toolName === 'CheckCapacity' || r.toolName === 'CalculateQuote')
        .map(r => [r.toolName, r.status, r.warningCodes]),
    ).toEqual([
      ['CheckCapacity', 'Succeeded', ['CapacityExceeded', 'RushDeadline']],
      ['CalculateQuote', 'Succeeded', ['RushDeadline']],
    ])
  })

  it('keeps overlapping generations on their own catalog snapshots even for the same run', async () => {
    const repo = createRepo(SCOPE)
    await useChangingCatalog(repo)
    const ctx = responseContext(repo)
    const firstPrompt = Promise.withResolvers<void>()
    const bothPrompts = Promise.withResolvers<void>()
    let initialPrompts = 0
    const adapter = liveAdapter(ctx.tools, async prompt => {
      if (!prompt.includes('"role":"tool"')) {
        if (++initialPrompts === 1) firstPrompt.resolve()
        else bothPrompts.resolve()
        await bothPrompts.promise
        return readCall('ReadStructuredPricing')
      }
      const catalogId = prompt.includes(NEXT_ADD_ON_ID) ? NEXT_ADD_ON_ID : ADD_ON_ID
      return draftContent({ selectedAddOnIds: [catalogId] })
    })
    const first = adapter.analyze(ctx)
    await firstPrompt.promise
    const [aOutcome, bOutcome] = await Promise.all([first, adapter.analyze(ctx)])
    const a = expectCompleted(aOutcome)
    const b = expectCompleted(bOutcome)
    expect(a.quote).toMatchObject({
      addOns: [{ id: ADD_ON_ID, amount: 150_000 }],
      baseAmount: 800_000,
    })
    expect(b.quote).toMatchObject({
      addOns: [{ id: NEXT_ADD_ON_ID, amount: 200_000 }],
      baseAmount: 1_000_000,
    })
    expect(repo.readStructuredPricing).toHaveBeenCalledTimes(2)
  })

  it('provides the bound questions and answers without a model tool call and reuses the reply in the stub', async () => {
    const repo = createRepo(BOUND_SCOPE)
    const readReply = vi.fn(async () => REPLY)
    repo.readClarificationReply = readReply
    const ctx = responseContext(repo, BOUND_SCOPE)
    const live = liveAdapter(ctx.tools, prompt =>
      draftContent(
        {
          usageRights: {
            kind:
              prompt.includes('Where will you use the artwork?') &&
              prompt.includes('Personal digital use only.')
                ? 'Personal'
                : 'Commercial',
          },
        },
        false,
      ),
    )
    expect(expectCompleted(await live.analyze(ctx)).quote.usageRightsAmount).toBe(0)
    expect(readReply).toHaveBeenCalledTimes(1)

    expect(
      expectCompleted(await createStubCommissionModelAdapter().analyze(ctx)).quote
        .usageRightsAmount,
    ).toBe(0)
    expect(readReply).toHaveBeenCalledTimes(2)
  })

  it('does not query or reveal an unselected reply even if the model calls the tool', async () => {
    const repo = createRepo(SCOPE)
    const readReply = vi.fn(async () => REPLY)
    repo.readClarificationReply = readReply
    const ctx = responseContext(repo)
    const collector = createToolCallCollector()
    const adapter = liveAdapter(ctx.tools, prompt => {
      expect(prompt).not.toContain('Where will you use the artwork?')
      expect(prompt).not.toContain('Personal digital use only.')
      return prompt.includes('"role":"tool"') ? draftContent() : readCall('ReadClarificationReply')
    })

    await runWithToolCallObserver(collector, () => adapter.analyze(ctx))
    expect(
      collector.getRecords().filter(r => r.toolName === 'ReadClarificationReply'),
    ).toMatchObject([{ outputSummary: { kind: 'NoResult' }, status: 'Succeeded' }])
    expect(readReply).not.toHaveBeenCalled()
  })

  it.each([
    ['missing', null],
    ['different revision', { ...REPLY, replyRevision: 2 }],
    [
      'different Clarification',
      { ...REPLY, clarificationId: '60000000-0000-4000-8000-000000000002' },
    ],
    ['not Answered', { ...REPLY, status: 'Pending' }],
  ] satisfies [string, ScopedClarificationReply | null][])(
    'does not generate a Draft after verification when the bound reply is %s',
    async (_, reply) => {
      const repo = createRepo(BOUND_SCOPE)
      repo.readClarificationReply = async () => reply
      const ctx = responseContext(repo, BOUND_SCOPE)
      const produce = vi.fn(() => draftContent())
      await expect(liveAdapter(ctx.tools, produce).analyze(ctx)).rejects.toBeInstanceOf(
        InputUnavailableError,
      )
      expect(produce).not.toHaveBeenCalled()
    },
  )

  it('forwards attempt cancellation to the live provider', async () => {
    const controller = new AbortController()
    const ctx = { ...responseContext(), abortSignal: controller.signal }
    const providerSignal = Promise.withResolvers<AbortSignal | undefined>()
    const adapter = liveAdapter(ctx.tools, (_, signal) => {
      providerSignal.resolve(signal)
      return new Promise<Content>((_, reject) => {
        if (!signal) {
          reject(new Error('Provider did not receive an abort signal'))
          return
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    })
    const draft = adapter.analyze(ctx).then(
      () => null,
      (err: unknown) => err,
    )
    const signal = await providerSignal.promise
    controller.abort()
    expect(signal?.aborted).toBe(true)
    expect(await draft).toBeInstanceOf(Error)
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
    const result = expectCompleted(
      await liveAdapter(ctx.tools, prompt => {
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
      }).analyze({ ...ctx, allowClarification: false }),
    )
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
    const result = expectCompleted(
      await createStubCommissionModelAdapter({
        overridesByCommissionId: {
          [SCOPE.commissionId]: {
            exclusions: ['Berkas sumber berlapis'],
            selectedAddOnIds: [ADD_ON_ID],
            unknowns: [{ description: 'Dimensi belum jelas.', topic: 'Deliverables' }],
            usageRights: 'Personal',
          },
        },
      }).analyze(responseContext()),
    )
    expect(result.quote.totalAmount).toBe(1_110_000)
    expect(result.recommendation.scope.exclusions).toEqual(['Berkas sumber berlapis'])
    expect(result.unknowns).toEqual([
      { description: 'Dimensi belum jelas.', topic: 'Deliverables' },
    ])
  })

  it('rejects fabricated catalog IDs before calculating the quote', async () => {
    const ctx = responseContext()
    const collector = createToolCallCollector()
    const adapter = createCommissionModelAdapter(() => ({
      draft: validDraftObject({ selectedAddOnIds: ['99999999-9999-4999-8999-999999999999'] }),
      kind: 'Draft',
    }))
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

  it('returns validated Clarification questions in Indonesian or English when Brief details are missing', async () => {
    const idCtx = responseContext(
      createRepo(SCOPE, {
        answers: [],
        preferredDeadline: null,
        description:
          'Butuh ilustrasi maskot untuk kedai kopi, belum pasti dipakai untuk iklan berbayar.',
      }),
    )
    const idOutcome = expectClarificationNeeded(
      await createStubCommissionModelAdapter().analyze(idCtx),
    )
    expect(idOutcome.language).toBe('id')
    expect(idOutcome.questions.map(q => q.topic)).toEqual(['UsageRights'])
    expect(idOutcome.questions[0]?.question).toMatch(/penggunaan pribadi atau promosi komersial/i)

    const enCtx = responseContext(
      createRepo(SCOPE, {
        answers: [],
        description: 'Need an illustration, not sure if commercial or personal, due 15.',
        preferredDeadline: null,
      }),
    )
    const enOutcome = expectClarificationNeeded(
      await liveAdapter(enCtx.tools, prompt => {
        expect(prompt).toContain('in English')
        return [
          {
            type: 'text',
            text: JSON.stringify({
              decision: 'ClarificationNeeded',
              questions: [
                {
                  question: 'Is this artwork for personal use or commercial promotion?',
                  topic: 'UsageRights',
                },
                {
                  question: 'Which month and year is the target deadline?',
                  topic: 'Deadline',
                },
              ],
            }),
          },
        ]
      }).analyze(enCtx),
    )
    expect(enOutcome.language).toBe('en')
    expect(enOutcome.questions).toHaveLength(2)
  })

  it('rejects guardrail-violating Clarification questions and second Clarification rounds', async () => {
    const ctx = responseContext()
    const badAdapter = createCommissionModelAdapter(() => ({
      kind: 'ClarificationNeeded',
      questions: [
        {
          question: 'Can we offer a 10% discount and finalize at Rp 500.000?',
          questionId: '70000000-0000-4000-8000-000000000001',
          topic: 'Budget',
        },
      ],
    }))
    await expect(badAdapter.analyze(ctx)).rejects.toBeInstanceOf(InvalidRecommendationError)

    const boundRepo = createRepo(BOUND_SCOPE)
    boundRepo.readClarificationReply = async () => REPLY
    const boundCtx = responseContext(boundRepo, BOUND_SCOPE)
    const secondRoundAdapter = createCommissionModelAdapter(() => ({
      kind: 'ClarificationNeeded',
      questions: [
        {
          question: 'Are there any other usage channels?',
          questionId: '70000000-0000-4000-8000-000000000002',
          topic: 'UsageRights',
        },
      ],
    }))
    await expect(secondRoundAdapter.analyze(boundCtx)).rejects.toBeInstanceOf(
      InvalidRecommendationError,
    )

    await expect(badAdapter.analyze({ ...ctx, allowClarification: false })).rejects.toBeInstanceOf(
      InvalidRecommendationError,
    )
  })

  it('keeps every unanswered Clarification question under unknowns on Resume without starting a second round', async () => {
    const repo = createRepo(BOUND_SCOPE)
    const unansweredA = '70000000-0000-4000-8000-000000000002'
    const unansweredB = '70000000-0000-4000-8000-000000000003'
    repo.readClarificationReply = async () => ({
      ...REPLY,
      answers: [
        {
          answer: 'Commercial promotion on Instagram.',
          questionId: REPLY.questions[0]!.questionId,
        },
        { answer: 'Belum yakin', questionId: unansweredA },
      ],
      questions: [
        ...REPLY.questions,
        { question: 'Berapa jumlah karakter tambahan?', questionId: unansweredA, topic: 'Scope' },
        { question: 'Apa ukuran kanvas akhir?', questionId: unansweredB, topic: 'Scope' },
      ],
    })
    const ctx = responseContext(repo, BOUND_SCOPE)
    const live = liveAdapter(ctx.tools, prompt => {
      expect(prompt).toContain('Do not request another Clarification.')
      expect(prompt).toContain('Berapa jumlah karakter tambahan?')
      return draftContent(
        {
          unknowns: [{ description: 'Aspek rasio kanvas belum disebutkan.', topic: 'Scope' }],
        },
        false,
      )
    })
    const result = expectCompleted(await live.analyze(ctx))
    expect(result.unknowns).toEqual([
      { description: 'Aspek rasio kanvas belum disebutkan.', topic: 'Scope' },
      {
        description: 'Pertanyaan klarifikasi belum terjawab: Berapa jumlah karakter tambahan?',
        topic: 'Scope',
      },
      {
        description: 'Pertanyaan klarifikasi belum terjawab: Apa ukuran kanvas akhir?',
        topic: 'Scope',
      },
    ])
  })

  it('forces ClarificationNeeded on round 1 when the live model returns Draft despite missing Brief gaps', async () => {
    const ctx = responseContext(
      createRepo(SCOPE, {
        answers: [],
        description: 'Need a character mascot, not sure if personal or commercial yet.',
        preferredDeadline: null,
      }),
    )
    const outcome = expectClarificationNeeded(
      await liveAdapter(ctx.tools, () =>
        draftContent({ usageRights: { kind: 'Unknown' } }, true),
      ).analyze(ctx),
    )
    expect(outcome.language).toBe('en')
    expect(outcome.questions.map(q => q.topic)).toEqual(['UsageRights'])
    expect(outcome.questions[0]?.question).toMatch(/personal use or commercial promotion/i)
  })

  it('does not ask for UsageRights when the Brief specifies Personal even if the model returns Unknown', async () => {
    const ctx = responseContext(
      createRepo(SCOPE, {
        description: 'Need a half-body avatar illustration for my profile.',
        preferredDeadline: '2027-01-25',
        answers: [
          {
            type: 'single_choice',
            prompt: 'Usage?',
            questionKey: 'usage',
            value: 'Personal',
          },
        ],
      }),
    )
    const outcome = expectCompleted(
      await liveAdapter(ctx.tools, () =>
        draftContent({ usageRights: { kind: 'Unknown' } }, true),
      ).analyze(ctx),
    )
    expect(outcome.quote.totalAmount).toBeNull()
  })

  it('rejects guardrail-violating UsageRights text instead of rewriting it to a template', async () => {
    const ctx = responseContext(
      createRepo(SCOPE, {
        answers: [],
        description: 'Butuh maskot kedai kopi, belum pasti komersial atau pribadi.',
        preferredDeadline: null,
      }),
    )
    const badUsageAdapter = createCommissionModelAdapter(() => ({
      kind: 'ClarificationNeeded',
      questions: [
        {
          question: 'Apakah kami tawarkan diskon untuk hak pakai komersial?',
          questionId: '70000000-0000-4000-8000-000000000001',
          topic: 'UsageRights',
        },
      ],
    }))
    await expect(badUsageAdapter.analyze(ctx)).rejects.toBeInstanceOf(InvalidRecommendationError)
  })
})
