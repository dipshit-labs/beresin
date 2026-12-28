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
  'schemaVersion',
  'commandId',
  'mode',
  'boundBrief',
  'boundBriefId',
  'input',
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

function freezeContextValues(
  values: V2CommissionRequestContextValues,
): V2CommissionRequestContextValues {
  return Object.freeze({
    boundBriefId: values.boundBriefId,
    commandId: values.commandId,
    input: cloneAndFreezeRunInput(values.input),
    mode: V2_COMMISSION_AGENT_MODE,
    schemaVersion: V2_SCHEMA_VERSION,
  })
}

function addUnknownKeys(keys: Iterable<string>, extra: Set<string>): void {
  for (const key of keys) {
    if (!TRUSTED_CONTEXT_KEY_SET.has(key)) extra.add(key)
  }
}

function collectExtraContextKeys(requestContext: V2CommissionRequestContextReader): string[] {
  const extra = new Set<string>()
  if (typeof requestContext.keys === 'function') {
    addUnknownKeys(requestContext.keys(), extra)
  }
  if (typeof requestContext.entries === 'function') {
    addUnknownKeys(
      Array.from(requestContext.entries(), ([key]) => key),
      extra,
    )
  }
  if (requestContext.all instanceof Map) {
    addUnknownKeys(requestContext.all.keys(), extra)
  } else if (isPlainRecord(requestContext.all)) {
    addUnknownKeys(Object.keys(requestContext.all), extra)
  }
  if (typeof requestContext.toJSON === 'function') {
    const serialized = requestContext.toJSON()
    if (isPlainRecord(serialized)) {
      addUnknownKeys(Object.keys(serialized), extra)
    }
  }
  return Array.from(extra)
}

export function validateV2CommissionRequestContextValues(
  values: unknown,
): V2CommissionRequestContextValues {
  const parsed = v2CommissionRequestContextSchema.safeParse(values)
  if (!parsed.success) {
    throw new V2AuthorizationDeniedError()
  }
  return freezeContextValues(parsed.data)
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
  if (collectExtraContextKeys(requestContext).length > 0) {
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
