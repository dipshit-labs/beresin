import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))
const MAX_TURNAROUND_SCAN_DAYS = 3650
const ALTERNATIVE_SEARCH_CALENDAR_DAYS = 90
const MAX_ALTERNATIVES = 3
const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^(\d{2}):(\d{2})$/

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
const analysisResultValidator = messagingAjv.getSchema(
  'https://schemas.beresin.example/messaging/v2/analysis-result.schema.json',
)
assert.ok(analysisResultValidator, 'Missing messaging v2 analysis-result schema')

const conformance = readJson('./conformance-cases.json')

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
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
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

function problemResult(status, code, extra = {}) {
  return {
    ok: false,
    problem: { type: 'about:blank', code, status, title: code, ...extra },
    retryDelta: 0,
    status,
  }
}

// --- Deterministic Calendar Date and IANA Time Zone Helpers (zero external dependencies) ---

const formatterCache = new Map()

function isValidIanaTimeZone(timeZone) {
  if (
    typeof timeZone !== 'string' ||
    timeZone.trim() === '' ||
    timeZone.toLowerCase() === 'local'
  ) {
    return false
  }
  try {
    return Boolean(new Intl.DateTimeFormat('en-CA', { timeZone }))
  } catch {
    return false
  }
}

function getZoneFormatter(timeZone) {
  let formatter = formatterCache.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      minute: '2-digit',
      month: '2-digit',
      second: '2-digit',
      timeZone,
      year: 'numeric',
    })
    formatterCache.set(timeZone, formatter)
  }
  return formatter
}

function parseCalendarDate(isoDate) {
  if (typeof isoDate !== 'string') return null
  const match = ISO_DATE_RE.exec(isoDate)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null
  }
  return { day, month, year }
}

function formatUtcDateParts(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function addCalendarDays(isoDate, deltaDays) {
  const parts = parseCalendarDate(isoDate)
  assert.ok(parts, `Invalid calendar date: ${isoDate}`)
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays))
  return formatUtcDateParts(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  )
}

function getDayOfWeek(isoDate) {
  const parts = parseCalendarDate(isoDate)
  assert.ok(parts, `Invalid calendar date: ${isoDate}`)
  return DAY_NAMES[new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()]
}

function utcToWallParts(utcMs, timeZone) {
  const parts = getZoneFormatter(timeZone).formatToParts(new Date(utcMs))
  const out = {}
  for (const part of parts) {
    if (part.type !== 'literal') out[part.type] = Number(part.value)
  }
  return out
}

function wallAsUtcMs(utcMs, timeZone) {
  const p = utcToWallParts(utcMs, timeZone)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
}

function offsetMsAt(utcMs, timeZone) {
  return wallAsUtcMs(utcMs, timeZone) - utcMs
}

function getLocalDateInTimeZone(utcMs, timeZone) {
  const p = utcToWallParts(utcMs, timeZone)
  return formatUtcDateParts(p.year, p.month, p.day)
}

function localWallToUtcMs(isoDate, hour, minute, second, timeZone) {
  const parts = parseCalendarDate(isoDate)
  assert.ok(parts, `Invalid calendar date: ${isoDate}`)
  const target = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute, second)
  const candidateOffsets = new Set([
    offsetMsAt(target - 12 * 3_600_000, timeZone),
    offsetMsAt(target, timeZone),
    offsetMsAt(target + 12 * 3_600_000, timeZone),
  ])
  const exactMatches = []
  for (const off of candidateOffsets) {
    const candidate = target - off
    if (wallAsUtcMs(candidate, timeZone) === target) exactMatches.push(candidate)
  }
  if (exactMatches.length > 0) {
    exactMatches.sort((left, right) => left - right)
    return exactMatches[0]
  }
  // Spring-forward gap: advance explicitly using pre-transition offset (Go must disambiguate explicitly, not rely on time.Date).
  const preOffset = offsetMsAt(target - 12 * 3_600_000, timeZone)
  return target - preOffset
}

function localMinutesToUtcMs(isoDate, totalMinutes, timeZone) {
  if (totalMinutes === 24 * 60) {
    return localWallToUtcMs(addCalendarDays(isoDate, 1), 0, 0, 0, timeZone)
  }
  const hour = Math.floor(totalMinutes / 60)
  const minute = totalMinutes % 60
  return localWallToUtcMs(isoDate, hour, minute, 0, timeZone)
}

function parseTimeToMinutes(timeStr, allow24Hour) {
  if (allow24Hour && timeStr === '24:00') return 24 * 60
  const match = TIME_RE.exec(timeStr)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return null
  return hour * 60 + minute
}

// --- Working Hours, Exceptions, and Interval Projection ---

function validateWorkingHours(workingHours) {
  if (!Array.isArray(workingHours) || workingHours.length === 0) return false
  const byDay = new Map()
  for (const period of workingHours) {
    if (!DAY_NAMES.includes(period.dayOfWeek)) return false
    const startMin = parseTimeToMinutes(period.startTime, false)
    const endMin = parseTimeToMinutes(period.endTime, true)
    if (startMin === null || endMin === null || endMin <= startMin) return false
    const list = byDay.get(period.dayOfWeek) ?? []
    list.push({ endMin, startMin })
    byDay.set(period.dayOfWeek, list)
  }
  for (const list of byDay.values()) {
    list.sort((left, right) => left.startMin - right.startMin)
    for (let index = 1; index < list.length; index += 1) {
      if (list[index].startMin < list[index - 1].endMin) return false
    }
  }
  return true
}

function parseIntervalToEpoch(interval, timeZone) {
  if (interval.kind === 'all_day') {
    if (!parseCalendarDate(interval.startDate) || !parseCalendarDate(interval.endDate)) {
      return null
    }
    if (interval.endDate < interval.startDate) return null
    return {
      endMs: localWallToUtcMs(addCalendarDays(interval.endDate, 1), 0, 0, 0, timeZone),
      startMs: localWallToUtcMs(interval.startDate, 0, 0, 0, timeZone),
    }
  }
  const startMs = Date.parse(interval.startsAt)
  const endMs = Date.parse(interval.endsAt)
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return null
  return { endMs, startMs }
}

function mergeEpochIntervals(intervals) {
  if (intervals.length === 0) return []
  const sorted = [...intervals].sort((left, right) => left.startMs - right.startMs)
  const merged = [{ ...sorted[0] }]
  for (let index = 1; index < sorted.length; index += 1) {
    const current = sorted[index]
    const last = merged[merged.length - 1]
    if (current.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, current.endMs)
    } else {
      merged.push({ ...current })
    }
  }
  return merged
}

function remainingUnblockedMs(baseInterval, mergedBlockers) {
  let remaining = baseInterval.endMs - baseInterval.startMs
  if (remaining <= 0) return 0
  for (const block of mergedBlockers) {
    if (block.endMs <= baseInterval.startMs) continue
    if (block.startMs >= baseInterval.endMs) break
    const overlapStart = Math.max(baseInterval.startMs, block.startMs)
    const overlapEnd = Math.min(baseInterval.endMs, block.endMs)
    if (overlapEnd > overlapStart) remaining -= overlapEnd - overlapStart
  }
  return Math.max(0, remaining)
}

function projectIntervalToLocalDates(interval, timeZone, outSet) {
  if (interval.kind === 'all_day') {
    let cursor = interval.startDate
    while (cursor <= interval.endDate) {
      outSet.add(cursor)
      cursor = addCalendarDays(cursor, 1)
    }
    return
  }
  const startMs = Date.parse(interval.startsAt)
  const endMs = Date.parse(interval.endsAt)
  const firstDate = getLocalDateInTimeZone(startMs, timeZone)
  const endLocalDate = getLocalDateInTimeZone(endMs, timeZone)
  const endMidnightMs = localWallToUtcMs(endLocalDate, 0, 0, 0, timeZone)
  const lastDate = endMs === endMidnightMs ? addCalendarDays(endLocalDate, -1) : endLocalDate
  let cursor = firstDate
  while (cursor <= lastDate) {
    outSet.add(cursor)
    cursor = addCalendarDays(cursor, 1)
  }
}

function createDayClassifier(basis, mergedExceptionIntervals) {
  const cache = new Map()
  return isoDate => {
    const cached = cache.get(isoDate)
    if (cached) return cached
    const dayOfWeek = getDayOfWeek(isoDate)
    const periods = basis.workingHours.filter(period => period.dayOfWeek === dayOfWeek)
    if (periods.length === 0) {
      cache.set(isoDate, 'non_working_day')
      return 'non_working_day'
    }
    let scheduledMs = 0
    let availableMs = 0
    for (const period of periods) {
      const startMin = parseTimeToMinutes(period.startTime, false)
      const endMin = parseTimeToMinutes(period.endTime, true)
      const startMs = localMinutesToUtcMs(isoDate, startMin, basis.timeZone)
      const endMs = localMinutesToUtcMs(isoDate, endMin, basis.timeZone)
      if (endMs <= startMs) continue
      scheduledMs += endMs - startMs
      availableMs += remainingUnblockedMs({ endMs, startMs }, mergedExceptionIntervals)
    }
    const state =
      scheduledMs === 0 || availableMs === 0
        ? 'non_working_day'
        : availableMs < scheduledMs
          ? 'partial_working_day'
          : 'full_working_day'
    cache.set(isoDate, state)
    return state
  }
}

function projectTurnaround(startDate, turnaroundWorkingDays, classifyDay) {
  let cursor = startDate
  let counted = 0
  let firstWorkingDate = null
  let startDateCountedAsDayOne = false
  const partialWorkingDates = []
  const skippedUnavailableDates = []

  for (let scanned = 0; scanned < MAX_TURNAROUND_SCAN_DAYS; scanned += 1) {
    const state = classifyDay(cursor)
    if (state === 'non_working_day') {
      skippedUnavailableDates.push(cursor)
    } else {
      if (counted === 0) {
        firstWorkingDate = cursor
        startDateCountedAsDayOne = cursor === startDate
      }
      if (state === 'partial_working_day') {
        partialWorkingDates.push(cursor)
      }
      counted += 1
      if (counted === turnaroundWorkingDays) {
        return {
          countedWorkingDays: counted,
          firstWorkingDate,
          partialWorkingDates,
          partialWorkingDaysCount: partialWorkingDates.length,
          projectedDeliveryDate: cursor,
          skippedUnavailableDates,
          startDateCountedAsDayOne,
        }
      }
    }
    cursor = addCalendarDays(cursor, 1)
  }
  return null
}

function addDatesToCounter(dateSet, map) {
  for (const date of dateSet) {
    map.set(date, (map.get(date) ?? 0) + 1)
  }
}

function collectProjectDates(item, { commissionId, projectionOrigin, timeZone }) {
  if (item.status === 'Completed') return null
  if (projectionOrigin === 'agreed_start' && item.commissionId === commissionId) return null
  const dateSet = new Set()
  if (Array.isArray(item.workSchedule) && item.workSchedule.length > 0) {
    for (const period of item.workSchedule) {
      projectIntervalToLocalDates(period, timeZone, dateSet)
    }
    return dateSet
  }
  if (!item.agreementDates) return null
  projectIntervalToLocalDates(
    {
      endDate: item.agreementDates.deliveryDate,
      kind: 'all_day',
      startDate: item.agreementDates.startDate,
    },
    timeZone,
    dateSet,
  )
  return dateSet
}

function collectHoldDates(
  item,
  { activeProjectCommissionIds, commissionId, convertedHoldIds, evaluatedAtMs, timeZone },
) {
  if (item.status !== 'Active') return null
  if (Date.parse(item.expiresAt) <= evaluatedAtMs) return null
  if (item.commissionId === commissionId) return null
  if (convertedHoldIds.has(item.itemId)) return null
  if (activeProjectCommissionIds.has(item.commissionId)) return null
  const dateSet = new Set()
  projectIntervalToLocalDates(
    { endDate: item.deliveryDate, kind: 'all_day', startDate: item.startDate },
    timeZone,
    dateSet,
  )
  return dateSet
}

function collectExternalDates(item, timeZone) {
  const dateSet = new Set()
  for (const period of item.periods) {
    projectIntervalToLocalDates(period, timeZone, dateSet)
  }
  return dateSet
}

function unionDatesByIdentity(datesById, itemId, dateSet) {
  let combined = datesById.get(itemId)
  if (!combined) {
    combined = new Set()
    datesById.set(itemId, combined)
  }
  for (const date of dateSet) {
    combined.add(date)
  }
}

