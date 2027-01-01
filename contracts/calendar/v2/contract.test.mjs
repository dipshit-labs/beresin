import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))
const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))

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

const messagingCommon = readJson('../../messaging/v2/schemas/common.schema.json')
const calendarSchema = readJson('./schemas/calendar.schema.json')
const conformance = readJson('./conformance-cases.json')

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false })
addFormats(ajv)
ajv.addSchema(calendarSchema)

const bundleAjv = new Ajv2020({ strict: false })
addFormats(bundleAjv)
bundleAjv.addSchema(v2Bundle, 'v2/openapi.json')

function getCalendarValidator(defName) {
  const uri = `${calendarSchema.$id}#/$defs/${defName}`
  const validate = ajv.getSchema(uri)
  assert.ok(validate, `Missing schema ${uri}`)
  return validate
}

function assertValid(defName, value, label = defName) {
  const validate = getCalendarValidator(defName)
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`)
}

function collectObjectKeys(node, keys = new Set()) {
  if (Array.isArray(node)) {
    for (const item of node) collectObjectKeys(item, keys)
    return keys
  }
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      keys.add(key)
      collectObjectKeys(value, keys)
    }
  }
  return keys
}

test('1. Calendar v2 Draft 2020-12 schema compiles strictly and maintains parity with canonical HTTP v2 and Messaging v2 definitions', () => {
  assert.equal(calendarSchema.$schema, 'https://json-schema.org/draft/2020-12/schema')

  for (const defName of Object.keys(calendarSchema.$defs)) {
    assert.ok(getCalendarValidator(defName), `Failed to compile $defs/${defName}`)
  }

  assert.deepStrictEqual(calendarSchema.$defs.Id, messagingCommon.$defs.Id)
  assert.deepStrictEqual(calendarSchema.$defs.Revision, messagingCommon.$defs.Revision)
  assert.deepStrictEqual(calendarSchema.$defs.Date.format, v2Bundle.components.schemas.Date.format)
  assert.deepStrictEqual(
    calendarSchema.$defs.Timestamp.format,
    v2Bundle.components.schemas.Timestamp.format,
  )

  for (const name of [
    'IanaTimeZone',
    'AllDayDateRange',
    'AgreementDateRange',
    'AllDayDateInterval',
    'TimedInterval',
    'SchedulingInterval',
    'ProjectStatus',
    'HoldStatus',
    'CapacitySoftLimit',
    'CapacityRiskState',
    'PositiveCount',
  ]) {
    const calendarDef = structuredClone(calendarSchema.$defs[name])
    const openApiDef = structuredClone(v2Bundle.components.schemas[name])
    const normalizeRefs = obj =>
      JSON.parse(JSON.stringify(obj).replaceAll('#/components/schemas/', '#/$defs/'))
    assert.deepStrictEqual(
      calendarDef,
      normalizeRefs(openApiDef),
      `Parity mismatch for shared schema ${name}`,
    )
  }
})

test('2. Accepted owner, assistant, public Client, write, simulation, approval, and problem examples satisfy their schemas', () => {
  assertValid('OwnerCalendarView', conformance.ownerCalendarView, 'ownerCalendarView')
  assertValid(
    'OwnerCalendarEntryDetail',
    conformance.ownerSingleEntryDetail,
    'ownerSingleEntryDetail',
  )
  assertValid(
    'SchedulingAssistantCalendarView',
    conformance.assistantCalendarView,
    'assistantCalendarView',
  )
  assertValid(
    'PublicClientProjectScheduleView',
    conformance.publicClientProjectScheduleView,
    'publicClientProjectScheduleView',
  )

  assertValid('CreateTypedEntryRequest', conformance.validWrites.createExternalWork)
  assertValid('UpdateTypedEntryRequest', conformance.validWrites.updateUnavailableTime)
  assertValid('CreateTypedEntryRequest', conformance.validWrites.createReminder)
  assertValid('RescheduleProjectWorkRequest', conformance.validWrites.rescheduleProjectWork)

  const sim = conformance.simulationAndApproval
  assertValid('CalendarSimulationRequest', sim.manualSimulationRequest)
  assertValid('CalendarSimulationResult', sim.manualSimulationResult)
  assertValid('ApproveCalendarSimulationRequest', sim.approveSimulationRequest)
  assertValid('ApproveCalendarSimulationResult', sim.approveSimulationResult)
  assertValid('InternalCalendarViewRequest', sim.internalAssistantViewRequest)
  assertValid('InternalCalendarSimulationRequest', sim.internalAssistantSimulationRequest)
  assertValid('SchedulingAssistantSimulationResult', sim.internalAssistantSimulationResult)
  assertValid(
    'CalendarSimulationResult',
    sim.assistantIntervalSimulationResult,
    'assistantIntervalSimulationResult',
  )
  assertValid(
    'SchedulingAssistantSimulationResult',
    sim.assistantIntervalSimulationResult,
    'assistantIntervalSimulationResult (assistant)',
  )
  assertValid(
    'InternalCalendarSimulationRequest',
    {
      ...sim.internalAssistantSimulationRequest,
      changes: sim.assistantIntervalSimulationResult.changes,
    },
    'assistantIntervalSimulationRequest',
  )

  assertValid('CalendarProblem', conformance.problemExamples.staleApproval)
  assertValid('CalendarAccessDeniedProblem', conformance.problemExamples.calendarAccessDenied)
  assertValid('CalendarProblem', conformance.problemExamples.calendarRevisionConflict)

  const validateV2Problem = bundleAjv.getSchema('v2/openapi.json#/components/schemas/Problem')
  assert.ok(validateV2Problem)
  assert.equal(
    validateV2Problem({
      type: conformance.problemExamples.calendarAccessDenied.type,
      code: conformance.problemExamples.calendarAccessDenied.code,
      detail: conformance.problemExamples.calendarAccessDenied.detail,
      status: conformance.problemExamples.calendarAccessDenied.status,
      title: conformance.problemExamples.calendarAccessDenied.title,
    }),
    true,
  )
})

test('3. All rejected conformance payloads fail schema validation', () => {
  for (const rejected of conformance.rejectedPayloads) {
    const validate = getCalendarValidator(rejected.schemaDef)
    assert.equal(
      validate(rejected.payload),
      false,
      `${rejected.id} unexpectedly passed ${rejected.schemaDef}: ${rejected.reason}`,
    )
  }
})

test('4. Projection allowlists isolate Workspace owner, Scheduling Assistant, and public Client views', () => {
  const assistantKeys = collectObjectKeys(conformance.assistantCalendarView)
  for (const forbidden of conformance.forbiddenInAssistantProjection) {
    assert.equal(
      assistantKeys.has(forbidden),
      false,
      `SchedulingAssistantCalendarView leaked forbidden key: ${forbidden}`,
    )
  }
  assert.equal(
    conformance.assistantCalendarView.entries.some(entry => entry.entryKind === 'reminder'),
    false,
    'Assistant projection must exclude reminder entries',
  )
  assert.equal(
    conformance.assistantCalendarView.deadlineMarkers.some(
      marker => marker.markerKind === 'preferred_deadline',
    ),
    false,
    'Assistant projection must exclude Brief-derived preferred_deadline markers',
  )

  const assistantSimKeys = collectObjectKeys(
    conformance.simulationAndApproval.internalAssistantSimulationResult,
  )
  for (const forbidden of conformance.forbiddenInAssistantProjection) {
    assert.equal(
      assistantSimKeys.has(forbidden),
      false,
      `SchedulingAssistantSimulationResult leaked forbidden key: ${forbidden}`,
    )
  }
  assert.equal(assistantSimKeys.has('targetId'), false)
  assert.equal(assistantSimKeys.has('scheduleCalculationId'), false)

  const publicKeys = collectObjectKeys(conformance.publicClientProjectScheduleView)
  for (const forbidden of conformance.forbiddenInPublicClientProjection) {
    assert.equal(
      publicKeys.has(forbidden),
      false,
      `PublicClientProjectScheduleView leaked forbidden key: ${forbidden}`,
    )
  }
})

test('5. Owner and Assistant projections stay aligned on entry identity, intervals, revisions, and daily Capacity math', () => {
  const owner = conformance.ownerCalendarView
  const assistant = conformance.assistantCalendarView

  assert.equal(owner.calendarRevision, assistant.calendarRevision)
  assert.equal(owner.timeZone, assistant.timeZone)
  assert.equal(owner.evaluatedAt, assistant.evaluatedAt)
  assert.deepStrictEqual(owner.range, assistant.range)
  assert.deepStrictEqual(owner.dailyCapacity, assistant.dailyCapacity)

  const sharedOwnerEntries = owner.entries.filter(entry => entry.entryKind !== 'reminder')
  assert.equal(sharedOwnerEntries.length, assistant.entries.length)
  for (const ownerEntry of sharedOwnerEntries) {
    const match = assistant.entries.find(entry => entry.entryId === ownerEntry.entryId)
    assert.ok(match, `Missing assistant entry for ${ownerEntry.entryId}`)
    assert.equal(match.entryKind, ownerEntry.entryKind)
    assert.equal(match.entryRevision, ownerEntry.entryRevision)
    assert.deepStrictEqual(match.intervals, ownerEntry.intervals)
    assert.deepStrictEqual(match.projectedLocalDates, ownerEntry.projectedLocalDates)
    assert.equal(match.countsTowardCapacity, ownerEntry.countsTowardCapacity)
    assert.equal(match.constrainsWorkingHours, ownerEntry.constrainsWorkingHours)
  }

  for (const point of owner.dailyCapacity) {
    const projects = owner.entries.filter(
      entry => entry.entryKind === 'project_work' && entry.projectedLocalDates.includes(point.date),
    ).length
    const holds = owner.entries.filter(
      entry => entry.entryKind === 'hold' && entry.projectedLocalDates.includes(point.date),
    ).length
    const external = owner.entries.filter(
      entry =>
        entry.entryKind === 'external_work' && entry.projectedLocalDates.includes(point.date),
    ).length
    const hasUnavailable = owner.entries.some(
      entry =>
        entry.entryKind === 'unavailable_time' && entry.projectedLocalDates.includes(point.date),
    )

    assert.equal(point.activeProjectCount, projects, `project count mismatch on ${point.date}`)
    assert.equal(point.validHoldCount, holds, `hold count mismatch on ${point.date}`)
    assert.equal(point.externalWorkCount, external, `external count mismatch on ${point.date}`)
    assert.equal(point.totalCount, projects + holds + external)
    assert.equal(
      point.exceedsSoftLimit,
      owner.capacitySoftLimit !== null && point.totalCount > owner.capacitySoftLimit,
    )
    assert.equal(point.hasUnavailableTime, hasUnavailable)
  }

  const externalEntry = owner.entries.find(entry => entry.entryKind === 'external_work')
  assert.deepStrictEqual(externalEntry.projectedLocalDates, ['2027-01-05'])

  const unavailableEntry = owner.entries.find(entry => entry.entryKind === 'unavailable_time')
  assert.equal(unavailableEntry.sourceRef.kind, 'CalendarException')
  assert.equal(unavailableEntry.sourceRef.id, unavailableEntry.entryId)
})

test('6. Hold reconciliation, undated Project exclusion, simulation approval binding, and non-mutating assistant operations hold', () => {
  const owner = conformance.ownerCalendarView
  const evaluatedMs = Date.parse(owner.evaluatedAt)

  for (const entry of owner.entries) {
    if (entry.entryKind === 'hold') {
      assert.equal(entry.holdStatus, 'Active')
      assert.ok(
        Date.parse(entry.expiresAt) > evaluatedMs,
        'Active hold must expire after evaluatedAt',
      )
    }
  }

  const entryIds = new Set(owner.entries.map(entry => entry.entryId))
  for (const undated of owner.undatedProjects) {
    assert.equal(
      entryIds.has(undated.projectId),
      false,
      'Undated Project must not appear in entries',
    )
    assert.equal(undated.navigation.target, 'project_tracker')
  }

  const convertedCase = conformance.reconciliationCases.find(
    item => item.id === 'hold-locked-converted-no-double-count',
  )
  assert.equal(convertedCase.expectedHoldIncluded, false)
  assert.equal(convertedCase.expectedCombinedDailyCount, 1)
  assert.equal(entryIds.has(convertedCase.hold.holdId), false)
  assert.equal(entryIds.has(convertedCase.project.projectId), true)

  const sim = conformance.simulationAndApproval
  assert.equal(
    sim.approveSimulationRequest.reviewedBasis.simulationId,
    sim.manualSimulationResult.simulationId,
  )
  assert.equal(
    sim.approveSimulationRequest.reviewedBasis.basisDigest,
    sim.manualSimulationResult.basisDigest,
  )
  assert.equal(
    sim.approveSimulationRequest.reviewedBasis.changeSetDigest,
    sim.manualSimulationResult.changeSetDigest,
  )
  assert.equal(
    sim.approveSimulationRequest.expectedCalendarRevision,
    sim.manualSimulationResult.calendarRevision,
  )
  assert.equal(
    sim.approveSimulationResult.previousCalendarRevision,
    sim.manualSimulationResult.calendarRevision,
  )
  assert.ok(
    sim.approveSimulationResult.calendarRevision >
      sim.approveSimulationResult.previousCalendarRevision,
  )

  const beforeProject = owner.entries.find(entry => entry.entryKind === 'project_work')
  const afterProject = sim.approveSimulationResult.appliedEntries[0]
  assert.deepStrictEqual(afterProject.agreementDates, beforeProject.agreementDates)

  const internalOps = conformance.operations.filter(op => op.path.startsWith('/internal/'))
  assert.equal(internalOps.length, 2)
  for (const op of internalOps) {
    assert.equal(op.security, 'workerBearer')
    assert.equal(op.mutates, false)
  }
})
