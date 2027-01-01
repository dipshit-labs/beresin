import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const readJson = (path, base = import.meta.url) =>
  JSON.parse(readFileSync(new URL(path, base), 'utf8'))

const messagingSchemaDir = new URL('../../messaging/v2/schemas/', import.meta.url)
const notificationsSchema = readJson('./schemas/notifications.schema.json')
const analysisFailedSchema = readJson(
  '../../messaging/v2/schemas/CommissionAnalysisFailed.schema.json',
)
const conformance = readJson('./conformance-cases.json')

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)

for (const file of globSync('*.schema.json', { cwd: fileURLToPath(messagingSchemaDir) })) {
  const schema = readJson(file, messagingSchemaDir)
  ajv.addSchema(schema)
  ajv.addSchema(schema, `https://schemas.beresin.example/messaging/v2/schemas/${file}`)
}
ajv.addSchema(notificationsSchema)

const getValidator = defName => {
  const validate = ajv.getSchema(`${notificationsSchema.$id}#/$defs/${defName}`)
  assert.ok(validate, `Missing schema definition $defs/${defName}`)
  return validate
}

const assertValid = (defName, payload, label = defName) => {
  const validate = getValidator(defName)
  assert.ok(validate(payload), `${label}: ${ajv.errorsText(validate.errors)}`)
}

const CLASS_PRIORITY = { action: 3, activity: 1, attention: 2 }
const matrixByEvent = new Map(conformance.roleVisibilityMatrix.map(row => [row.eventType, row]))
const forbiddenKeys = new Set(conformance.forbiddenPayloadKeys)

function findForbiddenKeys(value, path = '$') {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => findForbiddenKeys(entry, `${path}[${index}]`))
  }
  if (!value || typeof value !== 'object') return []
  const hits = []
  for (const [key, child] of Object.entries(value)) {
    if (forbiddenKeys.has(key)) hits.push(`${path}.${key}`)
    hits.push(...findForbiddenKeys(child, `${path}.${key}`))
  }
  return hits
}

function assertEventSemantics(event) {
  const row = matrixByEvent.get(event.eventType)
  assert.ok(row, `Unknown eventType ${event.eventType}`)
  assert.equal(event.threadKey, `commission:${event.commissionId}`)
  assert.equal(event.destination.commissionId, event.commissionId)
  assert.equal(event.destination.targetKind, event.target.kind)
  assert.equal(row.targetKind, event.target.kind)
  assert.ok(
    row.actorRoles.includes(event.actor.role),
    `${event.eventType} forbids actor role ${event.actor.role}`,
  )
  if (event.roleScope === 'client') {
    assert.equal(row.clientVisible, true, `${event.eventType} must be hidden from client`)
    assert.ok(
      event.destination.path.startsWith(`/commissions/${event.commissionId}`),
      `Client destination mismatch: ${event.destination.path}`,
    )
  } else {
    assert.equal(row.designerVisible, true, `${event.eventType} must be visible to designer`)
    if (event.destination.path.startsWith('/workspace/projects/')) {
      assert.equal(event.destination.projectId, event.projectId)
      assert.ok(event.destination.path.startsWith(`/workspace/projects/${event.projectId}`))
    } else {
      assert.ok(
        event.destination.path.startsWith(`/workspace/inbox/${event.commissionId}`),
        `Designer inbox destination mismatch: ${event.destination.path}`,
      )
    }
  }
}

function assertThreadGroupAggregates(group) {
  let unread = 0
  let openActions = 0
  let highest = 0
  let highestClass
  for (const item of group.items) {
    assert.equal(item.roleScope, group.roleScope)
    assert.equal(item.threadKey, group.threadKey)
    assert.equal(item.commissionId, group.commissionId)
    if (!item.read) {
      unread += 1
      if (CLASS_PRIORITY[item.classification] > highest) {
        highest = CLASS_PRIORITY[item.classification]
        highestClass = item.classification
      }
    }
    if (item.classification === 'action' && item.resolution?.status === 'open') {
      openActions += 1
    }
  }
  assert.equal(group.unreadCount, unread)
  assert.equal(group.openActionCount, openActions)
  assert.equal(group.highestUnreadClass, highestClass)
}

function checkCatchUpOrder(events) {
  const seenIds = new Map()
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]
    const prior = seenIds.get(event.eventId)
    if (prior) {
      assert.deepStrictEqual(
        event,
        prior,
        `Duplicate eventId ${event.eventId} must carry identical payload`,
      )
    } else {
      seenIds.set(event.eventId, event)
    }
    if (i > 0) {
      const prev = events[i - 1]
      if (prev.eventId !== event.eventId) {
        assert.ok(
          event.sequence > prev.sequence,
          `Non-increasing sequence between seq ${prev.sequence} and ${event.sequence}`,
        )
      }
    }
  }
}

