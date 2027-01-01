import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  findExcessRequiredFileFieldIndex,
  hasInvalidFieldBounds,
} from '../../request-form/v2/configuration-rules.mjs'

const readJson = (path, base = import.meta.url) =>
  JSON.parse(readFileSync(new URL(path, base), 'utf8'))

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)

const messagingSchemaDir = new URL('../../messaging/v2/schemas/', import.meta.url)
for (const file of globSync('*.schema.json', { cwd: fileURLToPath(messagingSchemaDir) })) {
  const schema = readJson(file, messagingSchemaDir)
  ajv.addSchema(schema)
  ajv.addSchema(schema, `https://schemas.beresin.example/messaging/v2/schemas/${file}`)
}

const requestFormSchema = readJson('../../request-form/v2/schemas/request-form.schema.json')
const lexicalTermsSchema = readJson('../../service-authoring/v2/schemas/lexical-terms.schema.json')
const serviceAuthoringSchema = readJson(
  '../../service-authoring/v2/schemas/service-authoring.schema.json',
)
const serviceAssistanceSchema = readJson('./schemas/service-assistance.schema.json')

ajv.addSchema(requestFormSchema)
ajv.addSchema(lexicalTermsSchema)
ajv.addSchema(serviceAuthoringSchema)
ajv.addSchema(serviceAssistanceSchema)

const validateCalendarDate = ajv.getSchema(`${requestFormSchema.$id}#/$defs/CalendarDate`)
assert.ok(validateCalendarDate, 'Missing RequestForm CalendarDate validator')
function getDefValidator(defName) {
  const uri = `${serviceAssistanceSchema.$id}#/$defs/${defName}`
  const validate = ajv.getSchema(uri)
  assert.ok(validate, `Missing schema definition ${defName}`)
  return validate
}

function assertSchemaValid(defName, value) {
  const validate = getDefValidator(defName)
  assert.equal(validate(value), true, `${defName}: ${JSON.stringify(validate.errors)}`)
}

const fixtures = readJson('./conformance-cases.json')
const env = fixtures.environment

const PRIVATE_GUIDANCE_SNIPPETS = [
  env.privatePolicyGuidance,
  env.serviceAgentGuidance,
  env.optionAgentGuidance,
].map(text => text.trim().toLowerCase())

const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 409, 422])
const PUBLIC_TARGET_FIELDS = new Set([
  'name',
  'summary',
  'offeredUsageRights',
  'termsDocument',
  'addOnGroups',
  'requestFormConfig',
])

const UNRESOLVED_STATUSES = new Set(['conflict', 'missing', 'unsupported'])

function sameSourceRef(a, b) {
  return a.kind === b.kind && a.id === b.id && a.revision === b.revision
}

function sameDestination(a, b) {
  if (a.kind !== b.kind) return false
  if (a.kind === 'new_service') return true
  return a.serviceId === b.serviceId && a.boundServiceRevision === b.boundServiceRevision
}

function collectStrings(value, out = []) {
  if (typeof value === 'string') {
    out.push(value.toLowerCase())
    return out
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out)
    return out
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectStrings(item, out)
  }
  return out
}

function problemResult(status, code, detail) {
  const problem = {
    type: `https://errors.beresin.example/${code}`,
    code,
    detail,
    status,
    title: code,
  }
  assert.equal(getDefValidator('SetupProblem')(problem), true)
  return {
    code,
    ok: false,
    problem,
    retryInference: !NON_RETRYABLE_STATUSES.has(status),
    status,
  }
}

function matchesBoundReadScope(request, boundCommand) {
  const bound = boundCommand.input
  const actual = request.input
  return (
    request.commandId === boundCommand.commandId &&
    request.mode === boundCommand.mode &&
    actual.workspaceId === bound.workspaceId &&
    actual.setupRunId === bound.setupRunId &&
    actual.policyRevision === bound.policyRevision &&
    actual.currency === bound.currency &&
    sameDestination(actual.destination, bound.destination) &&
    bound.selectedSources.some(ref => sameSourceRef(ref, request.source))
  )
}

const MISSING = Symbol('missing')

function resolveJsonPointer(root, pointer) {
  if (!root || typeof root !== 'object') return MISSING
  const segments = pointer
    .slice(1)
    .split('/')
    .map(segment => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
  let current = root
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9]\d*)$/.test(segment)) return MISSING
      const index = Number(segment)
      if (index >= current.length) return MISSING
      current = current[index]
    } else if (current && typeof current === 'object' && Object.hasOwn(current, segment)) {
      current = current[segment]
    } else {
      return MISSING
    }
  }
  return current
}

function sourceKey(ref) {
  return `${ref.kind}:${ref.id}:${ref.revision}`
}

function resolveSourceLocator(request, boundSources) {
  const record = boundSources?.[sourceKey(request.source)]
  if (!record) return null
  if (request.locator.kind === 'Block') {
    if (!record.blocks || !Object.hasOwn(record.blocks, request.locator.blockId)) return null
    return { passage: record.blocks[request.locator.blockId] }
  }
  const value = resolveJsonPointer(record.fields, request.locator.pointer)
  if (value === MISSING) return null
  return { value }
}

function buildSourceReadResponse(request, resolved) {
  if (request.locator.kind === 'Block') {
    return {
      passage: resolved.passage,
      source: request.source,
      locator: {
        blockId: request.locator.blockId,
        kind: 'Block',
        quote: resolved.passage,
      },
    }
  }
  return {
    locator: request.locator,
    source: request.source,
    value: resolved.value,
  }
}

function evaluateSourceRead(request, state) {
  if (!state.authenticatedWorker) {
    return problemResult(401, 'worker_authentication_required', 'Worker authentication required.')
  }
  if (!getDefValidator('SetupSourceReadRequest')(request)) {
    return problemResult(400, 'invalid_request', 'Invalid source read request.')
  }
  if (!matchesBoundReadScope(request, state.boundCommand)) {
    return problemResult(403, 'setup_access_denied', 'Setup source access denied.')
  }
  if (!state.runActive) {
    return problemResult(409, 'stale_setup_run', 'Setup run is no longer active.')
  }
  const resolved = resolveSourceLocator(request, state.boundSources)
  if (!resolved) {
    return problemResult(
      422,
      'invalid_setup_source_locator',
      'Source locator is missing or out of bounds.',
    )
  }
  const response = buildSourceReadResponse(request, resolved)
  if (!getDefValidator('SetupSourceReadResponse')(response)) {
    return problemResult(
      422,
      'invalid_setup_source_locator',
      'Source locator does not resolve to a supported value.',
    )
  }
  return { ok: true, response, status: 200, ...resolved }
}

