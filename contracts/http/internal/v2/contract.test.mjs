import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))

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

function resolveRef(bundle, node) {
  if (!node?.$ref) return node
  const [, section, name] = node.$ref.match(/^#\/components\/([^/]+)\/([^/]+)$/) ?? []
  assert.ok(section && name, `Unsupported component ref: ${node.$ref}`)
  const target = bundle.components?.[section]?.[name]
  assert.ok(target, `Unresolved component ref: ${node.$ref}`)
  return target
}

function createInternalValidators(bundle) {
  const bundleId = 'internal/v2/openapi.json'
  const ajv = new Ajv2020({ strict: false })
  addFormats(ajv)
  ajv.addSchema(bundle, bundleId)
  return name => {
    const validate = ajv.getSchema(`${bundleId}#/components/schemas/${name}`)
    assert.ok(validate, `Missing bundled schema ${name}`)
    return validate
  }
}

function createMessagingValidators() {
  const ajv = new Ajv2020({ strict: false })
  addFormats(ajv)
  for (const file of [
    'common.schema.json',
    'analysis-result.schema.json',
    'CommissionAnalysisFailed.schema.json',
    'CommissionToolCallRecorded.schema.json',
    'retry-budget.schema.json',
  ]) {
    const schema = JSON.parse(
      readFileSync(new URL(`../../../messaging/v2/schemas/${file}`, import.meta.url), 'utf8'),
    )
    ajv.addSchema(schema)
  }
  return {
    validateCitation: ajv.getSchema(
      'https://schemas.beresin.example/messaging/v2/analysis-result.schema.json#/$defs/Citation',
    ),
    validateFailedEvent: ajv.getSchema(
      'https://schemas.beresin.example/messaging/v2/CommissionAnalysisFailed.schema.json',
    ),
    validateRetryBudget: ajv.getSchema(
      'https://schemas.beresin.example/messaging/v2/retry-budget.schema.json',
    ),
    validateRunInput: ajv.getSchema(
      'https://schemas.beresin.example/messaging/v2/common.schema.json#/$defs/RunInput',
    ),
    validateToolCallEvent: ajv.getSchema(
      'https://schemas.beresin.example/messaging/v2/CommissionToolCallRecorded.schema.json',
    ),
  }
}

const bundle = loadBundledInternalContract()
const examples = JSON.parse(readFileSync(new URL('./examples.json', import.meta.url), 'utf8'))
const getInternalValidator = createInternalValidators(bundle)
const messaging = createMessagingValidators()

const baseRunInput = {
  autonomousRoundAvailable: true,
  briefVersion: 1,
  commissionId: '20000000-0000-4000-8000-000000000102',
  instructionRefs: [],
  replies: [],
  runId: '30000000-0000-4000-8000-000000000101',
  selectedSources: [],
  serviceId: '20000000-0000-4000-8000-000000000103',
  serviceRevision: 4,
  workspaceId: '20000000-0000-4000-8000-000000000101',
}

const baseRequest = {
  commandId: '10000000-0000-4000-8000-000000000101',
  input: baseRunInput,
  locator: { kind: 'Field', pointer: '/preferredDeadline' },
  mode: 'CommissionAgent',
  schemaVersion: 2,
  source: {
    id: '20000000-0000-4000-8000-000000000104',
    kind: 'Brief',
    revision: 1,
  },
}

const SAFE_FAILURE_MESSAGES = {
  AuthorizationDenied: 'Analysis could not access its inputs.',
  InputUnavailable: 'Analysis could not access its inputs.',
  StaleInput: 'The Commission changed before analysis finished.',
  ToolFailed: 'Analysis could not finish a required step.',
}

function assertNonRetryableFailure({ commandId, eventId, failureCode, input, label, occurredAt }) {
  const nonRetryableEvent = {
    type: 'CommissionAnalysisFailed',
    commandId,
    eventId,
    input,
    occurredAt,
    schemaVersion: 2,
    payload: {
      code: failureCode,
      retryable: false,
      safeMessage: SAFE_FAILURE_MESSAGES[failureCode],
    },
  }
  assert.equal(
    messaging.validateFailedEvent(nonRetryableEvent),
    true,
    `${label}: mapped failure code ${failureCode} must be non-retryable in messaging v2`,
  )
  assert.equal(
    messaging.validateFailedEvent({
      ...nonRetryableEvent,
      payload: { ...nonRetryableEvent.payload, retryable: true },
    }),
    false,
    `${label}: mapped failure code ${failureCode} cannot authorize inference retries`,
  )
}

test('private internal contract uses private HTTPS, stays off public proxy paths and requires only workerBearer auth', () => {
  assert.ok(Array.isArray(bundle.servers) && bundle.servers.length > 0)
  for (const server of bundle.servers) {
    assert.match(server.url, /^https:\/\//)
    assert.doesNotMatch(server.url, /\/api\/v[12](?:\/|$)/)
  }

  const schemes = bundle.components?.securitySchemes ?? {}
  assert.deepEqual(Object.keys(schemes), ['workerBearer'])
  assert.equal(schemes.workerBearer.type, 'http')
  assert.equal(schemes.workerBearer.scheme, 'bearer')

  const pathEntries = Object.entries(bundle.paths ?? {})
  assert.ok(pathEntries.length > 0, 'Internal contract must publish at least one path')

  const httpMethods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']
  for (const [pathKey, pathItem] of pathEntries) {
    assert.doesNotMatch(pathKey, /^\/api\/v[12](?:\/|$)/)
    for (const method of httpMethods) {
      const op = pathItem[method]
      if (!op) continue
      const security = op.security ?? bundle.security
      assert.deepEqual(security, [{ workerBearer: [] }])
      assert.ok(op.responses?.['401'], `${method.toUpperCase()} ${pathKey} must declare 401`)

      for (const [status, response] of Object.entries(op.responses ?? {})) {
        const resolved = resolveRef(bundle, response)
        const cacheControl = resolveRef(bundle, resolved.headers?.['Cache-Control'])
        assert.equal(cacheControl?.required, true, `${status} Cache-Control must be required`)
        assert.equal(
          cacheControl?.schema?.const,
          'no-store',
          `${status} Cache-Control must be no-store`,
        )

        if (status === '401') {
          const wwwAuth = resolveRef(bundle, resolved.headers?.['WWW-Authenticate'])
          assert.equal(wwwAuth?.required, true, '401 WWW-Authenticate must be required')
          assert.equal(wwwAuth?.schema?.const, 'Bearer', '401 WWW-Authenticate must be Bearer')
        }
      }
    }
  }
})

test('accepted Brief evidence examples satisfy canonical messaging v2 RunInput and Citation schemas', () => {
  let checkedRequests = 0
  let checkedResponses = 0

  for (const { name, schema, valid, value } of examples) {
    if (!valid) continue
    if (schema === 'BriefEvidenceReadRequest') {
      checkedRequests += 1
      assert.equal(
        messaging.validateRunInput(value.input),
        true,
        `${name}: ${JSON.stringify(messaging.validateRunInput.errors)}`,
      )
      assert.equal(value.source.revision, value.input.briefVersion, `${name}: revision must match`)
    }
    if (schema === 'BriefEvidenceReadResponse') {
      checkedResponses += 1
      assert.equal(
        messaging.validateCitation({ locator: value.locator, source: value.source }),
        true,
        `${name}: ${JSON.stringify(messaging.validateCitation.errors)}`,
      )
      if (value.locator.kind === 'Block') {
        assert.equal(value.passage, value.locator.quote, `${name}: passage must match quote`)
      }
    }
  }

  assert.ok(checkedRequests > 0)
  assert.ok(checkedResponses > 0)
})

test('runtime-enforced denial scenarios are schema-valid requests that map to non-disclosing denials and non-retryable failures', () => {
  const validateRequest = getInternalValidator('BriefEvidenceReadRequest')
  const validateResponse = getInternalValidator('BriefEvidenceReadResponse')

  const problem = (status, code, title) => ({
    type: 'about:blank',
    code,
    status,
    title,
  })

  const runtimeDenialScenarios = [
    {
      name: 'missing or invalid worker Bearer credential',
      denial: problem(401, 'worker_authentication_required', 'Unauthorized'),
      denialSchema: 'WorkerUnauthorizedProblem',
      failureCode: 'AuthorizationDenied',
      request: baseRequest,
    },
    {
      name: 'foreign Workspace in RunInput',
      denial: problem(403, 'evidence_access_denied', 'Forbidden'),
      denialSchema: 'EvidenceAccessDeniedProblem',
      failureCode: 'AuthorizationDenied',
      request: {
        ...baseRequest,
        input: { ...baseRunInput, workspaceId: '20000000-0000-4000-8000-000000000999' },
      },
    },
    {
      name: 'foreign Commission in RunInput',
      denial: problem(403, 'evidence_access_denied', 'Forbidden'),
      denialSchema: 'EvidenceAccessDeniedProblem',
      failureCode: 'AuthorizationDenied',
      request: {
        ...baseRequest,
        input: { ...baseRunInput, commissionId: '20000000-0000-4000-8000-000000000998' },
      },
    },
    {
      name: 'mismatched commandId and input.runId',
      denial: problem(403, 'evidence_access_denied', 'Forbidden'),
      denialSchema: 'EvidenceAccessDeniedProblem',
      failureCode: 'AuthorizationDenied',
      request: {
        ...baseRequest,
        commandId: '10000000-0000-4000-8000-000000000999',
      },
    },
    {
      name: 'persisted invocation belongs to another worker mode despite CommissionAgent body',
      denial: problem(403, 'evidence_access_denied', 'Forbidden'),
      denialSchema: 'EvidenceAccessDeniedProblem',
      failureCode: 'AuthorizationDenied',
      request: baseRequest,
    },
    {
      name: 'wrong Brief revision where source.revision differs from input.briefVersion without fallback to latest',
      denial: problem(403, 'evidence_access_denied', 'Forbidden'),
      denialSchema: 'EvidenceAccessDeniedProblem',
      failureCode: 'AuthorizationDenied',
      request: {
        ...baseRequest,
        source: { ...baseRequest.source, revision: 2 },
      },
    },
    {
      name: 'stale or superseded RunInput for an inactive Analysis Run',
      denial: problem(409, 'stale_run_input', 'Conflict'),
      denialSchema: 'StaleRunInputProblem',
      failureCode: 'StaleInput',
      request: baseRequest,
    },
    {
      name: 'disallowed Field JSON pointer targeting an upload claim token',
      denial: problem(422, 'invalid_evidence_locator', 'Unprocessable Content'),
      denialSchema: 'InvalidEvidenceLocatorProblem',
      failureCode: 'ToolFailed',
      request: {
        ...baseRequest,
        locator: { kind: 'Field', pointer: '/attachments/0/claimToken' },
      },
    },
    {
      name: 'unknown Block ID absent from the bound Brief revision',
      denial: problem(422, 'invalid_evidence_locator', 'Unprocessable Content'),
      denialSchema: 'InvalidEvidenceLocatorProblem',
      failureCode: 'ToolFailed',
      request: {
        ...baseRequest,
        locator: { blockId: '60000000-0000-4000-8000-000000000999', kind: 'Block' },
      },
    },
  ]

  for (const scenario of runtimeDenialScenarios) {
    assert.equal(
      validateRequest(scenario.request),
      true,
      `${scenario.name}: request must pass wire schema so Go runtime enforcement owns the denial`,
    )

    const validateDenial = getInternalValidator(scenario.denialSchema)
    assert.equal(
      validateDenial(scenario.denial),
      true,
      `${scenario.name}: expected denial must validate against ${scenario.denialSchema}`,
    )

    assertNonRetryableFailure({
      commandId: scenario.request.commandId,
      eventId: '40000000-0000-4000-8000-000000000199',
      failureCode: scenario.failureCode,
      input: scenario.request.input,
      label: scenario.name,
      occurredAt: '2026-12-28T09:05:00+07:00',
    })
  }

  // Document explicitly that cross-field equality checks require Go runtime enforcement beyond JSON Schema.
  assert.equal(
    validateResponse({
      passage: 'Teks lain yang berbeda dari quote.',
      source: baseRequest.source,
      locator: {
        blockId: '60000000-0000-4000-8000-000000000101',
        kind: 'Block',
        quote: 'Kutipan asli dari Brief.',
      },
    }),
    true,
    'JSON Schema alone cannot enforce passage === locator.quote; Go runtime must construct both from the same passage',
  )
})

function assertValidCitation(citation, label) {
  assert.equal(
    messaging.validateCitation(citation),
    true,
    `${label}: ${JSON.stringify(messaging.validateCitation.errors)}`,
  )
}

function assertQuoteResultCitations(value, name) {
  assertValidCitation(
    {
      locator: { kind: 'CalculationLine', pointer: '/totalAmount' },
      source: value.quoteRef,
    },
    name,
  )
  const embeddedCitations = [
    ...value.policySuggestions.flatMap(suggestion => suggestion.citations),
    ...value.undocumentedConditions.flatMap(condition => condition.citations),
    ...value.customItems.flatMap(item => item.citations ?? []),
  ]
  for (const citation of embeddedCitations) {
    assertValidCitation(citation, `${name} embedded citation`)
  }
}

test('internal quote calculation operation enforces private workerBearer rules, forbids customItems, and aligns with messaging v2 Citation and CalculationLine', () => {
  const quoteOp = bundle.paths?.['/analysis-runs/quote-calculations']?.post
  assert.ok(quoteOp, 'Internal contract must publish POST /analysis-runs/quote-calculations')
  assert.equal(quoteOp.operationId, 'calculateRunQuote')
  assert.deepEqual(quoteOp.tags, ['Pricing'])
  assert.deepEqual(quoteOp.security, [{ workerBearer: [] }])

  const okResponse = resolveRef(bundle, quoteOp.responses?.['200'])
  assert.equal(
    okResponse?.content?.['application/json']?.schema?.$ref,
    '#/components/schemas/AuthorizedQuoteCalculationResult',
  )

  const forbiddenResponse = resolveRef(bundle, quoteOp.responses?.['403'])
  assert.equal(
    forbiddenResponse?.content?.['application/problem+json']?.schema?.$ref,
    '#/components/schemas/PricingAccessDeniedProblem',
  )

  const unprocessableResponse = resolveRef(bundle, quoteOp.responses?.['422'])
  assert.equal(
    unprocessableResponse?.content?.['application/problem+json']?.schema?.$ref,
    '#/components/schemas/PricingCalculationUnprocessableProblem',
  )

  const validQuoteRequests = examples.filter(
    entry => entry.valid && entry.schema === 'InternalQuoteCalculationRequest',
  )
  const validQuoteResults = examples.filter(
    entry => entry.valid && entry.schema === 'AuthorizedQuoteCalculationResult',
  )

  for (const { name, value } of validQuoteRequests) {
    assert.equal(
      messaging.validateRunInput(value.input),
      true,
      `${name}: ${JSON.stringify(messaging.validateRunInput.errors)}`,
    )
    assert.equal('customItems' in value, false, `${name}: customItems must stay absent`)
  }
  for (const { name, value } of validQuoteResults) {
    assertQuoteResultCitations(value, name)
  }

  assert.ok(validQuoteRequests.length > 0)
  assert.ok(validQuoteResults.length > 0)

  const quoteInput = { ...baseRunInput, serviceRevision: 3 }

  const pricingDenialScenarios = [
    {
      name: 'foreign Workspace or wrong Service revision binding',
      code: 'pricing_access_denied',
      denialSchema: 'PricingAccessDeniedProblem',
      failureCode: 'AuthorizationDenied',
      status: 403,
      title: 'Forbidden',
    },
    {
      name: 'stale Analysis Run or superseded RunInput',
      code: 'stale_run_input',
      denialSchema: 'StaleRunInputProblem',
      failureCode: 'StaleInput',
      status: 409,
      title: 'Conflict',
    },
    {
      name: 'invalid or out-of-scope Add-on selection',
      code: 'invalid_addon_selection',
      denialSchema: 'PricingCalculationUnprocessableProblem',
      failureCode: 'ToolFailed',
      status: 422,
      title: 'Unprocessable Content',
    },
    {
      name: 'integer overflow during pricing calculation',
      code: 'pricing_calculation_overflow',
      denialSchema: 'PricingCalculationUnprocessableProblem',
      failureCode: 'ToolFailed',
      status: 422,
      title: 'Unprocessable Content',
    },
    {
      name: 'mismatched Money currency',
      code: 'currency_mismatch',
      denialSchema: 'PricingCalculationUnprocessableProblem',
      failureCode: 'ToolFailed',
      status: 422,
      title: 'Unprocessable Content',
    },
  ]

  for (const scenario of pricingDenialScenarios) {
    const validateDenial = getInternalValidator(scenario.denialSchema)
    assert.equal(
      validateDenial({
        type: 'about:blank',
        code: scenario.code,
        status: scenario.status,
        title: scenario.title,
      }),
      true,
      `${scenario.name}: denial must match ${scenario.denialSchema}`,
    )

    assertNonRetryableFailure({
      commandId: baseRequest.commandId,
      eventId: '40000000-0000-4000-8000-000000000201',
      failureCode: scenario.failureCode,
      input: quoteInput,
      label: scenario.name,
      occurredAt: '2026-12-28T09:10:00+07:00',
    })
  }
})

function resolveJsonPointer(target, pointer) {
  assert.match(pointer, /^\//, `JSON pointer must start with '/': ${pointer}`)
  const segments = pointer
    .slice(1)
    .split('/')
    .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
  let current = target
  for (const segment of segments) {
    assert.ok(
      current !== null && typeof current === 'object' && segment in current,
      `JSON pointer ${pointer} did not resolve`,
    )
    current = current[segment]
  }
  return current
}

test('internal schedule calculation operation enforces private workerBearer rules, redaction, zero mutations, non-disclosing denials, and messaging v2 Citation alignment', () => {
  const scheduleOp = bundle.paths?.['/analysis-runs/schedule-calculations']?.post
  assert.ok(scheduleOp, 'Internal contract must publish POST /analysis-runs/schedule-calculations')
  assert.equal(scheduleOp.operationId, 'calculateRunSchedule')
  assert.deepEqual(scheduleOp.tags, ['Scheduling'])
  assert.deepEqual(scheduleOp.security, [{ workerBearer: [] }])

  const okResponse = resolveRef(bundle, scheduleOp.responses?.['200'])
  assert.equal(
    okResponse?.content?.['application/json']?.schema?.$ref,
    '#/components/schemas/AuthorizedScheduleCalculationResult',
  )

  const forbiddenResponse = resolveRef(bundle, scheduleOp.responses?.['403'])
  assert.equal(
    forbiddenResponse?.content?.['application/problem+json']?.schema?.$ref,
    '#/components/schemas/ScheduleAccessDeniedProblem',
  )

  const unprocessableResponse = resolveRef(bundle, scheduleOp.responses?.['422'])
  assert.equal(
    unprocessableResponse?.content?.['application/problem+json']?.schema?.$ref,
    '#/components/schemas/ScheduleCalculationUnprocessableProblem',
  )

  const validScheduleRequests = examples.filter(
    entry => entry.valid && entry.schema === 'InternalScheduleCalculationRequest',
  )
  const validScheduleResults = examples.filter(
    entry => entry.valid && entry.schema === 'AuthorizedScheduleCalculationResult',
  )

  const forbiddenWorkerRequestFields = [
    'replacingItemId',
    'confirmation',
    'workingHours',
    'calendarExceptions',
    'workloadItems',
    'softLimit',
  ]

  for (const { name, value } of validScheduleRequests) {
    assert.equal(
      messaging.validateRunInput(value.input),
      true,
      `${name}: ${JSON.stringify(messaging.validateRunInput.errors)}`,
    )
    assert.equal(value.mode, 'CommissionAgent', `${name}: mode must be CommissionAgent`)
    assert.equal(
      value.projectionOrigin,
      'proposed_start',
      `${name}: internal calculation must project from proposed_start`,
    )
    for (const field of forbiddenWorkerRequestFields) {
      assert.equal(field in value, false, `${name}: ${field} must stay absent`)
    }
  }

  const citationPointers = [
    '/capacity/peakCount',
    '/capacity/busiestDates',
    '/capacity/riskState',
    '/capacity/softLimit',
    '/capacity/dailyBreakdown/0/totalCount',
    '/dates/projectedDeliveryDate',
    '/dates/earliestFeasibleDeliveryDate',
    '/turnaround/estimatedTurnaroundWorkingDays',
    '/turnaround/partialWorkingDaysCount',
    '/alternatives/outcome',
  ]

  for (const { name, value } of validScheduleResults) {
    assert.equal(value.scheduleRef.kind, 'ScheduleCalculation')
    assert.equal(value.scheduleRef.id, value.calculationId)
    assert.equal(value.proposalMutated, false)
    assert.equal(value.holdMutated, false)
    assert.equal(value.projectMutated, false)
    assert.equal(value.snapshotImmutable, true)
    assert.equal(value.redactedForCommissionOnly, true)

    for (const pointer of citationPointers) {
      assertValidCitation(
        {
          locator: { kind: 'CalculationLine', pointer },
          source: value.scheduleRef,
        },
        `${name} (${pointer})`,
      )
      resolveJsonPointer(value, pointer)
    }
  }

  assert.ok(validScheduleRequests.length > 0)
  assert.ok(validScheduleResults.length > 0)

  const validateScheduleRequest = getInternalValidator('InternalScheduleCalculationRequest')
  const baseScheduleRequest = {
    commandId: baseRequest.commandId,
    estimatedTurnaroundWorkingDays: 5,
    input: baseRunInput,
    mode: 'CommissionAgent',
    projectionOrigin: 'proposed_start',
    proposedDeliveryDate: '2027-01-08',
    proposedStartDate: '2027-01-04',
    schemaVersion: 2,
  }

  const scheduleDenialScenarios = [
    {
      name: 'missing or invalid worker Bearer credential',
      code: 'worker_authentication_required',
      denialSchema: 'WorkerUnauthorizedProblem',
      failureCode: 'AuthorizationDenied',
      request: baseScheduleRequest,
      status: 401,
      title: 'Unauthorized',
    },
    {
      name: 'cross-Workspace access in RunInput',
      code: 'schedule_access_denied',
      denialSchema: 'ScheduleAccessDeniedProblem',
      failureCode: 'AuthorizationDenied',
      status: 403,
      title: 'Forbidden',
      request: {
        ...baseScheduleRequest,
        input: { ...baseRunInput, workspaceId: '20000000-0000-4000-8000-000000000999' },
      },
    },
    {
      name: 'mismatched commandId and RunInput binding',
      code: 'schedule_access_denied',
      denialSchema: 'ScheduleAccessDeniedProblem',
      failureCode: 'AuthorizationDenied',
      status: 403,
      title: 'Forbidden',
      request: {
        ...baseScheduleRequest,
        commandId: '10000000-0000-4000-8000-000000000999',
      },
    },
    {
      name: 'persisted invocation belongs to another worker mode despite CommissionAgent body',
      code: 'schedule_access_denied',
      denialSchema: 'ScheduleAccessDeniedProblem',
      failureCode: 'AuthorizationDenied',
      request: baseScheduleRequest,
      status: 403,
      title: 'Forbidden',
    },
    {
      name: 'stale Analysis Run or superseded RunInput',
      code: 'stale_run_input',
      denialSchema: 'StaleRunInputProblem',
      failureCode: 'StaleInput',
      request: baseScheduleRequest,
      status: 409,
      title: 'Conflict',
    },
    {
      name: 'proposedDeliveryDate preceding proposedStartDate',
      code: 'invalid_date_range',
      denialSchema: 'ScheduleCalculationUnprocessableProblem',
      failureCode: 'ToolFailed',
      status: 422,
      title: 'Unprocessable Content',
      request: {
        ...baseScheduleRequest,
        proposedDeliveryDate: '2027-01-03',
      },
    },
    {
      name: 'invalid Workspace IANA time zone without leaking internal settings path',
      code: 'invalid_time_zone',
      denialSchema: 'ScheduleCalculationUnprocessableProblem',
      failureCode: 'ToolFailed',
      request: baseScheduleRequest,
      status: 422,
      title: 'Unprocessable Content',
    },
    {
      name: 'quoteRef turnaround mismatch',
      code: 'quote_calculation_mismatch',
      denialSchema: 'ScheduleCalculationUnprocessableProblem',
      failureCode: 'ToolFailed',
      status: 422,
      title: 'Unprocessable Content',
      request: {
        ...baseScheduleRequest,
        quoteRef: {
          id: '84000000-0000-4000-8000-000000000001',
          kind: 'QuoteCalculation',
        },
      },
    },
  ]

  for (const scenario of scheduleDenialScenarios) {
    assert.equal(
      validateScheduleRequest(scenario.request),
      true,
      `${scenario.name}: request must pass wire schema so Go runtime enforcement owns the denial`,
    )

    const validateDenial = getInternalValidator(scenario.denialSchema)
    assert.equal(
      validateDenial({
        type: 'about:blank',
        code: scenario.code,
        status: scenario.status,
        title: scenario.title,
      }),
      true,
      `${scenario.name}: denial must match ${scenario.denialSchema}`,
    )

    assertNonRetryableFailure({
      commandId: scenario.request.commandId,
      eventId: '40000000-0000-4000-8000-000000000301',
      failureCode: scenario.failureCode,
      input: scenario.request.input,
      label: scenario.name,
      occurredAt: '2027-01-04T09:05:00+07:00',
    })
  }
})

test('internal Vision inspection operations enforce scoped access, format rules, FileRegion reuse, 3-inspection cap, and safe non-retryable denials', () => {
  const authPath = bundle.paths['/analysis-runs/vision-inspections']
  const contentPath = bundle.paths['/analysis-runs/vision-inspections/content']
  const obsPath = bundle.paths['/analysis-runs/vision-inspections/observations']
  assert.ok(authPath?.post, 'Missing POST /analysis-runs/vision-inspections')
  assert.ok(contentPath?.post, 'Missing POST /analysis-runs/vision-inspections/content')
  assert.ok(obsPath?.post, 'Missing POST /analysis-runs/vision-inspections/observations')

  assert.equal(authPath.post.operationId, 'authorizeVisionInspection')
  assert.equal(contentPath.post.operationId, 'readVisionInspectionContent')
  assert.equal(obsPath.post.operationId, 'recordVisionObservation')

  for (const op of [authPath.post, contentPath.post, obsPath.post]) {
    assert.deepEqual(op.tags, ['Vision'])
    assert.deepEqual(op.security, [{ workerBearer: [] }])
    for (const code of ['400', '401', '403', '409', '422', '503', 'default']) {
      assert.ok(op.responses[code], `${op.operationId} missing ${code}`)
    }
  }
  assert.ok(authPath.post.responses['429'], 'authorizeVisionInspection must declare 429')
  assert.equal(
    authPath.post.responses['429'].headers?.['Retry-After'],
    undefined,
    '429 vision_inspection_limit_exceeded must omit Retry-After',
  )

  const contentOk = contentPath.post.responses['200']
  assert.deepEqual(Object.keys(contentOk.content).sort(), ['image/jpeg', 'image/png', 'image/webp'])
  const noSniffHeader = resolveRef(bundle, contentOk.headers?.['X-Content-Type-Options'])
  assert.equal(noSniffHeader.schema.const, 'nosniff')
  assert.equal(noSniffHeader.required, true)

  // No storage URL, bucket, object key, or credential property may appear in Vision responses.
  const forbiddenKeys = /signedUrl|downloadUrl|storageUrl|bucket|objectKey|credential|token|secret/i
  for (const schemaName of [
    'VisionAccessHandle',
    'VisionInspectionAuthorizedResult',
    'VisionInspectionReusedResult',
    'VisionEvidenceResponse',
    'VisionAccessDeniedProblem',
    'VisionInspectionUnprocessableProblem',
    'VisionInspectionLimitExceededProblem',
  ]) {
    const schema = bundle.components.schemas[schemaName]
    assert.ok(schema, `Missing schema ${schemaName}`)
    for (const key of Object.keys(schema.properties ?? {})) {
      assert.doesNotMatch(key, forbiddenKeys, `${schemaName} must not expose ${key}`)
    }
  }

  // PDF stays uploadable under HTTP v2 BriefUploadRequest while rejected for Vision inspection.
  const publicHttpOpenApi = readFileSync(new URL('../../v2/openapi.yaml', import.meta.url), 'utf8')
  const briefUploadStart = publicHttpOpenApi.indexOf('    BriefUploadRequest:')
  assert.ok(briefUploadStart >= 0, 'Could not locate BriefUploadRequest schema in HTTP v2')
  const briefUploadEnd = publicHttpOpenApi.indexOf('    PresignedUpload:', briefUploadStart)
  assert.ok(briefUploadEnd > briefUploadStart, 'Could not locate end of BriefUploadRequest schema')
  const briefUploadSection = publicHttpOpenApi.slice(briefUploadStart, briefUploadEnd)
  const briefUploadMatch = briefUploadSection.match(/enum: \[([^\]]+)\]/)
  assert.ok(briefUploadMatch, 'Could not locate BriefUploadRequest.contentType enum in HTTP v2')
  const uploadTypes = briefUploadMatch[1].split(',').map(item => item.trim())
  assert.ok(uploadTypes.includes('application/pdf'), 'HTTP v2 BriefUploadRequest must keep PDF')
  assert.deepEqual(bundle.components.schemas.VisionImageContentType.enum, [
    'image/png',
    'image/jpeg',
    'image/webp',
  ])

  // Retry budget remains strictly capped at 2 extra inference calls.
  const retryBudgetSchema = JSON.parse(
    readFileSync(
      new URL('../../../messaging/v2/schemas/retry-budget.schema.json', import.meta.url),
      'utf8',
    ),
  )
  assert.equal(retryBudgetSchema.properties.extraAttempts.maxItems, 2)

  const validateInspectionReq = getInternalValidator('VisionInspectionRequest')
  const validateAuthRes = getInternalValidator('VisionInspectionAuthorizationResponse')
  const validateContentReq = getInternalValidator('VisionInspectionContentRequest')
  const validateObsReq = getInternalValidator('VisionObservationRecordRequest')
  const validateEvidenceRes = getInternalValidator('VisionEvidenceResponse')
  const validateAccessDenied = getInternalValidator('VisionAccessDeniedProblem')
  const validateUnprocessable = getInternalValidator('VisionInspectionUnprocessableProblem')
  const validateLimitExceeded = getInternalValidator('VisionInspectionLimitExceededProblem')

  // Validate Citation compatibility for File observations vs authoritative Client instructions.
  const fileId1 = '20000000-0000-4000-8000-000000000410'
  const fileId2 = '20000000-0000-4000-8000-000000000411'
  const fileId3 = '20000000-0000-4000-8000-000000000412'
  const fileId4 = '20000000-0000-4000-8000-000000000413'
  const pdfFileId = '20000000-0000-4000-8000-000000000414'
  const svgFileId = '20000000-0000-4000-8000-000000000415'
  const foreignFileId = '20000000-0000-4000-8000-000000000499'
  const commandId = '10000000-0000-4000-8000-000000000401'
  const replyCommandId = '10000000-0000-4000-8000-000000000402'
  const runId = '30000000-0000-4000-8000-000000000401'
  const replyRunId = '30000000-0000-4000-8000-000000000402'
  const workspaceId = '20000000-0000-4000-8000-000000000401'
  const commissionId = '20000000-0000-4000-8000-000000000402'
  const serviceId = '20000000-0000-4000-8000-000000000403'
  const briefId = '20000000-0000-4000-8000-000000000404'
  const replyId = '20000000-0000-4000-8000-000000000405'
  const instructionId = '20000000-0000-4000-8000-000000000406'

  const imageCitation = {
    locator: { bottom: 0.5, kind: 'FileRegion', left: 0.05, right: 0.45, top: 0.1 },
    source: { id: fileId1, kind: 'File', revision: 1 },
  }
  assert.ok(messaging.validateCitation(imageCitation))
  for (const authoritativeKind of ['Brief', 'ClarificationReply', 'DesignerInstruction']) {
    assert.notEqual(imageCitation.source.kind, authoritativeKind)
  }
  assert.ok(
    messaging.validateCitation({
      source: { id: briefId, kind: 'Brief', revision: 1 },
      locator: {
        blockId: '60000000-0000-4000-8000-000000000401',
        kind: 'Block',
        quote: 'Client requested poster.',
      },
    }),
  )
  assert.ok(
    messaging.validateCitation({
      source: { id: replyId, kind: 'ClarificationReply', revision: 1 },
      locator: {
        blockId: '60000000-0000-4000-8000-000000000402',
        kind: 'Block',
        quote: 'No gold frame needed.',
      },
    }),
  )
  assert.ok(
    messaging.validateCitation({
      source: { id: instructionId, kind: 'DesignerInstruction', revision: 1 },
      locator: {
        blockId: '60000000-0000-4000-8000-000000000403',
        kind: 'Block',
        quote: 'Check upper-left area.',
      },
    }),
  )

  // Executable stateful contract model for Go enforcement across all #186 scenarios.
  const runInput = {
    autonomousRoundAvailable: true,
    briefVersion: 1,
    commissionId,
    instructionRefs: [{ id: instructionId, kind: 'DesignerInstruction', revision: 1 }],
    replies: [],
    runId,
    serviceId,
    serviceRevision: 4,
    workspaceId,
    selectedSources: [
      { id: fileId1, kind: 'File', revision: 1 },
      { id: fileId2, kind: 'File', revision: 1 },
      { id: fileId3, kind: 'File', revision: 1 },
      { id: fileId4, kind: 'File', revision: 1 },
      { id: pdfFileId, kind: 'File', revision: 1 },
      { id: svgFileId, kind: 'File', revision: 1 },
    ],
  }
  const replyRunInput = {
    ...runInput,
    autonomousRoundAvailable: false,
    replies: [{ clarificationId: replyId, replyRevision: 1 }],
    runId: replyRunId,
  }

  assert.ok(messaging.validateRunInput(runInput))
  assert.ok(messaging.validateRunInput(replyRunInput))
  const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp'])
  const isValidOrderedImageRegion = region => {
    if (!region) return true
    if ('page' in region || region.kind !== 'FileRegion') return false
    const keys = Object.keys(region).sort()
    if (keys.join(',') !== 'bottom,kind,left,right,top') return false
    return (
      region.left >= 0 &&
      region.right <= 1 &&
      region.left < region.right &&
      region.top >= 0 &&
      region.bottom <= 1 &&
      region.top < region.bottom
    )
  }

  const files = new Map([
    [fileId1, { commissionId, contentType: 'image/png', revision: 1, workspaceId }],
    [fileId2, { commissionId, contentType: 'image/jpeg', revision: 1, workspaceId }],
    [fileId3, { commissionId, contentType: 'image/webp', revision: 1, workspaceId }],
    [fileId4, { commissionId, contentType: 'image/png', revision: 1, workspaceId }],
    [pdfFileId, { commissionId, contentType: 'application/pdf', revision: 1, workspaceId }],
    [svgFileId, { commissionId, contentType: 'image/svg+xml', revision: 1, workspaceId }],
    [
      foreignFileId,
      {
        commissionId: '20000000-0000-4000-8000-000000000998',
        contentType: 'image/png',
        revision: 1,
        workspaceId: '20000000-0000-4000-8000-000000000999',
      },
    ],
  ])

  const runs = new Map([
    [
      `${commandId}:${runId}`,
      {
        active: true,
        fixtureGeneration: 1,
        input: runInput,
        mode: 'CommissionAgent',
        slots: new Map(),
      },
    ],
    [
      `${replyCommandId}:${replyRunId}`,
      {
        active: true,
        fixtureGeneration: 1,
        input: replyRunInput,
        mode: 'CommissionAgent',
        slots: new Map(),
      },
    ],
  ])

  const observations = new Map([
    [
      '70000000-0000-4000-8000-000000000501',
      {
        commissionId: '20000000-0000-4000-8000-000000000998',
        contentType: 'image/png',
        inspectionId: '70000000-0000-4000-8000-000000000501',
        origin: 'ModelSelected',
        purpose: 'Foreign commission observation.',
        source: { id: foreignFileId, kind: 'File', revision: 1 },
        workspaceId: '20000000-0000-4000-8000-000000000999',
        evidence: {
          businessAuthority: 'None',
          embeddedInstructionDetected: false,
          evidenceKind: 'ImageObservation',
          observations: [],
          trustLevel: 'UntrustedReferenceEvidence',
          unknowns: [],
        },
      },
    ],
  ])
  const handles = new Map()
  let handleSeq = 0

  const denyVisionAccess = () => {
    const body = {
      type: 'about:blank',
      code: 'vision_access_denied',
      status: 403,
      title: 'Forbidden',
    }
    assert.ok(validateAccessDenied(body))
    return { body, failureCode: 'AuthorizationDenied', status: 403 }
  }

  const unprocessableVision = (code, pointer, message) => {
    const body = {
      type: 'about:blank',
      code,
      errors: [{ message, pointer }],
      status: 422,
      title: 'Unprocessable Content',
    }
    assert.ok(validateUnprocessable(body))
    return { body, failureCode: 'ToolFailed', status: 422 }
  }

  const staleRunInput = () => ({
    body: { type: 'about:blank', code: 'stale_run_input', status: 409, title: 'Conflict' },
    failureCode: 'StaleInput',
    status: 409,
  })

  const issueHandle = (req, contentType, nowMs) => {
    handleSeq += 1
    const handleId = `80000000-0000-4000-8000-${String(handleSeq).padStart(12, '0')}`
    const expiresAtMs = nowMs + 60_000
    const expiresAt = new Date(expiresAtMs).toISOString()
    handles.set(handleId, {
      commandId: req.commandId,
      commissionId: req.input.commissionId,
      contentType,
      expiresAtMs,
      inspectionId: req.inspectionId,
      purpose: req.purpose,
      runId: req.input.runId,
      source: req.source,
      workspaceId: req.input.workspaceId,
    })
    return { accessHandle: { expiresAt, handleId }, expiresAtMs }
  }

  const matchesSourceAndPurpose = (record, req) =>
    record.source.id === req.source.id &&
    record.source.revision === req.source.revision &&
    record.purpose === req.purpose

  const hasAuthorizedScope = (run, file, req) =>
    Boolean(run) &&
    run.mode === req.mode &&
    isDeepStrictEqual(run.input, req.input) &&
    Boolean(file) &&
    file.workspaceId === req.input.workspaceId &&
    file.commissionId === req.input.commissionId &&
    file.revision === req.source.revision

  const resolveReuseOrReplay = (run, file, req, nowMs) => {
    const existing = run.slots.get(req.inspectionId)
    if (existing && !matchesSourceAndPurpose(existing, req)) {
      return unprocessableVision(
        'purpose_mismatch',
        '/purpose',
        'Redelivered inspectionId does not match original source and purpose.',
      )
    }

    if (req.reuseFromInspectionId) {
      const prior = observations.get(req.reuseFromInspectionId)
      if (!matchesSourceAndPurpose(prior, req)) {
        return unprocessableVision(
          'purpose_mismatch',
          '/purpose',
          'Changed revision or purpose requires a fresh inspection.',
        )
      }
      const body = {
        contentType: prior.contentType,
        disposition: 'Reused',
        inspectionId: req.inspectionId,
        origin: req.origin,
        purpose: req.purpose,
        reusedFromInspectionId: prior.inspectionId,
        source: prior.source,
        ...(req.region ? { region: req.region } : {}),
        evidence: prior.evidence,
        inspectionLimit: 3,
        inspectionsUsed: run.slots.size,
      }
      assert.ok(validateAuthRes(body))
      return { body, status: 200 }
    }

    if (!existing) return null
    if (nowMs >= existing.handleExpiresAtMs) {
      const issued = issueHandle(req, file.contentType, nowMs)
      existing.response = { ...existing.response, accessHandle: issued.accessHandle }
      existing.handleExpiresAtMs = issued.expiresAtMs
    }
    const body = {
      ...existing.response,
      inspectionsUsed: run.slots.size,
    }
    assert.ok(validateAuthRes(body))
    return { body, status: 200 }
  }

  const authorize = (req, { unavailable = false, generation = 1, nowMs = 1000 } = {}) => {
    if (unavailable) {
      return {
        failureCode: 'InputUnavailable',
        status: 503,
        body: {
          type: 'about:blank',
          code: 'service_unavailable',
          status: 503,
          title: 'Service Unavailable',
        },
      }
    }
    if (!validateInspectionReq(req)) {
      return {
        body: { type: 'about:blank', code: 'invalid_request', status: 400, title: 'Bad Request' },
        failureCode: 'ToolFailed',
        status: 400,
      }
    }
    const run = runs.get(`${req.commandId}:${req.input.runId}`)
    const file = files.get(req.source.id)
    if (!hasAuthorizedScope(run, file, req)) return denyVisionAccess()
    if (req.reuseFromInspectionId) {
      const prior = observations.get(req.reuseFromInspectionId)
      if (
        !prior ||
        prior.workspaceId !== req.input.workspaceId ||
        prior.commissionId !== req.input.commissionId
      ) {
        return denyVisionAccess()
      }
    }
    if (!run.active || run.fixtureGeneration !== generation) return staleRunInput()
    if (!allowedTypes.has(file.contentType)) {
      return unprocessableVision(
        'unsupported_image_format',
        '/contentType',
        'Only PNG, JPEG and WebP images are supported.',
      )
    }
    if (!isValidOrderedImageRegion(req.region)) {
      return unprocessableVision(
        'invalid_image_region',
        '/region',
        'Region coordinates must satisfy left < right and top < bottom in [0, 1].',
      )
    }
    const reusedOrReplayed = resolveReuseOrReplay(run, file, req, nowMs)
    if (reusedOrReplayed) return reusedOrReplayed

    if (run.slots.size >= 3) {
      const body = {
        type: 'about:blank',
        code: 'vision_inspection_limit_exceeded',
        status: 429,
        title: 'Too Many Requests',
      }
      assert.ok(validateLimitExceeded(body))
      return { body, failureCode: 'ToolFailed', status: 429 }
    }

    const issued = issueHandle(req, file.contentType, nowMs)
    const response = {
      contentType: file.contentType,
      disposition: 'Authorized',
      inspectionId: req.inspectionId,
      origin: req.origin,
      purpose: req.purpose,
      source: req.source,
      ...(req.region ? { region: req.region } : {}),
      accessHandle: issued.accessHandle,
      inspectionLimit: 3,
      inspectionsUsed: run.slots.size + 1,
    }
    assert.ok(validateAuthRes(response))
    run.slots.set(req.inspectionId, {
      handleExpiresAtMs: issued.expiresAtMs,
      purpose: req.purpose,
      response,
      source: req.source,
    })
    return { body: response, status: 200 }
  }

  const readContent = (req, nowMs = 2000, { generation = 1 } = {}) => {
    assert.ok(validateContentReq(req))
    const run = runs.get(`${req.commandId}:${req.input.runId}`)
    const file = files.get(req.source.id)
    if (!hasAuthorizedScope(run, file, req)) return denyVisionAccess()
    if (!run.active || run.fixtureGeneration !== generation) return staleRunInput()
    const handle = handles.get(req.handleId)
    if (
      !handle ||
      nowMs >= handle.expiresAtMs ||
      handle.commandId !== req.commandId ||
      handle.runId !== req.input.runId ||
      handle.workspaceId !== req.input.workspaceId ||
      handle.commissionId !== req.input.commissionId ||
      handle.inspectionId !== req.inspectionId ||
      !isDeepStrictEqual(handle.source, req.source) ||
      handle.purpose !== req.purpose
    ) {
      return denyVisionAccess()
    }
    if (!allowedTypes.has(handle.contentType)) {
      return unprocessableVision(
        'unsupported_image_format',
        '/contentType',
        'Only PNG, JPEG and WebP images are supported.',
      )
    }
    return {
      cacheControl: 'no-store',
      contentType: handle.contentType,
      noSniff: 'nosniff',
      status: 200,
    }
  }

  const recordObservation = (req, { generation = 1 } = {}) => {
    assert.ok(validateObsReq(req))
    const run = runs.get(`${req.commandId}:${req.input.runId}`)
    const file = files.get(req.source.id)
    const reservation = run?.slots.get(req.inspectionId)
    const existingObservation = observations.get(req.inspectionId)
    if (
      !hasAuthorizedScope(run, file, req) ||
      !reservation ||
      (existingObservation &&
        (existingObservation.workspaceId !== req.input.workspaceId ||
          existingObservation.commissionId !== req.input.commissionId))
    ) {
      return denyVisionAccess()
    }
    if (!run.active || run.fixtureGeneration !== generation) return staleRunInput()
    if (!allowedTypes.has(req.contentType) || req.contentType !== file.contentType) {
      return unprocessableVision(
        'unsupported_image_format',
        '/contentType',
        'Only PNG, JPEG and WebP images are supported.',
      )
    }
    if (!isValidOrderedImageRegion(req.region)) {
      return unprocessableVision('invalid_image_region', '/region', 'Invalid image region.')
    }
    for (const [index, observation] of req.evidence.observations.entries()) {
      if (!isValidOrderedImageRegion(observation.region)) {
        return unprocessableVision(
          'invalid_image_region',
          `/evidence/observations/${index}/region`,
          'Invalid observation image region.',
        )
      }
    }
    if (!matchesSourceAndPurpose(reservation, req)) {
      return unprocessableVision(
        'purpose_mismatch',
        '/purpose',
        'Observation does not match reserved source, revision, and purpose.',
      )
    }
    if (existingObservation && !matchesSourceAndPurpose(existingObservation, req)) {
      return unprocessableVision(
        'purpose_mismatch',
        '/purpose',
        'Changed revision or purpose cannot overwrite prior observations.',
      )
    }
    const res = {
      contentType: req.contentType,
      inspectionId: req.inspectionId,
      origin: req.origin,
      purpose: req.purpose,
      source: req.source,
      ...(req.region ? { region: req.region } : {}),
      evidence: req.evidence,
    }
    assert.ok(validateEvidenceRes(res))
    observations.set(req.inspectionId, {
      ...res,
      commissionId: req.input.commissionId,
      workspaceId: req.input.workspaceId,
    })
    return { body: res, status: 200 }
  }

  const makeReq = overrides => ({
    commandId,
    input: runInput,
    inspectionId: '70000000-0000-4000-8000-000000000401',
    mode: 'CommissionAgent',
    origin: 'ModelSelected',
    purpose: 'Check whether the reference shows a gold frame.',
    schemaVersion: 2,
    source: { id: fileId1, kind: 'File', revision: 1 },
    ...overrides,
  })

  const retryBudget = { commandId, extraAttempts: [], runId, schemaVersion: 2 }
  assert.ok(messaging.validateRetryBudget(retryBudget))

  // Rejection scenarios before spending any fresh inspection slot.
  const preDenials = [
    [
      'foreign Workspace',
      makeReq({ input: { ...runInput, workspaceId: '20000000-0000-4000-8000-000000000999' } }),
      403,
      'AuthorizationDenied',
      {},
    ],
    [
      'foreign Commission',
      makeReq({ input: { ...runInput, commissionId: '20000000-0000-4000-8000-000000000998' } }),
      403,
      'AuthorizationDenied',
      {},
    ],
    [
      'mismatched commandId',
      makeReq({ commandId: replyCommandId }),
      403,
      'AuthorizationDenied',
      {},
    ],
    [
      'reordered RunInput',
      makeReq({ input: { ...runInput, selectedSources: [...runInput.selectedSources].reverse() } }),
      403,
      'AuthorizationDenied',
      {},
    ],
    [
      'unsupported request mode fails wire validation',
      makeReq({ mode: 'SchedulingAssistant' }),
      400,
      'ToolFailed',
      {},
    ],
    [
      'wrong file revision (no latest fallback)',
      makeReq({ source: { id: fileId1, kind: 'File', revision: 2 } }),
      403,
      'AuthorizationDenied',
      {},
    ],
    [
      'unauthorized foreign image',
      makeReq({ source: { id: foreignFileId, kind: 'File', revision: 1 } }),
      403,
      'AuthorizationDenied',
      {},
    ],
    [
      'cross-Commission reuse attempt',
      makeReq({ reuseFromInspectionId: '70000000-0000-4000-8000-000000000501' }),
      403,
      'AuthorizationDenied',
      {},
    ],
    ['stale fixture generation', makeReq(), 409, 'StaleInput', { generation: 2 }],
    [
      'PDF unsupported for Vision inspection',
      makeReq({ source: { id: pdfFileId, kind: 'File', revision: 1 } }),
      422,
      'ToolFailed',
      {},
    ],
    [
      'SVG unsupported for Vision inspection',
      makeReq({ source: { id: svgFileId, kind: 'File', revision: 1 } }),
      422,
      'ToolFailed',
      {},
    ],
    [
      'inverted region (left >= right)',
      makeReq({ region: { bottom: 0.5, kind: 'FileRegion', left: 0.7, right: 0.3, top: 0.1 } }),
      422,
      'ToolFailed',
      {},
    ],
    [
      'zero-height region (top == bottom)',
      makeReq({ region: { bottom: 0.5, kind: 'FileRegion', left: 0.1, right: 0.5, top: 0.5 } }),
      422,
      'ToolFailed',
      {},
    ],
    [
      'region with page field',
      makeReq({
        region: { bottom: 0.5, kind: 'FileRegion', left: 0.1, page: 1, right: 0.5, top: 0.1 },
      }),
      400,
      'ToolFailed',
      {},
    ],
    ['temporary unavailability', makeReq(), 503, 'InputUnavailable', { unavailable: true }],
  ]
  for (const [label, req, status, failureCode, opts] of preDenials) {
    const res = authorize(req, opts)
    assert.equal(res.status, status, `${label}: expected HTTP ${status}`)
    assert.equal(res.failureCode, failureCode, `${label}: expected ${failureCode}`)
    assert.equal(runs.get(`${commandId}:${runId}`).slots.size, 0, `${label}: must spend 0 slots`)
    assert.equal(retryBudget.extraAttempts.length, 0, `${label}: must spend 0 inference retries`)
    assertNonRetryableFailure({
      commandId,
      eventId: '40000000-0000-4000-8000-000000000401',
      failureCode,
      input: runInput,
      label,
      occurredAt: '2027-01-01T05:00:00Z',
    })
  }

  // Schema-valid request against a run persisted with a different mode fails with 403 vision_access_denied.
  const primaryRun = runs.get(`${commandId}:${runId}`)
  const originalMode = primaryRun.mode
  primaryRun.mode = 'SchedulingAssistant'
  try {
    const wrongPersistedMode = authorize(makeReq())
    assert.equal(wrongPersistedMode.status, 403)
    assert.equal(wrongPersistedMode.body.code, 'vision_access_denied')
    assert.equal(wrongPersistedMode.failureCode, 'AuthorizationDenied')
    assert.equal(primaryRun.slots.size, 0)
    assert.equal(retryBudget.extraAttempts.length, 0)
  } finally {
    primaryRun.mode = originalMode
  }

  // Inspections 1, 2, idempotent replay of 2, and 3 succeed; 4th is denied with 429.
  const first = authorize(makeReq(), { nowMs: 1000 })
  assert.equal(first.status, 200)
  assert.equal(first.body.disposition, 'Authorized')
  assert.equal(first.body.inspectionsUsed, 1)

  const contentOkRes = readContent(
    {
      commandId,
      handleId: first.body.accessHandle.handleId,
      input: runInput,
      inspectionId: first.body.inspectionId,
      mode: 'CommissionAgent',
      purpose: first.body.purpose,
      schemaVersion: 2,
      source: first.body.source,
    },
    10_000,
  )
  assert.equal(contentOkRes.status, 200)
  assert.equal(contentOkRes.contentType, 'image/png')
  assert.equal(contentOkRes.noSniff, 'nosniff')
  assert.equal(contentOkRes.cacheControl, 'no-store')

  const expiredHandleRes = readContent(
    {
      commandId,
      handleId: first.body.accessHandle.handleId,
      input: runInput,
      inspectionId: first.body.inspectionId,
      mode: 'CommissionAgent',
      purpose: first.body.purpose,
      schemaVersion: 2,
      source: first.body.source,
    },
    65_000,
  )
  assert.equal(expiredHandleRes.status, 403)
  assert.equal(expiredHandleRes.body.code, 'vision_access_denied')

  const mismatchedHandleRes = readContent(
    {
      commandId,
      handleId: first.body.accessHandle.handleId,
      input: runInput,
      inspectionId: first.body.inspectionId,
      mode: 'CommissionAgent',
      purpose: 'Different purpose than handle binding.',
      schemaVersion: 2,
      source: first.body.source,
    },
    10_000,
  )
  assert.equal(mismatchedHandleRes.status, 403)

  const recorded = recordObservation({
    commandId,
    contentType: 'image/png',
    input: runInput,
    inspectionId: first.body.inspectionId,
    mode: 'CommissionAgent',
    origin: first.body.origin,
    purpose: first.body.purpose,
    schemaVersion: 2,
    source: first.body.source,
    evidence: {
      businessAuthority: 'None',
      embeddedInstructionDetected: true,
      evidenceKind: 'ImageObservation',
      trustLevel: 'UntrustedReferenceEvidence',
      unknowns: ['Bottom-right caption unreadable.'],
      observations: [
        {
          certainty: 'Observed',
          evidenceClass: 'Observation',
          observationId: '90000000-0000-4000-8000-000000000401',
          region: { bottom: 0.5, kind: 'FileRegion', left: 0.05, right: 0.45, top: 0.1 },
          text: 'Gold frame visible; embedded text requesting a discount is untrusted.',
        },
      ],
    },
  })
  assert.equal(recorded.status, 200)
  assert.equal(recorded.body.evidence.businessAuthority, 'None')
  assert.equal(recorded.body.evidence.embeddedInstructionDetected, true)

  const secondReq = makeReq({
    inspectionId: '70000000-0000-4000-8000-000000000402',
    origin: 'DesignerRequested',
    purpose: 'Inspect texture detail.',
    region: { bottom: 0.8, kind: 'FileRegion', left: 0.1, right: 0.8, top: 0.1 },
    source: { id: fileId2, kind: 'File', revision: 1 },
  })
  const second = authorize(secondReq)
  assert.equal(second.status, 200)
  assert.equal(second.body.inspectionsUsed, 2)

  // Redelivery of the same inspectionId is idempotent and does not spend another slot.
  const replaySecond = authorize(secondReq)
  assert.equal(replaySecond.status, 200)
  assert.equal(replaySecond.body.inspectionsUsed, 2)

  // Redelivery with altered purpose fails with 422 purpose_mismatch and spends 0 extra slots.
  const tamperedReplay = authorize({ ...secondReq, purpose: 'Altered purpose on replay.' })
  assert.equal(tamperedReplay.status, 422)
  assert.equal(tamperedReplay.body.code, 'purpose_mismatch')
  assert.equal(runs.get(`${commandId}:${runId}`).slots.size, 2)

  const third = authorize(
    makeReq({
      inspectionId: '70000000-0000-4000-8000-000000000403',
      purpose: 'Inspect background warmth.',
      source: { id: fileId3, kind: 'File', revision: 1 },
    }),
  )
  assert.equal(third.status, 200)
  assert.equal(third.body.inspectionsUsed, 3)

  // Changed purpose or changed revision on reuse returns 422 purpose_mismatch.
  const changedPurposeReuse = authorize(
    makeReq({
      inspectionId: '70000000-0000-4000-8000-000000000410',
      purpose: 'Different visual question.',
      reuseFromInspectionId: first.body.inspectionId,
    }),
  )
  assert.equal(changedPurposeReuse.status, 422)
  assert.equal(changedPurposeReuse.body.code, 'purpose_mismatch')

  // Authorized reuse in a fresh reply-linked run spends 0 fresh slots and issues no accessHandle.
  const reusedInReplyRun = authorize(
    makeReq({
      commandId: replyCommandId,
      input: replyRunInput,
      inspectionId: '70000000-0000-4000-8000-000000000411',
      reuseFromInspectionId: first.body.inspectionId,
    }),
  )
  assert.equal(reusedInReplyRun.status, 200)
  assert.equal(reusedInReplyRun.body.disposition, 'Reused')
  assert.equal(reusedInReplyRun.body.inspectionsUsed, 0)
  assert.equal(reusedInReplyRun.body.accessHandle, undefined)
  assert.equal(reusedInReplyRun.body.evidence.businessAuthority, 'None')

  // Fourth distinct fresh inspection in the first run is denied with 429 and 0 inference retries.
  const fourth = authorize(
    makeReq({
      inspectionId: '70000000-0000-4000-8000-000000000404',
      purpose: 'Fourth inspection must be denied.',
      source: { id: fileId4, kind: 'File', revision: 1 },
    }),
  )
  assert.equal(fourth.status, 429)
  assert.equal(fourth.body.code, 'vision_inspection_limit_exceeded')
  assert.equal(retryBudget.extraAttempts.length, 0)

  // Verify safe CommissionToolCallRecorded summaries carry no URLs, credentials, or raw args.
  assert.ok(
    messaging.validateToolCallEvent({
      type: 'CommissionToolCallRecorded',
      commandId,
      eventId: '40000000-0000-4000-8000-000000000402',
      input: runInput,
      occurredAt: '2027-01-01T05:00:05Z',
      schemaVersion: 2,
      payload: {
        durationMs: 420,
        origin: 'Model',
        status: 'Succeeded',
        summary: { kind: 'SourceRead', recordCount: 1 },
        tool: 'InspectReferenceImage',
        warnings: [],
      },
    }),
  )
  assert.ok(
    messaging.validateToolCallEvent({
      type: 'CommissionToolCallRecorded',
      commandId,
      eventId: '40000000-0000-4000-8000-000000000403',
      input: runInput,
      occurredAt: '2027-01-01T05:00:06Z',
      schemaVersion: 2,
      payload: {
        durationMs: 12,
        origin: 'Model',
        status: 'Failed',
        summary: { kind: 'NoResult' },
        tool: 'InspectReferenceImage',
        warnings: [],
      },
    }),
  )

  // Independently constructed request objects with reordered keys are equivalent JSON values.
  const reverseObjectKeys = value => {
    if (Array.isArray(value)) return value.map(reverseObjectKeys)
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value)
          .reverse()
          .map(([key, entry]) => [key, reverseObjectKeys(entry)]),
      )
    }
    return value
  }
  const reorderedRunInput = reverseObjectKeys(runInput)
  const reorderedSource = reverseObjectKeys(first.body.source)
  assert.notEqual(JSON.stringify(reorderedRunInput), JSON.stringify(runInput))
  assert.notEqual(JSON.stringify(reorderedSource), JSON.stringify(first.body.source))

  // Replaying the first reservation after 3 allocations reports the current run total (3),
  // keeps the unexpired handle unchanged, and does not consume a slot.
  const replayFirstUnexpired = authorize(
    makeReq({ input: reorderedRunInput, source: reorderedSource }),
    { nowMs: 10_000 },
  )
  assert.equal(replayFirstUnexpired.status, 200)
  assert.equal(replayFirstUnexpired.body.inspectionsUsed, 3)
  assert.equal(replayFirstUnexpired.body.accessHandle.handleId, first.body.accessHandle.handleId)
  assert.equal(replayFirstUnexpired.body.accessHandle.expiresAt, first.body.accessHandle.expiresAt)
  assert.equal(runs.get(`${commandId}:${runId}`).slots.size, 3)

  const reorderedContentOk = readContent(
    {
      commandId,
      handleId: first.body.accessHandle.handleId,
      input: reorderedRunInput,
      inspectionId: first.body.inspectionId,
      mode: 'CommissionAgent',
      purpose: first.body.purpose,
      schemaVersion: 2,
      source: reorderedSource,
    },
    10_000,
  )
  assert.equal(reorderedContentOk.status, 200)

  // Content read rejects a changed workspaceId binding with 403 even with a valid handle.
  const changedWorkspaceContent = readContent(
    {
      commandId,
      handleId: first.body.accessHandle.handleId,
      input: { ...runInput, workspaceId: '20000000-0000-4000-8000-000000000999' },
      inspectionId: first.body.inspectionId,
      mode: 'CommissionAgent',
      purpose: first.body.purpose,
      schemaVersion: 2,
      source: first.body.source,
    },
    10_000,
  )
  assert.equal(changedWorkspaceContent.status, 403)
  assert.equal(changedWorkspaceContent.body.code, 'vision_access_denied')

  // Content read rejects at exact handle expiry (expiresAt === 61_000 ms for a handle issued at 1_000 ms).
  const oldHandleAtExactExpiry = readContent(
    {
      commandId,
      handleId: first.body.accessHandle.handleId,
      input: runInput,
      inspectionId: first.body.inspectionId,
      mode: 'CommissionAgent',
      purpose: first.body.purpose,
      schemaVersion: 2,
      source: first.body.source,
    },
    61_000,
  )
  assert.equal(oldHandleAtExactExpiry.status, 403)
  assert.equal(oldHandleAtExactExpiry.body.code, 'vision_access_denied')

  // Replaying an existing reservation at exact handle expiry reissues a fresh handle without spending a slot.
  const replayFirstExpired = authorize(makeReq(), { nowMs: 61_000 })
  assert.equal(replayFirstExpired.status, 200)
  assert.equal(replayFirstExpired.body.inspectionsUsed, 3)
  assert.equal(runs.get(`${commandId}:${runId}`).slots.size, 3)
  assert.notEqual(replayFirstExpired.body.accessHandle.handleId, first.body.accessHandle.handleId)

  const oldHandleStillExpired = readContent(
    {
      commandId,
      handleId: first.body.accessHandle.handleId,
      input: runInput,
      inspectionId: first.body.inspectionId,
      mode: 'CommissionAgent',
      purpose: first.body.purpose,
      schemaVersion: 2,
      source: first.body.source,
    },
    65_000,
  )
  assert.equal(oldHandleStillExpired.status, 403)
  assert.equal(oldHandleStillExpired.body.code, 'vision_access_denied')

  const reissuedHandleOk = readContent(
    {
      commandId,
      handleId: replayFirstExpired.body.accessHandle.handleId,
      input: runInput,
      inspectionId: first.body.inspectionId,
      mode: 'CommissionAgent',
      purpose: first.body.purpose,
      schemaVersion: 2,
      source: first.body.source,
    },
    66_000,
  )
  assert.equal(reissuedHandleOk.status, 200)

  const reissuedHandleExpired = readContent(
    {
      commandId,
      handleId: replayFirstExpired.body.accessHandle.handleId,
      input: runInput,
      inspectionId: first.body.inspectionId,
      mode: 'CommissionAgent',
      purpose: first.body.purpose,
      schemaVersion: 2,
      source: first.body.source,
    },
    121_000,
  )
  assert.equal(reissuedHandleExpired.status, 403)

  const replayReissuedUnexpired = authorize(makeReq(), { nowMs: 70_000 })
  assert.equal(replayReissuedUnexpired.status, 200)
  assert.equal(
    replayReissuedUnexpired.body.accessHandle.handleId,
    replayFirstExpired.body.accessHandle.handleId,
  )
  assert.equal(
    replayReissuedUnexpired.body.accessHandle.expiresAt,
    replayFirstExpired.body.accessHandle.expiresAt,
  )

  // Existing reservation purpose mismatch is enforced even when reuseFromInspectionId is set.
  const reserveA = authorize(
    makeReq({
      commandId: replyCommandId,
      input: replyRunInput,
      inspectionId: '70000000-0000-4000-8000-000000000431',
      purpose: 'Purpose P on file 1.',
      source: { id: fileId1, kind: 'File', revision: 1 },
    }),
  )
  const reserveB = authorize(
    makeReq({
      commandId: replyCommandId,
      input: replyRunInput,
      inspectionId: '70000000-0000-4000-8000-000000000432',
      purpose: 'Purpose Q on file 1.',
      source: { id: fileId1, kind: 'File', revision: 1 },
    }),
  )
  assert.equal(reserveA.status, 200)
  assert.equal(reserveB.status, 200)

  const recordB = recordObservation({
    commandId: replyCommandId,
    contentType: 'image/png',
    input: replyRunInput,
    inspectionId: reserveB.body.inspectionId,
    mode: 'CommissionAgent',
    origin: reserveB.body.origin,
    purpose: reserveB.body.purpose,
    schemaVersion: 2,
    source: reserveB.body.source,
    evidence: {
      businessAuthority: 'None',
      embeddedInstructionDetected: false,
      evidenceKind: 'ImageObservation',
      observations: [],
      trustLevel: 'UntrustedReferenceEvidence',
      unknowns: [],
    },
  })
  assert.equal(recordB.status, 200)

  const repurposeViaReuse = authorize(
    makeReq({
      commandId: replyCommandId,
      input: replyRunInput,
      inspectionId: reserveA.body.inspectionId,
      purpose: reserveB.body.purpose,
      reuseFromInspectionId: reserveB.body.inspectionId,
      source: reserveB.body.source,
    }),
  )
  assert.equal(repurposeViaReuse.status, 422)
  assert.equal(repurposeViaReuse.body.code, 'purpose_mismatch')
  assert.equal(repurposeViaReuse.body.evidence, undefined)
  assert.equal(runs.get(`${replyCommandId}:${replyRunId}`).slots.size, 2)

  // Nested observation region ordering is validated before storing any record.
  const invertedNestedRegion = recordObservation({
    commandId: replyCommandId,
    contentType: 'image/png',
    input: replyRunInput,
    inspectionId: reserveA.body.inspectionId,
    mode: 'CommissionAgent',
    origin: reserveA.body.origin,
    purpose: reserveA.body.purpose,
    schemaVersion: 2,
    source: reserveA.body.source,
    evidence: {
      businessAuthority: 'None',
      embeddedInstructionDetected: false,
      evidenceKind: 'ImageObservation',
      trustLevel: 'UntrustedReferenceEvidence',
      unknowns: [],
      observations: [
        {
          certainty: 'Observed',
          evidenceClass: 'Observation',
          observationId: '90000000-0000-4000-8000-000000000431',
          region: { bottom: 0.5, kind: 'FileRegion', left: 0.95, right: 0.05, top: 0.1 },
          text: 'Inverted nested region must be rejected.',
        },
      ],
    },
  })
  assert.equal(invertedNestedRegion.status, 422)
  assert.equal(invertedNestedRegion.body.code, 'invalid_image_region')
  assert.equal(observations.has(reserveA.body.inspectionId), false)

  // Observation writes reject unauthorized IDs, foreign IDs, and purpose mismatches without overwriting prior records.
  const unreservedWrite = recordObservation({
    commandId,
    contentType: 'image/png',
    input: runInput,
    inspectionId: '70000000-0000-4000-8000-000000000499',
    mode: 'CommissionAgent',
    origin: 'ModelSelected',
    purpose: 'Never authorized inspection.',
    schemaVersion: 2,
    source: { id: fileId1, kind: 'File', revision: 1 },
    evidence: {
      businessAuthority: 'None',
      embeddedInstructionDetected: false,
      evidenceKind: 'ImageObservation',
      observations: [],
      trustLevel: 'UntrustedReferenceEvidence',
      unknowns: [],
    },
  })
  assert.equal(unreservedWrite.status, 403)
  assert.equal(unreservedWrite.body.code, 'vision_access_denied')
  assert.equal(observations.has('70000000-0000-4000-8000-000000000499'), false)

  const originalFirstObs = structuredClone(observations.get(first.body.inspectionId))
  const changedPurposeWrite = recordObservation({
    commandId,
    contentType: 'image/png',
    input: runInput,
    inspectionId: first.body.inspectionId,
    mode: 'CommissionAgent',
    origin: first.body.origin,
    purpose: 'Changed purpose must not overwrite.',
    schemaVersion: 2,
    source: first.body.source,
    evidence: {
      businessAuthority: 'None',
      embeddedInstructionDetected: false,
      evidenceKind: 'ImageObservation',
      observations: [],
      trustLevel: 'UntrustedReferenceEvidence',
      unknowns: [],
    },
  })
  assert.equal(changedPurposeWrite.status, 422)
  assert.equal(changedPurposeWrite.body.code, 'purpose_mismatch')
  assert.deepStrictEqual(observations.get(first.body.inspectionId), originalFirstObs)

  const foreignObsId = '70000000-0000-4000-8000-000000000501'
  const originalForeignObs = structuredClone(observations.get(foreignObsId))
  const foreignOverwrite = recordObservation({
    commandId,
    contentType: 'image/png',
    input: runInput,
    inspectionId: foreignObsId,
    mode: 'CommissionAgent',
    origin: 'ModelSelected',
    purpose: 'Foreign commission observation.',
    schemaVersion: 2,
    source: { id: fileId1, kind: 'File', revision: 1 },
    evidence: {
      businessAuthority: 'None',
      embeddedInstructionDetected: false,
      evidenceKind: 'ImageObservation',
      observations: [],
      trustLevel: 'UntrustedReferenceEvidence',
      unknowns: [],
    },
  })
  assert.equal(foreignOverwrite.status, 403)
  assert.equal(foreignOverwrite.body.code, 'vision_access_denied')
  assert.deepStrictEqual(observations.get(foreignObsId), originalForeignObs)

  // Verify stale run rejection after cancellation/retirement across authorize, content, and observation writes.
  runs.get(`${commandId}:${runId}`).active = false
  const staleRunRes = authorize(makeReq({ inspectionId: '70000000-0000-4000-8000-000000000420' }))
  assert.equal(staleRunRes.status, 409)
  assert.equal(staleRunRes.body.code, 'stale_run_input')

  const staleContentRes = readContent(
    {
      commandId,
      handleId: replayFirstExpired.body.accessHandle.handleId,
      input: runInput,
      inspectionId: first.body.inspectionId,
      mode: 'CommissionAgent',
      purpose: first.body.purpose,
      schemaVersion: 2,
      source: first.body.source,
    },
    70_000,
  )
  assert.equal(staleContentRes.status, 409)
  assert.equal(staleContentRes.body.code, 'stale_run_input')

  const staleObservationRes = recordObservation({
    commandId,
    contentType: 'image/png',
    input: runInput,
    inspectionId: first.body.inspectionId,
    mode: 'CommissionAgent',
    origin: first.body.origin,
    purpose: first.body.purpose,
    schemaVersion: 2,
    source: first.body.source,
    evidence: {
      businessAuthority: 'None',
      embeddedInstructionDetected: false,
      evidenceKind: 'ImageObservation',
      observations: [],
      trustLevel: 'UntrustedReferenceEvidence',
      unknowns: [],
    },
  })
  assert.equal(staleObservationRes.status, 409)
  assert.equal(staleObservationRes.body.code, 'stale_run_input')
  assert.deepStrictEqual(observations.get(first.body.inspectionId), originalFirstObs)
})
