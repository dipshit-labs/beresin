import type { ValidateFunction } from 'ajv'

import type {
  ActiveV2Environment,
  AnalyzeCommissionV2Command,
  BriefSourceRef,
  ClarificationReplyRef,
  LeasedV2CommandRow,
  RunInput,
  SourceRef,
  TrustedV2Invocation,
  V2CommandLease,
  V2InvocationRejectionReason,
  V2InvocationValidationResult,
  ValidatedV2CommandLease,
  ValidatedV2QueueMetadata,
} from './types.ts'

import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  createV2InvocationRejectedError,
  createV2NonRetryableFailure,
  V2_COMMISSION_AGENT_MODE,
  V2_SCHEMA_VERSION,
  V2InputUnavailableError,
} from './types.ts'

const v2SchemaDir = fileURLToPath(
  new URL('../../../../contracts/messaging/v2/schemas/', import.meta.url),
)

const V2_SCHEMA_FILES = [
  'common.schema.json',
  'analysis-result.schema.json',
  'AnalyzeCommission.schema.json',
] as const

const v2Ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(v2Ajv)

for (const file of V2_SCHEMA_FILES) {
  const schema = JSON.parse(readFileSync(join(v2SchemaDir, file), 'utf8')) as Record<
    string,
    unknown
  >
  v2Ajv.addSchema(schema, file)
}

const analyzeCommissionValidator = getRequiredValidator('AnalyzeCommission.schema.json')
const runInputValidator = getRequiredValidator(
  'https://schemas.beresin.example/messaging/v2/common.schema.json#/$defs/RunInput',
)

const REJECTION_FAILURE_CODE: Readonly<
  Record<V2InvocationRejectionReason, 'AuthorizationDenied' | 'StaleInput' | 'InputUnavailable'>
> = {
  BlockedDeploymentMismatch: 'StaleInput',
  BlockedExpiredLease: 'StaleInput',
  BlockedRetiredGeneration: 'StaleInput',
  RejectedInvalidBriefBinding: 'InputUnavailable',
  RejectedInvalidV2Payload: 'InputUnavailable',
  RejectedLegacyOrUnsupportedCommand: 'InputUnavailable',
  RejectedMissingQueueMetadata: 'InputUnavailable',
  RejectedRowPayloadMismatch: 'AuthorizationDenied',
  RejectedUnsupportedMode: 'AuthorizationDenied',
}