function recordAddOnOption(option, addOnMap, addOnLinks) {
  if (addOnMap.has(option.addOnId)) return false
  addOnMap.set(option.addOnId, option)
  if (!option.linkedFormChoice) return true
  if (option.visibility !== 'client_selectable') return false
  const key = `${option.linkedFormChoice.fieldId}:${option.linkedFormChoice.optionId}`
  if (addOnLinks.has(key)) return false
  addOnLinks.set(key, option.addOnId)
  return true
}

function collectAddOnOptions(addOnGroups) {
  const seenGroups = new Set()
  const addOnMap = new Map()
  const addOnLinks = new Map()
  for (const group of addOnGroups ?? []) {
    if (seenGroups.has(group.groupId)) return null
    seenGroups.add(group.groupId)
    for (const option of group.options) {
      if (!recordAddOnOption(option, addOnMap, addOnLinks)) return null
    }
  }
  return { addOnLinks, addOnMap }
}

function collectLinkedFormChoices(requestFormConfig) {
  const linkedAddOnIds = new Map()
  for (const field of requestFormConfig?.fields ?? []) {
    if (field.answerType !== 'choice') continue
    for (const option of field.options) {
      if (!option.linkedAddOnId) continue
      if (linkedAddOnIds.has(option.linkedAddOnId)) return null
      linkedAddOnIds.set(option.linkedAddOnId, {
        fieldId: field.fieldId,
        optionId: option.optionId,
      })
    }
  }
  return linkedAddOnIds
}

function validateAddOnAndFormLinks(addOnGroups, requestFormConfig) {
  const indexedAddOns = collectAddOnOptions(addOnGroups)
  const linkedAddOnIds = collectLinkedFormChoices(requestFormConfig)
  if (!indexedAddOns || !linkedAddOnIds) return 'invalid_linked_form_choice'

  const formLinks = new Map()
  for (const [addOnId, link] of linkedAddOnIds) {
    const addOn = indexedAddOns.addOnMap.get(addOnId)
    const mismatched =
      !addOn ||
      addOn.visibility === 'quote_only' ||
      addOn.linkedFormChoice?.fieldId !== link.fieldId ||
      addOn.linkedFormChoice?.optionId !== link.optionId
    if (mismatched) return 'invalid_linked_form_choice'
    formLinks.set(`${link.fieldId}:${link.optionId}`, addOnId)
  }
  for (const [choiceKey, addOnId] of indexedAddOns.addOnLinks) {
    if (formLinks.get(choiceKey) !== addOnId) return 'invalid_linked_form_choice'
  }
  return null
}

function hasOutOfScopeCitation(entries, boundSources) {
  return entries.some(entry =>
    entry.evidence.some(citation => !boundSources.some(ref => sameSourceRef(ref, citation.source))),
  )
}

function citationResolvesInSource(citation, boundSources) {
  const record = boundSources?.[sourceKey(citation.source)]
  if (!record) return false
  if (citation.locator.kind === 'Block') {
    const passage =
      record.blocks && Object.hasOwn(record.blocks, citation.locator.blockId)
        ? record.blocks[citation.locator.blockId]
        : undefined
    return typeof passage === 'string' && passage.includes(citation.locator.quote)
  }
  return resolveJsonPointer(record.fields, citation.locator.pointer) !== MISSING
}

function hasUnresolvedCitation(entries, boundSources) {
  return entries.some(entry =>
    entry.evidence.some(citation => !citationResolvesInSource(citation, boundSources)),
  )
}

function extractRenderedText(node) {
  if (!node || typeof node !== 'object') return ''
  if (typeof node.text === 'string') return node.text
  if (!Array.isArray(node.children)) return ''
  return node.children.map(extractRenderedText).join('')
}

function collectRenderedContainerTexts(node, out = []) {
  if (!node || typeof node !== 'object' || !Array.isArray(node.children)) return out
  out.push(extractRenderedText(node).toLowerCase())
  for (const child of node.children) collectRenderedContainerTexts(child, out)
  return out
}

function copiesPrivateGuidance(suggestion, snippets) {
  if (!PUBLIC_TARGET_FIELDS.has(suggestion.targetField)) return false
  const strings = collectStrings(suggestion.proposedValue)
  if (suggestion.targetField === 'termsDocument') {
    collectRenderedContainerTexts(suggestion.proposedValue.root, strings)
  }
  return snippets.some(snippet => strings.some(text => text.includes(snippet)))
}
function hasFieldCurrencyMismatch(targetField, value, currency) {
  if (targetField === 'basePrice') {
    return value.currency !== currency
  }
  if (targetField !== 'addOnGroups') return false
  return value.some(group =>
    group.options.some(
      option =>
        option.unitRule.kind === 'fixed' && option.unitRule.unitAmount.currency !== currency,
    ),
  )
}

function evaluateProposedSuggestion(suggestion, currency, privateGuidanceSnippets) {
  if (copiesPrivateGuidance(suggestion, privateGuidanceSnippets)) {
    return problemResult(
      422,
      'private_guidance_copy_forbidden',
      'Public suggestion must not copy private guidance.',
    )
  }
  if (hasFieldCurrencyMismatch(suggestion.targetField, suggestion.proposedValue, currency)) {
    return problemResult(422, 'currency_mismatch', 'Currency does not match Workspace currency.')
  }
  return null
}

function hasDuplicateSuggestionIds(suggestions) {
  const seen = new Set()
  for (const suggestion of suggestions) {
    if (seen.has(suggestion.suggestionId)) return true
    seen.add(suggestion.suggestionId)
  }
  return false
}

function hasDuplicateIds(items, key) {
  const seen = new Set()
  for (const item of items) {
    if (seen.has(item[key])) return true
    seen.add(item[key])
  }
  return false
}

function validateRequestFormIdentifiersAndBounds(requestFormConfig) {
  if (!requestFormConfig) return null
  if (hasDuplicateIds(requestFormConfig.fields, 'fieldId')) {
    return 'invalid_linked_form_choice'
  }
  for (const field of requestFormConfig.fields) {
    if (field.answerType === 'choice' && hasDuplicateIds(field.options, 'optionId')) {
      return 'invalid_linked_form_choice'
    }
    if (hasInvalidFieldBounds(field, validateCalendarDate)) {
      return 'invalid_linked_form_choice'
    }
  }
  if (findExcessRequiredFileFieldIndex(requestFormConfig.fields) !== -1) {
    return 'invalid_linked_form_choice'
  }
  return null
}

