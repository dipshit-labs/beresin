import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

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

const serviceAuthoringSchema = readJson(
  '../../service-authoring/v2/schemas/service-authoring.schema.json',
)
const requestFormSchema = readJson('../../request-form/v2/schemas/request-form.schema.json')
const lexicalTermsSchema = readJson('../../service-authoring/v2/schemas/lexical-terms.schema.json')
ajv.addSchema(requestFormSchema)
ajv.addSchema(lexicalTermsSchema)
ajv.addSchema(serviceAuthoringSchema)
ajv.addSchema(
  serviceAuthoringSchema,
  'https://schemas.beresin.example/service-authoring/v2/schemas/service-authoring.schema.json',
)

const clarificationSchema = readJson('./schemas/clarification.schema.json')
ajv.addSchema(clarificationSchema)

const validateDef = name => {
  const validate = ajv.getSchema(`${clarificationSchema.$id}#/$defs/${name}`)
  assert.ok(validate, `Missing schema definition: ${name}`)
  return validate
}

const assertValid = (name, data, label = name) => {
  const validate = validateDef(name)
  assert.ok(validate(data), `${label}: ${ajv.errorsText(validate.errors)}`)
}

const assertRejected = (name, data, label = name) => {
  const validate = validateDef(name)
  assert.equal(validate(data), false, `Expected ${label} to be rejected`)
}

const validateAnalysisResult = ajv.getSchema(
  'https://schemas.beresin.example/messaging/v2/analysis-result.schema.json',
)
assert.ok(validateAnalysisResult, 'Missing messaging v2 analysis-result validator')

const fixtures = readJson('./conformance-cases.json')

const FORBIDDEN_CLIENT_KEYS = new Set([
  'activeRun',
  'autonomousRoundUsed',
  'basedOnSuggestedQuestionId',
  'boundSources',
  'changeGroups',
  'citations',
  'findings',
  'origin',
  'originCommandId',
  'originRunId',
  'policyOnlyFeeSuggestions',
  'reason',
  'requiredActions',
  'runs',
  'serviceBasis',
  'suggestedQuestions',
  'workspaceId',
])

function assertNoForbiddenKeys(node, forbidden, path = '$') {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    node.forEach((item, index) => assertNoForbiddenKeys(item, forbidden, `${path}[${index}]`))
    return
  }
  for (const [key, value] of Object.entries(node)) {
    assert.equal(forbidden.has(key), false, `Forbidden key leaked at ${path}.${key}`)
    assertNoForbiddenKeys(value, forbidden, `${path}.${key}`)
  }
}

function checkEvidenceRecord(record) {
  const { citation, verifiedSnapshot, sourceFreshness, latestSourceRevision, attribution } = record
  assert.equal(
    citation.locator.kind,
    verifiedSnapshot.kind,
    `Snapshot kind must match citation locator kind for ${record.citationId}`,
  )
  if (citation.locator.kind === 'Field' || citation.locator.kind === 'CalculationLine') {
    assert.equal(
      citation.locator.pointer,
      verifiedSnapshot.pointer,
      `Snapshot pointer must match citation locator pointer for ${record.citationId}`,
    )
  }
  if (citation.locator.kind === 'Block') {
    assert.equal(citation.locator.blockId, verifiedSnapshot.blockId)
    assert.equal(citation.locator.quote, verifiedSnapshot.quote)
    assert.ok(
      verifiedSnapshot.passage.includes(citation.locator.quote),
      `Block passage must contain exact quote for ${record.citationId}`,
    )
  }
  if (citation.locator.kind === 'FileRegion') {
    assert.ok(citation.locator.left < citation.locator.right, 'FileRegion left must precede right')
    assert.ok(citation.locator.top < citation.locator.bottom, 'FileRegion top must precede bottom')
    assert.equal(
      citation.locator.page,
      verifiedSnapshot.page,
      `FileRegion snapshot page must match citation locator for ${record.citationId}`,
    )
    assert.equal(
      citation.locator.left,
      verifiedSnapshot.left,
      `FileRegion snapshot left must match citation locator for ${record.citationId}`,
    )
    assert.equal(
      citation.locator.top,
      verifiedSnapshot.top,
      `FileRegion snapshot top must match citation locator for ${record.citationId}`,
    )
    assert.equal(
      citation.locator.right,
      verifiedSnapshot.right,
      `FileRegion snapshot right must match citation locator for ${record.citationId}`,
    )
    assert.equal(
      citation.locator.bottom,
      verifiedSnapshot.bottom,
      `FileRegion snapshot bottom must match citation locator for ${record.citationId}`,
    )
  }
  if (sourceFreshness === 'superseded' && 'revision' in citation.source) {
    assert.ok(
      latestSourceRevision > citation.source.revision,
      'latestSourceRevision must exceed cited revision',
    )
  }
  if (citation.source.kind === 'DesignerInstruction' || citation.source.kind === 'InternalNote') {
    assert.equal(
      attribution.actor,
      'designer',
      `${citation.source.kind} must be attributed to designer, never client`,
    )
  }
}

