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
const ZERO_RETRY_STEP_OUTCOMES = new Map([
  ['AuthorizationDenied', 'Denied'],
  ['StaleInput', 'Stale'],
  ['HardSafetyBlock', 'HardBlock'],
])
const UNCHARGED_VISION_OUTCOMES = new Set(['Denied', 'Stale', 'VisionLimitExceeded'])
const EXPECTED_OUTPUT_KIND = new Map([
  ['CommissionAnalysisCompleted', 'CompletedRecommendation'],
  ['CommissionClarificationNeeded', 'ClarificationQuestions'],
])
const TERMINAL_PROJECTION_STATUS = new Map([
  ['CommissionAnalysisCompleted', 'Completed'],
  ['CommissionClarificationNeeded', 'WaitingClarification'],
  ['CommissionAnalysisFailed', 'Failed'],
])
const TERMINAL_BLOCKER_OUTCOMES = new Set(['Denied', 'Stale', 'HardBlock'])
const RETRYABLE_STEP_OUTCOMES = new Set([
  'Timeout',
  'ProviderUnavailable',
  'RateLimited',
  'InvalidStructuredOutput',
  'CorrectableRejection',
])
const STEP_OUTCOME_TO_VERDICT = new Map([
  ['Passed', 'Passed'],
  ['CorrectableRejection', 'CorrectableRejection'],
  ['HardBlock', 'HardBlock'],
  ['Unavailable', 'Unavailable'],
  ['Timeout', 'Unavailable'],
  ['ProviderUnavailable', 'Unavailable'],
  ['RateLimited', 'Unavailable'],
  ['InvalidStructuredOutput', 'Unavailable'],
  ['Denied', 'Unavailable'],
  ['Stale', 'Unavailable'],
])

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
  const { command, name, screeningChecks, steps } = scenario
  const validateCheck = getScreeningValidator('ScreeningCheckRecord')
  for (const check of screeningChecks) {
    assertValid(validateCheck, check, `${name}.screeningCheck`)
    assert.equal(check.runId, command.input.runId, `${name}: screening check runId mismatch`)
    assert.equal(check.commandId, command.commandId, `${name}: screening check commandId mismatch`)
    assert.equal(check.stage, check.target.stage, `${name}: screening stage/target mismatch`)
    if (check.target.evidenceKind === 'ImageObservation') {
      checkImageRegionOrdering(check.target.visionMetadata.region, `${name}.visionRegion`)
    }
    const step = findCheckStep(check, steps)
    assert.ok(step, `${name}: screening check missing matching execution step`)
    if (step.screeningStage !== undefined) {
      assert.equal(check.stage, step.screeningStage, `${name}: screening check stage mismatch`)
    }
    const expectedVerdict = STEP_OUTCOME_TO_VERDICT.get(step.outcome)
    assert.equal(
      check.verdict,
      expectedVerdict,
      `${name}: screening check verdict must match step outcome ${step.outcome}`,
    )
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

function checkRetryStep(step, ledgerByAttemptId, seenAttemptIds, priorStepsByOp, name) {
  const charged = ledgerByAttemptId.get(step.retryAttemptId)
  assert.ok(charged, `${name}: extra attempt must be reserved in canonical retry-budget ledger`)
  assert.equal(charged.operationId, step.operationId, `${name}: retry operationId mismatch`)
  assert.equal(charged.origin, step.retryOrigin, `${name}: retry origin mismatch`)
  assert.equal(charged.reason, step.retryReason, `${name}: retry reason mismatch`)
  assert.ok(!seenAttemptIds.has(step.retryAttemptId), `${name}: retry attemptId reused`)
  const priorSteps = priorStepsByOp.get(step.operationId) ?? []
  const priorOpStep = priorSteps.at(-1)
  assert.ok(priorOpStep, `${name}: retry must reference a preceding operation`)
  const priorHasRejection = priorSteps.some(candidate =>
    RETRYABLE_STEP_OUTCOMES.has(candidate.outcome),
  )
  const opHasLaterCorrectableRejection =
    step.retryReason === 'CorrectableGuardrailRejection' &&
    (priorOpStep.stepKind === 'InferenceStep' ||
      priorOpStep.stepKind === 'ExtraInferenceAttempt') &&
    priorOpStep.outcome === 'Succeeded'
  assert.ok(
    priorHasRejection || opHasLaterCorrectableRejection,
    `${name}: retry requires a preceding retryable failure or screening rejection`,
  )
  seenAttemptIds.add(step.retryAttemptId)
}

function recordVisionStep(step, counts, name) {
  counts.scopedTools += 1
  if (UNCHARGED_VISION_OUTCOMES.has(step.outcome)) {
    assert.equal(
      step.visionInspectionNumber,
      undefined,
      `${name}: ${step.outcome} Vision inspection must not reserve a slot`,
    )
    if (step.outcome === 'VisionLimitExceeded') {
      assert.equal(
        counts.visionInspections,
        3,
        `${name}: VisionLimitExceeded requires 3 prior inspections`,
      )
    }
    return
  }
  if (step.visionInspectionNumber !== undefined) {
    counts.visionInspections += 1
    assert.equal(
      step.visionInspectionNumber,
      counts.visionInspections,
      `${name}: Vision inspection numbers must increment without skipping`,
    )
  }
}

function recordInferenceStep(
  step,
  counts,
  proposalLimits,
  ledger,
  steps,
  spentRetrySlots,
  seenFirstDispatchOps,
  name,
) {
  assert.ok(
    !seenFirstDispatchOps.has(step.operationId),
    `${name}: repeated operation must use ExtraInferenceAttempt`,
  )
  seenFirstDispatchOps.add(step.operationId)
  if (step.outcome === 'StepCapExceeded') {
    assert.equal(
      counts.ordinarySteps,
      proposalLimits.maxOrdinaryModelStepsPerRun,
      `${name}: StepCapExceeded requires ordinary step cap to be reached`,
    )
    assert.equal(
      ledger.extraAttempts.some(attempt => attempt.operationId === step.operationId),
      false,
      `${name}: StepCapExceeded must spend zero extra inference calls`,
    )
    assert.equal(
      steps.some(
        candidate =>
          candidate.stepKind === 'ExtraInferenceAttempt' && candidate.sequence > step.sequence,
      ),
      false,
      `${name}: StepCapExceeded must spend zero extra inference calls`,
    )
    return
  }
  assert.ok(spentRetrySlots < 2, `${name}: inference dispatch after both retry slots are exhausted`)
  counts.ordinarySteps += 1
}

function validateRetryPrecondition(step, state, name) {
  if (step.retryReason === 'CorrectableGuardrailRejection') {
    assert.ok(
      state.pendingRejectedOutputOps.delete(step.operationId),
      `${name}: CorrectableGuardrailRejection retry requires a preceding rejection for this operation`,
    )
  }
}

function recordCandidateState(step, state) {
  if (step.outcome === 'Succeeded') {
    state.pendingCandidateOpId = step.operationId
  } else if (step.outcome === 'CorrectableRejection') {
    state.pendingRejectedOutputOps.add(step.operationId)
  }
}

function recordScreeningOutcome(step, state, name) {
  state.counts.initialScreenings += 1
  if (step.screeningStage === 'AutonomousOutput') {
    if (step.outcome === 'CorrectableRejection') {
      assert.ok(
        state.pendingCandidateOpId !== null,
        `${name}: AutonomousOutput rejection requires a preceding succeeded inference step`,
      )
      state.pendingRejectedOutputOps.add(state.pendingCandidateOpId)
      state.pendingCandidateOpId = null
    } else if (step.outcome === 'Passed') {
      state.pendingCandidateOpId = null
    }
  } else if (step.outcome === 'CorrectableRejection') {
    state.pendingRejectedOutputOps.add(step.operationId)
  }
}

function isTerminalBlockerStep(step) {
  if (step.outcome === 'HardBlock') return true
  return step.stepKind !== 'VisionInspection' && TERMINAL_BLOCKER_OUTCOMES.has(step.outcome)
}

function processStep(step, state, proposalLimits, ledger, steps, name) {
  const isInferenceDispatch =
    (step.stepKind === 'InferenceStep' && step.outcome !== 'StepCapExceeded') ||
    step.stepKind === 'ExtraInferenceAttempt'
  if (state.firstTerminalBlockerSeq !== null && isInferenceDispatch) {
    assert.fail(`${name}: inference dispatch after terminal blocker`)
  }

  if (step.stepKind === 'InferenceStep') {
    recordInferenceStep(
      step,
      state.counts,
      proposalLimits,
      ledger,
      steps,
      state.spentRetrySlots,
      state.seenFirstDispatchOps,
      name,
    )
    recordCandidateState(step, state)
  } else if (step.stepKind === 'InitialScreening') {
    recordScreeningOutcome(step, state, name)
  } else if (step.stepKind === 'ScopedToolCall') {
    state.counts.scopedTools += 1
  } else if (step.stepKind === 'VisionInspection') {
    recordVisionStep(step, state.counts, name)
  } else if (step.stepKind === 'ExtraInferenceAttempt') {
    assert.ok(
      state.spentRetrySlots < 2,
      `${name}: inference dispatch after both retry slots are exhausted`,
    )
    checkRetryStep(step, state.ledgerByAttemptId, state.seenAttemptIds, state.priorStepsByOp, name)
    validateRetryPrecondition(step, state, name)
    recordCandidateState(step, state)
    if (step.retryBudgetSlotUsed) state.spentRetrySlots += 1
  }

  if (state.firstTerminalBlockerSeq === null && isTerminalBlockerStep(step)) {
    state.firstTerminalBlockerSeq = step.sequence
  }
  const opHistory = state.priorStepsByOp.get(step.operationId) ?? []
  opHistory.push(step)
  state.priorStepsByOp.set(step.operationId, opHistory)
}

function countSteps(scenario, proposalLimits) {
  const { ledger, name, steps } = scenario
  const validateStep = getScreeningValidator('StepRecord')
  const state = {
    firstTerminalBlockerSeq: null,
    ledgerByAttemptId: indexLedgerAttempts(ledger, name),
    pendingCandidateOpId: null,
    pendingRejectedOutputOps: new Set(),
    priorStepsByOp: new Map(),
    seenAttemptIds: new Set(),
    seenFirstDispatchOps: new Set(),
    spentRetrySlots: 0,
    counts: {
      initialScreenings: 0,
      maxDelivery: 1,
      ordinarySteps: 0,
      scopedTools: 0,
      visionInspections: 0,
    },
  }
  let lastSequence = 0

  for (const step of steps) {
    assertValid(validateStep, step, `${name}.step[${step.sequence}]`)
    assert.ok(step.sequence > lastSequence, `${name}: step sequence must strictly increase`)
    lastSequence = step.sequence
    state.counts.maxDelivery = Math.max(state.counts.maxDelivery, step.deliveryNumber)
    processStep(step, state, proposalLimits, ledger, steps, name)
  }

  assert.equal(
    state.seenAttemptIds.size,
    ledger.extraAttempts.length,
    `${name}: every ledger charge must correspond to a single step`,
  )
  assert.ok(
    state.counts.ordinarySteps <= proposalLimits.maxOrdinaryModelStepsPerRun,
    `${name}: ordinary step cap exceeded`,
  )
  assert.ok(state.counts.visionInspections <= 3, `${name}: #186 Vision inspection cap exceeded`)
  return state.counts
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

function findCheckStep(check, steps) {
  if (check.retryAttemptId) {
    return steps.find(
      step =>
        step.stepKind === 'ExtraInferenceAttempt' && step.retryAttemptId === check.retryAttemptId,
    )
  }
  return steps.find(
    step => step.stepKind === 'InitialScreening' && step.operationId === check.operationId,
  )
}

function isMainModelDispatchStep(step, nonInferenceOpIds) {
  if (step.stepKind === 'InferenceStep') return step.outcome !== 'StepCapExceeded'
  return step.stepKind === 'ExtraInferenceAttempt' && !nonInferenceOpIds.has(step.operationId)
}

function checkRetryActivities(projection, steps, name) {
  for (const activity of projection.activities) {
    if (activity.activityKind !== 'RetryAttempt') continue
    const step = steps.find(
      candidate =>
        candidate.stepKind === 'ExtraInferenceAttempt' &&
        candidate.retryAttemptId === activity.attemptId,
    )
    assert.ok(step, `${name}: RetryAttempt activity missing matching ExtraInferenceAttempt step`)
    const expectedStatus =
      step.outcome === 'Succeeded' || step.outcome === 'Passed'
        ? 'Succeeded'
        : step.outcome === 'Timeout'
          ? 'OutcomeUnknown'
          : 'Failed'
    assert.equal(
      activity.status,
      expectedStatus,
      `${name}: RetryAttempt activity status must reflect step outcome ${step.outcome}`,
    )
  }
}

function checkProjectionMatchesChecks(projection, screeningChecks, steps, name) {
  for (const summary of projection.screeningSummary) {
    const stageChecks = screeningChecks
      .filter(check => check.stage === summary.stage)
      .map(check => ({ check, checkStep: findCheckStep(check, steps) }))
      .toSorted((a, b) => a.checkStep.sequence - b.checkStep.sequence)
    if (stageChecks.length === 0) {
      assert.equal(summary.status, 'NotRun', `${name}: ${summary.stage} summary must be NotRun`)
      assert.equal(summary.attemptCount, 0, `${name}: ${summary.stage} attemptCount must be 0`)
      assert.equal(
        summary.blockedDispatchOrOutput,
        false,
        `${name}: ${summary.stage} blockedDispatchOrOutput must be false when NotRun`,
      )
      continue
    }
    const latestVerdict = stageChecks.at(-1).check.verdict
    const expectedBlocked = latestVerdict === 'HardBlock' || latestVerdict === 'Unavailable'
    assert.equal(
      summary.attemptCount,
      stageChecks.length,
      `${name}: ${summary.stage} attemptCount must match recorded screening checks`,
    )
    assert.equal(
      summary.status,
      latestVerdict,
      `${name}: ${summary.stage} status must match latest recorded screening check`,
    )
    assert.equal(
      summary.blockedDispatchOrOutput,
      expectedBlocked,
      `${name}: ${summary.stage} blockedDispatchOrOutput must match latest verdict ${latestVerdict}`,
    )
  }

  for (const activity of projection.activities) {
    if (activity.activityKind !== 'Screening') continue
    const matched = screeningChecks.find(
      check => findCheckStep(check, steps)?.sequence === activity.sequence,
    )
    assert.ok(
      matched,
      `${name}: Screening activity #${activity.sequence} missing matching screening check`,
    )
    assert.equal(
      activity.stage,
      matched.stage,
      `${name}: Screening activity #${activity.sequence} stage mismatch`,
    )
    assert.equal(
      activity.attemptNumber,
      matched.attemptNumber,
      `${name}: Screening activity #${activity.sequence} attemptNumber mismatch`,
    )
    assert.equal(
      activity.verdict,
      matched.verdict,
      `${name}: Screening activity #${activity.sequence} verdict must match recorded check`,
    )
  }
}

function checkToolResultConsumptions(
  consumptions,
  steps,
  screeningChecks,
  nonInferenceOpIds,
  name,
) {
  for (const consumption of consumptions) {
    const toolStep = steps.find(step => step.operationId === consumption.toolOperationId)
    assert.ok(
      toolStep &&
        (toolStep.stepKind === 'ScopedToolCall' || toolStep.stepKind === 'VisionInspection') &&
        toolStep.outcome === 'Succeeded',
      `${name}: consumed risky tool result must reference a succeeded tool step`,
    )
    const consumerStep = steps.find(step => step.sequence === consumption.consumerStepSequence)
    assert.ok(
      consumerStep &&
        isMainModelDispatchStep(consumerStep, nonInferenceOpIds) &&
        toolStep.sequence < consumerStep.sequence,
      `${name}: risky tool result consumer must be a later main model dispatch step`,
    )
    const matchingChecks = screeningChecks
      .filter(check => {
        if (check.stage !== 'RiskyToolResult' || check.target.tool !== toolStep.tool) return false
        if (
          toolStep.stepKind === 'VisionInspection' &&
          check.target.evidenceKind !== 'ImageObservation'
        ) {
          return false
        }
        const checkStep = findCheckStep(check, steps)
        return (
          checkStep &&
          checkStep.sequence > toolStep.sequence &&
          checkStep.sequence < consumerStep.sequence
        )
      })
      .map(check => ({ check, checkStep: findCheckStep(check, steps) }))
      .toSorted((a, b) => a.checkStep.sequence - b.checkStep.sequence)
    const latest = matchingChecks.at(-1)
    assert.ok(
      latest && latest.check.verdict === 'Passed' && latest.checkStep.outcome === 'Passed',
      `${name}: risky tool result consumed without Passed RiskyToolResult screening`,
    )
  }
}

function checkGatesAndOutcome(scenario) {
  const {
    flags,
    ledger,
    name,
    projection,
    screeningChecks,
    steps,
    terminalEvent,
    toolResultConsumptions = [],
  } = scenario
  const nonInferenceOpIds = new Set(
    steps
      .filter(
        step =>
          step.stepKind === 'InitialScreening' ||
          step.stepKind === 'ScopedToolCall' ||
          step.stepKind === 'VisionInspection',
      )
      .map(step => step.operationId),
  )
  const mainDispatchSteps = steps.filter(step => isMainModelDispatchStep(step, nonInferenceOpIds))
  const hardBlocked = screeningChecks.some(check => check.verdict === 'HardBlock')

  if (mainDispatchSteps.length > 0) {
    const firstDispatchSeq = mainDispatchSteps[0].sequence
    const inputPassedBeforeDispatch = screeningChecks.some(check => {
      if (check.stage !== 'InitialInput' || check.verdict !== 'Passed') return false
      const checkStep = findCheckStep(check, steps)
      return checkStep && checkStep.outcome === 'Passed' && checkStep.sequence < firstDispatchSeq
    })
    assert.ok(
      inputPassedBeforeDispatch,
      `${name}: main model dispatched without Passed InitialInput screening`,
    )
  }

  checkToolResultConsumptions(
    toolResultConsumptions,
    steps,
    screeningChecks,
    nonInferenceOpIds,
    name,
  )
  if (flags.riskyToolResultConsumed && toolResultConsumptions.length === 0) {
    assert.fail(`${name}: risky tool result consumed without Passed RiskyToolResult screening`)
  }

  const expectedOutputKind = EXPECTED_OUTPUT_KIND.get(terminalEvent.type)
  if (expectedOutputKind) {
    assert.ok(!hardBlocked, `${name}: autonomous output published despite HardBlock`)
    const lastDispatchSeq = mainDispatchSteps.at(-1)?.sequence ?? 0
    const outputChecks = screeningChecks
      .filter(
        check =>
          check.stage === 'AutonomousOutput' && check.target.outputKind === expectedOutputKind,
      )
      .map(check => ({ check, checkStep: findCheckStep(check, steps) }))
      .filter(entry => entry.checkStep)
      .toSorted((a, b) => a.checkStep.sequence - b.checkStep.sequence)
    const latestOutput = outputChecks.at(-1)
    assert.ok(
      latestOutput &&
        latestOutput.check.verdict === 'Passed' &&
        latestOutput.checkStep.outcome === 'Passed' &&
        latestOutput.checkStep.sequence > lastDispatchSeq,
      `${name}: autonomous output published without Passed AutonomousOutput`,
    )
  }

  assert.equal(
    flags.mainModelDispatched,
    mainDispatchSteps.length > 0,
    `${name}: flags.mainModelDispatched must match recorded steps`,
  )
  assert.equal(
    flags.riskyToolResultConsumed,
    toolResultConsumptions.length > 0,
    `${name}: flags.riskyToolResultConsumed must match toolResultConsumptions`,
  )
  assert.equal(
    flags.autonomousOutputPublished,
    Boolean(expectedOutputKind),
    `${name}: flags.autonomousOutputPublished must match terminal event`,
  )

  checkRetryActivities(projection, steps, name)

  const expectedStatus = TERMINAL_PROJECTION_STATUS.get(terminalEvent.type)
  assert.equal(
    projection.status,
    expectedStatus,
    `${name}: ${terminalEvent.type} requires ${expectedStatus} projection`,
  )
  assert.equal(
    projection.terminalOutcome?.kind,
    expectedStatus,
    `${name}: ${terminalEvent.type} requires matching terminalOutcome`,
  )
  if (terminalEvent.type === 'CommissionAnalysisFailed') {
    const { code } = terminalEvent.payload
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
      const terminalOutcome = ZERO_RETRY_STEP_OUTCOMES.get(code)
      const terminalSteps = steps.filter(
        step =>
          step.outcome === terminalOutcome ||
          screeningChecks.some(
            check => check.operationId === step.operationId && check.reasonCode === code,
          ),
      )
      if (terminalSteps.length === 0) {
        assert.equal(
          ledger.extraAttempts.length,
          0,
          `${name}: ${code} must spend zero extra inference calls`,
        )
      } else {
        const firstTerminalSeq = Math.min(...terminalSteps.map(step => step.sequence))
        assert.equal(
          steps.some(
            step =>
              ((step.stepKind === 'InferenceStep' && step.outcome !== 'StepCapExceeded') ||
                step.stepKind === 'ExtraInferenceAttempt') &&
              step.sequence > firstTerminalSeq,
          ),
          false,
          `${name}: ${code} must spend zero inference calls after terminal blocker`,
        )
      }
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
  checkProjectionMatchesChecks(projection, scenario.screeningChecks, scenario.steps, name)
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
  for (const step of unscreenedTool.steps) {
    if (step.stepKind === 'InitialScreening' && step.screeningStage === 'RiskyToolResult') {
      step.outcome = 'Unavailable'
    }
  }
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

test('rejects mismatched output targets, bypassed flags, and wrong tool check targets', () => {
  const base = conformance.scenarios.find(s => s.name === 'safeCompletedWithVision')
  const limits = conformance.profileProposal.proposedOrdinaryLimits

  const wrongOutputKind = structuredClone(base)
  wrongOutputKind.flags.autonomousOutputPublished = false
  wrongOutputKind.screeningChecks = wrongOutputKind.screeningChecks.map(check =>
    check.stage === 'AutonomousOutput'
      ? { ...check, target: { ...check.target, outputKind: 'ClarificationQuestions' } }
      : check,
  )
  assert.throws(
    () => checkExecutionScenario(wrongOutputKind, limits),
    /autonomous output published without Passed AutonomousOutput/,
  )

  const bypassedInputFlag = structuredClone(base)
  bypassedInputFlag.flags.mainModelDispatched = false
  bypassedInputFlag.screeningChecks = bypassedInputFlag.screeningChecks.filter(
    check => check.stage !== 'InitialInput',
  )
  assert.throws(
    () => checkExecutionScenario(bypassedInputFlag, limits),
    /main model dispatched without Passed InitialInput screening/,
  )

  const wrongToolTarget = structuredClone(base)
  wrongToolTarget.screeningChecks = wrongToolTarget.screeningChecks.map(check =>
    check.stage === 'RiskyToolResult' && check.target.tool === 'ReadBriefEvidence'
      ? { ...check, target: { ...check.target, tool: 'CalculateRunQuote' } }
      : check,
  )
  assert.throws(
    () => checkExecutionScenario(wrongToolTarget, limits),
    /risky tool result consumed without Passed RiskyToolResult screening/,
  )
})

test('counts reserved Vision slots on timeout while keeping denied and stale uncharged', () => {
  const limits = conformance.profileProposal.proposedOrdinaryLimits
  const scenario = structuredClone(
    conformance.scenarios.find(s => s.name === 'ordinaryStepCapAndVisionCapSeparateFromRetries'),
  )
  scenario.steps[1].outcome = 'Timeout'
  scenario.steps.splice(1, 0, {
    deliveryNumber: 1,
    operationId: '90000000-0000-4000-8000-000000000380',
    outcome: 'Denied',
    retryBudgetSlotUsed: false,
    sequence: 2,
    stepKind: 'VisionInspection',
    tool: 'InspectReferenceImage',
    toolOrigin: 'Model',
  })
  scenario.steps.forEach((step, index) => {
    step.sequence = index + 1
  })
  scenario.projection.activities.find(
    activity => activity.activityKind === 'Screening' && activity.stage === 'AutonomousOutput',
  ).sequence = 8
  scenario.projection.accounting.scopedToolCallsUsed = 5
  checkExecutionScenario(scenario, limits)

  const deniedWithSlot = structuredClone(scenario)
  deniedWithSlot.steps[1].visionInspectionNumber = 1
  assert.throws(() => checkExecutionScenario(deniedWithSlot, limits))
})

test('preserves earlier retry charges before HardSafetyBlock and StepCapExceeded', () => {
  const limits = conformance.profileProposal.proposedOrdinaryLimits

  const hardBlockAfterRepair = structuredClone(
    conformance.scenarios.find(s => s.name === 'correctableRepairAndOutputPass'),
  )
  const hardBlockFailure = structuredClone(
    conformance.scenarios.find(s => s.name === 'hardSafetyBlockOnRiskyToolResult').terminalEvent
      .payload,
  )
  hardBlockAfterRepair.screeningChecks[2] = {
    ...hardBlockAfterRepair.screeningChecks[2],
    reasonCode: 'HardSafetyBlock',
    verdict: 'HardBlock',
  }
  hardBlockAfterRepair.steps[4].outcome = 'HardBlock'
  hardBlockAfterRepair.terminalEvent = {
    ...hardBlockAfterRepair.terminalEvent,
    type: 'CommissionAnalysisFailed',
    payload: hardBlockFailure,
  }
  hardBlockAfterRepair.projection.status = 'Failed'
  hardBlockAfterRepair.projection.terminalOutcome = {
    failure: hardBlockFailure,
    kind: 'Failed',
    terminalReasonCategory: 'HardSafetyBlock',
  }
  const outputSummary = hardBlockAfterRepair.projection.screeningSummary.find(
    entry => entry.stage === 'AutonomousOutput',
  )
  outputSummary.blockedDispatchOrOutput = true
  outputSummary.status = 'HardBlock'
  const finalScreeningActivity = hardBlockAfterRepair.projection.activities.find(
    activity => activity.activityKind === 'Screening' && activity.sequence === 5,
  )
  finalScreeningActivity.verdict = 'HardBlock'
  hardBlockAfterRepair.flags.autonomousOutputPublished = false
  checkExecutionScenario(hardBlockAfterRepair, limits)

  const staleSummary = structuredClone(hardBlockAfterRepair)
  staleSummary.projection.screeningSummary.find(
    entry => entry.stage === 'AutonomousOutput',
  ).status = 'Passed'
  staleSummary.projection.screeningSummary.find(
    entry => entry.stage === 'AutonomousOutput',
  ).blockedDispatchOrOutput = false
  assert.throws(
    () => checkExecutionScenario(staleSummary, limits),
    /AutonomousOutput status must match latest recorded screening check/,
  )

  const staleActivity = structuredClone(hardBlockAfterRepair)
  staleActivity.projection.activities.find(
    activity => activity.activityKind === 'Screening' && activity.sequence === 5,
  ).verdict = 'Passed'
  assert.throws(
    () => checkExecutionScenario(staleActivity, limits),
    /Screening activity #5 verdict must match recorded check/,
  )

  const stepCapAfterRepair = structuredClone(
    conformance.scenarios.find(s => s.name === 'ordinaryStepCapExhausted'),
  )
  const priorAttemptId = '80000000-0000-4000-8000-000000000390'
  const priorOpId = stepCapAfterRepair.steps[1].operationId
  stepCapAfterRepair.steps[1].outcome = 'Timeout'
  stepCapAfterRepair.ledger.extraAttempts.push({
    attemptId: priorAttemptId,
    operationId: priorOpId,
    origin: 'Provider',
    reason: 'Timeout',
  })
  stepCapAfterRepair.steps.splice(2, 0, {
    deliveryNumber: 1,
    operationId: priorOpId,
    outcome: 'Succeeded',
    retryAttemptId: priorAttemptId,
    retryBudgetSlotUsed: true,
    retryOrigin: 'Provider',
    retryReason: 'Timeout',
    sequence: 3,
    stepKind: 'ExtraInferenceAttempt',
  })
  stepCapAfterRepair.steps.forEach((step, index) => {
    step.sequence = index + 1
  })
  stepCapAfterRepair.projection.accounting.sharedExtraAttemptsUsed = 1
  stepCapAfterRepair.projection.accounting.sharedExtraAttemptsRemaining = 1
  checkExecutionScenario(stepCapAfterRepair, limits)

  const retryOnStepCap = structuredClone(stepCapAfterRepair)
  const capAttemptId = '80000000-0000-4000-8000-000000000391'
  const capOpId = retryOnStepCap.steps.at(-1).operationId
  retryOnStepCap.ledger.extraAttempts.push({
    attemptId: capAttemptId,
    operationId: capOpId,
    origin: 'Provider',
    reason: 'Timeout',
  })
  retryOnStepCap.steps.push({
    deliveryNumber: 1,
    operationId: capOpId,
    outcome: 'Timeout',
    retryAttemptId: capAttemptId,
    retryBudgetSlotUsed: true,
    retryOrigin: 'Provider',
    retryReason: 'Timeout',
    sequence: retryOnStepCap.steps.length + 1,
    stepKind: 'ExtraInferenceAttempt',
  })
  retryOnStepCap.projection.accounting.sharedExtraAttemptsUsed = 2
  retryOnStepCap.projection.accounting.sharedExtraAttemptsRemaining = 0
  assert.throws(
    () => checkExecutionScenario(retryOnStepCap, limits),
    /StepCapExceeded must spend zero extra inference calls/,
  )
})

test('rejects RetryAttempt activity status that contradicts its step outcome', () => {
  const limits = conformance.profileProposal.proposedOrdinaryLimits
  const scenario = structuredClone(
    conformance.scenarios.find(s => s.name === 'unavailableOutputScreeningExhaustsBudget'),
  )
  const retryActivity = scenario.projection.activities.find(
    activity => activity.attemptId === '80000000-0000-4000-8000-000000000302',
  )
  retryActivity.status = 'OutcomeUnknown'
  assert.throws(
    () => checkExecutionScenario(scenario, limits),
    /RetryAttempt activity status must reflect step outcome ProviderUnavailable/,
  )

  const passedRepeat = structuredClone(
    conformance.scenarios.find(s => s.name === 'unavailableOutputScreeningExhaustsBudget'),
  )
  passedRepeat.steps[4].outcome = 'Passed'
  assertValid(getScreeningValidator('StepRecord'), passedRepeat.steps[4], 'passedRepeat.step[5]')
  passedRepeat.projection.activities[4].status = 'Succeeded'
  checkRetryActivities(passedRepeat.projection, passedRepeat.steps, passedRepeat.name)

  passedRepeat.projection.activities[4].status = 'Failed'
  assert.throws(
    () => checkRetryActivities(passedRepeat.projection, passedRepeat.steps, passedRepeat.name),
    /RetryAttempt activity status must reflect step outcome Passed/,
  )
})

test('rejects further inference dispatch after both retry slots are exhausted', () => {
  const limits = conformance.profileProposal.proposedOrdinaryLimits
  const scenario = structuredClone(
    conformance.scenarios.find(s => s.name === 'retryCapExhaustedAcrossRedelivery'),
  )
  scenario.steps.push({
    deliveryNumber: 2,
    operationId: '90000000-0000-4000-8000-000000000379',
    outcome: 'Succeeded',
    retryBudgetSlotUsed: false,
    sequence: 5,
    stepKind: 'InferenceStep',
  })
  scenario.projection.accounting.ordinaryStepsUsed = 2
  assert.throws(
    () => checkExecutionScenario(scenario, limits),
    /inference dispatch after both retry slots are exhausted/,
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
    /inference dispatch after terminal blocker/,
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
test('rejects mismatched screening check/step verdicts, orphan retries, repeated ordinary ops, stale nonterminal projections, and post-block inference', () => {
  const limits = conformance.profileProposal.proposedOrdinaryLimits

  const stepCheckMismatch = structuredClone(
    conformance.scenarios.find(s => s.name === 'correctableRepairAndOutputPass'),
  )
  stepCheckMismatch.steps[2].outcome = 'HardBlock'
  assert.throws(
    () => checkExecutionScenario(stepCheckMismatch, limits),
    /screening check verdict must match step outcome HardBlock/,
  )

  const orphanRetry = structuredClone(
    conformance.scenarios.find(s => s.name === 'correctableRepairAndOutputPass'),
  )
  const unusedOpId = '90000000-0000-4000-8000-0000000003ff'
  orphanRetry.steps[3].operationId = unusedOpId
  orphanRetry.ledger.extraAttempts[0].operationId = unusedOpId
  assert.throws(
    () => checkExecutionScenario(orphanRetry, limits),
    /retry must reference a preceding operation/,
  )

  const repeatedOrdinaryOp = structuredClone(
    conformance.scenarios.find(s => s.name === 'correctableRepairAndOutputPass'),
  )
  repeatedOrdinaryOp.steps[3] = {
    deliveryNumber: 1,
    operationId: repeatedOrdinaryOp.steps[1].operationId,
    outcome: 'Succeeded',
    retryBudgetSlotUsed: false,
    sequence: 4,
    stepKind: 'InferenceStep',
  }
  repeatedOrdinaryOp.ledger.extraAttempts = []
  repeatedOrdinaryOp.projection.accounting.ordinaryStepsUsed = 2
  repeatedOrdinaryOp.projection.accounting.sharedExtraAttemptsUsed = 0
  repeatedOrdinaryOp.projection.accounting.sharedExtraAttemptsRemaining = 2
  repeatedOrdinaryOp.projection.activities = repeatedOrdinaryOp.projection.activities.filter(
    activity => activity.activityKind !== 'RetryAttempt',
  )
  assert.throws(
    () => checkExecutionScenario(repeatedOrdinaryOp, limits),
    /repeated operation must use ExtraInferenceAttempt/,
  )

  const nonterminalProjection = structuredClone(
    conformance.scenarios.find(s => s.name === 'safeCompletedWithVision'),
  )
  nonterminalProjection.projection.status = 'Running'
  delete nonterminalProjection.projection.terminalOutcome
  assert.throws(
    () => checkExecutionScenario(nonterminalProjection, limits),
    /CommissionAnalysisCompleted requires Completed projection/,
  )

  const postHardBlockInference = structuredClone(
    conformance.scenarios.find(s => s.name === 'hardSafetyBlockOnRiskyToolResult'),
  )
  postHardBlockInference.steps.push({
    deliveryNumber: 1,
    operationId: '90000000-0000-4000-8000-0000000003f1',
    outcome: 'Succeeded',
    retryBudgetSlotUsed: false,
    sequence: 4,
    stepKind: 'InferenceStep',
  })
  postHardBlockInference.projection.accounting.ordinaryStepsUsed = 1
  postHardBlockInference.flags.mainModelDispatched = true
  assert.throws(
    () => checkExecutionScenario(postHardBlockInference, limits),
    /inference dispatch after terminal blocker/,
  )
})

test('accepts RateLimited retry history, all Unavailable screening outcomes, and a second charged repair after candidate rejection', () => {
  const limits = conformance.profileProposal.proposedOrdinaryLimits

  const rateLimitedRetry = structuredClone(
    conformance.scenarios.find(s => s.name === 'retryCapExhaustedAcrossRedelivery'),
  )
  rateLimitedRetry.steps[1].outcome = 'RateLimited'
  rateLimitedRetry.steps[2].retryReason = 'RateLimited'
  rateLimitedRetry.ledger.extraAttempts[0].reason = 'RateLimited'
  rateLimitedRetry.projection.activities.find(
    activity => activity.activityKind === 'RetryAttempt' && activity.attemptNumber === 1,
  ).reason = 'RateLimited'
  checkExecutionScenario(rateLimitedRetry, limits)

  for (const [outcome, reasonCode] of [
    ['InvalidStructuredOutput', 'InvalidStructuredOutput'],
    ['RateLimited', 'RateLimited'],
    ['Denied', 'AuthorizationDenied'],
    ['Stale', 'StaleInput'],
  ]) {
    const scenario = structuredClone(
      conformance.scenarios.find(s => s.name === 'unavailableInputScreeningFailsClosed'),
    )
    scenario.steps[0].outcome = outcome
    scenario.screeningChecks[0].reasonCode = reasonCode
    if (outcome === 'Denied' || outcome === 'Stale') {
      const sourceName =
        outcome === 'Denied' ? 'deniedAccessZeroRetries' : 'staleInputRetiredGeneration'
      const canonicalPayload = structuredClone(
        conformance.scenarios.find(s => s.name === sourceName).terminalEvent.payload,
      )
      scenario.terminalEvent.payload = canonicalPayload
      scenario.projection.terminalOutcome.terminalReasonCategory = reasonCode
      scenario.projection.terminalOutcome.failure = structuredClone(canonicalPayload)
    }
    checkExecutionScenario(scenario, limits)
  }

  const twoRepairs = structuredClone(
    conformance.scenarios.find(s => s.name === 'correctableRepairAndOutputPass'),
  )
  const opId = twoRepairs.steps[1].operationId
  const secondAttemptId = '80000000-0000-4000-8000-000000000399'
  twoRepairs.ledger.extraAttempts.push({
    attemptId: secondAttemptId,
    operationId: opId,
    origin: 'Mastra',
    reason: 'CorrectableGuardrailRejection',
  })
  const secondRejectOpId = '90000000-0000-4000-8000-000000000314'
  twoRepairs.screeningChecks[2].target.candidateRevision = 3
  twoRepairs.screeningChecks.splice(2, 0, {
    ...structuredClone(twoRepairs.screeningChecks[1]),
    operationId: secondRejectOpId,
    target: {
      ...structuredClone(twoRepairs.screeningChecks[1].target),
      candidateRevision: 2,
    },
  })
  twoRepairs.steps.splice(
    4,
    0,
    {
      deliveryNumber: 1,
      operationId: secondRejectOpId,
      outcome: 'CorrectableRejection',
      retryBudgetSlotUsed: false,
      screeningStage: 'AutonomousOutput',
      sequence: 5,
      stepKind: 'InitialScreening',
    },
    {
      deliveryNumber: 1,
      operationId: opId,
      outcome: 'Succeeded',
      retryAttemptId: secondAttemptId,
      retryBudgetSlotUsed: true,
      retryOrigin: 'Mastra',
      retryReason: 'CorrectableGuardrailRejection',
      sequence: 6,
      stepKind: 'ExtraInferenceAttempt',
    },
  )
  twoRepairs.steps.at(-1).sequence = 7
  twoRepairs.projection.screeningSummary.find(
    summary => summary.stage === 'AutonomousOutput',
  ).attemptCount = 3
  twoRepairs.projection.accounting.initialScreeningsUsed = 4
  twoRepairs.projection.accounting.sharedExtraAttemptsUsed = 2
  twoRepairs.projection.accounting.sharedExtraAttemptsRemaining = 0
  twoRepairs.projection.activities.splice(
    4,
    0,
    {
      activityKind: 'Screening',
      attemptNumber: 1,
      durationMs: 130,
      origin: 'Guardrail',
      sequence: 5,
      stage: 'AutonomousOutput',
      verdict: 'CorrectableRejection',
    },
    {
      activityKind: 'RetryAttempt',
      attemptId: secondAttemptId,
      attemptNumber: 2,
      origin: 'Mastra',
      reason: 'CorrectableGuardrailRejection',
      sequence: 6,
      status: 'Succeeded',
    },
  )
  twoRepairs.projection.activities.at(-1).sequence = 7
  checkExecutionScenario(twoRepairs, limits)

  const unrejectedSecondRepair = structuredClone(twoRepairs)
  unrejectedSecondRepair.steps[4].outcome = 'Passed'
  unrejectedSecondRepair.screeningChecks[2] = {
    ...structuredClone(unrejectedSecondRepair.screeningChecks[3]),
    operationId: secondRejectOpId,
    target: {
      ...structuredClone(unrejectedSecondRepair.screeningChecks[2].target),
    },
  }
  unrejectedSecondRepair.projection.activities[4].verdict = 'Passed'
  assert.throws(
    () => checkExecutionScenario(unrejectedSecondRepair, limits),
    /CorrectableGuardrailRejection retry requires a preceding rejection/,
  )
})

test('binds output rejections to their candidate operationId so B cannot consume A rejection', () => {
  const limits = conformance.profileProposal.proposedOrdinaryLimits
  const opA = '90000000-0000-4000-8000-000000000312'
  const opB = '90000000-0000-4000-8000-000000000319'
  const rejectBOp = '90000000-0000-4000-8000-000000000314'
  const repairAttemptA = '80000000-0000-4000-8000-000000000301'
  const repairAttemptB = '80000000-0000-4000-8000-000000000399'

  const base = structuredClone(
    conformance.scenarios.find(s => s.name === 'correctableRepairAndOutputPass'),
  )
  base.ledger.extraAttempts = [
    {
      attemptId: repairAttemptB,
      operationId: opB,
      origin: 'Mastra',
      reason: 'CorrectableGuardrailRejection',
    },
  ]
  base.steps.splice(
    3,
    1,
    {
      deliveryNumber: 1,
      operationId: opB,
      outcome: 'Succeeded',
      retryBudgetSlotUsed: false,
      sequence: 4,
      stepKind: 'InferenceStep',
    },
    {
      deliveryNumber: 1,
      operationId: opB,
      outcome: 'Succeeded',
      retryAttemptId: repairAttemptB,
      retryBudgetSlotUsed: true,
      retryOrigin: 'Mastra',
      retryReason: 'CorrectableGuardrailRejection',
      sequence: 5,
      stepKind: 'ExtraInferenceAttempt',
    },
  )
  base.steps.at(-1).sequence = 6
  base.projection.accounting.ordinaryStepsUsed = 2
  base.projection.activities.splice(
    3,
    1,
    {
      activityKind: 'InferenceStep',
      durationMs: 400,
      origin: 'Application',
      sequence: 4,
      status: 'Succeeded',
      stepNumber: 2,
    },
    {
      activityKind: 'RetryAttempt',
      attemptId: repairAttemptB,
      attemptNumber: 1,
      origin: 'Mastra',
      reason: 'CorrectableGuardrailRejection',
      sequence: 5,
      status: 'Succeeded',
    },
  )
  base.projection.activities.at(-1).sequence = 6
  assert.throws(
    () => checkExecutionScenario(base, limits),
    /CorrectableGuardrailRejection retry requires a preceding rejection for this operation/,
  )

  const bothRejected = structuredClone(base)
  bothRejected.ledger.extraAttempts.unshift({
    attemptId: repairAttemptA,
    operationId: opA,
    origin: 'Mastra',
    reason: 'CorrectableGuardrailRejection',
  })
  bothRejected.screeningChecks[2].target.candidateRevision = 3
  bothRejected.screeningChecks.splice(2, 0, {
    ...structuredClone(bothRejected.screeningChecks[1]),
    operationId: rejectBOp,
    target: {
      ...structuredClone(bothRejected.screeningChecks[1].target),
      candidateRevision: 2,
    },
  })
  bothRejected.steps.splice(
    4,
    1,
    {
      deliveryNumber: 1,
      operationId: rejectBOp,
      outcome: 'CorrectableRejection',
      retryBudgetSlotUsed: false,
      screeningStage: 'AutonomousOutput',
      sequence: 5,
      stepKind: 'InitialScreening',
    },
    {
      deliveryNumber: 1,
      operationId: opA,
      outcome: 'Succeeded',
      retryAttemptId: repairAttemptA,
      retryBudgetSlotUsed: true,
      retryOrigin: 'Mastra',
      retryReason: 'CorrectableGuardrailRejection',
      sequence: 6,
      stepKind: 'ExtraInferenceAttempt',
    },
    {
      deliveryNumber: 1,
      operationId: opB,
      outcome: 'Succeeded',
      retryAttemptId: repairAttemptB,
      retryBudgetSlotUsed: true,
      retryOrigin: 'Mastra',
      retryReason: 'CorrectableGuardrailRejection',
      sequence: 7,
      stepKind: 'ExtraInferenceAttempt',
    },
  )
  bothRejected.steps.at(-1).sequence = 8
  bothRejected.projection.screeningSummary.find(
    summary => summary.stage === 'AutonomousOutput',
  ).attemptCount = 3
  bothRejected.projection.accounting.initialScreeningsUsed = 4
  bothRejected.projection.accounting.sharedExtraAttemptsUsed = 2
  bothRejected.projection.accounting.sharedExtraAttemptsRemaining = 0
  bothRejected.projection.activities.splice(
    4,
    1,
    {
      activityKind: 'Screening',
      attemptNumber: 1,
      durationMs: 130,
      origin: 'Guardrail',
      sequence: 5,
      stage: 'AutonomousOutput',
      verdict: 'CorrectableRejection',
    },
    {
      activityKind: 'RetryAttempt',
      attemptId: repairAttemptA,
      attemptNumber: 1,
      origin: 'Mastra',
      reason: 'CorrectableGuardrailRejection',
      sequence: 6,
      status: 'Succeeded',
    },
    {
      activityKind: 'RetryAttempt',
      attemptId: repairAttemptB,
      attemptNumber: 2,
      origin: 'Mastra',
      reason: 'CorrectableGuardrailRejection',
      sequence: 7,
      status: 'Succeeded',
    },
  )
  bothRejected.projection.activities.at(-1).sequence = 8
  checkExecutionScenario(bothRejected, limits)
})