function evaluateSuggestionResult(
  result,
  privateGuidanceSnippets = PRIVATE_GUIDANCE_SNIPPETS,
  boundSources = env.boundSources,
) {
  if (!getDefValidator('ServiceSetupSuggestionResult')(result)) {
    return problemResult(400, 'invalid_request', 'Invalid suggestion payload.')
  }
  if (result.setupRunId !== result.input.setupRunId) {
    return problemResult(400, 'invalid_request', 'Result setupRunId must match input setupRunId.')
  }
  if (hasDuplicateSuggestionIds(result.suggestions)) {
    return problemResult(400, 'invalid_request', 'Duplicate suggestionId in suggestion result.')
  }
  const selectedSources = result.input.selectedSources
  if (
    hasOutOfScopeCitation(result.suggestions, selectedSources) ||
    hasOutOfScopeCitation(result.unresolvedItems, selectedSources)
  ) {
    return problemResult(403, 'setup_access_denied', 'Citation source is outside run scope.')
  }
  if (
    hasUnresolvedCitation(result.suggestions, boundSources) ||
    hasUnresolvedCitation(result.unresolvedItems, boundSources)
  ) {
    return problemResult(
      422,
      'invalid_setup_source_locator',
      'Citation locator or quote does not match the bound source.',
    )
  }

  for (const suggestion of result.suggestions) {
    if (suggestion.status !== 'proposed') continue
    const error = evaluateProposedSuggestion(
      suggestion,
      result.input.currency,
      privateGuidanceSnippets,
    )
    if (error) return error
  }

  const addOnGroups = result.suggestions.find(s => s.targetField === 'addOnGroups')?.proposedValue
  const requestFormConfig = result.suggestions.find(
    s => s.targetField === 'requestFormConfig',
  )?.proposedValue
  const linkError = validateAddOnAndFormLinks(addOnGroups, requestFormConfig)
  if (linkError) {
    return problemResult(422, linkError, 'Invalid Request Form and Add-on link pairing.')
  }
  return { ok: true, status: 200 }
}

function currencyMismatchProblem() {
  return problemResult(422, 'currency_mismatch', 'Currency does not match Workspace currency.')
}

function evaluateDecisionEntry(entry, target, manualOverrides, currency) {
  if (!target || target.targetField !== entry.targetField) {
    return problemResult(422, 'invalid_suggestion_decision', 'Unknown suggestion target.')
  }
  if (entry.decision === 'accept') {
    if (target.status !== 'proposed') {
      return problemResult(
        422,
        'invalid_suggestion_decision',
        'Unresolved suggestion cannot be accepted directly.',
      )
    }
    if (
      !Object.hasOwn(manualOverrides, entry.targetField) &&
      hasFieldCurrencyMismatch(entry.targetField, target.proposedValue, currency)
    ) {
      return currencyMismatchProblem()
    }
  }
  if (
    entry.decision === 'edit' &&
    hasFieldCurrencyMismatch(entry.targetField, entry.editedValue, currency)
  ) {
    return currencyMismatchProblem()
  }
  return null
}

function evaluateDecisionEntries(applyRequest, suggestionMap, currency) {
  const manualOverrides = applyRequest.manualOverrides ?? {}
  const resolvedFields = new Set(Object.keys(manualOverrides))
  for (const [field, value] of Object.entries(manualOverrides)) {
    if (hasFieldCurrencyMismatch(field, value, currency)) {
      return { error: currencyMismatchProblem() }
    }
  }
  const seenSuggestionIds = new Set()
  const seenTargetFields = new Set()
  for (const entry of applyRequest.decisions) {
    if (seenSuggestionIds.has(entry.suggestionId) || seenTargetFields.has(entry.targetField)) {
      return {
        error: problemResult(422, 'invalid_suggestion_decision', 'Duplicate suggestion decision.'),
      }
    }
    seenSuggestionIds.add(entry.suggestionId)
    seenTargetFields.add(entry.targetField)
  }
  for (const entry of applyRequest.decisions) {
    const error = evaluateDecisionEntry(
      entry,
      suggestionMap.get(entry.suggestionId),
      manualOverrides,
      currency,
    )
    if (error) return { error }
    if (entry.decision === 'edit') resolvedFields.add(entry.targetField)
  }
  return { resolvedFields }
}

function findUnresolvedApplyError(suggestionResult, resolvedFields) {
  const blockedItem = suggestionResult.unresolvedItems.find(
    item =>
      item.blocksApply && !item.targetFields.some(targetField => resolvedFields.has(targetField)),
  )
  if (blockedItem) {
    return problemResult(
      422,
      'unresolved_setup_conflict',
      'Blocking unresolved setup item must be resolved before apply.',
    )
  }
  const blockedSuggestion = suggestionResult.suggestions.find(
    s => !s.optional && UNRESOLVED_STATUSES.has(s.status) && !resolvedFields.has(s.targetField),
  )
  if (blockedSuggestion) {
    return problemResult(
      422,
      'unresolved_setup_conflict',
      'Required unresolved suggestion needs manual correction.',
    )
  }
  return null
}

function checkApplyPreconditions(applyRequest, suggestionResult, state) {
  if (!getDefValidator('ApplyServiceSetupRequest')(applyRequest)) {
    return problemResult(400, 'invalid_request', 'Invalid apply request.')
  }
  if (
    state.workspaceId !== suggestionResult.input.workspaceId ||
    applyRequest.suggestionSetId !== suggestionResult.suggestionSetId ||
    !sameDestination(applyRequest.destination, suggestionResult.input.destination)
  ) {
    return problemResult(403, 'setup_access_denied', 'Suggestion set scope mismatch.')
  }
  if (!state.runActive || state.runStatus === 'discarded') {
    return problemResult(409, 'stale_setup_run', 'Setup run is no longer active.')
  }
  if (
    applyRequest.destination.kind === 'existing_service' &&
    applyRequest.destination.boundServiceRevision !== state.currentServiceRevision
  ) {
    return problemResult(409, 'service_changed', 'Service revision changed; review current state.')
  }
  if (applyRequest.expectedPolicyRevision !== state.currentPolicyRevision) {
    return problemResult(409, 'policy_changed', 'Workspace policy revision changed.')
  }
  return null
}