function checkRoundQuestions(questions) {
  const questionIds = new Set()
  const questionTexts = new Set()
  for (const [idx, q] of questions.entries()) {
    assert.equal(q.order, idx, 'Question order must be contiguous starting at 0')
    assert.equal(questionIds.has(q.questionId), false, 'Duplicate questionId in round')
    assert.equal(questionTexts.has(q.text), false, 'Duplicate question text in round')
    questionIds.add(q.questionId)
    questionTexts.add(q.text)
  }
  return questionIds
}

function checkAnsweredRound(round, questionIds, runsById, expectedReplies) {
  const answeredIds = new Set()
  for (const answer of round.answers) {
    assert.ok(questionIds.has(answer.questionId), 'Answer references unknown questionId')
    assert.equal(answeredIds.has(answer.questionId), false, 'Duplicate answer for questionId')
    answeredIds.add(answer.questionId)
  }
  const expectedUnanswered = [...questionIds].filter(id => !answeredIds.has(id))
  assert.deepEqual(
    [...round.unansweredQuestionIds].toSorted(),
    expectedUnanswered.toSorted(),
    'unansweredQuestionIds must exactly match omitted questions',
  )
  assert.notEqual(
    round.disposition.triggeredRunId,
    round.originRunId,
    'Reply must start a fresh Analysis Run, never resume the origin run',
  )
  if (round.originCommandId) {
    assert.notEqual(round.disposition.triggeredCommandId, round.originCommandId)
  }
  assert.equal(
    round.disposition.replyRevision,
    round.replyRevision,
    'Answered disposition replyRevision must match round replyRevision',
  )
  const triggeredRun = runsById.get(round.disposition.triggeredRunId)
  assert.ok(
    triggeredRun,
    `Answered disposition triggeredRunId must exist in runs: ${round.disposition.triggeredRunId}`,
  )
  assert.ok(triggeredRun.commandId, 'Triggered run must have a commandId')
  assert.equal(
    triggeredRun.commandId,
    round.disposition.triggeredCommandId,
    'Answered disposition triggeredCommandId must match triggered run commandId',
  )
  assert.deepEqual(
    triggeredRun.input.replies,
    expectedReplies,
    'Triggered run input replies must match ordered committed replies through this round',
  )
  assert.equal(
    triggeredRun.input.autonomousRoundAvailable,
    false,
    'Reply-triggered run must have autonomousRoundAvailable set to false',
  )
}

function checkClarificationHistory(projection) {
  const rounds = projection.clarifications
  const roundIds = new Map()
  const runsById = new Map(projection.runs.map(run => [run.runId, run]))
  const committedReplies = []
  let pendingCount = 0
  let autonomousCount = 0
  let previousRoundNumber = 0

  for (const round of rounds) {
    assert.ok(round.roundNumber > previousRoundNumber, 'roundNumber must strictly increase')
    previousRoundNumber = round.roundNumber
    assert.equal(roundIds.has(round.clarificationId), false, 'Duplicate clarificationId')
    roundIds.set(round.clarificationId, round)

    if (round.status === 'pending') pendingCount += 1
    if (round.sender === 'commission_agent') autonomousCount += 1

    const questionIds = checkRoundQuestions(round.questions)
    if (round.status === 'answered') {
      committedReplies.push({
        clarificationId: round.clarificationId,
        replyRevision: round.replyRevision,
      })
      checkAnsweredRound(round, questionIds, runsById, committedReplies)
    }
  }

  for (const round of rounds) {
    const replacedBy = round.disposition?.replacedByClarificationId
    if (round.status === 'bypassed' && replacedBy) {
      const replacement = roundIds.get(replacedBy)
      assert.ok(replacement, 'replacedByClarificationId must exist in history')
      assert.ok(
        replacement.roundNumber > round.roundNumber,
        'Replacement round must have a higher roundNumber',
      )
    }
  }

  assert.ok(pendingCount <= 1, 'At most one Clarification round may be pending')
  assert.ok(autonomousCount <= 1, 'At most one autonomous Clarification round is allowed')
  assert.equal(
    projection.autonomousRoundUsed,
    autonomousCount > 0,
    'autonomousRoundUsed must match history',
  )
  assert.deepEqual(
    projection.orderedCommittedReplies,
    committedReplies,
    'orderedCommittedReplies must match answered rounds in order',
  )
  assert.equal(
    projection.pendingClarificationId,
    rounds.find(r => r.status === 'pending')?.clarificationId,
    'pendingClarificationId must match the single pending round',
  )
}

