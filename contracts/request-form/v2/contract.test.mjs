import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import {
  findExcessRequiredFileFieldIndex,
  hasInvalidFieldBounds,
  MAX_TOTAL_ATTACHMENTS,
} from './configuration-rules.mjs'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))

const REQUEST_FORM_SCHEMA_ID =
  'https://schemas.beresin.example/request-form/v2/request-form.schema.json'
const REVISION_COMPATIBILITY_SCHEMA_ID =
  'https://schemas.beresin.example/request-form/v2/revision-compatibility.schema.json'
const ALLOWED_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
const ALLOWED_CONTENT_TYPE_SET = new Set(ALLOWED_CONTENT_TYPES)
const MAX_ATTACHMENT_BYTES = 10_000_000

const readJson = (path, base = import.meta.url) =>
  JSON.parse(readFileSync(new URL(path, base), 'utf8'))

function resolveComponentRef(bundle, node) {
  if (!node?.$ref) return node
  const [, section, name] = node.$ref.match(/^#\/components\/([^/]+)\/([^/]+)$/) ?? []
  assert.ok(section && name, `Unsupported component ref: ${node.$ref}`)
  const target = bundle.components?.[section]?.[name]
  assert.ok(target, `Unresolved component ref: ${node.$ref}`)
  return target
}

const v2Bundle = JSON.parse(
  execFileSync(
    process.execPath,
    [
      redocly,
      'bundle',
      '--config',
      'contracts/http/redocly.yaml',
      'contracts/http/v2/openapi.yaml',
      '--ext',
      'json',
      '--component-renaming-conflicts-severity=error',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  ),
)
const v2Ajv = new Ajv2020({ strict: false })
addFormats(v2Ajv)
v2Ajv.addSchema(v2Bundle, 'v2/openapi.json')
const getV2Validator = name => {
  const validate = v2Ajv.getSchema(`v2/openapi.json#/components/schemas/${name}`)
  assert.ok(validate, `Missing bundled schema v2/openapi.json#${name}`)
  return validate
}
const validateLinkedChoiceRefV2 = getV2Validator('LinkedFormChoiceRef')
const validateIdempotencyKeyV2 = getV2Validator('IdempotencyKey')
const validateBriefSubmissionV2 = getV2Validator('BriefSubmission')
const validateBriefReceiptV2 = getV2Validator('BriefReceipt')
const validateProblemV2 = getV2Validator('Problem')
const validateBriefMissingRequiredFieldV2 = getV2Validator('BriefMissingRequiredFieldProblem')
const validateBriefInvalidFieldAnswerV2 = getV2Validator('BriefInvalidFieldAnswerProblem')
const validateBriefSubmissionUnprocessableV2 = getV2Validator('BriefSubmissionUnprocessableProblem')

const requestFormAjv = new Ajv2020({ allErrors: true, strict: true })
addFormats(requestFormAjv)
const commonSchema = readJson('../../messaging/v2/schemas/common.schema.json')
const requestFormSchema = readJson('./schemas/request-form.schema.json')
const revisionCompatibilitySchema = readJson('./schemas/revision-compatibility.schema.json')
requestFormAjv.addSchema(commonSchema)
requestFormAjv.addSchema(requestFormSchema)
requestFormAjv.addSchema(revisionCompatibilitySchema)

const validateRequestForm = requestFormAjv.getSchema(REQUEST_FORM_SCHEMA_ID)
const validateCalendarDate = requestFormAjv.getSchema(
  `${REQUEST_FORM_SCHEMA_ID}#/$defs/CalendarDate`,
)
const validateRevisionCompatibility = requestFormAjv.getSchema(REVISION_COMPATIBILITY_SCHEMA_ID)
const validateReservationRecord = requestFormAjv.getSchema(
  `${REVISION_COMPATIBILITY_SCHEMA_ID}#/$defs/AttachmentReservationRecord`,
)
assert.ok(validateRequestForm, `Missing schema ${REQUEST_FORM_SCHEMA_ID}`)
assert.ok(validateCalendarDate, 'Missing CalendarDate schema')
assert.ok(validateRevisionCompatibility, `Missing schema ${REVISION_COMPATIBILITY_SCHEMA_ID}`)
assert.ok(validateReservationRecord, 'Missing AttachmentReservationRecord schema')

const conformance = readJson('./conformance-cases.json')

function assertValidCompatibility(result, label = 'RevisionCompatibilityResult') {
  assert.equal(
    validateRevisionCompatibility(result),
    true,
    `${label}: ${JSON.stringify(validateRevisionCompatibility.errors)}`,
  )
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

function canonicalizeJson(value) {
  if (Array.isArray(value)) return value.map(canonicalizeJson)
  if (value !== null && typeof value === 'object') {
    const sorted = {}
    for (const key of Object.keys(value).toSorted()) {
      sorted[key] = canonicalizeJson(value[key])
    }
    return sorted
  }
  return value
}

function canonicalKey(value) {
  return JSON.stringify(canonicalizeJson(value))
}

function pricingBasisProjection(pricingBasis) {
  return canonicalKey({
    addOnGroups: pricingBasis.addOnGroups,
    baseEstimatedTurnaroundWorkingDays: pricingBasis.baseEstimatedTurnaroundWorkingDays,
    basePrice: pricingBasis.basePrice,
  })
}

function isSelectionModeChanged(previousField, currentField) {
  return (
    previousField?.answerType === 'choice' &&
    currentField.answerType === 'choice' &&
    previousField.selectionMode !== currentField.selectionMode
  )
}

function buildDerivedLinkedAddOn(fieldId, optionId, addOnId) {
  const linkedFormChoice = { fieldId, optionId }
  assert.equal(validateLinkedChoiceRefV2(linkedFormChoice), true)
  return {
    addOnId,
    linkedFormChoice,
    quantity: 1,
    selectionSource: 'linked_choice',
  }
}

function isFreshReconfirmationKey(nextKey, previousKey) {
  return (
    validateIdempotencyKeyV2(nextKey) &&
    validateIdempotencyKeyV2(previousKey) &&
    nextKey.toLowerCase() !== previousKey.toLowerCase()
  )
}

function problemResult(status, code, title, errors) {
  const problem = { type: 'about:blank', code, status, title }
  if (errors) problem.errors = errors
  return { consumedFileIds: [], ok: false, problem, status }
}

const CANONICAL_ARRAY_INDEX = /^(?:0|[1-9]\d*)$/

function stepJsonPointer(current, token) {
  if (Array.isArray(current)) {
    if (!CANONICAL_ARRAY_INDEX.test(token)) return { found: false }
    const index = Number(token)
    return index >= 0 && index < current.length
      ? { found: true, value: current[index] }
      : { found: false }
  }
  if (current !== null && typeof current === 'object' && Object.hasOwn(current, token)) {
    return { found: true, value: current[token] }
  }
  return { found: false }
}

function resolveJsonPointer(document, pointer) {
  if (typeof pointer !== 'string' || !pointer.startsWith('/')) {
    return { found: false }
  }
  const tokens = pointer
    .slice(1)
    .split('/')
    .map(token => token.replaceAll('~1', '/').replaceAll('~0', '~'))
  let current = document
  for (const token of tokens) {
    const next = stepJsonPointer(current, token)
    if (!next.found) return { found: false }
    current = next.value
  }
  return { found: true, value: current }
}

function recordPricingOption(group, option, byAddOnId, seenChoiceKeys, errors) {
  if (byAddOnId.has(option.addOnId)) {
    errors.push({ code: 'duplicate_addon_id', message: `Duplicate addOnId ${option.addOnId}` })
  }
  if (option.visibility === 'quote_only' && option.linkedFormChoice) {
    errors.push({
      addOnId: option.addOnId,
      code: 'quote_only_linked_choice',
      message: `Private option ${option.addOnId} cannot link to a Request Form choice.`,
    })
  }
  byAddOnId.set(option.addOnId, { group, option })
  if (!option.linkedFormChoice) return
  const pairKey = JSON.stringify([
    option.linkedFormChoice.fieldId,
    option.linkedFormChoice.optionId,
  ])
  if (seenChoiceKeys.has(pairKey)) {
    errors.push({
      code: 'duplicate_linked_form_choice',
      message: `Duplicate linkedFormChoice ${pairKey}`,
    })
  }
  seenChoiceKeys.add(pairKey)
}

function indexPricingOptions(pricingBasis) {
  const errors = []
  const seenGroups = new Set()
  const byAddOnId = new Map()
  const seenChoiceKeys = new Set()
  for (const group of pricingBasis.addOnGroups) {
    if (seenGroups.has(group.groupId)) {
      errors.push({ code: 'duplicate_group_id', message: `Duplicate groupId ${group.groupId}` })
    }
    seenGroups.add(group.groupId)
    for (const option of group.options) {
      recordPricingOption(group, option, byAddOnId, seenChoiceKeys, errors)
    }
  }
  return { byAddOnId, errors }
}

function collectFormChoiceLinks(field, formLinks, errors) {
  if (field.answerType !== 'choice') return
  const seenOptions = new Set()
  for (const option of field.options) {
    if (seenOptions.has(option.optionId)) {
      errors.push({
        code: 'duplicate_option_id',
        fieldId: field.fieldId,
        optionId: option.optionId,
      })
    }
    seenOptions.add(option.optionId)
    if (!option.linkedAddOnId) continue
    if (formLinks.has(option.linkedAddOnId)) {
      errors.push({
        addOnId: option.linkedAddOnId,
        code: 'duplicate_linked_addon_id',
        fieldId: field.fieldId,
        optionId: option.optionId,
      })
    } else {
      formLinks.set(option.linkedAddOnId, { fieldId: field.fieldId, optionId: option.optionId })
    }
  }
}

function verifyLinkBijection(formLinks, basisIndex, errors) {
  for (const [addOnId, formRef] of formLinks) {
    const entry = basisIndex.byAddOnId.get(addOnId)
    if (!entry) {
      errors.push({ addOnId, code: 'unknown_linked_addon', fieldId: formRef.fieldId })
      continue
    }
    if (entry.option.visibility !== 'client_selectable') {
      errors.push({
        addOnId,
        code: 'linked_addon_not_client_selectable',
        fieldId: formRef.fieldId,
      })
      continue
    }
    if (!isDeepStrictEqual(entry.option.linkedFormChoice, formRef)) {
      errors.push({ addOnId, code: 'linked_addon_choice_mismatch', fieldId: formRef.fieldId })
    }
  }
  for (const [addOnId, entry] of basisIndex.byAddOnId) {
    if (entry.option.visibility !== 'client_selectable' || !entry.option.linkedFormChoice) {
      continue
    }
    const formRef = formLinks.get(addOnId)
    if (!isDeepStrictEqual(formRef, entry.option.linkedFormChoice)) {
      errors.push({ addOnId, code: 'missing_form_choice_link' })
    }
  }
}

function validateRequestFormConfiguration(form, pricingBasis, options = {}) {
  const errors = []
  if (!validateRequestForm(form)) {
    return {
      errors: [{ code: 'invalid_request_form_schema', details: validateRequestForm.errors }],
      ok: false,
    }
  }
  const pricingSchemaName = options.pricingSchema ?? 'PublicServicePricingBasis'
  const validatePricing = getV2Validator(pricingSchemaName)
  if (!validatePricing(pricingBasis)) {
    return {
      errors: [{ code: 'invalid_pricing_basis_schema', details: validatePricing.errors }],
      ok: false,
    }
  }
  if (
    form.serviceId !== pricingBasis.serviceId ||
    form.serviceRevision !== pricingBasis.serviceRevision
  ) {
    errors.push({ code: 'service_basis_mismatch' })
  }

  const seenFields = new Set()
  const formLinks = new Map()
  for (const field of form.fields) {
    if (seenFields.has(field.fieldId)) {
      errors.push({ code: 'duplicate_field_id', fieldId: field.fieldId })
    }
    seenFields.add(field.fieldId)
    if (hasInvalidFieldBounds(field, validateCalendarDate)) {
      errors.push({ code: 'invalid_field_constraints', fieldId: field.fieldId })
    }
    collectFormChoiceLinks(field, formLinks, errors)
  }
  if (findExcessRequiredFileFieldIndex(form.fields) !== -1) {
    errors.push({ code: 'too_many_required_file_fields' })
  }

  const basisIndex = indexPricingOptions(pricingBasis)
  errors.push(...basisIndex.errors)
  verifyLinkBijection(formLinks, basisIndex, errors)
  return errors.length === 0 ? { ok: true } : { errors, ok: false }
}

function isMetadataValid(reservation) {
  return (
    ALLOWED_CONTENT_TYPE_SET.has(reservation.declaredContentType) &&
    reservation.actualContentType === reservation.declaredContentType &&
    reservation.actualSizeBytes === reservation.declaredSizeBytes &&
    reservation.actualSizeBytes >= 1 &&
    reservation.actualSizeBytes <= MAX_ATTACHMENT_BYTES
  )
}

function checkClaimFailureReason(claim, reservation, scope) {
  if (!reservation) return { reason: 'scope_mismatch', requiresReupload: true }
  if (claim.claimToken !== reservation.claimToken) {
    return { reason: 'invalid_claim_token', requiresReupload: true }
  }
  if (
    reservation.workspaceId !== scope.workspaceId ||
    reservation.serviceId !== scope.serviceId ||
    (claim.fieldId ?? null) !== (reservation.fieldId ?? null)
  ) {
    return { reason: 'scope_mismatch', requiresReupload: true }
  }

  // Evaluate field removal and type changes before expiry so unneeded files never request reupload.
  let contextualField = null
  if (claim.fieldId !== undefined) {
    contextualField = scope.currentFieldsById.get(claim.fieldId)
    if (!contextualField) return { reason: 'field_removed', requiresReupload: false }
    if (contextualField.answerType !== 'files') {
      return { reason: 'field_type_changed', requiresReupload: false }
    }
  }

  if (reservation.consumed) return { reason: 'claim_already_used', requiresReupload: true }
  if (!reservation.uploadCompleted) return { reason: 'upload_incomplete', requiresReupload: true }
  if (!isMetadataValid(reservation)) return { reason: 'metadata_mismatch', requiresReupload: true }
  if (Date.parse(scope.now) >= Date.parse(reservation.claimExpiresAt)) {
    return { reason: 'claim_expired', requiresReupload: true }
  }
  if (contextualField === null) return null
  const { allowedContentTypes, maxSizeBytes } = contextualField.constraints
  if (
    !allowedContentTypes.includes(reservation.actualContentType) ||
    reservation.actualSizeBytes > maxSizeBytes
  ) {
    return { reason: 'constraint_incompatible', requiresReupload: true }
  }
  return null
}

function evaluateAttachmentsForCompatibility(attachments, reservations, scope) {
  const byFileId = new Map(reservations.map(item => [item.fileId, item]))
  const firstRequiresReuploadByFileId = new Map()
  const retainedByField = new Map()
  const decisions = []
  let retainedCount = 0

  for (const claim of attachments) {
    const base =
      claim.fieldId === undefined
        ? { fileId: claim.fileId }
        : { fieldId: claim.fieldId, fileId: claim.fileId }
    if (firstRequiresReuploadByFileId.has(claim.fileId)) {
      decisions.push({
        ...base,
        disposition: 'dropped',
        reason: 'duplicate_file_id',
        requiresReupload: firstRequiresReuploadByFileId.get(claim.fileId),
      })
      continue
    }
    const failure = checkClaimFailureReason(claim, byFileId.get(claim.fileId), scope)
    if (failure) {
      firstRequiresReuploadByFileId.set(claim.fileId, failure.requiresReupload)
      decisions.push({
        ...base,
        disposition: 'dropped',
        reason: failure.reason,
        requiresReupload: failure.requiresReupload,
      })
      continue
    }
    if (retainedCount >= MAX_TOTAL_ATTACHMENTS) {
      firstRequiresReuploadByFileId.set(claim.fileId, false)
      decisions.push({
        ...base,
        disposition: 'dropped',
        reason: 'total_limit_exceeded',
        requiresReupload: false,
      })
      continue
    }
    retainedCount += 1
    firstRequiresReuploadByFileId.set(claim.fileId, false)
    if (claim.fieldId !== undefined) {
      const list = retainedByField.get(claim.fieldId) ?? []
      list.push(claim.fileId)
      retainedByField.set(claim.fieldId, list)
    }
    decisions.push({ ...base, disposition: 'retained', reason: 'valid', requiresReupload: false })
  }
  return { decisions, retainedByField }
}

function codePointLength(value) {
  let count = 0
  for (let index = 0; index < value.length; index += 1) {
    if (value.codePointAt(index) > 0xffff) index += 1
    count += 1
  }
  return count
}

function isTextCompatible(value, field) {
  if (typeof value !== 'string' || value.length === 0) return false
  const { maxLength, minLength } = field.constraints ?? {}
  if (minLength === undefined && maxLength === undefined) return true
  const length = codePointLength(value)
  return (
    (minLength === undefined || length >= minLength) &&
    (maxLength === undefined || length <= maxLength)
  )
}

function isNumberCompatible(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false
  const { integerOnly, max, min } = field.constraints ?? {}
  if (integerOnly && !Number.isInteger(value)) return false
  if (min !== undefined && value < min) return false
  if (max !== undefined && value > max) return false
  return true
}

function isDateCompatible(value, field) {
  if (!validateCalendarDate(value)) return false
  const { maxDate, minDate } = field.constraints ?? {}
  if (minDate !== undefined && value < minDate) return false
  if (maxDate !== undefined && value > maxDate) return false
  return true
}

function isChoiceCardinalityValid(answer, field) {
  const hasDuplicates = new Set(answer.value).size !== answer.value.length
  const count = answer.value.length
  const { maxSelections, minSelections } = field.constraints ?? {}
  const singleInvalid = field.selectionMode === 'single' && count !== 1
  const multipleInvalid =
    field.selectionMode === 'multiple' &&
    ((minSelections !== undefined && count < minSelections) ||
      (maxSelections !== undefined && count > maxSelections))
  return !hasDuplicates && count >= 1 && !singleInvalid && !multipleInvalid
}

function evaluateChoiceAnswer(answer, field) {
  const optionIds = new Set(field.options.map(option => option.optionId))
  const removedOptionIds = answer.value.filter(optionId => !optionIds.has(optionId))
  if (removedOptionIds.length > 0) {
    return {
      answerType: 'choice',
      disposition: 'dropped',
      fieldId: answer.fieldId,
      reason: 'option_removed',
      removedOptionIds,
    }
  }
  if (!isChoiceCardinalityValid(answer, field)) {
    return {
      answerType: 'choice',
      disposition: 'dropped',
      fieldId: answer.fieldId,
      reason: 'constraint_incompatible',
    }
  }
  return {
    answerType: 'choice',
    disposition: 'retained',
    fieldId: answer.fieldId,
    reason: 'compatible',
    retainedValue: answer.value,
  }
}

function evaluateNonFileAnswerCompatibility(answer, field) {
  if (answer.type === 'choice') return evaluateChoiceAnswer(answer, field)
  const compatible =
    answer.type === 'text'
      ? isTextCompatible(answer.value, field)
      : answer.type === 'number'
        ? isNumberCompatible(answer.value, field)
        : isDateCompatible(answer.value, field)
  return compatible
    ? {
        answerType: answer.type,
        disposition: 'retained',
        fieldId: answer.fieldId,
        reason: 'compatible',
        retainedValue: answer.value,
      }
    : {
        answerType: answer.type,
        disposition: 'dropped',
        fieldId: answer.fieldId,
        reason: 'constraint_incompatible',
      }
}

function evaluateFilesAnswer(answer, field, retainedByField) {
  const survivingSet = new Set(retainedByField.get(answer.fieldId) ?? [])
  const surviving = answer.value.filter(fileId => survivingSet.has(fileId))
  const droppedFileIds = answer.value.filter(fileId => !survivingSet.has(fileId))
  const droppedMeta = droppedFileIds.length > 0 ? { droppedFileIds } : {}

  if (surviving.length === 0) {
    return {
      answerType: 'files',
      disposition: 'dropped',
      fieldId: answer.fieldId,
      reason: 'all_field_attachments_invalid',
      ...droppedMeta,
    }
  }
  if (surviving.length > field.constraints.maxFiles) {
    return {
      answerType: 'files',
      disposition: 'dropped',
      fieldId: answer.fieldId,
      reason: 'constraint_incompatible',
      ...droppedMeta,
    }
  }
  return {
    answerType: 'files',
    disposition: 'retained',
    fieldId: answer.fieldId,
    reason: 'compatible',
    retainedValue: surviving,
    ...droppedMeta,
  }
}

function evaluateAnswerForCompatibility(
  answer,
  previousFieldsById,
  currentFieldsById,
  retainedByField,
) {
  const previousField = previousFieldsById.get(answer.fieldId)
  const currentField = currentFieldsById.get(answer.fieldId)
  if (!currentField) {
    return {
      answerType: answer.type,
      disposition: 'dropped',
      fieldId: answer.fieldId,
      reason: 'field_removed',
    }
  }
  if (
    currentField.answerType !== answer.type ||
    isSelectionModeChanged(previousField, currentField)
  ) {
    return {
      answerType: answer.type,
      disposition: 'dropped',
      fieldId: answer.fieldId,
      reason: 'field_type_changed',
    }
  }
  if (answer.type === 'files') return evaluateFilesAnswer(answer, currentField, retainedByField)
  return evaluateNonFileAnswerCompatibility(answer, currentField)
}

function detectChoiceOptionChanges(previousField, currentField, changes) {
  const previousOptions = new Map(previousField.options.map(option => [option.optionId, option]))
  const currentOptions = new Map(currentField.options.map(option => [option.optionId, option]))
  for (const [optionId, previousOption] of previousOptions) {
    const currentOption = currentOptions.get(optionId)
    if (!currentOption) {
      changes.push({
        fieldId: currentField.fieldId,
        kind: 'choice_option_removed',
        optionId,
        summary: `Choice option ${optionId} was removed.`,
      })
      continue
    }
    if (
      previousOption.label !== currentOption.label ||
      previousOption.description !== currentOption.description
    ) {
      changes.push({
        fieldId: currentField.fieldId,
        kind: 'choice_option_label_changed',
        optionId,
        summary: `Choice option ${optionId} label or description changed.`,
      })
    }
    if (previousOption.linkedAddOnId !== currentOption.linkedAddOnId) {
      const addOnId = currentOption.linkedAddOnId ?? previousOption.linkedAddOnId
      changes.push({
        ...(addOnId ? { addOnId } : {}),
        fieldId: currentField.fieldId,
        kind: 'linked_addon_changed',
        optionId,
        summary: `Linked Add-on changed for option ${optionId}.`,
      })
    }
  }
  for (const [optionId, currentOption] of currentOptions) {
    if (!previousOptions.has(optionId) && currentOption.linkedAddOnId) {
      changes.push({
        addOnId: currentOption.linkedAddOnId,
        fieldId: currentField.fieldId,
        kind: 'linked_addon_changed',
        optionId,
        summary: `Added choice option ${optionId} linked an Add-on.`,
      })
    }
  }
}

function detectFieldChanges(previousField, currentField, changes) {
  if (!previousField.required && currentField.required) {
    changes.push({
      fieldId: currentField.fieldId,
      kind: 'field_required_tightened',
      summary: `Field ${currentField.fieldId} became required.`,
    })
  }
  if (
    previousField.answerType !== currentField.answerType ||
    isSelectionModeChanged(previousField, currentField)
  ) {
    changes.push({
      fieldId: currentField.fieldId,
      kind: 'field_type_changed',
      summary: `Field ${currentField.fieldId} answer type or selection mode changed.`,
    })
    return
  }
  if (
    previousField.label !== currentField.label ||
    previousField.description !== currentField.description
  ) {
    changes.push({
      fieldId: currentField.fieldId,
      kind: 'field_label_or_description_changed',
      summary: `Field ${currentField.fieldId} label or description changed.`,
    })
  }
  const previousConstraints = canonicalKey(previousField.constraints ?? {})
  const currentConstraints = canonicalKey(currentField.constraints ?? {})
  if (previousConstraints !== currentConstraints) {
    changes.push({
      fieldId: currentField.fieldId,
      kind: 'field_constraints_changed',
      summary: `Field ${currentField.fieldId} constraints changed.`,
    })
  }
  if (previousField.answerType === 'choice' && currentField.answerType === 'choice') {
    detectChoiceOptionChanges(previousField, currentField, changes)
  }
}

function detectMaterialChanges(
  previousForm,
  currentForm,
  previousPricingBasis,
  currentPricingBasis,
) {
  const changes = []
  const previousById = new Map(previousForm.fields.map(field => [field.fieldId, field]))
  const currentById = new Map(currentForm.fields.map(field => [field.fieldId, field]))

  for (const fieldId of previousById.keys()) {
    if (!currentById.has(fieldId)) {
      changes.push({ fieldId, kind: 'field_removed', summary: `Field ${fieldId} was removed.` })
    }
  }
  for (const [fieldId, currentField] of currentById) {
    const previousField = previousById.get(fieldId)
    if (!previousField) {
      if (currentField.required) {
        changes.push({
          fieldId,
          kind: 'field_added_required',
          summary: `Required field ${fieldId} was added.`,
        })
      }
      continue
    }
    detectFieldChanges(previousField, currentField, changes)
  }
  if (
    previousPricingBasis &&
    currentPricingBasis &&
    pricingBasisProjection(previousPricingBasis) !== pricingBasisProjection(currentPricingBasis)
  ) {
    changes.push({ kind: 'pricing_changed', summary: 'Service pricing basis changed.' })
  }
  return changes
}

function assertDerivedAddOnAllowed(addOnId, seenAddOnIds, basisByAddOnId) {
  if (seenAddOnIds.has(addOnId)) {
    throw new Error(`Duplicate derived linked addOnId ${addOnId}`)
  }
  if (basisByAddOnId !== null) {
    const entry = basisByAddOnId.get(addOnId)
    if (!entry || entry.option.visibility !== 'client_selectable') {
      throw new Error(`Derived linked addOnId ${addOnId} is not client selectable`)
    }
  }
  seenAddOnIds.add(addOnId)
}

function deriveLinkedAddOnsFromRetainedAnswers(
  answerDecisions,
  currentFieldsById,
  currentPricingBasis,
) {
  const basisByAddOnId = currentPricingBasis
    ? indexPricingOptions(currentPricingBasis).byAddOnId
    : null
  const seenAddOnIds = new Set()
  const derived = []
  for (const decision of answerDecisions) {
    if (decision.disposition !== 'retained' || decision.answerType !== 'choice') continue
    const field = currentFieldsById.get(decision.fieldId)
    const optionsById = new Map(field.options.map(option => [option.optionId, option]))
    for (const optionId of decision.retainedValue) {
      const option = optionsById.get(optionId)
      if (!option?.linkedAddOnId) continue
      assertDerivedAddOnAllowed(option.linkedAddOnId, seenAddOnIds, basisByAddOnId)
      derived.push(buildDerivedLinkedAddOn(field.fieldId, optionId, option.linkedAddOnId))
    }
  }
  return derived
}

function evaluateRevisionCompatibility({
  currentForm,
  currentPricingBasis,
  draft,
  intakeOpen,
  now,
  previousForm,
  previousIdempotencyKey,
  previousPricingBasis,
  reservations,
}) {
  assert.equal(
    previousForm.serviceId,
    currentForm.serviceId,
    'Compatibility evaluation requires matching Service IDs.',
  )
  assert.equal(
    draft.serviceRevision,
    previousForm.serviceRevision,
    'The Brief draft revision must match previousForm.serviceRevision.',
  )
  assert.ok(
    currentForm.serviceRevision >= previousForm.serviceRevision,
    'The current Service revision cannot be older than the previous revision.',
  )

  const previousFieldsById = new Map(previousForm.fields.map(field => [field.fieldId, field]))
  const currentFieldsById = new Map(currentForm.fields.map(field => [field.fieldId, field]))
  const attachmentEval = evaluateAttachmentsForCompatibility(draft.attachments, reservations, {
    currentFieldsById,
    now,
    serviceId: draft.serviceId,
    workspaceId: draft.workspaceId,
  })
  const answerDecisions = draft.answers.map(answer =>
    evaluateAnswerForCompatibility(
      answer,
      previousFieldsById,
      currentFieldsById,
      attachmentEval.retainedByField,
    ),
  )
  const retainedFieldIds = new Set(
    answerDecisions.filter(item => item.disposition === 'retained').map(item => item.fieldId),
  )
  const missingRequiredFieldIds = currentForm.fields
    .filter(field => field.required && !retainedFieldIds.has(field.fieldId))
    .map(field => field.fieldId)

  const materialChanges = detectMaterialChanges(
    previousForm,
    currentForm,
    previousPricingBasis,
    currentPricingBasis,
  )
  const requiresReconfirmation = materialChanges.length > 0
  const reconfirmation = {
    blockedByClosedIntake: !intakeOpen,
    explicitConfirmationRequired: requiresReconfirmation,
    requiresFreshIdempotencyKey: requiresReconfirmation,
  }
  if (previousIdempotencyKey !== undefined) {
    reconfirmation.previousIdempotencyKey = previousIdempotencyKey
  }

  return {
    answers: answerDecisions,
    attachments: attachmentEval.decisions,
    currentServiceRevision: currentForm.serviceRevision,
    intakeOpen,
    materialChanges,
    missingRequiredFieldIds,
    previousServiceRevision: previousForm.serviceRevision,
    reconfirmation,
    schemaVersion: 2,
    serviceId: currentForm.serviceId,
    derivedLinkedAddOns: deriveLinkedAddOnsFromRetainedAnswers(
      answerDecisions,
      currentFieldsById,
      currentPricingBasis,
    ),
  }
}

function lookupIdempotentReplay(committedReceipts, scope, submission) {
  const normalizedKey = scope.idempotencyKey.toLowerCase()
  const match = committedReceipts.find(
    entry =>
      entry.accountId === scope.accountId &&
      entry.serviceId === scope.serviceId &&
      entry.idempotencyKey.toLowerCase() === normalizedKey,
  )
  if (!match) return null
  if (match.canonicalBody === canonicalKey(submission)) {
    return {
      consumedFileIds: [],
      ok: true,
      receipt: structuredClone(match.receipt),
      replayed: true,
      status: 201,
    }
  }
  return problemResult(409, 'idempotency_key_conflict', 'Conflict')
}

function buildInvalidAnswerValueProblem(answer, index, field) {
  if (answer.type === 'files') return null
  const compat = evaluateNonFileAnswerCompatibility(answer, field)
  if (compat.disposition === 'retained') return null
  if (compat.reason === 'option_removed') {
    const removed = new Set(compat.removedOptionIds)
    const errors = answer.value.flatMap((optionId, optionIndex) =>
      removed.has(optionId)
        ? [
            {
              message: 'Selected option is not available for this Service revision.',
              pointer: `/answers/${index}/value/${optionIndex}`,
            },
          ]
        : [],
    )
    return problemResult(422, 'invalid_field_answer', 'Unprocessable Content', errors)
  }
  return problemResult(422, 'invalid_field_answer', 'Unprocessable Content', [
    {
      message: 'Answer violates field constraints.',
      pointer: `/answers/${index}/value`,
    },
  ])
}

function validateSubmissionAnswers(submission, fieldsById, form) {
  const seenFields = new Set()
  for (let index = 0; index < submission.answers.length; index += 1) {
    const answer = submission.answers[index]
    const field = fieldsById.get(answer.fieldId)
    if (seenFields.has(answer.fieldId) || !field) {
      return problemResult(422, 'invalid_field_answer', 'Unprocessable Content', [
        {
          message: 'Answer does not match an effective field.',
          pointer: `/answers/${index}/fieldId`,
        },
      ])
    }
    if (field.answerType !== answer.type) {
      return problemResult(422, 'invalid_field_answer', 'Unprocessable Content', [
        {
          message: 'Answer type does not match the effective field.',
          pointer: `/answers/${index}/type`,
        },
      ])
    }
    seenFields.add(answer.fieldId)
    const valueProblem = buildInvalidAnswerValueProblem(answer, index, field)
    if (valueProblem) return valueProblem
  }
  const missingRequired = form.fields.some(
    field => field.required && !seenFields.has(field.fieldId),
  )
  return missingRequired
    ? problemResult(422, 'missing_required_field', 'Unprocessable Content')
    : null
}

function toClaimError(failure, index) {
  const expired = failure.reason === 'claim_expired'
  return {
    code: expired ? 'attachment_claim_expired' : 'invalid_attachment_claim',
    message: expired ? 'Upload this attachment again.' : 'Attachment claim is invalid.',
    pointer: expired ? `/attachments/${index}/claimToken` : `/attachments/${index}`,
  }
}

function validateSubmissionAttachments(submission, reservations, scope) {
  const byFileId = new Map(reservations.map(item => [item.fileId, item]))
  const seenFileIds = new Set()
  const claimErrors = []
  const claimByFileId = new Map()

  for (let index = 0; index < submission.attachments.length; index += 1) {
    const claim = submission.attachments[index]
    if (seenFileIds.has(claim.fileId)) {
      claimErrors.push(toClaimError({ reason: 'duplicate_file_id' }, index))
      continue
    }
    seenFileIds.add(claim.fileId)
    claimByFileId.set(claim.fileId, { claim, index })
    const failure = checkClaimFailureReason(claim, byFileId.get(claim.fileId), scope)
    if (failure) claimErrors.push(toClaimError(failure, index))
  }
  if (claimErrors.length > 0) {
    const allExpired = claimErrors.every(item => item.code === 'attachment_claim_expired')
    return problemResult(
      422,
      allExpired ? 'attachment_claim_expired' : 'invalid_attachment_claim',
      'Unprocessable Content',
      claimErrors.map(({ message, pointer }) => ({ message, pointer })),
    )
  }

  return validateFileAnswerBijection(submission, claimByFileId, scope.currentFieldsById)
}

function checkFilesAnswerBinding(answer, index, claimByFileId, field, referencedFileIds) {
  if (answer.value.length > field.constraints.maxFiles) {
    return problemResult(422, 'invalid_field_answer', 'Unprocessable Content', [
      { message: 'Too many files for this field.', pointer: `/answers/${index}/value` },
    ])
  }
  for (const fileId of answer.value) {
    const bound = claimByFileId.get(fileId)
    if (!bound) {
      return problemResult(422, 'invalid_attachment_claim', 'Unprocessable Content', [
        { message: 'Attachment claim is missing.', pointer: `/answers/${index}` },
      ])
    }
    if (bound.claim.fieldId !== answer.fieldId) {
      return problemResult(422, 'invalid_attachment_claim', 'Unprocessable Content', [
        {
          message: 'Attachment claim is not bound to this field.',
          pointer: `/attachments/${bound.index}`,
        },
      ])
    }
    referencedFileIds.add(fileId)
  }
  return null
}

function validateFileAnswerBijection(submission, claimByFileId, fieldsById) {
  const referencedFileIds = new Set()
  for (let index = 0; index < submission.answers.length; index += 1) {
    const answer = submission.answers[index]
    if (answer.type !== 'files') continue
    const error = checkFilesAnswerBinding(
      answer,
      index,
      claimByFileId,
      fieldsById.get(answer.fieldId),
      referencedFileIds,
    )
    if (error) return error
  }
  for (const [fileId, bound] of claimByFileId) {
    if (bound.claim.fieldId !== undefined && !referencedFileIds.has(fileId)) {
      return problemResult(422, 'invalid_attachment_claim', 'Unprocessable Content', [
        {
          message: 'Field-bound claim must appear in its file answer.',
          pointer: `/attachments/${bound.index}`,
        },
      ])
    }
  }
  return null
}

function collectChoiceAnswerLinkedAddOns(answer, fieldsById, basisIndex, state) {
  const field = fieldsById.get(answer.fieldId)
  const optionMap = new Map(field.options.map(option => [option.optionId, option]))
  for (const optionId of answer.value) {
    const option = optionMap.get(optionId)
    if (!option?.linkedAddOnId) continue
    if (state.linkedIds.has(option.linkedAddOnId)) {
      return problemResult(422, 'duplicate_linked_addon_selection', 'Unprocessable Content')
    }
    const entry = basisIndex.byAddOnId.get(option.linkedAddOnId)
    if (!entry || entry.option.visibility !== 'client_selectable') {
      return problemResult(422, 'invalid_addon_selection', 'Unprocessable Content')
    }
    state.linkedIds.add(option.linkedAddOnId)
    state.countByGroup.set(
      entry.group.groupId,
      (state.countByGroup.get(entry.group.groupId) ?? 0) + 1,
    )
    state.derivedLinkedAddOns.push(
      buildDerivedLinkedAddOn(field.fieldId, optionId, option.linkedAddOnId),
    )
  }
  return null
}

function collectStandaloneAddOnSelections(selections, basisIndex, state) {
  const seenStandalone = new Set()
  for (const selection of selections) {
    if (seenStandalone.has(selection.addOnId)) {
      return problemResult(422, 'duplicate_addon_selection', 'Unprocessable Content')
    }
    seenStandalone.add(selection.addOnId)
    const entry = basisIndex.byAddOnId.get(selection.addOnId)
    if (!entry || entry.option.visibility !== 'client_selectable') {
      return problemResult(422, 'invalid_addon_selection', 'Unprocessable Content')
    }
    if (state.linkedIds.has(selection.addOnId)) {
      return problemResult(422, 'duplicate_linked_addon_selection', 'Unprocessable Content')
    }
    if (selection.quantity > entry.option.maxQuantity) {
      return problemResult(422, 'addon_quantity_exceeds_maximum', 'Unprocessable Content')
    }
    state.countByGroup.set(
      entry.group.groupId,
      (state.countByGroup.get(entry.group.groupId) ?? 0) + 1,
    )
  }
  return null
}

function checkPublicAddOnGroups(addOnGroups, countByGroup) {
  for (const group of addOnGroups) {
    if (!group.options.some(option => option.visibility === 'client_selectable')) continue
    const count = countByGroup.get(group.groupId) ?? 0
    if (group.required && count === 0) {
      return problemResult(422, 'missing_required_addon_group', 'Unprocessable Content')
    }
    if (group.selectionMode === 'single' && count > 1) {
      return problemResult(422, 'conflicting_addon_selection', 'Unprocessable Content')
    }
  }
  return null
}

function validateSubmissionAddOns(submission, fieldsById, pricingBasis) {
  const basisIndex = indexPricingOptions(pricingBasis)
  if (basisIndex.errors.length > 0) {
    return problemResult(422, 'invalid_addon_selection', 'Unprocessable Content')
  }
  const state = {
    countByGroup: new Map(),
    derivedLinkedAddOns: [],
    linkedIds: new Set(),
  }
  for (const answer of submission.answers) {
    if (answer.type !== 'choice') continue
    const error = collectChoiceAnswerLinkedAddOns(answer, fieldsById, basisIndex, state)
    if (error) return error
  }
  const standaloneError = collectStandaloneAddOnSelections(submission.selections, basisIndex, state)
  if (standaloneError) return standaloneError
  const groupError = checkPublicAddOnGroups(pricingBasis.addOnGroups, state.countByGroup)
  if (groupError) return groupError
  return { derivedLinkedAddOns: state.derivedLinkedAddOns }
}

function evaluateBriefSubmission({
  account,
  commissionId = conformance.ids.commissionId,
  committedReceipts = [],
  form,
  idempotencyKey,
  now,
  pricingBasis,
  reservations = [],
  serviceIntakeOpen = true,
  submission,
  workspaceId,
  workspaceIntakeOpen = true,
  workspaceOwnerAccountId,
}) {
  if (!validateIdempotencyKeyV2(idempotencyKey)) {
    return problemResult(400, 'invalid_idempotency_key', 'Bad Request')
  }
  if (!validateBriefSubmissionV2(submission)) {
    return problemResult(400, 'invalid_request', 'Bad Request')
  }
  if (!account) return problemResult(401, 'unauthorized', 'Unauthorized')
  if (!account.emailVerified) return problemResult(403, 'email_verification_required', 'Forbidden')
  if (account.accountId === workspaceOwnerAccountId) {
    return problemResult(403, 'self_commission_not_allowed', 'Forbidden')
  }

  const replay = lookupIdempotentReplay(
    committedReceipts,
    { accountId: account.accountId, idempotencyKey, serviceId: form.serviceId },
    submission,
  )
  if (replay) return replay

  if (!workspaceIntakeOpen || !serviceIntakeOpen) {
    return problemResult(409, 'intake_closed', 'Conflict')
  }
  if (submission.serviceRevision !== form.serviceRevision) {
    return problemResult(409, 'service_changed', 'Conflict')
  }

  const fieldsById = new Map(form.fields.map(field => [field.fieldId, field]))
  const answerError = validateSubmissionAnswers(submission, fieldsById, form)
  if (answerError) return answerError

  const attachmentError = validateSubmissionAttachments(submission, reservations, {
    currentFieldsById: fieldsById,
    now,
    serviceId: form.serviceId,
    workspaceId,
  })
  if (attachmentError) return attachmentError

  const addOnResult = validateSubmissionAddOns(submission, fieldsById, pricingBasis)
  if (addOnResult.ok === false) return addOnResult

  const receipt = {
    briefVersion: 1,
    commissionId,
    commissionUrl: `/commissions/${commissionId}`,
  }
  return {
    consumedFileIds: submission.attachments.map(item => item.fileId),
    derivedLinkedAddOns: addOnResult.derivedLinkedAddOns,
    ok: true,
    receipt,
    replayed: false,
    status: 201,
  }
}

function assertSubmissionProblem(result, expectedStatus, expectedCode, expectedPointer) {
  assert.equal(result.ok, false)
  assert.equal(result.status, expectedStatus)
  assert.equal(result.problem.code, expectedCode)
  assert.deepEqual(result.consumedFileIds, [])
  assert.equal(validateProblemV2(result.problem), true, JSON.stringify(validateProblemV2.errors))
  if (expectedStatus === 422) {
    assert.equal(
      validateBriefSubmissionUnprocessableV2(result.problem),
      true,
      JSON.stringify(validateBriefSubmissionUnprocessableV2.errors),
    )
  } else {
    assert.equal(validateBriefSubmissionUnprocessableV2(result.problem), false)
  }
  if (expectedCode === 'missing_required_field') {
    assert.equal(
      validateBriefMissingRequiredFieldV2(result.problem),
      true,
      JSON.stringify(validateBriefMissingRequiredFieldV2.errors),
    )
    assert.equal('errors' in result.problem, false)
    assert.equal(validateBriefInvalidFieldAnswerV2(result.problem), false)
  } else if (expectedCode === 'invalid_field_answer') {
    assert.equal(
      validateBriefInvalidFieldAnswerV2(result.problem),
      true,
      JSON.stringify(validateBriefInvalidFieldAnswerV2.errors),
    )
    assert.equal(validateBriefMissingRequiredFieldV2(result.problem), false)
  }
  if (expectedPointer) {
    assert.ok(result.problem.errors?.some(item => item.pointer === expectedPointer))
  }
}

function makeBaseSubmissionInput(overrides = {}) {
  return {
    account: { accountId: conformance.ids.clientAccountId, emailVerified: true },
    form: structuredClone(conformance.forms.rev2),
    idempotencyKey: conformance.ids.keyInitial,
    now: conformance.clock.nowAfterPutBeforeClaim,
    pricingBasis: structuredClone(conformance.pricingBases.publicRev2),
    reservations: structuredClone(conformance.reservations),
    serviceIntakeOpen: true,
    submission: structuredClone(conformance.validFiveFileSubmission),
    workspaceId: conformance.ids.workspaceId,
    workspaceIntakeOpen: true,
    workspaceOwnerAccountId: conformance.ids.designerAccountId,
    ...overrides,
  }
}

function makeFullDraft() {
  return {
    answers: structuredClone(conformance.validFiveFileSubmission.answers),
    attachments: structuredClone(conformance.validFiveFileSubmission.attachments),
  }
}

function makeBaseCompatibilityInput(overrides = {}) {
  const { draft, ...rest } = overrides
  return {
    currentForm: conformance.forms.rev2,
    intakeOpen: true,
    now: conformance.clock.nowAfterPutBeforeClaim,
    previousForm: conformance.forms.rev2,
    reservations: conformance.reservations,
    draft: {
      answers: [],
      attachments: [],
      serviceId: conformance.ids.serviceId,
      serviceRevision: 2,
      workspaceId: conformance.ids.workspaceId,
      ...draft,
    },
    ...rest,
  }
}

function applyInvalidFormMutation(baseForm, mutation) {
  const mutated = structuredClone(baseForm)
  let target = mutated
  if (mutation.target === 'field') {
    target = mutated.fields[mutation.index]
  } else if (mutation.target === 'option') {
    target = mutated.fields[mutation.index].options[mutation.optionIndex]
  } else if (mutation.target !== 'root') {
    target = mutated.fields[mutation.index].constraints
  }
  target[mutation.key] = structuredClone(mutation.value)
  return mutated
}

function createMaterialRevisionFixture() {
  const currentForm = structuredClone(conformance.forms.rev2)
  const currentPricingBasis = structuredClone(conformance.pricingBases.publicRev2)
  const ids = conformance.ids

  // Replace the secondary file field with a new UUID carrying the same display label and index.
  currentForm.fields[7] = {
    answerType: 'files',
    fieldId: ids.fieldReplacementSameLabel,
    label: 'Venue layout',
    required: false,
    constraints: {
      allowedContentTypes: ['image/webp', 'application/pdf'],
      maxFiles: 1,
      maxSizeBytes: 5000000,
    },
  }
  // Switch short text to long text, change the label, and reorder the first two fields.
  currentForm.fields[0].presentation.textStyle = 'long_text'
  currentForm.fields[0].label = 'Revised project title'
  // Tighten the optional mood notes field so it becomes required.
  currentForm.fields[1].required = true
  // Change the poster count field from number to text.
  currentForm.fields[4] = {
    answerType: 'text',
    fieldId: ids.fieldNumber,
    label: 'Poster count',
    presentation: { textStyle: 'short_text' },
    required: true,
  }
  // Remove the billboard option, relabel print poster, and move the source link to rush handling.
  currentForm.fields[3].options[0].label = 'Printed poster'
  currentForm.fields[3].options[2].linkedAddOnId = ids.addOnRush
  currentForm.fields[3].options.pop()
  currentForm.fields[3].constraints.maxSelections = 2
  // Append a new required text field.
  currentForm.fields.push({
    answerType: 'text',
    fieldId: ids.fieldAddedRequired,
    label: 'Printer contact',
    presentation: { textStyle: 'short_text' },
    required: true,
  })
  currentForm.serviceRevision = 3
  ;[currentForm.fields[0], currentForm.fields[1]] = [currentForm.fields[1], currentForm.fields[0]]

  currentPricingBasis.serviceRevision = 3
  currentPricingBasis.basePrice.amount = 550000
  delete currentPricingBasis.addOnGroups[1].options[0].linkedFormChoice
  currentPricingBasis.addOnGroups[1].options[1].linkedFormChoice = {
    fieldId: ids.fieldMultiChoice,
    optionId: ids.optMultiSource,
  }
  return { currentForm, currentPricingBasis }
}

function buildDuplicateSubmissionInput(kind) {
  const ids = conformance.ids
  const submission = structuredClone(conformance.validFiveFileSubmission)
  const form = structuredClone(conformance.forms.rev2)
  if (kind === 'duplicate_selection_exact') {
    submission.selections.push(structuredClone(submission.selections[0]))
  } else if (kind === 'standalone_repeats_linked') {
    submission.selections.push({ addOnId: ids.addOnSource, quantity: 1 })
  } else if (kind === 'two_choices_same_linked_addon') {
    form.fields[3].options[0].linkedAddOnId = ids.addOnSource
  } else {
    submission.selections.push({ addOnId: ids.addOnRush, quantity: 1 })
  }
  return makeBaseSubmissionInput({ form, submission })
}

test('HTTP v2 preserves Brief upload, submission, estimate operations, and limits', () => {
  const upload = findOperationById(v2Bundle, 'createBriefUpload')
  const submit = findOperationById(v2Bundle, 'submitBrief')
  const estimate = findOperationById(v2Bundle, 'calculatePublicEstimate')

  assert.equal(
    upload.routePath,
    '/public/designers/{designerSlug}/services/{serviceSlug}/brief-uploads',
  )
  assert.equal(submit.routePath, '/public/designers/{designerSlug}/services/{serviceSlug}/briefs')
  assert.equal(
    estimate.routePath,
    '/public/designers/{designerSlug}/services/{serviceSlug}/estimate',
  )

  assertNoStoreHeaders(v2Bundle, upload.operation, 'createBriefUpload')
  assertNoStoreHeaders(v2Bundle, submit.operation, 'submitBrief')
  assertNoStoreHeaders(v2Bundle, estimate.operation, 'calculatePublicEstimate')
  assert.equal(
    submit.operation.responses?.['422']?.$ref,
    '#/components/responses/BriefSubmissionUnprocessable',
  )
  assert.equal(
    v2Bundle.components.responses.Unprocessable?.content?.['application/problem+json']?.schema
      ?.$ref,
    '#/components/schemas/Problem',
  )

  assert.deepEqual(upload.operation.security, [])
  assert.deepEqual(submit.operation.security ?? v2Bundle.security, [{ accountSession: [] }])

  const idempotencyParam = submit.operation.parameters
    .map(param => resolveComponentRef(v2Bundle, param))
    .find(param => param.name === 'Idempotency-Key')
  assert.equal(idempotencyParam?.in, 'header')
  assert.equal(idempotencyParam?.required, true)
  const keySchema = resolveComponentRef(v2Bundle, idempotencyParam.schema)
  const localKeySchema = revisionCompatibilitySchema.$defs.IdempotencyKey
  assert.equal(keySchema.type, localKeySchema.type)
  assert.equal(keySchema.format, localKeySchema.format)
  assert.equal(keySchema.minLength, localKeySchema.minLength)
  assert.equal(keySchema.maxLength, localKeySchema.maxLength)
  assert.equal(keySchema.pattern, localKeySchema.pattern)

  const uploadReq = v2Bundle.components.schemas.BriefUploadRequest
  assert.equal(uploadReq.properties.sizeBytes.minimum, 1)
  assert.equal(uploadReq.properties.sizeBytes.maximum, MAX_ATTACHMENT_BYTES)
  assert.deepEqual(uploadReq.properties.contentType.enum, ALLOWED_CONTENT_TYPES)

  const briefSub = v2Bundle.components.schemas.BriefSubmission
  assert.equal(briefSub.properties.attachments.maxItems, MAX_TOTAL_ATTACHMENTS)
  assert.equal(briefSub.properties.attachments.uniqueItems, true)

  const v2Linked = v2Bundle.components.schemas.LinkedFormChoiceRef
  const rfLinked = requestFormSchema.$defs.LinkedFormChoiceRef
  assert.equal(v2Linked.type, rfLinked.type)
  assert.equal(v2Linked.additionalProperties, rfLinked.additionalProperties)
  assert.deepEqual(v2Linked.required, rfLinked.required)
  assert.deepEqual(Object.keys(v2Linked.properties), Object.keys(rfLinked.properties))
  for (const propName of rfLinked.required) {
    const v2Prop = resolveComponentRef(v2Bundle, v2Linked.properties[propName])
    assert.deepEqual(v2Prop, commonSchema.$defs.Id)
    assert.equal(
      rfLinked.properties[propName].$ref,
      'https://schemas.beresin.example/messaging/v2/common.schema.json#/$defs/Id',
    )
  }
})

test('Request Form configuration accepts all six field variants, empty forms, and rejects invalid links or bounds', () => {
  assert.deepEqual(
    validateRequestFormConfiguration(
      conformance.forms.emptyRev1,
      conformance.pricingBases.emptyPublicRev1,
    ),
    { ok: true },
  )
  assert.deepEqual(
    validateRequestFormConfiguration(conformance.forms.rev2, conformance.pricingBases.publicRev2),
    { ok: true },
  )

  const baseForm = conformance.forms.rev2
  const basePricing = conformance.pricingBases.publicRev2

  const dupField = structuredClone(baseForm)
  dupField.fields.push(structuredClone(dupField.fields[0]))
  assert.equal(
    validateRequestFormConfiguration(dupField, basePricing).errors[0].code,
    'duplicate_field_id',
  )

  const dupOption = structuredClone(baseForm)
  dupOption.fields[2].options.push({
    label: 'Duplicate',
    optionId: conformance.ids.optSingleStandard,
  })
  assert.equal(
    validateRequestFormConfiguration(dupOption, basePricing).errors[0].code,
    'duplicate_option_id',
  )

  const dupLink = structuredClone(baseForm)
  dupLink.fields[3].options[0].linkedAddOnId = conformance.ids.addOnStandard
  assert.equal(
    validateRequestFormConfiguration(dupLink, basePricing).errors[0].code,
    'duplicate_linked_addon_id',
  )

  const boundMutators = [
    form => {
      form.fields[0].constraints = { maxLength: 5, minLength: 10 }
    },
    form => {
      form.fields[3].constraints = { maxSelections: 1, minSelections: 2 }
    },
    form => {
      form.fields[3].constraints = { minSelections: 9 }
    },
    form => {
      form.fields[3].constraints = { maxSelections: 9, minSelections: 1 }
    },
    form => {
      form.fields[4].constraints = { max: 2, min: 5 }
    },
    form => {
      form.fields[4].constraints = { integerOnly: true, max: 1.9, min: 1.1 }
    },
    form => {
      form.fields[5].constraints = { maxDate: '2027-01-05', minDate: '2027-02-05' }
    },
  ]
  for (const mutate of boundMutators) {
    const mutated = structuredClone(baseForm)
    mutate(mutated)
    const result = validateRequestFormConfiguration(mutated, basePricing)
    assert.equal(result.ok, false)
    assert.equal(result.errors[0].code, 'invalid_field_constraints')
  }

  const sixRequiredFiles = structuredClone(baseForm)
  for (let index = 0; index < 5; index += 1) {
    sixRequiredFiles.fields.push({
      answerType: 'files',
      constraints: { allowedContentTypes: ['image/png'], maxFiles: 1, maxSizeBytes: 1000 },
      fieldId: `31000000-0000-4000-8000-00000000000${index + 1}`,
      label: `Extra upload ${index + 1}`,
      required: true,
    })
  }
  assert.ok(
    validateRequestFormConfiguration(sixRequiredFiles, basePricing).errors.some(
      err => err.code === 'too_many_required_file_fields',
    ),
  )

  const unknownLink = structuredClone(baseForm)
  unknownLink.fields[3].options[0].linkedAddOnId = conformance.ids.unknownAddOnId
  assert.equal(
    validateRequestFormConfiguration(unknownLink, basePricing).errors[0].code,
    'unknown_linked_addon',
  )

  const quoteOnlyLink = structuredClone(baseForm)
  quoteOnlyLink.fields[3].options[0].linkedAddOnId = conformance.ids.addOnQuoteOnly
  assert.equal(
    validateRequestFormConfiguration(quoteOnlyLink, conformance.pricingBases.authorizedRev2, {
      pricingSchema: 'AuthorizedServicePricingBasis',
    }).errors[0].code,
    'linked_addon_not_client_selectable',
  )

  const quoteOnlyWithChoiceRef = structuredClone(conformance.pricingBases.authorizedRev2)
  quoteOnlyWithChoiceRef.addOnGroups[2].options[0].linkedFormChoice = {
    fieldId: conformance.ids.fieldMultiChoice,
    optionId: conformance.ids.optMultiPrint,
  }
  assert.ok(
    indexPricingOptions(quoteOnlyWithChoiceRef).errors.some(
      err => err.code === 'quote_only_linked_choice',
    ),
  )

  const mismatchedRef = structuredClone(basePricing)
  mismatchedRef.addOnGroups[0].options[0].linkedFormChoice.optionId =
    conformance.ids.optSingleReplacement
  assert.ok(
    validateRequestFormConfiguration(baseForm, mismatchedRef).errors.some(
      err => err.code === 'linked_addon_choice_mismatch',
    ),
  )

  const extraBasisLink = structuredClone(baseForm)
  delete extraBasisLink.fields[3].options[2].linkedAddOnId
  assert.ok(
    validateRequestFormConfiguration(extraBasisLink, basePricing).errors.some(
      err => err.code === 'missing_form_choice_link',
    ),
  )
})

test('Request Form schema rejects declarative invalid mutations for prices, core fields, IDs, labels, and limits', () => {
  for (const mutation of conformance.invalidRequestFormMutations) {
    const mutated = applyInvalidFormMutation(conformance.forms.rev2, mutation)
    assert.equal(validateRequestForm(mutated), false, `fixture must fail schema: ${mutation.id}`)
  }
})

test('revision compatibility detects all material changes, handles unchanged forms, and blocks closed Intake', () => {
  const { currentForm, currentPricingBasis } = createMaterialRevisionFixture()
  const result = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({
      currentForm,
      currentPricingBasis,
      draft: makeFullDraft(),
      intakeOpen: false,
      previousIdempotencyKey: conformance.ids.keyInitial,
      previousPricingBasis: conformance.pricingBases.publicRev2,
    }),
  )
  assertValidCompatibility(result)

  const kinds = new Set(result.materialChanges.map(item => item.kind))
  for (const expectedKind of conformance.materialChangeExpectedKinds) {
    assert.equal(kinds.has(expectedKind), true, `missing material change kind ${expectedKind}`)
  }

  const byField = new Map(result.answers.map(item => [item.fieldId, item]))
  assert.equal(byField.get(conformance.ids.fieldTextShort).disposition, 'retained')
  assert.equal(byField.get(conformance.ids.fieldNumber).reason, 'field_type_changed')
  assert.equal(byField.get(conformance.ids.fieldFilesSecondary).reason, 'field_removed')
  assert.equal(
    result.attachments.find(item => item.fileId === conformance.ids.fileSecondaryWebp).reason,
    'field_removed',
  )
  assert.equal(
    result.attachments.find(item => item.fileId === conformance.ids.filePrimaryPdf).disposition,
    'retained',
  )
  assert.equal(result.reconfirmation.explicitConfirmationRequired, true)
  assert.equal(result.reconfirmation.requiresFreshIdempotencyKey, true)
  assert.equal(result.reconfirmation.blockedByClosedIntake, true)
  assert.equal(result.reconfirmation.previousIdempotencyKey, conformance.ids.keyInitial)
  assert.equal(result.missingRequiredFieldIds.includes(conformance.ids.fieldAddedRequired), true)
  assert.equal(result.missingRequiredFieldIds.includes(conformance.ids.fieldNumber), true)
  assert.equal(
    result.derivedLinkedAddOns.some(item => item.addOnId === conformance.ids.addOnCommercial),
    true,
  )
  assert.equal(
    result.derivedLinkedAddOns.some(item => item.addOnId === conformance.ids.addOnRush),
    true,
  )
  for (const decision of result.attachments) {
    assert.equal('claimToken' in decision, false)
    assert.equal('url' in decision, false)
  }

  const unchangedSpec = conformance.compatibilityCases.unchangedNoMaterialChanges
  const unchangedForm = structuredClone(conformance.forms.rev2)
  delete unchangedForm.fields[1].constraints
  const previousEmptyConstraints = structuredClone(conformance.forms.rev2)
  previousEmptyConstraints.fields[1].constraints = {}
  const unchangedResult = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({
      currentForm: unchangedForm,
      currentPricingBasis: conformance.pricingBases.publicRev2,
      draft: makeFullDraft(),
      intakeOpen: unchangedSpec.intakeOpen,
      previousForm: previousEmptyConstraints,
      previousPricingBasis: conformance.pricingBases.publicRev2,
    }),
  )
  assertValidCompatibility(unchangedResult)
  assert.equal(unchangedResult.materialChanges.length, unchangedSpec.expectedMaterialChangeCount)
  assert.equal(
    unchangedResult.reconfirmation.explicitConfirmationRequired,
    unchangedSpec.expectedExplicitConfirmationRequired,
  )
  assert.equal(
    unchangedResult.reconfirmation.requiresFreshIdempotencyKey,
    unchangedSpec.expectedRequiresFreshIdempotencyKey,
  )
  assert.equal(
    unchangedResult.reconfirmation.blockedByClosedIntake,
    unchangedSpec.expectedBlockedByClosedIntake,
  )

  const addedLinkedForm = structuredClone(conformance.forms.rev2)
  addedLinkedForm.serviceRevision = 3
  addedLinkedForm.fields[3].options.push({
    label: 'Extended package',
    linkedAddOnId: conformance.ids.addOnRush,
    optionId: conformance.ids.optMultiAddedLinked,
  })
  const addedLinkedResult = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({ currentForm: addedLinkedForm, reservations: [] }),
  )
  assertValidCompatibility(addedLinkedResult)
  assert.equal(
    addedLinkedResult.materialChanges.some(
      item =>
        item.kind === 'linked_addon_changed' &&
        item.optionId === conformance.ids.optMultiAddedLinked,
    ),
    true,
  )
})