function resolveEffectiveReviewedValues(applyRequest, suggestionMap, currentDraft = {}) {
  const effective = new Map(Object.entries(currentDraft))
  for (const entry of applyRequest.decisions) {
    if (entry.decision === 'accept') {
      effective.set(entry.targetField, suggestionMap.get(entry.suggestionId).proposedValue)
    } else if (entry.decision === 'edit') {
      effective.set(entry.targetField, entry.editedValue)
    }
  }
  for (const [field, value] of Object.entries(applyRequest.manualOverrides ?? {})) {
    effective.set(field, value)
  }
  return effective
}

function evaluateApply(applyRequest, suggestionResult, state) {
  const preconditionError = checkApplyPreconditions(applyRequest, suggestionResult, state)
  if (preconditionError) return preconditionError
  if (hasDuplicateSuggestionIds(suggestionResult.suggestions)) {
    return problemResult(400, 'invalid_request', 'Duplicate suggestionId in suggestion result.')
  }
  const suggestionMap = new Map(suggestionResult.suggestions.map(s => [s.suggestionId, s]))
  const decisionOutcome = evaluateDecisionEntries(
    applyRequest,
    suggestionMap,
    suggestionResult.input.currency,
  )
  if (decisionOutcome.error) return decisionOutcome.error

  const unresolvedError = findUnresolvedApplyError(suggestionResult, decisionOutcome.resolvedFields)
  if (unresolvedError) return unresolvedError

  const effective = resolveEffectiveReviewedValues(applyRequest, suggestionMap, state.currentDraft)
  const formError = validateRequestFormIdentifiersAndBounds(effective.get('requestFormConfig'))
  if (formError) {
    return problemResult(422, formError, 'Invalid Request Form identifiers or bounds.')
  }
  const linkError = validateAddOnAndFormLinks(
    effective.get('addOnGroups'),
    effective.get('requestFormConfig'),
  )
  if (linkError) {
    return problemResult(422, linkError, 'Invalid Request Form and Add-on link pairing.')
  }

  return {
    nextServiceRevision: state.currentServiceRevision + 1,
    ok: true,
    published: state.publicService.published,
    serviceIntakeOpen: state.publicService.serviceIntakeOpen,
    status: 200,
  }
}

function evaluateDiscard(discardRequest, suggestionResult, state) {
  if (!getDefValidator('DiscardServiceSetupRequest')(discardRequest)) {
    return problemResult(400, 'invalid_request', 'Invalid discard request.')
  }
  if (
    state.workspaceId !== suggestionResult.input.workspaceId ||
    discardRequest.suggestionSetId !== suggestionResult.suggestionSetId ||
    !sameDestination(discardRequest.destination, suggestionResult.input.destination)
  ) {
    return problemResult(403, 'setup_access_denied', 'Suggestion set scope mismatch.')
  }
  return {
    ok: true,
    policyRevision: state.currentPolicyRevision,
    publicService: state.publicService,
    runActive: false,
    runStatus: 'discarded',
    serviceRevision: state.currentServiceRevision,
    status: 200,
  }
}
function evaluateProviderFailure(failureCode, state) {
  if (!getDefValidator('ServiceSetupFailureCode')(failureCode)) {
    return problemResult(400, 'invalid_request', 'Invalid setup failure code.')
  }
  const failed = problemResult(503, 'service_unavailable', 'Provider unavailable.')
  return {
    ...failed,
    failureCode,
    manualDraft: structuredClone(state.manualDraft),
    policyRevision: state.currentPolicyRevision,
    publicService: structuredClone(state.publicService),
    runActive: false,
    serviceRevision: state.currentServiceRevision,
  }
}

function evaluateManualSave(manualDraft, state) {
  if (manualDraft.serviceId !== state.publicService.serviceId) {
    return problemResult(403, 'setup_access_denied', 'Service scope mismatch.')
  }
  if (manualDraft.serviceRevision !== state.currentServiceRevision) {
    return problemResult(409, 'service_changed', 'Service revision changed; review current state.')
  }
  const nextRevision = state.currentServiceRevision + 1
  return {
    manualDraft: { ...structuredClone(manualDraft), serviceRevision: nextRevision },
    ok: true,
    publicService: structuredClone(state.publicService),
    serviceRevision: nextRevision,
    status: 200,
  }
}

function makeState(overrides = {}) {
  return {
    authenticatedWorker: true,
    boundCommand: fixtures.accepted.existingServiceInvocation,
    boundSources: env.boundSources,
    currentPolicyRevision: env.policyRevision,
    currentServiceRevision: env.boundServiceRevision,
    publicService: structuredClone(env.publicServiceSnapshot),
    runActive: true,
    runStatus: 'awaiting_review',
    workspaceId: env.workspaceId,
    ...overrides,
  }
}

test('accepts valid setup invocations, retry budget, source reads, suggestion artifact, apply, and discard', () => {
  const { accepted } = fixtures
  assertSchemaValid('InvokeServiceSetupCommand', accepted.existingServiceInvocation)
  assertSchemaValid('InvokeServiceSetupCommand', accepted.newServiceInvocation)
  assertSchemaValid('SetupRetryBudget', accepted.retryBudget)
  assertSchemaValid('SetupSourceReadRequest', accepted.sourceReadBlockRequest)
  assertSchemaValid('SetupSourceReadResponse', accepted.sourceReadBlockResponse)
  assertSchemaValid('SetupSourceReadRequest', accepted.sourceReadPolicyFieldRequest)
  assertSchemaValid('SetupSourceReadResponse', accepted.sourceReadPolicyFieldResponse)
  assertSchemaValid('ServiceSetupSuggestionResult', accepted.suggestionResult)
  assertSchemaValid('ApplyServiceSetupRequest', accepted.applyRequest)
  assertSchemaValid('DiscardServiceSetupRequest', accepted.discardRequest)

  const blockRead = evaluateSourceRead(accepted.sourceReadBlockRequest, makeState())
  assert.equal(blockRead.ok, true)
  assertSchemaValid('SetupSourceReadResponse', blockRead.response)
  assert.equal(blockRead.passage, accepted.sourceReadBlockResponse.passage)
  const fieldRead = evaluateSourceRead(accepted.sourceReadPolicyFieldRequest, makeState())
  assert.equal(fieldRead.ok, true)
  assertSchemaValid('SetupSourceReadResponse', fieldRead.response)
  assert.equal(fieldRead.value, accepted.sourceReadPolicyFieldResponse.value)
  const serviceNameReadReq = structuredClone(accepted.sourceReadPolicyFieldRequest)
  serviceNameReadReq.source = {
    id: env.serviceId,
    kind: 'DestinationServiceSnapshot',
    revision: env.boundServiceRevision,
  }
  serviceNameReadReq.locator.pointer = '/name'
  const serviceNameRead = evaluateSourceRead(serviceNameReadReq, makeState())
  assert.equal(serviceNameRead.ok, true)
  assertSchemaValid('SetupSourceReadResponse', serviceNameRead.response)
  assert.equal(serviceNameRead.value, env.publicServiceSnapshot.name)
  assert.equal(evaluateSuggestionResult(accepted.suggestionResult).ok, true)

  const applied = evaluateApply(accepted.applyRequest, accepted.suggestionResult, makeState())
  assert.equal(applied.ok, true)
  assert.equal(applied.nextServiceRevision, 3)
  assert.equal(applied.serviceIntakeOpen, false)
  assert.equal(applied.published, env.publicServiceSnapshot.published)

  const discarded = evaluateDiscard(accepted.discardRequest, accepted.suggestionResult, makeState())
  assert.equal(discarded.ok, true)
  assert.equal(discarded.runActive, false)
  assert.equal(discarded.runStatus, 'discarded')
  assert.equal(discarded.serviceRevision, env.boundServiceRevision)
  assert.deepEqual(discarded.publicService, env.publicServiceSnapshot)

  const applyAfterDiscard = evaluateApply(
    accepted.applyRequest,
    accepted.suggestionResult,
    makeState({ runActive: discarded.runActive, runStatus: discarded.runStatus }),
  )
  assert.equal(applyAfterDiscard.status, 409)
  assert.equal(applyAfterDiscard.code, 'stale_setup_run')
})

