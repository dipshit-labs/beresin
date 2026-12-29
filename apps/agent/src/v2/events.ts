import type { ValidateFunction } from 'ajv'

import type { BriefGapTopic, RetryableFailureCode, UsageRightsKind } from '../contracts/messages.ts'
import type { V2CommissionToolCallRecordedEvent } from './brief-evidence-tool.ts'
import type {
  CalculationRef,
  RunInput,
  V2FailureOutcome,
  V2SchemaVersion,
  VersionedSourceRef,
} from './types.ts'

import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ContractValidationError } from '../contracts/messages.ts'
import { isValidV2RunInput } from './invocation.ts'

export type { V2CommissionToolCallRecordedEvent } from './brief-evidence-tool.ts'

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER)
const CANONICAL_POSITIVE_INT_RE = /^[1-9]\d*$/

export const PRIVATE_QUEUE_METADATA_KEYS = [
  'deployment',
  'fixtureGeneration',
  'fixture_generation',
  'mode',
  'persistedMode',
  'persisted_mode',
] as const

const PRIVATE_METADATA_KEYS = new Set<string>(PRIVATE_QUEUE_METADATA_KEYS)

/**
 * Exact non-disclosing safe messages for retryable failure codes mandated by
 * `contracts/messaging/v2/schemas/CommissionAnalysisFailed.schema.json`.
 */
export const V2_RETRYABLE_SAFE_MESSAGES: Readonly<Record<RetryableFailureCode, string>> =
  Object.freeze({
    CorrectableGuardrailRejection: 'Analysis did not pass the required safety check.',
    InvalidStructuredOutput: 'Analysis did not return a usable result.',
    ProviderUnavailable: 'Analysis is temporarily unavailable.',
    RateLimited: 'Analysis is temporarily busy.',
    Timeout: 'Analysis did not finish in time.',
  })

export interface V2RetryableFailurePayload {
  readonly code: RetryableFailureCode
  readonly retryable: true
  readonly safeMessage: string
}

export type V2FailurePayload = V2FailureOutcome | V2RetryableFailurePayload

export interface V2ClarificationQuestion {
  readonly questionId: string
  readonly text: string
}

export interface V2FieldLocator {
  readonly kind: 'Field'
  readonly pointer: string
}

export interface V2BlockLocator {
  readonly blockId: string
  readonly kind: 'Block'
  readonly quote: string
}

export interface V2FileRegionLocator {
  readonly bottom: number
  readonly kind: 'FileRegion'
  readonly left: number
  readonly page?: number
  readonly right: number
  readonly top: number
}

export interface V2CalculationLineLocator {
  readonly kind: 'CalculationLine'
  readonly pointer: string
}

export type V2Citation =
  | {
      readonly locator: V2BlockLocator | V2FieldLocator
      readonly source: VersionedSourceRef
    }
  | {
      readonly locator: V2FileRegionLocator
      readonly source: VersionedSourceRef & { readonly kind: 'File' }
    }
  | {
      readonly locator: V2CalculationLineLocator
      readonly source: CalculationRef
    }

export interface V2Finding {
  readonly citations: readonly V2Citation[]
  readonly kind: 'Calculation' | 'Fact' | 'Suggestion'
  readonly text: string
}

export interface V2UnknownItem {
  readonly description: string
  readonly topic: BriefGapTopic
}

export interface V2ChangeGroupTerms {
  readonly scope?: {
    readonly deliverables: readonly string[]
    readonly description: string
    readonly exclusions: readonly string[]
  }
  readonly summary?: string
  readonly usageRights?: {
    readonly kind: UsageRightsKind
    readonly terms?: string
  }
}

export interface V2ChangeGroup {
  readonly changeGroupId: string
  readonly dependsOn: readonly string[]
  readonly terms: V2ChangeGroupTerms
}

export interface V2AnalysisResult {
  readonly changeGroups: readonly V2ChangeGroup[]
  readonly findings: readonly V2Finding[]
  readonly quoteRef?: CalculationRef & { readonly kind: 'QuoteCalculation' }
  readonly scheduleRef?: CalculationRef & { readonly kind: 'ScheduleCalculation' }
  readonly suggestedQuestions: readonly V2ClarificationQuestion[]
  readonly unknowns: readonly V2UnknownItem[]
}

interface V2BaseEvent {
  readonly commandId: string
  readonly eventId: string
  readonly input: RunInput
  readonly occurredAt: string
  readonly schemaVersion: V2SchemaVersion
}

export interface V2CommissionAnalysisStartedEvent extends V2BaseEvent {
  readonly payload: Readonly<Record<string, never>>
  readonly type: 'CommissionAnalysisStarted'
}

export interface V2CommissionAnalysisCompletedEvent extends V2BaseEvent {
  readonly payload: V2AnalysisResult
  readonly type: 'CommissionAnalysisCompleted'
}

export interface V2CommissionClarificationNeededEvent extends V2BaseEvent {
  readonly payload: {
    readonly questions: readonly V2ClarificationQuestion[]
  }
  readonly type: 'CommissionClarificationNeeded'
}

