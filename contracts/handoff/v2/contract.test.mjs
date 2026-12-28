import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))

const readJson = (path, base = import.meta.url) =>
  JSON.parse(readFileSync(new URL(path, base), 'utf8'))

function loadBundledInternalContract() {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        redocly,
        'bundle',
        '--config',
        'contracts/http/redocly.yaml',
        'contracts/http/internal/v2/openapi.yaml',
        '--ext',
        'json',
        '--component-renaming-conflicts-severity=error',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ),
  )
}

function resolveComponentRef(bundle, node) {
  if (!node?.$ref) return node
  const [, section, name] = node.$ref.match(/^#\/components\/([^/]+)\/([^/]+)$/) ?? []
  assert.ok(section && name, `Unsupported component ref: ${node.$ref}`)
  const target = bundle.components?.[section]?.[name]
  assert.ok(target, `Unresolved component ref: ${node.$ref}`)
  return target
}

function createMessagingRegistry(relativeSchemaDir) {
  const schemaDir = new URL(relativeSchemaDir, import.meta.url)
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  const schemaFiles = globSync('*.schema.json', { cwd: fileURLToPath(schemaDir) })
  const rawSchemas = new Map()
  for (const file of schemaFiles) {
    const schema = readJson(file, schemaDir)
    rawSchemas.set(file, schema)
    ajv.addSchema(schema, file)
  }
  for (const file of schemaFiles) ajv.getSchema(file)

  return {
    ajv,
    rawSchemas,
    get(name) {
      const validate = ajv.getSchema(`${name}.schema.json`)
      assert.ok(validate, `Missing schema ${name} in ${relativeSchemaDir}`)
      return validate
    },
    getByUri(uri) {
      const validate = ajv.getSchema(uri)
      assert.ok(validate, `Missing schema URI ${uri}`)
      return validate
    },
  }
}

function createInternalValidatorFactory(bundle) {
  const bundleId = 'internal/v2/openapi.json'
  const ajv = new Ajv2020({ strict: false })
  addFormats(ajv)
  ajv.addSchema(bundle, bundleId)
  return name => {
    const validate = ajv.getSchema(`${bundleId}#/components/schemas/${name}`)
    assert.ok(validate, `Missing bundled internal schema ${name}`)
    return validate
  }
}

const internalBundle = loadBundledInternalContract()
const getInternalValidator = createInternalValidatorFactory(internalBundle)
const messagingV2 = createMessagingRegistry('../../messaging/v2/schemas/')
const messagingV1 = createMessagingRegistry('../../messaging/v1/schemas/')

const validateCitation = messagingV2.getByUri(
  'https://schemas.beresin.example/messaging/v2/analysis-result.schema.json#/$defs/Citation',
)
const isRetryableFailureCode = messagingV2.ajv.compile({
  $ref: 'https://schemas.beresin.example/messaging/v2/common.schema.json#/$defs/RetryableFailureCode',
})

// Derive all failure code safe messages and non-retryable codes directly from canonical v2 schemas.
const failedSchema = messagingV2.rawSchemas.get('CommissionAnalysisFailed.schema.json')
const commonSchema = messagingV2.rawSchemas.get('common.schema.json')
const retryableCodes = new Set(commonSchema.$defs.RetryableFailureCode.enum)
const safeFailureMessages = Object.fromEntries(
  failedSchema.properties.payload.oneOf.map(branch => [
    branch.properties.code.const,
    branch.properties.safeMessage.const,
  ]),
)
const nonRetryableFailureCodes = Object.keys(safeFailureMessages).filter(
  code => !retryableCodes.has(code),
)

// Derive the private readBriefEvidence operation and endpoint path from the bundled OpenAPI contract.
const briefEvidencePathEntry = Object.entries(internalBundle.paths).find(
  ([, item]) => item.post?.operationId === 'readBriefEvidence',
)
assert.ok(briefEvidencePathEntry, 'Bundled internal OpenAPI must publish readBriefEvidence')
const [briefEvidenceRoutePath, briefEvidencePathItem] = briefEvidencePathEntry
const briefEvidenceOperation = briefEvidencePathItem.post
const internalServerBasePath = new URL(
  internalBundle.servers[0].url.replace('{internalHost}', 'api.internal.beresin.example'),
).pathname.replace(/\/$/, '')
const canonicalEndpointPath = `${internalServerBasePath}${briefEvidenceRoutePath}`

const handoffExample = readJson('./example-handoff.json')
const conformance = readJson('./conformance-cases.json')

const FORBIDDEN_V2_JSON_KEYS = new Set([
  'bearerToken',
  'claimToken',
  'deployment',
  'fallbackToLatest',
  'fixtureGeneration',
  'queueMetadata',
  'sessionCookie',
  'signedUrl',
  'tenantId',
  'threadId',
])

const BLOCKED_OUTCOMES = new Set(['AuthorizationDenied', 'StaleInput', 'HardSafetyBlock'])
const TERMINAL_EVENT_TYPES = new Set([
  'CommissionClarificationNeeded',
  'CommissionAnalysisCompleted',
  'CommissionAnalysisFailed',
])

function assertNoForbiddenKeys(node, label) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) assertNoForbiddenKeys(item, label)
    return
  }
  for (const [key, value] of Object.entries(node)) {
    assert.equal(
      FORBIDDEN_V2_JSON_KEYS.has(key),
      false,
      `${label}: forbidden key "${key}" must stay outside strict v2 JSON payloads`,
    )
    assertNoForbiddenKeys(value, `${label}.${key}`)
  }
}

function assertValidMessagingV2(schemaName, value, label = schemaName) {
  const validate = messagingV2.get(schemaName)
  assert.equal(validate(value), true, `${label}: ${messagingV2.ajv.errorsText(validate.errors)}`)
}