function indexWorkloadItem(item, ctx, datesByKind) {
  if (item.itemKind === 'reminder') return
  if (ctx.replacingItemId && item.itemId === ctx.replacingItemId) return
  if (item.itemKind === 'project') {
    const dates = collectProjectDates(item, ctx)
    if (dates) unionDatesByIdentity(datesByKind.projectsById, item.itemId, dates)
    return
  }
  if (item.itemKind === 'hold') {
    const dates = collectHoldDates(item, ctx)
    if (dates) unionDatesByIdentity(datesByKind.holdsById, item.itemId, dates)
    return
  }
  if (item.itemKind === 'external_work') {
    unionDatesByIdentity(
      datesByKind.externalById,
      item.itemId,
      collectExternalDates(item, ctx.timeZone),
    )
  }
}

function buildEffectiveWorkloadIndex({ basis, commissionId, projectionOrigin, replacingItemId }) {
  const convertedHoldIds = new Set()
  const activeProjectCommissionIds = new Set()
  for (const item of basis.workloadItems) {
    if (item.itemKind !== 'project') continue
    if (item.convertedFromHoldId) convertedHoldIds.add(item.convertedFromHoldId)
    if (item.status !== 'Completed') activeProjectCommissionIds.add(item.commissionId)
  }

  const datesByKind = {
    externalById: new Map(),
    holdsById: new Map(),
    projectsById: new Map(),
  }
  const ctx = {
    activeProjectCommissionIds,
    commissionId,
    convertedHoldIds,
    evaluatedAtMs: Date.parse(basis.evaluatedAt),
    projectionOrigin,
    replacingItemId,
    timeZone: basis.timeZone,
  }
  for (const item of basis.workloadItems) {
    indexWorkloadItem(item, ctx, datesByKind)
  }

  const counters = {
    externalByDate: new Map(),
    holdsByDate: new Map(),
    projectsByDate: new Map(),
  }
  for (const dates of datesByKind.projectsById.values()) {
    addDatesToCounter(dates, counters.projectsByDate)
  }
  for (const dates of datesByKind.holdsById.values()) {
    addDatesToCounter(dates, counters.holdsByDate)
  }
  for (const dates of datesByKind.externalById.values()) {
    addDatesToCounter(dates, counters.externalByDate)
  }
  return counters
}

function evaluateRangeCapacity(startDate, endDate, workloadIndex, softLimit, classifyDay) {
  const dailyBreakdown = []
  let peakCount = 1
  let cursor = startDate
  while (cursor <= endDate) {
    const activeProjectCount = workloadIndex.projectsByDate.get(cursor) ?? 0
    const validHoldCount = workloadIndex.holdsByDate.get(cursor) ?? 0
    const externalWorkCount = workloadIndex.externalByDate.get(cursor) ?? 0
    const totalCount = 1 + activeProjectCount + validHoldCount + externalWorkCount
    if (totalCount > peakCount) peakCount = totalCount
    dailyBreakdown.push({
      activeProjectCount,
      date: cursor,
      exceedsSoftLimit: softLimit !== null && totalCount > softLimit,
      externalWorkCount,
      proposedWorkCount: 1,
      totalCount,
      validHoldCount,
      workingDayState: classifyDay(cursor),
    })
    cursor = addCalendarDays(cursor, 1)
  }
  const busiestDates = dailyBreakdown
    .filter(entry => entry.totalCount === peakCount)
    .map(entry => entry.date)
  const warningsEnabled = softLimit !== null
  const exceedsSoftLimit = warningsEnabled && peakCount > softLimit
  const riskState = !warningsEnabled
    ? 'warnings_disabled'
    : exceedsSoftLimit
      ? 'over_capacity'
      : 'within_capacity'

  return {
    busiestDates,
    confirmationRequired: exceedsSoftLimit,
    dailyBreakdown,
    exceedsSoftLimit,
    peakCount,
    riskState,
    softLimit,
    warningsEnabled,
  }
}

function evaluateAlternativeCandidate(
  cursor,
  {
    classifyDay,
    clientPreferredDeadline,
    estimatedTurnaroundWorkingDays,
    evaluatedRange,
    softLimit,
    workloadIndex,
  },
) {
  if (classifyDay(cursor) === 'non_working_day') return null
  const candidateProjection = projectTurnaround(cursor, estimatedTurnaroundWorkingDays, classifyDay)
  if (!candidateProjection) return null
  const isSameWindow =
    cursor === evaluatedRange.startDate &&
    candidateProjection.projectedDeliveryDate === evaluatedRange.endDate
  if (isSameWindow) return null

  const candidateCapacity = evaluateRangeCapacity(
    cursor,
    candidateProjection.projectedDeliveryDate,
    workloadIndex,
    softLimit,
    classifyDay,
  )
  if (candidateCapacity.peakCount > softLimit) return null

  const alt = {
    busiestDates: candidateCapacity.busiestDates,
    deliveryDate: candidateProjection.projectedDeliveryDate,
    partialWorkingDates: candidateProjection.partialWorkingDates,
    partialWorkingDaysCount: candidateProjection.partialWorkingDaysCount,
    peakCount: candidateCapacity.peakCount,
    startDate: cursor,
  }
  if (clientPreferredDeadline !== undefined) {
    alt.meetsPreferredDeadline =
      candidateProjection.projectedDeliveryDate <= clientPreferredDeadline
  }
  return alt
}

function searchAlternatives({
  basis,
  capacity,
  classifyDay,
  clientPreferredDeadline,
  estimatedTurnaroundWorkingDays,
  evaluatedRange,
  workloadIndex,
}) {
  const evaluatedLocalDate = getLocalDateInTimeZone(Date.parse(basis.evaluatedAt), basis.timeZone)
  const searchWindowStartDate =
    evaluatedLocalDate > evaluatedRange.startDate ? evaluatedLocalDate : evaluatedRange.startDate
  const searchWindowEndDate = addCalendarDays(
    searchWindowStartDate,
    ALTERNATIVE_SEARCH_CALENDAR_DAYS - 1,
  )

  if (capacity.riskState !== 'over_capacity') {
    return {
      items: [],
      maxAlternatives: MAX_ALTERNATIVES,
      outcome: 'not_required',
      searchWindowCalendarDays: ALTERNATIVE_SEARCH_CALENDAR_DAYS,
      searchWindowEndDate,
      searchWindowStartDate,
    }
  }

  const items = []
  const ctx = {
    classifyDay,
    clientPreferredDeadline,
    estimatedTurnaroundWorkingDays,
    evaluatedRange,
    softLimit: capacity.softLimit,
    workloadIndex,
  }
  let cursor = searchWindowStartDate
  while (cursor <= searchWindowEndDate && items.length < MAX_ALTERNATIVES) {
    const candidate = evaluateAlternativeCandidate(cursor, ctx)
    if (candidate) items.push(candidate)
    cursor = addCalendarDays(cursor, 1)
  }

  return {
    items,
    maxAlternatives: MAX_ALTERNATIVES,
    outcome: items.length > 0 ? 'alternatives_found' : 'no_feasible_alternative_in_window',
    searchWindowCalendarDays: ALTERNATIVE_SEARCH_CALENDAR_DAYS,
    searchWindowEndDate,
    searchWindowStartDate,
  }
}

function buildDeadlineAssessment({
  clientPreferredDeadline,
  earliestFeasibleDeliveryDate,
  projectedDeliveryDate,
  proposedDeliveryDate,
}) {
  const conflicts = []
  if (clientPreferredDeadline !== undefined && projectedDeliveryDate > clientPreferredDeadline) {
    conflicts.push('projected_delivery_after_preferred_deadline')
  }
  if (
    clientPreferredDeadline !== undefined &&
    proposedDeliveryDate !== undefined &&
    proposedDeliveryDate > clientPreferredDeadline
  ) {
    conflicts.push('proposed_delivery_after_preferred_deadline')
  }
  if (proposedDeliveryDate !== undefined && proposedDeliveryDate < projectedDeliveryDate) {
    conflicts.push('proposed_delivery_before_projected_delivery')
  }
  if (
    clientPreferredDeadline !== undefined &&
    (earliestFeasibleDeliveryDate === null ||
      earliestFeasibleDeliveryDate > clientPreferredDeadline)
  ) {
    conflicts.push('earliest_feasible_after_preferred_deadline')
  }

  const assessment = {
    conflicts,
    hasDeadlineConflict: conflicts.length > 0,
  }
  if (clientPreferredDeadline !== undefined) {
    assessment.preferredDeadlineMetByProjectedDelivery =
      projectedDeliveryDate <= clientPreferredDeadline
  }
  if (clientPreferredDeadline !== undefined && proposedDeliveryDate !== undefined) {
    assessment.preferredDeadlineMetByProposedDelivery =
      proposedDeliveryDate <= clientPreferredDeadline
  }
  return assessment
}

function resolveWorkspaceBasis(rawBasis) {
  const basis = structuredClone(rawBasis)
  if (basis.workingHoursPreset) {
    basis.workingHours = structuredClone(conformance.workingHoursPresets[basis.workingHoursPreset])
    delete basis.workingHoursPreset
  }
  return basis
}

function findAuthorizedQuoteSnapshot(quoteRef, workspaceId, commissionId) {
  const snapshot = Object.values(conformance.quoteSnapshots).find(
    entry => entry.calculationId === quoteRef.id,
  )
  if (!snapshot || snapshot.workspaceId !== workspaceId || snapshot.commissionId !== commissionId) {
    return null
  }
  return snapshot
}

function validateSchedulePreconditions({
  basis,
  callerSeam = 'authorized_web',
  commissionContext,
  request,
}) {
  let authorizedQuoteSnapshot = null
  if (request.quoteRef) {
    authorizedQuoteSnapshot = findAuthorizedQuoteSnapshot(
      request.quoteRef,
      basis.workspaceId,
      commissionContext.commissionId,
    )
    if (!authorizedQuoteSnapshot) {
      return {
        error:
          callerSeam === 'internal_worker'
            ? problemResult(403, 'schedule_access_denied')
            : problemResult(404, 'not_found'),
      }
    }
  }
  if (!isValidIanaTimeZone(basis.timeZone))
    return { error: problemResult(422, 'invalid_time_zone') }
  if (!validateWorkingHours(basis.workingHours)) {
    return { error: problemResult(422, 'invalid_working_hours') }
  }
  const exceptionIntervals = []
  for (const ex of basis.calendarExceptions) {
    const parsed = parseIntervalToEpoch(ex, basis.timeZone)
    if (!parsed) return { error: problemResult(422, 'invalid_calendar_exception') }
    exceptionIntervals.push(parsed)
  }
  if (
    authorizedQuoteSnapshot &&
    authorizedQuoteSnapshot.estimatedTurnaroundWorkingDays !==
      request.estimatedTurnaroundWorkingDays
  ) {
    return { error: problemResult(422, 'quote_calculation_mismatch') }
  }
  if (
    request.draftRevision !== undefined &&
    commissionContext.liveDraftRevision !== undefined &&
    request.draftRevision !== commissionContext.liveDraftRevision
  ) {
    return { error: problemResult(409, 'draft_revision_mismatch') }
  }
  return { mergedExceptions: mergeEpochIntervals(exceptionIntervals) }
}

function resolveProjectionOrigin({ commissionContext, request }) {
  if (request.projectionOrigin === 'agreed_start') {
    if (!commissionContext.agreementDates) {
      return { error: problemResult(409, 'commission_not_schedulable') }
    }
    const { deliveryDate, startDate } = commissionContext.agreementDates
    return {
      projectionStartDate: startDate,
      proposedDatesFields: {},
      proposedDeliveryDateForDeadlines: undefined,
      resolveEvaluatedRange: () => ({ endDate: deliveryDate, startDate }),
    }
  }
  if (!parseCalendarDate(request.proposedStartDate)) {
    return { error: problemResult(422, 'invalid_date_range') }
  }
  if (
    request.proposedDeliveryDate !== undefined &&
    (!parseCalendarDate(request.proposedDeliveryDate) ||
      request.proposedDeliveryDate < request.proposedStartDate)
  ) {
    return { error: problemResult(422, 'invalid_date_range') }
  }
  const proposedDatesFields = { proposedStartDate: request.proposedStartDate }
  if (request.proposedDeliveryDate !== undefined) {
    proposedDatesFields.proposedDeliveryDate = request.proposedDeliveryDate
  }
  return {
    projectionStartDate: request.proposedStartDate,
    proposedDatesFields,
    proposedDeliveryDateForDeadlines: request.proposedDeliveryDate,
    resolveEvaluatedRange: projectedDeliveryDate => ({
      endDate: request.proposedDeliveryDate ?? projectedDeliveryDate,
      startDate: request.proposedStartDate,
    }),
  }
}