test('rejects wrong modes, Commission fields, external URLs, Brief sources, and empty selectedSources', () => {
  const validate = getDefValidator('InvokeServiceSetupCommand')
  for (const item of fixtures.rejected.schemaInvalidInvocations) {
    const candidate = structuredClone(fixtures.accepted.existingServiceInvocation)
    Object.assign(candidate, item.patch ?? {})
    Object.assign(candidate.input, item.inputPatch ?? {})
    assert.equal(validate(candidate), false, item.name)
  }
})

test('rejects private guidance reads, quote_only locators, caller quotes, and fallbackToLatest', () => {
  const validate = getDefValidator('SetupSourceReadRequest')
  for (const item of fixtures.rejected.schemaInvalidSourceReads) {
    const candidate = structuredClone(fixtures.accepted.sourceReadBlockRequest)
    if (item.locator) candidate.locator = item.locator
    Object.assign(candidate, item.extra ?? {})
    assert.equal(validate(candidate), false, item.name)
    const rejected = evaluateSourceRead(candidate, makeState())
    assert.equal(rejected.status, 400, item.name)
    assert.equal(rejected.code, 'invalid_request', item.name)
  }
})

test('denies unauthenticated, foreign Workspace, wrong revision, and stale setup source reads without retry', () => {
  const req = fixtures.accepted.sourceReadBlockRequest

  const unauth = evaluateSourceRead(req, makeState({ authenticatedWorker: false }))
  assert.equal(unauth.status, 401)
  assert.equal(unauth.code, 'worker_authentication_required')
  assert.equal(unauth.retryInference, false)

  const foreignReq = structuredClone(req)
  foreignReq.input.workspaceId = env.foreignWorkspaceId
  const foreign = evaluateSourceRead(foreignReq, makeState())
  assert.equal(foreign.status, 403)
  assert.equal(foreign.code, 'setup_access_denied')
  assert.equal(foreign.retryInference, false)

  const wrongRevisionReq = structuredClone(req)
  wrongRevisionReq.source.revision = 9
  const wrongRevision = evaluateSourceRead(wrongRevisionReq, makeState())
  assert.equal(wrongRevision.status, 403)
  assert.equal(wrongRevision.code, 'setup_access_denied')
  assert.equal(wrongRevision.retryInference, false)

  const stale = evaluateSourceRead(req, makeState({ runActive: false }))
  assert.equal(stale.status, 409)
  assert.equal(stale.code, 'stale_setup_run')
  assert.equal(stale.retryInference, false)

  const missingFieldReq = structuredClone(fixtures.accepted.sourceReadPolicyFieldRequest)
  missingFieldReq.locator.pointer = '/doesNotExist'
  assert.equal(getDefValidator('SetupSourceReadRequest')(missingFieldReq), true)
  const missingField = evaluateSourceRead(missingFieldReq, makeState())
  assert.equal(missingField.status, 422)
  assert.equal(missingField.code, 'invalid_setup_source_locator')
  assert.equal(missingField.retryInference, false)

  const missingBlockReq = structuredClone(req)
  missingBlockReq.locator.blockId = '41000000-0000-4000-8000-000000000099'
  const missingBlock = evaluateSourceRead(missingBlockReq, makeState())
  assert.equal(missingBlock.status, 422)
  assert.equal(missingBlock.code, 'invalid_setup_source_locator')
  assert.equal(missingBlock.retryInference, false)

  const outOfBoundsReq = structuredClone(fixtures.accepted.sourceReadPolicyFieldRequest)
  outOfBoundsReq.source = {
    id: env.serviceId,
    kind: 'DestinationServiceSnapshot',
    revision: env.boundServiceRevision,
  }
  outOfBoundsReq.locator.pointer = '/addOnGroups/1'
  const outOfBounds = evaluateSourceRead(outOfBoundsReq, makeState())
  assert.equal(outOfBounds.status, 422)
  assert.equal(outOfBounds.code, 'invalid_setup_source_locator')
  assert.equal(outOfBounds.retryInference, false)
  const arrayFieldReq = structuredClone(fixtures.accepted.sourceReadPolicyFieldRequest)
  arrayFieldReq.source = {
    id: env.serviceId,
    kind: 'DestinationServiceSnapshot',
    revision: env.boundServiceRevision,
  }
  arrayFieldReq.locator.pointer = '/addOnGroups'
  assert.equal(getDefValidator('SetupSourceReadRequest')(arrayFieldReq), true)
  const arrayField = evaluateSourceRead(arrayFieldReq, makeState())
  assert.equal(arrayField.status, 422)
  assert.equal(arrayField.code, 'invalid_setup_source_locator')
  assert.equal(arrayField.retryInference, false)

  const wrongLocatorKindReq = structuredClone(fixtures.accepted.sourceReadPolicyFieldRequest)
  wrongLocatorKindReq.locator = {
    blockId: '41000000-0000-4000-8000-000000000004',
    kind: 'Block',
  }
  const wrongLocatorKind = evaluateSourceRead(wrongLocatorKindReq, makeState())
  assert.equal(wrongLocatorKind.status, 422)
  assert.equal(wrongLocatorKind.code, 'invalid_setup_source_locator')
  assert.equal(wrongLocatorKind.retryInference, false)
})
test('rejects approval flags, publish/intake flags, private guidance targets, copied guidance, and bad links', () => {
  const base = fixtures.accepted.suggestionResult

  const approved = structuredClone(base)
  approved.approved = true
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(approved), false)

  const autoPublish = structuredClone(base)
  autoPublish.publishesService = true
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(autoPublish), false)

  const openIntake = structuredClone(base)
  openIntake.opensIntake = true
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(openIntake), false)

  const guidanceTarget = structuredClone(base)
  guidanceTarget.suggestions.push({
    evidence: [base.suggestions[0].evidence[0]],
    optional: true,
    origin: 'model_suggestion',
    proposedValue: env.privatePolicyGuidance,
    status: 'proposed',
    suggestionId: '90000000-0000-4000-8000-000000000099',
    targetField: 'privatePolicyGuidance',
  })
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(guidanceTarget), false)

  const copiedGuidance = structuredClone(base)
  copiedGuidance.suggestions[0].proposedValue = `Public text: ${env.privatePolicyGuidance}`
  assert.equal(evaluateSuggestionResult(copiedGuidance).code, 'private_guidance_copy_forbidden')

  const badPriceInForm = structuredClone(base)
  const formIdx = badPriceInForm.suggestions.findIndex(s => s.targetField === 'requestFormConfig')
  badPriceInForm.suggestions[formIdx].proposedValue.fields[0].options[0].unitRule = {
    kind: 'fixed',
    unitAmount: { amount: 150000, currency: 'IDR' },
  }
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(badPriceInForm), false)

  const duplicateLink = structuredClone(base)
  duplicateLink.suggestions[formIdx].proposedValue.fields[0].options.push({
    label: 'Include editable source files',
    linkedAddOnId: '81000000-0000-4000-8000-000000000001',
    optionId: '83000000-0000-4000-8000-000000000002',
  })
  assert.equal(evaluateSuggestionResult(duplicateLink).code, 'invalid_linked_form_choice')

  const addOnIdx = base.suggestions.findIndex(s => s.targetField === 'addOnGroups')

  const danglingAddOnLink = structuredClone(base)
  delete danglingAddOnLink.suggestions[formIdx].proposedValue.fields[0].options[0].linkedAddOnId
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(danglingAddOnLink), true)
  assert.equal(evaluateSuggestionResult(danglingAddOnLink).code, 'invalid_linked_form_choice')

  const duplicateAddOnChoiceLink = structuredClone(base)
  duplicateAddOnChoiceLink.suggestions[addOnIdx].proposedValue[0].options.push({
    additionalTurnaround: { enabled: false },
    addOnId: '81000000-0000-4000-8000-000000000002',
    defaultQuantity: 1,
    label: 'Editable vector files',
    maxQuantity: 1,
    visibility: 'client_selectable',
    linkedFormChoice: {
      fieldId: '82000000-0000-4000-8000-000000000001',
      optionId: '83000000-0000-4000-8000-000000000001',
    },
    unitRule: {
      kind: 'fixed',
      unitAmount: { amount: 200000, currency: 'IDR' },
    },
  })
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(duplicateAddOnChoiceLink), true)
  assert.equal(
    evaluateSuggestionResult(duplicateAddOnChoiceLink).code,
    'invalid_linked_form_choice',
  )

  const quoteOnlyLink = structuredClone(base)
  quoteOnlyLink.suggestions[addOnIdx].proposedValue[0].options[0].visibility = 'quote_only'
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(quoteOnlyLink), false)

  const conflictWithValue = structuredClone(base)
  const conflictIdx = conflictWithValue.suggestions.findIndex(s => s.status === 'conflict')
  conflictWithValue.suggestions[conflictIdx].proposedValue = { amount: 500000, currency: 'IDR' }
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(conflictWithValue), false)

  const unresolvedWithAmount = structuredClone(base)
  unresolvedWithAmount.unresolvedItems[0].amount = 100000
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(unresolvedWithAmount), false)

  const wrongCurrency = structuredClone(base)
  wrongCurrency.suggestions[addOnIdx].proposedValue[0].options[0].unitRule.unitAmount.currency =
    'USD'
  assert.equal(evaluateSuggestionResult(wrongCurrency).code, 'currency_mismatch')

  const outOfScopeCitation = structuredClone(base)
  outOfScopeCitation.suggestions[0].evidence[0].source.id = '40000000-0000-4000-8000-000000000099'

  const mismatchedRunId = structuredClone(base)
  mismatchedRunId.setupRunId = '50000000-0000-4000-8000-000000000099'
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(mismatchedRunId), true)
  assert.equal(evaluateSuggestionResult(mismatchedRunId).code, 'invalid_request')

  const duplicateSuggestionId = structuredClone(base)
  const addOnSuggestionId = duplicateSuggestionId.suggestions.find(
    s => s.targetField === 'addOnGroups',
  ).suggestionId
  const formSuggestion = duplicateSuggestionId.suggestions.find(
    s => s.targetField === 'requestFormConfig',
  )
  formSuggestion.suggestionId = addOnSuggestionId
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(duplicateSuggestionId), true)
  assert.equal(evaluateSuggestionResult(duplicateSuggestionId).code, 'invalid_request')
  assert.equal(
    evaluateApply(fixtures.accepted.applyRequest, duplicateSuggestionId, makeState()).code,
    'invalid_request',
  )
  assert.equal(evaluateSuggestionResult(outOfScopeCitation).code, 'setup_access_denied')

  const absentCitationQuote = structuredClone(base)
  absentCitationQuote.suggestions[0].evidence[0].locator.quote = 'Text absent from the source.'
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(absentCitationQuote), true)
  assert.equal(evaluateSuggestionResult(absentCitationQuote).code, 'invalid_setup_source_locator')

  const missingCitationBlock = structuredClone(base)
  missingCitationBlock.suggestions[0].evidence[0].locator.blockId =
    '41000000-0000-4000-8000-000000000099'
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(missingCitationBlock), true)
  assert.equal(evaluateSuggestionResult(missingCitationBlock).code, 'invalid_setup_source_locator')

  const absentUnresolvedQuote = structuredClone(base)
  absentUnresolvedQuote.unresolvedItems[0].evidence[0].locator.quote = 'Absent unresolved quote.'
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(absentUnresolvedQuote), true)
  assert.equal(evaluateSuggestionResult(absentUnresolvedQuote).code, 'invalid_setup_source_locator')

  const splitGuidanceTerms = structuredClone(base)
  const termsIdx = splitGuidanceTerms.suggestions.findIndex(s => s.targetField === 'termsDocument')
  const midpoint = Math.floor(env.privatePolicyGuidance.length / 2)
  splitGuidanceTerms.suggestions[termsIdx].proposedValue.root.children[0].children = [
    {
      type: 'text',
      detail: 0,
      format: 1,
      mode: 'normal',
      style: '',
      text: env.privatePolicyGuidance.slice(0, midpoint),
      version: 1,
    },
    {
      type: 'text',
      detail: 0,
      format: 0,
      mode: 'normal',
      style: '',
      text: env.privatePolicyGuidance.slice(midpoint),
      version: 1,
    },
  ]
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(splitGuidanceTerms), true)
  assert.equal(evaluateSuggestionResult(splitGuidanceTerms).code, 'private_guidance_copy_forbidden')

  const linkTitleGuidanceTerms = structuredClone(base)
  linkTitleGuidanceTerms.suggestions[termsIdx].proposedValue.root.children[0].children = [
    {
      type: 'link',
      rel: 'noopener noreferrer',
      target: '_blank',
      title: env.privatePolicyGuidance,
      url: 'https://example.com/terms',
      version: 1,
      children: [
        {
          type: 'text',
          detail: 0,
          format: 0,
          mode: 'normal',
          style: '',
          text: 'Terms details',
          version: 1,
        },
      ],
    },
  ]
  assert.equal(getDefValidator('ServiceSetupSuggestionResult')(linkTitleGuidanceTerms), true)
  assert.equal(
    evaluateSuggestionResult(linkTitleGuidanceTerms).code,
    'private_guidance_copy_forbidden',
  )
})
test('blocks direct accept of conflict, unresolved items, stale manual edits, and implicit publish/intake on apply', () => {
  const suggestionResult = fixtures.accepted.suggestionResult
  const baseApply = fixtures.accepted.applyRequest

  const directAcceptConflict = structuredClone(baseApply)
  directAcceptConflict.decisions[1] = {
    decision: 'accept',
    suggestionId: '90000000-0000-4000-8000-000000000002',
    targetField: 'basePrice',
  }
  assert.equal(
    evaluateApply(directAcceptConflict, suggestionResult, makeState()).code,
    'invalid_suggestion_decision',
  )

  const unresolvedChargeIdOnly = structuredClone(baseApply)
  const addOnDecisionIdx = unresolvedChargeIdOnly.decisions.findIndex(
    d => d.targetField === 'addOnGroups',
  )
  unresolvedChargeIdOnly.decisions[addOnDecisionIdx] = {
    decision: 'accept',
    suggestionId: '90000000-0000-4000-8000-000000000007',
    targetField: 'addOnGroups',
  }
  assert.equal(
    evaluateApply(unresolvedChargeIdOnly, suggestionResult, makeState()).code,
    'unresolved_setup_conflict',
  )

  const resolvedByOverrideWithoutId = structuredClone(unresolvedChargeIdOnly)
  resolvedByOverrideWithoutId.resolvedUnresolvedItemIds = []
  resolvedByOverrideWithoutId.manualOverrides = {
    addOnGroups: structuredClone(baseApply.decisions[addOnDecisionIdx].editedValue),
  }
  assert.equal(evaluateApply(resolvedByOverrideWithoutId, suggestionResult, makeState()).ok, true)

  const overrideCurrencyMismatch = structuredClone(baseApply)
  overrideCurrencyMismatch.manualOverrides = {
    basePrice: { amount: 60, currency: 'USD' },
  }
  assert.equal(
    evaluateApply(overrideCurrencyMismatch, suggestionResult, makeState()).code,
    'currency_mismatch',
  )

  const addOnEditCurrencyMismatch = structuredClone(baseApply)
  addOnEditCurrencyMismatch.decisions[
    addOnDecisionIdx
  ].editedValue[0].options[0].unitRule.unitAmount.currency = 'USD'
  assert.equal(
    evaluateApply(addOnEditCurrencyMismatch, suggestionResult, makeState()).code,
    'currency_mismatch',
  )

  const addOnOverrideCurrencyMismatch = structuredClone(baseApply)
  addOnOverrideCurrencyMismatch.manualOverrides = {
    addOnGroups: structuredClone(baseApply.decisions[addOnDecisionIdx].editedValue),
  }
  addOnOverrideCurrencyMismatch.manualOverrides.addOnGroups[0].options[0].unitRule.unitAmount.currency =
    'USD'
  assert.equal(
    evaluateApply(addOnOverrideCurrencyMismatch, suggestionResult, makeState()).code,
    'currency_mismatch',
  )

  const basePriceEditCurrencyMismatch = structuredClone(baseApply)
  const basePriceDecisionIdx = basePriceEditCurrencyMismatch.decisions.findIndex(
    d => d.targetField === 'basePrice',
  )
  basePriceEditCurrencyMismatch.decisions[basePriceDecisionIdx].editedValue.currency = 'USD'
  assert.equal(
    evaluateApply(basePriceEditCurrencyMismatch, suggestionResult, makeState()).code,
    'currency_mismatch',
  )

  const removedLinkedAddOn = structuredClone(baseApply)
  removedLinkedAddOn.decisions[addOnDecisionIdx].editedValue[0].options =
    removedLinkedAddOn.decisions[addOnDecisionIdx].editedValue[0].options.filter(
      option => option.addOnId !== '81000000-0000-4000-8000-000000000001',
    )
  assert.equal(getDefValidator('ApplyServiceSetupRequest')(removedLinkedAddOn), true)
  assert.equal(
    evaluateApply(removedLinkedAddOn, suggestionResult, makeState()).code,
    'invalid_linked_form_choice',
  )

  const discardFormKeepExisting = structuredClone(baseApply)
  const formDecisionIdx = discardFormKeepExisting.decisions.findIndex(
    d => d.targetField === 'requestFormConfig',
  )
  const formDecision = discardFormKeepExisting.decisions[formDecisionIdx]
  discardFormKeepExisting.decisions[formDecisionIdx] = {
    decision: 'discard',
    suggestionId: formDecision.suggestionId,
    targetField: formDecision.targetField,
  }
  assert.equal(getDefValidator('ApplyServiceSetupRequest')(discardFormKeepExisting), true)
  const existingForm = suggestionResult.suggestions.find(
    s => s.targetField === 'requestFormConfig',
  ).proposedValue
  assert.equal(
    evaluateApply(
      discardFormKeepExisting,
      suggestionResult,
      makeState({ currentDraft: { requestFormConfig: existingForm } }),
    ).ok,
    true,
  )
  assert.equal(
    evaluateApply(discardFormKeepExisting, suggestionResult, makeState()).code,
    'invalid_linked_form_choice',
  )

  const duplicateEditThenAccept = structuredClone(baseApply)
  const editedAddOnDecision = duplicateEditThenAccept.decisions[addOnDecisionIdx]
  duplicateEditThenAccept.decisions.push({
    decision: 'accept',
    suggestionId: editedAddOnDecision.suggestionId,
    targetField: editedAddOnDecision.targetField,
  })
  assert.equal(getDefValidator('ApplyServiceSetupRequest')(duplicateEditThenAccept), true)
  assert.equal(
    evaluateApply(duplicateEditThenAccept, suggestionResult, makeState()).code,
    'invalid_suggestion_decision',
  )

  const invalidFormBounds = structuredClone(baseApply)
  const formEditIdx = invalidFormBounds.decisions.findIndex(
    d => d.targetField === 'requestFormConfig',
  )
  const badBoundsForm = structuredClone(existingForm)
  badBoundsForm.fields[0].constraints = { maxSelections: 1, minSelections: 2 }
  invalidFormBounds.decisions[formEditIdx] = {
    decision: 'edit',
    editedValue: badBoundsForm,
    suggestionId: invalidFormBounds.decisions[formEditIdx].suggestionId,
    targetField: 'requestFormConfig',
  }
  assert.equal(getDefValidator('ApplyServiceSetupRequest')(invalidFormBounds), true)
  assert.equal(
    evaluateApply(invalidFormBounds, suggestionResult, makeState()).code,
    'invalid_linked_form_choice',
  )

  const distinctFieldIdForm = structuredClone(baseApply)
  const distinctIdForm = structuredClone(existingForm)
  const distinctIdField = structuredClone(distinctIdForm.fields[0])
  delete distinctIdField.options[0].linkedAddOnId
  distinctIdField.fieldId = '82000000-0000-4000-8000-000000000099'
  distinctIdForm.fields.push(distinctIdField)
  distinctFieldIdForm.decisions[formEditIdx] = {
    decision: 'edit',
    editedValue: distinctIdForm,
    suggestionId: distinctFieldIdForm.decisions[formEditIdx].suggestionId,
    targetField: 'requestFormConfig',
  }
  assert.equal(getDefValidator('ApplyServiceSetupRequest')(distinctFieldIdForm), true)
  assert.equal(evaluateApply(distinctFieldIdForm, suggestionResult, makeState()).ok, true)
  const duplicateFieldForm = structuredClone(distinctFieldIdForm)
  const duplicateField = duplicateFieldForm.decisions[formEditIdx].editedValue.fields[1]
  duplicateField.fieldId = distinctIdForm.fields[0].fieldId
  assert.equal(getDefValidator('ApplyServiceSetupRequest')(duplicateFieldForm), true)
  assert.equal(
    evaluateApply(duplicateFieldForm, suggestionResult, makeState()).code,
    'invalid_linked_form_choice',
  )
  const staleEdit = evaluateApply(
    baseApply,
    suggestionResult,
    makeState({ currentServiceRevision: 3 }),
  )
  assert.equal(staleEdit.status, 409)
  assert.equal(staleEdit.code, 'service_changed')

  const stalePolicy = evaluateApply(
    baseApply,
    suggestionResult,
    makeState({ currentPolicyRevision: 4 }),
  )
  assert.equal(stalePolicy.status, 409)
  assert.equal(stalePolicy.code, 'policy_changed')

  const foreignApply = evaluateApply(
    baseApply,
    suggestionResult,
    makeState({ workspaceId: env.foreignWorkspaceId }),
  )
  assert.equal(foreignApply.status, 403)
  assert.equal(foreignApply.code, 'setup_access_denied')

  const publishTrue = structuredClone(baseApply)
  publishTrue.publishIntent = true
  assert.equal(getDefValidator('ApplyServiceSetupRequest')(publishTrue), false)

  const intakeTrue = structuredClone(baseApply)
  intakeTrue.intakeIntent = true
  assert.equal(getDefValidator('ApplyServiceSetupRequest')(intakeTrue), false)
})