function assertValidInternal(schemaName, value, label = schemaName) {
  const validate = getInternalValidator(schemaName)
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`)
}

function sameValue(left, right) {
  try {
    assert.deepEqual(left, right)
    return true
  } catch {
    return false
  }
}

function extractBoundBrief(input) {
  const briefRefs = input.selectedSources.filter(source => source.kind === 'Brief')
  if (briefRefs.length !== 1) return null
  const [brief] = briefRefs
  if (brief.revision !== input.briefVersion) return null
  return brief
}

function assertOpenApiResponseContract(status, expectedProblemSchema, label) {
  const rawResponse = briefEvidenceOperation.responses[String(status)]
  assert.ok(rawResponse, `${label}: OpenAPI must declare response ${status}`)
  const resolved = resolveComponentRef(internalBundle, rawResponse)

  const cacheControl = resolveComponentRef(internalBundle, resolved.headers?.['Cache-Control'])
  assert.equal(cacheControl?.required, true, `${label}: ${status} must require Cache-Control`)
  assert.equal(cacheControl?.schema?.const, 'no-store', `${label}: ${status} must enforce no-store`)

  if (status === 401) {
    const wwwAuth = resolveComponentRef(internalBundle, resolved.headers?.['WWW-Authenticate'])
    assert.equal(wwwAuth?.required, true, `${label}: 401 must require WWW-Authenticate`)
    assert.equal(wwwAuth?.schema?.const, 'Bearer', `${label}: 401 must require Bearer challenge`)
  }

  if (expectedProblemSchema) {
    const schemaRef = resolved.content?.['application/problem+json']?.schema?.$ref
    assert.equal(
      schemaRef,
      `#/components/schemas/${expectedProblemSchema}`,
      `${label}: OpenAPI ${status} problem schema must match ${expectedProblemSchema}`,
    )
  }
}

// Evaluate worker v2 queue admission rules against the specification, not a live database.
function evaluateWorkerAdmission(queueRow, payload, activeEnvironment) {
  if (queueRow.schemaVersion !== 2 || queueRow.commandType !== 'AnalyzeCommission') {
    return { admitted: false, reason: 'RejectedLegacyOrUnsupportedCommand', retryDelta: 0 }
  }
  if (!queueRow.deployment || !Number.isInteger(queueRow.fixtureGeneration)) {
    return { admitted: false, reason: 'RejectedMissingQueueMetadata', retryDelta: 0 }
  }
  if (queueRow.persistedMode !== 'CommissionAgent') {
    return { admitted: false, reason: 'RejectedUnsupportedMode', retryDelta: 0 }
  }
  if (!messagingV2.get('AnalyzeCommission')(payload)) {
    return { admitted: false, reason: 'RejectedInvalidV2Payload', retryDelta: 0 }
  }
  const rowMatchesPayload =
    queueRow.id === payload.commandId &&
    queueRow.runId === payload.input.runId &&
    queueRow.commissionId === payload.input.commissionId &&
    queueRow.workspaceId === payload.input.workspaceId
  if (!rowMatchesPayload) {
    return { admitted: false, reason: 'RejectedRowPayloadMismatch', retryDelta: 0 }
  }
  if (!extractBoundBrief(payload.input)) {
    return { admitted: false, reason: 'RejectedInvalidBriefBinding', retryDelta: 0 }
  }
  if (queueRow.deployment !== activeEnvironment.deployment) {
    return { admitted: false, reason: 'BlockedDeploymentMismatch', retryDelta: 0 }
  }
  if (queueRow.fixtureGeneration !== activeEnvironment.fixtureGeneration) {
    return { admitted: false, reason: 'BlockedRetiredGeneration', retryDelta: 0 }
  }
  return { admitted: true, reason: 'Admitted', retryDelta: 0 }
}

function denialResponse(status, code, title) {
  return {
    retryDelta: 0,
    status,
    problem: {
      type: 'about:blank',
      code,
      status,
      title,
    },
  }
}

// Evaluate Go's ordered five-step readBriefEvidence contract rules against specification data.
function evaluateBriefEvidenceRead({
  auth = 'valid',
  activeEnvironment,
  invocation,
  persistedModeOverride,
  queueMetadataOverride,
  request,
  runActive = true,
  serviceUnavailable = false,
}) {
  if (serviceUnavailable) {
    return denialResponse(503, 'service_unavailable', 'Service Unavailable')
  }
  if (auth !== 'valid') {
    return denialResponse(401, 'worker_authentication_required', 'Unauthorized')
  }
  if (!getInternalValidator('BriefEvidenceReadRequest')(request)) {
    return denialResponse(400, 'invalid_request', 'Bad Request')
  }

  const persistedMode = persistedModeOverride ?? invocation.queueMetadata.persistedMode
  const queueMeta = queueMetadataOverride
    ? { ...invocation.queueMetadata, ...queueMetadataOverride }
    : invocation.queueMetadata
  const committed = invocation.command
  const boundBrief = extractBoundBrief(committed.input)

  const bindingMatches =
    Boolean(boundBrief) &&
    request.commandId === committed.commandId &&
    request.input.runId === committed.input.runId &&
    persistedMode === 'CommissionAgent' &&
    sameValue(request.input, committed.input) &&
    request.source.id === boundBrief.id &&
    request.source.revision === committed.input.briefVersion

  if (!bindingMatches) {
    return denialResponse(403, 'evidence_access_denied', 'Forbidden')
  }

  const generationMatches =
    queueMeta.deployment === activeEnvironment.deployment &&
    queueMeta.fixtureGeneration === activeEnvironment.fixtureGeneration

  if (!runActive || !generationMatches) {
    return denialResponse(409, 'stale_run_input', 'Conflict')
  }

  const locatorAllowed =
    request.locator.kind === 'Field'
      ? invocation.allowedFieldPointers.includes(request.locator.pointer)
      : invocation.allowedBlockIds.includes(request.locator.blockId)

  if (!locatorAllowed) {
    return denialResponse(422, 'invalid_evidence_locator', 'Unprocessable Content')
  }

  return {
    retryDelta: 0,
    servedRevision: committed.input.briefVersion,
    status: 200,
  }
}