test('revision compatibility enforces constraints, selection mode swaps, and strict ID matching from fixtures', () => {
  const ids = conformance.ids
  const constraintCase = conformance.compatibilityCases.constraintRejections
  const nextForm = structuredClone(conformance.forms.rev2)
  nextForm.serviceRevision = constraintCase.nextServiceRevision
  nextForm.fields[0].constraints = { maxLength: 10, minLength: 5 }
  // Replace the Personal use option UUID with a new UUID carrying the same label.
  nextForm.fields[2].options[0] = {
    label: 'Personal use',
    linkedAddOnId: ids.addOnStandard,
    optionId: ids.optSingleReplacement,
  }
  nextForm.fields[3].constraints = { maxSelections: 1, minSelections: 1 }
  nextForm.fields[4].constraints = { integerOnly: true, max: 5, min: 1 }
  nextForm.fields[5].constraints = { maxDate: '2027-02-01', minDate: '2027-01-15' }

  const result = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({
      currentForm: nextForm,
      draft: { answers: structuredClone(constraintCase.answers) },
      reservations: [],
    }),
  )
  assertValidCompatibility(result)

  const byField = new Map(result.answers.map(item => [item.fieldId, item]))
  for (const [fieldId, expectedReason] of Object.entries(constraintCase.expectedReasonsByFieldId)) {
    assert.equal(byField.get(fieldId).reason, expectedReason)
  }
  assert.deepEqual(
    byField.get(ids.fieldSingleChoice).removedOptionIds,
    constraintCase.expectedRemovedOptionIds,
  )
  assert.deepEqual(result.derivedLinkedAddOns, [])

  const swapCase = conformance.compatibilityCases.selectionModeSwap
  const swapForm = structuredClone(conformance.forms.rev2)
  swapForm.serviceRevision = 3
  swapForm.fields[2] = {
    answerType: 'choice',
    constraints: { maxSelections: 2, minSelections: 1 },
    fieldId: ids.fieldSingleChoice,
    label: swapForm.fields[2].label,
    options: swapForm.fields[2].options,
    required: true,
    selectionMode: 'multiple',
  }
  swapForm.fields[3] = {
    answerType: 'choice',
    fieldId: ids.fieldMultiChoice,
    label: swapForm.fields[3].label,
    options: swapForm.fields[3].options,
    required: true,
    selectionMode: 'single',
  }
  const swapResult = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({
      currentForm: swapForm,
      draft: { answers: structuredClone(swapCase.answers) },
      reservations: [],
    }),
  )
  assertValidCompatibility(swapResult)
  const swapByField = new Map(swapResult.answers.map(item => [item.fieldId, item]))
  assert.equal(swapByField.get(ids.fieldSingleChoice).reason, swapCase.expectedReason)
  assert.equal(swapByField.get(ids.fieldMultiChoice).reason, swapCase.expectedReason)
  assert.deepEqual(swapResult.derivedLinkedAddOns, [])
  assert.equal(
    swapResult.materialChanges.some(item => item.kind === 'field_constraints_changed'),
    false,
  )
})