const CALCULATION_SOURCE_KINDS = new Set(['QuoteCalculation', 'ScheduleCalculation'])

function checkLatestResult(latestResult) {
  const citationMap = new Map()
  for (const record of latestResult.citations) {
    assert.equal(citationMap.has(record.citationId), false, 'Duplicate citationId')
    citationMap.set(record.citationId, record)
    checkEvidenceRecord(record)
  }
  for (const src of latestResult.boundSources) {
    if (src.source.kind === 'DesignerInstruction' || src.source.kind === 'InternalNote') {
      assert.equal(
        src.attribution.actor,
        'designer',
        `Bound ${src.source.kind} must attribute to designer`,
      )
    }
    if (src.freshness === 'superseded' && 'revision' in src.source) {
      assert.ok(src.latestRevision > src.source.revision)
    }
  }
  const checkIds = ids => {
    for (const id of ids) assert.ok(citationMap.has(id), `Unresolved citationId: ${id}`)
  }
  for (const f of latestResult.findings) {
    checkIds(f.citationIds)
    if (f.kind === 'Calculation') {
      assert.ok(
        f.citationIds.some(id =>
          CALCULATION_SOURCE_KINDS.has(citationMap.get(id).citation.source.kind),
        ),
        'Calculation finding must cite a QuoteCalculation or ScheduleCalculation source',
      )
    }
  }
  for (const u of latestResult.unknowns) checkIds(u.citationIds)
  for (const a of latestResult.requiredActions) checkIds(a.citationIds)
  for (const p of latestResult.policyOnlyFeeSuggestions) {
    checkIds(p.citationIds)
    if (p.feeKind === 'documented_policy_fee') {
      assert.ok(
        p.citationIds.some(id => citationMap.get(id).citation.source.kind === 'ServicePolicy'),
        'documented_policy_fee must cite a ServicePolicy source',
      )
    }
  }
}

function checkDesignerProjection(projection) {
  assertValid('DesignerAnalysisProjection', projection)
  checkClarificationHistory(projection)

  const { serviceBasis } = projection
  assert.equal(
    projection.newerServiceRevisionAvailable,
    serviceBasis.latestServiceRevision > serviceBasis.activeBasis.serviceRevision,
  )
  const firstRun = projection.runs[0]
  if (firstRun) {
    assert.equal(firstRun.input.serviceId, serviceBasis.submittedBasis.serviceId)
    assert.equal(firstRun.input.serviceRevision, serviceBasis.submittedBasis.serviceRevision)
  }
  if (projection.latestResult) {
    checkLatestResult(projection.latestResult)
  }
}

test('authorized Designer projection satisfies schema, lifecycle, attribution, and evidence invariants', () => {
  checkDesignerProjection(fixtures.designerProjectionValid)
})

function toClientRoundView(round) {
  const view = {
    clarificationId: round.clarificationId,
    roundNumber: round.roundNumber,
    status: round.status,
    ...(round.language !== undefined ? { language: round.language } : {}),
    askedAt: round.askedAt,
    questions: round.questions.map(({ order, questionId, text }) => ({
      order,
      questionId,
      text,
    })),
  }
  if (round.status === 'answered') {
    view.replyRevision = round.replyRevision
    view.repliedAt = round.repliedAt
    view.answers = round.answers.map(({ questionId, text }) => ({ questionId, text }))
    view.unansweredQuestionIds = round.unansweredQuestionIds
  }
  if (round.status === 'bypassed' || round.status === 'closed') {
    view.endedAt = round.disposition.actedAt
  }
  return view
}