// Evaluate Go's event-consumer active generation and run-freshness guard against specification data.
function evaluateEventEffect({ activeEnvironment, event, invocation, queueMeta, runActive }) {
  const generationMatches =
    queueMeta.deployment === activeEnvironment.deployment &&
    queueMeta.fixtureGeneration === activeEnvironment.fixtureGeneration
  const bindingMatches =
    event.commandId === invocation.command.commandId &&
    sameValue(event.input, invocation.command.input)
  if (!generationMatches || !runActive || !bindingMatches) {
    return 'Ignored'
  }
  return 'Applied'
}

function buildRequestFromInvocation(invocation, overrides = {}) {
  const boundBrief = extractBoundBrief(invocation.command.input)
  assert.ok(boundBrief, 'Invocation must include a bound Brief in command.input.selectedSources')
  const input = structuredClone(invocation.command.input)
  if (overrides.inputPatch) Object.assign(input, overrides.inputPatch)
  if (overrides.reverseArray) input[overrides.reverseArray].reverse()

  const source = {
    id: boundBrief.id,
    kind: 'Brief',
    revision: invocation.command.input.briefVersion,
    ...(overrides.sourcePatch ?? {}),
  }

  return {
    commandId: overrides.commandId ?? invocation.command.commandId,
    input,
    locator: overrides.locator ?? { kind: 'Field', pointer: '/preferredDeadline' },
    mode: overrides.mode ?? 'CommissionAgent',
    schemaVersion: 2,
    source,
  }
}

function buildBoundaryPayload(item) {
  const invocation = conformance.invocations[item.invocationRef]
  let payload
  if (item.baseKind === 'command') {
    payload = structuredClone(invocation.command)
  } else if (item.baseKind === 'startedEvent') {
    payload = {
      type: 'CommissionAnalysisStarted',
      commandId: invocation.command.commandId,
      eventId: '40000000-0000-4000-8000-000000000298',
      input: structuredClone(invocation.command.input),
      occurredAt: '2026-12-28T10:00:00+07:00',
      payload: {},
      schemaVersion: 2,
    }
  } else if (item.baseKind === 'retryBudget') {
    payload = {
      commandId: invocation.command.commandId,
      extraAttempts: [],
      runId: invocation.command.input.runId,
      schemaVersion: 2,
    }
  } else if (item.baseKind === 'briefEvidenceRequest') {
    payload = buildRequestFromInvocation(invocation)
  } else {
    assert.fail(`Unknown boundary baseKind: ${item.baseKind}`)
  }

  if (item.inputPatch) Object.assign(payload.input, item.inputPatch)
  if (item.patch) Object.assign(payload, item.patch)
  return payload
}

function assertFailureEventNonRetryable(commandId, input, code, label) {
  const event = {
    type: 'CommissionAnalysisFailed',
    commandId,
    eventId: '40000000-0000-4000-8000-000000000299',
    input,
    occurredAt: '2026-12-28T10:15:00+07:00',
    schemaVersion: 2,
    payload: {
      code,
      retryable: false,
      safeMessage: safeFailureMessages[code],
    },
  }
  assertValidMessagingV2('CommissionAnalysisFailed', event, `${label} failure event`)
  assert.equal(
    messagingV2.get('CommissionAnalysisFailed')({
      ...event,
      payload: { ...event.payload, retryable: true },
    }),
    false,
    `${label}: ${code} must never authorize an inference retry`,
  )
}

function assertFailedToolSummaryEvent(commandId, input, status, label) {
  const event = {
    type: 'CommissionToolCallRecorded',
    commandId,
    eventId: '40000000-0000-4000-8000-000000000297',
    input,
    occurredAt: '2026-12-28T10:14:00+07:00',
    schemaVersion: 2,
    payload: {
      durationMs: 12,
      origin: 'Model',
      status,
      summary: { kind: 'NoResult' },
      tool: 'readBriefEvidence',
      warnings: [],
    },
  }
  assertValidMessagingV2('CommissionToolCallRecorded', event, `${label} failed tool event`)
}

function checkBriefEvidenceReads({
  activeEnvironment,
  boundBrief,
  briefEvidenceReads,
  command,
  trustedRequestContext,
}) {
  const verifiedCitations = []
  let fieldReads = 0
  let blockReads = 0

  for (const read of briefEvidenceReads) {
    assert.deepEqual(
      Object.keys(read.modelToolArguments),
      ['locator'],
      `${read.name}: model arguments may supply only locator`,
    )
    assert.deepEqual(read.modelToolArguments.locator, read.request.locator)
    assert.equal(read.http.method, 'POST')
    assert.equal(read.http.path, canonicalEndpointPath)
    assert.equal(read.http.path, activeEnvironment.endpointPath)
    assert.equal(read.http.authScheme, 'Bearer')
    assert.equal(read.http.credentialSource, 'workerEnvConfig')
    assert.equal(read.http.responseStatus, 200)
    assert.equal(read.http.responseHeaders['Cache-Control'], 'no-store')
    assert.equal(read.citationCreatedByRead, false)
    assertOpenApiResponseContract(200, null, read.name)

    assertValidInternal('BriefEvidenceReadRequest', read.request, `${read.name} request`)
    assertValidInternal('BriefEvidenceReadResponse', read.response, `${read.name} response`)
    assertNoForbiddenKeys(read.request, `${read.name}.request`)
    assertNoForbiddenKeys(read.response, `${read.name}.response`)

    assert.equal(read.request.commandId, trustedRequestContext.commandId)
    assert.equal(read.request.mode, trustedRequestContext.mode)
    assert.deepEqual(read.request.input, trustedRequestContext.input)
    assert.deepEqual(read.request.source, boundBrief)
    assert.equal(read.request.source.revision, command.input.briefVersion)
    assert.deepEqual(read.response.source, read.request.source)

    assert.equal(
      validateCitation({ locator: read.response.locator, source: read.response.source }),
      true,
      `${read.name}: response coordinates must satisfy canonical v2 Citation`,
    )

    if (read.response.locator.kind === 'Field') {
      fieldReads += 1
      assert.deepEqual(read.response.locator, read.request.locator)
    } else {
      blockReads += 1
      assert.equal(read.response.locator.blockId, read.request.locator.blockId)
      assert.equal(
        read.response.passage,
        read.response.locator.quote,
        `${read.name}: Block passage must equal locator.quote`,
      )
    }
    verifiedCitations.push({ locator: read.response.locator, source: read.response.source })
  }

  assert.ok(fieldReads > 0, 'Handoff example must include a Field read')
  assert.ok(blockReads > 0, 'Handoff example must include a Block read')
  return verifiedCitations
}