test('revision compatibility retains valid post-PUT claims and classifies attachment edge cases', () => {
  const ids = conformance.ids
  const reservations = structuredClone(conformance.reservations)
  // Expire the second file, corrupt the third file MIME type, leave the fourth incomplete, and consume the fifth.
  reservations[1].claimExpiresAt = '2027-01-02T09:10:00Z'
  reservations[2].actualContentType = 'image/svg+xml'
  reservations[3].uploadCompleted = false
  reservations[4].consumed = true

  const result = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({
      reservations,
      draft: {
        attachments: structuredClone(conformance.validFiveFileSubmission.attachments),
        answers: [
          {
            type: 'files',
            fieldId: ids.fieldFilesPrimary,
            value: [ids.filePrimaryPdf, ids.filePrimaryPng],
          },
          { type: 'files', fieldId: ids.fieldFilesSecondary, value: [ids.fileSecondaryWebp] },
        ],
      },
    }),
  )
  assertValidCompatibility(result)

  const byFile = new Map(result.attachments.map(item => [item.fileId, item]))
  assert.equal(byFile.get(ids.filePrimaryPdf).disposition, 'retained')
  assert.equal(byFile.get(ids.filePrimaryPng).reason, 'claim_expired')
  assert.equal(byFile.get(ids.filePrimaryPng).requiresReupload, true)
  assert.equal(byFile.get(ids.fileSecondaryWebp).reason, 'metadata_mismatch')
  assert.equal(byFile.get(ids.fileGeneralJpeg).reason, 'upload_incomplete')
  assert.equal(byFile.get(ids.fileGeneralPng).reason, 'claim_already_used')

  const primaryAnswer = result.answers.find(item => item.fieldId === ids.fieldFilesPrimary)
  assert.equal(primaryAnswer.disposition, 'retained')
  assert.deepEqual(primaryAnswer.retainedValue, [ids.filePrimaryPdf])
  assert.deepEqual(primaryAnswer.droppedFileIds, [ids.filePrimaryPng])
  assert.equal(
    result.answers.find(item => item.fieldId === ids.fieldFilesSecondary).reason,
    'all_field_attachments_invalid',
  )

  for (const mismatchCase of conformance.compatibilityCases.observedSizeMismatches) {
    assert.equal(
      validateReservationRecord(mismatchCase.reservation),
      true,
      `${mismatchCase.id}: ${JSON.stringify(validateReservationRecord.errors)}`,
    )
    const mismatchResult = evaluateRevisionCompatibility(
      makeBaseCompatibilityInput({
        reservations: [mismatchCase.reservation],
        draft: {
          attachments: [
            {
              claimToken: mismatchCase.reservation.claimToken,
              fileId: mismatchCase.reservation.fileId,
            },
          ],
        },
      }),
    )
    assertValidCompatibility(mismatchResult)
    assert.equal(mismatchResult.attachments[0].reason, mismatchCase.expectedReason)
    assert.equal(
      mismatchResult.attachments[0].requiresReupload,
      mismatchCase.expectedRequiresReupload,
    )
  }

  for (const precedenceCase of conformance.compatibilityCases.expiredClaimPrecedence) {
    const expiredReservations = structuredClone(conformance.reservations)
    expiredReservations[2].claimExpiresAt = '2027-01-02T09:10:00Z'
    const currentForm = structuredClone(conformance.forms.rev2)
    currentForm.serviceRevision = 3
    if (precedenceCase.mode === 'remove_secondary') {
      currentForm.fields.pop()
    } else {
      currentForm.fields[7] = {
        answerType: 'text',
        fieldId: ids.fieldFilesSecondary,
        label: 'Venue notes',
        presentation: { textStyle: 'short_text' },
        required: false,
      }
    }
    const precedenceResult = evaluateRevisionCompatibility(
      makeBaseCompatibilityInput({
        currentForm,
        reservations: expiredReservations,
        draft: {
          attachments: [structuredClone(conformance.validFiveFileSubmission.attachments[2])],
        },
      }),
    )
    assertValidCompatibility(precedenceResult)
    assert.equal(precedenceResult.attachments[0].reason, precedenceCase.expectedReason)
    assert.equal(
      precedenceResult.attachments[0].requiresReupload,
      precedenceCase.expectedRequiresReupload,
    )
  }

  for (const duplicateCase of conformance.compatibilityCases.duplicateFileIdCases) {
    const duplicateResult = evaluateRevisionCompatibility(
      makeBaseCompatibilityInput({
        draft: {
          attachments: [
            { claimToken: duplicateCase.firstClaimToken, fileId: ids.fileGeneralPng },
            { claimToken: duplicateCase.secondClaimToken, fileId: ids.fileGeneralPng },
          ],
        },
      }),
    )
    assertValidCompatibility(duplicateResult)
    assert.equal(duplicateResult.attachments[0].disposition, duplicateCase.expectedFirstDisposition)
    assert.equal(duplicateResult.attachments[1].reason, duplicateCase.expectedDuplicateReason)
    assert.equal(
      duplicateResult.attachments[1].requiresReupload,
      duplicateCase.expectedDuplicateRequiresReupload,
    )
  }

  const generalInField = conformance.compatibilityCases.generalFileInContextualAnswer
  const generalInFieldResult = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({
      draft: {
        answers: structuredClone(generalInField.answers),
        attachments: structuredClone(generalInField.attachments),
      },
    }),
  )
  assertValidCompatibility(generalInFieldResult)
  assert.equal(generalInFieldResult.answers[0].reason, generalInField.expectedAnswerReason)
  assert.deepEqual(
    generalInFieldResult.answers[0].droppedFileIds,
    generalInField.expectedDroppedFileIds,
  )
  assert.equal(
    generalInFieldResult.attachments[0].disposition,
    generalInField.expectedAttachmentDisposition,
  )

  const extraRes = structuredClone(conformance.reservations)
  extraRes[1].actualSizeBytes = 12345
  extraRes[2].workspaceId = ids.otherWorkspaceId
  const tightenedForm = structuredClone(conformance.forms.rev2)
  tightenedForm.fields[6].constraints = {
    allowedContentTypes: ['image/png'],
    maxFiles: 1,
    maxSizeBytes: 1000,
  }
  const edgeResult = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({
      currentForm: tightenedForm,
      reservations: extraRes,
      draft: {
        answers: [
          {
            type: 'files',
            fieldId: ids.fieldFilesPrimary,
            value: [ids.filePrimaryPdf, ids.filePrimaryPng],
          },
        ],
        attachments: [
          ...structuredClone(conformance.validFiveFileSubmission.attachments.slice(0, 3)),
          { claimToken: 'wrong-token', fileId: ids.fileGeneralJpeg },
          structuredClone(conformance.validFiveFileSubmission.attachments[4]),
        ],
      },
    }),
  )
  assertValidCompatibility(edgeResult)
  assert.equal(edgeResult.attachments[0].reason, 'constraint_incompatible')
  assert.equal(edgeResult.attachments[1].reason, 'metadata_mismatch')
  assert.equal(edgeResult.attachments[2].reason, 'scope_mismatch')
  assert.equal(edgeResult.attachments[3].reason, 'invalid_claim_token')

  const sixValid = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({
      draft: {
        attachments: [
          ...structuredClone(conformance.validFiveFileSubmission.attachments),
          { claimToken: 'claim-sixth-webp-secret', fileId: ids.fileSixthWebp },
        ],
      },
    }),
  )
  assertValidCompatibility(sixValid)
  assert.equal(sixValid.attachments[5].reason, 'total_limit_exceeded')
  assert.equal(sixValid.attachments[5].requiresReupload, false)

  const maxFilesForm = structuredClone(conformance.forms.rev2)
  maxFilesForm.fields[6].constraints.maxFiles = 1
  const maxFilesResult = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({
      currentForm: maxFilesForm,
      draft: {
        attachments: structuredClone(conformance.validFiveFileSubmission.attachments.slice(0, 2)),
        answers: [
          {
            type: 'files',
            fieldId: ids.fieldFilesPrimary,
            value: [ids.filePrimaryPdf, ids.filePrimaryPng],
          },
        ],
      },
    }),
  )
  assertValidCompatibility(maxFilesResult)
  assert.equal(maxFilesResult.answers[0].disposition, 'dropped')
  assert.equal(maxFilesResult.answers[0].reason, 'constraint_incompatible')
})

