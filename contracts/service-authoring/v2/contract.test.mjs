import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import { evaluatePricing, projectPublicBasis } from '../../pricing/v2/reference-pricing.mjs'
import {
  findExcessRequiredFileFieldIndex,
  hasInvalidFieldBounds,
} from '../../request-form/v2/configuration-rules.mjs'
import { createLexicalTermsEvaluator, exceedsCharacterLimit } from './lexical.mjs'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))
const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete']
const FORBIDDEN_PUBLIC_KEYS = new Set([
  'agentGuidance',
  'effectivePolicyRef',
  'fieldSources',
  'privatePolicyGuidance',
  'serviceAgentGuidance',
  'serviceOverridePolicyRevision',
  'sourcePolicyRef',
  'termsDocument',
  'workspaceDefaultPolicyRef',
  'workspaceId',
])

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
const getV2Validator = createBundleValidatorFactory(v2Bundle, 'v2/openapi.json')

const lexicalTermsSchema = readJson('./schemas/lexical-terms.schema.json')
const serviceAuthoringSchema = readJson('./schemas/service-authoring.schema.json')
const requestFormSchema = readJson('../../request-form/v2/schemas/request-form.schema.json')
const conformance = readJson('./conformance-cases.json')

const standaloneAjv = new Ajv2020({ allErrors: true, strict: true })
addFormats(standaloneAjv)

const messagingSchemaDir = new URL('../../messaging/v2/schemas/', import.meta.url)
const messagingSchemaFiles = globSync('*.schema.json', { cwd: fileURLToPath(messagingSchemaDir) })
for (const file of messagingSchemaFiles) {
  const schema = readJson(file, messagingSchemaDir)
  standaloneAjv.addSchema(schema)
  standaloneAjv.addSchema(schema, `https://schemas.beresin.example/messaging/v2/schemas/${file}`)
}
standaloneAjv.addSchema(requestFormSchema)
standaloneAjv.addSchema(lexicalTermsSchema)
standaloneAjv.addSchema(serviceAuthoringSchema)

const validateLexicalDoc = standaloneAjv.getSchema(lexicalTermsSchema.$id)
const validateResolvedLexicalDoc = standaloneAjv.getSchema(
  `${lexicalTermsSchema.$id}#/$defs/ResolvedLexicalTermsDocument`,
)
const validatePublicResolvedLexicalDoc = standaloneAjv.getSchema(
  `${lexicalTermsSchema.$id}#/$defs/PublicResolvedLexicalTermsDocument`,
)
const validateRequestForm = standaloneAjv.getSchema(requestFormSchema.$id)
const validateCalendarDate = standaloneAjv.getSchema(`${requestFormSchema.$id}#/$defs/CalendarDate`)
const validateCitation = standaloneAjv.getSchema(
  'https://schemas.beresin.example/messaging/v2/analysis-result.schema.json#/$defs/Citation',
)

assert.ok(validateLexicalDoc, 'Missing LexicalTermsDocument validator')
assert.ok(validateResolvedLexicalDoc, 'Missing ResolvedLexicalTermsDocument validator')
assert.ok(validatePublicResolvedLexicalDoc, 'Missing PublicResolvedLexicalTermsDocument validator')
assert.ok(validateRequestForm, 'Missing RequestFormConfiguration validator')
assert.ok(validateCalendarDate, 'Missing RequestForm CalendarDate validator')
assert.ok(validateCitation, 'Missing messaging v2 Citation validator')

function getAuthoringValidator(defName) {
  const uri = `${serviceAuthoringSchema.$id}#/$defs/${defName}`
  const validate = standaloneAjv.getSchema(uri)
  assert.ok(validate, `Missing standalone schema ${uri}`)
  return validate
}

function assertValidV2(schemaName, value, label = schemaName) {
  const validate = getV2Validator(schemaName)
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`)
}

function assertValidAuthoring(defName, value, label = defName) {
  const validate = getAuthoringValidator(defName)
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`)
}

function assertValidProblem(result, expectedStatus, expectedCode, expectedPointer) {
  assert.equal(result.ok, false)
  assert.equal(result.status, expectedStatus)
  assertValidV2('Problem', result.problem, `${expectedCode} problem`)
  assert.equal(result.problem.status, expectedStatus)
  assert.equal(result.problem.code, expectedCode)
  if (expectedPointer !== undefined) {
    assert.ok(Array.isArray(result.problem.errors) && result.problem.errors.length > 0)
    assert.equal(result.problem.errors[0].pointer, expectedPointer)
  }
}

// Derive allowlists directly from the published schemas to avoid hardcoded copies.
const ALLOWED_DYNAMIC_FIELDS = new Set(lexicalTermsSchema.$defs.DynamicFieldKey.enum)
const ALLOWED_TEXT_FORMATS = new Set(lexicalTermsSchema.$defs.TextFormatBitmask.enum)
const ALLOWED_CHOICE_OPTION_KEYS = new Set(
  Object.keys(requestFormSchema.$defs.RequestFormChoiceOption.properties),
)
const INCLUDED_REV_MIN = serviceAuthoringSchema.$defs.IncludedRevisionCount.minimum
const INCLUDED_REV_MAX = serviceAuthoringSchema.$defs.IncludedRevisionCount.maximum
const OFFERED_USAGE_RIGHTS_MAX =
  serviceAuthoringSchema.$defs.WorkspaceDefaultPolicy.properties.offeredUsageRights.maxLength
const PRIVATE_GUIDANCE_MAX =
  serviceAuthoringSchema.$defs.WorkspaceDefaultPolicy.properties.privatePolicyGuidance.maxLength
const PUBLIC_DESIGNER_NAME_MAX =
  serviceAuthoringSchema.$defs.WorkspaceDefaultPolicy.properties.publicDesignerName.maxLength
const { formatDynamicFieldValue, resolveLexicalDocument, validateLexicalDocument } =
  createLexicalTermsEvaluator({
    lexicalTermsSchema,
    problem,
    validateLexicalDoc,
  })

const SERVICE_MUTABLE_KEYS = new Set(
  Object.keys(v2Bundle.components.schemas.CreateWorkspaceServiceRequest.properties),
)
const SERVICE_UPDATE_KEYS = new Set(['expectedServiceRevision', ...SERVICE_MUTABLE_KEYS])
const SERVICE_REQUIRED_KEYS = v2Bundle.components.schemas.CreateWorkspaceServiceRequest.required
const POLICY_RULE_KEYS = [
  'includedRevisionCount',
  'offeredUsageRights',
  'termsDocument',
  'privatePolicyGuidance',
]
const WORKSPACE_POLICY_MUTABLE_KEYS = Object.keys(
  serviceAuthoringSchema.$defs.WorkspaceDefaultPolicyPatch.properties,
).filter(key => key !== 'expectedPolicyRevision')
const WORKSPACE_POLICY_PATCH_KEYS = new Set([
  'expectedPolicyRevision',
  ...WORKSPACE_POLICY_MUTABLE_KEYS,
])

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function validateNonDomainServiceFields(payload) {
  if (
    Object.hasOwn(payload, 'expectedServiceRevision') &&
    !getV2Validator('Revision')(payload.expectedServiceRevision)
  ) {
    return false
  }
  const nonDomain = {}
  for (const key of [
    'slug',
    'name',
    'summary',
    'serviceIntakeOpen',
    'basePrice',
    'baseEstimatedTurnaroundWorkingDays',
    'addOnGroups',
    'serviceAgentGuidance',
  ]) {
    if (Object.hasOwn(payload, key)) nonDomain[key] = payload[key]
  }
  return (
    Object.keys(nonDomain).length === 0 ||
    Boolean(getV2Validator('UpdateWorkspaceServiceRequest')(nonDomain))
  )
}

const POLICY_VALUE_VALIDATORS = {
  termsDocument: isPlainObject,
  includedRevisionCount: val => typeof val === 'number' && Number.isFinite(val),
  offeredUsageRights: val => typeof val === 'string',
  privatePolicyGuidance: val => val === null || typeof val === 'string',
}
const PATCH_VALUE_VALIDATORS = {
  ...POLICY_VALUE_VALIDATORS,
  publicDesignerName: val => typeof val === 'string',
}

function isStructuredPolicyRule(key, rule) {
  if (!isPlainObject(rule)) return false
  if (rule.mode === 'inherit') return true
  return (
    rule.mode === 'override' &&
    Object.hasOwn(rule, 'value') &&
    POLICY_VALUE_VALIDATORS[key](rule.value)
  )
}

function isStructuredPolicyConfiguration(config) {
  return (
    isPlainObject(config) &&
    Object.keys(config).length === POLICY_RULE_KEYS.length &&
    POLICY_RULE_KEYS.every(
      key => Object.hasOwn(config, key) && isStructuredPolicyRule(key, config[key]),
    )
  )
}

function sanitizeChoiceOptions(options) {
  const sanitized = []
  for (const option of options) {
    if (!isPlainObject(option)) return null
    const clean = {}
    for (const key of ALLOWED_CHOICE_OPTION_KEYS) {
      if (Object.hasOwn(option, key)) clean[key] = option[key]
    }
    sanitized.push(clean)
  }
  return sanitized
}

function sanitizeRequestFormField(field) {
  if (!isPlainObject(field)) return null
  if (field.answerType !== 'choice' || !Array.isArray(field.options)) return field
  const options = sanitizeChoiceOptions(field.options)
  return options === null ? null : { ...field, options }
}

function isStructuredRequestFormConfig(config) {
  if (
    !isPlainObject(config) ||
    Object.keys(config).length !== 2 ||
    config.schemaVersion !== 2 ||
    !Array.isArray(config.fields)
  ) {
    return false
  }
  const fields = config.fields.map(sanitizeRequestFormField)
  if (fields.includes(null)) return false
  return Boolean(
    getV2Validator('ServiceRequestFormAuthoringConfig')({
      fields,
      schemaVersion: 2,
    }),
  )
}

function isStructuredWorkspacePolicyPatch(patch) {
  return WORKSPACE_POLICY_MUTABLE_KEYS.every(
    key => !Object.hasOwn(patch, key) || PATCH_VALUE_VALIDATORS[key](patch[key]),
  )
}

function hasValidServiceWriteEnvelope(rawPayload, isCreate) {
  if (!isPlainObject(rawPayload)) return false
  const allowedKeys = isCreate ? SERVICE_MUTABLE_KEYS : SERVICE_UPDATE_KEYS
  if (!Object.keys(rawPayload).every(key => allowedKeys.has(key))) return false
  const hasExpectedFields = isCreate
    ? SERVICE_REQUIRED_KEYS.every(key => Object.hasOwn(rawPayload, key))
    : Object.keys(rawPayload).some(key => key !== 'expectedServiceRevision')
  if (!hasExpectedFields) return false
  return (
    !Object.hasOwn(rawPayload, 'expectedServiceRevision') ||
    Boolean(getV2Validator('Revision')(rawPayload.expectedServiceRevision))
  )
}

function validateServiceWriteWire(schemaName, rawPayload, isCreate) {
  if (!hasValidServiceWriteEnvelope(rawPayload, isCreate)) {
    return { error: problem(400, 'invalid_request') }
  }
  const payload = expandTermsRefs(rawPayload)
  if (getV2Validator(schemaName)(payload)) return { payload, wireValid: true }
  if (!validateNonDomainServiceFields(payload)) return { error: problem(400, 'invalid_request') }
  if (
    Object.hasOwn(payload, 'policyConfiguration') &&
    !isStructuredPolicyConfiguration(payload.policyConfiguration)
  ) {
    return { error: problem(400, 'invalid_request') }
  }
  if (
    Object.hasOwn(payload, 'requestFormConfig') &&
    !isStructuredRequestFormConfig(payload.requestFormConfig)
  ) {
    return { error: problem(400, 'invalid_request') }
  }
  return { payload, wireValid: false }
}

function validateWorkspacePolicyPatchWire(rawPatch) {
  if (!isPlainObject(rawPatch)) return { error: problem(400, 'invalid_request') }
  for (const key of Object.keys(rawPatch)) {
    if (!WORKSPACE_POLICY_PATCH_KEYS.has(key)) return { error: problem(400, 'invalid_request') }
  }
  const mutableFields = WORKSPACE_POLICY_MUTABLE_KEYS.filter(key => Object.hasOwn(rawPatch, key))
  if (mutableFields.length === 0) return { error: problem(400, 'invalid_request') }
  if (
    Object.hasOwn(rawPatch, 'expectedPolicyRevision') &&
    !getV2Validator('Revision')(rawPatch.expectedPolicyRevision)
  ) {
    return { error: problem(400, 'invalid_request') }
  }
  const patch = expandTermsRefs(rawPatch)
  if (getV2Validator('WorkspaceDefaultPolicyPatch')(patch)) {
    return { mutableFields, patch, wireValid: true }
  }
  if (!isStructuredWorkspacePolicyPatch(patch)) return { error: problem(400, 'invalid_request') }
  return { mutableFields, patch, wireValid: false }
}

function expandTermsRefs(value) {
  if (Array.isArray(value)) return value.map(expandTermsRefs)
  if (!value || typeof value !== 'object') return value
  if (typeof value.$terms === 'string') {
    const doc = conformance.termsDocuments[value.$terms]
    assert.ok(doc, `Unknown terms document fixture: ${value.$terms}`)
    return structuredClone(doc)
  }
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    out[key] = expandTermsRefs(item)
  }
  return out
}

function applyPointerMutation(target, pointer, value) {
  const segments = pointer.slice(1).split('/')
  let cursor = target
  for (let i = 0; i < segments.length - 1; i += 1) {
    const key = Array.isArray(cursor) ? Number(segments[i]) : segments[i]
    cursor = cursor[key]
  }
  const last = segments.at(-1)
  const lastKey = Array.isArray(cursor) ? Number(last) : last
  cursor[lastKey] = structuredClone(value)
}

function buildRejectedTermsDoc(entry) {
  const doc = structuredClone(conformance.termsDocuments.minimalTerms)
  for (const mutation of entry.mutations) {
    applyPointerMutation(doc, mutation.path, mutation.value)
  }
  return doc
}

