import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const readJson = (path, base = import.meta.url) =>
  JSON.parse(readFileSync(new URL(path, base), 'utf8'))

const annotationsSchema = readJson('./schemas/annotations.schema.json')
const agreementSchema = readJson('../../agreement/v2/schemas/agreement.schema.json')
const proposalSchema = readJson('../../proposal/v2/schemas/proposal.schema.json')
const conformance = readJson('./conformance-cases.json')

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)

const messagingSchemaDir = new URL('../../messaging/v2/schemas/', import.meta.url)
for (const file of globSync('*.schema.json', { cwd: fileURLToPath(messagingSchemaDir) })) {
  const schema = readJson(file, messagingSchemaDir)
  ajv.addSchema(schema)
  ajv.addSchema(schema, `https://schemas.beresin.example/messaging/v2/schemas/${file}`)
}

const projectSchema = readJson('../../project/v2/schemas/project.schema.json')
const requestFormSchema = readJson('../../request-form/v2/schemas/request-form.schema.json')
const lexicalTermsSchema = readJson('../../service-authoring/v2/schemas/lexical-terms.schema.json')
const serviceAuthoringSchema = readJson(
  '../../service-authoring/v2/schemas/service-authoring.schema.json',
)
ajv.addSchema(requestFormSchema)
ajv.addSchema(lexicalTermsSchema)
ajv.addSchema(projectSchema)
ajv.addSchema(serviceAuthoringSchema)
ajv.addSchema(
  serviceAuthoringSchema,
  'https://schemas.beresin.example/service-authoring/v2/schemas/service-authoring.schema.json',
)
ajv.addSchema(
  lexicalTermsSchema,
  'https://schemas.beresin.example/service-authoring/v2/schemas/lexical-terms.schema.json',
)
ajv.addSchema(agreementSchema)
ajv.addSchema(annotationsSchema)
ajv.addSchema(proposalSchema)
ajv.addSchema(
  proposalSchema,
  'https://schemas.beresin.example/proposal/v2/schemas/proposal.schema.json',
)

const getValidator = defName => {
  const uri = `${annotationsSchema.$id}#/$defs/${defName}`
  const validate = ajv.getSchema(uri)
  assert.ok(validate, `Missing annotations schema def ${uri}`)
  return validate
}