function buildDistinctDates({
  commissionContext,
  earliestFeasibleDeliveryDate,
  evaluatedRange,
  origin,
  projectedDeliveryDate,
}) {
  const dates = {
    earliestFeasibleDeliveryDate,
    evaluatedRange,
    projectedDeliveryDate,
    ...origin.proposedDatesFields,
  }
  if (commissionContext.clientPreferredDeadline !== undefined) {
    dates.clientPreferredDeadline = commissionContext.clientPreferredDeadline
  }
  if (commissionContext.agreementDates !== undefined) {
    dates.agreementDates = structuredClone(commissionContext.agreementDates)
  }
  return dates
}

function createSnapshotStore() {
  const records = new Map()
  return {
    get({ calculationId, commissionId, workspaceId }) {
      const entry = records.get(calculationId)
      if (!entry || entry.workspaceId !== workspaceId || entry.commissionId !== commissionId) {
        return problemResult(404, 'not_found')
      }
      return { ok: true, result: structuredClone(entry.snapshot), status: 200 }
    },
    put({ calculationId, commissionId, snapshot, workspaceId }) {
      const existing = records.get(calculationId)
      if (existing) {
        assert.ok(
          existing.workspaceId === workspaceId &&
            existing.commissionId === commissionId &&
            isDeepStrictEqual(existing.snapshot, snapshot),
          `Calculation ${calculationId} already stored with different scope or content`,
        )
        return
      }
      records.set(calculationId, {
        commissionId,
        snapshot: structuredClone(snapshot),
        workspaceId,
      })
    },
  }
}

// Single deterministic reference scheduling evaluator implementing Issue #128.
function evaluateSchedule({
  basis: rawBasis,
  calculationId,
  callerSeam = 'authorized_web',
  commissionContext,
  request,
  snapshotStore,
}) {
  const basis = resolveWorkspaceBasis(rawBasis)
  const pre = validateSchedulePreconditions({
    basis,
    callerSeam,
    commissionContext,
    request,
  })
  if (pre.error) return pre.error

  const origin = resolveProjectionOrigin({ commissionContext, request })
  if (origin.error) return origin.error

  const classifyDay = createDayClassifier(basis, pre.mergedExceptions)
  const projected = projectTurnaround(
    origin.projectionStartDate,
    request.estimatedTurnaroundWorkingDays,
    classifyDay,
  )
  if (!projected) return problemResult(422, 'turnaround_projection_exceeded')

  const evaluatedRange = origin.resolveEvaluatedRange(projected.projectedDeliveryDate)

  const workloadIndex = buildEffectiveWorkloadIndex({
    basis,
    commissionId: commissionContext.commissionId,
    projectionOrigin: request.projectionOrigin,
    replacingItemId: request.replacingItemId,
  })
  const capacity = evaluateRangeCapacity(
    evaluatedRange.startDate,
    evaluatedRange.endDate,
    workloadIndex,
    basis.capacitySoftLimit,
    classifyDay,
  )
  const alternatives = searchAlternatives({
    basis,
    capacity,
    classifyDay,
    clientPreferredDeadline: commissionContext.clientPreferredDeadline,
    estimatedTurnaroundWorkingDays: request.estimatedTurnaroundWorkingDays,
    evaluatedRange,
    workloadIndex,
  })
  const earliestFeasibleDeliveryDate = !capacity.exceedsSoftLimit
    ? projected.projectedDeliveryDate
    : alternatives.outcome === 'alternatives_found'
      ? alternatives.items[0].deliveryDate
      : null

  const dates = buildDistinctDates({
    commissionContext,
    earliestFeasibleDeliveryDate,
    evaluatedRange,
    origin,
    projectedDeliveryDate: projected.projectedDeliveryDate,
  })
  const deadlineAssessment = buildDeadlineAssessment({
    clientPreferredDeadline: commissionContext.clientPreferredDeadline,
    earliestFeasibleDeliveryDate,
    projectedDeliveryDate: projected.projectedDeliveryDate,
    proposedDeliveryDate: origin.proposedDeliveryDateForDeadlines,
  })

  const result = {
    alternatives,
    calculationId,
    capacity,
    commissionId: commissionContext.commissionId,
    commitment: 'schedule_evaluation_only',
    dates,
    deadlineAssessment,
    evaluatedAt: basis.evaluatedAt,
    holdMutated: false,
    path: 'authorized_schedule',
    projectMutated: false,
    proposalMutated: false,
    redactedForCommissionOnly: true,
    scheduleRef: { id: calculationId, kind: 'ScheduleCalculation' },
    schedulingPolicy: structuredClone(conformance.policy),
    snapshotImmutable: true,
    timeZone: basis.timeZone,
    turnaround: {
      countedWorkingDays: projected.countedWorkingDays,
      estimatedTurnaroundWorkingDays: request.estimatedTurnaroundWorkingDays,
      firstWorkingDate: projected.firstWorkingDate,
      partialWorkingDates: projected.partialWorkingDates,
      partialWorkingDaysCount: projected.partialWorkingDaysCount,
      projectedDeliveryDate: projected.projectedDeliveryDate,
      projectionOrigin: request.projectionOrigin,
      projectionStartDate: origin.projectionStartDate,
      skippedUnavailableDates: projected.skippedUnavailableDates,
      startDateCountedAsDayOne: projected.startDateCountedAsDayOne,
    },
  }
  if (request.draftRevision !== undefined) result.draftRevision = request.draftRevision
  if (request.quoteRef !== undefined) result.quoteRef = structuredClone(request.quoteRef)

  if (snapshotStore) {
    snapshotStore.put({
      calculationId,
      commissionId: commissionContext.commissionId,
      snapshot: result,
      workspaceId: basis.workspaceId,
    })
  }

  return { ok: true, result, status: 200 }
}

function buildSendConfirmationEvidence(
  draftRevision,
  proposedStartDate,
  proposedDeliveryDate,
  capacity,
) {
  return {
    busiestDates: structuredClone(capacity.busiestDates),
    draftRevision,
    peakCount: capacity.peakCount,
    proposedDeliveryDate,
    proposedStartDate,
    riskState: capacity.riskState,
    softLimit: capacity.softLimit,
  }
}

function diffConfirmationEvidence(supplied, currentEvidence) {
  const reasons = []
  if (supplied.draftRevision !== currentEvidence.draftRevision) {
    reasons.push('draft_revision_changed')
  }
  if (
    supplied.proposedStartDate !== currentEvidence.proposedStartDate ||
    supplied.proposedDeliveryDate !== currentEvidence.proposedDeliveryDate
  ) {
    reasons.push('proposed_dates_changed')
  }
  if (supplied.peakCount !== currentEvidence.peakCount) reasons.push('peak_count_changed')
  if (!isDeepStrictEqual(supplied.busiestDates, currentEvidence.busiestDates)) {
    reasons.push('busiest_dates_changed')
  }
  if (supplied.softLimit !== currentEvidence.softLimit) reasons.push('soft_limit_changed')
  if (supplied.riskState !== currentEvidence.riskState) reasons.push('risk_state_changed')
  return reasons
}

function makeSendCheckAllowed(calculation, currentEvidence, confirmationGate) {
  return {
    ok: true,
    status: 200,
    result: {
      calculation,
      confirmationGate,
      currentEvidence,
      holdMutated: false,
      proposalMutated: false,
      sendPermitted: true,
    },
  }
}

function evaluateProposalSendCheck({ basis, calculationId, commissionContext, request }) {
  if (commissionContext.status !== 'Open') return problemResult(409, 'commission_not_open')
  if (request.draftRevision !== commissionContext.liveDraftRevision) {
    return problemResult(409, 'stale_draft')
  }

  const calc = evaluateSchedule({
    basis,
    calculationId,
    callerSeam: 'authorized_web',
    commissionContext,
    request: {
      draftRevision: request.draftRevision,
      estimatedTurnaroundWorkingDays: request.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedDeliveryDate: request.proposedDeliveryDate,
      proposedStartDate: request.proposedStartDate,
      ...(request.quoteRef ? { quoteRef: request.quoteRef } : {}),
    },
  })
  if (!calc.ok) return calc

  const currentEvidence = buildSendConfirmationEvidence(
    request.draftRevision,
    request.proposedStartDate,
    request.proposedDeliveryDate,
    calc.result.capacity,
  )

  if (!request.confirmation) {
    if (calc.result.capacity.riskState === 'warnings_disabled') {
      return makeSendCheckAllowed(calc.result, currentEvidence, 'warnings_disabled')
    }
    if (calc.result.capacity.riskState === 'within_capacity') {
      return makeSendCheckAllowed(calc.result, currentEvidence, 'not_required')
    }
    return problemResult(409, 'capacity_confirmation_required', {
      calculation: calc.result,
      currentEvidence,
    })
  }

  const invalidationReasons = diffConfirmationEvidence(
    request.confirmation.evidence,
    currentEvidence,
  )
  if (invalidationReasons.length > 0) {
    return problemResult(409, 'capacity_confirmation_invalidated', {
      calculation: calc.result,
      currentEvidence,
      invalidationReasons,
    })
  }
  return makeSendCheckAllowed(calc.result, currentEvidence, 'confirmed')
}

function evaluateInternalScheduleRequest({
  auth = 'valid',
  basis,
  calculationId,
  commissionContext,
  invocation,
  persistedModeOverride,
  queueMetadataOverride,
  request,
  runActive = true,
  serviceUnavailable = false,
}) {
  if (serviceUnavailable) return problemResult(503, 'service_unavailable')
  if (auth !== 'valid') {
    return {
      ...problemResult(401, 'worker_authentication_required'),
      headers: { 'WWW-Authenticate': 'Bearer' },
    }
  }
  if (!getInternalValidator('InternalScheduleCalculationRequest')(request)) {
    return problemResult(400, 'invalid_request')
  }
  const meta = { ...invocation.queueMetadata, ...(queueMetadataOverride ?? {}) }
  const mode = persistedModeOverride ?? meta.persistedMode
  const committed = invocation.command
  const bindingMatches =
    request.commandId === committed.commandId &&
    mode === 'CommissionAgent' &&
    isDeepStrictEqual(request.input, committed.input) &&
    request.input.workspaceId === basis.workspaceId &&
    request.input.commissionId === commissionContext.commissionId
  if (!bindingMatches) return problemResult(403, 'schedule_access_denied')
  if (
    request.quoteRef !== undefined &&
    !findAuthorizedQuoteSnapshot(
      request.quoteRef,
      basis.workspaceId,
      commissionContext.commissionId,
    )
  ) {
    return problemResult(403, 'schedule_access_denied')
  }

  const envMatches =
    meta.deployment === conformance.activeEnvironment.deployment &&
    meta.fixtureGeneration === conformance.activeEnvironment.fixtureGeneration
  const draftFresh =
    commissionContext.liveDraftRevision === undefined ||
    committed.input.draftRevision === commissionContext.liveDraftRevision
  if (!runActive || !envMatches || !draftFresh) return problemResult(409, 'stale_run_input')

  const calc = evaluateSchedule({
    basis,
    calculationId,
    callerSeam: 'internal_worker',
    commissionContext,
    request: {
      draftRevision: committed.input.draftRevision,
      estimatedTurnaroundWorkingDays: request.estimatedTurnaroundWorkingDays,
      projectionOrigin: request.projectionOrigin,
      ...(request.proposedDeliveryDate !== undefined
        ? { proposedDeliveryDate: request.proposedDeliveryDate }
        : {}),
      proposedStartDate: request.proposedStartDate,
      ...(request.quoteRef !== undefined ? { quoteRef: request.quoteRef } : {}),
    },
  })
  if (!calc.ok && calc.status === 409 && calc.problem.code === 'draft_revision_mismatch') {
    return problemResult(409, 'stale_run_input')
  }
  return calc
}

function buildInternalScheduleRequest(invocation, body) {
  return {
    commandId: invocation.command.commandId,
    estimatedTurnaroundWorkingDays: body.estimatedTurnaroundWorkingDays,
    input: structuredClone(invocation.command.input),
    mode: 'CommissionAgent',
    projectionOrigin: 'proposed_start',
    ...(body.proposedDeliveryDate !== undefined
      ? { proposedDeliveryDate: body.proposedDeliveryDate }
      : {}),
    proposedStartDate: body.proposedStartDate,
    ...(body.quoteRef !== undefined ? { quoteRef: structuredClone(body.quoteRef) } : {}),
    schemaVersion: 2,
  }
}

// ===========================================================================
// TESTS
// ===========================================================================

