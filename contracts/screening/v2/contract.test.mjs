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

const messagingDir = new URL('../../messaging/v2/schemas/', import.meta.url)
for (const file of globSync('*.schema.json', { cwd: fileURLToPath(messagingDir) })) {
  ajv.addSchema(readJson(file, messagingDir), file)
}

ajv.addSchema(readJson('./schemas/screening.schema.json'))

const getScreeningValidator = defName => {
  const validate = ajv.getSchema(
    `https://schemas.beresin.example/screening/v2/screening.schema.json#/$defs/${defName}`,
  )
  assert.ok(validate, `Missing screening schema definition: ${defName}`)
  return validate
}

const getMessagingValidator = file => {
  const validate = ajv.getSchema(`https://schemas.beresin.example/messaging/v2/${file}`)
  assert.ok(validate, `Missing messaging schema: ${file}`)
  return validate
}

const assertValid = (validate, value, label) => {
  assert.ok(validate(value), `${label}: ${ajv.errorsText(validate.errors)}`)
}

const assertInvalid = (validate, value, label) => {
  assert.equal(validate(value), false, `Expected rejection for ${label}`)
}

const conformance = readJson('./conformance-cases.json')
const forbiddenKeys = new Set(conformance.forbiddenProjectionKeys)
const SECRET_VALUE_PATTERN = /Bearer\s+[\w.-]+|https?:\/\/[^\s"']+|s3:\/\/[^\s"']+/i
const ZERO_RETRY_CODES = new Set(['AuthorizationDenied', 'StaleInput', 'HardSafetyBlock'])

function scanForbiddenProjectionFields(value, path = '$') {
  if (typeof value === 'string') {
    assert.ok(!SECRET_VALUE_PATTERN.test(value), `Unsafe URL or credential value at ${path}`)
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanForbiddenProjectionFields(item, `${path}[${index}]`))
    return
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      assert.ok(!forbiddenKeys.has(key), `Forbidden key "${key}" leaked at ${path}.${key}`)
      scanForbiddenProjectionFields(entry, `${path}.${key}`)
    }
  }
}

function checkImageRegionOrdering(region, label) {
  assert.ok(region.left < region.right, `${label}: FileRegion requires left < right`)
  assert.ok(region.top < region.bottom, `${label}: FileRegion requires top < bottom`)
  assert.equal('page' in region, false, `${label}: Image FileRegion must omit page`)
}

function checkRunBindings(scenario) {
  const { command, ledger, name, projection, terminalEvent } = scenario
  assert.equal(ledger.commandId, command.commandId, `${name}: ledger commandId mismatch`)
  assert.equal(ledger.runId, command.input.runId, `${name}: ledger runId mismatch`)
  assert.equal(terminalEvent.commandId, command.commandId, `${name}: event commandId mismatch`)
  assert.deepEqual(
    terminalEvent.input,
    command.input,
    `${name}: event changed immutable ordered RunInput`,
  )
  assert.equal(projection.runId, command.input.runId, `${name}: projection runId mismatch`)
  assert.equal(
    projection.commissionId,
    command.input.commissionId,
    `${name}: projection commissionId mismatch`,
  )
  assert.equal(
    projection.workspaceId,
    command.input.workspaceId,
    `${name}: projection workspaceId mismatch`,
  )
}

function checkScreeningChecks(scenario) {
  const { command, name, screeningChecks } = scenario
  const validateCheck = getScreeningValidator('ScreeningCheckRecord')
  for (const check of screeningChecks) {
    assertValid(validateCheck, check, `${name}.screeningCheck`)
    assert.equal(check.runId, command.input.runId, `${name}: screening check runId mismatch`)
    assert.equal(check.commandId, command.commandId, `${name}: screening check commandId mismatch`)
    assert.equal(check.stage, check.target.stage, `${name}: screening stage/target mismatch`)
    if (check.target.evidenceKind === 'ImageObservation') {
      checkImageRegionOrdering(check.target.visionMetadata.region, `${name}.visionRegion`)
    }
  }
}

