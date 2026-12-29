import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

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

function createMessagingRegistry(relativeSchemaDir) {
  const schemaDir = new URL(relativeSchemaDir, import.meta.url)
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  const schemaFiles = globSync('*.schema.json', { cwd: fileURLToPath(schemaDir) })
  for (const file of schemaFiles) {
    ajv.addSchema(readJson(file, schemaDir), file)
  }
  for (const file of schemaFiles) ajv.getSchema(file)
  return {
    ajv,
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

const v2Bundle = loadBundledOpenApi('contracts/http/v2/openapi.yaml')
const internalBundle = loadBundledOpenApi('contracts/http/internal/v2/openapi.yaml')
const getV2Validator = createBundleValidatorFactory(v2Bundle, 'v2/openapi.json')
const getInternalValidator = createBundleValidatorFactory(
  internalBundle,
  'internal/v2/openapi.json',
)
const messagingV2 = createMessagingRegistry('../../messaging/v2/schemas/')
const validateCitation = messagingV2.getByUri(
  'https://schemas.beresin.example/messaging/v2/analysis-result.schema.json#/$defs/Citation',
)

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

function sameValue(left, right) {
  try {
    assert.deepEqual(left, right)
    return true
  } catch {
    return false
  }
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

function assertNoStoreHeaders(bundle, operation, label, { requireBearerOn401 = false } = {}) {
  for (const [status, rawResponse] of Object.entries(operation.responses ?? {})) {
    const resolved = resolveComponentRef(bundle, rawResponse)
    const cacheControl = resolveComponentRef(bundle, resolved.headers?.['Cache-Control'])
    assert.equal(cacheControl?.required, true, `${label} ${status}: Cache-Control required`)
    assert.equal(cacheControl?.schema?.const, 'no-store', `${label} ${status}: no-store required`)
    if (requireBearerOn401 && status === '401') {
      const wwwAuth = resolveComponentRef(bundle, resolved.headers?.['WWW-Authenticate'])
      assert.equal(wwwAuth?.required, true, `${label} 401: WWW-Authenticate required`)
      assert.equal(wwwAuth?.schema?.const, 'Bearer', `${label} 401: Bearer required`)
    }
  }
}

function problemResult(status, code, title = code) {
  return {
    ok: false,
    problem: { type: 'about:blank', code, status, title },
    retryDelta: 0,
    status,
  }
}

function checkSafeInt(value) {
  if (value < 0n || value > MAX_SAFE) return null
  return Number(value)
}

function projectPublicBasis(serviceBasis) {
  const addOnGroups = []
  for (const group of serviceBasis.addOnGroups) {
    const options = []
    for (const opt of group.options) {
      if (opt.visibility !== 'client_selectable') continue
      const projected = {
        additionalTurnaround: structuredClone(opt.additionalTurnaround),
        addOnId: opt.addOnId,
        defaultQuantity: opt.defaultQuantity,
        label: opt.label,
        maxQuantity: opt.maxQuantity,
        unitRule: structuredClone(opt.unitRule),
        visibility: opt.visibility,
      }
      if (opt.description !== undefined) projected.description = opt.description
      if (opt.linkedFormChoice !== undefined) {
        projected.linkedFormChoice = structuredClone(opt.linkedFormChoice)
      }
      options.push(projected)
    }
    if (options.length === 0) continue
    addOnGroups.push({
      groupId: group.groupId,
      label: group.label,
      options,
      required: group.required,
      selectionMode: group.selectionMode,
    })
  }
  return {
    addOnGroups,
    baseEstimatedTurnaroundWorkingDays: serviceBasis.baseEstimatedTurnaroundWorkingDays,
    basePrice: structuredClone(serviceBasis.basePrice),
    serviceId: serviceBasis.serviceId,
    serviceRevision: serviceBasis.serviceRevision,
  }
}

function resolveUnitAmount(baseAmountBig, unitRule, currency) {
  if (unitRule.kind === 'fixed') {
    if (unitRule.unitAmount.currency !== currency) {
      return { error: problemResult(422, 'currency_mismatch') }
    }
    const unitBig = BigInt(unitRule.unitAmount.amount)
    if (unitBig > MAX_SAFE) return { error: problemResult(422, 'pricing_calculation_overflow') }
    return { unitBig }
  }
  const bpsBig = BigInt(unitRule.basisPoints)
  const unitBig = (baseAmountBig * bpsBig + 5000n) / 10000n
  if (unitBig > MAX_SAFE) return { error: problemResult(422, 'pricing_calculation_overflow') }
  return { unitBig }
}

function computeLine(baseAmountBig, unitRule, quantity, turnaround, currency) {
  const qtyBig = BigInt(quantity)
  const resolved = resolveUnitAmount(baseAmountBig, unitRule, currency)
  if (resolved.error) return resolved
  const unitBig = resolved.unitBig
  const lineBig = unitBig * qtyBig

  if (unitBig > MAX_SAFE || lineBig > MAX_SAFE) {
    return { error: problemResult(422, 'pricing_calculation_overflow') }
  }

  let additionalWorkingDaysPerUnit = 0n
  let additionalWorkingDays = 0n
  if (turnaround.enabled) {
    additionalWorkingDaysPerUnit = BigInt(turnaround.workingDaysPerUnit)
    additionalWorkingDays = additionalWorkingDaysPerUnit * qtyBig
  }

  if (additionalWorkingDaysPerUnit > MAX_SAFE || additionalWorkingDays > MAX_SAFE) {
    return { error: problemResult(422, 'pricing_calculation_overflow') }
  }

  return {
    additionalTurnaroundEnabled: turnaround.enabled,
    additionalWorkingDays: Number(additionalWorkingDays),
    additionalWorkingDaysPerUnit: Number(additionalWorkingDaysPerUnit),
    daysBig: additionalWorkingDays,
    lineAmount: { amount: Number(lineBig), currency },
    lineBig,
    resolvedUnitAmount: { amount: Number(unitBig), currency },
  }
}

function indexCatalogOptions(basis) {
  const seenGroupIds = new Set()
  const byId = new Map()
  const byLinkedChoice = new Map()
  let order = 0
  for (const group of basis.addOnGroups) {
    if (seenGroupIds.has(group.groupId)) {
      throw new Error(`Duplicate groupId in catalog: ${group.groupId}`)
    }
    seenGroupIds.add(group.groupId)
    for (const option of group.options) {
      if (byId.has(option.addOnId)) {
        throw new Error(`Duplicate addOnId in catalog: ${option.addOnId}`)
      }
      const entry = { group, option, order }
      order += 1
      byId.set(option.addOnId, entry)
      if (option.linkedFormChoice) {
        const key = `${option.linkedFormChoice.fieldId}:${option.linkedFormChoice.optionId}`
        if (byLinkedChoice.has(key)) {
          throw new Error(`Duplicate linkedFormChoice in catalog: ${key}`)
        }
        byLinkedChoice.set(key, entry)
      }
    }
  }
  return { byId, byLinkedChoice }
}

function collectLinkedSelections(answers, index, isPublic, state) {
  for (const answer of answers) {
    if (answer.type !== 'choice') continue
    for (const optionId of answer.value) {
      const entry = index.byLinkedChoice.get(`${answer.fieldId}:${optionId}`)
      if (!entry) continue
      if (isPublic && entry.option.visibility !== 'client_selectable') {
        return problemResult(422, 'invalid_addon_selection')
      }
      if (state.chosenIds.has(entry.option.addOnId)) {
        return problemResult(422, 'duplicate_linked_addon_selection')
      }
      state.linkedIds.add(entry.option.addOnId)
      state.chosenIds.add(entry.option.addOnId)
      state.ordered.push({
        entry,
        quantity: entry.option.defaultQuantity,
        selectionSource: 'linked_choice',
      })
      state.recordGroup(entry.group.groupId)
    }
  }
  return null
}

function collectExplicitSelections(selections, index, isPublic, state) {
  const seenExplicit = new Set()
  for (const sel of selections) {
    if (seenExplicit.has(sel.addOnId)) {
      return problemResult(422, 'duplicate_addon_selection')
    }
    seenExplicit.add(sel.addOnId)
    const entry = index.byId.get(sel.addOnId)
    if (!entry) return problemResult(422, 'invalid_addon_selection')
    if (isPublic && entry.option.visibility !== 'client_selectable') {
      return problemResult(422, 'invalid_addon_selection')
    }
    if (state.linkedIds.has(sel.addOnId)) {
      return problemResult(422, 'duplicate_linked_addon_selection')
    }
    if (sel.quantity > entry.option.maxQuantity) {
      return problemResult(422, 'addon_quantity_exceeds_maximum')
    }
    state.chosenIds.add(sel.addOnId)
    state.ordered.push({ entry, quantity: sel.quantity, selectionSource: 'standalone' })
    state.recordGroup(entry.group.groupId)
  }
  return null
}

function validateGroupConstraints(basis, countByGroup) {
  for (const group of basis.addOnGroups) {
    const count = countByGroup.get(group.groupId) ?? 0
    if (group.required && count === 0) {
      return problemResult(422, 'missing_required_addon_group')
    }
    if (group.selectionMode === 'single' && count > 1) {
      return problemResult(422, 'conflicting_addon_selection')
    }
  }
  return null
}

function collectSelections(basis, path, answers, selections, index) {
  const isPublic = path === 'public_estimate'
  const countByGroup = new Map()
  const state = {
    chosenIds: new Set(),
    linkedIds: new Set(),
    ordered: [],
    recordGroup: groupId => countByGroup.set(groupId, (countByGroup.get(groupId) ?? 0) + 1),
  }

  const linkedError = collectLinkedSelections(answers, index, isPublic, state)
  if (linkedError) return { error: linkedError }

  const explicitError = collectExplicitSelections(selections, index, isPublic, state)
  if (explicitError) return { error: explicitError }

  const groupError = validateGroupConstraints(basis, countByGroup)
  if (groupError) return { error: groupError }

  state.ordered.sort((left, right) => left.entry.order - right.entry.order)
  return { ordered: state.ordered }
}

function checkRevisionGuard(path, requestRevision, boundRevision, currentRevision) {
  if (path === 'public_estimate') {
    return requestRevision === currentRevision ? null : problemResult(409, 'service_changed')
  }
  return requestRevision === boundRevision ? null : problemResult(409, 'service_revision_mismatch')
}

function evaluateAddOnLines(ordered, baseBig, currency) {
  let subtotalBig = 0n
  let daysBig = 0n
  const lines = []
  for (const { entry, quantity, selectionSource } of ordered) {
    const computed = computeLine(
      baseBig,
      entry.option.unitRule,
      quantity,
      entry.option.additionalTurnaround,
      currency,
    )
    if (computed.error) return { error: computed.error }
    subtotalBig += computed.lineBig
    daysBig += computed.daysBig

    const line = {
      additionalTurnaroundEnabled: computed.additionalTurnaroundEnabled,
      additionalWorkingDays: computed.additionalWorkingDays,
      additionalWorkingDaysPerUnit: computed.additionalWorkingDaysPerUnit,
      addOnId: entry.option.addOnId,
      groupId: entry.group.groupId,
      groupLabel: entry.group.label,
      label: entry.option.label,
      lineAmount: computed.lineAmount,
      quantity,
      resolvedUnitAmount: computed.resolvedUnitAmount,
      selectionSource,
      unitRule: structuredClone(entry.option.unitRule),
      visibility: entry.option.visibility,
    }
    if (selectionSource === 'linked_choice') {
      line.linkedFormChoice = structuredClone(entry.option.linkedFormChoice)
    }
    lines.push(line)
  }
  return { daysBig, lines, subtotalBig }
}

function mapCustomItemSources(customItems) {
  const bySuggestionId = new Map()
  for (const item of customItems) {
    if (item.sourceSuggestionId === undefined) continue
    if (bySuggestionId.has(item.sourceSuggestionId)) {
      return { error: problemResult(422, 'duplicate_addon_selection') }
    }
    bySuggestionId.set(item.sourceSuggestionId, item)
  }
  return { bySuggestionId }
}

function reconcileOneSuggestion(suggestion, bySuggestionId) {
  const linkedItem = bySuggestionId.get(suggestion.suggestionId)
  if (suggestion.status === 'dismissed') {
    if (linkedItem || suggestion.confirmedItemId !== undefined) {
      return { error: problemResult(422, 'invalid_addon_selection') }
    }
    return { suggestion: { ...structuredClone(suggestion), includedInTotal: false } }
  }
  if (suggestion.status === 'confirmed') {
    if (!linkedItem || suggestion.confirmedItemId !== linkedItem.itemId) {
      return { error: problemResult(422, 'invalid_addon_selection') }
    }
    return { suggestion: { ...structuredClone(suggestion), includedInTotal: false } }
  }
  if (suggestion.confirmedItemId !== undefined) {
    return { error: problemResult(422, 'invalid_addon_selection') }
  }
  if (linkedItem) {
    return {
      suggestion: {
        ...structuredClone(suggestion),
        confirmedItemId: linkedItem.itemId,
        includedInTotal: false,
        status: 'confirmed',
      },
    }
  }
  return { suggestion: { ...structuredClone(suggestion), includedInTotal: false } }
}

function reconcilePolicySuggestions(policySuggestions, customItems) {
  const mapped = mapCustomItemSources(customItems)
  if (mapped.error) return mapped
  const knownIds = new Set(policySuggestions.map(suggestion => suggestion.suggestionId))
  for (const sourceId of mapped.bySuggestionId.keys()) {
    if (!knownIds.has(sourceId)) return { error: problemResult(422, 'invalid_addon_selection') }
  }
  const reconciled = []
  for (const suggestion of policySuggestions) {
    const out = reconcileOneSuggestion(suggestion, mapped.bySuggestionId)
    if (out.error) return out
    reconciled.push(out.suggestion)
  }
  return { suggestions: reconciled }
}

function evaluateCustomLines(customItems, baseBig, currency) {
  const seenItemIds = new Set()
  let subtotalBig = 0n
  let daysBig = 0n
  const lines = []
  for (const item of customItems) {
    if (seenItemIds.has(item.itemId)) {
      return { error: problemResult(422, 'duplicate_addon_selection') }
    }
    seenItemIds.add(item.itemId)
    const computed = computeLine(
      baseBig,
      item.unitRule,
      item.quantity,
      item.additionalTurnaround,
      currency,
    )
    if (computed.error) return { error: computed.error }
    subtotalBig += computed.lineBig
    daysBig += computed.daysBig

    const line = {
      additionalTurnaroundEnabled: computed.additionalTurnaroundEnabled,
      additionalWorkingDays: computed.additionalWorkingDays,
      additionalWorkingDaysPerUnit: computed.additionalWorkingDaysPerUnit,
      catalogMutation: 'none',
      confirmedByDesigner: true,
      itemId: item.itemId,
      label: item.label,
      lineAmount: computed.lineAmount,
      quantity: item.quantity,
      resolvedUnitAmount: computed.resolvedUnitAmount,
      scope: 'commission_only',
      unitRule: structuredClone(item.unitRule),
    }
    if (item.sourceSuggestionId !== undefined) line.sourceSuggestionId = item.sourceSuggestionId
    if (item.citations !== undefined) line.citations = structuredClone(item.citations)
    lines.push(line)
  }
  return { daysBig, lines, subtotalBig }
}

function checkTotalsSafe(totals) {
  const checked = {
    additionalWorkingDays: checkSafeInt(totals.additionalDaysBig),
    addOnsSubtotal: checkSafeInt(totals.addOnsSubtotalBig),
    customItemsSubtotal: checkSafeInt(totals.customSubtotalBig),
    estimatedTurnaroundWorkingDays: checkSafeInt(totals.estimatedDaysBig),
    totalAmount: checkSafeInt(totals.totalBig),
  }
  return Object.values(checked).includes(null) ? null : checked
}

function assemblePricingResult(params) {
  const { basis, checked, currency, path } = params
  const pricingBasis = structuredClone(conformance.policy)
  if (path === 'public_estimate') {
    return {
      additionalWorkingDays: checked.additionalWorkingDays,
      addOnLines: params.addOnLines,
      addOnsSubtotal: { amount: checked.addOnsSubtotal, currency },
      baseEstimatedTurnaroundWorkingDays: basis.baseEstimatedTurnaroundWorkingDays,
      basePrice: structuredClone(basis.basePrice),
      commitment: 'non_binding_estimate',
      estimatedTurnaroundWorkingDays: checked.estimatedTurnaroundWorkingDays,
      path: 'public_estimate',
      pricingBasis,
      serviceId: basis.serviceId,
      serviceRevision: basis.serviceRevision,
      totalAmount: { amount: checked.totalAmount, currency },
    }
  }

  const result = {
    additionalWorkingDays: checked.additionalWorkingDays,
    addOnLines: params.addOnLines,
    addOnsSubtotal: { amount: checked.addOnsSubtotal, currency },
    baseEstimatedTurnaroundWorkingDays: basis.baseEstimatedTurnaroundWorkingDays,
    basePrice: structuredClone(basis.basePrice),
    calculationId: params.calculationId,
    catalogMutated: false,
    commissionId: params.commissionId,
    commitment: 'quote_not_proposal',
    customItems: params.customLines,
    customItemsSubtotal: { amount: checked.customItemsSubtotal, currency },
    estimatedTurnaroundWorkingDays: checked.estimatedTurnaroundWorkingDays,
    newerServiceRevisionAvailable: params.currentCatalogRevision > basis.serviceRevision,
    path: 'authorized_quote',
    policySuggestions: params.policySuggestions,
    pricingBasis,
    quoteRef: { id: params.calculationId, kind: 'QuoteCalculation' },
    serviceId: basis.serviceId,
    serviceRevision: basis.serviceRevision,
    totalAmount: { amount: checked.totalAmount, currency },
    undocumentedConditions: structuredClone(params.undocumentedConditions),
  }
  if (basis.effectivePolicyRef) {
    result.effectivePolicyRef = structuredClone(basis.effectivePolicyRef)
  }
  return result
}

// Reference BigInt pricing evaluator implementing the Issue #122 specification rules.
function evaluatePricing({
  basis,
  boundServiceRevision,
  calculationId,
  commissionId,
  currentCatalogRevision,
  customItems = [],
  path,
  policySuggestions = [],
  request,
  undocumentedConditions = [],
}) {
  const revisionError = checkRevisionGuard(
    path,
    request.serviceRevision,
    boundServiceRevision,
    currentCatalogRevision,
  )
  if (revisionError) return revisionError

  const currency = basis.basePrice.currency
  const baseBig = BigInt(basis.basePrice.amount)
  const index = indexCatalogOptions(basis)
  const selectionResult = collectSelections(basis, path, request.answers, request.selections, index)
  if (selectionResult.error) return selectionResult.error

  const addOns = evaluateAddOnLines(selectionResult.ordered, baseBig, currency)
  if (addOns.error) return addOns.error

  let custom = { daysBig: 0n, lines: [], subtotalBig: 0n }
  let reconciledSuggestions = []
  if (path !== 'public_estimate') {
    custom = evaluateCustomLines(customItems, baseBig, currency)
    if (custom.error) return custom.error
    const reconciled = reconcilePolicySuggestions(policySuggestions, customItems)
    if (reconciled.error) return reconciled.error
    reconciledSuggestions = reconciled.suggestions
  }

  const totalBig = baseBig + addOns.subtotalBig + custom.subtotalBig
  const additionalDaysBig = addOns.daysBig + custom.daysBig
  const estimatedDaysBig = BigInt(basis.baseEstimatedTurnaroundWorkingDays) + additionalDaysBig

  const checked = checkTotalsSafe({
    additionalDaysBig,
    addOnsSubtotalBig: addOns.subtotalBig,
    customSubtotalBig: custom.subtotalBig,
    estimatedDaysBig,
    totalBig,
  })
  if (!checked) return problemResult(422, 'pricing_calculation_overflow')

  const result = assemblePricingResult({
    addOnLines: addOns.lines,
    basis,
    calculationId,
    checked,
    commissionId,
    currency,
    currentCatalogRevision,
    customLines: custom.lines,
    path,
    policySuggestions: reconciledSuggestions,
    undocumentedConditions,
  })
  return { ok: true, result, status: 200 }
}

function evaluateInternalQuoteRequest({
  auth = 'valid',
  activeEnvironment = conformance.activeEnvironment,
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
    sameValue(request.input, committed.input)
  if (!bindingMatches) return problemResult(403, 'pricing_access_denied')
  const envMatches =
    meta.deployment === activeEnvironment.deployment &&
    meta.fixtureGeneration === activeEnvironment.fixtureGeneration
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

test('OpenAPI v2 and internal v2 publish pricing operations with no-store headers and Bearer auth', () => {
  const pub = findOperationById(v2Bundle, 'calculatePublicEstimate')
  const auth = findOperationById(v2Bundle, 'calculateAuthorizedQuote')
  const internal = findOperationById(internalBundle, 'calculateRunQuote')

  assert.equal(pub.routePath, '/public/designers/{designerSlug}/services/{serviceSlug}/estimate')
  assert.equal(auth.routePath, '/workspace/commissions/{commissionId}/quote-calculations')
  assert.equal(internal.routePath, '/analysis-runs/quote-calculations')

  assertNoStoreHeaders(v2Bundle, pub.operation, 'calculatePublicEstimate')
  assertNoStoreHeaders(v2Bundle, auth.operation, 'calculateAuthorizedQuote')
  assertNoStoreHeaders(internalBundle, internal.operation, 'calculateRunQuote', {
    requireBearerOn401: true,
  })
  assert.deepEqual(pub.operation.security, [])
  assert.deepEqual(auth.operation.security, [{ accountSession: [] }])
  assert.deepEqual(internal.operation.security, [{ workerBearer: [] }])
})

test('public basis projection omits quote_only options, quote_only groups, agentGuidance, and effectivePolicyRef', () => {
  const rev3 = conformance.catalog.serviceRev3
  assertValidV2('AuthorizedServicePricingBasis', rev3, 'serviceRev3 authorized basis')

  const projected = projectPublicBasis(rev3)
  assertValidV2('PublicServicePricingBasis', projected, 'serviceRev3 public basis')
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

test('order invariance holds across public, authorized, and internal worker paths without compounding', () => {
  const scenario = conformance.orderInvariance
  const basis = conformance.catalog[scenario.catalog]
  const invocation = conformance.invocations[scenario.invocationRef]
  const { AB, BA } = scenario.orders
  const exp = scenario.expected

  const pubA = evaluatePricing({
    basis,
    currentCatalogRevision: basis.serviceRevision,
    path: 'public_estimate',
    request: { answers: scenario.answers, selections: AB, serviceRevision: basis.serviceRevision },
  })
  const pubB = evaluatePricing({
    basis,
    currentCatalogRevision: basis.serviceRevision,
    path: 'public_estimate',
    request: { answers: scenario.answers, selections: BA, serviceRevision: basis.serviceRevision },
  })
  assertValidV2('PublicEstimateResult', pubA.result, 'order invariance public AB')
  assertValidV2('PublicEstimateResult', pubB.result, 'order invariance public BA')
  assert.deepEqual(pubA.result, pubB.result)

  const authA = evaluatePricing({
    basis,
    boundServiceRevision: basis.serviceRevision,
    calculationId: '60000000-0000-4000-8000-000000000310',
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: basis.serviceRevision,
    path: 'authorized_quote',
    request: {
      answers: scenario.answers,
      customItems: [],
      selections: AB,
      serviceId: basis.serviceId,
      serviceRevision: basis.serviceRevision,
    },
  })
  const authB = evaluatePricing({
    basis,
    boundServiceRevision: basis.serviceRevision,
    calculationId: '60000000-0000-4000-8000-000000000310',
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: basis.serviceRevision,
    path: 'authorized_quote',
    request: {
      answers: scenario.answers,
      customItems: [],
      selections: BA,
      serviceId: basis.serviceId,
      serviceRevision: basis.serviceRevision,
    },
  })
  assertValidV2('AuthorizedQuoteCalculationResult', authA.result, 'order invariance auth AB')
  assertValidV2('AuthorizedQuoteCalculationResult', authB.result, 'order invariance auth BA')
  assert.deepEqual(authA.result, authB.result)

  const intReqA = buildInternalRequest(invocation, scenario.answers, AB)
  const intReqB = buildInternalRequest(invocation, scenario.answers, BA)
  assertValidInternal('InternalQuoteCalculationRequest', intReqA, 'internal AB request')
  assertValidInternal('InternalQuoteCalculationRequest', intReqB, 'internal BA request')

  const intA = evaluateInternalQuoteRequest({
    basis,
    calculationId: '60000000-0000-4000-8000-000000000310',
    currentCatalogRevision: basis.serviceRevision,
    invocation,
    request: intReqA,
  })
  const intB = evaluateInternalQuoteRequest({
    basis,
    calculationId: '60000000-0000-4000-8000-000000000310',
    currentCatalogRevision: basis.serviceRevision,
    invocation,
    request: intReqB,
  })
  assertValidV2('AuthorizedQuoteCalculationResult', intA.result, 'order invariance internal AB')
  assert.deepEqual(intA.result, intB.result)

  for (const res of [pubA.result, authA.result, intA.result]) {
    assert.equal(res.serviceRevision, exp.serviceRevision)
    assert.equal(res.addOnsSubtotal.amount, exp.addOnsSubtotal.amount)
    assert.equal(res.totalAmount.amount, exp.totalAmount.amount)
    assert.notEqual(res.totalAmount.amount, exp.compoundedWrongTotal)
    assert.equal(res.additionalWorkingDays, exp.additionalWorkingDays)
    assert.equal(res.estimatedTurnaroundWorkingDays, exp.estimatedTurnaroundWorkingDays)
    assert.deepEqual(
      res.addOnLines.map(line => line.addOnId),
      exp.canonicalAddOnIds,
    )
  }
})

function assertExpectedLine(actual, expectedLine, itemId, addOnId) {
  assert.ok(actual, `${itemId}: missing line for ${addOnId}`)
  assert.equal(actual.resolvedUnitAmount.amount, expectedLine.resolvedUnitAmount)
  assert.equal(actual.quantity, expectedLine.quantity)
  assert.equal(actual.lineAmount.amount, expectedLine.lineAmount)
  assert.equal(actual.additionalWorkingDaysPerUnit, expectedLine.additionalWorkingDaysPerUnit)
  assert.equal(actual.additionalWorkingDays, expectedLine.additionalWorkingDays)
  if (expectedLine.selectionSource) {
    assert.equal(actual.selectionSource, expectedLine.selectionSource)
  }
  if (expectedLine.additionalTurnaroundEnabled !== undefined) {
    assert.equal(actual.additionalTurnaroundEnabled, expectedLine.additionalTurnaroundEnabled)
  }
  if (expectedLine.visibility) assert.equal(actual.visibility, expectedLine.visibility)
}

function assertCalculationCase(item) {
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
    path: item.path,
    request: item.request,
  })
  assert.equal(out.ok, true, `${item.id} must succeed`)
  assertValidV2(
    isPublic ? 'PublicEstimateResult' : 'AuthorizedQuoteCalculationResult',
    out.result,
    `${item.id} result`,
  )

  assert.equal(out.result.serviceRevision, item.expected.serviceRevision)
  assert.equal(out.result.addOnsSubtotal.amount, item.expected.addOnsSubtotal)
  assert.equal(out.result.totalAmount.amount, item.expected.totalAmount)
  assert.equal(out.result.additionalWorkingDays, item.expected.additionalWorkingDays)
  assert.equal(
    out.result.estimatedTurnaroundWorkingDays,
    item.expected.estimatedTurnaroundWorkingDays,
  )
  assert.equal(out.result.pricingBasis.feeAdjustsDates, false)

  if (item.forbiddenLineTotalAlternative) {
    assert.notEqual(out.result.addOnsSubtotal.amount, item.forbiddenLineTotalAlternative.lineAmount)
    assert.notEqual(out.result.totalAmount.amount, item.forbiddenLineTotalAlternative.totalAmount)
  }

  for (const [addOnId, expectedLine] of Object.entries(item.expected.linesByAddOnId)) {
    const actual = out.result.addOnLines.find(line => line.addOnId === addOnId)
    assertExpectedLine(actual, expectedLine, item.id, addOnId)
  }
}

test('fixed quantity, half-unit rounding, linked choice, fee no-date-change, and authorized quote_only calculations match exact expectations', () => {
  for (const item of conformance.calculationCases) {
    assertCalculationCase(item)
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
      intendedUse,
      path: 'authorized_quote',
      request,
      undocumentedConditions: scenario.undocumentedConditions,
    })
    assert.equal(out.ok, true)
    assertValidV2('AuthorizedQuoteCalculationResult', out.result)
    assert.equal(out.result.totalAmount.amount, scenario.expected.totalAmount)
    assert.equal(
      out.result.estimatedTurnaroundWorkingDays,
      scenario.expected.estimatedTurnaroundWorkingDays,
    )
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
  for (const stage of [life.beforeConfirmation, life.afterConfirmation]) {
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
  }

  const before = evaluatePricing({
    basis,
    boundServiceRevision: basis.serviceRevision,
    calculationId: life.beforeConfirmation.calculationId,
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: basis.serviceRevision,
    customItems: life.beforeConfirmation.request.customItems,
    path: 'authorized_quote',
    policySuggestions: life.beforeConfirmation.policySuggestions,
    request: life.beforeConfirmation.request,
  })
  assertValidV2('AuthorizedQuoteCalculationResult', before.result, 'before confirmation result')
  assert.equal(before.result.customItems.length, 0)
  assert.equal(before.result.customItemsSubtotal.amount, 0)
  assert.equal(before.result.totalAmount.amount, life.beforeConfirmation.expected.totalAmount)
  assert.equal(before.result.catalogMutated, false)
  assert.equal(before.result.serviceRevision, 3)

  const after = evaluatePricing({
    basis,
    boundServiceRevision: basis.serviceRevision,
    calculationId: life.afterConfirmation.calculationId,
    commissionId: conformance.ids.commissionId,
    currentCatalogRevision: basis.serviceRevision,
    customItems: life.afterConfirmation.request.customItems,
    path: 'authorized_quote',
    policySuggestions: life.afterConfirmation.policySuggestions,
    request: life.afterConfirmation.request,
  })
  assertValidV2('AuthorizedQuoteCalculationResult', after.result, 'after confirmation result')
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
  assert.equal(after.result.totalAmount.amount, life.afterConfirmation.expected.totalAmount)
  assert.equal(after.result.catalogMutated, false)
  assert.equal(after.result.serviceRevision, 3)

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
  assert.equal(bound.result.serviceRevision, 3)
  assert.equal(bound.result.totalAmount.amount, rev.expectedBoundRev3.totalAmount)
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
  assert.equal(freshPub.result.serviceRevision, 4)
  assert.equal(freshPub.result.totalAmount.amount, rev.expectedFreshRev4.totalAmount)
  assert.equal(
    freshPub.result.estimatedTurnaroundWorkingDays,
    rev.expectedFreshRev4.estimatedTurnaroundWorkingDays,
  )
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
})

function assertConformingResult(result, expected) {
  assert.equal(result.serviceRevision, expected.serviceRevision)
  assert.equal(result.addOnsSubtotal.amount, expected.addOnsSubtotal)
  assert.equal(result.totalAmount.amount, expected.totalAmount)
  assert.equal(result.additionalWorkingDays, expected.additionalWorkingDays)
  assert.equal(result.estimatedTurnaroundWorkingDays, expected.estimatedTurnaroundWorkingDays)
  assert.equal(result.pricingBasis.feeAdjustsDates, false)
  if (expected.canonicalAddOnIds) {
    assert.deepEqual(
      result.addOnLines.map(line => line.addOnId),
      expected.canonicalAddOnIds,
    )
  }
}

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
    additionalWorkingDays: order.expected.additionalWorkingDays,
    addOnsSubtotal: order.expected.addOnsSubtotal.amount,
    canonicalAddOnIds: order.expected.canonicalAddOnIds,
    estimatedTurnaroundWorkingDays: order.expected.estimatedTurnaroundWorkingDays,
    serviceRevision: 3,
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
