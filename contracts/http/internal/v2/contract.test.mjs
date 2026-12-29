import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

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
    validateRunInput: ajv.getSchema(
      'https://schemas.beresin.example/messaging/v2/common.schema.json#/$defs/RunInput',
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

    const nonRetryableEvent = {
      type: 'CommissionAnalysisFailed',
      commandId: scenario.request.commandId,
      eventId: '40000000-0000-4000-8000-000000000199',
      input: scenario.request.input,
      occurredAt: '2026-12-28T09:05:00+07:00',
      schemaVersion: 2,
      payload: {
        code: scenario.failureCode,
        retryable: false,
        safeMessage: SAFE_FAILURE_MESSAGES[scenario.failureCode],
      },
    }
    assert.equal(
      messaging.validateFailedEvent(nonRetryableEvent),
      true,
      `${scenario.name}: mapped failure code ${scenario.failureCode} must be non-retryable in messaging v2`,
    )
    assert.equal(
      messaging.validateFailedEvent({
        ...nonRetryableEvent,
        payload: { ...nonRetryableEvent.payload, retryable: true },
      }),
      false,
      `${scenario.name}: mapped failure code ${scenario.failureCode} cannot authorize inference retries`,
    )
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

    const nonRetryableEvent = {
      type: 'CommissionAnalysisFailed',
      commandId: baseRequest.commandId,
      eventId: '40000000-0000-4000-8000-000000000201',
      input: quoteInput,
      occurredAt: '2026-12-28T09:10:00+07:00',
      schemaVersion: 2,
      payload: {
        code: scenario.failureCode,
        retryable: false,
        safeMessage: SAFE_FAILURE_MESSAGES[scenario.failureCode],
      },
    }
    assert.equal(messaging.validateFailedEvent(nonRetryableEvent), true)
    assert.equal(
      messaging.validateFailedEvent({
        ...nonRetryableEvent,
        payload: { ...nonRetryableEvent.payload, retryable: true },
      }),
      false,
      `${scenario.name}: ${scenario.failureCode} must authorize zero inference retries`,
    )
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

    const nonRetryableEvent = {
      type: 'CommissionAnalysisFailed',
      commandId: scenario.request.commandId,
      eventId: '40000000-0000-4000-8000-000000000301',
      input: scenario.request.input,
      occurredAt: '2027-01-04T09:05:00+07:00',
      schemaVersion: 2,
      payload: {
        code: scenario.failureCode,
        retryable: false,
        safeMessage: SAFE_FAILURE_MESSAGES[scenario.failureCode],
      },
    }
    assert.equal(messaging.validateFailedEvent(nonRetryableEvent), true)
    assert.equal(
      messaging.validateFailedEvent({
        ...nonRetryableEvent,
        payload: { ...nonRetryableEvent.payload, retryable: true },
      }),
      false,
      `${scenario.name}: ${scenario.failureCode} must authorize zero inference retries`,
    )
  }
})