test('preserves manual edits and public projection unchanged on discard or provider failure', () => {
  const manualDraft = {
    serviceId: env.serviceId,
    serviceRevision: env.boundServiceRevision,
    summary: 'Designer manual edit preserved.',
  }
  const publicBefore = structuredClone(env.publicServiceSnapshot)

  const failedState = makeState({ manualDraft })
  const failedRun = evaluateProviderFailure('ProviderUnavailable', failedState)
  assert.equal(failedRun.ok, false)
  assert.equal(failedRun.status, 503)
  assert.equal(failedRun.code, 'service_unavailable')
  assert.equal(failedRun.runActive, false)
  assert.deepEqual(failedRun.manualDraft, manualDraft)
  assert.deepEqual(failedRun.publicService, publicBefore)
  assert.equal(failedRun.serviceRevision, env.boundServiceRevision)

  const readAfterFailure = evaluateSourceRead(
    fixtures.accepted.sourceReadBlockRequest,
    makeState({ runActive: failedRun.runActive }),
  )
  assert.equal(readAfterFailure.status, 409)
  assert.equal(readAfterFailure.code, 'stale_setup_run')

  const savedAfterFailure = evaluateManualSave(
    failedRun.manualDraft,
    makeState({
      currentServiceRevision: failedRun.serviceRevision,
      publicService: failedRun.publicService,
      runActive: failedRun.runActive,
    }),
  )
  assert.equal(savedAfterFailure.ok, true)
  assert.equal(savedAfterFailure.serviceRevision, env.boundServiceRevision + 1)
  assert.equal(savedAfterFailure.manualDraft.summary, manualDraft.summary)
  assert.deepEqual(savedAfterFailure.publicService, publicBefore)

  const discarded = evaluateDiscard(
    fixtures.accepted.discardRequest,
    fixtures.accepted.suggestionResult,
    makeState(),
  )
  assert.equal(discarded.ok, true)
  assert.equal(discarded.serviceRevision, env.boundServiceRevision)
  assert.deepEqual(discarded.publicService, publicBefore)
})