test('Brief submission enforces five-file acceptance, auth, replay matrix, and reconfirmation key precondition', () => {
  const success = evaluateBriefSubmission(makeBaseSubmissionInput())
  assert.equal(success.ok, true)
  assert.equal(success.status, 201)
  assert.equal(success.replayed, false)
  assert.equal(success.consumedFileIds.length, 5)
  assert.equal(success.derivedLinkedAddOns.length, 2)
  assert.equal(
    validateBriefReceiptV2(success.receipt),
    true,
    `BriefReceipt: ${JSON.stringify(validateBriefReceiptV2.errors)}`,
  )

  const committed = [
    {
      accountId: conformance.ids.clientAccountId,
      canonicalBody: canonicalKey(conformance.validFiveFileSubmission),
      idempotencyKey: conformance.ids.keyInitial,
      receipt: success.receipt,
      serviceId: conformance.ids.serviceId,
    },
  ]
  const consumedReservations = structuredClone(conformance.reservations).map(res => ({
    ...res,
    consumed: true,
  }))

  for (const replayCase of conformance.submissionCases.replayMatrix) {
    let submission = structuredClone(conformance.validFiveFileSubmission)
    if (replayCase.reverseObjectKeys) {
      submission = Object.fromEntries(Object.entries(submission).toReversed())
      submission.budget = { amount: 650000, currency: 'IDR' }
    }
    if (replayCase.reverseChoiceArray) {
      submission.answers[3].value.reverse()
    }
    const form = {
      ...structuredClone(conformance.forms.rev2),
      serviceId: replayCase.serviceId,
      serviceRevision: replayCase.formServiceRevision,
    }
    const result = evaluateBriefSubmission(
      makeBaseSubmissionInput({
        account: { accountId: replayCase.accountId, emailVerified: true },
        committedReceipts: committed,
        form,
        serviceIntakeOpen: replayCase.serviceIntakeOpen,
        submission,
        workspaceIntakeOpen: replayCase.workspaceIntakeOpen,
        now: replayCase.expectedReplayed
          ? conformance.clock.nowClaimExpired
          : conformance.clock.nowAfterPutBeforeClaim,
        reservations: replayCase.expectedReplayed
          ? consumedReservations
          : structuredClone(conformance.reservations),
      }),
    )
    if (replayCase.expectedOk) {
      assert.equal(result.ok, true, replayCase.id)
      assert.equal(result.status, replayCase.expectedStatus, replayCase.id)
      assert.equal(result.replayed, replayCase.expectedReplayed, replayCase.id)
      assert.deepEqual(result.receipt, success.receipt)
      assert.deepEqual(result.consumedFileIds, [])
    } else {
      assertSubmissionProblem(result, replayCase.expectedStatus, replayCase.expectedCode)
    }
  }

  // Test invalid key, injected fields, missing proof token, six files, auth, intake, and stale revision failures.
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ idempotencyKey: 'not-a-uuid-v4' })),
    400,
    'invalid_idempotency_key',
  )
  const injectedPrice = structuredClone(conformance.validFiveFileSubmission)
  injectedPrice.selections[0].price = 0
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ submission: injectedPrice })),
    400,
    'invalid_request',
  )
  const injectedEmail = structuredClone(conformance.validFiveFileSubmission)
  injectedEmail.clientEmail = 'spoof@example.org'
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ submission: injectedEmail })),
    400,
    'invalid_request',
  )
  const missingToken = structuredClone(conformance.validFiveFileSubmission)
  delete missingToken.attachments[0].claimToken
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ submission: missingToken })),
    400,
    'invalid_request',
  )
  const sixFiles = structuredClone(conformance.validFiveFileSubmission)
  sixFiles.attachments.push({
    claimToken: 'claim-sixth-webp-secret',
    fileId: conformance.ids.fileSixthWebp,
  })
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ submission: sixFiles })),
    400,
    'invalid_request',
  )
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ account: null })),
    401,
    'unauthorized',
  )
  assertSubmissionProblem(
    evaluateBriefSubmission(
      makeBaseSubmissionInput({
        account: { accountId: conformance.ids.clientAccountId, emailVerified: false },
      }),
    ),
    403,
    'email_verification_required',
  )
  assertSubmissionProblem(
    evaluateBriefSubmission(
      makeBaseSubmissionInput({
        account: { accountId: conformance.ids.designerAccountId, emailVerified: true },
      }),
    ),
    403,
    'self_commission_not_allowed',
  )
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ workspaceIntakeOpen: false })),
    409,
    'intake_closed',
  )
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ serviceIntakeOpen: false })),
    409,
    'intake_closed',
  )
  const stale = structuredClone(conformance.validFiveFileSubmission)
  stale.serviceRevision = 1
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ submission: stale })),
    409,
    'service_changed',
  )

  assert.equal(
    isFreshReconfirmationKey(conformance.ids.keyInitial, conformance.ids.keyInitial),
    false,
  )
  assert.equal(
    isFreshReconfirmationKey(
      conformance.ids.keyCaseVariant.toUpperCase(),
      conformance.ids.keyCaseVariant.toLowerCase(),
    ),
    false,
  )
  assert.equal(isFreshReconfirmationKey('not-a-uuid-v4', conformance.ids.keyInitial), false)
  assert.equal(isFreshReconfirmationKey(conformance.ids.keyFresh, conformance.ids.keyInitial), true)
})