function problem(status, code, pointer, message = code) {
  const body = { type: 'about:blank', code, status, title: code }
  if (pointer !== undefined) body.errors = [{ message, pointer }]
  return { ok: false, problem: body, status }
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
    for (const method of HTTP_METHODS) {
      if (pathItem[method]?.operationId === operationId) {
        return { method, operation: pathItem[method], routePath }
      }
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

function projectPublicResolvedTerms(resolvedTerms) {
  const copy = structuredClone(resolvedTerms)
  delete copy.sourcePolicyRef
  return copy
}

function collectResolvedBlocks(root) {
  const blocks = new Map()
  for (const block of root.children) {
    if (block.type === 'list') {
      for (const item of block.children) {
        blocks.set(item.blockId, renderResolvedInlineText(item.children))
      }
    } else {
      blocks.set(block.blockId, renderResolvedInlineText(block.children))
    }
  }
  return blocks
}

function renderResolvedInlineText(children) {
  let text = ''
  for (const child of children) {
    if (child.type === 'text') text += child.text
    else if (child.type === 'linebreak') text += '\n'
    else if (child.type === 'resolved-dynamic-field') text += child.renderedText
    else if (child.type === 'link') text += renderResolvedInlineText(child.children)
  }
  return text
}

function validatePolicyRule(rule, ptr, checkValue) {
  if (!rule || typeof rule !== 'object') return problem(422, 'invalid_policy_configuration', ptr)
  if (rule.mode === 'inherit') {
    for (const key of Object.keys(rule)) {
      if (key !== 'mode') return problem(422, 'invalid_policy_configuration', `${ptr}/${key}`)
    }
    return null
  }
  if (rule.mode !== 'override' || !('value' in rule)) {
    return problem(422, 'invalid_policy_configuration', ptr)
  }
  return checkValue(rule.value, `${ptr}/value`)
}

function validateIncludedRevisionCount(value, ptr) {
  const valid = Number.isInteger(value) && value >= INCLUDED_REV_MIN && value <= INCLUDED_REV_MAX
  return valid ? null : problem(422, 'invalid_policy_configuration', ptr)
}

function validateNonBlankText(value, ptr, maxLen) {
  const valid =
    typeof value === 'string' && !exceedsCharacterLimit(value, maxLen) && /\S/.test(value)
  return valid ? null : problem(422, 'invalid_policy_configuration', ptr)
}

function validateNullableGuidance(value, ptr) {
  if (value === null) return null
  return validateNonBlankText(value, ptr, PRIVATE_GUIDANCE_MAX)
}

function validatePolicyConfiguration(config, basePtr = '/policyConfiguration') {
  return (
    validatePolicyRule(
      config?.includedRevisionCount,
      `${basePtr}/includedRevisionCount`,
      validateIncludedRevisionCount,
    ) ??
    validatePolicyRule(config?.offeredUsageRights, `${basePtr}/offeredUsageRights`, (val, ptr) =>
      validateNonBlankText(val, ptr, OFFERED_USAGE_RIGHTS_MAX),
    ) ??
    validatePolicyRule(
      config?.termsDocument,
      `${basePtr}/termsDocument`,
      validateLexicalDocument,
    ) ??
    validatePolicyRule(
      config?.privatePolicyGuidance,
      `${basePtr}/privatePolicyGuidance`,
      validateNullableGuidance,
    )
  )
}

function validateCatalogCurrency(basePrice, addOnGroups, workspaceCurrency) {
  if (basePrice?.currency !== workspaceCurrency) {
    return problem(422, 'currency_mismatch', '/basePrice/currency')
  }
  for (const [gi, group] of addOnGroups.entries()) {
    for (const [oi, option] of group.options.entries()) {
      if (
        option.unitRule?.kind === 'fixed' &&
        option.unitRule.unitAmount?.currency !== workspaceCurrency
      ) {
        return problem(
          422,
          'currency_mismatch',
          `/addOnGroups/${gi}/options/${oi}/unitRule/unitAmount/currency`,
        )
      }
    }
  }
  return null
}

function validateRequestFormIdentifiersAndBounds(requestFormConfig) {
  const seenFields = new Set()
  for (const [fi, field] of requestFormConfig.fields.entries()) {
    const fieldPtr = `/requestFormConfig/fields/${fi}`
    if (seenFields.has(field.fieldId)) {
      return problem(422, 'invalid_linked_form_choice', `${fieldPtr}/fieldId`)
    }
    seenFields.add(field.fieldId)
    if (field.answerType === 'choice') {
      const seenOptions = new Set()
      for (const [oi, opt] of field.options.entries()) {
        if (seenOptions.has(opt.optionId)) {
          return problem(422, 'invalid_linked_form_choice', `${fieldPtr}/options/${oi}/optionId`)
        }
        seenOptions.add(opt.optionId)
      }
    }
    if (hasInvalidFieldBounds(field, validateCalendarDate)) {
      return problem(422, 'invalid_linked_form_choice', `${fieldPtr}/constraints`)
    }
  }
  const excessFileIndex = findExcessRequiredFileFieldIndex(requestFormConfig.fields)
  if (excessFileIndex !== -1) {
    return problem(
      422,
      'invalid_linked_form_choice',
      `/requestFormConfig/fields/${excessFileIndex}/required`,
    )
  }
  return null
}

function recordPricingOption(group, option, ptr, byId, pricingLinks) {
  if (byId.has(option.addOnId)) {
    return problem(422, 'invalid_linked_form_choice', `${ptr}/addOnId`)
  }
  byId.set(option.addOnId, { group, option, ptr })
  if (!option.linkedFormChoice) return null
  if (option.visibility !== 'client_selectable') {
    return problem(422, 'invalid_linked_form_choice', `${ptr}/linkedFormChoice`)
  }
  const key = `${option.linkedFormChoice.fieldId}:${option.linkedFormChoice.optionId}`
  if (pricingLinks.has(key)) {
    return problem(422, 'invalid_linked_form_choice', `${ptr}/linkedFormChoice`)
  }
  pricingLinks.set(key, { addOnId: option.addOnId, ptr: `${ptr}/linkedFormChoice` })
  return null
}

function indexPricingAddOns(addOnGroups) {
  const seenGroupIds = new Set()
  const byId = new Map()
  const pricingLinks = new Map()
  for (const [gi, group] of addOnGroups.entries()) {
    if (seenGroupIds.has(group.groupId)) {
      return { error: problem(422, 'invalid_linked_form_choice', `/addOnGroups/${gi}/groupId`) }
    }
    seenGroupIds.add(group.groupId)
    for (const [oi, option] of group.options.entries()) {
      const err = recordPricingOption(
        group,
        option,
        `/addOnGroups/${gi}/options/${oi}`,
        byId,
        pricingLinks,
      )
      if (err) return { error: err }
    }
  }
  return { byId, pricingLinks }
}

function validateChoiceOptionLinks(field, fi, byId, seenAddOns, formLinks) {
  for (const [oi, option] of field.options.entries()) {
    const optPtr = `/requestFormConfig/fields/${fi}/options/${oi}`
    for (const key of Object.keys(option)) {
      if (!ALLOWED_CHOICE_OPTION_KEYS.has(key)) {
        return problem(422, 'invalid_linked_form_choice', `${optPtr}/${key}`)
      }
    }
    if (option.linkedAddOnId === undefined) continue
    const linkPtr = `${optPtr}/linkedAddOnId`
    if (seenAddOns.has(option.linkedAddOnId)) {
      return problem(422, 'invalid_linked_form_choice', linkPtr)
    }
    seenAddOns.add(option.linkedAddOnId)
    const target = byId.get(option.linkedAddOnId)
    if (!target || target.option.visibility !== 'client_selectable') {
      return problem(422, 'invalid_linked_form_choice', linkPtr)
    }
    const expectedChoice = target.option.linkedFormChoice
    if (
      !expectedChoice ||
      expectedChoice.fieldId !== field.fieldId ||
      expectedChoice.optionId !== option.optionId
    ) {
      return problem(422, 'invalid_linked_form_choice', linkPtr)
    }
    formLinks.set(`${field.fieldId}:${option.optionId}`, option.linkedAddOnId)
  }
  return null
}

function validateLinkedChoiceParity(addOnGroups, requestFormConfig) {
  const formErr = validateRequestFormIdentifiersAndBounds(requestFormConfig)
  if (formErr) return formErr
  const indexed = indexPricingAddOns(addOnGroups)
  if (indexed.error) return indexed.error

  const seenAddOns = new Set()
  const formLinks = new Map()
  for (const [fi, field] of requestFormConfig.fields.entries()) {
    if (field.answerType !== 'choice') continue
    const err = validateChoiceOptionLinks(field, fi, indexed.byId, seenAddOns, formLinks)
    if (err) return err
  }
  for (const [choiceKey, link] of indexed.pricingLinks.entries()) {
    if (formLinks.get(choiceKey) !== link.addOnId) {
      return problem(422, 'invalid_linked_form_choice', link.ptr)
    }
  }
  return null
}

function runPricingCalculation(basis, path, request, extras = {}) {
  const res = evaluatePricing({
    basis,
    boundServiceRevision: path === 'public_estimate' ? undefined : basis.serviceRevision,
    calculationId: extras.calculationId,
    commissionId: extras.commissionId,
    currentCatalogRevision: extras.latestServiceRevision ?? basis.serviceRevision,
    customItems: request.customItems ?? [],
    path,
    policySuggestions: extras.policySuggestions ?? [],
    request,
  })
  return res.ok ? res : { ok: false, problem: res.problem, status: res.status }
}

function resolveEffectivePolicy(workspacePolicy, service, termsBasePtr) {
  const cfg = service.policyConfiguration
  const pick = (field, rule) =>
    rule.mode === 'override'
      ? { source: 'service_override', value: structuredClone(rule.value) }
      : { source: 'workspace_default', value: structuredClone(workspacePolicy[field]) }

  const revCount = pick('includedRevisionCount', cfg.includedRevisionCount)
  const usageRights = pick('offeredUsageRights', cfg.offeredUsageRights)
  const termsDoc = pick('termsDocument', cfg.termsDocument)
  const guidance = pick('privatePolicyGuidance', cfg.privatePolicyGuidance)
  const hasOverride = [revCount, usageRights, termsDoc, guidance].some(
    entry => entry.source === 'service_override',
  )
  const effectivePolicyRef = {
    id: service.serviceId,
    kind: 'ServicePolicy',
    revision: service.serviceRevision,
  }
  const basePtr =
    termsBasePtr ??
    (cfg.termsDocument.mode === 'override'
      ? '/policyConfiguration/termsDocument/value'
      : '/termsDocument')
  const resolvedTerms = resolveLexicalDocument(termsDoc.value, {
    basePtr,
    serviceRevision: service.serviceRevision,
    sourcePolicyRef: effectivePolicyRef,
    source: {
      baseEstimatedTurnaroundWorkingDays: service.baseEstimatedTurnaroundWorkingDays,
      basePrice: service.basePrice,
      includedRevisionCount: revCount.value,
      publicDesignerName: workspacePolicy.publicDesignerName,
      serviceName: service.name,
    },
  })
  if (resolvedTerms.error) return { error: resolvedTerms.error }
  return {
    value: {
      effectivePolicyRef,
      includedRevisionCount: revCount.value,
      offeredUsageRights: usageRights.value,
      privatePolicyGuidance: guidance.value,
      resolvedTerms: resolvedTerms.value,
      serviceOverridePolicyRevision: hasOverride ? service.serviceOverrideRevision : null,
      termsDocument: termsDoc.value,
      fieldSources: {
        includedRevisionCount: revCount.source,
        offeredUsageRights: usageRights.source,
        privatePolicyGuidance: guidance.source,
        termsDocument: termsDoc.source,
      },
      workspaceDefaultPolicyRef: {
        id: workspacePolicy.policyId,
        kind: 'ServicePolicy',
        revision: workspacePolicy.policyRevision,
      },
    },
  }
}

function buildRevisionSnapshotData(workspace, workspacePolicy, service, recordedAt, termsBasePtr) {
  const effectivePolicyResult = resolveEffectivePolicy(workspacePolicy, service, termsBasePtr)
  if (effectivePolicyResult.error) return { error: effectivePolicyResult.error }
  const effectivePolicy = effectivePolicyResult.value
  const pricingBasis = {
    addOnGroups: structuredClone(service.addOnGroups),
    baseEstimatedTurnaroundWorkingDays: service.baseEstimatedTurnaroundWorkingDays,
    basePrice: structuredClone(service.basePrice),
    effectivePolicyRef: structuredClone(effectivePolicy.effectivePolicyRef),
    serviceId: service.serviceId,
    serviceRevision: service.serviceRevision,
  }
  if (service.serviceAgentGuidance !== null) {
    pricingBasis.agentGuidance = service.serviceAgentGuidance
  }
  const requestForm = {
    fields: structuredClone(service.requestFormConfig.fields),
    schemaVersion: 2,
    serviceId: service.serviceId,
    serviceRevision: service.serviceRevision,
  }
  return {
    value: {
      name: service.name,
      effectivePolicy,
      policyConfiguration: structuredClone(service.policyConfiguration),
      pricingBasis,
      publicDesignerName: workspacePolicy.publicDesignerName,
      recordedAt,
      requestForm,
      serviceAgentGuidance: service.serviceAgentGuidance,
      serviceId: service.serviceId,
      serviceIntakeOpen: service.serviceIntakeOpen,
      serviceRevision: service.serviceRevision,
      slug: service.slug,
      summary: service.summary,
      workspaceId: workspace.workspaceId,
    },
  }
}

function hasAnyServiceOverride(policyConfiguration) {
  return Object.values(policyConfiguration).some(rule => rule.mode === 'override')
}

function createAuthoringEngine() {
  const workspace = structuredClone(conformance.workspace)
  let workspacePolicy = expandTermsRefs(conformance.workspaceDefaultPolicy)
  const services = new Map()
  const commissions = new Map()
  const frozenProposals = new Map()

  const toAuthorizedRecord = service => {
    const snap = service.revisions.get(service.serviceRevision)
    return {
      name: snap.name,
      archivedAt: service.archivedAt,
      createdAt: service.createdAt,
      effectivePolicy: structuredClone(snap.effectivePolicy),
      policyConfiguration: structuredClone(snap.policyConfiguration),
      pricingBasis: structuredClone(snap.pricingBasis),
      requestForm: structuredClone(snap.requestForm),
      serviceAgentGuidance: snap.serviceAgentGuidance,
      serviceId: snap.serviceId,
      serviceIntakeOpen: snap.serviceIntakeOpen,
      serviceRevision: snap.serviceRevision,
      slug: snap.slug,
      summary: snap.summary,
      updatedAt: service.updatedAt,
      workspaceId: snap.workspaceId,
      workspaceIntakeOpen: workspace.workspaceIntakeOpen,
    }
  }

  const getWorkspaceDefaultPolicy = actorWorkspaceId => {
    if (actorWorkspaceId !== workspace.workspaceId) return problem(404, 'not_found')
    return { ok: true, result: structuredClone(workspacePolicy), status: 200 }
  }

  const validateWorkspacePolicyPatchFields = patch => {
    const validators = [
      [
        'publicDesignerName',
        val => validateNonBlankText(val, '/publicDesignerName', PUBLIC_DESIGNER_NAME_MAX),
      ],
      [
        'includedRevisionCount',
        val => validateIncludedRevisionCount(val, '/includedRevisionCount'),
      ],
      [
        'offeredUsageRights',
        val => validateNonBlankText(val, '/offeredUsageRights', OFFERED_USAGE_RIGHTS_MAX),
      ],
      ['termsDocument', val => validateLexicalDocument(val, '/termsDocument')],
      ['privatePolicyGuidance', val => validateNullableGuidance(val, '/privatePolicyGuidance')],
    ]
    for (const [field, check] of validators) {
      if (!(field in patch)) continue
      const err = check(patch[field])
      if (err) return err
    }
    return null
  }

  const stageAffectedServices = (nextWorkspacePolicy, changedFields, now) => {
    const designerNameChanged = changedFields.includes('publicDesignerName')
    const policyFieldsChanged = changedFields.filter(field => field !== 'publicDesignerName')
    const staged = []
    for (const service of services.values()) {
      if (service.archivedAt !== null) continue
      const inheritsChanged =
        designerNameChanged ||
        policyFieldsChanged.some(field => service.policyConfiguration[field].mode === 'inherit')
      if (!inheritsChanged) continue
      const nextRevision = service.serviceRevision + 1
      const snapResult = buildRevisionSnapshotData(
        workspace,
        nextWorkspacePolicy,
        { ...service, serviceRevision: nextRevision, updatedAt: now },
        now,
      )
      if (snapResult.error) return { error: snapResult.error }
      staged.push({ nextRevision, service, snapshot: snapResult.value })
    }
    return { staged }
  }

  const updateWorkspaceDefaultPolicy = (actorWorkspaceId, rawPatch, now) => {
    if (actorWorkspaceId !== workspace.workspaceId) return problem(404, 'not_found')
    const wire = validateWorkspacePolicyPatchWire(rawPatch)
    if (wire.error) return wire.error
    const { mutableFields, patch, wireValid } = wire
    if (
      patch.expectedPolicyRevision !== undefined &&
      patch.expectedPolicyRevision !== workspacePolicy.policyRevision
    ) {
      return problem(409, 'policy_revision_conflict')
    }
    const validationErr = validateWorkspacePolicyPatchFields(patch)
    if (validationErr) return validationErr
    if (!wireValid) return problem(400, 'invalid_request')

    const changedFields = mutableFields.filter(
      field => !isDeepStrictEqual(workspacePolicy[field], patch[field]),
    )
    if (changedFields.length === 0) {
      return {
        ok: true,
        status: 200,
        result: {
          advancedInheritingServiceIds: [],
          workspaceDefaultPolicy: structuredClone(workspacePolicy),
        },
      }
    }
    const nextWorkspacePolicy = {
      ...workspacePolicy,
      ...Object.fromEntries(changedFields.map(field => [field, structuredClone(patch[field])])),
      policyRevision: workspacePolicy.policyRevision + 1,
      updatedAt: now,
    }
    const stagedResult = stageAffectedServices(nextWorkspacePolicy, changedFields, now)
    if (stagedResult.error) return stagedResult.error

    workspacePolicy = nextWorkspacePolicy
    const advancedInheritingServiceIds = []
    for (const { nextRevision, service, snapshot } of stagedResult.staged) {
      service.serviceRevision = nextRevision
      service.updatedAt = now
      service.revisions.set(nextRevision, snapshot)
      advancedInheritingServiceIds.push(service.serviceId)
    }
    return {
      ok: true,
      status: 200,
      result: {
        advancedInheritingServiceIds,
        workspaceDefaultPolicy: structuredClone(workspacePolicy),
      },
    }
  }

  const updateWorkspaceDesignerName = (actorWorkspaceId, publicDesignerName, now) =>
    updateWorkspaceDefaultPolicy(actorWorkspaceId, { publicDesignerName }, now)

  const listWorkspaceServices = actorWorkspaceId => {
    if (actorWorkspaceId !== workspace.workspaceId) return problem(404, 'not_found')
    const items = [...services.values()].map(toAuthorizedRecord)
    return { ok: true, result: { items }, status: 200 }
  }

  const createWorkspaceService = (actorWorkspaceId, rawPayload, ids, now) => {
    if (actorWorkspaceId !== workspace.workspaceId) return problem(404, 'not_found')
    const wire = validateServiceWriteWire('CreateWorkspaceServiceRequest', rawPayload, true)
    if (wire.error) return wire.error
    const { payload, wireValid } = wire
    for (const existing of services.values()) {
      if (existing.slug === payload.slug) return problem(409, 'service_slug_conflict')
    }
    const validationErr =
      validateCatalogCurrency(payload.basePrice, payload.addOnGroups, workspacePolicy.currency) ??
      validatePolicyConfiguration(payload.policyConfiguration) ??
      validateLinkedChoiceParity(payload.addOnGroups, payload.requestFormConfig)
    if (validationErr) return validationErr
    if (!wireValid) return problem(400, 'invalid_request')

    const service = {
      name: payload.name,
      addOnGroups: structuredClone(payload.addOnGroups),
      archivedAt: null,
      baseEstimatedTurnaroundWorkingDays: payload.baseEstimatedTurnaroundWorkingDays,
      basePrice: structuredClone(payload.basePrice),
      createdAt: now,
      policyConfiguration: structuredClone(payload.policyConfiguration),
      requestFormConfig: structuredClone(payload.requestFormConfig),
      revisions: new Map(),
      serviceAgentGuidance: payload.serviceAgentGuidance,
      serviceId: ids.serviceId,
      serviceIntakeOpen: payload.serviceIntakeOpen,
      serviceOverrideRevision: hasAnyServiceOverride(payload.policyConfiguration) ? 1 : 0,
      serviceRevision: 1,
      slug: payload.slug,
      summary: payload.summary,
      updatedAt: now,
    }
    const snapResult = buildRevisionSnapshotData(workspace, workspacePolicy, service, now)
    if (snapResult.error) return snapResult.error
    service.revisions.set(1, snapResult.value)
    services.set(service.serviceId, service)
    return { ok: true, result: toAuthorizedRecord(service), status: 201 }
  }

  const getWorkspaceService = (actorWorkspaceId, serviceId) => {
    const service = services.get(serviceId)
    if (actorWorkspaceId !== workspace.workspaceId || !service) return problem(404, 'not_found')
    return { ok: true, result: toAuthorizedRecord(service), status: 200 }
  }

  const hasSlugConflict = (slug, ignoreServiceId = null) =>
    [...services.values()].some(
      existing => existing.serviceId !== ignoreServiceId && existing.slug === slug,
    )

  const buildServiceCandidate = (service, patch) => ({
    name: Object.hasOwn(patch, 'name') ? patch.name : service.name,
    addOnGroups: Object.hasOwn(patch, 'addOnGroups') ? patch.addOnGroups : service.addOnGroups,
    basePrice: Object.hasOwn(patch, 'basePrice') ? patch.basePrice : service.basePrice,
    slug: Object.hasOwn(patch, 'slug') ? patch.slug : service.slug,
    summary: Object.hasOwn(patch, 'summary') ? patch.summary : service.summary,
    baseEstimatedTurnaroundWorkingDays: Object.hasOwn(patch, 'baseEstimatedTurnaroundWorkingDays')
      ? patch.baseEstimatedTurnaroundWorkingDays
      : service.baseEstimatedTurnaroundWorkingDays,
    policyConfiguration: Object.hasOwn(patch, 'policyConfiguration')
      ? patch.policyConfiguration
      : service.policyConfiguration,
    requestFormConfig: Object.hasOwn(patch, 'requestFormConfig')
      ? patch.requestFormConfig
      : service.requestFormConfig,
    serviceAgentGuidance: Object.hasOwn(patch, 'serviceAgentGuidance')
      ? patch.serviceAgentGuidance
      : service.serviceAgentGuidance,
    serviceIntakeOpen: Object.hasOwn(patch, 'serviceIntakeOpen')
      ? patch.serviceIntakeOpen
      : service.serviceIntakeOpen,
  })

  const updateWorkspaceService = (actorWorkspaceId, serviceId, rawPatch, now) => {
    const service = services.get(serviceId)
    if (actorWorkspaceId !== workspace.workspaceId || !service) return problem(404, 'not_found')
    if (service.archivedAt !== null) return problem(409, 'service_archived')

    const wire = validateServiceWriteWire('UpdateWorkspaceServiceRequest', rawPatch, false)
    if (wire.error) return wire.error
    const { payload: patch, wireValid } = wire
    if (
      patch.expectedServiceRevision !== undefined &&
      patch.expectedServiceRevision !== service.serviceRevision
    ) {
      return problem(409, 'service_revision_conflict')
    }
    if (patch.slug !== undefined && hasSlugConflict(patch.slug, serviceId)) {
      return problem(409, 'service_slug_conflict')
    }

    const candidate = buildServiceCandidate(service, patch)
    const validationErr =
      validateCatalogCurrency(
        candidate.basePrice,
        candidate.addOnGroups,
        workspacePolicy.currency,
      ) ??
      validatePolicyConfiguration(candidate.policyConfiguration) ??
      validateLinkedChoiceParity(candidate.addOnGroups, candidate.requestFormConfig)
    if (validationErr) return validationErr
    if (!wireValid) return problem(400, 'invalid_request')

    const overrideChanged = !isDeepStrictEqual(
      candidate.policyConfiguration,
      service.policyConfiguration,
    )
    const nextRevision = service.serviceRevision + 1
    const nextOverrideRevision =
      overrideChanged && hasAnyServiceOverride(candidate.policyConfiguration)
        ? service.serviceOverrideRevision + 1
        : service.serviceOverrideRevision
    const nextService = {
      ...service,
      ...structuredClone(candidate),
      serviceOverrideRevision: nextOverrideRevision,
      serviceRevision: nextRevision,
      updatedAt: now,
    }
    const snapResult = buildRevisionSnapshotData(workspace, workspacePolicy, nextService, now)
    if (snapResult.error) return snapResult.error

    Object.assign(service, structuredClone(candidate))
    service.serviceRevision = nextRevision
    service.serviceOverrideRevision = nextOverrideRevision
    service.updatedAt = now
    service.revisions.set(nextRevision, snapResult.value)
    return { ok: true, result: toAuthorizedRecord(service), status: 200 }
  }

  const archiveWorkspaceService = (actorWorkspaceId, serviceId, now) => {
    const service = services.get(serviceId)
    if (actorWorkspaceId !== workspace.workspaceId || !service) return problem(404, 'not_found')
    if (service.archivedAt === null) service.archivedAt = now
    return { ok: true, status: 204 }
  }

  const getWorkspaceServiceRevision = (actorWorkspaceId, serviceId, serviceRevision) => {
    const service = services.get(serviceId)
    if (actorWorkspaceId !== workspace.workspaceId || !service) return problem(404, 'not_found')
    const snap = service.revisions.get(serviceRevision)
    if (!snap) return problem(404, 'not_found')
    const { publicDesignerName: _publicDesignerName, ...wireSnap } = snap
    return {
      ok: true,
      status: 200,
      result: {
        ...structuredClone(wireSnap),
        isLatestRevision: serviceRevision === service.serviceRevision,
        latestServiceRevision: service.serviceRevision,
      },
    }
  }

  const findActiveServiceBySlug = (designerSlug, serviceSlug) => {
    if (designerSlug !== workspace.designerSlug) return null
    for (const service of services.values()) {
      if (service.slug === serviceSlug && service.archivedAt === null) return service
    }
    return null
  }

  const getPublicServiceDetail = (designerSlug, serviceSlug) => {
    const service = findActiveServiceBySlug(designerSlug, serviceSlug)
    if (!service) return problem(404, 'not_found')
    const snap = service.revisions.get(service.serviceRevision)
    return {
      ok: true,
      status: 200,
      result: {
        name: snap.name,
        designerSlug: workspace.designerSlug,
        pricingBasis: projectPublicBasis(snap.pricingBasis),
        publicDesignerName: snap.publicDesignerName,
        requestForm: structuredClone(snap.requestForm),
        serviceId: snap.serviceId,
        serviceIntakeOpen: snap.serviceIntakeOpen,
        serviceRevision: snap.serviceRevision,
        serviceSlug: snap.slug,
        summary: snap.summary,
        workspaceIntakeOpen: workspace.workspaceIntakeOpen,
        effectivePolicy: {
          includedRevisionCount: snap.effectivePolicy.includedRevisionCount,
          offeredUsageRights: snap.effectivePolicy.offeredUsageRights,
          resolvedTerms: projectPublicResolvedTerms(snap.effectivePolicy.resolvedTerms),
        },
      },
    }
  }

  const calculatePublicEstimate = (designerSlug, serviceSlug, request) => {
    const service = findActiveServiceBySlug(designerSlug, serviceSlug)
    if (!service) return problem(404, 'not_found')
    if (!getV2Validator('PublicEstimateRequest')(request)) return problem(400, 'invalid_request')
    if (request.serviceRevision !== service.serviceRevision) return problem(409, 'service_changed')
    const snap = service.revisions.get(service.serviceRevision)
    return runPricingCalculation(snap.pricingBasis, 'public_estimate', request, {
      latestServiceRevision: service.serviceRevision,
    })
  }

  const getCommissionBasisRecord = commissionId => {
    const commission = commissions.get(commissionId)
    assert.ok(commission, `Missing commission ${commissionId}`)
    const service = services.get(commission.submittedBasis.serviceId)
    return {
      activeBasis: structuredClone(commission.activeBasis),
      commissionId: commission.commissionId,
      latestServiceRevision: service.serviceRevision,
      rebaseAvailable: service.serviceRevision > commission.activeBasis.serviceRevision,
      rebaseHistory: structuredClone(commission.rebaseHistory),
      submittedBasis: structuredClone(commission.submittedBasis),
    }
  }

  const submitCommission = (commissionId, serviceId) => {
    const service = services.get(serviceId)
    assert.ok(service, `Missing service ${serviceId}`)
    const snap = service.revisions.get(service.serviceRevision)
    const basisRef = {
      effectivePolicyRef: structuredClone(snap.effectivePolicy.effectivePolicyRef),
      serviceId: snap.serviceId,
      serviceRevision: snap.serviceRevision,
    }
    commissions.set(commissionId, {
      activeBasis: structuredClone(basisRef),
      commissionId,
      rebaseHistory: [],
      submittedBasis: structuredClone(basisRef),
    })
    return getCommissionBasisRecord(commissionId)
  }

  const rebaseCommissionBasis = (actorWorkspaceId, commissionId, now) => {
    if (actorWorkspaceId !== workspace.workspaceId) return problem(404, 'not_found')
    const commission = commissions.get(commissionId)
    if (!commission) return problem(404, 'not_found')
    const service = services.get(commission.submittedBasis.serviceId)
    const snap = service.revisions.get(service.serviceRevision)
    const fromRev = commission.activeBasis.serviceRevision
    const toRev = service.serviceRevision
    if (fromRev === toRev) {
      return { ok: true, result: getCommissionBasisRecord(commissionId), status: 200 }
    }
    commission.activeBasis = {
      effectivePolicyRef: structuredClone(snap.effectivePolicy.effectivePolicyRef),
      serviceId: snap.serviceId,
      serviceRevision: toRev,
    }
    commission.rebaseHistory.push({
      fromServiceRevision: fromRev,
      rebasedAt: now,
      rebasedByActor: 'designer',
      toServiceRevision: toRev,
    })
    return { ok: true, result: getCommissionBasisRecord(commissionId), status: 200 }
  }

  const freezeProposalVersion = (proposalVersionId, commissionId, quoteResult, now) => {
    const commission = commissions.get(commissionId)
    if (
      quoteResult.commissionId !== commissionId ||
      quoteResult.serviceId !== commission.activeBasis.serviceId ||
      quoteResult.serviceRevision !== commission.activeBasis.serviceRevision
    ) {
      return problem(409, 'service_revision_mismatch')
    }
    const service = services.get(commission.activeBasis.serviceId)
    const snap = service.revisions.get(commission.activeBasis.serviceRevision)
    const frozen = {
      baseEstimatedTurnaroundWorkingDays: quoteResult.baseEstimatedTurnaroundWorkingDays,
      commissionId,
      effectivePolicyRef: structuredClone(snap.effectivePolicy.effectivePolicyRef),
      frozenAt: now,
      includedRevisionCount: snap.effectivePolicy.includedRevisionCount,
      offeredTotal: structuredClone(quoteResult.totalAmount),
      offeredUsageRights: snap.effectivePolicy.offeredUsageRights,
      proposalVersionId,
      resolvedTerms: structuredClone(snap.effectivePolicy.resolvedTerms),
      serviceId: snap.serviceId,
      serviceRevision: snap.serviceRevision,
      totalEstimatedTurnaroundWorkingDays: quoteResult.estimatedTurnaroundWorkingDays,
    }
    frozenProposals.set(proposalVersionId, frozen)
    return structuredClone(frozen)
  }

  const getFrozenProposal = proposalVersionId =>
    structuredClone(frozenProposals.get(proposalVersionId))

  const calculateAuthorizedQuote = (actorWorkspaceId, commissionId, request, extras = {}) => {
    if (actorWorkspaceId !== workspace.workspaceId) return problem(404, 'not_found')
    const commission = commissions.get(commissionId)
    if (!commission) return problem(404, 'not_found')
    if (!getV2Validator('AuthorizedQuoteCalculationRequest')(request)) {
      return problem(400, 'invalid_request')
    }
    const service = services.get(commission.activeBasis.serviceId)
    const snap = service.revisions.get(commission.activeBasis.serviceRevision)
    if (request.serviceId !== snap.serviceId || request.serviceRevision !== snap.serviceRevision) {
      return problem(409, 'service_revision_mismatch')
    }
    return runPricingCalculation(snap.pricingBasis, 'authorized_quote', request, {
      ...extras,
      commissionId,
      latestServiceRevision: service.serviceRevision,
    })
  }

  return {
    archiveWorkspaceService,
    calculateAuthorizedQuote,
    calculatePublicEstimate,
    createWorkspaceService,
    freezeProposalVersion,
    getCommissionBasisRecord,
    getFrozenProposal,
    getPublicServiceDetail,
    getWorkspaceDefaultPolicy,
    getWorkspaceService,
    getWorkspaceServiceRevision,
    listWorkspaceServices,
    rebaseCommissionBasis,
    submitCommission,
    updateWorkspaceDefaultPolicy,
    updateWorkspaceDesignerName,
    updateWorkspaceService,
  }
}

function seedThreeServices(engine) {
  for (const key of ['serviceA', 'serviceB', 'serviceC']) {
    const spec = conformance.services[key]
    const created = engine.createWorkspaceService(
      conformance.workspace.workspaceId,
      spec.request,
      { serviceId: spec.serviceId },
      spec.createdAt,
    )
    assert.equal(created.ok, true, `seed ${key} failed: ${JSON.stringify(created.problem)}`)
  }
}

function seedEngine() {
  const engine = createAuthoringEngine()
  seedThreeServices(engine)
  return {
    engine,
    serviceAId: conformance.services.serviceA.serviceId,
    serviceBId: conformance.services.serviceB.serviceId,
    serviceCId: conformance.services.serviceC.serviceId,
    wsId: conformance.workspace.workspaceId,
  }
}

function collectObjectKeysDeep(value, keys = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) collectObjectKeysDeep(item, keys)
    return keys
  }
  if (!value || typeof value !== 'object') return keys
  for (const [key, nested] of Object.entries(value)) {
    keys.add(key)
    collectObjectKeysDeep(nested, keys)
  }
  return keys
}