function checkClientProjection(clientProjection, designerProjection) {
  assertValid('ClientClarificationProjection', clientProjection)
  assertNoForbiddenKeys(clientProjection, FORBIDDEN_CLIENT_KEYS)

  const expectedRounds = designerProjection.clarifications.map(toClientRoundView)
  const expectedPending = expectedRounds.find(r => r.status === 'pending')
  const expectedHistory = expectedRounds.filter(r => r.status !== 'pending')

  assert.deepEqual(
    clientProjection.pendingClarification,
    expectedPending,
    'Client pendingClarification must match the pending Designer round',
  )
  assert.deepEqual(
    clientProjection.clarificationHistory,
    expectedHistory,
    'Client clarificationHistory must match non-pending Designer rounds',
  )
}

test('Client projection is strictly redacted and matches sent Clarification rounds', () => {
  checkClientProjection(fixtures.clientProjectionValid, fixtures.designerProjectionValid)
})

test('superseded ServicePolicy citation remains readable with historicalPreserved and newer revision flag', () => {
  assertValid('CitationInspectionResponse', fixtures.citationInspectionSuperseded)
  checkEvidenceRecord(fixtures.citationInspectionSuperseded)
  assert.equal(fixtures.citationInspectionSuperseded.sourceFreshness, 'superseded')
  assert.equal(fixtures.citationInspectionSuperseded.historicalPreserved, true)
  assert.equal(
    fixtures.citationInspectionSuperseded.latestSourceRevision >
      fixtures.citationInspectionSuperseded.citation.source.revision,
    true,
  )
})

test('operation request and response payloads conform and reply acknowledgment is redacted', () => {
  assertValid('SendDesignerClarificationRequest', fixtures.operations.sendDesignerRoundValid)
  assertValid('SubmitClarificationReplyRequest', fixtures.operations.submitPartialReplyValid)
  assertValid('ClarificationReplyAcceptedResponse', fixtures.operations.replyAcceptedRedactedValid)
  assertNoForbiddenKeys(fixtures.operations.replyAcceptedRedactedValid, FORBIDDEN_CLIENT_KEYS)
  assertValid('BypassClarificationRequest', fixtures.operations.bypassValid)
  assertValid('CloseClarificationRequest', fixtures.operations.closeValid)
  assertValid('RerunAnalysisRequest', fixtures.operations.rerunPreserveBasisValid)
  assertValid('RerunAnalysisRequest', fixtures.operations.rerunExplicitRebaseValid)
  assertValid(
    'InternalEvidenceVerificationRequest',
    fixtures.operations.internalVerifyCitationsValid,
  )
  assertValid(
    'InternalEvidenceVerificationResponse',
    fixtures.operations.internalVerifyCitationsResponseValid,
  )
})

test('clear sales brief and infeasible fixed date results conform to canonical messaging v2 schema', () => {
  for (const [name, scenario] of [
    ['clearSalesBrief', fixtures.scenarios.clearSalesBrief],
    ['infeasibleFixedDate', fixtures.scenarios.infeasibleFixedDate],
  ]) {
    assert.ok(
      validateAnalysisResult(scenario.result),
      `${name}: ${ajv.errorsText(validateAnalysisResult.errors)}`,
    )
  }
  assert.equal(fixtures.scenarios.clearSalesBrief.result.unknowns.length, 0)
  assert.equal(fixtures.scenarios.clearSalesBrief.result.suggestedQuestions.length, 0)
  assert.equal(fixtures.scenarios.infeasibleFixedDate.result.suggestedQuestions.length, 0)
  assert.equal(
    fixtures.scenarios.infeasibleFixedDate.result.findings[0].citations[0].source.kind,
    'ScheduleCalculation',
  )
})

