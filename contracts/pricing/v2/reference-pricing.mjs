const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER)

const PRICING_POLICY = Object.freeze({
  compounding: false,
  feeAdjustsDates: false,
  percentageBase: 'base_price_only',
  roundingMode: 'half_up_per_unit',
})

export function problemResult(status, code, title = code) {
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

export function projectPublicBasis(serviceBasis) {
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

function computeLine(baseAmountBig, unitRule, quantity, turnaround, currency) {
  let unitBig
  if (unitRule.kind === 'fixed') {
    if (unitRule.unitAmount.currency !== currency) {
      return { error: problemResult(422, 'currency_mismatch') }
    }
    unitBig = BigInt(unitRule.unitAmount.amount)
  } else {
    const productBig = baseAmountBig * BigInt(unitRule.basisPoints)
    const numeratorBig = productBig + 5000n
    if (productBig > MAX_SAFE || numeratorBig > MAX_SAFE) {
      return { error: problemResult(422, 'pricing_calculation_overflow') }
    }
    unitBig = numeratorBig / 10000n
  }

  const qtyBig = BigInt(quantity)
  const lineBig = unitBig * qtyBig
  if (unitBig > MAX_SAFE || lineBig > MAX_SAFE) {
    return { error: problemResult(422, 'pricing_calculation_overflow') }
  }

  const additionalWorkingDaysPerUnit = turnaround.enabled
    ? BigInt(turnaround.workingDaysPerUnit)
    : 0n
  const additionalWorkingDays = additionalWorkingDaysPerUnit * qtyBig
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

export function indexCatalogOptions(basis) {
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

function collectLinkedSelections(answers, index, isPublic, linkedIds, addSelection) {
  for (const answer of answers) {
    if (answer.type !== 'choice') continue
    for (const optionId of answer.value) {
      const entry = index.byLinkedChoice.get(`${answer.fieldId}:${optionId}`)
      if (!entry) continue
      if (isPublic && entry.option.visibility !== 'client_selectable') {
        return { error: problemResult(422, 'invalid_addon_selection') }
      }
      if (linkedIds.has(entry.option.addOnId)) {
        return { error: problemResult(422, 'duplicate_linked_addon_selection') }
      }
      linkedIds.add(entry.option.addOnId)
      addSelection(entry, entry.option.defaultQuantity, 'linked_choice')
    }
  }
  return null
}

function collectExplicitSelections(selections, index, isPublic, linkedIds, addSelection) {
  const seenExplicit = new Set()
  for (const sel of selections) {
    if (seenExplicit.has(sel.addOnId)) {
      return { error: problemResult(422, 'duplicate_addon_selection') }
    }
    seenExplicit.add(sel.addOnId)
    const entry = index.byId.get(sel.addOnId)
    if (!entry || (isPublic && entry.option.visibility !== 'client_selectable')) {
      return { error: problemResult(422, 'invalid_addon_selection') }
    }
    if (linkedIds.has(sel.addOnId)) {
      return { error: problemResult(422, 'duplicate_linked_addon_selection') }
    }
    if (sel.quantity > entry.option.maxQuantity) {
      return { error: problemResult(422, 'addon_quantity_exceeds_maximum') }
    }
    addSelection(entry, sel.quantity, 'standalone')
  }
  return null
}

function collectSelections(basis, path, answers, selections, index) {
  const isPublic = path === 'public_estimate'
  const linkedIds = new Set()
  const countByGroup = new Map()
  const ordered = []
  const add = (entry, quantity, selectionSource) => {
    ordered.push({ entry, quantity, selectionSource })
    countByGroup.set(entry.group.groupId, (countByGroup.get(entry.group.groupId) ?? 0) + 1)
  }

  const linkedError = collectLinkedSelections(answers, index, isPublic, linkedIds, add)
  if (linkedError) return linkedError
  const explicitError = collectExplicitSelections(selections, index, isPublic, linkedIds, add)
  if (explicitError) return explicitError

  for (const group of basis.addOnGroups) {
    if (isPublic && !group.options.some(option => option.visibility === 'client_selectable')) {
      continue
    }
    const count = countByGroup.get(group.groupId) ?? 0
    if (group.required && count === 0) {
      return { error: problemResult(422, 'missing_required_addon_group') }
    }
    if (group.selectionMode === 'single' && count > 1) {
      return { error: problemResult(422, 'conflicting_addon_selection') }
    }
  }

  ordered.sort((left, right) => left.entry.order - right.entry.order)
  return { ordered }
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

function reconcileSuggestion(suggestion, linkedItem) {
  const isDismissed = suggestion.status === 'dismissed'
  const isConfirmed = suggestion.status === 'confirmed'
  const invalid = isDismissed
    ? linkedItem || suggestion.confirmedItemId !== undefined
    : isConfirmed
      ? !linkedItem || suggestion.confirmedItemId !== linkedItem.itemId
      : suggestion.confirmedItemId !== undefined
  if (invalid) return null

  const reconciled = structuredClone(suggestion)
  reconciled.includedInTotal = false
  if (!isDismissed && !isConfirmed && linkedItem) {
    reconciled.confirmedItemId = linkedItem.itemId
    reconciled.status = 'confirmed'
  }
  return reconciled
}

function reconcilePolicySuggestions(policySuggestions, customItems) {
  const knownIds = new Set()
  for (const suggestion of policySuggestions) {
    if (knownIds.has(suggestion.suggestionId)) {
      return { error: problemResult(400, 'invalid_request') }
    }
    knownIds.add(suggestion.suggestionId)
  }
  const bySuggestionId = new Map()
  for (const item of customItems) {
    if (item.sourceSuggestionId === undefined) continue
    if (bySuggestionId.has(item.sourceSuggestionId)) {
      return { error: problemResult(422, 'duplicate_addon_selection') }
    }
    bySuggestionId.set(item.sourceSuggestionId, item)
  }
  for (const sourceId of bySuggestionId.keys()) {
    if (!knownIds.has(sourceId)) return { error: problemResult(422, 'invalid_addon_selection') }
  }
  const suggestions = []
  for (const suggestion of policySuggestions) {
    const reconciled = reconcileSuggestion(suggestion, bySuggestionId.get(suggestion.suggestionId))
    if (!reconciled) return { error: problemResult(422, 'invalid_addon_selection') }
    suggestions.push(reconciled)
  }
  return { suggestions }
}

function evaluateCustomLines(customItems, baseBig, currency) {
  const seenItemIds = new Set()
  let subtotalBig = 0n
  let daysBig = 0n
  const lines = []
  for (const item of customItems) {
    if (item.confirmedByDesigner !== true) {
      return { error: problemResult(400, 'invalid_request') }
    }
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

// Reference BigInt pricing evaluator implementing the Issue #122 specification rules.
export function evaluatePricing({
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
  if (path === 'public_estimate' && request.serviceRevision !== currentCatalogRevision) {
    return problemResult(409, 'service_changed')
  }
  if (path !== 'public_estimate' && request.serviceRevision !== boundServiceRevision) {
    return problemResult(409, 'service_revision_mismatch')
  }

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

  const additionalWorkingDays = checkSafeInt(additionalDaysBig)
  const addOnsSubtotal = checkSafeInt(addOns.subtotalBig)
  const customItemsSubtotal = checkSafeInt(custom.subtotalBig)
  const estimatedTurnaroundWorkingDays = checkSafeInt(estimatedDaysBig)
  const totalAmount = checkSafeInt(totalBig)
  if (
    additionalWorkingDays === null ||
    addOnsSubtotal === null ||
    customItemsSubtotal === null ||
    estimatedTurnaroundWorkingDays === null ||
    totalAmount === null
  ) {
    return problemResult(422, 'pricing_calculation_overflow')
  }

  const baseResult = {
    additionalWorkingDays,
    addOnLines: addOns.lines,
    addOnsSubtotal: { amount: addOnsSubtotal, currency },
    baseEstimatedTurnaroundWorkingDays: basis.baseEstimatedTurnaroundWorkingDays,
    basePrice: structuredClone(basis.basePrice),
    estimatedTurnaroundWorkingDays,
    pricingBasis: structuredClone(PRICING_POLICY),
    serviceId: basis.serviceId,
    serviceRevision: basis.serviceRevision,
    totalAmount: { amount: totalAmount, currency },
  }
  if (path === 'public_estimate') {
    return {
      ok: true,
      result: { ...baseResult, commitment: 'non_binding_estimate', path: 'public_estimate' },
      status: 200,
    }
  }

  const result = {
    ...baseResult,
    calculationId,
    catalogMutated: false,
    commissionId,
    commitment: 'quote_not_proposal',
    customItems: custom.lines,
    customItemsSubtotal: { amount: customItemsSubtotal, currency },
    newerServiceRevisionAvailable: currentCatalogRevision > basis.serviceRevision,
    path: 'authorized_quote',
    policySuggestions: reconciledSuggestions,
    quoteRef: { id: calculationId, kind: 'QuoteCalculation' },
    undocumentedConditions: structuredClone(undocumentedConditions),
  }
  if (basis.effectivePolicyRef) {
    result.effectivePolicyRef = structuredClone(basis.effectivePolicyRef)
  }
  return { ok: true, result, status: 200 }
}