function indexLedgerAttempts(ledger, name) {
  const byAttemptId = new Map()
  for (const attempt of ledger.extraAttempts) {
    assert.ok(!byAttemptId.has(attempt.attemptId), `${name}: duplicate attemptId in ledger`)
    byAttemptId.set(attempt.attemptId, attempt)
  }
  return byAttemptId
}

function checkRetryStep(step, ledgerByAttemptId, seenAttemptIds, name) {
  const charged = ledgerByAttemptId.get(step.retryAttemptId)
  assert.ok(charged, `${name}: extra attempt must be reserved in canonical retry-budget ledger`)
  assert.equal(charged.operationId, step.operationId, `${name}: retry operationId mismatch`)
  assert.equal(charged.origin, step.retryOrigin, `${name}: retry origin mismatch`)
  assert.equal(charged.reason, step.retryReason, `${name}: retry reason mismatch`)
  assert.ok(!seenAttemptIds.has(step.retryAttemptId), `${name}: retry attemptId reused`)
  seenAttemptIds.add(step.retryAttemptId)
}

function recordVisionStep(step, counts, name) {
  counts.scopedTools += 1
  if (step.outcome === 'Succeeded') {
    counts.visionInspections += 1
    assert.equal(
      step.visionInspectionNumber,
      counts.visionInspections,
      `${name}: Vision inspection numbers must increment without skipping`,
    )
  } else if (step.outcome === 'VisionLimitExceeded') {
    assert.equal(
      counts.visionInspections,
      3,
      `${name}: VisionLimitExceeded requires 3 prior inspections`,
    )
  }
}

function recordInferenceStep(step, counts, proposalLimits, ledger, name) {
  if (step.outcome === 'StepCapExceeded') {
    assert.equal(
      counts.ordinarySteps,
      proposalLimits.maxOrdinaryModelStepsPerRun,
      `${name}: StepCapExceeded requires ordinary step cap to be reached`,
    )
    assert.equal(
      ledger.extraAttempts.length,
      0,
      `${name}: StepCapExceeded must spend zero extra inference calls`,
    )
    return
  }
  counts.ordinarySteps += 1
}

function countSteps(scenario, proposalLimits) {
  const { ledger, name, steps } = scenario
  const validateStep = getScreeningValidator('StepRecord')
  const ledgerByAttemptId = indexLedgerAttempts(ledger, name)
  const seenAttemptIds = new Set()
  const counts = {
    initialScreenings: 0,
    maxDelivery: 1,
    ordinarySteps: 0,
    scopedTools: 0,
    visionInspections: 0,
  }
  let lastSequence = 0

  for (const step of steps) {
    assertValid(validateStep, step, `${name}.step[${step.sequence}]`)
    assert.ok(step.sequence > lastSequence, `${name}: step sequence must strictly increase`)
    lastSequence = step.sequence
    counts.maxDelivery = Math.max(counts.maxDelivery, step.deliveryNumber)

    if (step.stepKind === 'InferenceStep') {
      recordInferenceStep(step, counts, proposalLimits, ledger, name)
    }
    if (step.stepKind === 'InitialScreening') counts.initialScreenings += 1
    if (step.stepKind === 'ScopedToolCall') counts.scopedTools += 1
    if (step.stepKind === 'VisionInspection') recordVisionStep(step, counts, name)
    if (step.stepKind === 'ExtraInferenceAttempt') {
      checkRetryStep(step, ledgerByAttemptId, seenAttemptIds, name)
    }
  }

  assert.equal(
    seenAttemptIds.size,
    ledger.extraAttempts.length,
    `${name}: every ledger charge must correspond to a single step`,
  )
  assert.ok(
    counts.ordinarySteps <= proposalLimits.maxOrdinaryModelStepsPerRun,
    `${name}: ordinary step cap exceeded`,
  )
  assert.ok(counts.visionInspections <= 3, `${name}: #186 Vision inspection cap exceeded`)
  return counts
}

