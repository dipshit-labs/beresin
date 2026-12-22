import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const schemaDir = fileURLToPath(new URL('./schemas/', import.meta.url))
const fixtureDir = fileURLToPath(new URL('./fixtures/', import.meta.url))
const messageTypes = [
  'AnalyzeCommission',
  'ResumeCommissionAnalysis',
  'CommissionAnalysisStarted',
  'CommissionToolCallRecorded',
  'CommissionClarificationNeeded',
  'CommissionAnalysisCompleted',
  'CommissionAnalysisFailed',
]

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)

const schemaFiles = globSync('*.schema.json', { cwd: schemaDir })
for (const file of schemaFiles) {
  const schema = JSON.parse(readFileSync(join(schemaDir, file), 'utf8'))
  ajv.addSchema(schema, file)
}
for (const file of schemaFiles) ajv.getSchema(file)

const fixtures = globSync('**/*.json', { cwd: fixtureDir })
  .sort()
  .map(file => ({
    file,
    message: JSON.parse(readFileSync(join(fixtureDir, file), 'utf8')),
  }))

const getValidator = type => {
  const validate = ajv.getSchema(`${type}.schema.json`)
  assert.ok(validate, `No schema for ${type}`)
  return validate
}

const example = (type, commandType) => {
  const fixture = fixtures.find(
    ({ message }) =>
      message.type === type && (commandType === undefined || message.commandType === commandType),
  )
  assert.ok(fixture, `No fixture for ${type}${commandType ? ` after ${commandType}` : ''}`)
  return fixture.message
}

test('each published RabbitMQ message has a schema and an example', () => {
  for (const type of messageTypes) {
    getValidator(type)
    example(type)
  }
})

for (const { file, message } of fixtures) {
  test(`accepts ${file}`, () => {
    assert.ok(messageTypes.includes(message.type), `Unknown message type: ${message.type}`)
    const validate = getValidator(message.type)
    assert.ok(validate(message), ajv.errorsText(validate.errors))
  })
}

const checkScenario = (name, expectedTypes) => {
  const scenario = fixtures.filter(({ file }) => dirname(file) === name)
  const lifecycle = scenario
    .filter(({ message }) => message.type !== 'CommissionToolCallRecorded')
    .map(({ message }) => message)
  assert.deepEqual(
    lifecycle.map(({ type }) => type),
    expectedTypes,
    `${name} lifecycle in file order`,
  )

  const [original] = lifecycle
  let analyze = original
  let command
  for (const { file, message } of scenario) {
    const { type } = message
    assert.equal(message.workspaceId, original.workspaceId, `${file}: Workspace`)
    assert.equal(message.commissionId, original.commissionId, `${file}: Commission`)
    if (type === 'AnalyzeCommission') {
      if (command) {
        assert.notEqual(message.runId, analyze.runId, `${file}: fresh run`)
        assert.notEqual(message.commandId, command.commandId, `${file}: fresh command ID`)
      }
      analyze = message
      command = message
      continue
    }

    assert.equal(message.runId, analyze.runId, `${file}: analysis run`)
    if (type === 'ResumeCommissionAnalysis') {
      assert.notEqual(message.commandId, analyze.commandId, `${file}: resume command ID`)
      command = message
      continue
    }

    assert.equal(message.briefVersion, analyze.briefVersion, `${file}: Brief revision`)
    assert.ok(command, `${file}: event precedes its command`)
    assert.equal(message.commandId, command.commandId, `${file}: causal command ID`)
    assert.equal(message.commandType, command.type, `${file}: causal command type`)
    if (type === 'CommissionClarificationNeeded') {
      assert.equal(command.clarificationId, undefined, `${file}: prior Clarification reply`)
    } else {
      assert.equal(message.clarificationId, command.clarificationId, `${file}: Clarification`)
      assert.equal(message.replyRevision, command.replyRevision, `${file}: reply revision`)
    }
  }
  return lifecycle
}

test('a clear Brief completes without a Clarification or Capacity overlap', () => {
  const [, , completed] = checkScenario('clear-brief', [
    'AnalyzeCommission',
    'CommissionAnalysisStarted',
    'CommissionAnalysisCompleted',
  ])
  assert.equal(completed.recommendation.usageRights.kind, 'Personal')
  assert.deepEqual(completed.schedule.capacity.overlappingCommitments, [])
  assert.equal(completed.schedule.capacity.exceedsSoftLimit, false)
  assert.equal(
    completed.warnings.some(({ code }) => code === 'CapacityExceeded'),
    false,
  )
})