test('OpenAPI v2 publishes authorized scheduling operations with no-store headers and session security', () => {
  const calc = findOperationById(v2Bundle, 'calculateCommissionSchedule')
  const getSnap = findOperationById(v2Bundle, 'getCommissionScheduleCalculation')
  const sendCheck = findOperationById(v2Bundle, 'checkProposalSendCapacity')

  assert.equal(calc.method, 'post')
  assert.equal(calc.routePath, '/workspace/commissions/{commissionId}/schedule-calculations')
  assert.equal(getSnap.method, 'get')
  assert.equal(
    getSnap.routePath,
    '/workspace/commissions/{commissionId}/schedule-calculations/{calculationId}',
  )
  assert.equal(sendCheck.method, 'post')
  assert.equal(sendCheck.routePath, '/workspace/commissions/{commissionId}/proposals/send-check')

  assertNoStoreHeaders(v2Bundle, calc.operation, 'calculateCommissionSchedule')
  assertNoStoreHeaders(v2Bundle, getSnap.operation, 'getCommissionScheduleCalculation')
  assertNoStoreHeaders(v2Bundle, sendCheck.operation, 'checkProposalSendCapacity')

  assert.deepEqual(calc.operation.security, [{ accountSession: [] }])
  assert.deepEqual(getSnap.operation.security, [{ accountSession: [] }])
  assert.deepEqual(sendCheck.operation.security, [{ accountSession: [] }])
})

test('Integrated Case 1: peak vs range overlap across Web, ADR 0006 worker, Hold addition, confirmation gating, invalidation, and Hold recovery', () => {
  const scenario = conformance.peakVsRangeOverlap
  const invocation = conformance.invocations.activeCommissionRun
  const baseBasis = resolveWorkspaceBasis(scenario.baseWorkspace)
  assertValidV2('SchedulingWorkspaceBasis', baseBasis, 'Case 1 base workspace basis')
  assertValidV2(
    'AuthorizedScheduleCalculationRequest',
    scenario.authorizedRequest,
    'Case 1 authorized request',
  )

  // Step 1A: 3 sequential Projects + 1 spanning proposed Commission at soft limit 2 -> peak 2, no overload
  const webSeq = evaluateSchedule({
    basis: baseBasis,
    calculationId: conformance.ids.scheduleCalculationIdBase,
    commissionContext: scenario.commissionContext,
    request: scenario.authorizedRequest,
  })
  assert.equal(webSeq.ok, true)
  assertValidV2('AuthorizedScheduleCalculationResult', webSeq.result, 'Case 1A Web result')

  const internalReq = buildInternalScheduleRequest(invocation, scenario.authorizedRequest)
  assertValidInternal('InternalScheduleCalculationRequest', internalReq, 'Case 1A internal request')
  const workerSeq = evaluateInternalScheduleRequest({
    basis: baseBasis,
    calculationId: conformance.ids.scheduleCalculationIdBase,
    commissionContext: scenario.commissionContext,
    invocation,
    request: internalReq,
  })
  assert.equal(workerSeq.ok, true)
  assertValidV2('AuthorizedScheduleCalculationResult', workerSeq.result, 'Case 1A worker result')
  assert.deepEqual(workerSeq.result, webSeq.result)

  const expSeq = scenario.expectedSequentialOnly
  assert.equal(webSeq.result.turnaround.startDateCountedAsDayOne, expSeq.startDateCountedAsDayOne)
  assert.equal(webSeq.result.turnaround.estimatedTurnaroundWorkingDays, 10)
  assert.equal(webSeq.result.dates.projectedDeliveryDate, expSeq.projectedDeliveryDate)
  assert.equal(
    webSeq.result.dates.earliestFeasibleDeliveryDate,
    expSeq.earliestFeasibleDeliveryDate,
  )
  assert.equal(webSeq.result.capacity.peakCount, expSeq.peakCount)
  assert.equal(webSeq.result.capacity.busiestDates.length, expSeq.busiestDatesCount)
  assert.equal(webSeq.result.capacity.exceedsSoftLimit, expSeq.exceedsSoftLimit)
  assert.equal(webSeq.result.capacity.riskState, expSeq.riskState)
  assert.equal(webSeq.result.capacity.confirmationRequired, expSeq.confirmationRequired)
  assert.equal(webSeq.result.alternatives.outcome, expSeq.alternativesOutcome)
  assert.equal(webSeq.result.proposalMutated, false)
  assert.equal(webSeq.result.holdMutated, false)
  assert.equal(webSeq.result.projectMutated, false)

  // Send-check succeeds without confirmation at peak 2 === soft limit 2
  const sendCheckSeqReq = {
    draftRevision: 2,
    estimatedTurnaroundWorkingDays: 10,
    proposedDeliveryDate: '2027-01-15',
    proposedStartDate: '2027-01-04',
    quoteRef: scenario.authorizedRequest.quoteRef,
  }
  assertValidV2('ProposalSendCapacityCheckRequest', sendCheckSeqReq, 'Case 1A send-check request')
  const sendCheckSeq = evaluateProposalSendCheck({
    basis: baseBasis,
    calculationId: conformance.ids.scheduleCalculationIdBase,
    commissionContext: scenario.commissionContext,
    request: sendCheckSeqReq,
  })
  assert.equal(sendCheckSeq.ok, true)
  assertValidV2('ProposalSendCapacityCheckResult', sendCheckSeq.result, 'Case 1A send-check result')
  assert.equal(sendCheckSeq.result.sendPermitted, true)
  assert.equal(sendCheckSeq.result.confirmationGate, 'not_required')

  // Step 1B: Add 1 valid Hold on 2027-01-07..2027-01-08 -> peak 3 on both Web and worker seams
  const withHoldBasis = structuredClone(baseBasis)
  withHoldBasis.workloadItems.push(structuredClone(scenario.validHoldItem))
  assertValidV2('SchedulingWorkspaceBasis', withHoldBasis, 'Case 1B workspace with valid Hold')

  const webHold = evaluateSchedule({
    basis: withHoldBasis,
    calculationId: conformance.ids.scheduleCalculationIdHold,
    commissionContext: scenario.commissionContext,
    request: scenario.authorizedRequest,
  })
  const workerHold = evaluateInternalScheduleRequest({
    basis: withHoldBasis,
    calculationId: conformance.ids.scheduleCalculationIdHold,
    commissionContext: scenario.commissionContext,
    invocation,
    request: internalReq,
  })
  assert.equal(webHold.ok, true)
  assert.equal(workerHold.ok, true)
  assert.deepEqual(workerHold.result, webHold.result)
  assertValidV2('AuthorizedScheduleCalculationResult', webHold.result, 'Case 1B result')

  const expHold = scenario.expectedWithValidHold
  assert.equal(webHold.result.capacity.peakCount, expHold.peakCount)
  assert.deepEqual(webHold.result.capacity.busiestDates, expHold.busiestDates)
  assert.equal(webHold.result.capacity.exceedsSoftLimit, true)
  assert.equal(webHold.result.capacity.riskState, 'over_capacity')
  assert.equal(webHold.result.capacity.confirmationRequired, true)
  assert.equal(
    webHold.result.dates.earliestFeasibleDeliveryDate,
    expHold.earliestFeasibleDeliveryDate,
  )
  assert.equal(webHold.result.alternatives.outcome, 'alternatives_found')
  assert.equal(webHold.result.alternatives.searchWindowStartDate, expHold.searchWindowStartDate)
  assert.equal(webHold.result.alternatives.searchWindowEndDate, expHold.searchWindowEndDate)
  assert.deepEqual(
    webHold.result.alternatives.items.map(item => ({
      deliveryDate: item.deliveryDate,
      meetsPreferredDeadline: item.meetsPreferredDeadline,
      peakCount: item.peakCount,
      startDate: item.startDate,
    })),
    expHold.alternatives,
  )

  // Unconfirmed send-check denied with 409 capacity_confirmation_required
  const deniedNoConfirm = evaluateProposalSendCheck({
    basis: withHoldBasis,
    calculationId: conformance.ids.scheduleCalculationIdHold,
    commissionContext: scenario.commissionContext,
    request: sendCheckSeqReq,
  })
  assert.equal(deniedNoConfirm.ok, false)
  assert.equal(deniedNoConfirm.status, 409)
  assert.equal(deniedNoConfirm.problem.code, 'capacity_confirmation_required')
  assert.equal('invalidationReasons' in deniedNoConfirm.problem, false)
  assertValidV2('CapacityConfirmationProblem', deniedNoConfirm.problem, 'Case 1B 409 required')

  // Confirmed send-check with exact matching currentEvidence succeeds
  const validConfirmation = {
    confirmedOverCapacity: true,
    evidence: structuredClone(deniedNoConfirm.problem.currentEvidence),
  }
  assertValidV2('ProposalSendConfirmationSubmission', validConfirmation, 'Case 1B valid confirm')
  const confirmedSend = evaluateProposalSendCheck({
    basis: withHoldBasis,
    calculationId: conformance.ids.scheduleCalculationIdHold,
    commissionContext: scenario.commissionContext,
    request: { ...sendCheckSeqReq, confirmation: validConfirmation },
  })
  assert.equal(confirmedSend.ok, true)
  assertValidV2('ProposalSendCapacityCheckResult', confirmedSend.result, 'Case 1B confirmed result')
  assert.equal(confirmedSend.result.confirmationGate, 'confirmed')
  assert.equal(confirmedSend.result.proposalMutated, false)
  assert.equal(confirmedSend.result.holdMutated, false)

  // Step 1C: Confirmation invalidation across every bound dimension
  // 1C-1: stale_draft (request draftRevision !== liveDraftRevision)
  const staleDraft = evaluateProposalSendCheck({
    basis: withHoldBasis,
    calculationId: conformance.ids.scheduleCalculationIdHold,
    commissionContext: scenario.commissionContext,
    request: { ...sendCheckSeqReq, draftRevision: 1 },
  })
  assert.equal(staleDraft.status, 409)
  assert.equal(staleDraft.problem.code, 'stale_draft')
  assertValidV2('CapacityConfirmationProblem', staleDraft.problem, 'Case 1C stale_draft')

  // 1C-2: draft_revision_changed (live draft advanced to 3, confirmation still bound to 2)
  const revChanged = evaluateProposalSendCheck({
    basis: withHoldBasis,
    calculationId: conformance.ids.scheduleCalculationIdHold,
    commissionContext: { ...scenario.commissionContext, liveDraftRevision: 3 },
    request: { ...sendCheckSeqReq, confirmation: validConfirmation, draftRevision: 3 },
  })
  assert.equal(revChanged.status, 409)
  assert.equal(revChanged.problem.code, 'capacity_confirmation_invalidated')
  assert.deepEqual(revChanged.problem.invalidationReasons, ['draft_revision_changed'])
  assertValidV2('CapacityConfirmationProblem', revChanged.problem, 'Case 1C draft_revision_changed')

  // 1C-3: proposed_dates_changed
  const datesChanged = evaluateProposalSendCheck({
    basis: withHoldBasis,
    calculationId: conformance.ids.scheduleCalculationIdHold,
    commissionContext: scenario.commissionContext,
    request: {
      ...sendCheckSeqReq,
      confirmation: validConfirmation,
      proposedDeliveryDate: '2027-01-18',
    },
  })
  assert.equal(datesChanged.status, 409)
  assert.equal(datesChanged.problem.code, 'capacity_confirmation_invalidated')
  assert.deepEqual(datesChanged.problem.invalidationReasons, ['proposed_dates_changed'])
  assertValidV2(
    'CapacityConfirmationProblem',
    datesChanged.problem,
    'Case 1C proposed_dates_changed',
  )

  // 1C-4: peak_count_changed + busiest_dates_changed (extra external work raises Jan 8 to 4)
  const busierBasis = structuredClone(withHoldBasis)
  busierBasis.workloadItems.push(structuredClone(scenario.extraExternalWorkOnJan8))
  const riskChanged = evaluateProposalSendCheck({
    basis: busierBasis,
    calculationId: conformance.ids.scheduleCalculationIdHold,
    commissionContext: scenario.commissionContext,
    request: { ...sendCheckSeqReq, confirmation: validConfirmation },
  })
  assert.equal(riskChanged.status, 409)
  assert.equal(riskChanged.problem.code, 'capacity_confirmation_invalidated')
  assert.deepEqual(riskChanged.problem.invalidationReasons, [
    'peak_count_changed',
    'busiest_dates_changed',
  ])
  assert.equal(riskChanged.problem.currentEvidence.peakCount, 4)
  assert.deepEqual(riskChanged.problem.currentEvidence.busiestDates, ['2027-01-08'])
  assertValidV2('CapacityConfirmationProblem', riskChanged.problem, 'Case 1C peak+busiest changed')

  // 1C-5: soft_limit_changed
  const tighterLimitBasis = structuredClone(withHoldBasis)
  tighterLimitBasis.capacitySoftLimit = 1
  const limitChanged = evaluateProposalSendCheck({
    basis: tighterLimitBasis,
    calculationId: conformance.ids.scheduleCalculationIdHold,
    commissionContext: scenario.commissionContext,
    request: { ...sendCheckSeqReq, confirmation: validConfirmation },
  })
  assert.equal(limitChanged.status, 409)
  assert.equal(limitChanged.problem.code, 'capacity_confirmation_invalidated')
  assert.deepEqual(limitChanged.problem.invalidationReasons, ['soft_limit_changed'])
  assertValidV2('CapacityConfirmationProblem', limitChanged.problem, 'Case 1C soft_limit_changed')

  // 1C-6: commission_not_open
  const notOpen = evaluateProposalSendCheck({
    basis: withHoldBasis,
    calculationId: conformance.ids.scheduleCalculationIdHold,
    commissionContext: { ...scenario.commissionContext, status: 'Agreed' },
    request: sendCheckSeqReq,
  })
  assert.equal(notOpen.status, 409)
  assert.equal(notOpen.problem.code, 'commission_not_open')
  assertValidV2('CapacityConfirmationProblem', notOpen.problem, 'Case 1C commission_not_open')

  // Step 1D: Recovery on Hold release and Hold expiry
  const releasedHoldBasis = structuredClone(withHoldBasis)
  releasedHoldBasis.workloadItems[3].status = 'Released'
  // Stale confirmation submitted after Hold release -> invalidated with risk_state_changed
  const staleAfterRelease = evaluateProposalSendCheck({
    basis: releasedHoldBasis,
    calculationId: conformance.ids.scheduleCalculationIdBase,
    commissionContext: scenario.commissionContext,
    request: { ...sendCheckSeqReq, confirmation: validConfirmation },
  })
  assert.equal(staleAfterRelease.status, 409)
  assert.equal(staleAfterRelease.problem.code, 'capacity_confirmation_invalidated')
  assert.equal(staleAfterRelease.problem.invalidationReasons.includes('risk_state_changed'), true)
  // Omitting confirmation after Hold release -> succeeds without gate
  const recoveredRelease = evaluateProposalSendCheck({
    basis: releasedHoldBasis,
    calculationId: conformance.ids.scheduleCalculationIdBase,
    commissionContext: scenario.commissionContext,
    request: sendCheckSeqReq,
  })
  assert.equal(recoveredRelease.ok, true)
  assert.equal(recoveredRelease.result.calculation.capacity.peakCount, 2)
  assert.equal(recoveredRelease.result.confirmationGate, 'not_required')

  // Exact expiry boundary (expiresAt === evaluatedAt) excludes Hold
  const expiredHoldBasis = structuredClone(withHoldBasis)
  expiredHoldBasis.workloadItems[3].expiresAt = expiredHoldBasis.evaluatedAt
  const recoveredExpiry = evaluateProposalSendCheck({
    basis: expiredHoldBasis,
    calculationId: conformance.ids.scheduleCalculationIdBase,
    commissionContext: scenario.commissionContext,
    request: sendCheckSeqReq,
  })
  assert.equal(recoveredExpiry.ok, true)
  assert.equal(recoveredExpiry.result.calculation.capacity.peakCount, 2)
  assert.equal(recoveredExpiry.result.confirmationGate, 'not_required')
})