function checkAccountingMatches(accounting, counts, ledger, name) {
  assert.equal(
    accounting.ordinaryStepsUsed,
    counts.ordinarySteps,
    `${name}: ordinaryStepsUsed mismatch`,
  )
  assert.equal(
    accounting.initialScreeningsUsed,
    counts.initialScreenings,
    `${name}: initialScreeningsUsed mismatch`,
  )
  assert.equal(
    accounting.scopedToolCallsUsed,
    counts.scopedTools,
    `${name}: scopedToolCallsUsed mismatch`,
  )
  assert.equal(
    accounting.visionInspectionsUsed,
    counts.visionInspections,
    `${name}: visionInspectionsUsed mismatch`,
  )
  assert.equal(
    accounting.queueDeliveryCount,
    counts.maxDelivery,
    `${name}: queueDeliveryCount mismatch`,
  )
  assert.equal(
    accounting.sharedExtraAttemptsUsed,
    ledger.extraAttempts.length,
    `${name}: sharedExtraAttemptsUsed must equal retry-budget.extraAttempts.length`,
  )
  assert.equal(
    accounting.sharedExtraAttemptsRemaining,
    2 - ledger.extraAttempts.length,
    `${name}: sharedExtraAttemptsRemaining mismatch`,
  )
}

function checkGatesAndOutcome(scenario) {
  const { flags, ledger, name, projection, screeningChecks, terminalEvent } = scenario
  const inputPassed = screeningChecks.some(
    c => c.stage === 'InitialInput' && c.verdict === 'Passed',
  )
  const outputPassed = screeningChecks.some(
    c => c.stage === 'AutonomousOutput' && c.verdict === 'Passed',
  )
  const hardBlocked = screeningChecks.some(c => c.verdict === 'HardBlock')
  const riskyChecks = screeningChecks.filter(c => c.stage === 'RiskyToolResult')

  if (flags.mainModelDispatched) {
    assert.ok(inputPassed, `${name}: main model dispatched without Passed InitialInput screening`)
  }
  if (flags.riskyToolResultConsumed) {
    assert.ok(
      riskyChecks.length > 0 && riskyChecks.every(c => c.verdict === 'Passed'),
      `${name}: risky tool result consumed without Passed RiskyToolResult screening`,
    )
  }
  if (flags.autonomousOutputPublished) {
    assert.ok(outputPassed, `${name}: autonomous output published without Passed AutonomousOutput`)
    assert.ok(!hardBlocked, `${name}: autonomous output published despite HardBlock`)
  }

  if (terminalEvent.type === 'CommissionAnalysisFailed') {
    const { code } = terminalEvent.payload
    assert.equal(projection.status, 'Failed', `${name}: failed event requires Failed projection`)
    assert.deepEqual(
      projection.terminalOutcome.failure,
      terminalEvent.payload,
      `${name}: projection failure must match canonical CommissionAnalysisFailed payload`,
    )
    assert.equal(projection.manualFallback.draftPreserved, true, `${name}: Draft must be preserved`)
    assert.equal(
      projection.manualFallback.autonomousContentSent,
      false,
      `${name}: no autonomous content may be sent on failure`,
    )
    if (ZERO_RETRY_CODES.has(code)) {
      assert.equal(
        ledger.extraAttempts.length,
        0,
        `${name}: ${code} must spend zero extra inference calls`,
      )
    }
  }

  assert.equal(flags.lateResultApplied, false, `${name}: late timeout result must never apply`)
  assert.equal(
    flags.duplicateEffectCommitted,
    false,
    `${name}: replay must never commit duplicate business effects`,
  )
}

function checkExecutionScenario(scenario, proposalLimits) {
  const { command, ledger, name, projection, terminalEvent } = scenario
  assertValid(getMessagingValidator('AnalyzeCommission.schema.json'), command, `${name}.command`)
  assertValid(getMessagingValidator('retry-budget.schema.json'), ledger, `${name}.ledger`)
  assertValid(
    getMessagingValidator(`${terminalEvent.type}.schema.json`),
    terminalEvent,
    `${name}.terminalEvent`,
  )
  assertValid(
    getScreeningValidator('DesignerAnalysisActivityProjection'),
    projection,
    `${name}.projection`,
  )

  scanForbiddenProjectionFields(projection)
  checkRunBindings(scenario)
  checkScreeningChecks(scenario)
  const counts = countSteps(scenario, proposalLimits)
  checkAccountingMatches(projection.accounting, counts, ledger, name)
  checkGatesAndOutcome(scenario)
}