const assertValid = (defName, value, label = defName) => {
  const validate = getValidator(defName)
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`)
}

const assertRejected = (defName, value, label = defName) => {
  const validate = getValidator(defName)
  assert.equal(validate(value), false, `${label} must be rejected`)
}

const FORBIDDEN_CLIENT_KEYS = new Set([
  'accountId',
  'analysis',
  'capacity',
  'convertedFromHoldId',
  'draft',
  'effectivePolicyRef',
  'email',
  'holdId',
  'internalNotes',
  'serviceOverridePolicyRevision',
  'sourcePolicyRef',
  'storageKey',
  'visionRegions',
  'workSchedule',
  'workspaceDefaultPolicyRef',
  'workspaceId',
])

function collectObjectKeys(node, out = new Set()) {
  if (Array.isArray(node)) {
    for (const item of node) collectObjectKeys(item, out)
  } else if (node !== null && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      out.add(key)
      collectObjectKeys(value, out)
    }
  }
  return out
}

function assertPairSynchronizationInvariants(comparison) {
  const leftFilesById = new Map(comparison.left.files.map(file => [file.fileId, file]))
  const rightFilesById = new Map(comparison.right.files.map(file => [file.fileId, file]))

  for (const pair of comparison.filePairs) {
    const leftFile = leftFilesById.get(pair.leftFileId)
    const rightFile = rightFilesById.get(pair.rightFileId)
    assert.ok(leftFile, `Pair ${pair.pairId} references missing left file ${pair.leftFileId}`)
    assert.ok(rightFile, `Pair ${pair.pairId} references missing right file ${pair.rightFileId}`)

    if (pair.synchronizedPanZoomAllowed) {
      assert.equal(
        leftFile.isAnnotatableImage,
        true,
        `Pair ${pair.pairId} enables sync for non-image left file ${leftFile.fileId}`,
      )
      assert.equal(
        rightFile.isAnnotatableImage,
        true,
        `Pair ${pair.pairId} enables sync for non-image right file ${rightFile.fileId}`,
      )
      assert.equal(pair.imageComparable, true)
      assert.equal(pair.disabledReason, null)
    }

    if (pair.imageComparable) {
      assert.equal(
        leftFile.isAnnotatableImage && rightFile.isAnnotatableImage,
        true,
        `Pair ${pair.pairId} marks non-image pair as imageComparable`,
      )
    }
  }
}

test('all annotations v2 schema definitions compile under AJV 2020 strict mode', () => {
  const defs = Object.keys(annotationsSchema.$defs)
  assert.ok(defs.length > 0)
  for (const defName of defs) {
    assert.equal(
      typeof getValidator(defName),
      'function',
      `Expected compiled validator: ${defName}`,
    )
  }
})

test('paired schema fixtures pass and fail as declared', () => {
  for (const entry of conformance.schemaCases) {
    if (entry.valid) {
      assertValid(entry.def, entry.value, entry.name)
    } else {
      assertRejected(entry.def, entry.value, entry.name)
    }
  }
})

test('Project handoffs retain the accepted offer and require a Hold only with dates', () => {
  const def = 'ProjectIdentityBasis'
  const { value: dated } = conformance.schemaCases.find(entry => entry.def === def && entry.valid)
  assertValid(def, dated)
  assertRejected(def, { ...dated, usedRevisions: 1 })
  assertRejected(def, { ...dated, convertedFromHoldId: null })

  const undated = structuredClone(dated)
  undated.agreementDates = null
  undated.convertedFromHoldId = null
  undated.currentTerms.offerTerms.schedule = {
    dateFlexibility: 'Start date confirmed after stakeholder review.',
    estimatedTurnaroundWorkingDays: 7,
    kind: 'undated',
  }
  assertValid(def, undated)
  assertRejected(def, { ...undated, convertedFromHoldId: dated.convertedFromHoldId })

  const label = 'x'.repeat(200)
  undated.milestones[0].label = label
  undated.currentTerms.offerTerms.milestones[0].label = label
  assertValid(def, undated)
  assertRejected('InitialMilestone', { ...undated.milestones[0], label: `${label}x` })
  delete undated.currentTerms.offerTerms
  assertRejected(def, undated)
})

test('mutation response preserves zero revision spend and unchanged review state', () => {
  const response = conformance.mutationResponseValid
  assertValid('DesignerAnnotationMutationResponse', response)
  assert.equal(response.revisionEffect.spentRevision, false)
  assert.equal(response.revisionEffect.revisionDelta, 0)
  assert.equal(response.reviewStateChanged, false)
  assert.equal(response.thread.status, 'Resolved')
  assert.equal(
    response.thread.statusHistory.at(-1).feedbackRevision,
    response.thread.feedbackRevision,
  )
})

test('comparison view keeps threads bound to exact version and image without migration', () => {
  const comparison = conformance.comparisonFixture
  assertValid('ClientWorkVersionComparisonView', comparison)
  const assertProjectCorrelation = value => {
    assert.equal(value.agreementTerms.projectId, value.projectId)
    for (const pane of [value.left, value.right]) {
      assert.equal(pane.workVersion.projectId, value.projectId)
    }
  }
  assertProjectCorrelation(comparison)

  const mismatchedPane = structuredClone(comparison)
  mismatchedPane.left.workVersion.projectId = '01960a01-0000-7000-8000-000000000099'
  mismatchedPane.left.threads[0].target.projectId = mismatchedPane.left.workVersion.projectId
  assert.throws(() => assertProjectCorrelation(mismatchedPane), { name: 'AssertionError' })

  const mismatchedTerms = structuredClone(comparison)
  mismatchedTerms.agreementTerms.projectId = '01960a01-0000-7000-8000-000000000099'
  assert.throws(() => assertProjectCorrelation(mismatchedTerms), { name: 'AssertionError' })

  assert.equal(comparison.threadsReassigned, false)
  assert.notEqual(
    comparison.left.workVersion.workVersionId,
    comparison.right.workVersion.workVersionId,
  )

  for (const key of collectObjectKeys(comparison)) {
    assert.equal(FORBIDDEN_CLIENT_KEYS.has(key), false, `Forbidden client key leaked: ${key}`)
  }

  for (const pane of [comparison.left, comparison.right]) {
    const imageFileIds = new Set(
      pane.files.filter(file => file.isAnnotatableImage).map(file => file.fileId),
    )
    const fileRevsById = new Map(pane.files.map(file => [file.fileId, file.fileRevision]))
    for (const thread of pane.threads) {
      assert.equal(thread.target.projectId, pane.workVersion.projectId)
      assert.equal(thread.target.workVersionId, pane.workVersion.workVersionId)
      assert.equal(thread.target.version, pane.workVersion.version)
      assert.ok(
        imageFileIds.has(thread.target.fileId),
        'Thread must target an annotatable image in same pane',
      )
      assert.equal(thread.target.fileRevision, fileRevsById.get(thread.target.fileId))
    }
  }

  const leftHero = comparison.left.files.find(file => file.fileName === 'hero-banner.png')
  const rightHero = comparison.right.files.find(file => file.fileName === 'hero-banner.png')
  assert.ok(leftHero && rightHero)
  assert.notEqual(leftHero.fileId, rightHero.fileId)
  assert.equal(comparison.right.threads.length, 0)
  assertPairSynchronizationInvariants(comparison)

  const pair = comparison.filePairs[0]
  assert.equal(pair.leftFileId, leftHero.fileId)
  assert.equal(pair.rightFileId, rightHero.fileId)
  assert.equal(pair.synchronizedPanZoomAllowed, true)
  assert.equal(pair.disabledReason, null)

  const pdfRightComparison = structuredClone(comparison)
  const rightIndex = pdfRightComparison.right.files.findIndex(
    file => file.fileId === pair.rightFileId,
  )
  const originalRight = pdfRightComparison.right.files[rightIndex]
  const pdfRightFile = {
    contentType: 'application/pdf',
    fallbackKind: 'file_download_and_version_comment',
    fileId: originalRight.fileId,
    fileName: originalRight.fileName,
    fileRevision: originalRight.fileRevision,
    isAnnotatableImage: false,
    pinningAllowed: false,
    position: originalRight.position,
    sizeBytes: originalRight.sizeBytes,
  }
  assertValid('VersionFileDescriptor', pdfRightFile, 'PDF right file')
  pdfRightComparison.right.files[rightIndex] = pdfRightFile
  assert.throws(
    () => assertPairSynchronizationInvariants(pdfRightComparison),
    /non-image right file/,
  )
})

test('normalized point stays anchored to the same relative image spot across resize and zoom', () => {
  const { point, orientationBasis, naturalWidthPx, naturalHeightPx, viewports } =
    conformance.resizeStabilityCase
  assertValid('PointCoordinates', point)
  assert.equal(orientationBasis, 'exif_applied_display_dimensions')
  const naturalAspect = naturalWidthPx / naturalHeightPx

  for (const { label, renderBox, zoom, expectedCanvasPixel } of viewports) {
    assert.ok(
      Math.abs(renderBox.width / renderBox.height - naturalAspect) < 1e-6,
      `${label} must preserve oriented image aspect ratio`,
    )
    const x = renderBox.offsetX + point.x * renderBox.width * zoom
    const y = renderBox.offsetY + point.y * renderBox.height * zoom
    assert.ok(Math.abs(x - expectedCanvasPixel.x) < 1e-9, `${label} x mismatch: ${x}`)
    assert.ok(Math.abs(y - expectedCanvasPixel.y) < 1e-9, `${label} y mismatch: ${y}`)
  }
})

test('Vision FileRegion validates in messaging v2 and is rejected as PointCoordinates', () => {
  const validateFileRegion = ajv.getSchema(
    'https://schemas.beresin.example/messaging/v2/analysis-result.schema.json#/$defs/FileRegion',
  )
  assert.ok(validateFileRegion, 'Missing messaging v2 FileRegion validator')
  assert.equal(validateFileRegion(conformance.visionRegionSample), true)
  assertRejected('PointCoordinates', conformance.visionRegionSample, 'Vision FileRegion')
})

test('rejected problem examples conform to RFC 9457 Problem schema and non-disclosing codes', () => {
  const problemCodes = new Set(annotationsSchema.$defs.ProblemCode.enum)
  assert.equal(problemCodes.has('wrong_project_target'), false)
  assert.ok(problemCodes.has('resource_not_found'))
  assert.ok(problemCodes.has('wrong_version_target'))
  assert.ok(problemCodes.has('target_not_annotatable_image'))

  for (const entry of conformance.rejectedProblems) {
    assertValid('Problem', entry.problem, entry.scenario)
    assert.ok(entry.problem.status >= 400 && entry.problem.status < 500, entry.scenario)
  }
})
