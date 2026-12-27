import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const readJson = (path, base = import.meta.url) =>
  JSON.parse(readFileSync(new URL(path, base), 'utf8'))
const schemaDir = new URL('./schemas/', import.meta.url)
const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)
const schemaFiles = globSync('*.schema.json', { cwd: fileURLToPath(schemaDir) })
for (const file of schemaFiles) ajv.addSchema(readJson(file, schemaDir), file)
for (const file of schemaFiles) ajv.getSchema(file)

const validator = name => {
  const validate = ajv.getSchema(`${name}.schema.json`)
  assert.ok(validate, `Missing schema for ${name}`)
  return validate
}

const valid = (name, data) => {
  const validate = validator(name)
  assert.ok(validate(data), `${name}: ${ajv.errorsText(validate.errors)}`)
}

const rejected = (name, data) => assert.equal(validator(name)(data), false, name)
const fresh = readJson('./fixtures/fresh-reply.json')
const exhausted = readJson('./fixtures/retry-exhausted.json')
const negatives = readJson('./fixtures/rejected.json')
const terminalTypes = new Set([
  'CommissionClarificationNeeded',
  'CommissionAnalysisCompleted',
  'CommissionAnalysisFailed',
])
const blockedFailures = new Set(['AuthorizationDenied', 'StaleInput', 'HardSafetyBlock'])
const canRetry = ajv.compile({
  $ref: 'https://schemas.beresin.example/messaging/v2/common.schema.json#/$defs/RetryableFailureCode',
})

function checkQuestions(questions) {
  assert.equal(new Set(questions.map(({ questionId }) => questionId)).size, questions.length)
  assert.equal(new Set(questions.map(({ text }) => text)).size, questions.length)
}

function checkGroups(groups) {
  const byId = new Map(groups.map(group => [group.changeGroupId, group]))
  const visiting = new Set()
  const visited = new Set()
  assert.equal(byId.size, groups.length, 'Change groups must have distinct IDs')
  const visit = id => {
    assert.ok(byId.has(id), 'A change dependency must point to the same result')
    assert.ok(!visiting.has(id), 'Change group dependencies must not form a cycle')
    if (visited.has(id)) return
    visiting.add(id)
    for (const dependency of byId.get(id).dependsOn) visit(dependency)
    visiting.delete(id)
    visited.add(id)
  }
  for (const id of byId.keys()) visit(id)
}