test('Integrated Case 2: calendar inputs, partial day, unavailable day, split Work Schedule vs Agreement Dates fallback, distinct dates, exclusions, and replaced item', () => {
  const scenario = conformance.calendarAndDistinctDates
  const basis = resolveWorkspaceBasis(scenario.workspace)
  assertValidV2('SchedulingWorkspaceBasis', basis, 'Case 2 workspace basis')

  // 2A + 2C: Split Project workSchedule (2 intervals on Jan 4 + gap on Jan 5..6 + Jan 7..8),
  // partial working day (Jan 5), fully unavailable day (Jan 6), evening exception outside hours (Jan 7),
  // plus excluded Completed/undated Projects, reminder, expired/released/locked/own Holds
  const splitOut = evaluateSchedule({
    basis,
    calculationId: '61000000-0000-4000-8000-000000000721',
    commissionContext: scenario.commissionContext,
    request: {
      estimatedTurnaroundWorkingDays: 4,
      projectionOrigin: 'proposed_start',
      proposedStartDate: '2027-01-04',
    },
  })
  assert.equal(splitOut.ok, true)
  assertValidV2('AuthorizedScheduleCalculationResult', splitOut.result, 'Case 2A/2C result')

  const exp = scenario.expectedWithSplitWorkSchedule
  assert.equal(splitOut.result.turnaround.projectionStartDate, '2027-01-04')
  assert.equal(splitOut.result.turnaround.startDateCountedAsDayOne, exp.startDateCountedAsDayOne)
  assert.equal(splitOut.result.turnaround.firstWorkingDate, exp.firstWorkingDate)
  assert.equal(splitOut.result.turnaround.projectedDeliveryDate, exp.projectedDeliveryDate)
  assert.equal(splitOut.result.turnaround.partialWorkingDaysCount, exp.partialWorkingDaysCount)
  assert.deepEqual(splitOut.result.turnaround.partialWorkingDates, exp.partialWorkingDates)
  assert.deepEqual(splitOut.result.turnaround.skippedUnavailableDates, exp.skippedUnavailableDates)
  assert.equal(splitOut.result.capacity.peakCount, exp.peakCount)
  assert.deepEqual(splitOut.result.capacity.busiestDates, exp.busiestDates)
  assert.equal(splitOut.result.dates.earliestFeasibleDeliveryDate, exp.earliestFeasibleDeliveryDate)
  assert.equal(splitOut.result.dates.clientPreferredDeadline, '2027-01-07')
  assert.equal('proposedDeliveryDate' in splitOut.result.dates, false)
  assert.equal(splitOut.result.deadlineAssessment.hasDeadlineConflict, true)
  assert.deepEqual(splitOut.result.deadlineAssessment.conflicts, [
    'projected_delivery_after_preferred_deadline',
    'earliest_feasible_after_preferred_deadline',
  ])
  assert.equal(splitOut.result.deadlineAssessment.preferredDeadlineMetByProjectedDelivery, false)
  assert.equal(
    'preferredDeadlineMetByProposedDelivery' in splitOut.result.deadlineAssessment,
    false,
  )

  for (const [date, want] of Object.entries(exp.dailyTotals)) {
    const row = splitOut.result.capacity.dailyBreakdown.find(entry => entry.date === date)
    assert.ok(row, `Missing dailyBreakdown entry for ${date}`)
    assert.equal(row.workingDayState, want.workingDayState, `${date} workingDayState`)
    assert.equal(row.activeProjectCount, want.activeProjectCount, `${date} activeProjectCount`)
    assert.equal(row.externalWorkCount, want.externalWorkCount, `${date} externalWorkCount`)
    assert.equal(row.validHoldCount, want.validHoldCount, `${date} validHoldCount`)
    assert.equal(row.totalCount, want.totalCount, `${date} totalCount`)
  }

  // Distinct dates & deadline conflict when proposedDeliveryDate < projectedDeliveryDate
  const tightProposed = evaluateSchedule({
    basis,
    calculationId: '61000000-0000-4000-8000-000000000722',
    commissionContext: scenario.commissionContext,
    request: {
      estimatedTurnaroundWorkingDays: 4,
      projectionOrigin: 'proposed_start',
      proposedDeliveryDate: '2027-01-07',
      proposedStartDate: '2027-01-04',
    },
  })
  assert.equal(tightProposed.ok, true)
  assert.equal(tightProposed.result.dates.proposedDeliveryDate, '2027-01-07')
  assert.equal(tightProposed.result.dates.projectedDeliveryDate, '2027-01-08')
  assert.deepEqual(tightProposed.result.deadlineAssessment.conflicts, [
    'projected_delivery_after_preferred_deadline',
    'proposed_delivery_before_projected_delivery',
    'earliest_feasible_after_preferred_deadline',
  ])
  assert.equal(tightProposed.result.deadlineAssessment.preferredDeadlineMetByProposedDelivery, true)

  // Distinct dates & deadline conflict when proposedDeliveryDate > clientPreferredDeadline
  const lateProposed = evaluateSchedule({
    basis,
    calculationId: '61000000-0000-4000-8000-000000000723',
    commissionContext: scenario.commissionContext,
    request: {
      estimatedTurnaroundWorkingDays: 4,
      projectionOrigin: 'proposed_start',
      proposedDeliveryDate: '2027-01-09',
      proposedStartDate: '2027-01-04',
    },
  })
  assert.equal(lateProposed.ok, true)
  assert.deepEqual(lateProposed.result.deadlineAssessment.conflicts, [
    'projected_delivery_after_preferred_deadline',
    'proposed_delivery_after_preferred_deadline',
    'earliest_feasible_after_preferred_deadline',
  ])
  assert.equal(lateProposed.result.deadlineAssessment.preferredDeadlineMetByProposedDelivery, false)

  // 2B: Start on fully unavailable day (2027-01-06) -> startDateCountedAsDayOne: false
  const startUnavail = scenario.expectedStartOnUnavailableDay
  const unavailOut = evaluateSchedule({
    basis,
    calculationId: '61000000-0000-4000-8000-000000000724',
    commissionContext: scenario.commissionContext,
    request: {
      estimatedTurnaroundWorkingDays: startUnavail.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedStartDate: startUnavail.proposedStartDate,
    },
  })
  assert.equal(unavailOut.ok, true)
  assert.equal(unavailOut.result.turnaround.startDateCountedAsDayOne, false)
  assert.equal(unavailOut.result.turnaround.firstWorkingDate, startUnavail.firstWorkingDate)
  assert.equal(
    unavailOut.result.turnaround.projectedDeliveryDate,
    startUnavail.projectedDeliveryDate,
  )
  assert.deepEqual(
    unavailOut.result.turnaround.skippedUnavailableDates,
    startUnavail.skippedUnavailableDates,
  )

  // 2D: Repeat without private Work Schedule -> falls back to Agreement Dates (Jan 5 gap fills)
  const fallbackBasis = structuredClone(basis)
  delete fallbackBasis.workloadItems[0].workSchedule
  const fallbackOut = evaluateSchedule({
    basis: fallbackBasis,
    calculationId: '61000000-0000-4000-8000-000000000725',
    commissionContext: scenario.commissionContext,
    request: {
      estimatedTurnaroundWorkingDays: 4,
      projectionOrigin: 'proposed_start',
      proposedStartDate: '2027-01-04',
    },
  })
  assert.equal(fallbackOut.ok, true)
  assert.equal(
    fallbackOut.result.capacity.peakCount,
    scenario.expectedAgreementDatesFallback.peakCount,
  )
  assert.deepEqual(
    fallbackOut.result.capacity.busiestDates,
    scenario.expectedAgreementDatesFallback.busiestDates,
  )
  const jan5Fallback = fallbackOut.result.capacity.dailyBreakdown.find(
    entry => entry.date === '2027-01-05',
  )
  assert.equal(
    jan5Fallback.activeProjectCount,
    scenario.expectedAgreementDatesFallback.jan5ActiveProjectCount,
  )
  assert.equal(jan5Fallback.totalCount, scenario.expectedAgreementDatesFallback.jan5TotalCount)

  // 2E: Excluding replaced item's old dates on Change Offer simulation
  const co = scenario.replacingItemChangeOffer
  const coBasis = structuredClone(
    resolveWorkspaceBasis(conformance.peakVsRangeOverlap.baseWorkspace),
  )
  coBasis.workloadItems = [
    {
      agreementDates: structuredClone(co.existingAgreementDates),
      commissionId: conformance.ids.commissionId,
      itemId: co.replacingItemId,
      itemKind: 'project',
      status: 'In Progress',
    },
    {
      agreementDates: { deliveryDate: '2027-01-12', startDate: '2027-01-07' },
      commissionId: conformance.ids.otherCommissionBId,
      itemId: '81000000-0000-4000-8000-000000000732',
      itemKind: 'project',
      status: 'In Progress',
    },
  ]
  const coContext = {
    agreementDates: structuredClone(co.existingAgreementDates),
    commissionId: conformance.ids.commissionId,
    status: 'Agreed',
  }
  const withReplace = evaluateSchedule({
    basis: coBasis,
    calculationId: '61000000-0000-4000-8000-000000000726',
    commissionContext: coContext,
    request: {
      estimatedTurnaroundWorkingDays: co.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedDeliveryDate: co.proposedDeliveryDate,
      proposedStartDate: co.proposedStartDate,
      replacingItemId: co.replacingItemId,
    },
  })
  const withoutReplace = evaluateSchedule({
    basis: coBasis,
    calculationId: '61000000-0000-4000-8000-000000000727',
    commissionContext: coContext,
    request: {
      estimatedTurnaroundWorkingDays: co.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedDeliveryDate: co.proposedDeliveryDate,
      proposedStartDate: co.proposedStartDate,
    },
  })
  assert.equal(withReplace.ok, true)
  assert.equal(withReplace.result.capacity.peakCount, co.expectedPeakCountWithoutOldDates)
  assert.deepEqual(withReplace.result.dates.agreementDates, co.existingAgreementDates)
  assert.equal(withReplace.result.dates.proposedStartDate, co.proposedStartDate)
  assert.equal(withReplace.result.dates.proposedDeliveryDate, co.proposedDeliveryDate)
  assert.equal(withoutReplace.result.capacity.peakCount, co.expectedPeakCountIfNotExcluded)
})

