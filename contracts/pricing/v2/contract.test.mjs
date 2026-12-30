import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import {
  evaluatePricing,
  indexCatalogOptions,
  problemResult,
  projectPublicBasis,
} from './reference-pricing.mjs'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER)

const readJson = (path, base = import.meta.url) =>
  JSON.parse(readFileSync(new URL(path, base), 'utf8'))

function loadBundledOpenApi(openapiPath) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        redocly,
        'bundle',
        '--config',
        'contracts/http/redocly.yaml',
        openapiPath,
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

function createBundleValidatorFactory(bundle, bundleId) {
  const ajv = new Ajv2020({ strict: false })
  addFormats(ajv)
  ajv.addSchema(bundle, bundleId)
  return name => {
    const validate = ajv.getSchema(`${bundleId}#/components/schemas/${name}`)
    assert.ok(validate, `Missing bundled schema ${bundleId}#${name}`)
    return validate
  }
}

const v2Bundle = loadBundledOpenApi('contracts/http/v2/openapi.yaml')
const internalBundle = loadBundledOpenApi('contracts/http/internal/v2/openapi.yaml')
const getV2Validator = createBundleValidatorFactory(v2Bundle, 'v2/openapi.json')
const getInternalValidator = createBundleValidatorFactory(
  internalBundle,
  'internal/v2/openapi.json',
)
const messagingSchemaDir = new URL('../../messaging/v2/schemas/', import.meta.url)
const messagingAjv = new Ajv2020({ allErrors: true, strict: true })
addFormats(messagingAjv)
const messagingSchemaFiles = globSync('*.schema.json', { cwd: fileURLToPath(messagingSchemaDir) })
for (const file of messagingSchemaFiles) {
  messagingAjv.addSchema(readJson(file, messagingSchemaDir), file)
}
for (const file of messagingSchemaFiles) messagingAjv.getSchema(file)
const citationSchemaUri =
  'https://schemas.beresin.example/messaging/v2/analysis-result.schema.json#/$defs/Citation'
const validateCitation = messagingAjv.getSchema(citationSchemaUri)
assert.ok(validateCitation, `Missing schema URI ${citationSchemaUri}`)

const conformance = readJson('./conformance-cases.json')
const freshReplyFixture = readJson('../../messaging/v2/fixtures/fresh-reply.json')

function assertValidV2(schemaName, value, label = schemaName) {
  const validate = getV2Validator(schemaName)
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`)
}

function assertValidInternal(schemaName, value, label = schemaName) {
  const validate = getInternalValidator(schemaName)
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`)
}

