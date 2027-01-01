export function authorizePresetAccess({ actorWorkspaceId, preset, operation }) {
  if (!actorWorkspaceId) {
    return { allowed: false, code: 'unauthorized' }
  }
  if (preset.scope === 'built_in') {
    if (operation === 'update') {
      return { allowed: false, code: 'preset_access_denied' }
    }
    return { allowed: true, code: null }
  }
  if (preset.ownerWorkspaceId !== actorWorkspaceId) {
    return { allowed: false, code: 'preset_access_denied' }
  }
  return { allowed: true, code: null }
}

export function checkSourceRevision({ currentRevision, expectedRevision }) {
  return currentRevision === expectedRevision ? null : 'source_revision_conflict'
}

function resolveOptionLink(field, option, mappingBySourceId, destinationById) {
  const sourceAddOnId = option.linkedAddOnId
  const targetId = mappingBySourceId.get(sourceAddOnId)
  const base = { fieldId: field.fieldId, optionId: option.optionId, sourceAddOnId }

  if (!targetId) {
    return {
      mapping: { ...base, destinationAddOnId: null, status: 'unresolved' },
      unresolved: { ...base, reason: 'no_matching_destination_addon' },
    }
  }
  const target = destinationById.get(targetId)
  if (!target) {
    return {
      mapping: { ...base, destinationAddOnId: null, status: 'unresolved' },
      unresolved: { ...base, reason: 'destination_addon_missing' },
    }
  }
  if (target.visibility === 'quote_only') {
    return {
      mapping: { ...base, destinationAddOnId: null, status: 'unresolved' },
      unresolved: { ...base, reason: 'destination_addon_quote_only' },
    }
  }
  return {
    mapping: { ...base, destinationAddOnId: targetId, status: 'mapped' },
    unresolved: null,
  }
}

function buildAddOnMappingIndex(mappings) {
  const mappingBySourceId = new Map()
  const sourceByDestinationId = new Map()
  for (const entry of mappings) {
    const existingSource = sourceByDestinationId.get(entry.destinationAddOnId)
    if (existingSource !== undefined && existingSource !== entry.sourceAddOnId) {
      throw new RangeError(
        `invalid_addon_remap: destination Add-on ${entry.destinationAddOnId} mapped from multiple sources`,
      )
    }
    sourceByDestinationId.set(entry.destinationAddOnId, entry.sourceAddOnId)
    mappingBySourceId.set(entry.sourceAddOnId, entry.destinationAddOnId)
  }
  return mappingBySourceId
}

export function remapFormAddOnLinks({ destinationAddOns, fields, mappings }) {
  const mappingBySourceId = buildAddOnMappingIndex(mappings)
  const destinationById = new Map(destinationAddOns.map(addOn => [addOn.addOnId, addOn]))
  const addOnMappings = []
  const unresolvedMappings = []

  for (const field of fields) {
    if (field.answerType !== 'choice') continue
    for (const option of field.options) {
      if (!option.linkedAddOnId) continue
      const { mapping, unresolved } = resolveOptionLink(
        field,
        option,
        mappingBySourceId,
        destinationById,
      )
      addOnMappings.push(mapping)
      if (unresolved) unresolvedMappings.push(unresolved)
    }
  }

  const hasUnresolved = unresolvedMappings.length > 0
  return {
    addOnMappings,
    publicationGate: {
      blockedReason: hasUnresolved ? 'unresolved_addon_mapping' : null,
      canOpenIntake: !hasUnresolved,
      canPublish: !hasUnresolved,
      unresolvedMappings,
    },
  }
}