function getRequiredValidator(schemaRef: string): ValidateFunction {
  const validator = v2Ajv.getSchema(schemaRef)
  if (!validator) {
    throw new Error(`Missing canonical v2 messaging schema: ${schemaRef}`)
  }
  return validator
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

function cloneAndFreezeSourceRef(source: SourceRef): SourceRef {
  if ('revision' in source) {
    return Object.freeze({
      id: source.id,
      kind: source.kind,
      revision: source.revision,
    })
  }
  return Object.freeze({
    id: source.id,
    kind: source.kind,
  })
}

function cloneAndFreezeReply(reply: ClarificationReplyRef): ClarificationReplyRef {
  return Object.freeze({
    clarificationId: reply.clarificationId,
    replyRevision: reply.replyRevision,
  })
}

export function cloneAndFreezeRunInput(input: RunInput): RunInput {
  const replies = Object.freeze(input.replies.map(cloneAndFreezeReply))
  const instructionRefs = Object.freeze(input.instructionRefs.map(cloneAndFreezeSourceRef))
  const selectedSources = Object.freeze(input.selectedSources.map(cloneAndFreezeSourceRef))
  return Object.freeze({
    autonomousRoundAvailable: input.autonomousRoundAvailable,
    briefVersion: input.briefVersion,
    commissionId: input.commissionId,
    ...(input.draftRevision !== undefined ? { draftRevision: input.draftRevision } : {}),
    instructionRefs,
    replies,
    runId: input.runId,
    selectedSources,
    serviceId: input.serviceId,
    serviceRevision: input.serviceRevision,
    workspaceId: input.workspaceId,
  })
}

export function isValidV2RunInput(value: unknown): value is RunInput {
  return runInputValidator(value) === true
}

function parseLiveLease(
  lease: V2CommandLease | null | undefined,
  nowInput: Date | undefined,
): ValidatedV2CommandLease | null {
  if (!lease || lease.isLive === false) {
    return null
  }
  if (!isNonEmptyString(lease.claimedBy) || !isPositiveSafeInteger(lease.attempt)) {
    return null
  }
  const expiresAt =
    lease.leaseExpiresAt instanceof Date
      ? new Date(lease.leaseExpiresAt.getTime())
      : typeof lease.leaseExpiresAt === 'string' && lease.leaseExpiresAt.trim().length > 0
        ? new Date(lease.leaseExpiresAt)
        : null
  if (!expiresAt || Number.isNaN(expiresAt.getTime())) {
    return null
  }
  const now = nowInput instanceof Date ? nowInput : new Date()
  if (Number.isNaN(now.getTime())) {
    return null
  }
  if (expiresAt.getTime() <= now.getTime()) {
    return null
  }
  return Object.freeze({
    attempt: lease.attempt,
    claimedBy: lease.claimedBy,
    leaseExpiresAt: expiresAt,
  })
}

function rejectInvocation(reason: V2InvocationRejectionReason): V2InvocationValidationResult {
  const code = REJECTION_FAILURE_CODE[reason]
  return Object.freeze({
    failure: createV2NonRetryableFailure(code),
    ok: false,
    reason,
    retryDelta: 0,
  })
}

export function validateAnalyzeCommissionV2Payload(payload: unknown): AnalyzeCommissionV2Command {
  if (!analyzeCommissionValidator(payload)) {
    throw new V2InputUnavailableError({ reason: 'RejectedInvalidV2Payload' })
  }
  const command = payload as AnalyzeCommissionV2Command
  return Object.freeze({
    commandId: command.commandId,
    input: cloneAndFreezeRunInput(command.input),
    schemaVersion: V2_SCHEMA_VERSION,
  })
}

export function extractBoundBrief(input: RunInput): BriefSourceRef | null {
  const briefRefs = input.selectedSources.filter(
    (source): source is BriefSourceRef => source.kind === 'Brief',
  )
  if (briefRefs.length !== 1) {
    return null
  }
  const [brief] = briefRefs
  if (!brief || brief.revision !== input.briefVersion) {
    return null
  }
  return Object.freeze({
    id: brief.id,
    kind: 'Brief',
    revision: brief.revision,
  })
}

export function validateV2Invocation(
  row: LeasedV2CommandRow,
  payload: unknown,
  activeEnvironment: ActiveV2Environment,
): V2InvocationValidationResult {
  if (row.schemaVersion !== V2_SCHEMA_VERSION || row.commandType !== 'AnalyzeCommission') {
    return rejectInvocation('RejectedLegacyOrUnsupportedCommand')
  }

  if (!isNonEmptyString(row.deployment) || !isPositiveSafeInteger(row.fixtureGeneration)) {
    return rejectInvocation('RejectedMissingQueueMetadata')
  }

  if (row.persistedMode !== V2_COMMISSION_AGENT_MODE) {
    return rejectInvocation('RejectedUnsupportedMode')
  }

  if (!analyzeCommissionValidator(payload)) {
    return rejectInvocation('RejectedInvalidV2Payload')
  }

  const command = payload as AnalyzeCommissionV2Command
  const rowMatchesPayload =
    row.id === command.commandId &&
    row.runId === command.input.runId &&
    row.commissionId === command.input.commissionId &&
    row.workspaceId === command.input.workspaceId
  if (!rowMatchesPayload) {
    return rejectInvocation('RejectedRowPayloadMismatch')
  }

  const boundBrief = extractBoundBrief(command.input)
  if (!boundBrief) {
    return rejectInvocation('RejectedInvalidBriefBinding')
  }

  if (
    !isNonEmptyString(activeEnvironment.deployment) ||
    row.deployment !== activeEnvironment.deployment
  ) {
    return rejectInvocation('BlockedDeploymentMismatch')
  }

  if (
    !isPositiveSafeInteger(activeEnvironment.fixtureGeneration) ||
    row.fixtureGeneration !== activeEnvironment.fixtureGeneration
  ) {
    return rejectInvocation('BlockedRetiredGeneration')
  }

  const lease = parseLiveLease(row.lease, activeEnvironment.now)
  if (!lease) {
    return rejectInvocation('BlockedExpiredLease')
  }

  const queueMetadata: ValidatedV2QueueMetadata = Object.freeze({
    id: row.id,
    commandType: 'AnalyzeCommission',
    commissionId: row.commissionId,
    deployment: row.deployment,
    fixtureGeneration: row.fixtureGeneration,
    lease,
    persistedMode: V2_COMMISSION_AGENT_MODE,
    runId: row.runId,
    schemaVersion: V2_SCHEMA_VERSION,
    workspaceId: row.workspaceId,
  })

  const invocation: TrustedV2Invocation = Object.freeze({
    boundBrief,
    boundBriefId: boundBrief.id,
    commandId: command.commandId,
    input: cloneAndFreezeRunInput(command.input),
    mode: V2_COMMISSION_AGENT_MODE,
    queueMetadata,
    schemaVersion: V2_SCHEMA_VERSION,
  })

  return Object.freeze({
    invocation,
    ok: true,
    retryDelta: 0,
  })
}

export function assertValidV2Invocation(
  row: LeasedV2CommandRow,
  payload: unknown,
  activeEnvironment: ActiveV2Environment,
): TrustedV2Invocation {
  const result = validateV2Invocation(row, payload, activeEnvironment)
  if (!result.ok) {
    const code = REJECTION_FAILURE_CODE[result.reason]
    throw createV2InvocationRejectedError(result.reason, code)
  }
  return result.invocation
}