test('1. Draft 2020-12 schema compiles strictly and aligns with messaging v2 failure codes', () => {
  assert.equal(notificationsSchema.$schema, 'https://json-schema.org/draft/2020-12/schema')
  for (const defName of Object.keys(notificationsSchema.$defs)) {
    assert.ok(getValidator(defName), `Failed to compile $defs/${defName}`)
  }

  const expectedFailureCodes = analysisFailedSchema.properties.payload.oneOf
    .map(branch => branch.properties.code.const)
    .sort()
  const contractFailureCodes = [...notificationsSchema.$defs.AnalysisFailureCode.enum].sort()
  assert.deepStrictEqual(contractFailureCodes, expectedFailureCodes)
})

test('2. Role-by-event visibility matrix matches schema enums exactly', () => {
  const designerOnly = notificationsSchema.$defs.DesignerOnlyEventType.enum
  const clientVisible = notificationsSchema.$defs.ClientVisibleEventType.enum
  const schemaEventTypes = new Set([...designerOnly, ...clientVisible])

  assert.equal(matrixByEvent.size, conformance.roleVisibilityMatrix.length)
  assert.deepStrictEqual(
    [...matrixByEvent.keys()].sort(),
    [...schemaEventTypes].sort(),
    'roleVisibilityMatrix must cover every schema EventType exactly once',
  )

  for (const row of conformance.roleVisibilityMatrix) {
    assert.equal(
      row.clientVisible,
      !designerOnly.includes(row.eventType),
      `${row.eventType} client visibility disagrees with DesignerOnlyEventType`,
    )
    if (!row.clientVisible) {
      assert.equal(row.clientClass, null)
    }
    for (const trigger of row.resolutionTriggers) {
      assert.ok(matrixByEvent.has(trigger), `Unknown resolution trigger ${trigger}`)
    }
    if (row.designerClass === 'action' || row.clientClass === 'action') {
      assert.ok(
        row.resolutionTriggers.length > 0,
        `Action event ${row.eventType} must declare at least one resolutionTrigger`,
      )
    }
  }
  const matrixByClass = (role, cls) =>
    conformance.roleVisibilityMatrix
      .filter(row => row[`${role}Class`] === cls)
      .map(row => row.eventType)
      .sort()
  assert.deepStrictEqual(matrixByClass('client', 'attention'), [])
  assert.deepStrictEqual(matrixByClass('designer', 'action'), [])
  assert.deepStrictEqual(
    [...notificationsSchema.$defs.ClientActionEventType.enum].sort(),
    matrixByClass('client', 'action'),
  )
  assert.deepStrictEqual(
    [...notificationsSchema.$defs.ClientActivityEventType.enum].sort(),
    matrixByClass('client', 'activity'),
  )
  assert.deepStrictEqual(
    [...notificationsSchema.$defs.DesignerAttentionEventType.enum].sort(),
    matrixByClass('designer', 'attention'),
  )
  assert.deepStrictEqual(
    [...notificationsSchema.$defs.DesignerActivityEventType.enum].sort(),
    matrixByClass('designer', 'activity'),
  )
})

test('3. Accepted payloads validate strictly with zero forbidden private fields', () => {
  const { accepted } = conformance
  assertValid('TimelineEvent', accepted.designerAnalysisFailedEvent)
  assertValid('EventCatchUpResponse', accepted.clientCatchUpResponse)
  assertValid('TimelineEvent', accepted.dualRoleClientEvent)
  assertValid('TimelineEvent', accepted.designerProjectTimelineEvent)
  assertValid('NotificationsListResponse', accepted.notificationsListResponse)
  assertValid('MarkNotificationReadRequest', accepted.markNotificationReadRequest)
  assertValid('MarkThreadReadRequest', accepted.markThreadReadRequest)
  assertValid('MarkAllReadRequest', accepted.markAllReadRequest)
  assertValid('MarkReadResponse', accepted.markReadResponse)
  assertValid('TimelineResponse', accepted.timelineSnapshotResponse)
  assertValid('CursorExpiredProblem', accepted.cursorExpiredProblem)
  assertValid('NotificationProblem', accepted.cursorExpiredProblem)
  assertValid('NotificationProblem', accepted.deniedRecipientProblem)
  assertValid('NotificationProblem', accepted.unauthorizedProblem)
  assertValid('NotificationProblem', accepted.scopeMismatchProblem)

  for (const frame of accepted.streamFrames) {
    assertValid('StreamFrame', frame, `streamFrame:${frame.frame}`)
  }

  assert.deepStrictEqual(findForbiddenKeys(accepted), [])
})