function checkEventDispositions(
  events,
  orderedRunIds = [fixtures.ids.run1Id, fixtures.ids.run2Id],
) {
  const runOrder = new Map(orderedRunIds.map((runId, index) => [runId, index]))
  let currentRunId = events[0]?.runId
  let highestStartedRunRank = runOrder.get(currentRunId)
  for (const [idx, event] of events.entries()) {
    const eventRank = runOrder.get(event.runId)
    const currentRank = runOrder.get(currentRunId)
    assert.ok(eventRank !== undefined, `Unknown runId in event ${idx}: ${event.runId}`)
    assert.ok(currentRank !== undefined, `Unknown currentRunId: ${currentRunId}`)
    assert.ok(highestStartedRunRank !== undefined, `Unknown highest started run for event ${idx}`)
    if (event.type === 'CommissionAnalysisStarted' && eventRank > highestStartedRunRank) {
      highestStartedRunRank = eventRank
      currentRunId = event.runId
    }
    if (event.runId !== currentRunId) {
      assert.equal(
        event.expectedDisposition,
        'Ignored',
        `Stale event ${idx} (${event.type} for ${event.runId}) after ${currentRunId} started must be Ignored`,
      )
    } else {
      assert.equal(
        event.expectedDisposition,
        'Applied',
        `Current-run event ${idx} (${event.type} for ${event.runId}) must be Applied`,
      )
    }
  }
}

test('bypass/replace, stale submit problem, and late event dispositions match contract rules', () => {
  const { events, staleSubmitProblem } = fixtures.scenarios.bypassReplaceAndLateEvent
  assertValid('Problem', staleSubmitProblem)
  assert.equal(staleSubmitProblem.status, 409)
  assert.equal(staleSubmitProblem.code, 'clarification_not_pending')
  checkEventDispositions(events)
})

test('all documented RFC 9457 error problems conform to schema', () => {
  for (const [name, problem] of Object.entries(fixtures.problems)) {
    assertValid('Problem', problem, name)
  }
})