test('Interval boundaries: exact midnight exclusive end, overnight split, and America/New_York spring-forward & fall-back DST transitions', () => {
  const dst = conformance.intervalBoundariesAndDst

  // 3A: Asia/Jakarta exact midnight end vs overnight crossing midnight
  const jkt = dst.jakartaOvernightAndMidnight
  const jktOut = evaluateSchedule({
    calculationId: '61000000-0000-4000-8000-000000000741',
    commissionContext: { commissionId: conformance.ids.commissionId, status: 'Open' },
    basis: {
      calendarExceptions: [],
      capacitySoftLimit: 2,
      evaluatedAt: jkt.evaluatedAt,
      timeZone: jkt.timeZone,
      workingHoursPreset: 'monToFriJakarta',
      workloadItems: jkt.workloadItems,
      workspaceId: conformance.ids.workspaceId,
    },
    request: {
      estimatedTurnaroundWorkingDays: jkt.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedDeliveryDate: jkt.proposedDeliveryDate,
      proposedStartDate: jkt.proposedStartDate,
    },
  })
  assert.equal(jktOut.ok, true)
  assertValidV2('AuthorizedScheduleCalculationResult', jktOut.result, 'Jakarta overnight result')
  const jan5 = jktOut.result.capacity.dailyBreakdown.find(e => e.date === '2027-01-05')
  const jan6 = jktOut.result.capacity.dailyBreakdown.find(e => e.date === '2027-01-06')
  assert.equal(jan5.externalWorkCount, jkt.expected.jan5ExternalCount)
  assert.equal(jan5.totalCount, jkt.expected.jan5TotalCount)
  assert.equal(jan6.externalWorkCount, jkt.expected.jan6ExternalCount)
  assert.equal(jan6.totalCount, jkt.expected.jan6TotalCount)
  assert.equal(jktOut.result.capacity.peakCount, jkt.expected.peakCount)
  assert.deepEqual(jktOut.result.capacity.busiestDates, jkt.expected.busiestDates)

  // 3B: America/New_York spring-forward (2027-03-14, 23-hour day)
  const spring = dst.nySpringForward
  const springPartial = evaluateSchedule({
    calculationId: '61000000-0000-4000-8000-000000000742',
    commissionContext: { commissionId: conformance.ids.commissionId, status: 'Open' },
    basis: {
      calendarExceptions: [spring.partialException],
      capacitySoftLimit: 2,
      evaluatedAt: spring.evaluatedAt,
      timeZone: spring.timeZone,
      workingHoursPreset: spring.workingHoursPreset,
      workloadItems: spring.overnightWorkloadItems,
      workspaceId: conformance.ids.workspaceId,
    },
    request: {
      estimatedTurnaroundWorkingDays: spring.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedStartDate: spring.proposedStartDate,
    },
  })
  assert.equal(springPartial.ok, true)
  assert.equal(
    springPartial.result.turnaround.startDateCountedAsDayOne,
    spring.expectedPartial.startDateCountedAsDayOne,
  )
  assert.equal(
    springPartial.result.turnaround.projectedDeliveryDate,
    spring.expectedPartial.projectedDeliveryDate,
  )
  assert.deepEqual(
    springPartial.result.turnaround.partialWorkingDates,
    spring.expectedPartial.partialWorkingDates,
  )
  const mar14 = springPartial.result.capacity.dailyBreakdown.find(e => e.date === '2027-03-14')
  const mar15 = springPartial.result.capacity.dailyBreakdown.find(e => e.date === '2027-03-15')
  assert.equal(mar14.externalWorkCount, spring.expectedPartial.mar14ExternalCount)
  assert.equal(mar15.externalWorkCount, spring.expectedPartial.mar15ExternalCount)

  const springFullBlocked = evaluateSchedule({
    calculationId: '61000000-0000-4000-8000-000000000743',
    commissionContext: { commissionId: conformance.ids.commissionId, status: 'Open' },
    basis: {
      calendarExceptions: [spring.fullTwoHourGapException],
      capacitySoftLimit: 2,
      evaluatedAt: spring.evaluatedAt,
      timeZone: spring.timeZone,
      workingHoursPreset: spring.workingHoursPreset,
      workloadItems: [],
      workspaceId: conformance.ids.workspaceId,
    },
    request: {
      estimatedTurnaroundWorkingDays: spring.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedStartDate: spring.proposedStartDate,
    },
  })
  assert.equal(springFullBlocked.ok, true)
  assert.equal(
    springFullBlocked.result.turnaround.startDateCountedAsDayOne,
    spring.expectedFullyBlocked.startDateCountedAsDayOne,
  )
  assert.equal(
    springFullBlocked.result.turnaround.firstWorkingDate,
    spring.expectedFullyBlocked.firstWorkingDate,
  )
  assert.equal(
    springFullBlocked.result.turnaround.projectedDeliveryDate,
    spring.expectedFullyBlocked.projectedDeliveryDate,
  )
  assert.deepEqual(
    springFullBlocked.result.turnaround.skippedUnavailableDates,
    spring.expectedFullyBlocked.skippedUnavailableDates,
  )

  // 3C: America/New_York fall-back (2027-11-07, 25-hour day)
  const fall = dst.nyFallBack
  const fallPartial = evaluateSchedule({
    calculationId: '61000000-0000-4000-8000-000000000744',
    commissionContext: { commissionId: conformance.ids.commissionId, status: 'Open' },
    basis: {
      calendarExceptions: [fall.twentyFourHourException],
      capacitySoftLimit: 2,
      evaluatedAt: fall.evaluatedAt,
      timeZone: fall.timeZone,
      workingHoursPreset: fall.workingHoursPreset,
      workloadItems: [],
      workspaceId: conformance.ids.workspaceId,
    },
    request: {
      estimatedTurnaroundWorkingDays: fall.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedStartDate: fall.proposedStartDate,
    },
  })
  assert.equal(fallPartial.ok, true)
  assert.equal(
    fallPartial.result.turnaround.startDateCountedAsDayOne,
    fall.expectedTwentyFourHourPartial.startDateCountedAsDayOne,
  )
  assert.equal(
    fallPartial.result.turnaround.projectedDeliveryDate,
    fall.expectedTwentyFourHourPartial.projectedDeliveryDate,
  )
  assert.deepEqual(
    fallPartial.result.turnaround.partialWorkingDates,
    fall.expectedTwentyFourHourPartial.partialWorkingDates,
  )

  const fallFullBlocked = evaluateSchedule({
    calculationId: '61000000-0000-4000-8000-000000000745',
    commissionContext: { commissionId: conformance.ids.commissionId, status: 'Open' },
    basis: {
      calendarExceptions: [fall.fullTwentyFiveHourException],
      capacitySoftLimit: 2,
      evaluatedAt: fall.evaluatedAt,
      timeZone: fall.timeZone,
      workingHoursPreset: fall.workingHoursPreset,
      workloadItems: [],
      workspaceId: conformance.ids.workspaceId,
    },
    request: {
      estimatedTurnaroundWorkingDays: fall.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedStartDate: fall.proposedStartDate,
    },
  })
  assert.equal(fallFullBlocked.ok, true)
  assert.equal(
    fallFullBlocked.result.turnaround.startDateCountedAsDayOne,
    fall.expectedFullTwentyFiveHourBlocked.startDateCountedAsDayOne,
  )
  assert.equal(
    fallFullBlocked.result.turnaround.firstWorkingDate,
    fall.expectedFullTwentyFiveHourBlocked.firstWorkingDate,
  )
  assert.equal(
    fallFullBlocked.result.turnaround.projectedDeliveryDate,
    fall.expectedFullTwentyFiveHourBlocked.projectedDeliveryDate,
  )
  assert.deepEqual(
    fallFullBlocked.result.turnaround.skippedUnavailableDates,
    fall.expectedFullTwentyFiveHourBlocked.skippedUnavailableDates,
  )
  const nov8 = fallFullBlocked.result.capacity.dailyBreakdown.find(e => e.date === '2027-11-08')
  assert.equal(nov8.workingDayState, fall.expectedFullTwentyFiveHourBlocked.nov8WorkingDayState)
})

test('Alternative search bounds: first 3 feasible alternatives in 90 inclusive days, start near day 90, and explicit no-result outcome', () => {
  const scenario = conformance.alternativeSearchBounds
  const makeTwoBlockers = endDate => [
    {
      agreementDates: { deliveryDate: endDate, startDate: '2027-01-04' },
      commissionId: conformance.ids.otherCommissionAId,
      itemId: '81000000-0000-4000-8000-000000000751',
      itemKind: 'project',
      status: 'In Progress',
    },
    {
      agreementDates: { deliveryDate: endDate, startDate: '2027-01-04' },
      commissionId: conformance.ids.otherCommissionBId,
      itemId: '81000000-0000-4000-8000-000000000752',
      itemKind: 'project',
      status: 'In Progress',
    },
  ]

  // 4A: 3 feasible alternatives in 90-day window
  const foundOut = evaluateSchedule({
    calculationId: '61000000-0000-4000-8000-000000000751',
    basis: {
      calendarExceptions: [],
      capacitySoftLimit: 2,
      evaluatedAt: scenario.evaluatedAt,
      timeZone: scenario.timeZone,
      workingHoursPreset: 'monToFriJakarta',
      workloadItems: makeTwoBlockers('2027-01-13'),
      workspaceId: conformance.ids.workspaceId,
    },
    commissionContext: {
      clientPreferredDeadline: scenario.clientPreferredDeadline,
      commissionId: conformance.ids.commissionId,
      status: 'Open',
    },
    request: {
      estimatedTurnaroundWorkingDays: scenario.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedStartDate: scenario.proposedStartDate,
    },
  })
  assert.equal(foundOut.ok, true)
  assertValidV2('AuthorizedScheduleCalculationResult', foundOut.result, 'Case 4A result')
  assert.equal(
    foundOut.result.alternatives.searchWindowStartDate,
    scenario.threeAlternativesExpected.searchWindowStartDate,
  )
  assert.equal(
    foundOut.result.alternatives.searchWindowEndDate,
    scenario.threeAlternativesExpected.searchWindowEndDate,
  )
  assert.equal(foundOut.result.alternatives.outcome, 'alternatives_found')
  assert.equal(
    foundOut.result.dates.earliestFeasibleDeliveryDate,
    scenario.threeAlternativesExpected.earliestFeasibleDeliveryDate,
  )
  assert.deepEqual(
    foundOut.result.alternatives.items.map(({ deliveryDate, peakCount, startDate }) => ({
      deliveryDate,
      peakCount,
      startDate,
    })),
    scenario.threeAlternativesExpected.items,
  )

  // 4A-boundary: starts near day 90 (2027-04-01 and 2027-04-02) remain valid even though delivery extends past 2027-04-03
  const nearBoundary = evaluateSchedule({
    calculationId: '61000000-0000-4000-8000-000000000752',
    commissionContext: { commissionId: conformance.ids.commissionId, status: 'Open' },
    basis: {
      calendarExceptions: [],
      capacitySoftLimit: 2,
      evaluatedAt: scenario.evaluatedAt,
      timeZone: scenario.timeZone,
      workingHoursPreset: 'monToFriJakarta',
      workloadItems: makeTwoBlockers(scenario.nearBoundaryStartExpected.blockedThrough),
      workspaceId: conformance.ids.workspaceId,
    },
    request: {
      estimatedTurnaroundWorkingDays: scenario.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedStartDate: scenario.proposedStartDate,
    },
  })
  assert.equal(nearBoundary.ok, true)
  assert.equal(nearBoundary.result.alternatives.outcome, 'alternatives_found')
  assert.equal(
    nearBoundary.result.dates.earliestFeasibleDeliveryDate,
    scenario.nearBoundaryStartExpected.earliestFeasibleDeliveryDate,
  )
  assert.deepEqual(
    nearBoundary.result.alternatives.items.map(({ deliveryDate, peakCount, startDate }) => ({
      deliveryDate,
      peakCount,
      startDate,
    })),
    scenario.nearBoundaryStartExpected.items,
  )

  // 4B: Explicit no_feasible_alternative_in_window when entire 90-day window is overloaded
  const noneOut = evaluateSchedule({
    calculationId: '61000000-0000-4000-8000-000000000753',
    basis: {
      calendarExceptions: [],
      capacitySoftLimit: 2,
      evaluatedAt: scenario.evaluatedAt,
      timeZone: scenario.timeZone,
      workingHoursPreset: 'monToFriJakarta',
      workloadItems: makeTwoBlockers(scenario.noResultExpected.blockedThrough),
      workspaceId: conformance.ids.workspaceId,
    },
    commissionContext: {
      clientPreferredDeadline: scenario.clientPreferredDeadline,
      commissionId: conformance.ids.commissionId,
      status: 'Open',
    },
    request: {
      estimatedTurnaroundWorkingDays: scenario.estimatedTurnaroundWorkingDays,
      projectionOrigin: 'proposed_start',
      proposedStartDate: scenario.proposedStartDate,
    },
  })
  assert.equal(noneOut.ok, true)
  assertValidV2('AuthorizedScheduleCalculationResult', noneOut.result, 'Case 4B no-result')
  assert.equal(noneOut.result.alternatives.outcome, 'no_feasible_alternative_in_window')
  assert.equal(noneOut.result.alternatives.items.length, 0)
  assert.equal(noneOut.result.dates.earliestFeasibleDeliveryDate, null)
  assert.equal(
    noneOut.result.deadlineAssessment.conflicts.includes(
      'earliest_feasible_after_preferred_deadline',
    ),
    true,
  )
})

