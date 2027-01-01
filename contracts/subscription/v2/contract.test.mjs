import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'

const MAX_EXPANSION_DAYS = 366

const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))

const subscriptionSchema = readJson('./schemas/subscription.schema.json')
const conformance = readJson('./conformance-cases.json')

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)
ajv.addSchema(subscriptionSchema)

function getValidator(defName) {
  const ref = `${subscriptionSchema.$id}#/$defs/${defName}`
  const validate = ajv.getSchema(ref)
  assert.ok(validate, `Missing schema definition ${ref}`)
  return validate
}

function collectObjectKeys(node, found = new Set()) {
  if (Array.isArray(node)) {
    for (const item of node) collectObjectKeys(item, found)
    return found
  }
  if (node !== null && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      found.add(key)
      collectObjectKeys(value, found)
    }
  }
  return found
}

function inclusiveDayCount(startDate, endDate) {
  const startMs = Date.parse(`${startDate}T00:00:00Z`)
  const endMs = Date.parse(`${endDate}T00:00:00Z`)
  return Math.floor((endMs - startMs) / 86_400_000) + 1
}

function toLocalDate(instantMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    month: '2-digit',
    timeZone,
    year: 'numeric',
  }).formatToParts(instantMs)
  const get = type => parts.find(p => p.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

function toLocalTimeAndOffset(instantMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    hour12: false,
    minute: '2-digit',
    timeZone,
    timeZoneName: 'longOffset',
  }).formatToParts(instantMs)
  const get = type => parts.find(p => p.type === type)?.value
  const offset = get('timeZoneName').replace('GMT', '') || '+00:00'
  return { hourMinute: `${get('hour')}:${get('minute')}`, offset }
}

function coveredLocalDates(interval, timeZone) {
  if (interval.kind === 'all_day') {
    const dates = []
    let cursor = Date.parse(`${interval.startDate}T00:00:00Z`)
    const end = Date.parse(`${interval.endDate}T00:00:00Z`)
    while (cursor <= end) {
      dates.push(new Date(cursor).toISOString().slice(0, 10))
      cursor += 86_400_000
    }
    return dates
  }
  const startMs = Date.parse(interval.startsAt)
  const endMs = Date.parse(interval.endsAt)
  assert.ok(endMs > startMs, 'Timed interval endsAt must be strictly after startsAt')
  const lastInclusiveMs = endMs - 1
  const dates = new Set()
  let cursor = startMs
  while (cursor <= lastInclusiveMs) {
    dates.add(toLocalDate(cursor, timeZone))
    cursor += 3_600_000
  }
  dates.add(toLocalDate(lastInclusiveMs, timeZone))
  return [...dates].sort()
}

function unionMinutes(windows) {
  const sorted = windows
    .map(w => [w.startMinute, w.endMinute])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged = []
  for (const [start, end] of sorted) {
    const prev = merged.at(-1)
    if (!prev || start > prev[1]) {
      merged.push([start, end])
    } else if (end > prev[1]) {
      prev[1] = end
    }
  }
  return merged.reduce((sum, [start, end]) => sum + (end - start), 0)
}

test('subscription v2 schema compiles cleanly in strict Draft 2020-12 mode', () => {
  for (const defName of Object.keys(subscriptionSchema.$defs)) {
    getValidator(defName)
  }
})

for (const sample of conformance.accepted) {
  test(`accepted: ${sample.id} matches ${sample.schema}`, () => {
    const validate = getValidator(sample.schema)
    assert.equal(validate(sample.value), true, JSON.stringify(validate.errors))
  })
}

for (const sample of conformance.rejected) {
  test(`rejected: ${sample.id} fails ${sample.schema}`, () => {
    const validate = getValidator(sample.schema)
    assert.equal(validate(sample.value), false, `Expected ${sample.id} to be rejected`)
  })
}