test('cross-field invariants reject off-platform client attribution, quote mismatch, inverted region, and duplicate pending round', () => {
  const badAttribution = structuredClone(fixtures.designerProjectionValid)
  badAttribution.latestResult.boundSources.find(
    s => s.source.kind === 'DesignerInstruction',
  ).attribution.actor = 'client'
  assert.throws(() => checkDesignerProjection(badAttribution), /must attribute to designer/)

  const badQuote = structuredClone(fixtures.citationInspectionSuperseded)
  badQuote.verifiedSnapshot.passage = 'Different text with no matching quote.'
  assert.throws(() => checkEvidenceRecord(badQuote), /must contain exact quote/)

  const invertedRegion = structuredClone(fixtures.designerProjectionValid)
  const regionCitation = invertedRegion.latestResult.citations.find(
    c => c.citation.locator.kind === 'FileRegion',
  )
  regionCitation.citation.locator.left = 0.8
  regionCitation.citation.locator.right = 0.2
  assert.throws(() => checkDesignerProjection(invertedRegion), /left must precede right/)

  const twoPending = structuredClone(fixtures.designerProjectionValid)
  twoPending.clarifications[1] = {
    ...twoPending.clarifications[1],
    status: 'pending',
  }
  delete twoPending.clarifications[1].disposition
  assert.throws(() => checkDesignerProjection(twoPending), /At most one Clarification round/)

  const badPartial = structuredClone(fixtures.designerProjectionValid)
  badPartial.clarifications[0].unansweredQuestionIds = []
  assert.throws(
    () => checkDesignerProjection(badPartial),
    /unansweredQuestionIds must exactly match/,
  )

  const resumedRun = structuredClone(fixtures.designerProjectionValid)
  resumedRun.clarifications[0].disposition.triggeredRunId = resumedRun.clarifications[0].originRunId
  assert.throws(() => checkDesignerProjection(resumedRun), /fresh Analysis Run/)

  const badFieldPointer = structuredClone(fixtures.designerProjectionValid)
  const fieldCitation = badFieldPointer.latestResult.citations.find(
    c => c.citation.locator.kind === 'Field',
  )
  fieldCitation.verifiedSnapshot.pointer = '/differentField'
  assert.throws(() => checkDesignerProjection(badFieldPointer), /Snapshot pointer must match/)

  const badCalcPointer = structuredClone(fixtures.designerProjectionValid)
  const calcCitation = badCalcPointer.latestResult.citations.find(
    c => c.citation.locator.kind === 'CalculationLine',
  )
  calcCitation.verifiedSnapshot.pointer = '/dates/differentDate'
  assert.throws(() => checkDesignerProjection(badCalcPointer), /Snapshot pointer must match/)

  const badRegionSnapshot = structuredClone(fixtures.designerProjectionValid)
  const regionSnapshot = badRegionSnapshot.latestResult.citations.find(
    c => c.citation.locator.kind === 'FileRegion',
  )
  regionSnapshot.verifiedSnapshot.left = 0.9
  regionSnapshot.verifiedSnapshot.right = 0.2
  assert.throws(
    () => checkDesignerProjection(badRegionSnapshot),
    /FileRegion snapshot left must match/,
  )

  const badReplyRevision = structuredClone(fixtures.designerProjectionValid)
  badReplyRevision.clarifications[0].disposition.replyRevision = 2
  assert.throws(() => checkDesignerProjection(badReplyRevision), /replyRevision must match/)

  const missingTriggeredRun = structuredClone(fixtures.designerProjectionValid)
  missingTriggeredRun.clarifications[0].disposition.triggeredRunId =
    '99999999-0000-4000-8000-000000000099'
  assert.throws(
    () => checkDesignerProjection(missingTriggeredRun),
    /triggeredRunId must exist in runs/,
  )

  const mismatchedCommand = structuredClone(fixtures.designerProjectionValid)
  mismatchedCommand.clarifications[0].disposition.triggeredCommandId =
    '99999999-0000-4000-8000-000000000098'
  assert.throws(() => checkDesignerProjection(mismatchedCommand), /triggeredCommandId must match/)

  const missingReplyInRun = structuredClone(fixtures.designerProjectionValid)
  missingReplyInRun.runs[1].input.replies = []
  assert.throws(
    () => checkDesignerProjection(missingReplyInRun),
    /input replies must match ordered committed replies/,
  )

  const badAutonomousFlag = structuredClone(fixtures.designerProjectionValid)
  badAutonomousFlag.runs[1].input.autonomousRoundAvailable = true
  assert.throws(
    () => checkClarificationHistory(badAutonomousFlag),
    /autonomousRoundAvailable set to false/,
  )

  const badCalcCitation = structuredClone(fixtures.designerProjectionValid)
  const briefCitationId = badCalcCitation.latestResult.citations.find(
    c => c.citation.source.kind === 'Brief',
  ).citationId
  badCalcCitation.latestResult.findings.find(f => f.kind === 'Calculation').citationIds = [
    briefCitationId,
  ]
  assert.throws(
    () => checkDesignerProjection(badCalcCitation),
    /Calculation finding must cite a QuoteCalculation or ScheduleCalculation source/,
  )

  const emptyClientHistory = structuredClone(fixtures.clientProjectionValid)
  emptyClientHistory.clarificationHistory = []
  delete emptyClientHistory.pendingClarification
  assert.throws(
    () => checkClientProjection(emptyClientHistory, fixtures.designerProjectionValid),
    /pendingClarification must match/,
  )

  const tamperedClientAnswer = structuredClone(fixtures.clientProjectionValid)
  tamperedClientAnswer.clarificationHistory[0].answers[0].text = 'Different answer'
  assert.throws(
    () => checkClientProjection(tamperedClientAnswer, fixtures.designerProjectionValid),
    /clarificationHistory must match/,
  )

  const appliedLateEvent = structuredClone(fixtures.scenarios.bypassReplaceAndLateEvent.events)
  appliedLateEvent.at(-1).expectedDisposition = 'Applied'
  assert.throws(() => checkEventDispositions(appliedLateEvent), /must be Ignored/)

  const delayedStartEvents = [
    ...structuredClone(fixtures.scenarios.bypassReplaceAndLateEvent.events),
    {
      type: 'CommissionAnalysisStarted',
      expectedDisposition: 'Ignored',
      runId: fixtures.ids.run1Id,
    },
    {
      type: 'CommissionAnalysisCompleted',
      expectedDisposition: 'Ignored',
      runId: fixtures.ids.run1Id,
    },
    {
      type: 'CommissionAnalysisCompleted',
      expectedDisposition: 'Applied',
      runId: fixtures.ids.run2Id,
    },
  ]
  checkEventDispositions(delayedStartEvents)

  const appliedDelayedStart = structuredClone(delayedStartEvents)
  appliedDelayedStart[4].expectedDisposition = 'Applied'
  assert.throws(() => checkEventDispositions(appliedDelayedStart), /must be Ignored/)

  const appliedAfterDelayedStart = structuredClone(delayedStartEvents)
  appliedAfterDelayedStart[5].expectedDisposition = 'Applied'
  assert.throws(() => checkEventDispositions(appliedAfterDelayedStart), /must be Ignored/)
})

for (const { description, def, value } of fixtures.rejectedSchemaCases) {
  test(`rejects invalid schema case: ${description}`, () => {
    assertRejected(def, value, description)
  })
}
