import type {
  BriefSourceRef,
  RunInput,
  TrustedV2Invocation,
  V2CommissionRequestContextValues,
} from './types.ts'

import { RequestContext } from '@mastra/core/request-context'
import { z } from 'zod'

import { cloneAndFreezeRunInput, extractBoundBrief, isValidV2RunInput } from './invocation.ts'
import { V2_COMMISSION_AGENT_MODE, V2_SCHEMA_VERSION, V2AuthorizationDeniedError } from './types.ts'

export const V2_TRUSTED_CONTEXT_KEYS = [
  'schemaVersion',
  'commandId',
  'mode',
  'boundBriefId',
  'input',
] as const

const TRUSTED_CONTEXT_KEY_SET: ReadonlySet<string> = new Set(V2_TRUSTED_CONTEXT_KEYS)

const ALLOWED_INVOCATION_KEYS: ReadonlySet<string> = new Set([
  ...V2_TRUSTED_CONTEXT_KEYS,
  'boundBrief',
  'queueMetadata',
])

const v2RunInputSchema = z.custom<RunInput>(
  value => isValidV2RunInput(value),
  'input failed canonical v2 RunInput schema validation',
)

export const v2CommissionRequestContextSchema = z
  .object({
    boundBriefId: z.uuid(),
    commandId: z.uuid(),
    input: v2RunInputSchema,
    mode: z.literal(V2_COMMISSION_AGENT_MODE),
    schemaVersion: z.literal(V2_SCHEMA_VERSION),
  })
  .strict()
  .superRefine((value, ctx) => {
    const boundBrief = extractBoundBrief(value.input)
    if (!boundBrief || boundBrief.id !== value.boundBriefId) {
      ctx.addIssue({
        code: 'custom',
        message: 'boundBriefId must match the single bound Brief in selectedSources',
        path: ['boundBriefId'],
      })
    }
  })

export type V2CommissionRequestContext = RequestContext<V2CommissionRequestContextValues>

export interface V2CommissionRequestContextReader {
  get: (key: keyof V2CommissionRequestContextValues) => unknown
  entries?: () => IterableIterator<[string, unknown]>
  keys?: () => IterableIterator<string>
  toJSON?: () => Record<string, unknown>
  all?: unknown
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasUnknownKey(keys: Iterable<string>): boolean {
  for (const key of keys) {
    if (!TRUSTED_CONTEXT_KEY_SET.has(key)) return true
  }
  return false
}

function hasUnknownEntryKey(entries: Iterable<[string, unknown]>): boolean {
  for (const [key] of entries) {
    if (!TRUSTED_CONTEXT_KEY_SET.has(key)) return true
  }
  return false
}

function hasUnknownRecordKey(value: unknown): boolean {
  return isPlainRecord(value) && hasUnknownKey(Object.keys(value))
}

function hasExtraContextKey(requestContext: V2CommissionRequestContextReader): boolean {
  if (typeof requestContext.keys === 'function' && hasUnknownKey(requestContext.keys())) {
    return true
  }
  if (
    typeof requestContext.entries === 'function' &&
    hasUnknownEntryKey(requestContext.entries())
  ) {
    return true
  }
  const all = requestContext.all
  if (all instanceof Map ? hasUnknownKey(all.keys()) : hasUnknownRecordKey(all)) {
    return true
  }
  return typeof requestContext.toJSON === 'function' && hasUnknownRecordKey(requestContext.toJSON())
}

export function validateV2CommissionRequestContextValues(
  values: unknown,
): V2CommissionRequestContextValues {
  const parsed = v2CommissionRequestContextSchema.safeParse(values)
  if (!parsed.success) {
    throw new V2AuthorizationDeniedError()
  }
  return Object.freeze({
    boundBriefId: parsed.data.boundBriefId,
    commandId: parsed.data.commandId,
    input: cloneAndFreezeRunInput(parsed.data.input),
    mode: V2_COMMISSION_AGENT_MODE,
    schemaVersion: V2_SCHEMA_VERSION,
  })
}

export function createV2CommissionRequestContext(
  invocation: TrustedV2Invocation,
): V2CommissionRequestContext {
  if (!isPlainRecord(invocation)) {
    throw new V2AuthorizationDeniedError()
  }
  for (const key of Object.keys(invocation)) {
    if (!ALLOWED_INVOCATION_KEYS.has(key)) {
      throw new V2AuthorizationDeniedError()
    }
  }

  const validated = validateV2CommissionRequestContextValues({
    boundBriefId: invocation.boundBriefId,
    commandId: invocation.commandId,
    input: invocation.input,
    mode: invocation.mode,
    schemaVersion: invocation.schemaVersion,
  })

  if (
    !isPlainRecord(invocation.boundBrief) ||
    invocation.boundBrief.kind !== 'Brief' ||
    invocation.boundBrief.id !== validated.boundBriefId ||
    invocation.boundBrief.revision !== validated.input.briefVersion
  ) {
    throw new V2AuthorizationDeniedError()
  }

  const ctx = new RequestContext<V2CommissionRequestContextValues>()
  ctx.set('schemaVersion', validated.schemaVersion)
  ctx.set('commandId', validated.commandId)
  ctx.set('mode', validated.mode)
  ctx.set('boundBriefId', validated.boundBriefId)
  ctx.set('input', validated.input)
  return ctx
}

export function readV2CommissionRequestContext(
  requestContext: V2CommissionRequestContextReader | undefined,
): V2CommissionRequestContextValues {
  if (!requestContext || typeof requestContext.get !== 'function') {
    throw new V2AuthorizationDeniedError()
  }
  if (hasExtraContextKey(requestContext)) {
    throw new V2AuthorizationDeniedError()
  }

  return validateV2CommissionRequestContextValues({
    boundBriefId: requestContext.get('boundBriefId'),
    commandId: requestContext.get('commandId'),
    input: requestContext.get('input'),
    mode: requestContext.get('mode'),
    schemaVersion: requestContext.get('schemaVersion'),
  })
}

export function getBoundBriefSourceRef(context: V2CommissionRequestContextValues): BriefSourceRef {
  const input: RunInput | undefined = context?.input
  const boundBrief = input ? extractBoundBrief(input) : null
  if (!boundBrief || boundBrief.id !== context.boundBriefId) {
    throw new V2AuthorizationDeniedError()
  }
  return boundBrief
}