test('calendar dates and text length bounds match canonical schema semantics across submission and retention', () => {
  const dateBoundsForm = structuredClone(conformance.forms.rev2)
  dateBoundsForm.fields[5].constraints = { maxDate: '2027-06-30', minDate: '0099-01-01' }
  assert.deepEqual(
    validateRequestFormConfiguration(dateBoundsForm, conformance.pricingBases.publicRev2),
    { ok: true },
  )

  const textBoundsForm = structuredClone(conformance.forms.rev2)
  textBoundsForm.fields[0].constraints = { maxLength: 2, minLength: 2 }

  const compatCases = [
    [dateBoundsForm, 5, '0099-01-01', 'retained', 'compatible'],
    [dateBoundsForm, 5, '2027-02-30', 'dropped', 'constraint_incompatible'],
    [textBoundsForm, 0, '😀', 'dropped', 'constraint_incompatible'],
    [textBoundsForm, 0, '😀a', 'retained', 'compatible'],
  ]
  for (const [form, fieldIndex, value, disposition, reason] of compatCases) {
    const { answerType, fieldId } = form.fields[fieldIndex]
    const result = evaluateRevisionCompatibility(
      makeBaseCompatibilityInput({
        currentForm: form,
        draft: { answers: [{ type: answerType, fieldId, value }] },
        previousForm: form,
        reservations: [],
      }),
    )
    assertValidCompatibility(result)
    assert.equal(result.answers[0].disposition, disposition)
    assert.equal(result.answers[0].reason, reason)
  }

  const submissionCases = [
    [dateBoundsForm, 5, '0099-01-01', 201],
    [dateBoundsForm, 5, '2027-02-30', 400, 'invalid_request'],
    [textBoundsForm, 0, '😀', 422, 'invalid_field_answer', '/answers/0/value'],
    [textBoundsForm, 0, '😀a', 201],
  ]
  for (const [form, fieldIndex, value, status, code, pointer] of submissionCases) {
    const submission = structuredClone(conformance.validFiveFileSubmission)
    submission.answers[fieldIndex].value = value
    const result = evaluateBriefSubmission(makeBaseSubmissionInput({ form, submission }))
    if (status === 201) {
      assert.equal(result.ok, true)
      assert.equal(result.status, 201)
    } else {
      assertSubmissionProblem(result, status, code, pointer)
    }
  }
})

