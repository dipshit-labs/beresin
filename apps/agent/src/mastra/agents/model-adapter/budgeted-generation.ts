import type { Agent, ToolsetsInput } from '@mastra/core/agent'
import type { z } from 'zod'

import type { RetryableFailureCode } from '../../../contracts/messages.ts'
import type {
  AuthorizedDispatch,
  DispatchOutcomeInput,
  DispatchToken,
  RunRetryBudget,
} from '../../../queue/retry-budget/types.ts'
import type { V2CommissionRequestContext } from '../../../v2/request-context.ts'
import type { CommissionRequestContext } from '../../request-context.ts'

import { setTimeout as sleep } from 'node:timers/promises'

import { MAX_EXTRA_INFERENCE_ATTEMPTS } from '../../../contracts/messages.ts'
import {
  classifyInferenceFailure,
  isContentFilterError,
  isStructuredOutputError,
} from '../../../errors/classification.ts'
import { computeRetryDelayMs } from '../../../errors/retry.ts'
import {
  createBlockedError,
  HardSafetyBlockError,
  InvalidStructuredOutputError,
  RetryExhaustedError,
  StaleInputError,
} from '../../../errors/stage-errors.ts'
import {
  assertRetryBudgetCanDispatch,
  recordInferenceFailureOutcome,
  toAuthorizationError,
} from '../../../queue/retry-budget/transitions.ts'

interface BudgetedSession {
  abortSignal?: AbortSignal
  activeDispatch: DispatchToken | null
  activeStepKey: string
  activeStepNumber: number
  finishedSteps: number
  pendingDispatch: AuthorizedDispatch | null
  pendingOutcome: Promise<void> | null
  remainingRetries: number
  retryBaseDelayMs?: number
  retryBudget: RunRetryBudget
  terminalError: unknown
}

interface BaseGenerateOptions {
  abortSignal?: AbortSignal
  requestContext: CommissionRequestContext | V2CommissionRequestContext
  runId: string
  toolsets?: ToolsetsInput
}

const PROVIDER_BACKOFF_REASONS = new Set<RetryableFailureCode>([
  'Timeout',
  'RateLimited',
  'ProviderUnavailable',
])

function buildBaseGenerateOptions<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  options: BaseGenerateOptions,
) {
  return {
    abortSignal: options.abortSignal,
    maxSteps: 8,
    modelSettings: { maxRetries: 0 },
    requestContext: options.requestContext,
    runId: options.runId,
    structuredOutput: {
      errorStrategy: 'strict' as const,
      jsonPromptInjection: 'auto' as const,
      schema,
    },
    ...(options.toolsets ? { toolsets: options.toolsets } : {}),
  }
}

async function recordSessionOutcome(session: BudgetedSession, outcome: DispatchOutcomeInput) {
  const token = session.activeDispatch
  if (!token) {
    return { recorded: false, status: 'Active' as const }
  }
  const recorded = await session.retryBudget.recordOutcome(token, outcome)
  if (recorded.recorded) {
    session.activeDispatch = null
  }
  return recorded
}

async function closeActiveStepDispatch(
  session: BudgetedSession,
  expectedToken?: DispatchToken,
): Promise<void> {
  if (session.pendingOutcome) {
    await session.pendingOutcome
  }
  if (session.terminalError !== null) {
    throw session.terminalError
  }
  const token = session.activeDispatch
  if (!token || (expectedToken && token.operationId !== expectedToken.operationId)) {
    return
  }
  const work = (async () => {
    const recorded = await recordSessionOutcome(session, { kind: 'Succeeded' })
    if (!recorded.recorded) {
      session.terminalError = new StaleInputError('Analysis Run was superseded')
      throw session.terminalError
    }
  })()
  session.pendingOutcome = work
  try {
    await work
  } finally {
    if (session.pendingOutcome === work) {
      session.pendingOutcome = null
    }
  }
}

async function waitProviderRetryBackoff(
  session: BudgetedSession,
  reason: RetryableFailureCode,
): Promise<boolean> {
  if (!PROVIDER_BACKOFF_REASONS.has(reason)) return true
  const attempt = Math.max(1, MAX_EXTRA_INFERENCE_ATTEMPTS - session.remainingRetries + 1)
  const delayMs = computeRetryDelayMs(attempt, { baseDelayMs: session.retryBaseDelayMs })
  if (delayMs <= 0) return !session.abortSignal?.aborted
  try {
    await sleep(delayMs, undefined, { signal: session.abortSignal })
    return true
  } catch {
    return false
  }
}