test('profile proposal manifest keeps settled caps separate from unapproved roles and limits', () => {
  const manifest = conformance.profileProposal
  assertValid(getScreeningValidator('ProfileProposalManifest'), manifest, 'profileProposal')

  assert.equal(manifest.approvalStatus, 'ProposedForLeadReview')
  assert.equal(manifest.settledCaps.maxSharedExtraInferenceCalls, 2)
  assert.equal(manifest.settledCaps.maxVisionInspectionsPerRun, 3)

  const roles = new Set(manifest.proposedProfiles.map(entry => entry.role))
  assert.deepEqual(
    roles,
    new Set(['CommissionAnalysisMain', 'GuardrailScreener', 'VisionEvidenceInspector']),
  )

  const mainProfile = manifest.proposedProfiles.find(e => e.role === 'CommissionAnalysisMain')
  const guardrailProfile = manifest.proposedProfiles.find(e => e.role === 'GuardrailScreener')
  assert.ok(mainProfile.distinctFrom.includes('GuardrailScreener'))
  assert.ok(guardrailProfile.distinctFrom.includes('CommissionAnalysisMain'))

  for (const profile of manifest.proposedProfiles) {
    assert.equal(profile.providerApproved, false)
    assert.equal(profile.providerId, null)
    assert.equal(profile.modelId, null)
    assert.equal(profile.dataTermsApproved, false)
  }
})

for (const scenario of conformance.scenarios) {
  test(`accepted scenario: ${scenario.name}`, () => {
    checkExecutionScenario(scenario, conformance.profileProposal.proposedOrdinaryLimits)
  })
}

for (const rejection of conformance.schemaRejections) {
  test(`schema rejection: ${rejection.name}`, () => {
    assertInvalid(getScreeningValidator(rejection.def), rejection.value, rejection.name)
  })
}

test('rejects unscreened input dispatch, unscreened risky tool consumption, and unscreened output', () => {
  const base = conformance.scenarios.find(s => s.name === 'safeCompletedWithVision')
  const limits = conformance.profileProposal.proposedOrdinaryLimits

  const unscreenedInput = structuredClone(base)
  unscreenedInput.screeningChecks = unscreenedInput.screeningChecks.filter(
    c => c.stage !== 'InitialInput',
  )
  assert.throws(
    () => checkExecutionScenario(unscreenedInput, limits),
    /main model dispatched without Passed InitialInput screening/,
  )

  const unscreenedTool = structuredClone(base)
  unscreenedTool.screeningChecks = unscreenedTool.screeningChecks.map(c =>
    c.stage === 'RiskyToolResult'
      ? { ...c, reasonCode: 'ProviderUnavailable', verdict: 'Unavailable' }
      : c,
  )
  assert.throws(
    () => checkExecutionScenario(unscreenedTool, limits),
    /risky tool result consumed without Passed RiskyToolResult screening/,
  )

  const unscreenedOutput = structuredClone(base)
  unscreenedOutput.screeningChecks = unscreenedOutput.screeningChecks.filter(
    c => c.stage !== 'AutonomousOutput',
  )
  assert.throws(
    () => checkExecutionScenario(unscreenedOutput, limits),
    /autonomous output published without Passed AutonomousOutput/,
  )
})

