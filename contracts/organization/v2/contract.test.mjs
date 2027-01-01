import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))

const readJson = (path, base = import.meta.url) =>
  JSON.parse(readFileSync(new URL(path, base), 'utf8'))

const orgSchema = readJson('./schemas/organization.schema.json')
const analysisResultSchema = readJson('../../messaging/v2/schemas/analysis-result.schema.json')
const conformance = readJson('./conformance-cases.json')

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)

const messagingSchemaDir = new URL('../../messaging/v2/schemas/', import.meta.url)
for (const file of globSync('*.schema.json', { cwd: fileURLToPath(messagingSchemaDir) })) {
  const schema = readJson(file, messagingSchemaDir)
  ajv.addSchema(schema)
  ajv.addSchema(schema, `https://schemas.beresin.example/messaging/v2/schemas/${file}`)
}

ajv.addSchema(orgSchema)

function getDefValidator(defName) {
  const uri = `${orgSchema.$id}#/$defs/${defName}`
  const validate = ajv.getSchema(uri)
  assert.ok(validate, `Missing schema definition ${uri}`)
  return validate
}

function loadV2ProblemValidator() {
  const bundle = JSON.parse(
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
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ),
  )
  const v2Ajv = new Ajv2020({ strict: false })
  addFormats(v2Ajv)
  v2Ajv.addSchema(bundle, 'v2/openapi.json')
  const validate = v2Ajv.getSchema('v2/openapi.json#/components/schemas/Problem')
  assert.ok(validate, 'Missing bundled http/v2 Problem schema')
  return validate
}

const validateHttpV2Problem = loadV2ProblemValidator()
const validateMessagingVersionedSourceRef = ajv.getSchema(
  `${analysisResultSchema.$id}#/$defs/VersionedSourceRef`,
)
assert.ok(validateMessagingVersionedSourceRef, 'Missing messaging/v2 VersionedSourceRef validator')

function assertNoLeakedStrings(payload, forbiddenValues, label) {
  const serialized = JSON.stringify(payload)
  for (const secret of forbiddenValues) {
    assert.equal(serialized.includes(secret), false, `${label} leaked forbidden value: ${secret}`)
  }
}

test('1. All accepted conformance fixtures pass their Draft 2020-12 wire schemas', () => {
  for (const fixture of conformance.validFixtures) {
    const validate = getDefValidator(fixture.schema)
    assert.equal(
      validate(fixture.value),
      true,
      `${fixture.name}: ${JSON.stringify(validate.errors)}`,
    )
  }
})

test('2. All rejected conformance fixtures fail their Draft 2020-12 wire schemas', () => {
  for (const fixture of conformance.rejectedFixtures) {
    const validate = getDefValidator(fixture.schema)
    assert.equal(validate(fixture.value), false, `Expected rejection for: ${fixture.name}`)
    assert.ok(Array.isArray(validate.errors) && validate.errors.length > 0, fixture.name)
  }
  test('Response cursors match request cursor length bounds', () => {
    for (const schema of ['CommissionSearchResponse', 'GalleryListResponse']) {
      const fixture = conformance.validFixtures.find(f => f.schema === schema)
      const validate = getDefValidator(schema)
      for (const cursor of ['a', 'a'.repeat(512)]) {
        assert.equal(validate({ ...fixture.value, nextCursor: cursor }), true, schema)
      }
      for (const cursor of ['', 'a'.repeat(513)]) {
        assert.equal(validate({ ...fixture.value, nextCursor: cursor }), false, schema)
      }
      assert.equal(validate({ ...fixture.value, nextCursor: null }), true, schema)
    }
  })
})

test('3. InternalNoteSourceRef aligns directly with messaging/v2 VersionedSourceRef', () => {
  const noteFixture = conformance.validFixtures.find(f => f.schema === 'InternalNote')
  const selectionFixture = conformance.validFixtures.find(
    f => f.schema === 'InternalNoteSelection' && f.value.status === 'selected',
  )
  const workerReqFixture = conformance.validFixtures.find(
    f => f.schema === 'InternalNoteSourceReadRequest',
  )

  for (const ref of [
    noteFixture.value.sourceRef,
    selectionFixture.value.sourceRef,
    workerReqFixture.value.source,
  ]) {
    assert.equal(
      validateMessagingVersionedSourceRef(ref),
      true,
      JSON.stringify(validateMessagingVersionedSourceRef.errors),
    )
    assert.equal(ref.kind, 'InternalNote')
  }

  assert.equal(
    workerReqFixture.value.input.selectedSources.some(
      src =>
        src.kind === 'InternalNote' &&
        src.id === workerReqFixture.value.source.id &&
        src.revision === workerReqFixture.value.source.revision,
    ),
    true,
    'Worker read source must appear verbatim in committed RunInput.selectedSources',
  )
})