function checkCompletedEventBriefCitations(event, verifiedCitations) {
  let count = 0
  for (const finding of event.payload.findings) {
    for (const citation of finding.citations) {
      if (citation.source.kind !== 'Brief') continue
      count += 1
      assert.ok(
        verifiedCitations.some(candidate => sameValue(candidate, citation)),
        'Brief citation in completed event must match a verified readBriefEvidence response',
      )
    }
  }
  return count
}

// Check the complete initial handoff example across messaging v2 and internal HTTP v2 contracts.
function checkHandoffExample(example) {
  const {
    activeEnvironment,
    briefEvidenceReads,
    command,
    events,
    queueMetadata,
    retryBudget,
    trustedRequestContext,
  } = example

  assert.match(activeEnvironment.internalOrigin, /^https:\/\//)
  assert.doesNotMatch(activeEnvironment.endpointPath, /^\/api\/v[12](?:\/|$)/)
  assert.equal(activeEnvironment.endpointPath, canonicalEndpointPath)

  assertValidMessagingV2('AnalyzeCommission', command, 'example command')
  assertNoForbiddenKeys(command, 'example.command')

  const admission = evaluateWorkerAdmission(queueMetadata.commandRow, command, activeEnvironment)
  assert.equal(admission.admitted, true, `Command admission failed: ${admission.reason}`)

  const boundBrief = extractBoundBrief(command.input)
  assert.ok(
    boundBrief,
    'Committed AnalyzeCommission.input.selectedSources must include the bound Brief entry',
  )

  assert.equal(trustedRequestContext.schemaVersion, command.schemaVersion)
  assert.equal(trustedRequestContext.commandId, command.commandId)
  assert.equal(trustedRequestContext.mode, queueMetadata.commandRow.persistedMode)
  assert.equal(trustedRequestContext.boundBriefId, boundBrief.id)
  assert.deepEqual(trustedRequestContext.input, command.input)
  assertNoForbiddenKeys(trustedRequestContext, 'example.trustedRequestContext')

  const verifiedCitations = checkBriefEvidenceReads({
    activeEnvironment,
    boundBrief,
    briefEvidenceReads,
    command,
    trustedRequestContext,
  })

  assertValidMessagingV2('retry-budget', retryBudget, 'example retryBudget')
  assertNoForbiddenKeys(retryBudget, 'example.retryBudget')
  assert.equal(retryBudget.commandId, command.commandId)
  assert.equal(retryBudget.runId, command.input.runId)
  assert.equal(retryBudget.extraAttempts.length, 0)

  assert.equal(queueMetadata.eventRowTemplate.commandId, command.commandId)
  assert.equal(queueMetadata.eventRowTemplate.runId, command.input.runId)
  assert.equal(queueMetadata.eventRowTemplate.commissionId, command.input.commissionId)
  assert.equal(queueMetadata.eventRowTemplate.workspaceId, command.input.workspaceId)
  assert.equal(queueMetadata.eventRowTemplate.deployment, activeEnvironment.deployment)
  assert.equal(
    queueMetadata.eventRowTemplate.fixtureGeneration,
    activeEnvironment.fixtureGeneration,
  )

  let citedBriefCount = 0
  for (const event of events) {
    assertValidMessagingV2(event.type, event, `example event ${event.eventId}`)
    assertNoForbiddenKeys(event, `example.event.${event.eventId}`)
    assert.equal(event.commandId, command.commandId)
    assert.deepEqual(event.input, command.input)

    if (event.type === 'CommissionAnalysisCompleted') {
      citedBriefCount += checkCompletedEventBriefCitations(event, verifiedCitations)
    }
  }

  assert.ok(citedBriefCount > 0, 'Completed event must cite verified Brief evidence')
  assert.ok(
    citedBriefCount < briefEvidenceReads.length,
    'Example should demonstrate that reading evidence does not automatically create a Citation',
  )
}

function hydrateReplayScenario(rawScenario) {
  const invocation = conformance.invocations[rawScenario.invocationRef]
  const baseCommand = structuredClone(invocation.command)
  const baseQueueRow = structuredClone(invocation.queueMetadata)
  const commands = { [rawScenario.commandName]: baseCommand }
  const queueMetadata = { [rawScenario.commandName]: baseQueueRow }
  const briefEvidenceCalls = Object.fromEntries(
    Object.entries(rawScenario.briefEvidenceCalls).map(([name, entry]) => [
      name,
      {
        command: entry.command,
        expectedStatus: entry.expectedStatus,
        request: buildRequestFromInvocation(invocation, { locator: entry.locator }),
      },
    ]),
  )
  const events = Object.fromEntries(
    Object.entries(rawScenario.events).map(([name, event]) => [
      name,
      {
        type: event.type,
        commandId: baseCommand.commandId,
        eventId: event.eventId,
        input: structuredClone(baseCommand.input),
        occurredAt: event.occurredAt,
        payload: structuredClone(event.payload),
        schemaVersion: 2,
      },
    ]),
  )
  return {
    activeEnvironment: structuredClone(rawScenario.activeEnvironment),
    briefEvidenceCalls,
    calls: structuredClone(rawScenario.calls),
    commands,
    events,
    invocation,
    ledgers: structuredClone(rawScenario.ledgers),
    queueMetadata,
    steps: structuredClone(rawScenario.steps),
  }
}

// Check the handoff replay and #95 retry-budget scenario against the specification.
function checkReplayScenario(scenario) {
  for (const command of Object.values(scenario.commands)) {
    assertValidMessagingV2('AnalyzeCommission', command)
    assertNoForbiddenKeys(command, 'replay.command')
  }
  for (const event of Object.values(scenario.events)) {
    assertValidMessagingV2(event.type, event)
    assertNoForbiddenKeys(event, 'replay.event')
  }
  for (const ledger of Object.values(scenario.ledgers)) {
    assertValidMessagingV2('retry-budget', ledger)
    assertNoForbiddenKeys(ledger, 'replay.ledger')
  }

  const deliveredCommands = new Map()
  const deliveredEvents = new Map()
  const runIds = new Set()
  const currentRuns = new Map()
  const observedCalls = new Map()
  let active

  function handleCommand(step) {
    const command = scenario.commands[step.command]
    const queueRow = scenario.queueMetadata[step.command]
    assert.ok(command && queueRow, `Unknown command ${step.command}`)

    const admission = evaluateWorkerAdmission(queueRow, command, scenario.activeEnvironment)
    assert.equal(admission.admitted, true, `Queue admission failed: ${admission.reason}`)

    const existing = deliveredCommands.get(command.commandId)
    if (existing) {
      assert.deepEqual(command, existing.command, 'Redelivery changed the command binding')
      assert.deepEqual(queueRow, existing.queueRow, 'Redelivery changed private queue metadata')
      active = existing
      active.deliveries += 1
      return
    }

    assert.ok(!runIds.has(command.input.runId), 'One command per run')
    active = {
      blocked: false,
      command,
      deliveries: 1,
      dispatched: new Set(),
      exhausted: false,
      extraAttempts: [],
      operations: new Map(),
      queueRow,
      terminal: false,
    }
    deliveredCommands.set(command.commandId, active)
    runIds.add(command.input.runId)
    currentRuns.set(command.input.commissionId, command.input.runId)
  }

  function handleBriefEvidence(step) {
    const entry = scenario.briefEvidenceCalls[step.briefEvidence]
    assert.ok(entry, `Unknown briefEvidence call ${step.briefEvidence}`)
    const referencedCommand = scenario.commands[entry.command]
    assert.deepEqual(
      referencedCommand,
      active.command,
      `Brief evidence call ${step.briefEvidence} must target the active command`,
    )

    const invocation = {
      ...scenario.invocation,
      command: active.command,
      queueMetadata: active.queueRow,
    }
    const result = evaluateBriefEvidenceRead({
      activeEnvironment: scenario.activeEnvironment,
      invocation,
      request: entry.request,
      runActive:
        currentRuns.get(active.command.input.commissionId) === active.command.input.runId &&
        !active.terminal,
    })
    assert.equal(result.status, entry.expectedStatus)
    assert.equal(result.retryDelta, 0, 'Brief evidence reads and denials must spend zero retries')
    assertOpenApiResponseContract(result.status, null, step.briefEvidence)
  }

  function handleLedger(step) {
    const record = scenario.ledgers[step.ledger]
    const run = deliveredCommands.get(record.commandId)
    assert.equal(run?.command.input.runId, record.runId, 'Ledger changed run binding')
    const previous = run.extraAttempts
    const next = record.extraAttempts
    assert.deepEqual(
      next.slice(0, previous.length),
      previous,
      'Durable retry charges cannot be removed or changed',
    )
    assert.ok(next.length <= previous.length + 1, 'Reserve one extra attempt at a time')

    if (next.length > previous.length) {
      assert.equal(
        currentRuns.get(run.command.input.commissionId),
        record.runId,
        'A stale run cannot reserve a retry',
      )
      assert.ok(!run.terminal && !run.blocked, 'A terminal or blocked run cannot reserve a retry')
      const attempt = next.at(-1)
      const failed = run.operations.get(attempt.operationId)
      assert.equal(
        attempt.reason,
        failed?.outcome,
        'A retry must reference the failed operation and its retryable cause',
      )
      assert.ok(
        !previous.some(({ attemptId }) => attemptId === attempt.attemptId),
        'Attempt IDs cannot be reused',
      )
      if (attempt.origin === 'QueueRedelivery') {
        assert.ok(run.deliveries > failed.delivery, 'Queue recovery must follow redelivery')
      }
    }
    run.extraAttempts = next
  }

  function handleCall(step) {
    const call = scenario.calls[step.call]
    const { input } = active.command
    assert.equal(
      currentRuns.get(input.commissionId),
      input.runId,
      'A stale run cannot call inference',
    )
    assert.ok(
      !active.terminal && !active.blocked,
      'A terminal or blocked run cannot call inference',
    )
    assert.ok(!active.exhausted, 'An exhausted run cannot call inference')
    assert.ok(!observedCalls.has(step.call), 'A call cannot dispatch twice')

    const previous = active.operations.get(call.operationId)
    if (call.kind === 'Repeat') {
      const attempt = active.extraAttempts.find(({ attemptId }) => attemptId === call.attemptId)
      assert.ok(attempt, 'A repeat must reserve a durable charge before dispatch')
      assert.equal(attempt.operationId, call.operationId, 'A repeat cannot retarget its charge')
      assert.equal(attempt.reason, previous?.outcome, 'A repeat cannot retarget its failure')
      assert.ok(!active.dispatched.has(call.attemptId), 'A charge authorizes at most one dispatch')
      active.dispatched.add(call.attemptId)
    } else {
      assert.ok(call.kind === 'Step' || call.kind === 'Screening')
      assert.equal(call.attemptId, undefined, 'An initial call cannot spend a retry charge')
      assert.equal(previous, undefined, 'A repeat cannot be relabeled as an initial call')
    }

    if (BLOCKED_OUTCOMES.has(call.outcome)) active.blocked = true
    if (active.extraAttempts.length === 2 && isRetryableFailureCode(call.outcome)) {
      active.exhausted = true
    }
    active.operations.set(call.operationId, { delivery: active.deliveries, outcome: call.outcome })
    observedCalls.set(step.call, call)
  }

  function handleLateResult(step) {
    assert.equal(
      observedCalls.get(step.lateResult)?.outcome,
      'Timeout',
      'Late result must reference a timed-out call',
    )
    assert.equal(step.effect, 'Ignored', 'A result received after timeout cannot commit')
  }

  function handleEvent(step) {
    const event = scenario.events[step.event]
    const run = deliveredCommands.get(event.commandId)
    assert.ok(run, 'Event must reference a delivered command')
    assert.deepEqual(event.input, run.command.input, 'Event changed the immutable run input')

    const previous = deliveredEvents.get(event.eventId)
    if (previous) {
      assert.deepEqual(event, previous, 'A replay cannot replace the event body')
      assert.equal(step.effect, 'Duplicate', 'An event replay cannot apply twice')
      return
    }
    deliveredEvents.set(event.eventId, event)

    if (currentRuns.get(event.input.commissionId) !== event.input.runId || run.terminal) {
      assert.equal(step.effect, 'Ignored', 'A late event cannot affect current state')
      return
    }
    assert.equal(step.effect, 'Applied')
    if (event.type === 'CommissionAnalysisFailed' && event.payload.code === 'RetryExhausted') {
      assert.ok(run.exhausted, 'RetryExhausted requires two spent charges and another needed call')
    }
    if (TERMINAL_EVENT_TYPES.has(event.type)) run.terminal = true
  }

  for (const step of scenario.steps) {
    if (step.command) handleCommand(step)
    else if (step.briefEvidence) handleBriefEvidence(step)
    else if (step.ledger) handleLedger(step)
    else if (step.call) handleCall(step)
    else if (step.lateResult) handleLateResult(step)
    else if (step.event) handleEvent(step)
    else assert.fail('Unknown replay scenario step')
  }
}

test('complete initial v2 Analysis Run handoff example satisfies all canonical schemas and cross-contract invariants', () => {
  checkHandoffExample(handoffExample)
})

test('strict v2 JSON boundary rejections fail canonical schemas and map HTTP wire failures to 400 invalid_request', () => {
  for (const item of conformance.schemaBoundaryRejections) {
    const payload = buildBoundaryPayload(item)
    const validate =
      item.schemaNamespace === 'messaging'
        ? messagingV2.get(item.schemaName)
        : getInternalValidator(item.schemaName)
    assert.equal(
      validate(payload),
      false,
      `${item.id}: ${item.description} must be rejected by ${item.schemaNamespace}/${item.schemaName}`,
    )

    if (item.schemaNamespace === 'internal' && item.schemaName === 'BriefEvidenceReadRequest') {
      const outcome = evaluateBriefEvidenceRead({
        activeEnvironment: conformance.activeEnvironment,
        invocation: conformance.invocations[item.invocationRef],
        request: payload,
      })
      assert.equal(outcome.status, 400, `${item.id}: wire schema rejection maps to 400`)
      assert.equal(outcome.problem.code, 'invalid_request')
      assert.equal(outcome.retryDelta, 0)
      assertValidInternal('InvalidRequestProblem', outcome.problem, `${item.id} 400 problem`)
      assertOpenApiResponseContract(400, 'InvalidRequestProblem', item.id)
    }
  }
})

test('worker admission rejects missing or wrong persistedMode, row-payload identity mismatch, and missing bound Brief with zero retries', () => {
  for (const item of conformance.workerAdmissionRejections) {
    const invocation = conformance.invocations[item.invocationRef]
    const queueRow = {
      ...invocation.queueMetadata,
      ...(item.queueMetadataOverride ?? {}),
    }
    const payload = structuredClone(invocation.command)
    if (item.selectedSourcesWithoutBrief) {
      payload.input.selectedSources = payload.input.selectedSources.filter(
        source => source.kind !== 'Brief',
      )
      assertValidMessagingV2('AnalyzeCommission', payload, `${item.id} v2 schema-valid payload`)
    }

    const admission = evaluateWorkerAdmission(queueRow, payload, conformance.activeEnvironment)
    assert.equal(admission.admitted, false, `${item.id}: worker must reject command`)
    assert.equal(admission.reason, item.expectedReason)
    assert.equal(admission.retryDelta, item.expectedRetryDelta)
  }
})

test('runtime mismatch, auth, locator, and 503 cases validate as wire requests and match OpenAPI denials with zero retries', () => {
  for (const item of conformance.runtimeMismatchAndDenialCases) {
    const invocation = conformance.invocations[item.invocationRef]
    const request = buildRequestFromInvocation(invocation, item.requestOverrides)

    assertValidInternal('BriefEvidenceReadRequest', request, `${item.id} request`)

    const outcome = evaluateBriefEvidenceRead({
      activeEnvironment: conformance.activeEnvironment,
      auth: item.auth,
      invocation,
      persistedModeOverride: item.persistedModeOverride,
      request,
      serviceUnavailable: item.serviceUnavailable,
    })

    assert.equal(outcome.status, item.expectedStatus, `${item.id}: HTTP status mismatch`)
    assert.equal(outcome.retryDelta, item.expectedRetryDelta, `${item.id}: retry delta mismatch`)
    assert.equal(outcome.problem.code, item.expectedProblemCode, `${item.id}: problem code`)
    assertValidInternal(item.expectedProblemSchema, outcome.problem, `${item.id} problem`)
    assertOpenApiResponseContract(item.expectedStatus, item.expectedProblemSchema, item.id)

    if (item.mustNotFallbackToLatest) {
      assert.equal(outcome.servedRevision, undefined, `${item.id}: must not serve latest Brief`)
      assert.ok(
        invocation.latestStoredBriefRevision > invocation.command.input.briefVersion,
        `${item.id}: fixture must include a newer stored Brief revision to prove no fallback`,
      )
    }

    if (item.expectedToolStatus) {
      assertFailedToolSummaryEvent(
        request.commandId,
        request.input,
        item.expectedToolStatus,
        item.id,
      )
    }

    assertFailureEventNonRetryable(
      request.commandId,
      request.input,
      item.expectedFailureCode,
      item.id,
    )
  }
})

test('retired fixture generation, mismatched deployment, and superseded runs grant zero authority, ignore late events, and spend zero retries', () => {
  const activeInvocation = conformance.invocations.initial
  const activeBrief = extractBoundBrief(activeInvocation.command.input)

  for (const item of conformance.retiredGenerationAndStaleCases) {
    const invocation = conformance.invocations[item.invocationRef]
    const queueRow = { ...invocation.queueMetadata, ...item.queueMetadataOverride }
    const request = buildRequestFromInvocation(invocation)
    const itemBrief = extractBoundBrief(invocation.command.input)

    assertValidInternal('BriefEvidenceReadRequest', request, `${item.id} request`)

    if (item.reusedFixtureIds) {
      assert.equal(invocation.command.input.workspaceId, activeInvocation.command.input.workspaceId)
      assert.equal(
        invocation.command.input.commissionId,
        activeInvocation.command.input.commissionId,
      )
      assert.equal(invocation.command.input.serviceId, activeInvocation.command.input.serviceId)
      assert.equal(itemBrief.id, activeBrief.id)
    }

    const admission = evaluateWorkerAdmission(queueRow, invocation.command, item.activeEnvironment)
    assert.equal(admission.admitted, item.expectedWorkerAdmitted, `${item.id}: admission mismatch`)
    assert.equal(admission.reason, item.expectedWorkerReason, `${item.id}: admission reason`)
    assert.equal(admission.retryDelta, item.expectedRetryDelta)

    const goOutcome = evaluateBriefEvidenceRead({
      activeEnvironment: item.activeEnvironment,
      invocation,
      queueMetadataOverride: item.queueMetadataOverride,
      request,
      runActive: item.runActive,
    })

    assert.equal(goOutcome.status, item.expectedGoReadStatus)
    assert.equal(goOutcome.problem.code, item.expectedProblemCode)
    assert.equal(goOutcome.retryDelta, item.expectedRetryDelta)
    assertValidInternal(item.expectedProblemSchema, goOutcome.problem, `${item.id} problem`)
    assertOpenApiResponseContract(item.expectedGoReadStatus, item.expectedProblemSchema, item.id)

    const lateEvent = {
      type: 'CommissionAnalysisStarted',
      commandId: invocation.command.commandId,
      eventId: '40000000-0000-4000-8000-000000000296',
      input: invocation.command.input,
      occurredAt: '2026-12-28T10:20:00+07:00',
      payload: {},
      schemaVersion: 2,
    }
    assertValidMessagingV2('CommissionAnalysisStarted', lateEvent, `${item.id} late event`)
    const eventEffect = evaluateEventEffect({
      activeEnvironment: item.activeEnvironment,
      event: lateEvent,
      invocation,
      queueMeta: queueRow,
      runActive: item.runActive,
    })
    assert.equal(eventEffect, item.expectedEventEffect, `${item.id}: late event must be ignored`)

    assertFailureEventNonRetryable(
      request.commandId,
      request.input,
      item.expectedFailureCode,
      item.id,
    )
  }
})

test('legacy v1 commands and rows without queue generation metadata are rejected under v2 and never upcast', () => {
  for (const item of conformance.v1ReinterpretationRejections) {
    let queueRow = item.queueRow
    let payload = item.payload

    if (item.v1Schema) {
      const validateV1 = messagingV1.get(item.v1Schema)
      assert.equal(
        validateV1(payload),
        true,
        `${item.id}: fixture must be a valid v1 ${item.v1Schema} message`,
      )
      assert.equal(
        messagingV2.get('AnalyzeCommission')(payload),
        false,
        `${item.id}: v1 command must fail v2 AnalyzeCommission schema`,
      )
    } else {
      const invocation = conformance.invocations[item.invocationRef]
      queueRow = { ...invocation.queueMetadata, ...item.queueRowOverride }
      payload = invocation.command
      assertValidMessagingV2(
        'AnalyzeCommission',
        payload,
        `${item.id}: payload must satisfy v2 AnalyzeCommission before queue-metadata guard`,
      )
    }

    const admission = evaluateWorkerAdmission(queueRow, payload, conformance.activeEnvironment)
    assert.equal(admission.admitted, false, `${item.id}: v2 worker must reject queue row`)
    assert.equal(admission.reason, item.expectedReason)
    assert.equal(admission.retryDelta, item.expectedRetryDelta)
  }
})

test('handoff replay preserves immutable bindings and #95 two-extra-call retry budget across redeliveries', () => {
  const baseScenario = hydrateReplayScenario(conformance.replayAndRetryBudgetScenario)
  checkReplayScenario(baseScenario)

  const queueRecovery = hydrateReplayScenario(conformance.replayAndRetryBudgetScenario)
  queueRecovery.steps.splice(8, 0, { command: 'analysis' })
  queueRecovery.ledgers.one.extraAttempts[0].origin = 'QueueRedelivery'
  queueRecovery.ledgers.spent.extraAttempts[0].origin = 'QueueRedelivery'
  checkReplayScenario(queueRecovery)
})

test('negative mutations catch RunInput reordering, Block quote mismatch, latest-Brief fallback, retired generation, wrong persistedMode, and #95 retry violations', () => {
  const reorderedExample = structuredClone(handoffExample)
  reorderedExample.events[3].input.instructionRefs.reverse()
  assert.throws(() => checkHandoffExample(reorderedExample))

  const badQuoteExample = structuredClone(handoffExample)
  badQuoteExample.briefEvidenceReads[1].response.passage = 'Teks tidak cocok dengan quote.'
  assert.throws(
    () => checkHandoffExample(badQuoteExample),
    /Block passage must equal locator\.quote/,
  )

  const latestFallbackExample = structuredClone(handoffExample)
  latestFallbackExample.briefEvidenceReads[0].request.source.revision = 2
  latestFallbackExample.briefEvidenceReads[0].response.source.revision = 2
  assert.throws(() => checkHandoffExample(latestFallbackExample))

  const retiredGenerationExample = structuredClone(handoffExample)
  retiredGenerationExample.queueMetadata.commandRow.fixtureGeneration = 2
  assert.throws(() => checkHandoffExample(retiredGenerationExample), /BlockedRetiredGeneration/)

  const wrongPersistedModeExample = structuredClone(handoffExample)
  wrongPersistedModeExample.queueMetadata.commandRow.persistedMode = 'SchedulingAssistant'
  assert.throws(() => checkHandoffExample(wrongPersistedModeExample), /RejectedUnsupportedMode/)

  const leakedGenExample = structuredClone(handoffExample)
  leakedGenExample.trustedRequestContext.fixtureGeneration = 3
  assert.throws(() => checkHandoffExample(leakedGenExample), /forbidden key "fixtureGeneration"/)

  const thirdRetryLedger = structuredClone(conformance.replayAndRetryBudgetScenario.ledgers.spent)
  thirdRetryLedger.extraAttempts.push({
    attemptId: '80000000-0000-4000-8000-000000000203',
    operationId: '90000000-0000-4000-8000-000000000203',
    origin: 'QueueRedelivery',
    reason: 'Timeout',
  })
  assert.equal(
    messagingV2.get('retry-budget')(thirdRetryLedger),
    false,
    '3rd extra attempt must be schema-rejected by maxItems: 2',
  )

  assert.ok(nonRetryableFailureCodes.length > 0, 'Canonical schema must define non-retryable codes')
  for (const code of nonRetryableFailureCodes) {
    const blockedLedger = structuredClone(conformance.replayAndRetryBudgetScenario.ledgers.one)
    blockedLedger.extraAttempts[0].reason = code
    assert.equal(
      messagingV2.get('retry-budget')(blockedLedger),
      false,
      `Non-retryable failure ${code} must be schema-rejected in retry-budget`,
    )
  }

  const resetLedger = hydrateReplayScenario(conformance.replayAndRetryBudgetScenario)
  resetLedger.steps[13].ledger = 'empty'
  assert.throws(
    () => checkReplayScenario(resetLedger),
    /Durable retry charges cannot be removed or changed/,
  )

  const reusedAttempt = hydrateReplayScenario(conformance.replayAndRetryBudgetScenario)
  reusedAttempt.ledgers.spent.extraAttempts[1].attemptId =
    reusedAttempt.ledgers.one.extraAttempts[0].attemptId
  assert.throws(() => checkReplayScenario(reusedAttempt), /Attempt IDs cannot be reused/)

  const mutatedInputOnReplay = hydrateReplayScenario(conformance.replayAndRetryBudgetScenario)
  mutatedInputOnReplay.commands.mutated = structuredClone(mutatedInputOnReplay.commands.analysis)
  mutatedInputOnReplay.commands.mutated.input.selectedSources.reverse()
  mutatedInputOnReplay.queueMetadata.mutated = structuredClone(
    mutatedInputOnReplay.queueMetadata.analysis,
  )
  mutatedInputOnReplay.steps[12].command = 'mutated'
  assert.throws(
    () => checkReplayScenario(mutatedInputOnReplay),
    /Redelivery changed the command binding/,
  )

  const extraCallAfterExhaustion = hydrateReplayScenario(conformance.replayAndRetryBudgetScenario)
  extraCallAfterExhaustion.calls.unboundedStep = {
    kind: 'Step',
    operationId: '90000000-0000-4000-8000-000000000299',
    outcome: 'Succeeded',
  }
  const lateIndex = extraCallAfterExhaustion.steps.findIndex(({ lateResult }) => lateResult)
  extraCallAfterExhaustion.steps.splice(lateIndex, 0, { call: 'unboundedStep' })
  assert.throws(
    () => checkReplayScenario(extraCallAfterExhaustion),
    /An exhausted run cannot call inference/,
  )

  const appliedLateTimeout = hydrateReplayScenario(conformance.replayAndRetryBudgetScenario)
  appliedLateTimeout.steps.find(({ lateResult }) => lateResult).effect = 'Applied'
  assert.throws(
    () => checkReplayScenario(appliedLateTimeout),
    /A result received after timeout cannot commit/,
  )
})