test('an ambiguous commercial Brief resumes after a Clarification and warns about Capacity', () => {
  const [, , clarification, resume, , completed] = checkScenario('ambiguous-commercial-overlap', [
    'AnalyzeCommission',
    'CommissionAnalysisStarted',
    'CommissionClarificationNeeded',
    'ResumeCommissionAnalysis',
    'CommissionAnalysisStarted',
    'CommissionAnalysisCompleted',
  ])
  assert.ok(clarification.questions.some(({ topic }) => topic === 'UsageRights'))
  assert.equal(resume.clarificationId, clarification.clarificationId, 'resume Clarification')
  assert.equal(completed.recommendation.usageRights.kind, 'Commercial')

  const { capacity, proposedStartDate, proposedDeliveryDate } = completed.schedule
  const { overlappingCommitments, softLimit, exceedsSoftLimit } = capacity
  assert.ok(softLimit !== null && overlappingCommitments.length > softLimit)
  for (const { startDate, endDate } of overlappingCommitments) {
    assert.ok(
      startDate <= proposedDeliveryDate && endDate >= proposedStartDate,
      'commitment must overlap the proposed dates',
    )
  }
  assert.equal(exceedsSoftLimit, true)
  assert.ok(completed.warnings.some(({ code }) => code === 'CapacityExceeded'))
})

test('a terminal failure ends the original analysis run without a recommendation', () => {
  checkScenario('terminal-failure', [
    'AnalyzeCommission',
    'CommissionAnalysisStarted',
    'CommissionAnalysisFailed',
  ])
})

test('a command cannot omit its input revision', () => {
  const { briefVersion, ...command } = example('AnalyzeCommission')
  assert.ok(briefVersion > 0)
  assert.equal(getValidator('AnalyzeCommission')(command), false)
})

test('a resume command cannot omit its reply revision', () => {
  const { replyRevision, ...command } = example('ResumeCommissionAnalysis')
  assert.ok(replyRevision > 0)
  assert.equal(getValidator('ResumeCommissionAnalysis')(command), false)
})

test('a resumed event cannot omit its Clarification reply revision', () => {
  const { replyRevision, ...event } = example(
    'CommissionAnalysisStarted',
    'ResumeCommissionAnalysis',
  )
  assert.ok(replyRevision > 0)
  assert.equal(getValidator('CommissionAnalysisStarted')(event), false)
})

test('an event cannot omit its run ID or use a malformed workspace ID', () => {
  const { runId, ...event } = example('CommissionAnalysisFailed')
  const validate = getValidator('CommissionAnalysisFailed')
  assert.ok(runId)
  assert.equal(validate(event), false)
  assert.equal(validate({ ...event, runId, workspaceId: 'not-a-uuid' }), false)
})

test('a resume or a fresh command carrying a reply cannot request another Clarification', () => {
  const message = example('CommissionClarificationNeeded')
  const { replyRevision, type } = example('ResumeCommissionAnalysis')
  const validate = getValidator(message.type)
  assert.equal(validate({ ...message, commandType: type }), false)
  assert.equal(validate({ ...message, commandType: type, replyRevision }), false)
  assert.equal(validate({ ...message, replyRevision }), false)
})

test('a consumer rejects an unsupported wire version or mismatched message type', () => {
  const message = example('CommissionAnalysisStarted')
  const validate = getValidator('CommissionAnalysisStarted')
  assert.equal(validate({ ...message, schemaVersion: 2 }), false)
  assert.equal(validate({ ...message, type: 'CommissionAnalysisFailed' }), false)
})

test('tool calls expose structured summaries rather than raw tool input', () => {
  const message = example('CommissionToolCallRecorded')
  const inputSummary = { ...message.inputSummary, rawInput: 'Private Brief text' }
  assert.equal(getValidator('CommissionToolCallRecorded')({ ...message, inputSummary }), false)
})

test('terminal failures do not expose stack traces', () => {
  const message = example('CommissionAnalysisFailed')
  const failure = { ...message.failure, stack: 'Provider error with internal context' }
  assert.equal(getValidator('CommissionAnalysisFailed')({ ...message, failure }), false)
})