test('4. Catch-up order, role isolation, destination alignment, and thread aggregates hold', () => {
  const { accepted } = conformance
  assertEventSemantics(accepted.designerAnalysisFailedEvent)
  assertEventSemantics(accepted.dualRoleClientEvent)
  assertEventSemantics(accepted.designerProjectTimelineEvent)

  for (const event of accepted.clientCatchUpResponse.events) {
    assertEventSemantics(event)
  }
  checkCatchUpOrder(accepted.clientCatchUpResponse.events)
  assert.equal(accepted.clientCatchUpResponse.resyncRequired, false)

  // Dual-role isolation: Nadia's Designer workspace event stays separate from her Client commission.
  assert.equal(accepted.designerAnalysisFailedEvent.roleScope, 'designer')
  assert.equal(accepted.dualRoleClientEvent.roleScope, 'client')
  assert.notEqual(
    accepted.designerAnalysisFailedEvent.commissionId,
    accepted.dualRoleClientEvent.commissionId,
  )
  assert.equal(Object.hasOwn(accepted.dualRoleClientEvent, 'workspaceId'), false)

  for (const group of accepted.notificationsListResponse.groups) {
    assertThreadGroupAggregates(group)
  }
})

test('5. Replay, duplicate delivery, and read-vs-resolution invariants hold', () => {
  const { duplicateDelivery, replayAfterResolution, markReadKeepsActionOpen } =
    conformance.accepted.replayAndResolutionScenarios

  assert.equal(
    duplicateDelivery.initialSeenEventIds.includes(duplicateDelivery.incomingEventId),
    true,
  )
  assert.equal(duplicateDelivery.expectedTimelineLengthDelta, 0)
  assert.equal(duplicateDelivery.expectedUnreadCountDelta, 0)

  for (const scenario of replayAfterResolution) {
    assertValid('EventType', scenario.replayedEventType, `${scenario.name}:replayedEventType`)
    assert.equal(scenario.currentStatus, 'resolved')
    assert.equal(scenario.expectedStatusAfterReplay, 'resolved')
    assertValid('ResolvedOutcome', scenario.currentOutcome, `${scenario.name}:currentOutcome`)
    assertValid(
      'ResolvedOutcome',
      scenario.expectedOutcomeAfterReplay,
      `${scenario.name}:expectedOutcomeAfterReplay`,
    )
    assert.equal(scenario.expectedOutcomeAfterReplay, scenario.currentOutcome)
    assert.notEqual(scenario.targetId, scenario.newerOpenTargetId)
    assert.equal(scenario.expectedMustNotAffectNewerTarget, true)
  }

  assert.equal(markReadKeepsActionOpen.before.resolutionStatus, 'open')
  assert.equal(markReadKeepsActionOpen.expectedAfter.read, true)
  assert.equal(markReadKeepsActionOpen.expectedAfter.resolutionStatus, 'open')
})

test('6. Rejected payloads fail their target schema definitions', () => {
  for (const example of conformance.rejected) {
    const validate = getValidator(example.schema)
    assert.equal(
      validate(example.payload),
      false,
      `Expected rejection for "${example.label}" against ${example.schema}`,
    )
  }
})

test('7. Semantic invariants allow filtered gaps and reject non-increasing sequences, mutated duplicates, and cross-scope aggregates', () => {
  const [first, second] = conformance.accepted.clientCatchUpResponse.events
  assert.doesNotThrow(() => checkCatchUpOrder([first, { ...second, sequence: first.sequence + 2 }]))
  assert.throws(
    () => checkCatchUpOrder([first, { ...second, sequence: first.sequence }]),
    /Non-increasing sequence/,
  )
  assert.throws(
    () => checkCatchUpOrder([first, { ...second, sequence: first.sequence - 1 }]),
    /Non-increasing sequence/,
  )
  assert.throws(
    () => checkCatchUpOrder([first, { ...first, summary: 'Mutated duplicate' }]),
    /identical payload/,
  )

  const baseGroup = conformance.accepted.notificationsListResponse.groups[0]
  assert.throws(
    () =>
      assertThreadGroupAggregates({
        ...baseGroup,
        items: [...baseGroup.items, { ...baseGroup.items[0], roleScope: 'designer' }],
      }),
    /AssertionError/,
  )
})