test('Brief submission validates answers, mixed attachment claim pointers, and duplicate Add-ons with zero consumption', () => {
  const ids = conformance.ids

  const missingReq = structuredClone(conformance.validFiveFileSubmission)
  missingReq.answers.shift()
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ submission: missingReq })),
    422,
    'missing_required_field',
  )
  const badAnswer = structuredClone(conformance.validFiveFileSubmission)
  badAnswer.answers[4].value = 99
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ submission: badAnswer })),
    422,
    'invalid_field_answer',
    '/answers/4/value',
  )

  // Verify that a matching expired claim reports attachment_claim_expired at the token pointer.
  const expiredRes = structuredClone(conformance.reservations)
  expiredRes[3].claimExpiresAt = '2027-01-02T09:10:00Z'
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ reservations: expiredRes })),
    422,
    'attachment_claim_expired',
    '/attachments/3/claimToken',
  )

  // Verify that mixed expired and invalid claims return invalid_attachment_claim with per-entry pointers.
  const mixedCase = conformance.submissionCases.mixedExpiredAndInvalid
  const mixedReservations = structuredClone(conformance.reservations)
  mixedReservations[mixedCase.expiredAttachmentIndex].claimExpiresAt =
    mixedCase.expiredClaimExpiresAt
  const mixedSubmission = structuredClone(conformance.validFiveFileSubmission)
  mixedSubmission.attachments[mixedCase.invalidAttachmentIndex].claimToken =
    mixedCase.invalidClaimToken
  const mixedResult = evaluateBriefSubmission(
    makeBaseSubmissionInput({ reservations: mixedReservations, submission: mixedSubmission }),
  )
  assertSubmissionProblem(mixedResult, mixedCase.expectedStatus, mixedCase.expectedCode)
  assert.deepEqual(mixedResult.problem.errors, mixedCase.expectedErrors)

  // Verify that a general claim cannot satisfy a contextual file field.
  const generalForField = structuredClone(conformance.validFiveFileSubmission)
  generalForField.answers[7].value = [ids.fileGeneralJpeg]
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ submission: generalForField })),
    422,
    'invalid_attachment_claim',
    '/attachments/3',
  )
  // Verify that a field-bound claim must appear inside its file answer.
  const orphanBound = structuredClone(conformance.validFiveFileSubmission)
  orphanBound.answers = orphanBound.answers.filter(item => item.fieldId !== ids.fieldFilesSecondary)
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ submission: orphanBound })),
    422,
    'invalid_attachment_claim',
    '/attachments/2',
  )

  for (const duplicateCase of conformance.submissionCases.duplicateCases) {
    assertSubmissionProblem(
      evaluateBriefSubmission(buildDuplicateSubmissionInput(duplicateCase.kind)),
      duplicateCase.expectedStatus,
      duplicateCase.expectedCode,
    )
  }

  const quoteOnlySel = structuredClone(conformance.validFiveFileSubmission)
  quoteOnlySel.selections = [{ addOnId: ids.addOnQuoteOnly, quantity: 1 }]
  const quoteOnlyResult = evaluateBriefSubmission(
    makeBaseSubmissionInput({
      pricingBasis: conformance.pricingBases.authorizedRev2,
      submission: quoteOnlySel,
    }),
  )
  assertSubmissionProblem(quoteOnlyResult, 422, 'invalid_addon_selection')
  const unknownSel = structuredClone(conformance.validFiveFileSubmission)
  unknownSel.selections = [{ addOnId: ids.unknownAddOnId, quantity: 1 }]
  const unknownResult = evaluateBriefSubmission(makeBaseSubmissionInput({ submission: unknownSel }))
  assertSubmissionProblem(unknownResult, 422, 'invalid_addon_selection')
  assert.deepEqual(quoteOnlyResult.problem, unknownResult.problem)

  const malformedBasis = structuredClone(conformance.pricingBases.authorizedRev2)
  malformedBasis.addOnGroups[2].options[0].linkedFormChoice = {
    fieldId: ids.fieldMultiChoice,
    optionId: ids.optMultiPrint,
  }
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ pricingBasis: malformedBasis })),
    422,
    'invalid_addon_selection',
  )

  const overMax = structuredClone(conformance.validFiveFileSubmission)
  overMax.selections = [{ addOnId: ids.addOnRush, quantity: 4 }]
  assertSubmissionProblem(
    evaluateBriefSubmission(makeBaseSubmissionInput({ submission: overMax })),
    422,
    'addon_quantity_exceeds_maximum',
  )
  const missingGroup = structuredClone(conformance.validFiveFileSubmission)
  missingGroup.answers = missingGroup.answers.filter(item => item.fieldId !== ids.fieldSingleChoice)
  const optLicenseForm = structuredClone(conformance.forms.rev2)
  optLicenseForm.fields[2].required = false
  assertSubmissionProblem(
    evaluateBriefSubmission(
      makeBaseSubmissionInput({ form: optLicenseForm, submission: missingGroup }),
    ),
    422,
    'missing_required_addon_group',
  )
  const conflictGroup = structuredClone(conformance.validFiveFileSubmission)
  conflictGroup.selections.push({ addOnId: ids.addOnStandard, quantity: 1 })
  const conflictGroupBasis = structuredClone(conformance.pricingBases.publicRev2)
  delete conflictGroupBasis.addOnGroups[0].options[0].linkedFormChoice
  assertSubmissionProblem(
    evaluateBriefSubmission(
      makeBaseSubmissionInput({ pricingBasis: conflictGroupBasis, submission: conflictGroup }),
    ),
    422,
    'conflicting_addon_selection',
  )
})