function verifyCitationAgainstPolicy(citation, authorizedPolicy) {
  assert.equal(validateCitation(citation), true, JSON.stringify(validateCitation.errors))
  assert.deepEqual(citation.source, authorizedPolicy.effectivePolicyRef)
  if (citation.locator.kind === 'Block') {
    const blocks = collectResolvedBlocks(authorizedPolicy.resolvedTerms.root)
    const rendered = blocks.get(citation.locator.blockId)
    if (rendered === undefined) return false
    return rendered.includes(citation.locator.quote)
  }
  if (citation.locator.kind === 'Field') {
    const resolved = resolveJsonPointer(authorizedPolicy, citation.locator.pointer)
    return (
      (typeof resolved === 'string' && resolved.length > 0) ||
      typeof resolved === 'number' ||
      typeof resolved === 'boolean'
    )
  }
  return false
}

test('OpenAPI v2 publishes all 8 Service authoring operations with security, no-store headers, and problem codes', () => {
  for (const expected of conformance.operations) {
    const found = findOperationById(v2Bundle, expected.operationId)
    assert.equal(found.method, expected.method, expected.operationId)
    assert.equal(found.routePath, expected.path, expected.operationId)
    assertNoStoreHeaders(v2Bundle, found.operation, expected.operationId)

    if (expected.access === 'public') {
      assert.deepEqual(found.operation.security, [], `${expected.operationId} must be public`)
      assert.ok(found.operation.responses['404'], `${expected.operationId} must declare 404`)
    } else {
      const effectiveSecurity = found.operation.security ?? v2Bundle.security
      assert.deepEqual(
        effectiveSecurity,
        [{ accountSession: [] }],
        `${expected.operationId} must require accountSession`,
      )
      for (const status of ['401', '403', '404']) {
        assert.ok(
          found.operation.responses[status],
          `${expected.operationId} must declare HTTP ${status}`,
        )
      }
    }

    const successResp = resolveComponentRef(
      v2Bundle,
      found.operation.responses[expected.successStatus],
    )
    const successSchemaRef = successResp?.content?.['application/json']?.schema?.$ref
    assert.equal(
      successSchemaRef,
      `#/components/schemas/${expected.successSchema}`,
      `${expected.operationId} success schema`,
    )
    assert.ok(getV2Validator(expected.successSchema))

    if (expected.requestSchema) {
      const reqSchemaRef = found.operation.requestBody?.content?.['application/json']?.schema?.$ref
      assert.equal(
        reqSchemaRef,
        `#/components/schemas/${expected.requestSchema}`,
        `${expected.operationId} request schema`,
      )
      assert.ok(getV2Validator(expected.requestSchema))
    }
  }

  for (const entry of conformance.problemCodes) {
    for (const operationId of entry.operations) {
      const { operation } = findOperationById(v2Bundle, operationId)
      assert.ok(
        operation.responses[entry.status],
        `${operationId} must declare HTTP ${entry.status} for ${entry.code}`,
      )
      assert.ok(
        operation.description.includes(entry.code),
        `${operationId} description must document problem code ${entry.code}`,
      )
    }
  }
})

const commonMessagingSchema = readJson('../../messaging/v2/schemas/common.schema.json')

function resolveCanonicalRequestFormRef(ref) {
  if (ref.startsWith('#/$defs/')) {
    return requestFormSchema.$defs[ref.slice('#/$defs/'.length)]
  }
  const commonPrefix = 'https://schemas.beresin.example/messaging/v2/common.schema.json#/$defs/'
  if (ref.startsWith(commonPrefix)) {
    return commonMessagingSchema.$defs[ref.slice(commonPrefix.length)]
  }
  assert.fail(`Unexpected canonical request-form ref: ${ref}`)
}