export interface V2CommissionAnalysisFailedEvent extends V2BaseEvent {
  readonly payload: V2FailurePayload
  readonly type: 'CommissionAnalysisFailed'
}

export type V2AgentEvent =
  | V2CommissionAnalysisStartedEvent
  | V2CommissionToolCallRecordedEvent
  | V2CommissionClarificationNeededEvent
  | V2CommissionAnalysisCompletedEvent
  | V2CommissionAnalysisFailedEvent

const v2SchemaDir = fileURLToPath(
  new URL('../../../../contracts/messaging/v2/schemas/', import.meta.url),
)

const v2EventsAjv = new Ajv2020({ allErrors: true, strict: true })
addFormats(v2EventsAjv)

const V2_EVENT_TYPES = new Set<string>()
const schemaFiles = globSync('*.json', { cwd: v2SchemaDir }).toSorted()
for (const file of schemaFiles) {
  const schema = JSON.parse(readFileSync(join(v2SchemaDir, file), 'utf8')) as {
    properties?: { type?: { const?: unknown } }
  }
  v2EventsAjv.addSchema(schema, file)
  const eventType = schema.properties?.type?.const
  if (typeof eventType === 'string' && file === `${eventType}.schema.json`) {
    V2_EVENT_TYPES.add(eventType)
  }
}

function getV2Validator(schemaName: string): ValidateFunction {
  const validator = v2EventsAjv.getSchema(schemaName)
  if (!validator) {
    throw new Error(`Missing canonical v2 messaging schema: ${schemaName}`)
  }
  return validator
}

const analysisResultValidator = getV2Validator('analysis-result.schema.json')
const eventValidators = new Map<string, ValidateFunction>(
  Array.from(V2_EVENT_TYPES, eventType => [eventType, getV2Validator(`${eventType}.schema.json`)]),
)

export function parseExactPositiveSafeBigInt(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw >= 1 ? raw : null
  }
  if (typeof raw === 'bigint') {
    return raw >= 1n && raw <= MAX_SAFE_BIGINT ? Number(raw) : null
  }
  if (typeof raw === 'string') {
    if (!CANONICAL_POSITIVE_INT_RE.test(raw)) return null
    const parsed = BigInt(raw)
    return parsed <= MAX_SAFE_BIGINT ? Number(parsed) : null
  }
  return null
}

function isStrictArrayEqual(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    if (!isStrictJsonEqual(a[index], b[index])) return false
  }
  return true
}

function isStrictObjectEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (!Object.hasOwn(b, key) || !isStrictJsonEqual(a[key], b[key])) return false
  }
  return true
}

function isStrictJsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && isStrictArrayEqual(a, b)
  }
  return isStrictObjectEqual(a as Record<string, unknown>, b as Record<string, unknown>)
}

export function areV2RunInputsEqual(a: unknown, b: unknown): boolean {
  if (!isValidV2RunInput(a) || !isValidV2RunInput(b)) {
    return false
  }
  return isStrictJsonEqual(a, b)
}

function containsPrivateMetadata(value: unknown, seen: Set<unknown>): boolean {
  if (value === null || typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) {
    return value.some(item => containsPrivateMetadata(item, seen))
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (PRIVATE_METADATA_KEYS.has(key)) return true
    if (containsPrivateMetadata(nested, seen)) return true
  }
  return false
}

export function hasPrivateQueueMetadata(value: unknown): boolean {
  return containsPrivateMetadata(value, new Set())
}

function assertValidV2Payload(
  schemaName: string,
  validator: ValidateFunction,
  payload: unknown,
): void {
  if (hasPrivateQueueMetadata(payload)) {
    throw new ContractValidationError(
      `v2/${schemaName}`,
      'Payload must not contain private queue metadata keys',
    )
  }
  if (!validator(payload)) {
    throw new ContractValidationError(`v2/${schemaName}`, v2EventsAjv.errorsText(validator.errors))
  }
}

export function validateV2AnalysisResult(payload: unknown): V2AnalysisResult {
  assertValidV2Payload('analysis-result.schema.json', analysisResultValidator, payload)
  return payload as V2AnalysisResult
}

export function validateV2Event(event: unknown): V2AgentEvent {
  if (typeof event !== 'object' || event === null || !('type' in event)) {
    throw new ContractValidationError('v2/Event', 'Expected object with string type property')
  }
  const typeValue = (event as { type?: unknown }).type
  if (typeof typeValue !== 'string' || !V2_EVENT_TYPES.has(typeValue)) {
    throw new ContractValidationError('v2/Event', `Unknown v2 event type: ${String(typeValue)}`)
  }
  const validator = eventValidators.get(typeValue)
  if (!validator) {
    throw new Error(`Missing canonical v2 messaging schema: ${typeValue}.schema.json`)
  }
  assertValidV2Payload(`${typeValue}.schema.json`, validator, event)
  return event as V2AgentEvent
}
