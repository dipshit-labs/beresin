import type { ActiveCommitment } from '../src/calculators/capacity.ts'
import type { ClarificationQuestion } from '../src/contracts/messages.ts'
import type {
  CommissionScope,
  ScopedBrief,
  ScopedClarificationReply,
  ScopedServicePolicy,
  ScopedStructuredPricing,
  ScopedWorkingHours,
} from '../src/db/scoped-repository.ts'
import type { BriefLanguage } from '../src/lib/language.ts'
import type { CommissionReadPort } from '../src/mastra/tools/commission-tools.ts'

import { randomUUID } from 'node:crypto'

import { validateAnalysisResult } from '../src/contracts/messages.ts'
import { sanitizeErrorSummary } from '../src/errors/retry.ts'
import { validateClarificationQuestions } from '../src/lib/clarification.ts'
import { createCommissionAgent } from '../src/mastra/agents/commission-agent.ts'
import { createCommissionModelAdapter } from '../src/mastra/agents/model-adapter/commission-adapter.ts'
import { createMastraDraftSource } from '../src/mastra/agents/model-adapter/mastra-draft-source.ts'
import { createCommissionRequestContext } from '../src/mastra/request-context.ts'
import { createCommissionTools } from '../src/mastra/tools/commission-tools.ts'
import {
  createToolCallCollector,
  runWithToolCallObserver,
} from '../src/mastra/tools/tool-call-recorder.ts'

const DEFAULT_MODEL = 'claude-sonnet-5-6'
const WORKSPACE_ID = '10000000-0000-4000-8000-000000000001'
const CLEAR_COMMISSION_ID = '20000000-0000-4000-8000-000000000001'
const AMBIGUOUS_COMMISSION_ID = '20000000-0000-4000-8000-000000000002'
const PROJECT_1_COMMISSION_ID = '20000000-0000-4000-8000-000000000011'
const PROJECT_2_COMMISSION_ID = '20000000-0000-4000-8000-000000000012'

const REFERENCE_TIME = new Date('2027-01-05T03:00:00Z') // Tue 2027-01-05 10:00 WIB