test('4. Search and Gallery projections exclude Internal Notes, foreign Workspaces, storage keys, and claim tokens', () => {
  const { internalNoteText, rivalWorkspaceClientName, storageKey, claimToken } =
    conformance.syntheticSecrets
  const searchResponses = conformance.validFixtures.filter(
    f => f.schema === 'CommissionSearchResponse',
  )
  const galleryResponses = conformance.validFixtures.filter(f => f.schema === 'GalleryListResponse')

  for (const res of searchResponses) {
    assertNoLeakedStrings(
      res.value,
      [internalNoteText, rivalWorkspaceClientName, storageKey, claimToken],
      res.name,
    )
  }

  for (const res of galleryResponses) {
    assertNoLeakedStrings(res.value, [internalNoteText, storageKey, claimToken], res.name)
    for (const item of res.value.items) {
      assert.equal(item.commissionId === conformance.identities.foreignCommissionId, false)
      assert.equal(item.fileId === conformance.identities.foreignFileId, false)
      const { origin } = item
      if (origin.kind === 'Brief') {
        assert.ok(origin.latestBriefVersion >= origin.briefVersion)
        assert.equal(origin.isCurrentVersion, origin.briefVersion === origin.latestBriefVersion)
      } else if (origin.kind === 'WorkVersion') {
        assert.ok(origin.latestVersionNumber >= origin.versionNumber)
        assert.equal(origin.isCurrentVersion, origin.versionNumber === origin.latestVersionNumber)
      } else if (origin.kind === 'FinalDelivery') {
        assert.ok(origin.latestDeliveryRevision >= origin.deliveryRevision)
        assert.equal(
          origin.isCurrentVersion,
          origin.deliveryRevision === origin.latestDeliveryRevision,
        )
      }
      assert.equal(item.materialState, origin.isCurrentVersion ? 'current' : 'historical')
    }
  }
})

test('5. All documented semantic error Problems match both local and bundled http/v2 Problem schemas', () => {
  const validateLocalProblem = getDefValidator('Problem')
  for (const [name, scenario] of Object.entries(conformance.semanticScenarios)) {
    if (!scenario.expectedProblem) continue
    assert.equal(
      validateLocalProblem(scenario.expectedProblem),
      true,
      `${name} local Problem: ${JSON.stringify(validateLocalProblem.errors)}`,
    )
    assert.equal(
      validateHttpV2Problem(scenario.expectedProblem),
      true,
      `${name} http/v2 Problem: ${JSON.stringify(validateHttpV2Problem.errors)}`,
    )
  }
})

test('6. Semantic date ordering, pinned-revision selection, and Draft-edit non-persistence invariants hold', () => {
  const reversed = conformance.semanticScenarios.reversedSubmittedDateRange
  assert.equal(getDefValidator(reversed.schema)(reversed.value), true)
  assert.ok(reversed.value.filters.submittedFrom > reversed.value.filters.submittedTo)
  assert.equal(reversed.expectedProblem.status, 422)
  assert.equal(reversed.expectedProblem.code, 'incompatible_filter_combination')

  const pinned = conformance.semanticScenarios.noteEditLeavesSelectionPinnedToOlderRevision
  assert.notEqual(pinned.selectionPinnedRevision, pinned.currentNoteRevision)
  assert.equal(pinned.requestedRevision, pinned.currentNoteRevision)
  assert.equal(pinned.expectedProblem.status, 403)
  assert.equal(pinned.expectedProblem.code, 'internal_note_access_denied')

  const draftEdit = conformance.semanticScenarios.draftEditLeavesPreferencesUnchanged
  assert.deepStrictEqual(draftEdit.savedPreferencesAfter, draftEdit.savedPreferencesBefore)
})