function resolveOpenApiComponentRef(ref) {
  const prefix = '#/components/schemas/'
  assert.ok(ref.startsWith(prefix), `Unexpected OpenAPI ref: ${ref}`)
  const target = v2Bundle.components.schemas[ref.slice(prefix.length)]
  assert.ok(target, `Missing OpenAPI component for ${ref}`)
  return target
}

function normalizeSchemaForParity(node, resolveRef) {
  if (Array.isArray(node)) return node.map(item => normalizeSchemaForParity(item, resolveRef))
  if (!node || typeof node !== 'object') return node
  if (typeof node.$ref === 'string') {
    return normalizeSchemaForParity(resolveRef(node.$ref), resolveRef)
  }
  const ignoredKeys = new Set(['$defs', '$id', '$schema', 'description', 'title'])
  const out = {}
  for (const key of Object.keys(node).toSorted()) {
    if (ignoredKeys.has(key)) continue
    if (key === 'required' && Array.isArray(node.required)) {
      out.required = [...node.required].toSorted()
    } else {
      out[key] = normalizeSchemaForParity(node[key], resolveRef)
    }
  }
  return out
}

test('OpenAPI v2 Request Form mirror schemas and Money stay deeply aligned with canonical schemas', () => {
  // Option A (#33/#34): Money must stay byte-for-byte identical (including descriptions) for Redocly deduplication.
  assert.deepStrictEqual(serviceAuthoringSchema.$defs.Money, v2Bundle.components.schemas.Money)

  const mirroredDefs = [
    'RequestFormChoiceOption',
    'TextRequestFormField',
    'SingleChoiceRequestFormField',
    'MultipleChoiceRequestFormField',
    'NumberRequestFormField',
    'DateRequestFormField',
    'FilesRequestFormField',
    'RequestFormField',
  ]
  for (const name of mirroredDefs) {
    const canonical = normalizeSchemaForParity(
      requestFormSchema.$defs[name],
      resolveCanonicalRequestFormRef,
    )
    const openApiSchema = normalizeSchemaForParity(
      v2Bundle.components.schemas[name],
      resolveOpenApiComponentRef,
    )
    assert.deepStrictEqual(
      openApiSchema,
      canonical,
      `Deep schema drift detected between OpenAPI ${name} and request-form.schema.json`,
    )
  }

  const canonicalPublicForm = normalizeSchemaForParity(
    requestFormSchema,
    resolveCanonicalRequestFormRef,
  )
  const openApiPublicForm = normalizeSchemaForParity(
    v2Bundle.components.schemas.PublicRequestFormConfiguration,
    resolveOpenApiComponentRef,
  )
  assert.deepStrictEqual(openApiPublicForm, canonicalPublicForm)

  const expectedAuthoringConfig = structuredClone(canonicalPublicForm)
  delete expectedAuthoringConfig.properties.serviceId
  delete expectedAuthoringConfig.properties.serviceRevision
  expectedAuthoringConfig.required = expectedAuthoringConfig.required.filter(
    key => key !== 'serviceId' && key !== 'serviceRevision',
  )
  const openApiAuthoringConfig = normalizeSchemaForParity(
    v2Bundle.components.schemas.ServiceRequestFormAuthoringConfig,
    resolveOpenApiComponentRef,
  )
  assert.deepStrictEqual(openApiAuthoringConfig, expectedAuthoringConfig)

  // Cross-validate all 6 valid and 6 invalid Request Form field variants against both validators.
  const wrapForm = fields => ({
    fields,
    schemaVersion: 2,
    serviceId: conformance.services.serviceA.serviceId,
    serviceRevision: 1,
  })
  const openApiPubFormValidator = getV2Validator('PublicRequestFormConfiguration')
  const openApiAuthFormValidator = getV2Validator('ServiceRequestFormAuthoringConfig')

  const validWrapped = wrapForm(conformance.requestFormVariantFixtures.valid)
  assert.equal(validateRequestForm(validWrapped), true, JSON.stringify(validateRequestForm.errors))
  assert.equal(
    openApiPubFormValidator(validWrapped),
    true,
    JSON.stringify(openApiPubFormValidator.errors),
  )
  assert.equal(
    openApiAuthFormValidator({
      fields: conformance.requestFormVariantFixtures.valid,
      schemaVersion: 2,
    }),
    true,
  )

  for (const invalidVariant of conformance.requestFormVariantFixtures.invalid) {
    const wrapped = wrapForm([invalidVariant.field])
    assert.equal(
      validateRequestForm(wrapped),
      false,
      `canonical schema must reject ${invalidVariant.id}`,
    )
    assert.equal(
      openApiPubFormValidator(wrapped),
      false,
      `OpenAPI PublicRequestFormConfiguration must reject ${invalidVariant.id}`,
    )
    assert.equal(
      openApiAuthFormValidator({ fields: [invalidVariant.field], schemaVersion: 2 }),
      false,
      `OpenAPI ServiceRequestFormAuthoringConfig must reject ${invalidVariant.id}`,
    )
  }
})

test('Lexical terms schema and deterministic validator accept all allowed nodes, bitmasks, and 5 dynamic fields', () => {
  assert.equal(ALLOWED_DYNAMIC_FIELDS.size, 5)
  const sampleSource = {
    baseEstimatedTurnaroundWorkingDays: 5,
    basePrice: { amount: 500000, currency: 'IDR' },
    includedRevisionCount: 2,
    publicDesignerName: 'Raka Studio',
    serviceName: 'Character Illustration',
  }
  const sourcePolicyRef = {
    id: conformance.services.serviceA.serviceId,
    kind: 'ServicePolicy',
    revision: 1,
  }

  for (const name of conformance.acceptedTermsDocuments) {
    const doc = conformance.termsDocuments[name]
    assert.equal(
      validateLexicalDoc(doc),
      true,
      `${name}: ${JSON.stringify(validateLexicalDoc.errors)}`,
    )
    assertValidV2('LexicalTermsDocument', doc, `OpenAPI ${name}`)
    assert.equal(validateLexicalDocument(doc), null, `evaluator accepted ${name}`)

    const resolvedResult = resolveLexicalDocument(doc, {
      serviceRevision: 1,
      source: sampleSource,
      sourcePolicyRef,
    })
    assert.equal(resolvedResult.error, undefined, `resolved ${name} failed`)
    const resolved = resolvedResult.value
    assert.equal(
      validateResolvedLexicalDoc(resolved),
      true,
      `resolved ${name}: ${JSON.stringify(validateResolvedLexicalDoc.errors)}`,
    )
    assertValidV2('ResolvedLexicalTermsDocument', resolved, `OpenAPI resolved ${name}`)

    const publicResolved = projectPublicResolvedTerms(resolved)
    assert.equal(
      validatePublicResolvedLexicalDoc(publicResolved),
      true,
      `public resolved ${name}: ${JSON.stringify(validatePublicResolvedLexicalDoc.errors)}`,
    )
    assertValidV2(
      'PublicResolvedLexicalTermsDocument',
      publicResolved,
      `OpenAPI public resolved ${name}`,
    )

    const originalBlockIds = doc.root.children.flatMap(block =>
      block.type === 'list' ? block.children.map(item => item.blockId) : [block.blockId],
    )
    const resolvedBlockIds = [...collectResolvedBlocks(resolved.root).keys()]
    assert.deepEqual(resolvedBlockIds, originalBlockIds, `${name} must preserve every blockId`)
  }

  // Verify every bitmask permitted by the published schema validates cleanly.
  for (const bitmask of ALLOWED_TEXT_FORMATS) {
    const doc = structuredClone(conformance.termsDocuments.minimalTerms)
    doc.root.children[0].children[0].format = bitmask
    assert.equal(validateLexicalDoc(doc), true, `bitmask ${bitmask} should be accepted`)
    assert.equal(validateLexicalDocument(doc), null, `evaluator should accept bitmask ${bitmask}`)
  }

  for (const fmtCase of conformance.fieldFormatting) {
    const source = {
      includedRevisionCount: fmtCase.field === 'includedRevisionCount' ? fmtCase.input : 2,
      publicDesignerName: 'Raka Studio',
      serviceName: 'Character Illustration',
      baseEstimatedTurnaroundWorkingDays:
        fmtCase.field === 'estimatedTurnaroundWorkingDays' ? fmtCase.input : 5,
      basePrice:
        fmtCase.field === 'basePrice' ? fmtCase.input : { amount: 500000, currency: 'IDR' },
    }
    assert.equal(
      formatDynamicFieldValue(fmtCase.field, source),
      fmtCase.expected,
      `format ${fmtCase.field}`,
    )
  }
})