test('split Work Schedule counts shared day once and excludes gap dates', () => {
  const splitCase = conformance.accepted.find(
    c => c.id === 'split-work-schedule-project-entry-two-same-day-plus-gap',
  ).value
  const dates = new Set()
  for (const interval of splitCase.intervals) {
    for (const date of coveredLocalDates(interval, splitCase.timeZone)) {
      dates.add(date)
    }
  }
  assert.deepEqual([...dates].sort(), splitCase.projectedLocalDates)
  assert.equal(dates.has('2027-02-02'), false)
  assert.equal(dates.has('2027-02-03'), false)
  assert.equal(splitCase.agreementDates.deliveryDate, '2027-02-08')
})

test('removing split Work Schedule restores Agreement Dates fallback', () => {
  const splitCase = conformance.accepted.find(
    c => c.id === 'split-work-schedule-project-entry-two-same-day-plus-gap',
  ).value
  const fallbackCase = conformance.accepted.find(
    c => c.id === 'split-work-schedule-fallback-agreement-dates',
  ).value
  assert.equal(fallbackCase.intervalSource, 'agreement_dates')
  assert.deepEqual(fallbackCase.agreementDates, splitCase.agreementDates)
  assert.equal(fallbackCase.intervals.length, 1)
  assert.equal(fallbackCase.intervals[0].startDate, fallbackCase.agreementDates.startDate)
  assert.equal(fallbackCase.intervals[0].endDate, fallbackCase.agreementDates.deliveryDate)
})

test('overlapping recurring and one-off unavailable windows subtract time once', () => {
  const {
    workingWindows,
    unavailableWindows,
    expectedDedupedUnavailableMinutes,
    expectedRemainingWorkingMinutes,
    expectedCountsAsWorkingDay,
    expectedAvailability,
  } = conformance.scenarios.overlapDeduplication

  const workingMinutesBefore = unionMinutes(workingWindows)
  const unavailableDeduped = unionMinutes(unavailableWindows)
  const naiveSum = unavailableWindows.reduce((sum, w) => sum + (w.endMinute - w.startMinute), 0)
  const remaining = Math.max(0, workingMinutesBefore - unavailableDeduped)

  assert.ok(naiveSum > unavailableDeduped, 'Fixture must contain an overlap')
  assert.equal(unavailableDeduped, expectedDedupedUnavailableMinutes)
  assert.equal(remaining, expectedRemainingWorkingMinutes)
  assert.equal(remaining > 0, expectedCountsAsWorkingDay)
  assert.equal(remaining === 0 ? 'full_unavailable' : 'partial', expectedAvailability)
})

test('DST transitions and exact midnight boundaries match Workspace time zone', () => {
  for (const check of conformance.scenarios.dstAndMidnightBoundaries) {
    if (check.expectedElapsedMinutes !== undefined) {
      const startMs = Date.parse(check.startsAtUtc)
      const endMs = Date.parse(check.endsAtUtc)
      assert.equal((endMs - startMs) / 60_000, check.expectedElapsedMinutes, check.id)
      assert.equal(toLocalDate(startMs, check.timeZone), check.localDate, check.id)
      assert.equal(toLocalDate(startMs - 60_000, check.timeZone) < check.localDate, true, check.id)
      assert.equal(toLocalDate(endMs - 60_000, check.timeZone), check.localDate, check.id)
      assert.equal(toLocalDate(endMs, check.timeZone) > check.localDate, true, check.id)
      continue
    }
    if (check.interval) {
      assert.deepEqual(
        coveredLocalDates(check.interval, check.timeZone),
        check.expectedCoveredLocalDates,
        check.id,
      )
      continue
    }
    const instantMs = Date.parse(check.utcInstant)
    assert.equal(toLocalDate(instantMs, check.timeZone), check.localDate, check.id)
    const { hourMinute, offset } = toLocalTimeAndOffset(instantMs, check.timeZone)
    assert.equal(hourMinute, check.expectedLocalHourMinute, check.id)
    assert.equal(offset, check.expectedUtcOffset, check.id)
  }
})