test('Integrated Case 3: Hold->Project deduplication, warnings disabled (null), redaction, immutable snapshot & Citation alignment, and ADR 0006 worker denials', () => {
  const auth = conformance.authorityAndReplay
  const transition = auth.holdToProjectTransition

  // 5A-1: Evaluating Commission B before vs after Commission A accepts (Hold -> Project without double count, even if both appear in race snapshot)
  const makeTransitionBasis = workloadItems => ({
    calendarExceptions: [],
    capacitySoftLimit: 2,
    evaluatedAt: '2027-01-04T09:00:00+07:00',
    timeZone: 'Asia/Jakarta',
    workingHoursPreset: 'monToFriJakarta',
    workloadItems,
    workspaceId: conformance.ids.workspaceId,
  })
  const preAccept = evaluateSchedule({
    basis: makeTransitionBasis([structuredClone(transition.holdItem)]),
    calculationId: '61000000-0000-4000-8000-000000000761',
    commissionContext: { commissionId: conformance.ids.commissionId, status: 'Open' },
    request: {
      estimatedTurnaroundWorkingDays: 5,
      projectionOrigin: 'proposed_start',
      proposedStartDate: '2027-01-04',
    },
  })
  const postAcceptWithBothPresent = evaluateSchedule({
    calculationId: '61000000-0000-4000-8000-000000000762',
    commissionContext: { commissionId: conformance.ids.commissionId, status: 'Open' },
    basis: makeTransitionBasis([
      structuredClone(transition.holdItem),
      structuredClone(transition.convertedProjectItem),
    ]),
    request: {
      estimatedTurnaroundWorkingDays: 5,
      projectionOrigin: 'proposed_start',
      proposedStartDate: '2027-01-04',
    },
  })
  assert.equal(preAccept.ok, true)
  assert.equal(postAcceptWithBothPresent.ok, true)
  assert.equal(preAccept.result.capacity.peakCount, 2)
  assert.equal(postAcceptWithBothPresent.result.capacity.peakCount, 2)
  assert.equal(preAccept.result.capacity.dailyBreakdown[0].validHoldCount, 1)
  assert.equal(preAccept.result.capacity.dailyBreakdown[0].activeProjectCount, 0)
  assert.equal(postAcceptWithBothPresent.result.capacity.dailyBreakdown[0].validHoldCount, 0)
  assert.equal(postAcceptWithBothPresent.result.capacity.dailyBreakdown[0].activeProjectCount, 1)

  // 5A-2: Evaluating Commission A itself before acceptance (proposed_start) vs after acceptance (agreed_start)
  const selfPre = evaluateSchedule({
    basis: makeTransitionBasis([structuredClone(transition.holdItem)]),
    calculationId: '61000000-0000-4000-8000-000000000763',
    commissionContext: { commissionId: transition.holdItem.commissionId, status: 'Open' },
    request: {
      estimatedTurnaroundWorkingDays: 5,
      projectionOrigin: 'proposed_start',
      proposedStartDate: '2027-01-04',
    },
  })
  const selfPost = evaluateSchedule({
    calculationId: '61000000-0000-4000-8000-000000000764',
    basis: makeTransitionBasis([
      structuredClone(transition.holdItem),
      structuredClone(transition.convertedProjectItem),
    ]),
    commissionContext: {
      agreementDates: structuredClone(transition.convertedProjectItem.agreementDates),
      commissionId: transition.holdItem.commissionId,
      status: 'Agreed',
    },
    request: {
      estimatedTurnaroundWorkingDays: 5,
      projectionOrigin: 'agreed_start',
    },
  })
  assert.equal(selfPre.ok, true)
  assert.equal(selfPost.ok, true)
  assertValidV2(
    'AuthorizedScheduleCalculationResult',
    selfPost.result,
    'Case 5A agreed_start result',
  )
  assert.equal(selfPre.result.capacity.peakCount, 1)
  assert.equal(selfPost.result.capacity.peakCount, 1)
  assert.deepEqual(
    selfPost.result.dates.agreementDates,
    transition.convertedProjectItem.agreementDates,
  )
  assert.equal('proposedStartDate' in selfPost.result.dates, false)
  assert.equal('proposedDeliveryDate' in selfPost.result.dates, false)

  // Repeated Project entries sharing the same itemId must not inflate daily counts
  const duplicatedProjectBasis = makeTransitionBasis([
    structuredClone(transition.convertedProjectItem),
    structuredClone(transition.convertedProjectItem),
  ])
  const deduplicatedResult = evaluateSchedule({
    basis: duplicatedProjectBasis,
    calculationId: '61000000-0000-4000-8000-000000000766',
    commissionContext: { commissionId: conformance.ids.commissionId, status: 'Open' },
    request: {
      estimatedTurnaroundWorkingDays: 5,
      projectionOrigin: 'proposed_start',
      proposedStartDate: '2027-01-04',
    },
  })
  assert.equal(deduplicatedResult.ok, true)
  assert.equal(deduplicatedResult.result.capacity.peakCount, 2)
  assert.equal(deduplicatedResult.result.capacity.exceedsSoftLimit, false)
  assert.equal(deduplicatedResult.result.capacity.dailyBreakdown[0].activeProjectCount, 1)

  // 5B: Warnings disabled (capacitySoftLimit: null) -> visible calculation, no confirmation gate
  const disabledBasis = resolveWorkspaceBasis(conformance.peakVsRangeOverlap.baseWorkspace)
  disabledBasis.capacitySoftLimit = null
  disabledBasis.workloadItems.push(structuredClone(conformance.peakVsRangeOverlap.validHoldItem))
  const disabledSendCheck = evaluateProposalSendCheck({
    basis: disabledBasis,
    calculationId: '61000000-0000-4000-8000-000000000765',
    commissionContext: conformance.peakVsRangeOverlap.commissionContext,
    request: {
      draftRevision: 2,
      estimatedTurnaroundWorkingDays: 10,
      proposedDeliveryDate: '2027-01-15',
      proposedStartDate: '2027-01-04',
    },
  })
  assert.equal(disabledSendCheck.ok, true)
  assertValidV2(
    'ProposalSendCapacityCheckResult',
    disabledSendCheck.result,
    'Case 5B disabled result',
  )
  assert.equal(disabledSendCheck.result.sendPermitted, true)
  assert.equal(disabledSendCheck.result.confirmationGate, 'warnings_disabled')
  assert.equal(disabledSendCheck.result.calculation.capacity.peakCount, 3)
  assert.equal(disabledSendCheck.result.calculation.capacity.softLimit, null)
  assert.equal(disabledSendCheck.result.calculation.capacity.warningsEnabled, false)
  assert.equal(disabledSendCheck.result.calculation.capacity.exceedsSoftLimit, false)
  assert.equal(disabledSendCheck.result.calculation.capacity.riskState, 'warnings_disabled')
  assert.equal(disabledSendCheck.result.calculation.capacity.confirmationRequired, false)
  assert.equal(disabledSendCheck.result.calculation.alternatives.outcome, 'not_required')

  // 5C: Redaction, immutable snapshot replay through evaluator store boundary, and Messaging v2 Citation alignment
  const liveBasis = resolveWorkspaceBasis(conformance.peakVsRangeOverlap.baseWorkspace)
  liveBasis.workloadItems.push(structuredClone(conformance.peakVsRangeOverlap.validHoldItem))
  const snapshotStore = createSnapshotStore()
  const initialCalc = evaluateSchedule({
    basis: liveBasis,
    calculationId: conformance.ids.scheduleCalculationIdSnapshot,
    commissionContext: conformance.peakVsRangeOverlap.commissionContext,
    request: conformance.peakVsRangeOverlap.authorizedRequest,
    snapshotStore,
  })
  assert.equal(initialCalc.ok, true)

  // Verify every foreign identifier checked actually exists in liveBasis and never leaks into redacted result
  const liveBasisSerialized = JSON.stringify(liveBasis)
  const serialized = JSON.stringify(initialCalc.result)
  for (const secret of auth.forbiddenForeignSecrets) {
    assert.equal(
      liveBasisSerialized.includes(secret),
      true,
      `Fixture precondition failed: ${secret} must exist in liveBasis`,
    )
    assert.equal(serialized.includes(secret), false, `Redacted result leaked: ${secret}`)
  }

  // Mutate returned result object and live Workspace schedule (release Hold + raise soft limit to 4)
  initialCalc.result.capacity.peakCount = 99
  liveBasis.workloadItems[3].status = 'Released'
  liveBasis.capacitySoftLimit = 4
  const laterCalc = evaluateSchedule({
    basis: liveBasis,
    calculationId: conformance.ids.scheduleCalculationIdPostChange,
    commissionContext: conformance.peakVsRangeOverlap.commissionContext,
    request: conformance.peakVsRangeOverlap.authorizedRequest,
    snapshotStore,
  })
  assert.equal(laterCalc.result.capacity.peakCount, 2)
  assert.equal(laterCalc.result.capacity.softLimit, 4)

  // Reusing an existing calculationId with a different Workspace or modified content must fail loudly
  const snapReadBeforeReuse = snapshotStore.get({
    calculationId: conformance.ids.scheduleCalculationIdSnapshot,
    commissionId: conformance.peakVsRangeOverlap.commissionContext.commissionId,
    workspaceId: conformance.ids.workspaceId,
  })
  assert.doesNotThrow(() => {
    snapshotStore.put({
      calculationId: conformance.ids.scheduleCalculationIdSnapshot,
      commissionId: conformance.peakVsRangeOverlap.commissionContext.commissionId,
      snapshot: snapReadBeforeReuse.result,
      workspaceId: conformance.ids.workspaceId,
    })
  })
  assert.throws(() => {
    snapshotStore.put({
      calculationId: conformance.ids.scheduleCalculationIdSnapshot,
      commissionId: conformance.peakVsRangeOverlap.commissionContext.commissionId,
      snapshot: snapReadBeforeReuse.result,
      workspaceId: conformance.ids.foreignWorkspaceId,
    })
  }, /already stored with different scope or content/)
  assert.throws(() => {
    snapshotStore.put({
      calculationId: conformance.ids.scheduleCalculationIdSnapshot,
      commissionId: conformance.peakVsRangeOverlap.commissionContext.commissionId,
      snapshot: laterCalc.result,
      workspaceId: conformance.ids.workspaceId,
    })
  }, /already stored with different scope or content/)

  // Cross-Workspace snapshot read is denied with non-disclosing 404 not_found
  const foreignSnapRead = snapshotStore.get({
    calculationId: conformance.ids.scheduleCalculationIdSnapshot,
    commissionId: conformance.peakVsRangeOverlap.commissionContext.commissionId,
    workspaceId: conformance.ids.foreignWorkspaceId,
  })
  assert.equal(foreignSnapRead.ok, false)
  assert.equal(foreignSnapRead.status, 404)
  assert.equal(foreignSnapRead.problem.code, 'not_found')

  // Authorized snapshot read returns original immutable T0 values (distinct from mutated live calculation)
  const snapRead = snapshotStore.get({
    calculationId: conformance.ids.scheduleCalculationIdSnapshot,
    commissionId: conformance.peakVsRangeOverlap.commissionContext.commissionId,
    workspaceId: conformance.ids.workspaceId,
  })
  assert.equal(snapRead.ok, true)
  const replayedSnapshot = snapRead.result
  assertValidV2('AuthorizedScheduleCalculationResult', replayedSnapshot, 'replayed T0 snapshot')
  assert.equal(replayedSnapshot.capacity.peakCount, 3)
  assert.equal(replayedSnapshot.capacity.softLimit, 2)
  assert.equal(replayedSnapshot.snapshotImmutable, true)
  assert.notEqual(replayedSnapshot.capacity.peakCount, laterCalc.result.capacity.peakCount)
  assert.notEqual(replayedSnapshot.capacity.softLimit, laterCalc.result.capacity.softLimit)

  // Validate messaging v2 analysis result citing ScheduleCalculation via CalculationLine pointers
  const analysisResult = {
    changeGroups: [],
    scheduleRef: replayedSnapshot.scheduleRef,
    suggestedQuestions: [],
    unknowns: [],
    findings: [
      {
        kind: 'Calculation',
        text: 'Peak daily workload reaches 3 on 2027-01-07 and 2027-01-08 against soft limit 2.',
        citations: auth.citationPointers.map(pointer => ({
          locator: { kind: 'CalculationLine', pointer },
          source: { id: replayedSnapshot.calculationId, kind: 'ScheduleCalculation' },
        })),
      },
    ],
  }
  assert.equal(
    analysisResultValidator(analysisResult),
    true,
    `Messaging v2 analysis result invalid: ${JSON.stringify(analysisResultValidator.errors)}`,
  )
  for (const pointer of auth.citationPointers) {
    const resolved = resolveJsonPointer(replayedSnapshot, pointer)
    assert.notEqual(resolved, undefined, `Citation pointer ${pointer} must resolve`)
  }

  // 5D: ADR 0006 non-disclosing internal worker denials (zero inference retries)
  const invocation = conformance.invocations.activeCommissionRun
  const validWorkerReq = buildInternalScheduleRequest(
    invocation,
    conformance.peakVsRangeOverlap.authorizedRequest,
  )
  const workerBasis = resolveWorkspaceBasis(conformance.peakVsRangeOverlap.baseWorkspace)

  const denialCases = [
    {
      label: 'missing/invalid worker credential',
      options: { auth: 'invalid' },
      wantCode: 'worker_authentication_required',
      wantStatus: 401,
    },
    {
      label: 'cross-Workspace access',
      wantCode: 'schedule_access_denied',
      wantStatus: 403,
      options: {
        request: {
          ...structuredClone(validWorkerReq),
          input: {
            ...structuredClone(validWorkerReq.input),
            workspaceId: conformance.ids.foreignWorkspaceId,
          },
        },
      },
    },
    {
      label: 'foreign Commission access',
      wantCode: 'schedule_access_denied',
      wantStatus: 403,
      options: {
        request: {
          ...structuredClone(validWorkerReq),
          input: {
            ...structuredClone(validWorkerReq.input),
            commissionId: conformance.ids.foreignCommissionId,
          },
        },
      },
    },
    {
      label: 'wrong persisted invocation mode',
      options: { persistedModeOverride: 'ServiceSetupAssistant' },
      wantCode: 'schedule_access_denied',
      wantStatus: 403,
    },
    {
      label: 'mismatched commandId',
      wantCode: 'schedule_access_denied',
      wantStatus: 403,
      options: {
        request: {
          ...structuredClone(validWorkerReq),
          commandId: '10000000-0000-4000-8000-000000000799',
        },
      },
    },
    {
      label: 'reordered RunInput selectedSources',
      wantCode: 'schedule_access_denied',
      wantStatus: 403,
      options: {
        request: {
          ...structuredClone(validWorkerReq),
          input: {
            ...structuredClone(validWorkerReq.input),
            selectedSources: [...structuredClone(validWorkerReq.input.selectedSources)].reverse(),
          },
        },
      },
    },
    {
      label: 'foreign quoteRef',
      wantCode: 'schedule_access_denied',
      wantStatus: 403,
      options: {
        request: {
          ...structuredClone(validWorkerReq),
          quoteRef: { id: conformance.ids.foreignQuoteCalculationId, kind: 'QuoteCalculation' },
        },
      },
    },
    {
      label: 'foreign quoteRef on stale inactive run still returns 403',
      wantCode: 'schedule_access_denied',
      wantStatus: 403,
      options: {
        runActive: false,
        request: {
          ...structuredClone(validWorkerReq),
          quoteRef: { id: conformance.ids.foreignQuoteCalculationId, kind: 'QuoteCalculation' },
        },
      },
    },
    {
      label: 'foreign quoteRef with invalid Working Hours still returns 403',
      wantCode: 'schedule_access_denied',
      wantStatus: 403,
      options: {
        basis: { ...structuredClone(workerBasis), workingHours: [] },
        request: {
          ...structuredClone(validWorkerReq),
          quoteRef: { id: conformance.ids.foreignQuoteCalculationId, kind: 'QuoteCalculation' },
        },
      },
    },
    {
      label: 'superseded Draft revision while runActive remains true returns 409 stale_run_input',
      wantCode: 'stale_run_input',
      wantStatus: 409,
      options: {
        runActive: true,
        commissionContext: {
          ...structuredClone(conformance.peakVsRangeOverlap.commissionContext),
          liveDraftRevision: 3,
        },
      },
    },
    {
      label: 'stale inactive run',
      options: { runActive: false },
      wantCode: 'stale_run_input',
      wantStatus: 409,
    },
    {
      label: 'retired fixture generation',
      options: { queueMetadataOverride: { fixtureGeneration: 2 } },
      wantCode: 'stale_run_input',
      wantStatus: 409,
    },
    {
      label: 'wire-rejected forbidden field on internal request',
      wantCode: 'invalid_request',
      wantStatus: 400,
      options: {
        request: { ...structuredClone(validWorkerReq), capacitySoftLimit: 99 },
      },
    },
    {
      label: 'temporary service unavailable',
      options: { serviceUnavailable: true },
      wantCode: 'service_unavailable',
      wantStatus: 503,
    },
  ]

  const internalProblemSchemaByStatus = {
    400: 'InvalidRequestProblem',
    401: 'WorkerUnauthorizedProblem',
    403: 'ScheduleAccessDeniedProblem',
    409: 'StaleRunInputProblem',
    422: 'ScheduleCalculationUnprocessableProblem',
    503: 'ServiceUnavailableProblem',
  }

  for (const spec of denialCases) {
    const out = evaluateInternalScheduleRequest({
      basis: workerBasis,
      calculationId: conformance.ids.scheduleCalculationIdBase,
      commissionContext: conformance.peakVsRangeOverlap.commissionContext,
      invocation,
      request: spec.options.request ?? validWorkerReq,
      ...spec.options,
    })
    assert.equal(out.ok, false, `${spec.label} must fail`)
    assert.equal(out.status, spec.wantStatus, `${spec.label} status`)
    assert.equal(out.problem.code, spec.wantCode, `${spec.label} code`)
    assert.equal(out.retryDelta, 0, `${spec.label} must authorize zero inference retries`)
    assertValidInternal(
      internalProblemSchemaByStatus[spec.wantStatus],
      out.problem,
      `${spec.label} problem`,
    )
    if (spec.wantStatus === 401) {
      assert.equal(out.headers?.['WWW-Authenticate'], 'Bearer')
    }
  }
})