test('rejects retry spending on denied access, hard block, and unrecorded ledger charges', () => {
  const limits = conformance.profileProposal.proposedOrdinaryLimits

  const unrecorded = structuredClone(
    conformance.scenarios.find(s => s.name === 'hardSafetyBlockOnRiskyToolResult'),
  )
  unrecorded.ledger.extraAttempts.push({
    attemptId: '80000000-0000-4000-8000-000000000399',
    operationId: '90000000-0000-4000-8000-000000000343',
    origin: 'Mastra',
    reason: 'CorrectableGuardrailRejection',
  })
  unrecorded.projection.accounting.sharedExtraAttemptsUsed = 1
  unrecorded.projection.accounting.sharedExtraAttemptsRemaining = 1
  assert.throws(
    () => checkExecutionScenario(unrecorded, limits),
    /every ledger charge must correspond to a single step/,
  )

  const denied = structuredClone(
    conformance.scenarios.find(s => s.name === 'deniedAccessZeroRetries'),
  )
  denied.ledger.extraAttempts.push({
    attemptId: '80000000-0000-4000-8000-000000000398',
    operationId: '90000000-0000-4000-8000-000000000351',
    origin: 'Provider',
    reason: 'Timeout',
  })
  denied.steps.push({
    deliveryNumber: 1,
    operationId: '90000000-0000-4000-8000-000000000351',
    outcome: 'Timeout',
    retryAttemptId: '80000000-0000-4000-8000-000000000398',
    retryBudgetSlotUsed: true,
    retryOrigin: 'Provider',
    retryReason: 'Timeout',
    sequence: 2,
    stepKind: 'ExtraInferenceAttempt',
  })
  denied.projection.accounting.sharedExtraAttemptsUsed = 1
  denied.projection.accounting.sharedExtraAttemptsRemaining = 1
  assert.throws(
    () => checkExecutionScenario(denied, limits),
    /AuthorizationDenied must spend zero extra inference calls/,
  )
})

test('rejects forbidden secrets, prompts, URLs, and reordered RunInput', () => {
  const base = conformance.scenarios.find(s => s.name === 'safeCompletedWithVision')

  assert.throws(
    () => scanForbiddenProjectionFields({ ...base.projection, internalRepairFeedback: 'leak' }),
    /Forbidden key "internalRepairFeedback"/,
  )
  assert.throws(
    () =>
      scanForbiddenProjectionFields({
        note: 'https://storage.internal.example/signed?token=abc',
      }),
    /Unsafe URL or credential value/,
  )
  assert.throws(
    () => scanForbiddenProjectionFields({ note: 'Bearer synthetic-secret-value' }),
    /Unsafe URL or credential value/,
  )

  const reordered = structuredClone(base)
  reordered.terminalEvent.input.selectedSources.reverse()
  assert.throws(
    () => checkExecutionScenario(reordered, conformance.profileProposal.proposedOrdinaryLimits),
    /event changed immutable ordered RunInput/,
  )
})

test('rejects inverted Vision FileRegion coordinates and Vision cap overrun', () => {
  const limits = conformance.profileProposal.proposedOrdinaryLimits
  const base = structuredClone(
    conformance.scenarios.find(s => s.name === 'safeCompletedWithVision'),
  )
  const visionCheck = base.screeningChecks.find(c => c.target.evidenceKind === 'ImageObservation')
  visionCheck.target.visionMetadata.region.left = 0.9
  visionCheck.target.visionMetadata.region.right = 0.2
  assert.throws(() => checkExecutionScenario(base, limits), /FileRegion requires left < right/)

  const visionCap = structuredClone(
    conformance.scenarios.find(s => s.name === 'ordinaryStepCapAndVisionCapSeparateFromRetries'),
  )
  const extraStep = structuredClone(visionCap.steps[3])
  extraStep.sequence = 8
  extraStep.operationId = '90000000-0000-4000-8000-000000000389'
  extraStep.visionInspectionNumber = 3
  visionCap.steps.push(extraStep)
  assert.throws(
    () => checkExecutionScenario(visionCap, limits),
    /Vision inspection numbers must increment without skipping/,
  )
})

test('rejects ordinary step count exceeding the proposed cap', () => {
  const limits = conformance.profileProposal.proposedOrdinaryLimits
  const scenario = structuredClone(
    conformance.scenarios.find(s => s.name === 'safeCompletedWithVision'),
  )
  for (let i = 0; i < limits.maxOrdinaryModelStepsPerRun; i += 1) {
    scenario.steps.push({
      deliveryNumber: 1,
      operationId: `91000000-0000-4000-8000-0000000003${String(i).padStart(2, '0')}`,
      outcome: 'Succeeded',
      retryBudgetSlotUsed: false,
      sequence: 9 + i,
      stepKind: 'InferenceStep',
    })
  }
  assert.throws(() => checkExecutionScenario(scenario, limits), /ordinary step cap exceeded/)
})