const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function isCalendarDate(value) {
  if (typeof value !== 'string' || !CALENDAR_DATE_PATTERN.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function isValidEqOperand(answerType, value) {
  if (answerType === 'number') {
    return typeof value === 'number' && Number.isFinite(value)
  }
  if (answerType === 'date') {
    return isCalendarDate(value)
  }
  return false
}

function validateConditionClause(clause, currentIndex, fieldIndexById, fieldById) {
  const refIndex = fieldIndexById.get(clause.fieldId)
  if (refIndex === undefined) {
    return 'unknown_trigger_field'
  }
  if (refIndex === currentIndex) {
    return 'self_reference'
  }
  if (refIndex > currentIndex) {
    return 'forward_reference'
  }
  const refField = fieldById.get(clause.fieldId)
  if (clause.op === 'option_selected' || clause.op === 'option_not_selected') {
    if (refField.answerType !== 'choice') {
      return 'operator_type_mismatch'
    }
    const validOptionIds = new Set(refField.options.map(option => option.optionId))
    return validOptionIds.has(clause.optionId) ? null : 'unknown_trigger_option'
  }
  if (clause.op === 'before' || clause.op === 'after') {
    return refField.answerType === 'date' ? null : 'operator_type_mismatch'
  }
  if (clause.op === 'eq') {
    return isValidEqOperand(refField.answerType, clause.value) ? null : 'operator_type_mismatch'
  }
  return refField.answerType === 'number' ? null : 'operator_type_mismatch'
}

export function validateFieldConditions(fields, extensions) {
  const fieldIndexById = new Map(fields.map((field, index) => [field.fieldId, index]))
  const fieldById = new Map(fields.map(field => [field.fieldId, field]))
  const extByFieldId = new Map(extensions.map(ext => [ext.fieldId, ext]))
  const errors = []

  for (const [index, field] of fields.entries()) {
    const condition = extByFieldId.get(field.fieldId)?.visibleWhen
    if (!condition) continue
    for (const [clauseIndex, clause] of condition.clauses.entries()) {
      const reason = validateConditionClause(clause, index, fieldIndexById, fieldById)
      if (reason) {
        errors.push({ clauseIndex, fieldId: field.fieldId, reason })
      }
    }
  }
  return errors
}

function evaluateClause(clause, answerByFieldId) {
  const answer = answerByFieldId.get(clause.fieldId)
  if (!answer) return null
  if (clause.op === 'option_selected') {
    return Array.isArray(answer.value) && answer.value.includes(clause.optionId)
  }
  if (clause.op === 'option_not_selected') {
    return Array.isArray(answer.value) && !answer.value.includes(clause.optionId)
  }
  if (clause.op === 'eq') {
    return answer.value === clause.value
  }
  if (clause.op === 'gt') {
    return answer.value > clause.value
  }
  if (clause.op === 'gte') {
    return answer.value >= clause.value
  }
  if (clause.op === 'lt') {
    return answer.value < clause.value
  }
  if (clause.op === 'lte') {
    return answer.value <= clause.value
  }
  if (clause.op === 'before') {
    return answer.value < clause.value
  }
  return answer.value > clause.value
}

function decideVisibility(condition, visibleByFieldId, answerByFieldId) {
  if (!condition) {
    return { reason: 'always_visible', visible: true }
  }
  for (const clause of condition.clauses) {
    if (visibleByFieldId.get(clause.fieldId) === false) {
      return { reason: 'ancestor_hidden', visible: false }
    }
  }
  const results = condition.clauses.map(clause => evaluateClause(clause, answerByFieldId))
  if (condition.logic === 'all') {
    if (results.includes(false)) return { reason: 'condition_not_met', visible: false }
    if (results.includes(null)) return { reason: 'trigger_unanswered', visible: false }
    return { reason: 'condition_met', visible: true }
  }
  if (results.includes(true)) return { reason: 'condition_met', visible: true }
  if (results.includes(null)) return { reason: 'trigger_unanswered', visible: false }
  return { reason: 'condition_not_met', visible: false }
}

export function evaluateConditionalSubmission({
  answers,
  extensions,
  fields,
  selectedAddOnIds = [],
}) {
  const extByFieldId = new Map(extensions.map(ext => [ext.fieldId, ext]))
  const answerByFieldId = new Map(answers.map(answer => [answer.fieldId, answer]))
  const visibleByFieldId = new Map()
  const fieldDecisions = []
  const missingRequiredFieldIds = []
  const rejectedHiddenAnswerFieldIds = []
  const visibleLinkedAddOnIds = new Set()
  const hiddenLinkedAddOnIds = new Set()

  for (const field of fields) {
    const condition = extByFieldId.get(field.fieldId)?.visibleWhen
    const { reason, visible } = decideVisibility(condition, visibleByFieldId, answerByFieldId)
    visibleByFieldId.set(field.fieldId, visible)
    const effectiveRequired = visible && field.required
    fieldDecisions.push({ effectiveRequired, fieldId: field.fieldId, reason, visible })

    const answer = answerByFieldId.get(field.fieldId)
    if (effectiveRequired && !answer) {
      missingRequiredFieldIds.push(field.fieldId)
    }
    if (!visible && answer) {
      rejectedHiddenAnswerFieldIds.push(field.fieldId)
    }
    collectFieldLinkedAddOns(field, visible, answer, visibleLinkedAddOnIds, hiddenLinkedAddOnIds)
  }

  const rejectedHiddenAddOnIds = selectedAddOnIds.filter(
    id => hiddenLinkedAddOnIds.has(id) && !visibleLinkedAddOnIds.has(id),
  )
  const accepted =
    missingRequiredFieldIds.length === 0 &&
    rejectedHiddenAnswerFieldIds.length === 0 &&
    rejectedHiddenAddOnIds.length === 0

  return {
    accepted,
    derivedLinkedAddOnIds: [...visibleLinkedAddOnIds],
    fieldDecisions,
    missingRequiredFieldIds,
    rejectedHiddenAddOnIds,
    rejectedHiddenAnswerFieldIds,
  }
}

function collectFieldLinkedAddOns(
  field,
  visible,
  answer,
  visibleLinkedAddOnIds,
  hiddenLinkedAddOnIds,
) {
  if (field.answerType !== 'choice') return
  for (const option of field.options) {
    if (!option.linkedAddOnId) continue
    if (visible) {
      if (answer && Array.isArray(answer.value) && answer.value.includes(option.optionId)) {
        visibleLinkedAddOnIds.add(option.linkedAddOnId)
      }
    } else {
      hiddenLinkedAddOnIds.add(option.linkedAddOnId)
    }
  }
}

export function validateProposedFormImages({ actorWorkspaceId, extensions }) {
  const errors = []
  for (const ext of extensions) {
    if (typeof ext.label !== 'string' || !/\S/.test(ext.label)) {
      errors.push({ code: 'missing_accessible_label', fieldId: ext.fieldId })
    }
    if (ext.infoImage && ext.infoImage.ownerWorkspaceId !== actorWorkspaceId) {
      errors.push({
        code: 'image_access_denied',
        fieldId: ext.fieldId,
        mediaId: ext.infoImage.mediaId,
      })
    }
    for (const option of ext.optionImages ?? []) {
      if (typeof option.label !== 'string' || !/\S/.test(option.label)) {
        errors.push({
          code: 'missing_accessible_label',
          fieldId: ext.fieldId,
          optionId: option.optionId,
        })
      }
      if (option.image && option.image.ownerWorkspaceId !== actorWorkspaceId) {
        errors.push({
          code: 'image_access_denied',
          fieldId: ext.fieldId,
          mediaId: option.image.mediaId,
          optionId: option.optionId,
        })
      }
    }
  }
  return errors
}