test('Domain rejections and wire schema rejections fail with expected codes or AJV errors', () => {
  const baseBasis = resolveWorkspaceBasis(conformance.peakVsRangeOverlap.baseWorkspace)
  const baseRequest = {
    estimatedTurnaroundWorkingDays: 5,
    projectionOrigin: 'proposed_start',
    proposedStartDate: '2027-01-04',
  }

  for (const item of conformance.domainRejections) {
    const basis = structuredClone(baseBasis)
    if (item.timeZoneOverride !== undefined) basis.timeZone = item.timeZoneOverride
    if (item.workingHoursOverride !== undefined) basis.workingHours = item.workingHoursOverride
    if (item.calendarExceptionsOverride !== undefined) {
      basis.calendarExceptions = item.calendarExceptionsOverride
    }
    const out = evaluateSchedule({
      basis,
      calculationId: '61000000-0000-4000-8000-000000000790',
      commissionContext: conformance.peakVsRangeOverlap.commissionContext,
      request: item.request ?? baseRequest,
    })
    assert.equal(out.ok, false, `${item.id} must be rejected`)
    assert.equal(out.status, item.expectedStatus, `${item.id} status`)
    assert.equal(out.problem.code, item.expectedCode, `${item.id} problem code`)
    if (item.expectedStatus === 422) {
      assertValidInternal(
        'ScheduleCalculationUnprocessableProblem',
        out.problem,
        `${item.id} internal 422 problem`,
      )
    }
  }

  // Proposal send-check uses the authorized Web seam: foreign quoteRef returns non-disclosing 404 not_found
  const sendCheckForeignQuote = evaluateProposalSendCheck({
    basis: baseBasis,
    calculationId: '61000000-0000-4000-8000-000000000791',
    commissionContext: conformance.peakVsRangeOverlap.commissionContext,
    request: {
      draftRevision: 2,
      estimatedTurnaroundWorkingDays: 10,
      proposedDeliveryDate: '2027-01-15',
      proposedStartDate: '2027-01-04',
      quoteRef: { id: conformance.ids.foreignQuoteCalculationId, kind: 'QuoteCalculation' },
    },
  })
  assert.equal(sendCheckForeignQuote.ok, false)
  assert.equal(sendCheckForeignQuote.status, 404)
  assert.equal(sendCheckForeignQuote.problem.code, 'not_found')

  for (const item of conformance.wireSchemaRejections) {
    const validate =
      item.bundle === 'internal' ? getInternalValidator(item.schema) : getV2Validator(item.schema)
    assert.equal(
      validate(item.value),
      false,
      `${item.id} must fail ${item.bundle}#${item.schema} wire validation`,
    )
  }

  // Verify invalid calculation results are rejected by AuthorizedScheduleCalculationResult schema
  const validResult = evaluateSchedule({
    basis: baseBasis,
    calculationId: conformance.ids.scheduleCalculationIdBase,
    commissionContext: conformance.peakVsRangeOverlap.commissionContext,
    request: conformance.peakVsRangeOverlap.authorizedRequest,
  }).result
  assertValidV2('AuthorizedScheduleCalculationResult', validResult, 'baseline valid result')

  const mutatedRushShorten = structuredClone(validResult)
  mutatedRushShorten.schedulingPolicy.feeShortensTurnaround = true
  assert.equal(
    getV2Validator('AuthorizedScheduleCalculationResult')(mutatedRushShorten),
    false,
    'feeShortensTurnaround: true must fail schema',
  )

  const mutatedBadWindow = structuredClone(validResult)
  mutatedBadWindow.alternatives.searchWindowCalendarDays = 30
  assert.equal(
    getV2Validator('AuthorizedScheduleCalculationResult')(mutatedBadWindow),
    false,
    'non-90-day searchWindowCalendarDays must fail schema',
  )

  const invalidConfirmationProblem = {
    type: 'about:blank',
    calculation: validResult,
    code: 'capacity_confirmation_required',
    invalidationReasons: ['peak_count_changed'],
    status: 409,
    title: 'capacity_confirmation_required',
    currentEvidence: buildSendConfirmationEvidence(
      2,
      '2027-01-04',
      '2027-01-15',
      validResult.capacity,
    ),
  }
  assert.equal(
    getV2Validator('CapacityConfirmationProblem')(invalidConfirmationProblem),
    false,
    'capacity_confirmation_required must forbid invalidationReasons',
  )

  const invalidEmptyReasons = {
    type: 'about:blank',
    calculation: validResult,
    code: 'capacity_confirmation_invalidated',
    invalidationReasons: [],
    status: 409,
    title: 'capacity_confirmation_invalidated',
    currentEvidence: buildSendConfirmationEvidence(
      2,
      '2027-01-04',
      '2027-01-15',
      validResult.capacity,
    ),
  }
  assert.equal(
    getV2Validator('CapacityConfirmationProblem')(invalidEmptyReasons),
    false,
    'capacity_confirmation_invalidated must forbid empty invalidationReasons',
  )

  const invalidMissingReasons = {
    type: 'about:blank',
    calculation: validResult,
    code: 'capacity_confirmation_invalidated',
    status: 409,
    title: 'capacity_confirmation_invalidated',
    currentEvidence: buildSendConfirmationEvidence(
      2,
      '2027-01-04',
      '2027-01-15',
      validResult.capacity,
    ),
  }
  assert.equal(
    getV2Validator('CapacityConfirmationProblem')(invalidMissingReasons),
    false,
    'capacity_confirmation_invalidated must require invalidationReasons',
  )
})