function resolveJsonPointer(target, pointer) {
  assert.ok(pointer.startsWith('/'), `JSON pointer must start with /: ${pointer}`)
  const segments = pointer
    .slice(1)
    .split('/')
    .map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'))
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

function findOperationById(bundle, operationId) {
  for (const [routePath, pathItem] of Object.entries(bundle.paths ?? {})) {
    if (pathItem.post?.operationId === operationId) {
      return { operation: pathItem.post, routePath }
    }
  }
  assert.fail(`Bundled OpenAPI must publish operationId ${operationId}`)
}

function assertNoStoreHeaders(bundle, operation, label) {
  for (const [status, rawResponse] of Object.entries(operation.responses ?? {})) {
    const resolved = resolveComponentRef(bundle, rawResponse)
    const cacheControl = resolveComponentRef(bundle, resolved.headers?.['Cache-Control'])
    assert.equal(cacheControl?.required, true, `${label} ${status}: Cache-Control required`)
    assert.equal(cacheControl?.schema?.const, 'no-store', `${label} ${status}: no-store required`)
  }
}

function evaluateInternalQuoteRequest({
  auth = 'valid',
  basis,
  calculationId,
  currentCatalogRevision,
  invocation,
  persistedModeOverride,
  queueMetadataOverride,
  request,
  runActive = true,
  serviceUnavailable = false,
}) {
  if (serviceUnavailable) return problemResult(503, 'service_unavailable')
  if (auth !== 'valid') return problemResult(401, 'worker_authentication_required')
  if (!getInternalValidator('InternalQuoteCalculationRequest')(request)) {
    return problemResult(400, 'invalid_request')
  }
  const meta = { ...invocation.queueMetadata, ...(queueMetadataOverride ?? {}) }
  const mode = persistedModeOverride ?? meta.persistedMode
  const committed = invocation.command
  const bindingMatches =
    request.commandId === committed.commandId &&
    mode === 'CommissionAgent' &&
    isDeepStrictEqual(request.input, committed.input)
  if (!bindingMatches) return problemResult(403, 'pricing_access_denied')
  const envMatches =
    meta.deployment === conformance.activeEnvironment.deployment &&
    meta.fixtureGeneration === conformance.activeEnvironment.fixtureGeneration
  if (!runActive || !envMatches) return problemResult(409, 'stale_run_input')

  return evaluatePricing({
    basis,
    boundServiceRevision: committed.input.serviceRevision,
    calculationId,
    commissionId: committed.input.commissionId,
    currentCatalogRevision,
    path: 'internal_quote',
    request: {
      answers: request.answers,
      intendedUse: request.intendedUse,
      selections: request.selections,
      serviceId: committed.input.serviceId,
      serviceRevision: committed.input.serviceRevision,
    },
  })
}

function buildInternalRequest(invocation, answers, selections, extra = {}) {
  return {
    answers: structuredClone(answers),
    commandId: invocation.command.commandId,
    input: structuredClone(invocation.command.input),
    mode: 'CommissionAgent',
    schemaVersion: 2,
    selections: structuredClone(selections),
    ...extra,
  }
}

test('OpenAPI v2 publishes public and authorized pricing operations with no-store headers and security', () => {
  const pub = findOperationById(v2Bundle, 'calculatePublicEstimate')
  const auth = findOperationById(v2Bundle, 'calculateAuthorizedQuote')

  assert.equal(pub.routePath, '/public/designers/{designerSlug}/services/{serviceSlug}/estimate')
  assert.equal(auth.routePath, '/workspace/commissions/{commissionId}/quote-calculations')

  assertNoStoreHeaders(v2Bundle, pub.operation, 'calculatePublicEstimate')
  assertNoStoreHeaders(v2Bundle, auth.operation, 'calculateAuthorizedQuote')
  assert.deepEqual(pub.operation.security, [])
  assert.deepEqual(auth.operation.security, [{ accountSession: [] }])
})

test('public basis projection omits quote_only options, quote_only groups, agentGuidance, and effectivePolicyRef', () => {
  const sourceCatalog = conformance.publicBasisProjection.sourceCatalog
  const source = conformance.catalog[sourceCatalog]
  assertValidV2('AuthorizedServicePricingBasis', source, `${sourceCatalog} authorized basis`)

  const projected = projectPublicBasis(source)
  assertValidV2('PublicServicePricingBasis', projected, `${sourceCatalog} public basis`)
  assert.deepEqual(projected, conformance.publicBasisProjection.expectedPublicBasis)
  assert.equal('agentGuidance' in projected, false)
  assert.equal('effectivePolicyRef' in projected, false)

  const groupIds = new Set(projected.addOnGroups.map(group => group.groupId))
  const optionIds = new Set(
    projected.addOnGroups.flatMap(group => group.options.map(o => o.addOnId)),
  )
  for (const id of conformance.publicBasisProjection.omittedGroupIds) {
    assert.equal(groupIds.has(id), false, `Public basis must omit quote_only group ${id}`)
  }
  for (const id of conformance.publicBasisProjection.omittedOptionIds) {
    assert.equal(optionIds.has(id), false, `Public basis must omit quote_only option ${id}`)
  }
})

test('public estimates ignore required quote_only groups while authorized Quotes enforce them', () => {
  const basis = structuredClone(conformance.catalog.serviceRev3)
  basis.addOnGroups[2].required = true
  assertValidV2('AuthorizedServicePricingBasis', basis, 'required quote_only group basis')

  const standardAnswer = conformance.orderInvariance.answers
  const pubRequest = {
    answers: standardAnswer,
    selections: [],
    serviceRevision: basis.serviceRevision,
  }
  assertValidV2('PublicEstimateRequest', pubRequest, 'public request with required quote_only')
  const pubOut = evaluatePricing({
    basis,
    currentCatalogRevision: basis.serviceRevision,
    path: 'public_estimate',
    request: pubRequest,
  })
  assert.equal(pubOut.ok, true)
  assert.equal(pubOut.status, 200)
  assert.equal(pubOut.result.totalAmount.amount, 500000)
  assert.equal(pubOut.result.addOnLines.length, 1)
  assertValidV2('PublicEstimateResult', pubOut.result, 'public result with required quote_only')

  const missingPrivate = evaluatePricing({
    basis,
    boundServiceRevision: basis.serviceRevision,
    calculationId: '60000000-0000-4000-8000-000000000391',
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: basis.serviceRevision,
    path: 'authorized_quote',
    request: {
      answers: standardAnswer,
      customItems: [],
      selections: [],
      serviceId: basis.serviceId,
      serviceRevision: basis.serviceRevision,
    },
  })
  assert.equal(missingPrivate.ok, false)
  assert.equal(missingPrivate.status, 422)
  assert.equal(missingPrivate.problem.code, 'missing_required_addon_group')

  const withPrivate = evaluatePricing({
    basis,
    boundServiceRevision: basis.serviceRevision,
    calculationId: '60000000-0000-4000-8000-000000000392',
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: basis.serviceRevision,
    path: 'authorized_quote',
    request: {
      answers: standardAnswer,
      customItems: [],
      selections: [{ addOnId: conformance.ids.quoteOnlyOptionId, quantity: 1 }],
      serviceId: basis.serviceId,
      serviceRevision: basis.serviceRevision,
    },
  })
  assert.equal(withPrivate.ok, true)
  assert.equal(withPrivate.status, 200)
  assert.equal(withPrivate.result.totalAmount.amount, 700000)
  assertValidV2(
    'AuthorizedQuoteCalculationResult',
    withPrivate.result,
    'authorized result with required quote_only',
  )
})

test('intermediate percentage product and rounding numerator overflows fail even when resolved unit stays safe', () => {
  const cases = [
    {
      id: 'overflow_intermediate_product',
      expectProductOverflow: true,
    },
    {
      id: 'overflow_rounding_numerator',
      expectProductOverflow: false,
    },
  ]
  for (const spec of cases) {
    const item = conformance.domainRejections.find(entry => entry.id === spec.id)
    assert.ok(item, `Missing domainRejection ${spec.id}`)
    const basis = conformance.catalog[item.catalog]
    assertValidV2('AuthorizedServicePricingBasis', basis, `${spec.id} catalog`)
    assertValidV2('PublicEstimateRequest', item.request, `${spec.id} request`)

    const option = basis.addOnGroups[0].options[0]
    const productBig = BigInt(basis.basePrice.amount) * BigInt(option.unitRule.basisPoints)
    const numeratorBig = productBig + 5000n
    const resolvedUnitBig = numeratorBig / 10000n
    assert.equal(productBig > MAX_SAFE, spec.expectProductOverflow, `${spec.id} product bound`)
    assert.equal(numeratorBig > MAX_SAFE, true, `${spec.id} numerator must exceed MAX_SAFE`)
    assert.equal(resolvedUnitBig <= MAX_SAFE, true, `${spec.id} resolved unit must stay safe`)

    const out = evaluatePricing({
      basis,
      currentCatalogRevision: basis.serviceRevision,
      path: item.path,
      request: item.request,
    })
    assert.equal(out.ok, false)
    assert.equal(out.status, 422)
    assert.equal(out.problem.code, 'pricing_calculation_overflow')
  }
})

function assertConformingResult(result, expected) {
  assert.equal(result.serviceRevision, expected.serviceRevision)
  assert.equal(result.addOnsSubtotal.amount, expected.addOnsSubtotal)
  assert.equal(result.totalAmount.amount, expected.totalAmount)
  assert.equal(result.additionalWorkingDays, expected.additionalWorkingDays)
  assert.equal(result.estimatedTurnaroundWorkingDays, expected.estimatedTurnaroundWorkingDays)
  assert.deepEqual(result.pricingBasis, conformance.policy)
  if (expected.canonicalAddOnIds) {
    assert.deepEqual(
      result.addOnLines.map(line => line.addOnId),
      expected.canonicalAddOnIds,
    )
  }
}

test('order invariance holds across public, authorized, and internal worker paths without compounding', () => {
  const scenario = conformance.orderInvariance
  const basis = conformance.catalog[scenario.catalog]
  const invocation = conformance.invocations[scenario.invocationRef]
  const { AB, BA } = scenario.orders
  const exp = scenario.expected
  const calculationId = '60000000-0000-4000-8000-000000000310'
  const orderExpected = {
    ...exp,
    addOnsSubtotal: exp.addOnsSubtotal.amount,
    totalAmount: exp.totalAmount.amount,
  }
  const evaluateOrder = (label, schema, run) => {
    const resA = run(AB).result
    const resB = run(BA).result
    assertValidV2(schema, resA, `order invariance ${label} AB`)
    assertValidV2(schema, resB, `order invariance ${label} BA`)
    assert.deepEqual(resA, resB)
    assertConformingResult(resA, orderExpected)
  }

  evaluateOrder('public', 'PublicEstimateResult', selections =>
    evaluatePricing({
      basis,
      currentCatalogRevision: basis.serviceRevision,
      path: 'public_estimate',
      request: { answers: scenario.answers, selections, serviceRevision: basis.serviceRevision },
    }),
  )
  evaluateOrder('auth', 'AuthorizedQuoteCalculationResult', selections =>
    evaluatePricing({
      basis,
      boundServiceRevision: basis.serviceRevision,
      calculationId,
      commissionId: conformance.ids.commissionId,
      currentCatalogRevision: basis.serviceRevision,
      path: 'authorized_quote',
      request: {
        answers: scenario.answers,
        customItems: [],
        selections,
        serviceId: basis.serviceId,
        serviceRevision: basis.serviceRevision,
      },
    }),
  )
  evaluateOrder('internal', 'AuthorizedQuoteCalculationResult', selections => {
    const request = buildInternalRequest(invocation, scenario.answers, selections)
    assertValidInternal('InternalQuoteCalculationRequest', request, 'internal order request')
    return evaluateInternalQuoteRequest({
      basis,
      calculationId,
      currentCatalogRevision: basis.serviceRevision,
      invocation,
      request,
    })
  })
})

function assertExpectedLine(actual, expected, itemId, addOnId) {
  assert.ok(actual, `${itemId}: missing line for ${addOnId}`)
  assert.equal(actual.resolvedUnitAmount.amount, expected.resolvedUnitAmount)
  assert.equal(actual.quantity, expected.quantity)
  assert.equal(actual.lineAmount.amount, expected.lineAmount)
  assert.equal(actual.additionalWorkingDaysPerUnit, expected.additionalWorkingDaysPerUnit)
  assert.equal(actual.additionalWorkingDays, expected.additionalWorkingDays)
  if (expected.selectionSource) assert.equal(actual.selectionSource, expected.selectionSource)
  if (expected.additionalTurnaroundEnabled !== undefined) {
    assert.equal(actual.additionalTurnaroundEnabled, expected.additionalTurnaroundEnabled)
  }
  if (expected.visibility) assert.equal(actual.visibility, expected.visibility)
}

test('fixed quantity, half-unit rounding, linked choice, fee no-date-change, and authorized quote_only calculations match exact expectations', () => {
  for (const item of conformance.calculationCases) {
    const basis = conformance.catalog[item.catalog]
    const isPublic = item.path === 'public_estimate'
    assertValidV2(
      isPublic ? 'PublicEstimateRequest' : 'AuthorizedQuoteCalculationRequest',
      item.request,
      `${item.id} request`,
    )

    const out = evaluatePricing({
      basis,
      boundServiceRevision: basis.serviceRevision,
      calculationId: item.calculationId,
      commissionId: conformance.ids.commissionId,
      currentCatalogRevision: basis.serviceRevision,
      customItems: item.request.customItems ?? [],
      path: item.path,
      request: item.request,
    })
    assert.equal(out.ok, true, `${item.id} must succeed`)
    assertValidV2(
      isPublic ? 'PublicEstimateResult' : 'AuthorizedQuoteCalculationResult',
      out.result,
      `${item.id} result`,
    )
    assertConformingResult(out.result, item.expected)

    for (const [addOnId, expectedLine] of Object.entries(item.expected.linesByAddOnId)) {
      const actual = out.result.addOnLines.find(line => line.addOnId === addOnId)
      assertExpectedLine(actual, expectedLine, item.id, addOnId)
    }
  }
})

test('Intended Use prose and undocumented conditions never invent fees or change Working Days', () => {
  const scenario = conformance.intendedUseAndUndocumentedCondition
  const basis = conformance.catalog[scenario.catalog]

  for (const cond of scenario.undocumentedConditions) {
    assertValidV2('UndocumentedPricingCondition', cond, 'undocumented condition')
    for (const citation of cond.citations) {
      assert.equal(validateCitation(citation), true, 'undocumented condition citation')
    }
  }

  const results = scenario.intendedUseVariants.map(intendedUse => {
    const request = {
      answers: scenario.answers,
      customItems: [],
      intendedUse,
      selections: scenario.selections,
      serviceId: basis.serviceId,
      serviceRevision: basis.serviceRevision,
    }
    assertValidV2('AuthorizedQuoteCalculationRequest', request)
    const out = evaluatePricing({
      basis,
      boundServiceRevision: basis.serviceRevision,
      calculationId: scenario.calculationId,
      commissionId: conformance.ids.commissionId,
      currentCatalogRevision: basis.serviceRevision,
      path: 'authorized_quote',
      request,
      undocumentedConditions: scenario.undocumentedConditions,
    })
    assert.equal(out.ok, true)
    assertValidV2('AuthorizedQuoteCalculationResult', out.result)
    assertConformingResult(out.result, scenario.expected)
    return out.result
  })

  for (const result of results.slice(1)) {
    assert.deepEqual(result.totalAmount, results[0].totalAmount)
    assert.deepEqual(result.addOnsSubtotal, results[0].addOnsSubtotal)
    assert.equal(result.additionalWorkingDays, results[0].additionalWorkingDays)
    assert.equal(result.estimatedTurnaroundWorkingDays, results[0].estimatedTurnaroundWorkingDays)
  }
})

test('cited policy suggestion before and after Designer confirmation preserves catalog immutability and aligns with messaging v2 Citations', () => {
  const life = conformance.policySuggestionLifecycle
  const basis = conformance.catalog[life.catalog]

  assertValidV2('PolicyChargeSuggestion', life.dismissedSample, 'dismissed suggestion')
  const [before, after] = [life.beforeConfirmation, life.afterConfirmation].map(stage => {
    assertValidV2('AuthorizedQuoteCalculationRequest', stage.request)
    for (const suggestion of stage.policySuggestions) {
      assertValidV2('PolicyChargeSuggestion', suggestion)
      for (const citation of suggestion.citations) {
        assert.equal(
          validateCitation(citation),
          true,
          'suggestion citation must satisfy messaging v2',
        )
      }
    }
    return evaluatePricing({
      basis,
      boundServiceRevision: basis.serviceRevision,
      calculationId: stage.calculationId,
      commissionId: conformance.ids.commissionId,
      currentCatalogRevision: basis.serviceRevision,
      customItems: stage.request.customItems,
      path: 'authorized_quote',
      policySuggestions: stage.policySuggestions,
      request: stage.request,
    })
  })
  assertValidV2('AuthorizedQuoteCalculationResult', before.result, 'before confirmation result')
  assertConformingResult(before.result, life.beforeConfirmation.expected)
  assert.equal(before.result.customItems.length, 0)
  assert.equal(before.result.customItemsSubtotal.amount, 0)
  assert.equal(before.result.catalogMutated, false)

  assertValidV2('AuthorizedQuoteCalculationResult', after.result, 'after confirmation result')
  assertConformingResult(after.result, life.afterConfirmation.expected)
  assert.equal(after.result.customItems.length, 1)
  assert.equal(after.result.customItems[0].scope, 'commission_only')
  assert.equal(after.result.customItems[0].catalogMutation, 'none')
  assert.equal(after.result.customItems[0].confirmedByDesigner, true)
  assert.equal(after.result.policySuggestions[0].status, 'confirmed')
  assert.equal(after.result.policySuggestions[0].includedInTotal, false)
  assert.equal(
    after.result.policySuggestions[0].confirmedItemId,
    after.result.customItems[0].itemId,
  )
  assert.equal(
    after.result.customItemsSubtotal.amount,
    life.afterConfirmation.expected.customItemsSubtotal,
  )
  assert.equal(after.result.catalogMutated, false)

  // Match the canonical CalculationLine pointer "/totalAmount" used in fresh-reply.json.
  const freshReplyCitation = freshReplyFixture.events.completed.payload.findings[1].citations[0]
  assert.equal(validateCitation(freshReplyCitation), true, 'fresh-reply Calculation citation')
  assert.equal(freshReplyCitation.locator.kind, 'CalculationLine')
  assert.equal(freshReplyCitation.locator.pointer, '/totalAmount')
  assert.deepEqual(resolveJsonPointer(after.result, freshReplyCitation.locator.pointer), {
    amount: 650000,
    currency: 'IDR',
  })
  for (const pointer of [
    '/addOnsSubtotal',
    '/customItemsSubtotal',
    '/estimatedTurnaroundWorkingDays',
    '/addOnLines/0/lineAmount',
  ]) {
    assert.equal(
      validateCitation({
        locator: { kind: 'CalculationLine', pointer },
        source: after.result.quoteRef,
      }),
      true,
      `CalculationLine citation pointer ${pointer} must satisfy messaging v2`,
    )
    assert.notEqual(resolveJsonPointer(after.result, pointer), undefined)
  }
})

test('Service revision immutability keeps Commission on revision 3 while rejecting stale and mismatched requests', () => {
  const rev = conformance.revisionImmutability
  const rev3 = conformance.catalog.serviceRev3
  const rev4 = conformance.catalog.serviceRev4

  const bound = evaluatePricing({
    basis: rev3,
    boundServiceRevision: rev.boundRevision,
    calculationId: rev.boundQuoteCalculationId,
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: rev.currentCatalogRevision,
    path: 'authorized_quote',
    request: {
      answers: rev.answers,
      customItems: [],
      selections: rev.selections,
      serviceId: rev3.serviceId,
      serviceRevision: rev.boundRevision,
    },
  })
  assertValidV2('AuthorizedQuoteCalculationResult', bound.result, 'bound rev3 result')
  assertConformingResult(bound.result, rev.expectedBoundRev3)
  assert.equal(bound.result.newerServiceRevisionAvailable, true)

  const wrongAuth = evaluatePricing({
    basis: rev3,
    boundServiceRevision: rev.boundRevision,
    calculationId: rev.boundQuoteCalculationId,
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: rev.currentCatalogRevision,
    path: 'authorized_quote',
    request: {
      answers: rev.answers,
      customItems: [],
      selections: rev.selections,
      serviceId: rev3.serviceId,
      serviceRevision: rev.expectedWrongAuthorizedRevision.serviceRevision,
    },
  })
  assert.equal(wrongAuth.status, 409)
  assert.equal(wrongAuth.problem.code, 'service_revision_mismatch')
  assertValidV2('Problem', wrongAuth.problem)

  const stalePub = evaluatePricing({
    basis: rev4,
    currentCatalogRevision: rev.currentCatalogRevision,
    path: 'public_estimate',
    request: {
      answers: rev.answers,
      selections: rev.selections,
      serviceRevision: rev.expectedStalePublicRevision.serviceRevision,
    },
  })
  assert.equal(stalePub.status, 409)
  assert.equal(stalePub.problem.code, 'service_changed')
  assertValidV2('Problem', stalePub.problem)

  const freshPub = evaluatePricing({
    basis: rev4,
    currentCatalogRevision: rev.currentCatalogRevision,
    path: 'public_estimate',
    request: {
      answers: rev.answers,
      selections: rev.selections,
      serviceRevision: 4,
    },
  })
  assertValidV2('PublicEstimateResult', freshPub.result, 'fresh rev4 public result')
  assertConformingResult(freshPub.result, rev.expectedFreshRev4)
})

test('domain rejections and internal worker denials match documented problem schemas with zero retries', () => {
  const domainProblems = new Map()
  for (const item of conformance.domainRejections) {
    const basis = conformance.catalog[item.catalog]
    const out = evaluatePricing({
      basis,
      boundServiceRevision: basis.serviceRevision,
      commissionId: conformance.ids.commissionId,
      currentCatalogRevision: basis.serviceRevision,
      customItems: item.request.customItems ?? [],
      path: item.path,
      request: item.request,
    })
    assert.equal(out.ok, false, `${item.id}: must fail`)
    assert.equal(out.status, item.expectedStatus, `${item.id}: status`)
    assert.equal(out.problem.code, item.expectedCode, `${item.id}: code`)
    assertValidV2('Problem', out.problem, `${item.id} problem`)
    domainProblems.set(item.id, out.problem)
  }
  assert.deepEqual(
    domainProblems.get('public_reject_quote_only_non_disclosing'),
    domainProblems.get('public_reject_unknown_addon_non_disclosing'),
    'Public quote_only and unknown Add-on rejections must be identical and non-disclosing',
  )

  const invocation = conformance.invocations.boundRev3
  const baseAnswers = conformance.orderInvariance.answers
  for (const item of conformance.internalWorkerDenials) {
    const request = buildInternalRequest(
      invocation,
      item.answersOverride ?? baseAnswers,
      item.selectionsOverride ?? [],
    )
    if (item.inputPatch) Object.assign(request.input, item.inputPatch)
    if (item.reverseSelectedSources) request.input.selectedSources.reverse()
    assertValidInternal('InternalQuoteCalculationRequest', request, `${item.id} wire request`)

    const out = evaluateInternalQuoteRequest({
      auth: item.auth,
      basis: conformance.catalog.serviceRev3,
      calculationId: '60000000-0000-4000-8000-000000000390',
      currentCatalogRevision: 3,
      invocation,
      persistedModeOverride: item.persistedModeOverride,
      queueMetadataOverride: item.queueMetadataOverride,
      request,
      runActive: item.runActive,
      serviceUnavailable: item.serviceUnavailable,
    })
    assert.equal(out.status, item.expectedStatus, `${item.id}: status`)
    assert.equal(out.problem.code, item.expectedCode, `${item.id}: code`)
    assert.equal(out.retryDelta, item.expectedRetryDelta, `${item.id}: zero retries`)
    assertValidInternal(item.expectedProblemSchema, out.problem, `${item.id} problem`)
  }
})

test('strict wire schema rejections fail canonical v2 and internal v2 schemas', () => {
  for (const item of conformance.schemaRejections) {
    const value = item.invocationRef
      ? buildInternalRequest(conformance.invocations[item.invocationRef], [], [], item.patch)
      : item.value
    const validate =
      item.namespace === 'v2' ? getV2Validator(item.schema) : getInternalValidator(item.schema)
    assert.equal(validate(value), false, `${item.id}: must fail ${item.namespace}/${item.schema}`)
  }

  const rev3 = conformance.catalog.serviceRev3
  const forbiddenFields = Object.entries({
    commercialUsageFee: 250000,
    policyProse: 'Override price.',
    price: { amount: 1000, currency: 'IDR' },
    rushFee: 50000,
  })
  const publicRequest = { answers: [], selections: [], serviceRevision: rev3.serviceRevision }
  const internalSchema = 'InternalQuoteCalculationRequest'
  const internalRequest = buildInternalRequest(conformance.invocations.boundRev3, [], [])
  const requestBaselines = [
    ['PublicEstimateRequest', publicRequest],
    [
      'AuthorizedQuoteCalculationRequest',
      { ...publicRequest, customItems: [], serviceId: rev3.serviceId },
    ],
    [internalSchema, internalRequest],
  ]
  for (const [schema, request] of requestBaselines) {
    const validate =
      schema === internalSchema ? getInternalValidator(schema) : getV2Validator(schema)
    assert.equal(validate(request), true, `${schema}: ${JSON.stringify(validate.errors)}`)
    for (const [field, value] of forbiddenFields) {
      assert.equal(
        validate({ ...request, [field]: value }),
        false,
        `${schema} must reject ${field}`,
      )
    }
  }
})

test('catalog uniqueness and suggestion reconciliation reject duplicate or mismatched bindings', () => {
  const rev3 = conformance.catalog.serviceRev3

  const dupGroup = structuredClone(rev3)
  dupGroup.addOnGroups.push(structuredClone(dupGroup.addOnGroups[0]))
  assert.throws(() => indexCatalogOptions(dupGroup), /Duplicate groupId/)

  const dupAddOn = structuredClone(rev3)
  dupAddOn.addOnGroups[1].options.push(structuredClone(dupAddOn.addOnGroups[0].options[0]))
  assert.throws(() => indexCatalogOptions(dupAddOn), /Duplicate addOnId/)

  const dupLinked = structuredClone(rev3)
  dupLinked.addOnGroups[1].options[0].linkedFormChoice = structuredClone(
    dupLinked.addOnGroups[0].options[0].linkedFormChoice,
  )
  assert.throws(() => indexCatalogOptions(dupLinked), /Duplicate linkedFormChoice/)

  const life = conformance.policySuggestionLifecycle
  const transitioned = evaluatePricing({
    basis: rev3,
    boundServiceRevision: 3,
    calculationId: life.afterConfirmation.calculationId,
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: 3,
    customItems: life.afterConfirmation.request.customItems,
    path: 'authorized_quote',
    policySuggestions: life.beforeConfirmation.policySuggestions,
    request: life.afterConfirmation.request,
  })
  assert.equal(transitioned.ok, true)
  assert.equal(transitioned.result.policySuggestions[0].status, 'confirmed')
  assert.equal(transitioned.result.policySuggestions[0].includedInTotal, false)
  assert.equal(
    transitioned.result.policySuggestions[0].confirmedItemId,
    life.afterConfirmation.request.customItems[0].itemId,
  )

  const mismatched = evaluatePricing({
    basis: rev3,
    boundServiceRevision: 3,
    calculationId: life.afterConfirmation.calculationId,
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: 3,
    customItems: [],
    path: 'authorized_quote',
    policySuggestions: life.afterConfirmation.policySuggestions,
    request: life.beforeConfirmation.request,
  })
  assert.equal(mismatched.ok, false)
  assert.equal(mismatched.status, 422)
  assert.equal(mismatched.problem.code, 'invalid_addon_selection')

  const baseCustomItem = life.afterConfirmation.request.customItems[0]
  const runAuthCase = (customItems, policySuggestions) =>
    evaluatePricing({
      basis: rev3,
      boundServiceRevision: 3,
      calculationId: life.afterConfirmation.calculationId,
      commissionId: conformance.ids.commissionId,
      currentCatalogRevision: 3,
      customItems,
      path: 'authorized_quote',
      policySuggestions,
      request: life.beforeConfirmation.request,
    })

  const missingConfirmation = structuredClone(baseCustomItem)
  delete missingConfirmation.confirmedByDesigner
  for (const badItem of [
    { ...structuredClone(baseCustomItem), confirmedByDesigner: false },
    missingConfirmation,
  ]) {
    const unconfirmed = runAuthCase([badItem], life.beforeConfirmation.policySuggestions)
    assert.equal(unconfirmed.ok, false)
    assert.equal(unconfirmed.status, 400)
    assert.equal(unconfirmed.problem.code, 'invalid_request')
    assertValidV2('Problem', unconfirmed.problem)
  }

  const dupSuggestion = runAuthCase(
    [],
    [
      life.beforeConfirmation.policySuggestions[0],
      structuredClone(life.beforeConfirmation.policySuggestions[0]),
    ],
  )
  assert.equal(dupSuggestion.ok, false)
  assert.equal(dupSuggestion.status, 400)
  assert.equal(dupSuggestion.problem.code, 'invalid_request')
  assertValidV2('Problem', dupSuggestion.problem)

  const secondCustomItem = {
    ...structuredClone(baseCustomItem),
    itemId: '75000000-0000-4000-8000-000000000302',
  }
  const dupSourceSuggestion = runAuthCase(
    [baseCustomItem, secondCustomItem],
    life.beforeConfirmation.policySuggestions,
  )
  assert.equal(dupSourceSuggestion.ok, false)
  assert.equal(dupSourceSuggestion.status, 422)
  assert.equal(dupSourceSuggestion.problem.code, 'duplicate_addon_selection')
  assertValidV2('Problem', dupSourceSuggestion.problem)

  const unknownSourceSuggestion = runAuthCase(
    [
      {
        ...structuredClone(baseCustomItem),
        sourceSuggestionId: '74000000-0000-4000-8000-000000000399',
      },
    ],
    life.beforeConfirmation.policySuggestions,
  )
  assert.equal(unknownSourceSuggestion.ok, false)
  assert.equal(unknownSourceSuggestion.status, 422)
  assert.equal(unknownSourceSuggestion.problem.code, 'invalid_addon_selection')
  assertValidV2('Problem', unknownSourceSuggestion.problem)

  const dismissedWithItem = runAuthCase(
    [
      {
        ...structuredClone(baseCustomItem),
        sourceSuggestionId: life.dismissedSample.suggestionId,
      },
    ],
    [life.dismissedSample],
  )
  assert.equal(dismissedWithItem.ok, false)
  assert.equal(dismissedWithItem.status, 422)
  assert.equal(dismissedWithItem.problem.code, 'invalid_addon_selection')
  assertValidV2('Problem', dismissedWithItem.problem)
})

test('negative mutation tests prove mutated payloads fail schema and conformance checks', () => {
  const rev3 = conformance.catalog.serviceRev3
  const order = conformance.orderInvariance
  const round = conformance.calculationCases.find(c => c.id === 'half_unit_rounding_50005')
  const roundMicro = conformance.calculationCases.find(
    c => c.id === 'half_unit_rounding_regression_5',
  )
  const feeNoDate = conformance.calculationCases.find(
    c => c.id === 'linked_choice_default_qty_1_and_fee_no_date_change',
  )
  const life = conformance.policySuggestionLifecycle

  const baseOrder = evaluatePricing({
    basis: rev3,
    currentCatalogRevision: 3,
    path: 'public_estimate',
    request: { answers: order.answers, selections: order.orders.AB, serviceRevision: 3 },
  }).result
  const baseRound = evaluatePricing({
    basis: conformance.catalog[round.catalog],
    currentCatalogRevision: 1,
    path: 'public_estimate',
    request: round.request,
  }).result
  const baseMicro = evaluatePricing({
    basis: conformance.catalog[roundMicro.catalog],
    currentCatalogRevision: 1,
    path: 'public_estimate',
    request: roundMicro.request,
  }).result
  const baseFeeNoDate = evaluatePricing({
    basis: rev3,
    currentCatalogRevision: 3,
    path: 'public_estimate',
    request: feeNoDate.request,
  }).result
  const baseBefore = evaluatePricing({
    basis: rev3,
    boundServiceRevision: 3,
    calculationId: life.beforeConfirmation.calculationId,
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: 3,
    customItems: [],
    path: 'authorized_quote',
    policySuggestions: life.beforeConfirmation.policySuggestions,
    request: life.beforeConfirmation.request,
  }).result
  const baseBoundRev3 = evaluatePricing({
    basis: rev3,
    boundServiceRevision: 3,
    calculationId: conformance.revisionImmutability.boundQuoteCalculationId,
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: 4,
    path: 'authorized_quote',
    request: {
      answers: conformance.revisionImmutability.answers,
      customItems: [],
      selections: conformance.revisionImmutability.selections,
      serviceId: rev3.serviceId,
      serviceRevision: 3,
    },
  }).result

  const orderExpected = {
    ...order.expected,
    addOnsSubtotal: order.expected.addOnsSubtotal.amount,
    totalAmount: order.expected.totalAmount.amount,
  }

  // 1. Compounded totalAmount of 605000 fails instead of 600000.
  const compounded = structuredClone(baseOrder)
  compounded.totalAmount.amount = order.expected.compoundedWrongTotal
  assert.throws(() => assertConformingResult(compounded, orderExpected))

  // 2. Line-total rounding of 10001 and 60006, and regression 1 and 6, fails.
  const roundMutant = structuredClone(baseRound)
  roundMutant.addOnsSubtotal.amount = round.forbiddenLineTotalAlternative.lineAmount
  roundMutant.totalAmount.amount = round.forbiddenLineTotalAlternative.totalAmount
  assert.throws(() => assertConformingResult(roundMutant, round.expected))
  const microMutant = structuredClone(baseMicro)
  microMutant.addOnsSubtotal.amount = roundMicro.forbiddenLineTotalAlternative.lineAmount
  microMutant.totalAmount.amount = roundMicro.forbiddenLineTotalAlternative.totalAmount
  assert.throws(() => assertConformingResult(microMutant, roundMicro.expected))

  // 3. Reordered addOnLines fails canonical catalog ordering check.
  const reordered = structuredClone(baseOrder)
  reordered.addOnLines.reverse()
  assert.throws(() => assertConformingResult(reordered, orderExpected))

  // 4. Adding days when additional turnaround is disabled fails conformance and schema checks.
  const disabledDaysMutant = structuredClone(baseFeeNoDate)
  disabledDaysMutant.additionalWorkingDays = 1
  disabledDaysMutant.estimatedTurnaroundWorkingDays = 6
  disabledDaysMutant.addOnLines[1].additionalWorkingDays = 1
  disabledDaysMutant.addOnLines[1].additionalWorkingDaysPerUnit = 1
  assert.throws(() => assertConformingResult(disabledDaysMutant, feeNoDate.expected))
  assert.throws(() => assertValidV2('PublicEstimateResult', disabledDaysMutant))

  // 5. Shortening Working Days when a fee is selected fails.
  const shortenedDaysMutant = structuredClone(baseFeeNoDate)
  shortenedDaysMutant.estimatedTurnaroundWorkingDays = 4
  assert.throws(() => assertConformingResult(shortenedDaysMutant, feeNoDate.expected))

  // 6. Charging from intendedUse prose fails.
  const intendedUseMutant = structuredClone(baseBefore)
  intendedUseMutant.totalAmount.amount = 600000
  assert.throws(() => assertConformingResult(intendedUseMutant, life.beforeConfirmation.expected))

  // 7. Charging from an unconfirmed PolicyChargeSuggestion fails.
  const suggestionMutant = structuredClone(baseBefore)
  suggestionMutant.customItemsSubtotal.amount = 150000
  suggestionMutant.totalAmount.amount = 650000
  assert.throws(() => assertConformingResult(suggestionMutant, life.beforeConfirmation.expected))

  // 8. Leaking private quote_only option or agentGuidance fails the bundled public schema.
  const leakedOption = structuredClone(baseOrder)
  leakedOption.addOnLines.push({
    additionalTurnaroundEnabled: false,
    additionalWorkingDays: 0,
    additionalWorkingDaysPerUnit: 0,
    addOnId: conformance.ids.quoteOnlyOptionId,
    groupId: conformance.ids.internalGroupId,
    groupLabel: 'Internal Quote options',
    label: 'Prepress color calibration',
    lineAmount: { amount: 200000, currency: 'IDR' },
    quantity: 1,
    resolvedUnitAmount: { amount: 200000, currency: 'IDR' },
    selectionSource: 'standalone',
    unitRule: { kind: 'fixed', unitAmount: { amount: 200000, currency: 'IDR' } },
    visibility: 'quote_only',
  })
  assert.throws(() => assertValidV2('PublicEstimateResult', leakedOption))
  const leakedGuidance = structuredClone(baseOrder)
  leakedGuidance.agentGuidance = rev3.agentGuidance
  assert.throws(() => assertValidV2('PublicEstimateResult', leakedGuidance))

  // 9. Silent Service revision rebase to revision 4 fails.
  const rebased = structuredClone(baseBoundRev3)
  rebased.serviceRevision = 4
  rebased.totalAmount.amount = 805000
  assert.throws(() =>
    assertConformingResult(rebased, conformance.revisionImmutability.expectedBoundRev3),
  )
})