test('expansion range rejects windows exceeding 366 inclusive calendar days', () => {
  const validExpansion = conformance.accepted.find(
    c => c.id === 'recurrence-expansion-overlap-and-dst-ny',
  ).value
  assert.ok(
    inclusiveDayCount(validExpansion.range.startDate, validExpansion.range.endDate) <=
      MAX_EXPANSION_DAYS,
  )

  const oversized = conformance.scenarios.oversizedExpansionRange
  assert.ok(inclusiveDayCount(oversized.startDate, oversized.endDate) > MAX_EXPANSION_DAYS)
})

test('feed snapshot enforces unique eventUid, [Beresin] prefix, and strict key allowlist', () => {
  const snapshot = conformance.accepted.find(
    c => c.id === 'feed-snapshot-all-entry-and-marker-kinds',
  ).value
  const uids = new Set()
  for (const event of snapshot.events) {
    assert.ok(event.title.startsWith('[Beresin] '), `Missing prefix: ${event.title}`)
    assert.equal(uids.has(event.eventUid), false, `Duplicate eventUid: ${event.eventUid}`)
    uids.add(event.eventUid)
  }
  const presentKeys = collectObjectKeys(snapshot)
  for (const forbidden of conformance.forbiddenFeedKeys) {
    assert.equal(presentKeys.has(forbidden), false, `Forbidden key in feed: ${forbidden}`)
  }
  const ownerSplit = conformance.accepted.find(
    c => c.id === 'split-work-schedule-project-entry-two-same-day-plus-gap',
  ).value
  const splitFeedEvents = snapshot.events
    .filter(e => e.entryId === ownerSplit.entryId)
    .sort((a, b) => a.intervalIndex - b.intervalIndex)
  assert.equal(splitFeedEvents.length, ownerSplit.intervals.length)
  for (const [index, interval] of ownerSplit.intervals.entries()) {
    assert.equal(splitFeedEvents[index].intervalIndex, index)
    assert.equal(
      splitFeedEvents[index].eventUid,
      `${ownerSplit.entryId}.p${index}@beresin.calendar`,
    )
    assert.deepEqual(splitFeedEvents[index].interval, interval)
  }
})

test('feed refresh updates changed entry in place without duplicate UID', () => {
  const validate = getValidator('CalendarFeedSnapshot')
  const { before, after } = conformance.scenarios.feedRefreshUpdate
  assert.equal(validate(before), true, JSON.stringify(validate.errors))
  assert.equal(validate(after), true, JSON.stringify(validate.errors))
  assert.equal(before.events.length, 1)
  assert.equal(after.events.length, 1)
  assert.equal(after.events[0].eventUid, before.events[0].eventUid)
  assert.ok(after.events[0].sequence > before.events[0].sequence)
  assert.ok(Date.parse(after.events[0].lastModified) > Date.parse(before.events[0].lastModified))
})

test('expired Hold and its expiry marker disappear from active feed snapshot', () => {
  const validate = getValidator('CalendarFeedSnapshot')
  const { before, after, expiredHoldEntryId } = conformance.scenarios.holdExpiryRemoval
  assert.equal(validate(before), true, JSON.stringify(validate.errors))
  assert.equal(validate(after), true, JSON.stringify(validate.errors))
  assert.ok(before.events.some(e => e.entryId === expiredHoldEntryId))
  assert.equal(
    after.events.some(
      e => e.entryId === expiredHoldEntryId || e.targetEntryId === expiredHoldEntryId,
    ),
    false,
  )
})

test('Hold-to-Project conversion replaces Hold with Project without double emission', () => {
  const validate = getValidator('CalendarFeedSnapshot')
  const { before, after, ownerTransition } = conformance.scenarios.holdToProjectConversion
  assert.equal(validate(before), true, JSON.stringify(validate.errors))
  assert.equal(validate(after), true, JSON.stringify(validate.errors))
  assert.ok(
    before.events.some(e => e.entryKind === 'hold' && e.entryId === ownerTransition.holdEntryId),
  )
  assert.equal(
    after.events.some(e => e.entryId === ownerTransition.holdEntryId),
    false,
  )
  assert.equal(
    after.events.some(
      e => e.entryKind === 'project_work' && e.entryId === ownerTransition.projectEntryId,
    ),
    true,
  )
  assert.equal(collectObjectKeys(after).has('convertedFromHoldId'), false)
})