async function authorizeRetryAfterFailure(
  session: BudgetedSession,
  failedOpId: string,
  reason: RetryableFailureCode,
): Promise<{ retry: true } | undefined> {
  const recorded = await recordSessionOutcome(session, { kind: 'RetryableFailure', reason })
  if (recorded.status === 'Exhausted') {
    session.terminalError = new RetryExhaustedError(reason)
    return undefined
  }
  if (!recorded.recorded) {
    session.terminalError = new StaleInputError('Analysis Run was superseded')
    return undefined
  }
  if (!(await waitProviderRetryBackoff(session, reason))) {
    return undefined
  }
  const origin =
    reason === 'InvalidStructuredOutput' || reason === 'CorrectableGuardrailRejection'
      ? 'Mastra'
      : 'Provider'
  const auth = await session.retryBudget.authorizeDispatch({
    kind: 'Step',
    operationId: failedOpId,
    origin,
    reason,
    stepKey: session.activeStepKey,
  })
  if (auth.kind !== 'Authorized') {
    session.terminalError = toAuthorizationError(auth)
    return undefined
  }
  session.remainingRetries = MAX_EXTRA_INFERENCE_ATTEMPTS - auth.ledger.extraAttempts.length
  session.pendingDispatch = auth
  return { retry: true }
}

async function recordHardSafetyBlock(session: BudgetedSession): Promise<HardSafetyBlockError> {
  await recordSessionOutcome(session, { kind: 'BlockedFailure', reason: 'HardSafetyBlock' })
  const error = new HardSafetyBlockError()
  session.terminalError = error
  return error
}

async function handleSessionApiError(
  session: BudgetedSession,
  error: unknown,
): Promise<{ retry: true } | undefined> {
  const active = session.activeDispatch
  if (session.abortSignal?.aborted || session.terminalError !== null || !active) return undefined
  const classified = classifyInferenceFailure(error)
  try {
    if (classified.kind === 'Blocked') {
      await recordSessionOutcome(session, { kind: 'BlockedFailure', reason: classified.reason })
      session.terminalError = createBlockedError(classified.reason)
      return undefined
    }
    if (classified.kind === 'Exhausted') {
      session.terminalError = error
      return undefined
    }
    if (classified.kind === 'NonRetryable') {
      await recordSessionOutcome(session, {
        code: classified.v1Code,
        kind: 'NonRetryableFailure',
      })
      return undefined
    }
    return await authorizeRetryAfterFailure(session, active.operationId, classified.reason)
  } catch (budgetErr) {
    session.terminalError = budgetErr
    return undefined
  }
}

async function requestEmptyOutputRepair(session: BudgetedSession): Promise<void> {
  const active = session.activeDispatch
  if (!active) throw new InvalidStructuredOutputError()
  const result = await authorizeRetryAfterFailure(
    session,
    active.operationId,
    'InvalidStructuredOutput',
  )
  if (!result) {
    throw session.terminalError ?? new InvalidStructuredOutputError()
  }
}

async function generateWithoutBudget<TSchema extends z.ZodTypeAny>(
  agent: Pick<Agent, 'generate'>,
  prompt: string,
  schema: TSchema,
  options: BaseGenerateOptions,
): Promise<z.infer<TSchema>> {
  let value: z.infer<TSchema> | undefined
  try {
    const result = await agent.generate(prompt, {
      ...buildBaseGenerateOptions(schema, options),
      errorProcessors: [],
      maxProcessorRetries: 0,
    })
    if (result.finishReason === 'content-filter') {
      throw new HardSafetyBlockError()
    }
    value = result.object as z.infer<TSchema> | undefined
  } catch (error) {
    if (isContentFilterError(error)) throw new HardSafetyBlockError()
    if (!isStructuredOutputError(error)) throw error
  }
  if (value === undefined) throw new InvalidStructuredOutputError()
  return value
}