test('negative mutation checks prove schema guards reject leaks and incompatible compatibility payloads', () => {
  const { currentForm, currentPricingBasis } = createMaterialRevisionFixture()
  const baseCompat = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({
      currentForm,
      currentPricingBasis,
      draft: makeFullDraft(),
      intakeOpen: false,
      previousPricingBasis: conformance.pricingBases.publicRev2,
    }),
  )
  assertValidCompatibility(baseCompat)

  const leakedToken = structuredClone(baseCompat)
  leakedToken.attachments[0].claimToken = 'claim-primary-pdf-secret'
  assert.equal(validateRevisionCompatibility(leakedToken), false)
  const leakedUrl = structuredClone(baseCompat)
  leakedUrl.attachments[0].url = 'https://uploads.example.org/private?sig=secret'
  assert.equal(validateRevisionCompatibility(leakedUrl), false)

  const reuploadOnRemoved = structuredClone(baseCompat)
  const removedFile = reuploadOnRemoved.attachments.find(item => item.reason === 'field_removed')
  removedFile.requiresReupload = true
  assert.equal(validateRevisionCompatibility(reuploadOnRemoved), false)

  const skippedReconfirmation = structuredClone(baseCompat)
  skippedReconfirmation.reconfirmation.explicitConfirmationRequired = false
  assert.equal(validateRevisionCompatibility(skippedReconfirmation), false)

  const unchangedClosed = evaluateRevisionCompatibility(
    makeBaseCompatibilityInput({
      currentPricingBasis: conformance.pricingBases.publicRev2,
      draft: makeFullDraft(),
      intakeOpen: false,
      previousPricingBasis: conformance.pricingBases.publicRev2,
    }),
  )
  assertValidCompatibility(unchangedClosed)
  assert.equal(unchangedClosed.materialChanges.length, 0)
  assert.equal(unchangedClosed.reconfirmation.blockedByClosedIntake, true)

  const unblockedClosed = structuredClone(unchangedClosed)
  unblockedClosed.reconfirmation.blockedByClosedIntake = false
  assert.equal(validateRevisionCompatibility(unblockedClosed), false)
})