test('Lexical terms schema and deterministic validator reject expressions, unknown fields, unsupported nodes, unsafe URLs, and duplicate blockIds', () => {
  for (const entry of conformance.rejectedTermsDocuments) {
    const doc = buildRejectedTermsDoc(entry)
    assert.equal(
      validateLexicalDoc(doc),
      !entry.schemaRejects,
      `schema validation mismatch for ${entry.id}`,
    )
    assert.equal(
      getV2Validator('LexicalTermsDocument')(doc),
      !entry.schemaRejects,
      `OpenAPI validation mismatch for ${entry.id}`,
    )
    const result = validateLexicalDocument(doc)
    assertValidProblem(result, 422, entry.code, entry.pointer)
  }

  // Rendered plain text exceeding 40,000 characters must fail deterministically.
  const oversizedDoc = {
    editor: 'lexical',
    schemaVersion: 1,
    root: {
      type: 'root',
      direction: 'ltr',
      format: '',
      indent: 0,
      version: 1,
      children: Array.from({ length: 21 }, (_, idx) => ({
        type: 'paragraph',
        blockId: `89000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
        direction: 'ltr',
        format: '',
        indent: 0,
        version: 1,
        children: [
          {
            type: 'text',
            detail: 0,
            format: 0,
            mode: 'normal',
            style: '',
            text: 'A'.repeat(2000),
            version: 1,
          },
        ],
      })),
    },
  }
  assert.equal(validateLexicalDoc(oversizedDoc), true)
  assertValidProblem(validateLexicalDocument(oversizedDoc), 422, 'invalid_terms_document', '/root')
})

test('workspace default policy inheritance, explicit override survival, revision immutability, Commission rebase, and frozen Proposal snapshot lifecycle', () => {
  const engine = createAuthoringEngine()
  const wsId = conformance.workspace.workspaceId
  const { designerSlug } = conformance.workspace
  const serviceAId = conformance.services.serviceA.serviceId
  const serviceBId = conformance.services.serviceB.serviceId
  const serviceCId = conformance.services.serviceC.serviceId
  const { lifecycle } = conformance

  // Empty Workspace service list returns [] and never null.
  const emptyList = engine.listWorkspaceServices(wsId)
  assert.equal(emptyList.ok, true)
  assertValidV2('WorkspaceServiceListResponse', emptyList.result, 'empty service list')
  assert.deepEqual(emptyList.result.items, [])

  const initialDefault = engine.getWorkspaceDefaultPolicy(wsId)
  assert.equal(initialDefault.ok, true)
  assertValidAuthoring('WorkspaceDefaultPolicy', initialDefault.result)
  assertValidV2('WorkspaceDefaultPolicy', initialDefault.result)

  // Step 0: Create Services A (mixed), B (all inherit), C (all override).
  seedThreeServices(engine)
  const listRes = engine.listWorkspaceServices(wsId)
  assertValidV2('WorkspaceServiceListResponse', listRes.result)
  assert.equal(listRes.result.items.length, 3)

  const svcARev1 = engine.getWorkspaceService(wsId, serviceAId).result
  const svcBRev1 = engine.getWorkspaceService(wsId, serviceBId).result
  const svcCRev1 = engine.getWorkspaceService(wsId, serviceCId).result
  assertValidV2('AuthorizedServiceAuthoringRecord', svcARev1)
  assertValidAuthoring('AuthorizedEffectivePolicy', svcARev1.effectivePolicy)

  assert.equal(svcARev1.serviceRevision, lifecycle.step0.serviceA.serviceRevision)
  assert.deepEqual(
    svcARev1.effectivePolicy.resolvedTerms.resolvedFieldValues,
    lifecycle.step0.serviceA.resolvedFieldValues,
  )
  assert.equal(
    svcARev1.effectivePolicy.resolvedTerms.renderedPlainText,
    lifecycle.step0.serviceA.renderedPlainText,
  )
  assert.deepEqual(svcARev1.effectivePolicy.fieldSources, lifecycle.step0.serviceA.fieldSources)
  assert.equal(
    svcBRev1.effectivePolicy.resolvedTerms.renderedPlainText,
    lifecycle.step0.serviceB.renderedPlainText,
  )
  assert.equal(
    svcCRev1.effectivePolicy.resolvedTerms.renderedPlainText,
    lifecycle.step0.serviceC.renderedPlainText,
  )

  const pubARev1 = engine.getPublicServiceDetail(designerSlug, 'character-illustration').result
  assertValidV2('PublicServiceDetail', pubARev1)
  assertValidAuthoring('PublicEffectivePolicy', pubARev1.effectivePolicy)
  assert.equal(validateRequestForm(pubARev1.requestForm), true)

  const estRev1 = engine.calculatePublicEstimate(designerSlug, 'character-illustration', {
    answers: conformance.publicSelections.answers,
    selections: conformance.publicSelections.selections,
    serviceRevision: 1,
  })
  assert.equal(estRev1.ok, true)
  assertValidV2('PublicEstimateResult', estRev1.result)
  assert.deepEqual(estRev1.result.totalAmount, lifecycle.step0.publicEstimateTotal)
  assert.equal(
    estRev1.result.estimatedTurnaroundWorkingDays,
    lifecycle.step0.publicEstimateWorkingDays,
  )

  // Commission submitted and Proposal Version frozen at Service A rev 1.
  const commRev1 = engine.submitCommission(lifecycle.commissionId, serviceAId)
  assertValidAuthoring('CommissionServiceBasisRecord', commRev1)
  assertValidV2('CommissionServiceBasisRecord', commRev1)
  assert.equal(commRev1.submittedBasis.serviceRevision, 1)
  assert.equal(commRev1.activeBasis.serviceRevision, 1)
  assert.equal(commRev1.rebaseAvailable, false)

  const quoteRev1 = engine.calculateAuthorizedQuote(
    wsId,
    lifecycle.commissionId,
    {
      answers: conformance.publicSelections.answers,
      customItems: [],
      selections: conformance.publicSelections.selections,
      serviceId: serviceAId,
      serviceRevision: 1,
    },
    { calculationId: conformance.policySuggestion.calculationId },
  )
  assert.equal(quoteRev1.ok, true)
  assertValidV2('AuthorizedQuoteCalculationResult', quoteRev1.result)
  const frozenAtSend = engine.freezeProposalVersion(
    lifecycle.proposalVersionId,
    lifecycle.commissionId,
    quoteRev1.result,
    lifecycle.times.proposalFrozenAt,
  )
  assertValidAuthoring('FrozenProposalTermsSnapshot', frozenAtSend)
  assertValidV2('FrozenProposalTermsSnapshot', frozenAtSend)
  assert.deepEqual(frozenAtSend.offeredTotal, lifecycle.frozenProposal.offeredTotal)
  assert.equal(
    frozenAtSend.baseEstimatedTurnaroundWorkingDays,
    lifecycle.frozenProposal.baseEstimatedTurnaroundWorkingDays,
  )
  assert.equal(
    frozenAtSend.totalEstimatedTurnaroundWorkingDays,
    lifecycle.frozenProposal.totalEstimatedTurnaroundWorkingDays,
  )

  // Step 1: Workspace default policy edit -> policyRevision 2.
  const wsPatch = expandTermsRefs(lifecycle.step1.patch)
  assertValidAuthoring('WorkspaceDefaultPolicyPatch', wsPatch)
  assertValidV2('WorkspaceDefaultPolicyPatch', wsPatch)
  const wsUpdated = engine.updateWorkspaceDefaultPolicy(
    wsId,
    lifecycle.step1.patch,
    lifecycle.times.workspaceEditedAt,
  )
  assert.equal(wsUpdated.ok, true)
  assertValidAuthoring('WorkspaceDefaultPolicyUpdateResult', wsUpdated.result)
  assertValidV2('WorkspaceDefaultPolicyUpdateResult', wsUpdated.result)
  assert.equal(
    wsUpdated.result.workspaceDefaultPolicy.policyRevision,
    lifecycle.step1.policyRevision,
  )
  assert.deepEqual(
    wsUpdated.result.advancedInheritingServiceIds,
    lifecycle.step1.advancedInheritingServiceIds,
  )

  const svcARev2 = engine.getWorkspaceService(wsId, serviceAId).result
  assert.equal(svcARev2.serviceRevision, lifecycle.step1.serviceA.serviceRevision)
  assert.equal(
    svcARev2.effectivePolicy.includedRevisionCount,
    lifecycle.step1.serviceA.includedRevisionCount,
  )
  assert.equal(svcARev2.effectivePolicy.fieldSources.termsDocument, 'service_override')
  assert.deepEqual(svcARev2.effectivePolicy.termsDocument, svcARev1.effectivePolicy.termsDocument)
  assert.equal(
    svcARev2.effectivePolicy.resolvedTerms.renderedPlainText,
    lifecycle.step1.serviceA.renderedPlainText,
  )
  assert.equal(
    svcARev2.effectivePolicy.resolvedTerms.resolvedFieldValues.includedRevisionCount,
    '3',
  )

  const svcBRev2 = engine.getWorkspaceService(wsId, serviceBId).result
  assert.equal(svcBRev2.serviceRevision, lifecycle.step1.serviceB.serviceRevision)
  assert.equal(
    svcBRev2.effectivePolicy.includedRevisionCount,
    lifecycle.step1.serviceB.includedRevisionCount,
  )
  assert.equal(
    svcBRev2.effectivePolicy.resolvedTerms.renderedPlainText,
    lifecycle.step1.serviceB.renderedPlainText,
  )

  const svcCAfterWs = engine.getWorkspaceService(wsId, serviceCId).result
  assert.equal(svcCAfterWs.serviceRevision, lifecycle.step1.serviceC.serviceRevision)
  assert.equal(
    svcCAfterWs.effectivePolicy.includedRevisionCount,
    lifecycle.step1.serviceC.includedRevisionCount,
  )
  assert.deepEqual(svcCAfterWs.effectivePolicy, svcCRev1.effectivePolicy)

  // Historical revision 1 snapshot of Service A remains immutable.
  const histRev1 = engine.getWorkspaceServiceRevision(wsId, serviceAId, 1)
  assert.equal(histRev1.ok, true)
  assertValidV2('AuthorizedServiceRevisionSnapshot', histRev1.result)
  assert.equal(histRev1.result.serviceRevision, 1)
  assert.equal(histRev1.result.isLatestRevision, false)
  assert.equal(histRev1.result.latestServiceRevision, 2)
  assert.equal(histRev1.result.effectivePolicy.includedRevisionCount, 2)
  assert.equal(
    histRev1.result.effectivePolicy.resolvedTerms.resolvedFieldValues.includedRevisionCount,
    '2',
  )

  // Step 2: Edit Service A basePrice and turnaround -> serviceRevision 3.
  assertValidV2('UpdateWorkspaceServiceRequest', lifecycle.step2.patch)
  const svcAUpdated = engine.updateWorkspaceService(
    wsId,
    serviceAId,
    lifecycle.step2.patch,
    lifecycle.times.serviceEditedAt,
  )
  assert.equal(svcAUpdated.ok, true)
  assert.equal(svcAUpdated.result.serviceRevision, lifecycle.step2.serviceRevision)

  const pubARev3 = engine.getPublicServiceDetail(designerSlug, 'character-illustration').result
  assertValidV2('PublicServiceDetail', pubARev3)
  assert.equal(pubARev3.serviceRevision, 3)
  assert.deepEqual(
    pubARev3.effectivePolicy.resolvedTerms.resolvedFieldValues,
    lifecycle.step2.resolvedFieldValues,
  )
  const estRev3 = engine.calculatePublicEstimate(designerSlug, 'character-illustration', {
    answers: conformance.publicSelections.answers,
    selections: conformance.publicSelections.selections,
    serviceRevision: 3,
  })
  assert.equal(estRev3.ok, true)
  assert.deepEqual(estRev3.result.totalAmount, lifecycle.step2.publicEstimateTotal)
  assert.equal(
    estRev3.result.estimatedTurnaroundWorkingDays,
    lifecycle.step2.publicEstimateWorkingDays,
  )

  // Existing Commission still bound to rev 1 until explicit Designer rebase.
  const commBeforeRebase = engine.getCommissionBasisRecord(lifecycle.commissionId)
  assertValidAuthoring('CommissionServiceBasisRecord', commBeforeRebase)
  assert.equal(commBeforeRebase.submittedBasis.serviceRevision, 1)
  assert.equal(commBeforeRebase.activeBasis.serviceRevision, 1)
  assert.equal(commBeforeRebase.latestServiceRevision, 3)
  assert.equal(commBeforeRebase.rebaseAvailable, true)
  assert.deepEqual(commBeforeRebase.rebaseHistory, [])

  // Authorized Quote before rebase reports newerServiceRevisionAvailable: true and rejects rev 3.
  const quoteBeforeRebase = engine.calculateAuthorizedQuote(
    wsId,
    lifecycle.commissionId,
    {
      answers: conformance.publicSelections.answers,
      customItems: [],
      selections: conformance.publicSelections.selections,
      serviceId: serviceAId,
      serviceRevision: 1,
    },
    { calculationId: '94000000-0000-4000-8000-000000000011' },
  )
  assert.equal(quoteBeforeRebase.ok, true)
  assertValidV2('AuthorizedQuoteCalculationResult', quoteBeforeRebase.result)
  assert.equal(quoteBeforeRebase.result.newerServiceRevisionAvailable, true)
  assert.deepEqual(quoteBeforeRebase.result.totalAmount, lifecycle.step0.publicEstimateTotal)
  assertValidProblem(
    engine.calculateAuthorizedQuote(
      wsId,
      lifecycle.commissionId,
      {
        answers: conformance.publicSelections.answers,
        customItems: [],
        selections: conformance.publicSelections.selections,
        serviceId: serviceAId,
        serviceRevision: 3,
      },
      { calculationId: '94000000-0000-4000-8000-000000000012' },
    ),
    409,
    'service_revision_mismatch',
  )

  const boundSnapBefore = engine.getWorkspaceServiceRevision(
    wsId,
    serviceAId,
    commBeforeRebase.activeBasis.serviceRevision,
  ).result
  assert.deepEqual(
    boundSnapBefore.effectivePolicy.resolvedTerms.resolvedFieldValues,
    lifecycle.step0.serviceA.resolvedFieldValues,
  )

  // Explicit Designer rebase advances activeBasis to rev 3 while submittedBasis stays rev 1 forever.
  const rebased = engine.rebaseCommissionBasis(
    wsId,
    lifecycle.commissionId,
    lifecycle.times.rebasedAt,
  )
  assert.equal(rebased.ok, true)
  assertValidAuthoring('CommissionServiceBasisRecord', rebased.result)
  assert.equal(rebased.result.submittedBasis.serviceRevision, 1)
  assert.equal(rebased.result.activeBasis.serviceRevision, 3)
  assert.equal(rebased.result.latestServiceRevision, 3)
  assert.equal(rebased.result.rebaseAvailable, false)
  assert.deepEqual(rebased.result.rebaseHistory, [
    {
      fromServiceRevision: 1,
      rebasedAt: lifecycle.times.rebasedAt,
      rebasedByActor: 'designer',
      toServiceRevision: 3,
    },
  ])

  // Rebasing again when already at latest revision is a no-op with zero duplicate history entries.
  const rebasedAgain = engine.rebaseCommissionBasis(
    wsId,
    lifecycle.commissionId,
    lifecycle.times.rebasedAt,
  )
  assert.equal(rebasedAgain.ok, true)
  assert.equal(rebasedAgain.result.rebaseHistory.length, 1)

  // Authorized Quote after rebase runs on rev 3 (IDR 780,000, newerServiceRevisionAvailable: false).
  const quoteAfterRebase = engine.calculateAuthorizedQuote(
    wsId,
    lifecycle.commissionId,
    {
      answers: conformance.publicSelections.answers,
      customItems: [],
      selections: conformance.publicSelections.selections,
      serviceId: serviceAId,
      serviceRevision: 3,
    },
    { calculationId: '94000000-0000-4000-8000-000000000013' },
  )
  assert.equal(quoteAfterRebase.ok, true)
  assertValidV2('AuthorizedQuoteCalculationResult', quoteAfterRebase.result)
  assert.equal(quoteAfterRebase.result.newerServiceRevisionAvailable, false)
  assert.deepEqual(quoteAfterRebase.result.totalAmount, lifecycle.step2.publicEstimateTotal)

  // Long turnaround (400 Working Days) flows end-to-end through create, quote, and frozen Proposal snapshot.
  const longEngine = createAuthoringEngine()
  const longServiceId = '30000000-0000-4000-8000-000000000040'
  const longCommissionId = '90000000-0000-4000-8000-000000000040'
  const longProposalId = '91000000-0000-4000-8000-000000000040'
  const longCreatePayload = expandTermsRefs(conformance.services.serviceA.request)
  longCreatePayload.slug = 'long-turnaround-service'
  longCreatePayload.baseEstimatedTurnaroundWorkingDays = 400
  longCreatePayload.addOnGroups = []
  longCreatePayload.requestFormConfig = { fields: [], schemaVersion: 2 }
  const longCreated = longEngine.createWorkspaceService(
    wsId,
    longCreatePayload,
    { serviceId: longServiceId },
    lifecycle.times.commissionSubmittedAt,
  )
  assert.equal(longCreated.ok, true)
  longEngine.submitCommission(longCommissionId, longServiceId)
  const longQuote = longEngine.calculateAuthorizedQuote(
    wsId,
    longCommissionId,
    {
      answers: [],
      customItems: [],
      selections: [],
      serviceId: longServiceId,
      serviceRevision: 1,
    },
    { calculationId: '94000000-0000-4000-8000-000000000040' },
  )
  assert.equal(longQuote.ok, true)
  const longTurnaroundProposal = longEngine.freezeProposalVersion(
    longProposalId,
    longCommissionId,
    longQuote.result,
    lifecycle.times.proposalFrozenAt,
  )
  assertValidAuthoring('FrozenProposalTermsSnapshot', longTurnaroundProposal)
  assertValidV2('FrozenProposalTermsSnapshot', longTurnaroundProposal)
  assert.equal(longTurnaroundProposal.baseEstimatedTurnaroundWorkingDays, 400)
  assert.equal(longTurnaroundProposal.totalEstimatedTurnaroundWorkingDays, 400)
  assert.equal(
    longTurnaroundProposal.resolvedTerms.resolvedFieldValues.estimatedTurnaroundWorkingDays,
    '400 Working Days',
  )
  assert.equal(
    longTurnaroundProposal.resolvedTerms.renderedPlainText.includes('400 Working Days'),
    true,
  )

  // Updating publicDesignerName advances all non-archived Services (including all-override Service C),
  // skips archived Services, and keeps historical revisions, Commissions, and frozen Proposals immutable.
  assert.equal(
    engine.archiveWorkspaceService(wsId, serviceBId, lifecycle.times.rebasedAt).status,
    204,
  )
  const namePatch = { publicDesignerName: lifecycle.designerNameUpdate.newPublicDesignerName }
  assertValidAuthoring('WorkspaceDefaultPolicyPatch', namePatch)
  assertValidV2('WorkspaceDefaultPolicyPatch', namePatch)
  const renamed = engine.updateWorkspaceDesignerName(
    wsId,
    lifecycle.designerNameUpdate.newPublicDesignerName,
    lifecycle.designerNameUpdate.updatedAt,
  )
  assert.equal(renamed.ok, true)
  assertValidAuthoring('WorkspaceDefaultPolicyUpdateResult', renamed.result)
  assert.deepEqual(renamed.result.advancedInheritingServiceIds, [serviceAId, serviceCId])

  const pubAAfterRename = engine.getPublicServiceDetail(
    designerSlug,
    'character-illustration',
  ).result
  assertValidV2('PublicServiceDetail', pubAAfterRename)
  assert.equal(pubAAfterRename.serviceRevision, 4)
  assert.equal(
    pubAAfterRename.publicDesignerName,
    lifecycle.designerNameUpdate.newPublicDesignerName,
  )
  assert.equal(
    pubAAfterRename.effectivePolicy.resolvedTerms.resolvedFieldValues.publicDesignerName,
    lifecycle.designerNameUpdate.newPublicDesignerName,
  )

  const svcCAfterRename = engine.getWorkspaceService(wsId, serviceCId).result
  assert.equal(svcCAfterRename.serviceRevision, 2)
  assert.equal(
    svcCAfterRename.effectivePolicy.resolvedTerms.resolvedFieldValues.publicDesignerName,
    lifecycle.designerNameUpdate.newPublicDesignerName,
  )

  const archivedBAfterRename = engine.getWorkspaceService(wsId, serviceBId).result
  assert.equal(archivedBAfterRename.serviceRevision, 2)
  assert.equal(
    archivedBAfterRename.effectivePolicy.resolvedTerms.resolvedFieldValues.publicDesignerName,
    'Raka Studio',
  )

  const histARev1AfterRename = engine.getWorkspaceServiceRevision(wsId, serviceAId, 1).result
  assert.equal(
    histARev1AfterRename.effectivePolicy.resolvedTerms.resolvedFieldValues.publicDesignerName,
    'Raka Studio',
  )

  // Sent Proposal Version stays permanently frozen after Workspace edit, Service edit, Commission rebase, and Designer rename.
  const frozenAfterAll = engine.getFrozenProposal(lifecycle.proposalVersionId)
  assert.deepEqual(frozenAfterAll, frozenAtSend)
  assert.equal(frozenAfterAll.serviceRevision, 1)
  assert.deepEqual(
    frozenAfterAll.resolvedTerms.resolvedFieldValues,
    lifecycle.step0.serviceA.resolvedFieldValues,
  )
  assert.deepEqual(frozenAfterAll.offeredTotal, lifecycle.frozenProposal.offeredTotal)
})

test('foreign Workspace access, invalid owner edits, conflicts, and archive failures leave policy, revision, and estimate untouched', () => {
  const engine = createAuthoringEngine()
  seedThreeServices(engine)
  const wsId = conformance.workspace.workspaceId
  const foreignWsId = conformance.foreignWorkspaceId
  const { designerSlug } = conformance.workspace
  const serviceAId = conformance.services.serviceA.serviceId

  const captureServiceAState = () => {
    const auth = engine.getWorkspaceService(wsId, serviceAId).result
    const est = engine.calculatePublicEstimate(designerSlug, 'character-illustration', {
      answers: conformance.publicSelections.answers,
      selections: conformance.publicSelections.selections,
      serviceRevision: auth.serviceRevision,
    }).result
    return {
      effectivePolicy: auth.effectivePolicy,
      estimateTotal: est.totalAmount,
      serviceRevision: auth.serviceRevision,
    }
  }

  const baseline = captureServiceAState()

  // Foreign Workspace reads and edits return non-disclosing 404 not_found with zero mutation.
  assertValidProblem(engine.getWorkspaceService(foreignWsId, serviceAId), 404, 'not_found')
  assertValidProblem(
    engine.getWorkspaceServiceRevision(foreignWsId, serviceAId, 1),
    404,
    'not_found',
  )
  assertValidProblem(
    engine.updateWorkspaceService(
      foreignWsId,
      serviceAId,
      { name: 'Tampered', basePrice: { amount: 999999, currency: 'IDR' } },
      '2027-01-05T00:00:00Z',
    ),
    404,
    'not_found',
  )
  assertValidProblem(
    engine.updateWorkspaceDefaultPolicy(
      foreignWsId,
      { includedRevisionCount: 9 },
      '2027-01-05T00:00:00Z',
    ),
    404,
    'not_found',
  )
  assertValidProblem(
    engine.getWorkspaceService(wsId, conformance.missingServiceId),
    404,
    'not_found',
  )
  assert.deepEqual(captureServiceAState(), baseline)

  // Empty and expected*Revision-only patches fail with 400 invalid_request and leave state untouched.
  assertValidProblem(
    engine.updateWorkspaceDefaultPolicy(wsId, {}, '2027-01-05T00:30:00Z'),
    400,
    'invalid_request',
  )
  assertValidProblem(
    engine.updateWorkspaceDefaultPolicy(
      wsId,
      { expectedPolicyRevision: 1 },
      '2027-01-05T00:30:00Z',
    ),
    400,
    'invalid_request',
  )
  assertValidProblem(
    engine.updateWorkspaceService(wsId, serviceAId, {}, '2027-01-05T00:30:00Z'),
    400,
    'invalid_request',
  )
  assertValidProblem(
    engine.updateWorkspaceService(
      wsId,
      serviceAId,
      { expectedServiceRevision: 1 },
      '2027-01-05T00:30:00Z',
    ),
    400,
    'invalid_request',
  )

  // Invalid updateWorkspaceDefaultPolicy and createWorkspaceService fail with 422 and leave state untouched.
  assertValidProblem(
    engine.updateWorkspaceDefaultPolicy(
      wsId,
      { includedRevisionCount: -1 },
      '2027-01-05T00:40:00Z',
    ),
    422,
    'invalid_policy_configuration',
    '/includedRevisionCount',
  )
  assertValidProblem(
    engine.updateWorkspaceDefaultPolicy(
      wsId,
      {
        termsDocument: buildRejectedTermsDoc(
          conformance.rejectedTermsDocuments.find(entry => entry.id === 'unsupported_node_script'),
        ),
      },
      '2027-01-05T00:41:00Z',
    ),
    422,
    'unsupported_lexical_node',
    '/termsDocument/root/children/0',
  )
  assert.equal(engine.getWorkspaceDefaultPolicy(wsId).result.policyRevision, 1)

  const invalidCreatePayload = expandTermsRefs(conformance.services.serviceB.request)
  invalidCreatePayload.slug = 'invalid-currency-service'
  invalidCreatePayload.basePrice = { amount: 10000, currency: 'USD' }
  assertValidProblem(
    engine.createWorkspaceService(
      wsId,
      invalidCreatePayload,
      {
        serviceId: '30000000-0000-4000-8000-0000000000dd',
      },
      '2027-01-05T00:42:00Z',
    ),
    422,
    'currency_mismatch',
    '/basePrice/currency',
  )
  assert.equal(engine.listWorkspaceServices(wsId).result.items.length, 3)

  // Every invalid owner edit fails with 422 + exact pointer and leaves state untouched.
  for (const editCase of conformance.invalidOwnerEdits) {
    const candidate = expandTermsRefs(conformance.services.serviceA.request)
    for (const mutation of editCase.mutations) {
      const value = mutation.rejectedTerms
        ? buildRejectedTermsDoc(
            conformance.rejectedTermsDocuments.find(entry => entry.id === mutation.rejectedTerms),
          )
        : mutation.value
      applyPointerMutation(candidate, mutation.path, value)
    }
    const patch = Object.fromEntries(editCase.patchKeys.map(key => [key, candidate[key]]))
    const result = engine.updateWorkspaceService(wsId, serviceAId, patch, '2027-01-05T01:00:00Z')
    assertValidProblem(result, 422, editCase.code, editCase.pointer)
    assert.deepEqual(
      captureServiceAState(),
      baseline,
      `invalid owner edit ${editCase.id} must not mutate Service A`,
    )
  }

  // No-op Workspace default policy update does not bump policyRevision or Service revisions.
  const noOpWs = engine.updateWorkspaceDefaultPolicy(
    wsId,
    { includedRevisionCount: 2 },
    '2027-01-05T01:30:00Z',
  )
  assert.equal(noOpWs.ok, true)
  assert.equal(noOpWs.result.workspaceDefaultPolicy.policyRevision, 1)
  assert.deepEqual(noOpWs.result.advancedInheritingServiceIds, [])

  // Patch semantics distinguish omission, explicit null, and 0; first override starts at revision 1.
  const serviceBId = conformance.services.serviceB.serviceId
  const svcBInitial = engine.getWorkspaceService(wsId, serviceBId).result
  assert.equal(svcBInitial.effectivePolicy.serviceOverridePolicyRevision, null)
  assertValidAuthoring('AuthorizedEffectivePolicy', svcBInitial.effectivePolicy)

  // Omitting privatePolicyGuidance preserves it while setting includedRevisionCount: 0 updates cleanly.
  const wsZeroRev = engine.updateWorkspaceDefaultPolicy(
    wsId,
    { includedRevisionCount: 0 },
    '2027-01-05T01:35:00Z',
  )
  assert.equal(wsZeroRev.ok, true)
  assert.equal(wsZeroRev.result.workspaceDefaultPolicy.includedRevisionCount, 0)
  assert.equal(
    wsZeroRev.result.workspaceDefaultPolicy.privatePolicyGuidance,
    conformance.workspaceDefaultPolicy.privatePolicyGuidance,
  )
  const svcBAfterZero = engine.getWorkspaceService(wsId, serviceBId).result
  assert.equal(svcBAfterZero.effectivePolicy.includedRevisionCount, 0)
  assert.equal(
    svcBAfterZero.effectivePolicy.resolvedTerms.resolvedFieldValues.includedRevisionCount,
    '0',
  )

  // Explicit null clears privatePolicyGuidance on Workspace default policy.
  const wsClearGuidance = engine.updateWorkspaceDefaultPolicy(
    wsId,
    { privatePolicyGuidance: null },
    '2027-01-05T01:36:00Z',
  )
  assert.equal(wsClearGuidance.ok, true)
  assert.equal(wsClearGuidance.result.workspaceDefaultPolicy.privatePolicyGuidance, null)

  // Omitting serviceAgentGuidance preserves it; explicit null clears it.
  const svcAOmitGuidance = engine.updateWorkspaceService(
    wsId,
    serviceAId,
    { summary: 'Updated summary without touching guidance.' },
    '2027-01-05T01:37:00Z',
  )
  assert.equal(svcAOmitGuidance.ok, true)
  assert.equal(
    svcAOmitGuidance.result.serviceAgentGuidance,
    conformance.services.serviceA.request.serviceAgentGuidance,
  )
  const svcAClearGuidance = engine.updateWorkspaceService(
    wsId,
    serviceAId,
    { serviceAgentGuidance: null },
    '2027-01-05T01:38:00Z',
  )
  assert.equal(svcAClearGuidance.ok, true)
  assert.equal(svcAClearGuidance.result.serviceAgentGuidance, null)
  assert.equal('agentGuidance' in svcAClearGuidance.result.pricingBasis, false)

  // First override on previously all-inherit Service B sets serviceOverridePolicyRevision to 1 (not 2).
  const svcBFirstOverride = engine.updateWorkspaceService(
    wsId,
    serviceBId,
    {
      policyConfiguration: {
        includedRevisionCount: { mode: 'override', value: 1 },
        offeredUsageRights: { mode: 'inherit' },
        privatePolicyGuidance: { mode: 'inherit' },
        termsDocument: { mode: 'inherit' },
      },
    },
    '2027-01-05T01:39:00Z',
  )
  assert.equal(svcBFirstOverride.ok, true)
  assertValidAuthoring('AuthorizedEffectivePolicy', svcBFirstOverride.result.effectivePolicy)
  assert.equal(svcBFirstOverride.result.effectivePolicy.serviceOverridePolicyRevision, 1)

  // Optimistic concurrency and slug conflicts leave state untouched.
  const latestBaseline = captureServiceAState()
  assertValidProblem(
    engine.updateWorkspaceDefaultPolicy(
      wsId,
      { expectedPolicyRevision: 99, includedRevisionCount: 5 },
      '2027-01-05T02:00:00Z',
    ),
    409,
    'policy_revision_conflict',
  )
  assertValidProblem(
    engine.updateWorkspaceService(
      wsId,
      serviceAId,
      { name: 'Stale', expectedServiceRevision: 99 },
      '2027-01-05T02:00:00Z',
    ),
    409,
    'service_revision_conflict',
  )
  assertValidProblem(
    engine.updateWorkspaceService(
      wsId,
      serviceAId,
      { slug: 'logo-sketch' },
      '2027-01-05T02:00:00Z',
    ),
    409,
    'service_slug_conflict',
  )
  assert.deepEqual(captureServiceAState(), latestBaseline)

  // Archived Service remains readable by owner, 404 on public detail, and 409 service_archived on PATCH.
  assert.equal(engine.archiveWorkspaceService(wsId, serviceAId, '2027-01-05T03:00:00Z').status, 204)
  const archivedOwnerRead = engine.getWorkspaceService(wsId, serviceAId)
  assert.equal(archivedOwnerRead.ok, true)
  assert.equal(archivedOwnerRead.result.archivedAt, '2027-01-05T03:00:00Z')
  assertValidProblem(
    engine.getPublicServiceDetail(designerSlug, 'character-illustration'),
    404,
    'not_found',
  )
  assertValidProblem(
    engine.updateWorkspaceService(
      wsId,
      serviceAId,
      { name: 'After archive' },
      '2027-01-05T04:00:00Z',
    ),
    409,
    'service_archived',
  )
})

test('public projection omits private fields, matches authorized Quote total, and handles policy-only charge suggestions and Citations without catalog mutation', () => {
  const engine = createAuthoringEngine()
  seedThreeServices(engine)
  const wsId = conformance.workspace.workspaceId
  const { designerSlug } = conformance.workspace
  const serviceAId = conformance.services.serviceA.serviceId
  const suggestionSpec = conformance.policySuggestion

  const authServiceA = engine.getWorkspaceService(wsId, serviceAId).result
  const pubDetail = engine.getPublicServiceDetail(designerSlug, 'character-illustration').result
  assertValidV2('PublicServiceDetail', pubDetail)
  assert.equal(validateRequestForm(pubDetail.requestForm), true)

  // Verify zero private keys, effectivePolicyRef, sourcePolicyRef, or quote_only options leak in PublicServiceDetail.
  const publicKeys = collectObjectKeysDeep(pubDetail)
  for (const forbidden of FORBIDDEN_PUBLIC_KEYS) {
    assert.equal(publicKeys.has(forbidden), false, `PublicServiceDetail leaked ${forbidden}`)
  }
  assertValidAuthoring('PublicEffectivePolicy', pubDetail.effectivePolicy)
  assert.equal(validatePublicResolvedLexicalDoc(pubDetail.effectivePolicy.resolvedTerms), true)

  // Leaking effectivePolicyRef or sourcePolicyRef onto public schemas must fail both standalone and OpenAPI validators.
  const leakedEffectivePolicy = {
    ...structuredClone(pubDetail.effectivePolicy),
    effectivePolicyRef: structuredClone(authServiceA.effectivePolicy.effectivePolicyRef),
  }
  assert.equal(getAuthoringValidator('PublicEffectivePolicy')(leakedEffectivePolicy), false)
  assert.equal(getV2Validator('PublicEffectivePolicy')(leakedEffectivePolicy), false)

  const leakedPublicTerms = {
    ...structuredClone(pubDetail.effectivePolicy.resolvedTerms),
    sourcePolicyRef: structuredClone(authServiceA.effectivePolicy.effectivePolicyRef),
  }
  assert.equal(validatePublicResolvedLexicalDoc(leakedPublicTerms), false)
  assert.equal(getV2Validator('PublicResolvedLexicalTermsDocument')(leakedPublicTerms), false)

  assert.equal(pubDetail.pricingBasis.addOnGroups.length, 1)
  assert.equal(
    pubDetail.pricingBasis.addOnGroups
      .flatMap(group => group.options)
      .every(opt => opt.visibility === 'client_selectable'),
    true,
  )

  // Public estimate rejects private quote_only Add-on selections.
  const rejectedQuoteOnly = engine.calculatePublicEstimate(designerSlug, 'character-illustration', {
    answers: conformance.publicSelections.answers,
    selections: [conformance.quoteOnlySelection],
    serviceRevision: 1,
  })
  assertValidProblem(rejectedQuoteOnly, 422, 'invalid_addon_selection')

  // Public estimate and authorized Quote match exactly for the same public selections.
  const pubEstimate = engine.calculatePublicEstimate(designerSlug, 'character-illustration', {
    answers: conformance.publicSelections.answers,
    selections: conformance.publicSelections.selections,
    serviceRevision: 1,
  })
  assert.equal(pubEstimate.ok, true)
  assertValidV2('PublicEstimateResult', pubEstimate.result)

  engine.submitCommission(conformance.lifecycle.commissionId, serviceAId)

  // Build policy-only charge suggestion citing effectivePolicyRef + blockId and verify messaging v2 Citations.
  const blockCitation = {
    source: structuredClone(authServiceA.effectivePolicy.effectivePolicyRef),
    locator: {
      blockId: suggestionSpec.blockId,
      kind: 'Block',
      quote: suggestionSpec.quote,
    },
  }
  const guidanceCitation = {
    source: structuredClone(authServiceA.effectivePolicy.effectivePolicyRef),
    locator: {
      kind: 'Field',
      pointer: suggestionSpec.privateGuidancePointer,
    },
  }
  assert.equal(
    verifyCitationAgainstPolicy(blockCitation, authServiceA.effectivePolicy),
    true,
    'block Citation must resolve against effectivePolicyRef + blockId',
  )
  assert.equal(
    verifyCitationAgainstPolicy(guidanceCitation, authServiceA.effectivePolicy),
    true,
    'field Citation must resolve against effectivePolicyRef + /privatePolicyGuidance',
  )
  const revCountCitation = {
    source: structuredClone(authServiceA.effectivePolicy.effectivePolicyRef),
    locator: {
      kind: 'Field',
      pointer: '/includedRevisionCount',
    },
  }
  assert.equal(
    verifyCitationAgainstPolicy(revCountCitation, authServiceA.effectivePolicy),
    true,
    'field Citation targeting integer /includedRevisionCount must resolve',
  )
  const unknownBlockCitation = {
    source: structuredClone(authServiceA.effectivePolicy.effectivePolicyRef),
    locator: {
      blockId: suggestionSpec.unknownBlockId,
      kind: 'Block',
      quote: suggestionSpec.quote,
    },
  }
  assert.equal(
    verifyCitationAgainstPolicy(unknownBlockCitation, authServiceA.effectivePolicy),
    false,
    'Citation referencing non-existent blockId must not resolve',
  )

  const pendingSuggestion = {
    citations: [blockCitation, guidanceCitation],
    includedInTotal: false,
    label: suggestionSpec.label,
    proposedQuantity: suggestionSpec.proposedQuantity,
    proposedUnitRule: structuredClone(suggestionSpec.proposedUnitRule),
    status: 'pending_confirmation',
    suggestionId: suggestionSpec.suggestionId,
  }
  assertValidV2('PolicyChargeSuggestion', pendingSuggestion)

  // Unconfirmed policy suggestion adds 0 automatically; Quote total matches public estimate total (IDR 600,000).
  const unconfirmedQuote = engine.calculateAuthorizedQuote(
    wsId,
    conformance.lifecycle.commissionId,
    {
      answers: conformance.publicSelections.answers,
      customItems: [],
      selections: conformance.publicSelections.selections,
      serviceId: serviceAId,
      serviceRevision: 1,
    },
    {
      calculationId: suggestionSpec.calculationId,
      policySuggestions: [pendingSuggestion],
    },
  )
  assert.equal(unconfirmedQuote.ok, true)
  assertValidV2('AuthorizedQuoteCalculationResult', unconfirmedQuote.result)
  assert.deepEqual(unconfirmedQuote.result.totalAmount, pubEstimate.result.totalAmount)
  assert.deepEqual(unconfirmedQuote.result.totalAmount, suggestionSpec.unconfirmedQuoteTotal)
  assert.equal(
    unconfirmedQuote.result.estimatedTurnaroundWorkingDays,
    pubEstimate.result.estimatedTurnaroundWorkingDays,
  )
  assert.equal(unconfirmedQuote.result.customItemsSubtotal.amount, 0)
  assert.equal(unconfirmedQuote.result.policySuggestions[0].includedInTotal, false)
  assert.equal(unconfirmedQuote.result.policySuggestions[0].status, 'pending_confirmation')

  // Explicit Designer confirmation adds IDR 125,000 (25% of IDR 500,000) without mutating Service catalog or revision.
  const confirmedItemInput = {
    ...structuredClone(suggestionSpec.confirmedItem),
    citations: [blockCitation],
    sourceSuggestionId: suggestionSpec.suggestionId,
  }
  assertValidV2('ConfirmedCustomQuoteItemInput', confirmedItemInput)

  const confirmedQuote = engine.calculateAuthorizedQuote(
    wsId,
    conformance.lifecycle.commissionId,
    {
      answers: conformance.publicSelections.answers,
      customItems: [confirmedItemInput],
      selections: conformance.publicSelections.selections,
      serviceId: serviceAId,
      serviceRevision: 1,
    },
    {
      calculationId: suggestionSpec.confirmedCalculationId,
      policySuggestions: [pendingSuggestion],
    },
  )
  assert.equal(confirmedQuote.ok, true)
  assertValidV2('AuthorizedQuoteCalculationResult', confirmedQuote.result)
  assert.deepEqual(confirmedQuote.result.totalAmount, suggestionSpec.confirmedQuoteTotal)
  assert.equal(confirmedQuote.result.estimatedTurnaroundWorkingDays, 6)
  assert.equal(confirmedQuote.result.catalogMutated, false)
  assert.equal(confirmedQuote.result.policySuggestions[0].includedInTotal, false)
  assert.equal(confirmedQuote.result.policySuggestions[0].status, 'confirmed')
  assert.equal(
    confirmedQuote.result.policySuggestions[0].confirmedItemId,
    suggestionSpec.confirmedItem.itemId,
  )
  assert.deepEqual(engine.getWorkspaceService(wsId, serviceAId).result, authServiceA)

  // Checked BigInt overflow guard rejects intermediate percentage product/numerator overflow and total overflow.
  const overflowBasis = structuredClone(authServiceA.pricingBasis)
  overflowBasis.basePrice = { amount: Number.MAX_SAFE_INTEGER, currency: 'IDR' }
  const productOverflow = runPricingCalculation(overflowBasis, 'public_estimate', {
    answers: conformance.publicSelections.answers,
    selections: [],
    serviceRevision: 1,
  })
  assertValidProblem(productOverflow, 422, 'pricing_calculation_overflow')

  const totalOverflowBasis = structuredClone(authServiceA.pricingBasis)
  totalOverflowBasis.basePrice = { amount: Number.MAX_SAFE_INTEGER - 10, currency: 'IDR' }
  const totalOverflow = runPricingCalculation(
    totalOverflowBasis,
    'authorized_quote',
    {
      answers: [],
      customItems: [],
      selections: [conformance.quoteOnlySelection],
      serviceId: serviceAId,
      serviceRevision: 1,
    },
    {
      calculationId: '94000000-0000-4000-8000-000000000099',
      commissionId: conformance.lifecycle.commissionId,
      latestServiceRevision: 1,
    },
  )
  assertValidProblem(totalOverflow, 422, 'pricing_calculation_overflow')
})

const makeLexText = text => ({
  type: 'text',
  detail: 0,
  format: 0,
  mode: 'normal',
  style: '',
  text,
  version: 1,
})

const makeLexField = field => ({
  type: 'dynamic-field',
  field,
  version: 1,
})

const makeLexParagraph = (index, children) => ({
  type: 'paragraph',
  blockId: `85000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  children,
  direction: 'ltr',
  format: '',
  indent: 0,
  version: 1,
})

const makeLexDoc = paragraphs => ({
  editor: 'lexical',
  schemaVersion: 1,
  root: {
    type: 'root',
    children: paragraphs,
    direction: 'ltr',
    format: '',
    indent: 0,
    version: 1,
  },
})

const makeExpandedLimitDoc = (finalPrefixLen, field) => {
  const paragraphs = Array.from({ length: 19 }, (_, idx) =>
    makeLexParagraph(idx + 1, [makeLexText('A'.repeat(2000))]),
  )
  paragraphs.push(
    makeLexParagraph(20, [makeLexText('A'.repeat(finalPrefixLen)), makeLexField(field)]),
  )
  return makeLexDoc(paragraphs)
}

const makeRequiredFilesField = index => ({
  answerType: 'files',
  fieldId: `72000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  label: `Attachment ${index}`,
  required: true,
  constraints: {
    allowedContentTypes: ['image/png'],
    maxFiles: 1,
    maxSizeBytes: 1000,
  },
})

test('ServicePolicy identity uses serviceId rather than a distinct effectivePolicyId', () => {
  const { engine, wsId, serviceAId } = seedEngine()
  const auth = engine.getWorkspaceService(wsId, serviceAId).result
  const defaultPolicy = engine.getWorkspaceDefaultPolicy(wsId).result
  const { effectivePolicy } = auth

  assert.deepEqual(effectivePolicy.effectivePolicyRef, {
    id: serviceAId,
    kind: 'ServicePolicy',
    revision: 1,
  })
  assert.notEqual(
    effectivePolicy.effectivePolicyRef.id,
    effectivePolicy.workspaceDefaultPolicyRef.id,
  )
  assert.equal(effectivePolicy.workspaceDefaultPolicyRef.id, defaultPolicy.policyId)
  assert.deepEqual(
    effectivePolicy.resolvedTerms.sourcePolicyRef,
    effectivePolicy.effectivePolicyRef,
  )
  assert.deepEqual(auth.pricingBasis.effectivePolicyRef, effectivePolicy.effectivePolicyRef)
})

test('Request Form bounds and required file attachment limits reject invalid creates and updates', () => {
  const { engine, wsId, serviceAId } = seedEngine()
  const baseServiceA = engine.getWorkspaceService(wsId, serviceAId).result
  const initialServices = engine.listWorkspaceServices(wsId).result
  const existingField = structuredClone(
    conformance.services.serviceA.request.requestFormConfig.fields[0],
  )

  const invalidChoiceField = {
    answerType: 'choice',
    constraints: { minSelections: 3 },
    fieldId: '73000000-0000-4000-8000-000000000001',
    label: 'Pick three of two',
    required: false,
    selectionMode: 'multiple',
    options: [
      { label: 'One', optionId: '74000000-0000-4000-8000-000000000001' },
      { label: 'Two', optionId: '74000000-0000-4000-8000-000000000002' },
    ],
  }
  const emptyIntegerField = {
    answerType: 'number',
    constraints: { integerOnly: true, max: 1.8, min: 1.2 },
    fieldId: '73000000-0000-4000-8000-000000000002',
    label: 'Impossible integer',
    required: false,
  }
  const sixRequiredFiles = Array.from({ length: 6 }, (_, idx) => makeRequiredFilesField(idx + 1))

  const cases = [
    ['choice_min_exceeds_options', [invalidChoiceField], '/requestFormConfig/fields/0/constraints'],
    ['empty_integer_range', [emptyIntegerField], '/requestFormConfig/fields/0/constraints'],
    ['excess_required_files', sixRequiredFiles, '/requestFormConfig/fields/5/required'],
  ]

  for (const [label, fields, createPointer] of cases) {
    const createPayload = expandTermsRefs(conformance.services.serviceB.request)
    createPayload.slug = `invalid-form-${label.replaceAll('_', '-')}`
    createPayload.requestFormConfig = { fields, schemaVersion: 2 }
    const created = engine.createWorkspaceService(
      wsId,
      createPayload,
      {
        serviceId: `31000000-0000-4000-8000-00000000000${cases.findIndex(c => c[0] === label) + 1}`,
      },
      '2027-01-05T00:00:00Z',
    )
    assertValidProblem(created, 422, 'invalid_linked_form_choice', createPointer)

    const updated = engine.updateWorkspaceService(
      wsId,
      serviceAId,
      {
        expectedServiceRevision: 1,
        requestFormConfig: { fields: [existingField, ...fields], schemaVersion: 2 },
      },
      '2027-01-05T00:01:00Z',
    )
    const updatePointer = createPointer.replace(
      /\/fields\/(\d+)\//,
      (_, idx) => `/fields/${Number(idx) + 1}/`,
    )
    assertValidProblem(updated, 422, 'invalid_linked_form_choice', updatePointer)
  }

  assert.deepEqual(engine.listWorkspaceServices(wsId).result, initialServices)
  assert.deepEqual(engine.getWorkspaceService(wsId, serviceAId).result, baseServiceA)
})

test('Malformed HTTP writes return 400 invalid_request without mutating state', () => {
  const { engine, wsId, serviceAId, serviceBId } = seedEngine()
  const initialPolicy = engine.getWorkspaceDefaultPolicy(wsId).result
  const initialServices = engine.listWorkspaceServices(wsId).result
  const initialServiceA = engine.getWorkspaceService(wsId, serviceAId).result
  const validCreate = expandTermsRefs(conformance.services.serviceB.request)

  const badUpdates = [
    { serviceRevision: 99 },
    { serviceId: serviceAId },
    { termsDocument: expandTermsRefs(conformance.termsDocuments.minimalTerms) },
    { policyConfiguration: null },
    { addOnGroups: null },
    { requestFormConfig: null },
    { basePrice: null },
    { name: '' },
    null,
    [],
  ]
  for (const patch of badUpdates) {
    const res = engine.updateWorkspaceService(wsId, serviceAId, patch, '2027-01-05T01:00:00Z')
    assertValidProblem(res, 400, 'invalid_request')
  }

  const missingSummary = structuredClone(validCreate)
  delete missingSummary.summary
  const badCreates = [
    {
      ...structuredClone(validCreate),
      serviceId: '32000000-0000-4000-8000-000000000001',
      slug: 'extra-id',
    },
    { ...structuredClone(validCreate), serviceRevision: 1, slug: 'extra-rev' },
    { ...missingSummary, slug: 'missing-summary' },
    { ...structuredClone(validCreate), policyConfiguration: null, slug: 'null-policy' },
    { ...structuredClone(validCreate), addOnGroups: [null], slug: 'null-addon' },
    {
      ...structuredClone(validCreate),
      requestFormConfig: { fields: [null], schemaVersion: 2 },
      slug: 'null-field',
    },
    {
      ...structuredClone(validCreate),
      slug: 'null-terms-value',
      policyConfiguration: {
        ...structuredClone(validCreate.policyConfiguration),
        termsDocument: { mode: 'override', value: null },
      },
    },
  ]
  for (const [idx, payload] of badCreates.entries()) {
    const res = engine.createWorkspaceService(
      wsId,
      payload,
      { serviceId: `32000000-0000-4000-8000-${String(idx + 10).padStart(12, '0')}` },
      '2027-01-05T01:01:00Z',
    )
    assertValidProblem(res, 400, 'invalid_request')
  }

  const badPolicyPatches = [
    { serviceRevision: 99 },
    { policyId: initialPolicy.policyId },
    { workspaceId: wsId },
    { currency: 'USD' },
    { termsDocument: null },
    { includedRevisionCount: '2' },
    { extra: true, publicDesignerName: '   ' },
    null,
  ]
  for (const patch of badPolicyPatches) {
    const res = engine.updateWorkspaceDefaultPolicy(wsId, patch, '2027-01-05T01:02:00Z')
    assertValidProblem(res, 400, 'invalid_request')
  }

  const malformedDoc = {
    editor: 'lexical',
    root: { type: 'root', children: null, direction: 'ltr', format: '', indent: 0, version: 1 },
    schemaVersion: 1,
  }
  const malformedRes = engine.updateWorkspaceDefaultPolicy(
    wsId,
    { termsDocument: malformedDoc },
    '2027-01-05T01:03:00Z',
  )
  assertValidProblem(malformedRes, 422, 'invalid_terms_document', '/termsDocument/root/children')

  const slugA = conformance.services.serviceA.request.slug
  const dupSelection = { addOnId: '60000000-0000-4000-8000-000000000002', quantity: 1 }
  const badPublicRequests = [
    {
      answers: [],
      selections: [{ addOnId: dupSelection.addOnId, quantity: 0 }],
      serviceRevision: 1,
    },
    {
      answers: [],
      selections: [{ addOnId: dupSelection.addOnId, quantity: -1 }],
      serviceRevision: 1,
    },
    { answers: [], selections: [dupSelection, structuredClone(dupSelection)], serviceRevision: 1 },
    { answers: [], selections: [], serviceId: serviceAId, serviceRevision: 99 },
  ]
  for (const req of badPublicRequests) {
    const res = engine.calculatePublicEstimate(conformance.workspace.designerSlug, slugA, req)
    assertValidProblem(res, 400, 'invalid_request')
  }

  const commissionId = '95000000-0000-4000-8000-000000000001'
  engine.submitCommission(commissionId, serviceAId)
  const sampleCustom = {
    ...structuredClone(conformance.policySuggestion.confirmedItem),
    confirmedByDesigner: false,
  }
  const badQuoteRequests = [
    {
      answers: [],
      customItems: [sampleCustom],
      selections: [],
      serviceId: serviceAId,
      serviceRevision: 1,
    },
    {
      answers: [],
      selections: [],
      serviceId: serviceAId,
      serviceRevision: 1,
      customItems: [
        {
          ...structuredClone(conformance.policySuggestion.confirmedItem),
          catalogMutation: 'update',
        },
      ],
    },
    {
      answers: [],
      customItems: [],
      selections: [{ addOnId: dupSelection.addOnId, quantity: 0 }],
      serviceId: serviceAId,
      serviceRevision: 1,
    },
    {
      answers: [],
      customItems: [],
      selections: [dupSelection, structuredClone(dupSelection)],
      serviceId: serviceAId,
      serviceRevision: 1,
    },
    {
      answers: [],
      customItems: [],
      selections: [{ addOnId: dupSelection.addOnId, quantity: 0 }],
      serviceId: serviceBId,
      serviceRevision: 99,
    },
  ]
  for (const req of badQuoteRequests) {
    const res = engine.calculateAuthorizedQuote(wsId, commissionId, req, {
      calculationId: '95000000-0000-4000-8000-000000000002',
    })
    assertValidProblem(res, 400, 'invalid_request')
  }

  assert.deepEqual(engine.getWorkspaceDefaultPolicy(wsId).result, initialPolicy)
  assert.deepEqual(engine.getWorkspaceService(wsId, serviceAId).result, initialServiceA)
  assert.equal(engine.getWorkspaceService(wsId, serviceBId).result.serviceRevision, 1)
  assert.deepEqual(engine.listWorkspaceServices(wsId).result, initialServices)
})

test('Lexical schema-only violations report exact property JSON pointers', () => {
  const { engine, wsId, serviceAId } = seedEngine()
  const tooLongTextDoc = makeLexDoc([makeLexParagraph(1, [makeLexText('A'.repeat(2001))])])
  const indentedRootDoc = makeLexDoc([makeLexParagraph(1, [makeLexText('Ok')])])
  indentedRootDoc.root.indent = 1
  const badUuidDoc = makeLexDoc([
    { ...makeLexParagraph(1, [makeLexText('Ok')]), blockId: 'not-a-uuid' },
  ])

  assertValidProblem(
    validateLexicalDocument(tooLongTextDoc),
    422,
    'invalid_terms_document',
    '/root/children/0/children/0/text',
  )
  assertValidProblem(
    validateLexicalDocument(indentedRootDoc),
    422,
    'invalid_terms_document',
    '/root/indent',
  )
  assertValidProblem(
    validateLexicalDocument(badUuidDoc),
    422,
    'invalid_terms_document',
    '/root/children/0/blockId',
  )

  const serviceA = engine.getWorkspaceService(wsId, serviceAId).result
  const res = engine.updateWorkspaceService(
    wsId,
    serviceAId,
    {
      expectedServiceRevision: 1,
      policyConfiguration: {
        ...structuredClone(serviceA.policyConfiguration),
        termsDocument: { mode: 'override', value: tooLongTextDoc },
      },
    },
    '2027-01-05T02:00:00Z',
  )
  assertValidProblem(
    res,
    422,
    'invalid_terms_document',
    '/policyConfiguration/termsDocument/value/root/children/0/children/0/text',
  )
})

test('Expanded terms overflow rolls back create, update, and Workspace propagation atomically', () => {
  const { engine, wsId, serviceAId, serviceBId } = seedEngine()
  const overflowBasePriceDoc = makeExpandedLimitDoc(1961, 'basePrice')
  assert.equal(validateLexicalDocument(overflowBasePriceDoc), null)

  const createPayload = expandTermsRefs(conformance.services.serviceB.request)
  createPayload.slug = 'overflow-on-create'
  createPayload.basePrice = { amount: 500000, currency: 'IDR' }
  createPayload.policyConfiguration = {
    ...structuredClone(createPayload.policyConfiguration),
    termsDocument: { mode: 'override', value: overflowBasePriceDoc },
  }
  assertValidProblem(
    engine.createWorkspaceService(
      wsId,
      createPayload,
      { serviceId: '33000000-0000-4000-8000-000000000001' },
      '2027-01-05T03:00:00Z',
    ),
    422,
    'invalid_terms_document',
    '/policyConfiguration/termsDocument/value/root',
  )

  // Base price expansion overflow when updating termsDocument and when increasing basePrice.
  const serviceB = engine.getWorkspaceService(wsId, serviceBId).result
  assertValidProblem(
    engine.updateWorkspaceService(
      wsId,
      serviceBId,
      {
        expectedServiceRevision: 1,
        policyConfiguration: {
          ...structuredClone(serviceB.policyConfiguration),
          termsDocument: { mode: 'override', value: overflowBasePriceDoc },
        },
      },
      '2027-01-05T03:01:00Z',
    ),
    422,
    'invalid_terms_document',
    '/policyConfiguration/termsDocument/value/root',
  )

  const tightBasePriceDoc = makeExpandedLimitDoc(1957, 'basePrice')
  const tightServiceId = '33000000-0000-4000-8000-000000000002'
  const tightCreate = expandTermsRefs(conformance.services.serviceB.request)
  tightCreate.slug = 'tight-price-terms'
  tightCreate.basePrice = { amount: 1, currency: 'IDR' }
  tightCreate.policyConfiguration = {
    ...structuredClone(tightCreate.policyConfiguration),
    termsDocument: { mode: 'override', value: tightBasePriceDoc },
  }
  assert.equal(
    engine.createWorkspaceService(
      wsId,
      tightCreate,
      { serviceId: tightServiceId },
      '2027-01-05T03:02:00Z',
    ).ok,
    true,
  )
  assertValidProblem(
    engine.updateWorkspaceService(
      wsId,
      tightServiceId,
      { basePrice: { amount: 500000, currency: 'IDR' }, expectedServiceRevision: 1 },
      '2027-01-05T03:03:00Z',
    ),
    422,
    'invalid_terms_document',
    '/policyConfiguration/termsDocument/value/root',
  )
  const retained = engine.getWorkspaceService(wsId, tightServiceId).result
  assert.equal(retained.serviceRevision, 1)
  assert.deepEqual(retained.pricingBasis.basePrice, { amount: 1, currency: 'IDR' })

  // Workspace inheriting termsDocument propagation rollback leaves policy and all Services unchanged.
  const beforePolicy = engine.getWorkspaceDefaultPolicy(wsId).result
  const beforeA = engine.getWorkspaceService(wsId, serviceAId).result
  const beforeB = engine.getWorkspaceService(wsId, serviceBId).result
  const beforeEstimateB = engine.calculatePublicEstimate(
    conformance.workspace.designerSlug,
    conformance.services.serviceB.request.slug,
    { answers: [], selections: [], serviceRevision: 1 },
  )
  assert.equal(beforeEstimateB.status, 200)
  assertValidProblem(
    engine.updateWorkspaceDefaultPolicy(
      wsId,
      { expectedPolicyRevision: 1, termsDocument: overflowBasePriceDoc },
      '2027-01-05T03:04:00Z',
    ),
    422,
    'invalid_terms_document',
    '/termsDocument/root',
  )
  assert.deepEqual(engine.getWorkspaceDefaultPolicy(wsId).result, beforePolicy)
  assert.deepEqual(engine.getWorkspaceService(wsId, serviceAId).result, beforeA)
  assert.deepEqual(engine.getWorkspaceService(wsId, serviceBId).result, beforeB)
  assert.deepEqual(
    engine.calculatePublicEstimate(
      conformance.workspace.designerSlug,
      conformance.services.serviceB.request.slug,
      { answers: [], selections: [], serviceRevision: 1 },
    ),
    beforeEstimateB,
  )

  // Longer publicDesignerName overflowing a later-iterated Service must not advance earlier Services.
  const nameEngine = createAuthoringEngine()
  assert.equal(
    nameEngine.updateWorkspaceDefaultPolicy(
      wsId,
      { publicDesignerName: 'A' },
      '2027-01-05T03:05:00Z',
    ).ok,
    true,
  )
  assert.equal(
    nameEngine.createWorkspaceService(
      wsId,
      conformance.services.serviceA.request,
      { serviceId: serviceAId },
      '2027-01-05T03:06:00Z',
    ).ok,
    true,
  )
  const tightNameDoc = makeExpandedLimitDoc(1961, 'publicDesignerName')
  const secondCreate = expandTermsRefs(conformance.services.serviceB.request)
  secondCreate.policyConfiguration = {
    ...structuredClone(secondCreate.policyConfiguration),
    termsDocument: { mode: 'override', value: tightNameDoc },
  }
  assert.equal(
    nameEngine.createWorkspaceService(
      wsId,
      secondCreate,
      { serviceId: serviceBId },
      '2027-01-05T03:07:00Z',
    ).ok,
    true,
  )
  const policyBeforeName = nameEngine.getWorkspaceDefaultPolicy(wsId).result
  assertValidProblem(
    nameEngine.updateWorkspaceDefaultPolicy(
      wsId,
      { publicDesignerName: 'B'.repeat(20) },
      '2027-01-05T03:08:00Z',
    ),
    422,
    'invalid_terms_document',
    '/policyConfiguration/termsDocument/value/root',
  )
  assert.deepEqual(nameEngine.getWorkspaceDefaultPolicy(wsId).result, policyBeforeName)
  assert.equal(nameEngine.getWorkspaceService(wsId, serviceAId).result.serviceRevision, 1)
  assert.equal(nameEngine.getWorkspaceService(wsId, serviceBId).result.serviceRevision, 1)
})

test('ISO 4217 minor units format IQD with three decimal places and IDR with zero', () => {
  assert.equal(
    formatDynamicFieldValue('basePrice', { basePrice: { amount: 500000, currency: 'IQD' } }),
    'IQD 500.000',
  )
  assert.equal(
    formatDynamicFieldValue('basePrice', { basePrice: { amount: 500000, currency: 'IDR' } }),
    'IDR 500,000',
  )
})

test('Lexical raw expression checks cross links but reset at dynamic fields and linebreaks', () => {
  const makeLink = children => ({
    type: 'link',
    children,
    rel: 'noopener noreferrer',
    target: '_blank',
    title: 'Link',
    url: 'https://example.com',
    version: 1,
  })
  const textBeforeLink = makeLexDoc([
    makeLexParagraph(1, [makeLexText('$'), makeLink([makeLexText('{basePrice * 0.9}')])]),
  ])
  const linkBeforeText = makeLexDoc([
    makeLexParagraph(1, [makeLink([makeLexText('Price $')]), makeLexText('{basePrice}')]),
  ])
  assertValidProblem(
    validateLexicalDocument(textBeforeLink),
    422,
    'invalid_terms_document',
    '/root/children/0/children',
  )
  assertValidProblem(
    validateLexicalDocument(linkBeforeText),
    422,
    'invalid_terms_document',
    '/root/children/0/children',
  )

  const separatedText = makeLexDoc([
    makeLexParagraph(1, [makeLexText('{'), makeLexField('basePrice'), makeLexText('{')]),
    makeLexParagraph(2, [makeLexText('<'), { type: 'linebreak', version: 1 }, makeLexText('%')]),
    makeLexParagraph(3, [
      makeLexText('$'),
      makeLink([makeLexField('serviceName'), makeLexText('{')]),
    ]),
  ])
  assert.equal(validateLexicalDocument(separatedText), null)
})

test('Lexical and authoring character limits count Unicode code points rather than UTF-16 code units', () => {
  const emojiLinkDoc = makeLexDoc([
    makeLexParagraph(1, [
      {
        type: 'link',
        children: [makeLexText('Terms')],
        rel: 'noopener noreferrer',
        target: '_blank',
        title: '😀'.repeat(101),
        url: 'https://example.com',
        version: 1,
      },
    ]),
  ])
  assert.equal(validateLexicalDocument(emojiLinkDoc), null)

  const { engine, wsId } = seedEngine()
  assert.equal(
    engine.updateWorkspaceDefaultPolicy(
      wsId,
      { publicDesignerName: '😀'.repeat(120) },
      '2027-01-05T04:00:00Z',
    ).ok,
    true,
  )
  assertValidProblem(
    engine.updateWorkspaceDefaultPolicy(
      wsId,
      { publicDesignerName: '😀'.repeat(121) },
      '2027-01-05T04:01:00Z',
    ),
    422,
    'invalid_policy_configuration',
    '/publicDesignerName',
  )

  const maxCodePointParagraphs = Array.from({ length: 19 }, (_, idx) =>
    makeLexParagraph(idx + 1, [makeLexText('😀'.repeat(2000))]),
  )
  maxCodePointParagraphs.push(makeLexParagraph(20, [makeLexText('😀'.repeat(1962))]))
  const maxCodePointDoc = makeLexDoc(maxCodePointParagraphs)
  assert.equal(validateLexicalDocument(maxCodePointDoc), null)
  const resolved = resolveLexicalDocument(maxCodePointDoc, {
    serviceRevision: 1,
    source: {
      baseEstimatedTurnaroundWorkingDays: 5,
      basePrice: { amount: 500000, currency: 'IDR' },
      includedRevisionCount: 2,
      publicDesignerName: 'Studio',
      serviceName: 'Service',
    },
    sourcePolicyRef: {
      id: conformance.services.serviceA.serviceId,
      kind: 'ServicePolicy',
      revision: 1,
    },
  })
  assert.equal(resolved.error, undefined)
  assert.equal([...resolved.value.renderedPlainText].length, 40000)
})

test('Pricing rejects invalid selection constraints, custom-item duplicates, suggestion mismatches, and Quote serviceId mismatches', () => {
  const { engine, wsId, serviceAId, serviceBId } = seedEngine()
  const slugA = conformance.services.serviceA.request.slug
  const linkedOption = conformance.services.serviceA.request.addOnGroups[0].options[0]
  const standaloneOption = conformance.services.serviceA.request.addOnGroups[0].options[1]

  assertValidProblem(
    engine.calculatePublicEstimate(conformance.workspace.designerSlug, slugA, {
      answers: [],
      selections: [{ addOnId: standaloneOption.addOnId, quantity: 2 }],
      serviceRevision: 1,
    }),
    422,
    'addon_quantity_exceeds_maximum',
  )
  assertValidProblem(
    engine.calculatePublicEstimate(conformance.workspace.designerSlug, slugA, {
      answers: [],
      serviceRevision: 1,
      selections: [
        { addOnId: standaloneOption.addOnId, quantity: 1 },
        { addOnId: standaloneOption.addOnId, quantity: 2 },
      ],
    }),
    422,
    'duplicate_addon_selection',
  )
  assertValidProblem(
    engine.calculatePublicEstimate(conformance.workspace.designerSlug, slugA, {
      answers: conformance.publicSelections.answers,
      selections: [{ addOnId: linkedOption.addOnId, quantity: 1 }],
      serviceRevision: 1,
    }),
    422,
    'duplicate_linked_addon_selection',
  )

  const reqSingleId = '34000000-0000-4000-8000-000000000001'
  const reqSingleCreate = expandTermsRefs(conformance.services.serviceB.request)
  reqSingleCreate.slug = 'required-single-group'
  reqSingleCreate.addOnGroups = [
    {
      groupId: '51000000-0000-4000-8000-000000000001',
      label: 'Required tier',
      required: true,
      selectionMode: 'single',
      options: [
        {
          additionalTurnaround: { enabled: false },
          addOnId: '61000000-0000-4000-8000-000000000001',
          defaultQuantity: 1,
          label: 'Standard',
          maxQuantity: 1,
          unitRule: { kind: 'fixed', unitAmount: { amount: 10000, currency: 'IDR' } },
          visibility: 'client_selectable',
        },
        {
          additionalTurnaround: { enabled: false },
          addOnId: '61000000-0000-4000-8000-000000000002',
          defaultQuantity: 1,
          label: 'Express',
          maxQuantity: 1,
          unitRule: { kind: 'fixed', unitAmount: { amount: 20000, currency: 'IDR' } },
          visibility: 'client_selectable',
        },
      ],
    },
  ]
  assert.equal(
    engine.createWorkspaceService(
      wsId,
      reqSingleCreate,
      { serviceId: reqSingleId },
      '2027-01-05T05:00:00Z',
    ).ok,
    true,
  )
  assertValidProblem(
    engine.calculatePublicEstimate(conformance.workspace.designerSlug, reqSingleCreate.slug, {
      answers: [],
      selections: [],
      serviceRevision: 1,
    }),
    422,
    'missing_required_addon_group',
  )
  assertValidProblem(
    engine.calculatePublicEstimate(conformance.workspace.designerSlug, reqSingleCreate.slug, {
      answers: [],
      serviceRevision: 1,
      selections: [
        { addOnId: '61000000-0000-4000-8000-000000000001', quantity: 1 },
        { addOnId: '61000000-0000-4000-8000-000000000002', quantity: 1 },
      ],
    }),
    422,
    'conflicting_addon_selection',
  )

  const commissionId = '96000000-0000-4000-8000-000000000001'
  engine.submitCommission(commissionId, serviceAId)
  const serviceA = engine.getWorkspaceService(wsId, serviceAId).result
  const suggestionSpec = conformance.policySuggestion
  const blockCitation = {
    source: structuredClone(serviceA.effectivePolicy.effectivePolicyRef),
    locator: {
      blockId: suggestionSpec.blockId,
      kind: 'Block',
      quote: suggestionSpec.quote,
    },
  }
  const pendingSuggestion = {
    citations: [blockCitation],
    includedInTotal: false,
    label: suggestionSpec.label,
    proposedQuantity: suggestionSpec.proposedQuantity,
    proposedUnitRule: structuredClone(suggestionSpec.proposedUnitRule),
    status: 'pending_confirmation',
    suggestionId: suggestionSpec.suggestionId,
  }
  const baseItem = {
    ...structuredClone(suggestionSpec.confirmedItem),
    citations: [blockCitation],
    sourceSuggestionId: suggestionSpec.suggestionId,
  }
  const quoteExtras = {
    calculationId: '96000000-0000-4000-8000-000000000002',
    policySuggestions: [pendingSuggestion],
  }

  assertValidProblem(
    engine.calculateAuthorizedQuote(
      wsId,
      commissionId,
      {
        answers: [],
        selections: [],
        serviceId: serviceAId,
        serviceRevision: 1,
        customItems: [
          baseItem,
          { ...structuredClone(baseItem), itemId: '97000000-0000-4000-8000-000000000099' },
        ],
      },
      quoteExtras,
    ),
    422,
    'duplicate_addon_selection',
  )
  assertValidProblem(
    engine.calculateAuthorizedQuote(
      wsId,
      commissionId,
      {
        answers: [],
        customItems: [baseItem, { ...structuredClone(baseItem), label: 'Different label' }],
        selections: [],
        serviceId: serviceAId,
        serviceRevision: 1,
      },
      quoteExtras,
    ),
    422,
    'duplicate_addon_selection',
  )
  assertValidProblem(
    engine.calculateAuthorizedQuote(
      wsId,
      commissionId,
      {
        answers: [],
        selections: [],
        serviceId: serviceAId,
        serviceRevision: 1,
        customItems: [
          {
            ...structuredClone(baseItem),
            sourceSuggestionId: '97000000-0000-4000-8000-0000000000aa',
          },
        ],
      },
      quoteExtras,
    ),
    422,
    'invalid_addon_selection',
  )
  assertValidProblem(
    engine.calculateAuthorizedQuote(
      wsId,
      commissionId,
      {
        answers: [],
        customItems: [baseItem],
        selections: [],
        serviceId: serviceAId,
        serviceRevision: 1,
      },
      {
        calculationId: quoteExtras.calculationId,
        policySuggestions: [{ ...structuredClone(pendingSuggestion), status: 'dismissed' }],
      },
    ),
    422,
    'invalid_addon_selection',
  )
  assertValidProblem(
    engine.calculateAuthorizedQuote(
      wsId,
      commissionId,
      {
        answers: [],
        customItems: [],
        selections: [],
        serviceId: serviceBId,
        serviceRevision: 1,
      },
      { calculationId: quoteExtras.calculationId },
    ),
    409,
    'service_revision_mismatch',
  )
})

test('No-op Workspace default policy update preserves policyRevision and all Service revisions', () => {
  const { engine, wsId, serviceAId, serviceBId } = seedEngine()
  const before = engine.getWorkspaceDefaultPolicy(wsId).result
  const res = engine.updateWorkspaceDefaultPolicy(
    wsId,
    { includedRevisionCount: before.includedRevisionCount },
    '2027-01-05T06:00:00Z',
  )
  assert.equal(res.status, 200)
  assert.equal(res.result.workspaceDefaultPolicy.policyRevision, 1)
  assert.deepEqual(res.result.advancedInheritingServiceIds, [])
  assert.deepEqual(res.result.workspaceDefaultPolicy, before)
  assert.equal(engine.getWorkspaceService(wsId, serviceAId).result.serviceRevision, 1)
  assert.equal(engine.getWorkspaceService(wsId, serviceBId).result.serviceRevision, 1)
})

test('freezeProposalVersion rejects stale or mismatched quotes without storing or overwriting snapshots', () => {
  const { engine, wsId, serviceAId, serviceBId } = seedEngine()
  const commissionId = '98000000-0000-4000-8000-000000000001'
  const otherCommissionId = '98000000-0000-4000-8000-000000000002'
  const staleProposalId = '98000000-0000-4000-8000-000000000011'
  const wrongCommissionProposalId = '98000000-0000-4000-8000-000000000012'
  const wrongServiceProposalId = '98000000-0000-4000-8000-000000000013'
  const currentProposalId = '98000000-0000-4000-8000-000000000014'
  const quoteInput = serviceRevision => ({
    answers: conformance.publicSelections.answers,
    customItems: [],
    selections: conformance.publicSelections.selections,
    serviceId: serviceAId,
    serviceRevision,
  })

  // Initial quote on rev 1 succeeds before the Service changes turnaround and price.
  engine.submitCommission(commissionId, serviceAId)
  const quoteRev1 = engine.calculateAuthorizedQuote(wsId, commissionId, quoteInput(1), {
    calculationId: '98000000-0000-4000-8000-000000000021',
  })
  assert.equal(quoteRev1.ok, true)
  assertValidV2('AuthorizedQuoteCalculationResult', quoteRev1.result)
  assert.equal(quoteRev1.result.baseEstimatedTurnaroundWorkingDays, 5)

  // Advance Service A to rev 2 with a different turnaround and base price, then rebase.
  const updated = engine.updateWorkspaceService(
    wsId,
    serviceAId,
    {
      baseEstimatedTurnaroundWorkingDays: 7,
      basePrice: { amount: 650000, currency: 'IDR' },
      expectedServiceRevision: 1,
    },
    '2027-01-05T06:00:00Z',
  )
  assert.equal(updated.ok, true)
  assert.equal(updated.result.serviceRevision, 2)
  const rebased = engine.rebaseCommissionBasis(wsId, commissionId, '2027-01-05T07:00:00Z')
  assert.equal(rebased.ok, true)
  assert.equal(rebased.result.activeBasis.serviceRevision, 2)

  // Freezing the retained rev 1 quote against the rebased rev 2 basis fails and stores nothing.
  assertValidProblem(
    engine.freezeProposalVersion(
      staleProposalId,
      commissionId,
      quoteRev1.result,
      '2027-01-05T08:00:00Z',
    ),
    409,
    'service_revision_mismatch',
  )
  assert.equal(engine.getFrozenProposal(staleProposalId), undefined)

  // A legitimate rev 2 quote for another Commission fails the commissionId check alone.
  engine.submitCommission(otherCommissionId, serviceAId)
  const otherCommissionQuote = engine.calculateAuthorizedQuote(
    wsId,
    otherCommissionId,
    quoteInput(2),
    { calculationId: '98000000-0000-4000-8000-000000000022' },
  )
  assert.equal(otherCommissionQuote.ok, true)
  assertValidProblem(
    engine.freezeProposalVersion(
      wrongCommissionProposalId,
      commissionId,
      otherCommissionQuote.result,
      '2027-01-05T08:00:00Z',
    ),
    409,
    'service_revision_mismatch',
  )
  assert.equal(engine.getFrozenProposal(wrongCommissionProposalId), undefined)

  // A current quote matching the rebased rev 2 basis freezes with coherent turnaround and total.
  const quoteRev2 = engine.calculateAuthorizedQuote(wsId, commissionId, quoteInput(2), {
    calculationId: '98000000-0000-4000-8000-000000000023',
  })
  assert.equal(quoteRev2.ok, true)
  assertValidV2('AuthorizedQuoteCalculationResult', quoteRev2.result)
  const frozenCurrent = engine.freezeProposalVersion(
    currentProposalId,
    commissionId,
    quoteRev2.result,
    '2027-01-05T08:00:00Z',
  )
  assertValidAuthoring('FrozenProposalTermsSnapshot', frozenCurrent)
  assertValidV2('FrozenProposalTermsSnapshot', frozenCurrent)
  assert.equal(frozenCurrent.serviceRevision, 2)
  assert.equal(frozenCurrent.baseEstimatedTurnaroundWorkingDays, 7)
  assert.equal(
    frozenCurrent.resolvedTerms.resolvedFieldValues.estimatedTurnaroundWorkingDays,
    '7 Working Days',
  )
  assert.deepEqual(frozenCurrent.offeredTotal, quoteRev2.result.totalAmount)
  assert.equal(
    frozenCurrent.totalEstimatedTurnaroundWorkingDays,
    quoteRev2.result.estimatedTurnaroundWorkingDays,
  )

  // A quote with matching commissionId and serviceRevision but a different serviceId is rejected.
  assertValidProblem(
    engine.freezeProposalVersion(
      wrongServiceProposalId,
      commissionId,
      { ...quoteRev2.result, serviceId: serviceBId },
      '2027-01-05T09:00:00Z',
    ),
    409,
    'service_revision_mismatch',
  )
  assert.equal(engine.getFrozenProposal(wrongServiceProposalId), undefined)

  // A stale quote also cannot overwrite a preexisting frozen snapshot.
  assertValidProblem(
    engine.freezeProposalVersion(
      currentProposalId,
      commissionId,
      quoteRev1.result,
      '2027-01-05T09:00:00Z',
    ),
    409,
    'service_revision_mismatch',
  )
  assert.deepEqual(engine.getFrozenProposal(currentProposalId), frozenCurrent)
})
