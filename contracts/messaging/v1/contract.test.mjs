import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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

const fixtures = globSync('**/*.json', { cwd: fixtureDir }).map(file => ({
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

test('a resumed input cannot request a second autonomous Clarification', () => {
  const message = example('CommissionClarificationNeeded')
  const { clarificationId, replyRevision, type } = example('ResumeCommissionAnalysis')
  assert.equal(
    getValidator('CommissionClarificationNeeded')({
      ...message,
      clarificationId,
      commandType: type,
      replyRevision,
    }),
    false,
  )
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