// Check annotated contract examples, not a worker or a queue implementation.
function checkScenario({ commands, events, ledgers, calls, steps }) {
  for (const message of Object.values(commands)) valid('AnalyzeCommission', message)
  for (const message of Object.values(events)) valid(message.type, message)
  for (const record of Object.values(ledgers ?? {})) valid('retry-budget', record)

  const deliveredCommands = new Map()
  const deliveredEvents = new Map()
  const runIds = new Set()
  const currentRuns = new Map()
  const usedAutonomousRounds = new Set()
  const observedCalls = new Map()
  let active

  function deliverCommand(step) {
    const command = commands[step.command]
    assert.ok(command, `Unknown command ${step.command}`)
    const { commandId, input } = command
    const existing = deliveredCommands.get(commandId)
    if (existing) {
      assert.deepEqual(command, existing.command, 'Redelivery changed the command binding')
      active = existing
      active.deliveries++
    } else {
      assert.ok(!runIds.has(input.runId), 'One command per run')
      active = {
        blocked: false,
        command,
        deliveries: 1,
        dispatched: new Set(),
        exhausted: false,
        extraAttempts: [],
        operations: new Map(),
        terminal: false,
      }
      deliveredCommands.set(commandId, active)
      runIds.add(input.runId)
      currentRuns.set(input.commissionId, input.runId)
    }
  }

  function recordCharges(step) {
    const record = ledgers[step.ledger]
    const run = deliveredCommands.get(record.commandId)
    assert.equal(run?.command.input.runId, record.runId, 'Ledger changed run binding')
    const previous = run.extraAttempts
    const next = record.extraAttempts
    assert.deepEqual(
      next.slice(0, previous.length),
      previous,
      'Durable retry charges cannot be removed or changed',
    )
    assert.ok(next.length <= previous.length + 1, 'Reserve one invocation at a time')
    if (next.length > previous.length) {
      assert.equal(
        currentRuns.get(run.command.input.commissionId),
        record.runId,
        'A stale run cannot reserve a retry',
      )
      assert.ok(!run.terminal && !run.blocked, 'A terminal or blocked run cannot reserve a retry')
      const attempt = next.at(-1)
      const failed = run.operations.get(attempt.operationId)
      assert.equal(
        attempt.reason,
        failed?.outcome,
        'A retry must reference the failed operation and its cause',
      )
      assert.ok(
        !previous.some(({ attemptId }) => attemptId === attempt.attemptId),
        'Attempt IDs cannot be reused',
      )
      if (attempt.origin === 'QueueRedelivery') {
        assert.ok(run.deliveries > failed.delivery, 'Queue recovery must follow redelivery')
      }
    }
    run.extraAttempts = next
  }

  function dispatchCall(step) {
    const call = calls[step.call]
    const { input } = active.command
    const { attemptId, kind, operationId, outcome } = call
    assert.equal(
      currentRuns.get(input.commissionId),
      input.runId,
      'A stale run cannot call inference',
    )
    assert.ok(
      !active.terminal && !active.blocked,
      'A terminal or blocked run cannot call inference',
    )
    assert.ok(!active.exhausted, 'An exhausted run cannot call inference')
    assert.ok(!observedCalls.has(step.call), 'A call cannot dispatch twice')
    const previous = active.operations.get(operationId)
    if (kind === 'Repeat') {
      const attempt = active.extraAttempts.find(candidate => candidate.attemptId === attemptId)
      assert.ok(attempt, 'A repeat must reserve a durable charge before dispatch')
      assert.equal(attempt.operationId, operationId, 'A repeat cannot retarget its charge')
      assert.equal(attempt.reason, previous?.outcome, 'A repeat cannot retarget its failure')
      assert.ok(!active.dispatched.has(attemptId), 'A charge authorizes at most one dispatch')
      active.dispatched.add(attemptId)
    } else {
      assert.ok(
        kind === 'Step' || kind === 'Screening',
        'Use a first useful step, first screening or explicit repeat',
      )
      assert.equal(attemptId, undefined, 'An initial call cannot spend a retry charge')
      assert.equal(previous, undefined, 'A repeat cannot be relabeled as an initial call')
    }
    if (blockedFailures.has(outcome)) active.blocked = true
    if (active.extraAttempts.length === 2 && canRetry(outcome)) active.exhausted = true
    active.operations.set(operationId, { delivery: active.deliveries, outcome })
    observedCalls.set(step.call, call)
  }

  function ignoreLateResult(step) {
    assert.equal(
      observedCalls.get(step.lateResult)?.outcome,
      'Timeout',
      'The example must identify a timed-out call',
    )
    assert.equal(step.effect, 'Ignored', 'A result received after timeout cannot commit')
  }

  function deliverEvent(step) {
    const event = events[step.event]
    const { commandId, eventId, input, type, payload } = event
    const run = deliveredCommands.get(commandId)
    assert.ok(run, 'Event must reference a delivered command')
    assert.deepEqual(input, run.command.input, 'Event changed the immutable run input')
    const previous = deliveredEvents.get(eventId)
    if (previous) {
      assert.deepEqual(event, previous, 'A replay cannot replace the event body')
      assert.equal(step.effect, 'Duplicate', 'An event replay cannot apply twice')
      return
    }
    deliveredEvents.set(eventId, event)
    if (currentRuns.get(input.commissionId) !== input.runId || run.terminal) {
      assert.equal(step.effect, 'Ignored', 'A late event cannot affect current state')
      return
    }
    assert.equal(step.effect, 'Applied')
    if (type === 'CommissionClarificationNeeded') {
      assert.ok(!run.blocked && !run.exhausted, 'A blocked or exhausted run cannot send questions')
      assert.ok(
        !usedAutonomousRounds.has(input.commissionId),
        'The Commission gets one autonomous round',
      )
      usedAutonomousRounds.add(input.commissionId)
      checkQuestions(payload.questions)
    }
    if (type === 'CommissionAnalysisCompleted') {
      assert.ok(!run.blocked && !run.exhausted, 'A blocked or exhausted run cannot complete')
      checkQuestions(payload.suggestedQuestions)
      checkGroups(payload.changeGroups)
    }
    if (type === 'CommissionAnalysisFailed' && payload.code === 'RetryExhausted') {
      assert.ok(
        run.exhausted,
        'Exhaustion requires two spent charges and an operation that still needs a repeat',
      )
    }
    if (terminalTypes.has(type)) run.terminal = true
  }

  for (const step of steps) {
    if (step.command) deliverCommand(step)
    else if (step.ledger) recordCharges(step)
    else if (step.call) dispatchCall(step)
    else if (step.lateResult) ignoreLateResult(step)
    else if (step.event) deliverEvent(step)
    else assert.fail('Unknown scenario step')
  }
}