test('8. Shared server-pinned snapshot recovery and nested roleScope checks hold', () => {
  const { accepted } = conformance
  const clientGroup = accepted.notificationsListResponse.groups[0]
  const finalDeliveryItem = clientGroup.items.find(
    item => item.eventType === 'final_delivery.submitted',
  )
  assert.ok(finalDeliveryItem)
  const downgraded = {
    ...finalDeliveryItem,
    classification: 'activity',
    coalescedCount: 2,
  }
  delete downgraded.resolution
  assert.equal(getValidator('NotificationItem')(downgraded), false)

  // Nested roleScope mismatch rejected across all three response schemas.
  assert.equal(
    getValidator('EventCatchUpResponse')({
      ...accepted.clientCatchUpResponse,
      events: [accepted.designerAnalysisFailedEvent],
    }),
    false,
  )
  assert.equal(
    getValidator('TimelineResponse')({
      ...accepted.timelineSnapshotResponse,
      events: [accepted.designerAnalysisFailedEvent],
    }),
    false,
  )
  const designerGroup = {
    ...clientGroup,
    highestUnreadClass: 'activity',
    openActionCount: 0,
    roleScope: 'designer',
    items: clientGroup.items.map(item => {
      const normalized = {
        ...item,
        classification: 'activity',
        roleScope: 'designer',
        workspaceId: conformance.fixtures.designerWorkspaceId,
        destination: {
          ...item.destination,
          path: `/workspace/projects/${item.projectId ?? conformance.fixtures.projectId}#final-delivery`,
          projectId: item.projectId ?? conformance.fixtures.projectId,
        },
      }
      delete normalized.resolution
      return normalized
    }),
  }
  assertValid('NotificationThreadGroup', designerGroup)
  assertThreadGroupAggregates(designerGroup)
  assert.equal(
    getValidator('NotificationsListResponse')({
      ...accepted.notificationsListResponse,
      groups: [designerGroup],
    }),
    false,
  )

  // Published shared server-pinned recovery fixtures.
  const {
    cursorExpiredProblem,
    notificationsPage1,
    notificationsPage2,
    snapshotSequence,
    streamReplayAfterSnapshot,
    timelineSnapshot,
  } = accepted.sharedSnapshotRecovery
  assertValid('CursorExpiredProblem', cursorExpiredProblem)
  assertValid('NotificationsListResponse', notificationsPage1)
  assertValid('NotificationsListResponse', notificationsPage2)
  assertValid('TimelineResponse', timelineSnapshot)
  assertValid('EventCatchUpResponse', streamReplayAfterSnapshot)

  assert.equal(notificationsPage1.snapshotCursor, cursorExpiredProblem.snapshotCursor)
  assert.equal(notificationsPage2.snapshotCursor, cursorExpiredProblem.snapshotCursor)
  assert.equal(timelineSnapshot.snapshotCursor, cursorExpiredProblem.snapshotCursor)

  const page1Threads = notificationsPage1.groups.map(group => group.threadKey)
  const page2Threads = notificationsPage2.groups.map(group => group.threadKey)
  assert.equal(notificationsPage1.hasMore, true)
  assert.ok(notificationsPage1.nextCursor)
  assert.equal(notificationsPage2.hasMore, false)
  assert.equal(new Set([...page1Threads, ...page2Threads]).size, 2)

  for (const page of [notificationsPage1, notificationsPage2]) {
    for (const group of page.groups) {
      assertThreadGroupAggregates(group)
      for (const item of group.items) {
        assert.ok(item.sequence <= snapshotSequence)
      }
    }
  }
  const groupB = notificationsPage2.groups[0]
  assert.equal(groupB.commissionId, timelineSnapshot.commissionId)
  assert.ok(
    groupB.items.some(
      item =>
        item.classification === 'action' &&
        item.resolution?.status === 'open' &&
        item.sequence === 5,
    ),
  )

  for (const event of timelineSnapshot.events) {
    assertEventSemantics(event)
    assert.ok(event.sequence <= snapshotSequence)
  }
  checkCatchUpOrder(timelineSnapshot.events)

  for (const event of streamReplayAfterSnapshot.events) {
    assertEventSemantics(event)
    assert.equal(event.commissionId, timelineSnapshot.commissionId)
    assert.ok(event.sequence > snapshotSequence)
  }
  checkCatchUpOrder(streamReplayAfterSnapshot.events)
  assert.deepStrictEqual(
    streamReplayAfterSnapshot.events.map(event => event.sequence),
    [26],
  )
})