test('conformance reservation fixtures satisfy AttachmentReservationRecord schema', () => {
  for (const reservation of conformance.reservations) {
    assert.equal(
      validateReservationRecord(reservation),
      true,
      `reservation ${reservation.fileId}: ${JSON.stringify(validateReservationRecord.errors)}`,
    )
  }
})

function buildAcceptedValidationInput(entry) {
  if (entry.mutation === 'none') return makeBaseSubmissionInput()
  if (entry.mutation === 'empty_form') {
    const form = structuredClone(conformance.forms[entry.formKey])
    return makeBaseSubmissionInput({
      form,
      pricingBasis: structuredClone(conformance.pricingBases[entry.pricingBasisKey]),
      reservations: [],
      submission: {
        answers: [],
        attachments: [],
        description: conformance.validFiveFileSubmission.description,
        selections: [],
        serviceRevision: form.serviceRevision,
      },
    })
  }
  const submission = structuredClone(conformance.validFiveFileSubmission)
  if (entry.mutation === 'omit_optional_answers') {
    const omittedFields = new Set(entry.omitFieldIds)
    const omittedFiles = new Set(entry.omitAttachmentFileIds)
    submission.answers = submission.answers.filter(item => !omittedFields.has(item.fieldId))
    submission.attachments = submission.attachments.filter(item => !omittedFiles.has(item.fileId))
  } else if (entry.mutation === 'set_answer_values') {
    for (const [indexKey, value] of Object.entries(entry.valuesByIndex)) {
      submission.answers[Number(indexKey)].value = value
    }
  } else {
    assert.fail(`Unknown accepted mutation: ${entry.mutation}`)
  }
  return makeBaseSubmissionInput({ submission })
}

function buildInvalidAnswerInput(entry) {
  const form = structuredClone(conformance.forms.rev2)
  const submission = structuredClone(conformance.validFiveFileSubmission)
  switch (entry.mutation) {
    case 'append_answer':
      submission.answers.push(structuredClone(entry.answer))
      break
    case 'replace_answer':
      submission.answers[entry.index] = structuredClone(entry.answer)
      break
    case 'set_value':
      submission.answers[entry.index].value = structuredClone(entry.value)
      break
    case 'set_repeated_char':
      submission.answers[entry.index].value = entry.char.repeat(entry.repeat)
      break
    case 'set_integer_only_decimal':
      form.fields[entry.index].constraints.integerOnly = true
      submission.answers[entry.index].value = entry.value
      break
    case 'lower_files_max_files':
      form.fields[entry.index].constraints.maxFiles = entry.maxFiles
      break
    case 'duplicate_answer_index':
      submission.answers.push(structuredClone(submission.answers[entry.index]))
      break
    default:
      assert.fail(`Unknown invalid answer mutation: ${entry.mutation}`)
  }
  return makeBaseSubmissionInput({ form, submission })
}

test('submitBrief field validation conformance checks accepted, missing, invalid, malformed, and invented pointer cases', () => {
  const cases = conformance.submissionCases.fieldValidationCases

  for (const entry of cases.accepted) {
    const input = buildAcceptedValidationInput(entry)
    assert.equal(
      validateBriefSubmissionV2(input.submission),
      true,
      `${entry.id}: expected structurally valid BriefSubmission`,
    )
    const result = evaluateBriefSubmission(input)
    assert.equal(result.ok, true, `${entry.id}: expected accepted submission`)
    assert.equal(result.status, entry.expectedStatus, entry.id)
    assert.equal(validateBriefReceiptV2(result.receipt), true, entry.id)
  }

  for (const entry of cases.missingRequired) {
    const submission = structuredClone(conformance.validFiveFileSubmission)
    const omittedFields = new Set(entry.omitFieldIds)
    const omittedFiles = new Set(entry.omitAttachmentFileIds)
    submission.answers = submission.answers.filter(item => !omittedFields.has(item.fieldId))
    submission.attachments = submission.attachments.filter(item => !omittedFiles.has(item.fileId))
    assert.equal(
      validateBriefSubmissionV2(submission),
      true,
      `${entry.id}: expected structurally valid BriefSubmission`,
    )
    const result = evaluateBriefSubmission(makeBaseSubmissionInput({ submission }))
    assertSubmissionProblem(result, entry.expectedStatus, entry.expectedCode)
    assert.equal(
      cases.disallowedMisclassificationCodes.includes(result.problem.code),
      false,
      `${entry.id}: must not misclassify as ${result.problem.code}`,
    )
    assert.equal(
      validateBriefMissingRequiredFieldV2({
        ...result.problem,
        errors: [{ message: 'Invented pointer.', pointer: '/answers/0' }],
      }),
      false,
      `${entry.id}: missing_required_field must reject invented pointer`,
    )
    assert.equal(
      validateBriefSubmissionUnprocessableV2({
        ...result.problem,
        errors: [],
      }),
      false,
      `${entry.id}: submitBrief 422 union must reject missing_required_field with empty errors`,
    )
  }

  for (const entry of cases.invalidAnswers) {
    const input = buildInvalidAnswerInput(entry)
    assert.equal(
      validateBriefSubmissionV2(input.submission),
      true,
      `${entry.id}: expected structurally valid BriefSubmission`,
    )
    const result = evaluateBriefSubmission(input)
    assertSubmissionProblem(result, entry.expectedStatus, entry.expectedCode, entry.expectedPointer)
    assert.equal(
      cases.disallowedMisclassificationCodes.includes(result.problem.code),
      false,
      `${entry.id}: must not misclassify as ${result.problem.code}`,
    )
    assert.ok(result.problem.errors?.length >= 1, `${entry.id}: expected errors array`)
    for (const item of result.problem.errors) {
      const resolved = resolveJsonPointer(input.submission, item.pointer)
      assert.equal(resolved.found, true, `${entry.id}: pointer ${item.pointer} must exist`)
    }
    if ('expectedValue' in entry) {
      const resolved = resolveJsonPointer(input.submission, entry.expectedPointer)
      assert.deepEqual(resolved.value, entry.expectedValue, `${entry.id}: unexpected target value`)
    }
  }

  for (const entry of cases.wireMalformed) {
    const input = buildInvalidAnswerInput(entry)
    assert.equal(
      validateBriefSubmissionV2(input.submission),
      false,
      `${entry.id}: expected structurally invalid BriefSubmission`,
    )
    assertSubmissionProblem(
      evaluateBriefSubmission(input),
      entry.expectedStatus,
      entry.expectedCode,
    )
  }

  const baseInvalidProblem = {
    type: 'about:blank',
    code: 'invalid_field_answer',
    status: 422,
    title: 'Unprocessable Content',
  }
  for (const pointer of cases.rejectedInventedPointers.schemaInvalid) {
    const candidate = {
      ...baseInvalidProblem,
      errors: [{ message: 'Invalid pointer.', pointer }],
    }
    assert.equal(
      validateBriefInvalidFieldAnswerV2(candidate),
      false,
      `BriefInvalidFieldAnswerProblem must reject ${pointer}`,
    )
    assert.equal(
      validateBriefSubmissionUnprocessableV2(candidate),
      false,
      `BriefSubmissionUnprocessableProblem must reject ${pointer}`,
    )
  }
  for (const pointer of cases.rejectedInventedPointers.submissionOutOfBounds) {
    assert.equal(
      resolveJsonPointer(conformance.validFiveFileSubmission, pointer).found,
      false,
      `pointer ${pointer} must not resolve inside validFiveFileSubmission`,
    )
  }
})