test('Client projection and owner metadata omit subscription secrets and private schedules', () => {
  const clientView = conformance.accepted.find(
    c => c.id === 'client-project-schedule-projection',
  ).value
  const clientKeys = collectObjectKeys(clientView)
  for (const forbidden of conformance.forbiddenClientKeys) {
    assert.equal(clientKeys.has(forbidden), false, `Forbidden key in client view: ${forbidden}`)
  }

  for (const id of ['subscription-metadata-get-no-secret', 'subscription-revoke-metadata']) {
    const metadata = conformance.accepted.find(c => c.id === id).value
    const keys = collectObjectKeys(metadata)
    assert.equal(keys.has('feedUrl'), false)
    assert.equal(keys.has('token'), false)
  }
})

test('recurring unavailable time feed emits distinct stable UIDs across override moves', () => {
  const validate = getValidator('CalendarFeedSnapshot')
  const { before, after } = conformance.scenarios.recurringFeedRefreshUpdate
  assert.equal(validate(before), true, JSON.stringify(validate.errors))
  assert.equal(validate(after), true, JSON.stringify(validate.errors))
  assert.equal(before.events.length, 2)
  assert.equal(after.events.length, 2)
  assert.equal(before.events[0].entryId, before.events[1].entryId)
  assert.notEqual(before.events[0].eventUid, before.events[1].eventUid)

  for (let i = 0; i < 2; i += 1) {
    const prev = before.events[i]
    const next = after.events[i]
    const expectedUid = `${prev.entryId}.occ-${prev.occurrenceDate}@beresin.calendar`
    assert.equal(prev.eventUid, expectedUid)
    assert.equal(next.eventUid, expectedUid)
    assert.equal(next.entryId, prev.entryId)
    assert.equal(next.occurrenceDate, prev.occurrenceDate)
    assert.ok(next.entryRevision > prev.entryRevision)
  }

  assert.equal(after.events[0].entryRevision, after.events[1].entryRevision)
  assert.equal(after.events[0].sourceRef.revision, after.events[1].sourceRef.revision)
  assert.deepEqual(after.events[0], {
    ...before.events[0],
    entryRevision: after.events[1].entryRevision,
    sourceRef: {
      ...before.events[0].sourceRef,
      revision: after.events[1].sourceRef.revision,
    },
  })
  const movedBefore = before.events[1]
  const movedAfter = after.events[1]
  assert.deepEqual(coveredLocalDates(movedAfter.interval, movedAfter.timeZone), ['2027-02-25'])
  assert.equal(movedAfter.occurrenceDate, '2027-02-24')
  assert.ok(movedAfter.sequence > movedBefore.sequence)
  assert.ok(Date.parse(movedAfter.lastModified) > Date.parse(movedBefore.lastModified))
})
test('revoked URL and foreign access errors return Problem JSON with no-store', () => {
  const validateProblem = getValidator('Problem')
  const validateCode = getValidator('SubscriptionProblemCode')
  const { revokedFetch, foreignOwnerAccess } = conformance.scenarios.foreignAccessAndRevokedUrl

  assert.equal(revokedFetch.status, 404)
  assert.equal(revokedFetch.body.code, 'subscription_not_found')

  for (const res of [revokedFetch, foreignOwnerAccess]) {
    assert.equal(res.cacheControl, 'no-store')
    assert.equal(validateProblem(res.body), true, JSON.stringify(validateProblem.errors))
    assert.equal(validateCode(res.body.code), true)
    assert.equal(res.body.status, res.status)
    assert.equal(collectObjectKeys(res.body).has('events'), false)
  }
})