const SCHEDULE: ScopedWorkingHours = {
  calendarExceptions: [],
  capacitySoftLimit: 2,
  timeZone: 'Asia/Jakarta',
  workingHours: (['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as const).map(
    dayOfWeek => ({
      dayOfWeek,
      endTime: '17:00',
      startTime: '09:00',
    }),
  ),
}

// Mirrors apps/api/internal/seed/seed.go active overlapping Projects relative to 2027-01-05.
const ACTIVE_COMMITMENTS: ActiveCommitment[] = [
  {
    commissionId: PROJECT_1_COMMISSION_ID,
    endDate: '2027-01-14',
    kind: 'Project',
    startDate: '2027-01-03',
  },
  {
    commissionId: PROJECT_2_COMMISSION_ID,
    endDate: '2027-01-17',
    kind: 'Project',
    startDate: '2027-01-05',
  },
]

interface FixtureSpec {
  brief: ScopedBrief
  name: string
  policy: ScopedServicePolicy
  pricing: ScopedStructuredPricing
  proposedStartDate?: string
}

// Fixtures mirror apps/api/internal/seed/seed.go DemoClearCommissionID and DemoAmbiguousCommissionID.
const FIXTURES: FixtureSpec[] = [
  {
    name: 'clear-avatar',
    proposedStartDate: '2027-01-18',
    brief: {
      attachments: [],
      budgetAmount: 400_000,
      budgetCurrency: 'IDR',
      clientName: 'Dina Maharani',
      commissionId: CLEAR_COMMISSION_ID,
      preferredDeadline: '2027-01-25',
      serviceTitle: 'Ilustrasi Avatar Karakter',
      submittedAt: '2027-01-05T02:00:00Z',
      version: 1,
      workspaceId: WORKSPACE_ID,
      answers: [
        {
          type: 'single_choice',
          prompt: 'Apakah ilustrasi ini untuk penggunaan pribadi atau komersial?',
          questionKey: 'tujuan-penggunaan',
          value: 'Pribadi',
        },
      ],
      description:
        'Ilustrasi setengah badan satu karakter bergaya kasual dengan latar warna polos untuk avatar pribadi.',
    },
    policy: {
      defaultMilestoneLabels: ['Sketsa', 'Pewarnaan', 'Penyerahan'],
      extraRevisionPrice: 75_000,
      includedRevisions: 2,
      policySource: 'workspaceDefault',
      terms:
        'Harga mencakup revisi minor sesuai kuota. Waktu pengerjaan dihitung sejak Proposal diterima oleh klien.',
    },
    pricing: {
      basePrice: 350_000,
      commercialUsageFee: { type: 'fixed', amount: 200_000 },
      currency: 'IDR',
      estimatedTurnaroundDays: 5,
      rushFee: { type: 'percentage', basisPoints: 2000 },
      addOns: [
        {
          id: '90000000-0000-4000-8000-000000000000',
          label: 'Latar ilustrasi detail',
          price: 120_000,
        },
      ],
    },
  },
  {
    name: 'ambiguous-commercial-overlap',
    brief: {
      answers: [],
      attachments: [],
      budgetAmount: 1_000_000,
      budgetCurrency: 'IDR',
      clientName: 'Bagas Wijaya',
      commissionId: AMBIGUOUS_COMMISSION_ID,
      preferredDeadline: '2027-01-12',
      serviceTitle: 'Ilustrasi Maskot Brand',
      submittedAt: '2027-01-05T02:00:00Z',
      version: 1,
      workspaceId: WORKSPACE_ID,
      description:
        'Butuh ilustrasi maskot karakter untuk pembukaan kedai kopi minggu depan. Belum pasti apakah juga akan dipakai di iklan berbayar atau kemasan cetak.',
    },
    policy: {
      defaultMilestoneLabels: ['Konsep maskot', 'Sketsa', 'Pewarnaan', 'Penyerahan'],
      extraRevisionPrice: 150_000,
      includedRevisions: 2,
      policySource: 'serviceSpecific',
      terms:
        'Hak pakai komersial wajib dijelaskan ruang lingkup kanalnya sebelum Proposal dikirim. Berkas sumber berlapis tidak termasuk.',
    },
    pricing: {
      basePrice: 800_000,
      commercialUsageFee: { type: 'percentage', basisPoints: 3000 },
      currency: 'IDR',
      estimatedTurnaroundDays: 10,
      rushFee: { type: 'percentage', basisPoints: 2000 },
      addOns: [
        {
          id: '90000000-0000-4000-8000-000000000001',
          label: 'Format media sosial',
          price: 150_000,
        },
      ],
    },
  },
]

function createFixturePort(
  fixture: FixtureSpec,
  reply: ScopedClarificationReply | null,
): CommissionReadPort {
  return {
    readBrief: async () => fixture.brief,
    readClarificationReply: async () => reply,
    readServicePolicy: async () => fixture.policy,
    readStructuredPricing: async () => fixture.pricing,
    readWorkingHours: async () => SCHEDULE,
    readWorkload: async () => ACTIVE_COMMITMENTS,
  }
}

function summarizeToolCalls(collector: ReturnType<typeof createToolCallCollector>) {
  return collector.getRecords().map(record => ({
    durationMs: record.durationMs,
    inputSummary: record.inputSummary,
    outputSummary: record.outputSummary,
    status: record.status,
    toolName: record.toolName,
    warningCodes: record.warningCodes,
  }))
}

async function runLiveTurn(params: {
  allowClarification: boolean
  apiKey: string
  fixture: FixtureSpec
  model: string
  reply: ScopedClarificationReply | null
  scope: CommissionScope
  priorClarification?: {
    clarificationId: string
    language?: BriefLanguage
    questions: ClarificationQuestion[]
  }
}) {
  const collector = createToolCallCollector()
  const tools = createCommissionTools({
    createRepository: () => createFixturePort(params.fixture, params.reply),
  })
  const agent = createCommissionAgent({
    apiKey: params.apiKey,
    model: params.model,
    tools,
  })
  const adapter = createCommissionModelAdapter(createMastraDraftSource(agent))
  const requestContext = createCommissionRequestContext(params.scope, REFERENCE_TIME)
  const outcome = await runWithToolCallObserver(collector, () =>
    adapter.analyze({
      allowClarification: params.allowClarification,
      ...(params.priorClarification ? { priorClarification: params.priorClarification } : {}),
      ...(params.fixture.proposedStartDate
        ? { proposedStartDate: params.fixture.proposedStartDate }
        : {}),
      referenceTime: REFERENCE_TIME,
      requestContext,
      scope: params.scope,
      tools,
    }),
  )
  return { outcome, toolCalls: summarizeToolCalls(collector) }
}

async function verifyClarificationRound(params: {
  apiKey: string
  fixture: FixtureSpec
  model: string
  scope: CommissionScope
  toolCalls: ReturnType<typeof summarizeToolCalls>
  outcome: {
    clarificationId: string
    language: BriefLanguage
    questions: ClarificationQuestion[]
  }
}): Promise<boolean> {
  const { apiKey, fixture, model, outcome, scope, toolCalls } = params
  if (fixture.name === 'clear-avatar') {
    console.error(`Fixture ${fixture.name} unexpectedly requested Clarification.`)
    return false
  }
  const questions = validateClarificationQuestions(outcome.questions)
  console.log(
    JSON.stringify(
      {
        clarificationId: outcome.clarificationId,
        fixture: fixture.name,
        language: outcome.language,
        outcome: 'ClarificationNeeded',
        questions,
        toolCalls,
      },
      null,
      2,
    ),
  )

  const usageQuestion = questions.find(q => q.topic === 'UsageRights')
  if (!usageQuestion) {
    console.error(`Fixture ${fixture.name} did not include a UsageRights question.`)
    return false
  }
  // Simulate one partial client reply to verify Resume produces a Draft without a second round.
  const reply: ScopedClarificationReply = {
    answeredAt: '2027-01-05T04:00:00Z',
    clarificationId: outcome.clarificationId,
    questions,
    replyRevision: 1,
    status: 'Answered',
    answers: [
      {
        answer: 'Komersial untuk promosi media sosial kedai kopi.',
        questionId: usageQuestion.questionId,
      },
    ],
  }
  const resumed = await runLiveTurn({
    allowClarification: false,
    apiKey,
    fixture,
    model,
    reply,
    priorClarification: {
      clarificationId: outcome.clarificationId,
      language: outcome.language,
      questions,
    },
    scope: {
      ...scope,
      clarificationId: outcome.clarificationId,
      replyRevision: 1,
    },
  })
  if (resumed.outcome.kind !== 'Completed') {
    console.error(`Fixture ${fixture.name} unexpectedly requested a second Clarification.`)
    return false
  }
  const validated = validateAnalysisResult(resumed.outcome.result)
  console.log(
    JSON.stringify(
      {
        fixture: `${fixture.name}:resumed`,
        outcome: 'Completed',
        result: validated,
        toolCalls: resumed.toolCalls,
      },
      null,
      2,
    ),
  )
  if (validated.schedule.capacity.overlappingCommitments.length === 0) {
    console.error(`Fixture ${fixture.name} expected overlapping commitments on Resume.`)
    return false
  }
  return true
}

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) {
    console.error('ANTHROPIC_API_KEY is required to run the live-Claude smoke script.')
    process.exitCode = 1
    return
  }
  const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL
  let failed = false

  for (const fixture of FIXTURES) {
    const scope: CommissionScope = {
      briefVersion: fixture.brief.version,
      commissionId: fixture.brief.commissionId,
      runId: randomUUID(),
      workspaceId: fixture.brief.workspaceId,
    }
    const { outcome, toolCalls } = await runLiveTurn({
      allowClarification: true,
      apiKey,
      fixture,
      model,
      reply: null,
      scope,
    })

    if (outcome.kind === 'ClarificationNeeded') {
      const ok = await verifyClarificationRound({
        apiKey,
        fixture,
        model,
        outcome,
        scope,
        toolCalls,
      })
      if (!ok) failed = true
      continue
    }

    if (fixture.name === 'ambiguous-commercial-overlap') {
      console.error(`Fixture ${fixture.name} unexpectedly skipped Clarification.`)
      failed = true
      continue
    }
    const validated = validateAnalysisResult(outcome.result)
    if (validated.schedule.capacity.overlappingCommitments.length > 0) {
      console.error(`Fixture ${fixture.name} expected zero overlapping commitments.`)
      failed = true
    }
    console.log(
      JSON.stringify(
        {
          fixture: fixture.name,
          outcome: 'Completed',
          result: validated,
          toolCalls,
        },
        null,
        2,
      ),
    )
  }

  if (failed) {
    process.exitCode = 1
  }
}

main().catch((err: unknown) => {
  console.error(sanitizeErrorSummary(err))
  process.exitCode = 1
})