async function runBudgetedGenerateAttempt<TSchema extends z.ZodTypeAny>(
  agent: Pick<Agent, 'generate'>,
  prompt: string,
  schema: TSchema,
  session: BudgetedSession,
  options: Omit<BaseGenerateOptions, 'abortSignal'>,
): Promise<z.infer<TSchema> | undefined> {
  try {
    const result = await agent.generate(prompt, {
      ...buildBaseGenerateOptions(schema, { ...options, abortSignal: session.abortSignal }),
      maxProcessorRetries: Math.max(0, session.remainingRetries),
      errorProcessors: [
        {
          id: 'beresin-retry-budget',
          processAPIError: ({ error }) => handleSessionApiError(session, error),
        },
      ],
      onStepFinish: async step => {
        if (step.finishReason === 'error' || step.finishReason === 'retry') {
          return
        }
        const finishedStepNumber = session.finishedSteps
        session.finishedSteps += 1
        if (session.abortSignal?.aborted || session.terminalError !== null) {
          return
        }
        if (step.finishReason === 'content-filter') {
          if (session.pendingOutcome) {
            await session.pendingOutcome
          }
          if (session.activeStepNumber === finishedStepNumber && session.activeDispatch) {
            throw await recordHardSafetyBlock(session)
          }
          return
        }
        if (step.finishReason === 'tool-calls') {
          if (session.pendingOutcome) {
            await session.pendingOutcome
          }
          if (session.activeStepNumber !== finishedStepNumber || !session.activeDispatch) {
            return
          }
          await closeActiveStepDispatch(session, session.activeDispatch)
        }
      },
      prepareStep: async ({ stepNumber }) => {
        session.abortSignal?.throwIfAborted()
        if (session.pendingDispatch) {
          session.activeDispatch = session.pendingDispatch
          session.activeStepNumber = stepNumber
          session.pendingDispatch = null
          return undefined
        }
        await closeActiveStepDispatch(session)
        session.activeStepKey = `step:${stepNumber}`
        const auth = await session.retryBudget.authorizeDispatch({
          kind: 'Step',
          stepKey: session.activeStepKey,
        })
        if (auth.kind !== 'Authorized') {
          session.terminalError = toAuthorizationError(auth)
          throw session.terminalError
        }
        session.remainingRetries = MAX_EXTRA_INFERENCE_ATTEMPTS - auth.ledger.extraAttempts.length
        session.activeStepNumber = stepNumber
        session.activeDispatch = auth
        return undefined
      },
    })
    if (result.finishReason === 'content-filter') {
      throw await recordHardSafetyBlock(session)
    }
    return result.object as z.infer<TSchema> | undefined
  } catch (error) {
    if (session.terminalError !== null) throw session.terminalError
    if (session.abortSignal?.aborted) throw error
    if (isContentFilterError(error)) {
      throw await recordHardSafetyBlock(session)
    }
    if (!isStructuredOutputError(error)) {
      if (session.activeDispatch) {
        await recordInferenceFailureOutcome(
          outcome => recordSessionOutcome(session, outcome),
          classifyInferenceFailure(error),
        )
      }
      throw error
    }
    return undefined
  }
}

async function finalizeBudgetedOutcome<T>(session: BudgetedSession, value: T): Promise<T> {
  if (session.activeDispatch) {
    const recorded = await recordSessionOutcome(session, {
      kind: 'Succeeded',
      recordedOutcome: { kind: 'ModelOutput', value },
    })
    if (!recorded.recorded) {
      throw recorded.status === 'Exhausted'
        ? new RetryExhaustedError()
        : new StaleInputError('Analysis Run was superseded')
    }
  }
  return value
}

export async function generateStructuredObject<TSchema extends z.ZodTypeAny>(
  agent: Pick<Agent, 'generate'>,
  prompt: string,
  schema: TSchema,
  options: BaseGenerateOptions & {
    retryBaseDelayMs?: number
    retryBudget?: RunRetryBudget
  },
): Promise<z.infer<TSchema>> {
  const { abortSignal, requestContext, retryBaseDelayMs, retryBudget, runId, toolsets } = options
  if (!retryBudget) {
    return generateWithoutBudget(agent, prompt, schema, {
      abortSignal,
      requestContext,
      runId,
      toolsets,
    })
  }
  const initialSnapshot = await retryBudget.inspect()
  assertRetryBudgetCanDispatch(initialSnapshot)
  if (initialSnapshot.recordedOutcome?.kind === 'ModelOutput') {
    const parsed = schema.safeParse(initialSnapshot.recordedOutcome.value)
    if (parsed.success) return parsed.data
  }
  const session: BudgetedSession = {
    abortSignal,
    activeDispatch: null,
    activeStepKey: 'step:0',
    activeStepNumber: -1,
    finishedSteps: 0,
    pendingDispatch: null,
    pendingOutcome: null,
    remainingRetries: initialSnapshot.remainingExtraAttempts,
    retryBaseDelayMs,
    retryBudget,
    terminalError: null,
  }
  while (true) {
    const value = await runBudgetedGenerateAttempt(agent, prompt, schema, session, {
      requestContext,
      runId,
      toolsets,
    })
    if (session.terminalError !== null) throw session.terminalError
    abortSignal?.throwIfAborted()
    if (value !== undefined) return finalizeBudgetedOutcome(session, value)
    await requestEmptyOutputRepair(session)
  }
}
