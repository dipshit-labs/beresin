export const MAX_TOTAL_ATTACHMENTS = 5

function hasInvalidTextBounds(constraints) {
  return (
    constraints.minLength !== undefined &&
    constraints.maxLength !== undefined &&
    constraints.minLength > constraints.maxLength
  )
}

function hasInvalidChoiceBounds(constraints, optionCount) {
  const { maxSelections, minSelections } = constraints
  return (
    (minSelections !== undefined && maxSelections !== undefined && minSelections > maxSelections) ||
    (maxSelections !== undefined && maxSelections > optionCount) ||
    (minSelections !== undefined && minSelections > optionCount)
  )
}

function hasInvalidNumberBounds(constraints) {
  const { integerOnly, max, min } = constraints
  const nonFinite =
    (min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max))
  const reversed = min !== undefined && max !== undefined && min > max
  const emptyIntegerRange =
    integerOnly === true &&
    min !== undefined &&
    max !== undefined &&
    Math.ceil(min) > Math.floor(max)
  return nonFinite || reversed || emptyIntegerRange
}

function hasInvalidDateBounds(constraints, validateCalendarDate) {
  const { maxDate, minDate } = constraints
  return (
    (minDate !== undefined && !validateCalendarDate(minDate)) ||
    (maxDate !== undefined && !validateCalendarDate(maxDate)) ||
    (minDate !== undefined && maxDate !== undefined && minDate > maxDate)
  )
}

export function hasInvalidFieldBounds(field, validateCalendarDate) {
  const constraints = field.constraints
  if (!constraints) return false
  return (
    (field.answerType === 'text' && hasInvalidTextBounds(constraints)) ||
    (field.answerType === 'choice' &&
      field.selectionMode === 'multiple' &&
      hasInvalidChoiceBounds(constraints, field.options.length)) ||
    (field.answerType === 'number' && hasInvalidNumberBounds(constraints)) ||
    (field.answerType === 'date' && hasInvalidDateBounds(constraints, validateCalendarDate))
  )
}

export function findExcessRequiredFileFieldIndex(fields) {
  let requiredFileFieldCount = 0
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index]
    if (field.answerType === 'files' && field.required) {
      requiredFileFieldCount += 1
      if (requiredFileFieldCount > MAX_TOTAL_ATTACHMENTS) return index
    }
  }
  return -1
}