test('a saved Clarification reply starts fresh and only the current run can apply recommendations', () => {
  checkScenario(fresh)
  const { original, reply } = fresh.commands
  assert.notEqual(reply.commandId, original.commandId)
  assert.notEqual(reply.input.runId, original.input.runId)
  assert.equal(reply.input.commissionId, original.input.commissionId)
  assert.equal(reply.input.briefVersion, original.input.briefVersion)
  assert.equal(reply.input.serviceRevision, original.input.serviceRevision)
  assert.deepEqual(reply.input.replies, [
    { clarificationId: '20000000-0000-4000-8000-000000000004', replyRevision: 1 },
  ])
})

test('two explicit repeats exhaust one budget and redelivery only publishes safe failure', () => {
  checkScenario(exhausted)
})

for (const { description, schema, message } of negatives) {
  test(description, () => rejected(schema, message))
}

test('recovery can charge one repeat against a previous delivery without creating a new budget', () => {
  const scenario = structuredClone(exhausted)
  scenario.steps.splice(5, 0, { command: 'analysis' })
  scenario.ledgers.one.extraAttempts[0].origin = 'QueueRedelivery'
  scenario.ledgers.spent.extraAttempts[0].origin = 'QueueRedelivery'
  checkScenario(scenario)
})

test('schema-valid messages cannot change replay identities or reorder bound references', () => {
  const replay = structuredClone(exhausted)
  replay.commands.replay = structuredClone(replay.commands.analysis)
  replay.commands.replay.input.serviceRevision++
  replay.steps[9].command = 'replay'
  assert.throws(() => checkScenario(replay), /Redelivery changed the command binding/)

  const sameRun = structuredClone(fresh)
  sameRun.commands.reply.input.runId = sameRun.commands.original.input.runId
  assert.throws(() => checkScenario(sameRun), /One command per run/)

  const reordered = structuredClone(fresh)
  reordered.events.completed.input.instructionRefs.reverse()
  assert.throws(() => checkScenario(reordered), /Event changed the immutable run input/)
})

test('a late completion from the original run cannot update current state', () => {
  const scenario = structuredClone(fresh)
  const late = scenario.events.delayedStart
  late.type = 'CommissionAnalysisCompleted'
  late.payload = { changeGroups: [], findings: [], suggestedQuestions: [], unknowns: [] }
  checkScenario(scenario)
  scenario.steps.find(({ event }) => event === 'delayedStart').effect = 'Applied'
  assert.throws(() => checkScenario(scenario), /A late event cannot affect current state/)
})

