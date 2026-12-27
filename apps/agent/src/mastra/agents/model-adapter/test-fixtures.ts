import type { MastraLanguageModel } from '@mastra/core/agent'
import type { MastraModelConfig } from '@mastra/core/llm'

import type { CommissionScope, ScopedBrief } from '../../../db/scoped-repository.ts'
import type { QueueCommand } from '../../../queue/command-queue.ts'
import type {
  RetryBudgetRow,
  RetryBudgetSnapshot,
  RowUpdateFields,
  RunRetryBudget,
} from '../../../queue/retry-budget/types.ts'
import type { CommissionReadPort } from '../../tools/commission-tools.ts'
import type { CommissionAnalysisOutcome, CommissionModelAdapter, ModelDecision } from './types.ts'

import { Agent } from '@mastra/core/agent'
import { expect, vi } from 'vitest'

import { validateRetryBudgetLedger } from '../../../contracts/messages.ts'
import {
  buildOutcomeUpdate,
  planActiveDispatch,
  resolveNonActiveAuthorization,
  toSnapshot,
} from '../../../queue/retry-budget/transitions.ts'
import {
  commissionRequestContextSchema,
  createCommissionRequestContext,
} from '../../request-context.ts'
import { createCommissionTools } from '../../tools/commission-tools.ts'
import { createCommissionModelAdapter } from './commission-adapter.ts'
import { createMastraDraftSource } from './mastra-draft-source.ts'

export const SCOPE: CommissionScope = {
  briefVersion: 1,
  commissionId: '20000000-0000-4000-8000-000000000002',
  runId: '30000000-0000-4000-8000-000000000002',
  workspaceId: '10000000-0000-4000-8000-000000000001',
}

export const REFERENCE_TIME = new Date('2027-01-05T03:00:00Z')
export const ADD_ON_ID = '90000000-0000-4000-8000-000000000001'
export const NEXT_ADD_ON_ID = '90000000-0000-4000-8000-000000000010'

export type Suggestion = Extract<ModelDecision, { kind: 'Draft' }>['draft']
export type Model = Extract<
  Exclude<MastraModelConfig, MastraLanguageModel>,
  { specificationVersion: 'v3' }
>
export type Content = Awaited<ReturnType<Model['doGenerate']>>['content']

export function createRepo(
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

export async function useChangingCatalog(repo: CommissionReadPort) {
  const pricing = (await repo.readStructuredPricing())!
  repo.readStructuredPricing = vi
    .fn(async () => ({
      ...pricing,
      addOns: [{ id: NEXT_ADD_ON_ID, label: 'New catalog entry', price: 200_000 }],
      basePrice: 1_000_000,
    }))
    .mockResolvedValueOnce(pricing)
}

export function validDraftObject(overrides: Partial<Suggestion> = {}): Suggestion {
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

export function readCall(toolName: string): Content {
  return [{ type: 'tool-call', input: '{}', toolCallId: `call-${toolName}`, toolName }]
}

export function draftContent(overrides?: Partial<Suggestion>, envelope = true): Content {
  const draft = validDraftObject(overrides)
  return [{ type: 'text', text: JSON.stringify(envelope ? { decision: 'Draft', draft } : draft) }]
}

export function expectCompleted(outcome: CommissionAnalysisOutcome) {
  expect(outcome.kind).toBe('Completed')
  if (outcome.kind !== 'Completed') {
    throw new Error(`Expected Completed outcome, got ${outcome.kind}`)
  }
  return outcome.result
}

export function responseContext(repo = createRepo(SCOPE), scope = SCOPE) {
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

function applyRowUpdate(row: RetryBudgetRow, fields: RowUpdateFields): RetryBudgetRow {
  return {
    ...row,
    active_attempt_id: fields.activeAttemptId,
    active_operation_id: fields.activeOperationId,
    last_failure_reason: fields.lastFailureReason,
    ledger: fields.ledger,
    operations: fields.operations,
    recorded_outcome: fields.recordedOutcome,
    recorded_outcome_command_id: fields.recordedOutcomeCommandId,
    status: fields.status,
    terminal_failure_code: fields.terminalFailureCode,
  }
}

/**
 * In-memory RunRetryBudget that delegates state transitions to the real pure reducer functions so
 * unit tests exercise production retry-budget semantics without PostgreSQL.
 */
export function createFakeRunRetryBudget(runId = SCOPE.runId): {
  budget: RunRetryBudget
  getSnapshot: () => RetryBudgetSnapshot
} {
  const command: QueueCommand = {
    attempt: 1,
    claimedBy: 'test-worker',
    commandId: '10000000-0000-4000-8000-000000000001',
    commandType: 'AnalyzeCommission',
    commissionId: SCOPE.commissionId,
    runId,
    workspaceId: SCOPE.workspaceId,
  }
  let row: RetryBudgetRow = {
    active_attempt_id: null,
    active_operation_id: null,
    command_id: command.commandId,
    commission_id: command.commissionId,
    last_failure_reason: null,
    operations: [],
    recorded_outcome: null,
    recorded_outcome_command_id: null,
    run_id: runId,
    status: 'Active',
    terminal_failure_code: null,
    workspace_id: command.workspaceId,
    ledger: validateRetryBudgetLedger({
      commandId: command.commandId,
      extraAttempts: [],
      runId,
      schemaVersion: 2,
    }),
  }

  const getSnapshot = () => toSnapshot(row, command.commandId)

  const budget: RunRetryBudget = {
    async authorizeDispatch(request) {
      const { ledger, operations } = getSnapshot()
      const nonActive = resolveNonActiveAuthorization(row, ledger)
      if (nonActive !== null) return nonActive
      const plan = planActiveDispatch(row, command, ledger, operations, request)
      row = applyRowUpdate(row, plan.update)
      return plan.authorization
    },
    async inspect() {
      return getSnapshot()
    },
    async recordOutcome(dispatch, outcome) {
      const { ledger, operations } = getSnapshot()
      if (row.status !== 'Active') {
        return { ledger, reason: 'NotActive', recorded: false, status: row.status }
      }
      if (
        row.active_operation_id !== dispatch.operationId ||
        row.active_attempt_id !== (dispatch.attemptId ?? null)
      ) {
        return { ledger, reason: 'Superseded', recorded: false, status: row.status }
      }
      const update = buildOutcomeUpdate(
        row,
        command.commandId,
        ledger,
        operations,
        dispatch,
        outcome,
      )
      row = applyRowUpdate(row, update)
      return { ledger, recorded: true, status: update.status }
    },
  }

  return { budget, getSnapshot }
}

export function liveAdapter(
  tools: ReturnType<typeof createCommissionTools>,
  produce: (prompt: string, signal: AbortSignal | undefined) => Content | Promise<Content>,
  finishReasonOverride?: 'content-filter' | 'length',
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
          unified:
            finishReasonOverride ??
            (content.some(c => c.type === 'tool-call') ? 'tool-calls' : 'stop'),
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
        errorProcessorDefaults: false,
        instructions: 'Draft a Commission recommendation.',
        maxProcessorRetries: 0,
        maxRetries: 0,
        model,
        requestContextSchema: commissionRequestContextSchema,
        tools,
      }),
    ),
  )
}