test('redelivery cannot reset charges, reuse an attempt or reclassify a repair as an initial step', () => {
  const reset = structuredClone(exhausted)
  reset.steps[10].ledger = 'empty'
  assert.throws(() => checkScenario(reset), /Durable retry charges cannot be removed or changed/)

  const reused = structuredClone(exhausted)
  reused.ledgers.spent.extraAttempts[1].attemptId = reused.ledgers.one.extraAttempts[0].attemptId
  assert.throws(() => checkScenario(reused), /Attempt IDs cannot be reused/)

  const uncharged = structuredClone(exhausted)
  uncharged.steps = uncharged.steps.filter(({ ledger }) => ledger !== 'one')
  assert.throws(
    () => checkScenario(uncharged),
    /A repeat must reserve a durable charge before dispatch/,
  )

  const disguised = structuredClone(exhausted)
  disguised.calls.repair.kind = 'Step'
  delete disguised.calls.repair.attemptId
  assert.throws(() => checkScenario(disguised), /A repeat cannot be relabeled as an initial call/)
})

test('exhaustion prevents further inference on redelivery, even under a new step name', () => {
  const scenario = structuredClone(exhausted)
  scenario.calls.anotherStep = {
    kind: 'Step',
    operationId: '90000000-0000-4000-8000-000000000013',
    outcome: 'Succeeded',
  }
  const late = scenario.steps.findIndex(({ lateResult }) => lateResult)
  scenario.steps.splice(late, 0, { call: 'anotherStep' })
  assert.throws(() => checkScenario(scenario), /An exhausted run cannot call inference/)
})

test('a late provider response cannot change an outcome after timeout', () => {
  const scenario = structuredClone(exhausted)
  scenario.steps.find(({ lateResult }) => lateResult).effect = 'Applied'
  assert.throws(() => checkScenario(scenario), /A result received after timeout cannot commit/)
})

test('non-retryable failures cannot spend inference credit or reveal raw diagnostics', () => {
  for (const code of blockedFailures) {
    const record = structuredClone(exhausted.ledgers.one)
    record.extraAttempts[0].reason = code
    rejected('retry-budget', record)
  }
  const failed = exhausted.events.failure
  for (const change of [
    { retryable: true },
    { safeMessage: 'Provider trace with private context' },
  ]) {
    rejected(failed.type, { ...failed, payload: { ...failed.payload, ...change } })
  }
})

test('a reply-linked run cannot issue another autonomous Clarification', () => {
  const first = fresh.events.clarification
  const { commandId, input } = fresh.commands.reply
  rejected(first.type, { ...first, commandId, input })
  rejected('AnalyzeCommission', {
    ...fresh.commands.reply,
    input: { ...input, autonomousRoundAvailable: true },
  })
})

test('wire version, event type and credentials cannot enter through open message properties', () => {
  const command = fresh.commands.original
  rejected('AnalyzeCommission', { ...command, schemaVersion: 1 })
  rejected('AnalyzeCommission', {
    ...command,
    input: { ...command.input, claimToken: 'example-token' },
  })
  const tool = fresh.events.tool
  rejected(tool.type, { ...tool, type: 'CommissionAnalysisStarted' })
  rejected(tool.type, {
    ...tool,
    payload: {
      ...tool.payload,
      summary: { kind: 'Calculation', signedUrl: 'https://example.com/private' },
    },
  })
})

test('facts need evidence and private change groups cannot target dependencies outside their result', () => {
  const missingCitation = structuredClone(fresh.events.completed)
  missingCitation.payload.findings[0].citations = []
  rejected(missingCitation.type, missingCitation)
  const missingGroup = structuredClone(fresh)
  missingGroup.events.completed.payload.changeGroups[0].dependsOn = [
    '70000000-0000-4000-8000-000000000099',
  ]
  assert.throws(
    () => checkScenario(missingGroup),
    /A change dependency must point to the same result/,
  )
})
