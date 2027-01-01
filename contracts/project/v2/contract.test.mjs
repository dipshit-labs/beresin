import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const readJson = (path, base = import.meta.url) =>
  JSON.parse(readFileSync(new URL(path, base), 'utf8'))

const projectSchema = readJson('./schemas/project.schema.json')
const agreementSchema = readJson('../../agreement/v2/schemas/agreement.schema.json')
const agreementConformance = readJson('../../agreement/v2/conformance-cases.json')
const proposalSchema = readJson('../../proposal/v2/schemas/proposal.schema.json')
const conformance = readJson('./conformance-cases.json')
const lexicalTermsSchema = readJson('../../service-authoring/v2/schemas/lexical-terms.schema.json')
const serviceAuthoringSchema = readJson(
  '../../service-authoring/v2/schemas/service-authoring.schema.json',
)

const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false })
addFormats(ajv)

const messagingSchemaDir = new URL('../../messaging/v2/schemas/', import.meta.url)
const messagingSchemaFiles = globSync('*.schema.json', { cwd: fileURLToPath(messagingSchemaDir) })
for (const file of messagingSchemaFiles) {
  const schema = readJson(file, messagingSchemaDir)
  ajv.addSchema(schema)
  ajv.addSchema(schema, `https://schemas.beresin.example/messaging/v2/schemas/${file}`)
}
ajv.addSchema(lexicalTermsSchema)
ajv.addSchema(
  lexicalTermsSchema,
  'https://schemas.beresin.example/service-authoring/v2/schemas/lexical-terms.schema.json',
)
ajv.addSchema(serviceAuthoringSchema)
ajv.addSchema(
  serviceAuthoringSchema,
  'https://schemas.beresin.example/service-authoring/v2/schemas/service-authoring.schema.json',
)
ajv.addSchema(proposalSchema)
ajv.addSchema(
  proposalSchema,
  'https://schemas.beresin.example/proposal/v2/schemas/proposal.schema.json',
)
ajv.addSchema(agreementSchema)
ajv.addSchema(projectSchema)

function getDefValidator(name) {
  const validate = ajv.getSchema(`${projectSchema.$id}#/$defs/${name}`)
  assert.ok(validate, `Missing project v2 definition: ${name}`)
  return validate
}

function makeUpdatedClientTerms(baseTerms) {
  return {
    ...structuredClone(baseTerms),
    offeredTotal: { amount: 2250000, currency: 'IDR' },
  }
}

function resolveSharedRef(name) {
  if (name === 'clientTermsUpdated') {
    return makeUpdatedClientTerms(conformance.shared.clientTerms)
  }
  assert.ok(name in conformance.shared, `Unknown shared fixture key: ${name}`)
  return structuredClone(conformance.shared[name])
}

function resolveJourneyRef(name) {
  if (name === 'finalDelivery2') {
    return structuredClone(conformance.journey.finalDeliveryHistory[1])
  }
  assert.ok(name in conformance.journey, `Unknown journey fixture key: ${name}`)
  return structuredClone(conformance.journey[name])
}

function resolveFixtureValue(node) {
  if (Array.isArray(node)) {
    return node.map(item => resolveFixtureValue(item))
  }
  if (node === null || typeof node !== 'object') {
    return node
  }
  const keys = Object.keys(node)
  if (keys.length === 1 && keys[0] === '$refShared') {
    return resolveSharedRef(node.$refShared)
  }
  if (keys.length === 1 && keys[0] === '$refJourney') {
    return resolveJourneyRef(node.$refJourney)
  }
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, resolveFixtureValue(value)]),
  )
}

test('all paired valid and rejected schema cases satisfy project.schema.json', () => {
  assert.ok(conformance.schemaCases.length > 0, 'schemaCases must not be empty')
  for (const fixture of conformance.schemaCases) {
    const validate = getDefValidator(fixture.schema)
    const value = resolveFixtureValue(fixture.value)
    const ok = validate(value)
    if (fixture.valid) {
      assert.equal(ok, true, `${fixture.name}: ${JSON.stringify(validate.errors)}`)
    } else {
      assert.equal(ok, false, `${fixture.name}: expected rejection`)
      if (fixture.expectKeyword) {
        assert.ok(
          validate.errors?.some(err => err.keyword === fixture.expectKeyword),
          `${fixture.name}: expected keyword ${fixture.expectKeyword}, got ${JSON.stringify(validate.errors)}`,
        )
      }
    }
  }
})

test('client views strictly forbid private workspace, hold, policy, schedule, note, draft, and analysis keys', () => {
  const clientViewDef = projectSchema.$defs.ClientProjectView
  const clientTermsDef = agreementSchema.$defs.ClientTermsProjection
  const legacyTermsDef = agreementSchema.$defs.LegacyClientTermsProjection
  const clientAgreementDef = projectSchema.$defs.ClientAgreementSnapshot

  assert.equal(clientViewDef.additionalProperties, false)
  assert.equal(clientTermsDef.additionalProperties, false)
  assert.equal(legacyTermsDef.additionalProperties, false)
  assert.equal(clientAgreementDef.additionalProperties, false)

  const forbiddenClientKeys = [
    'workspaceId',
    'convertedFromHoldId',
    'effectivePolicyRef',
    'sourcePolicyRef',
    'capacity',
    'workSchedule',
    'internalNotes',
    'draft',
    'analysis',
  ]
  for (const key of forbiddenClientKeys) {
    assert.ok(!(key in clientViewDef.properties), `ClientProjectView must omit ${key}`)
    assert.ok(!(key in clientTermsDef.properties), `ClientTermsSnapshot must omit ${key}`)
    assert.ok(!(key in clientAgreementDef.properties), `ClientAgreementSnapshot must omit ${key}`)
  }

  const baseClientProject = resolveFixtureValue(conformance.journey.finalAcceptance.project)
  const validateClientView = getDefValidator('ClientProjectView')
  assert.equal(validateClientView(baseClientProject), true)

  for (const key of forbiddenClientKeys) {
    const leaked = { ...structuredClone(baseClientProject), [key]: 'leaked' }
    assert.equal(validateClientView(leaked), false, `ClientProjectView must reject leaked ${key}`)
  }
})

test('journey fixtures satisfy exact revision, replacement, terms history, and completion invariants', () => {
  const designerAgreement = resolveFixtureValue(conformance.journey.designerAgreement)
  const acceptance = resolveFixtureValue(conformance.journey.finalAcceptance)
  const finalProject = acceptance.project

  assert.equal(getDefValidator('DesignerAgreementSnapshot')(designerAgreement), true)
  assert.equal(getDefValidator('ClientFinalDeliveryAcceptance')(acceptance), true)

  // Milestones keep dense 0..N-1 ordering and preserve unique identities.
  const positions = finalProject.milestones.map(milestone => milestone.position)
  assert.deepEqual(positions, [0, 1, 2])
  assert.equal(new Set(finalProject.milestones.map(milestone => milestone.id)).size, 3)

  // Only Client "Changes Requested" decisions consume one revision each.
  const allReviews = finalProject.workVersions.flatMap(version => version.reviews)
  const consumedCount = allReviews.filter(review => review.consumesRevision).length
  assert.equal(consumedCount, 2)
  assert.equal(finalProject.usedRevisions, consumedCount)
  assert.equal(
    finalProject.revisionLimitReached,
    finalProject.usedRevisions >= finalProject.includedRevisionCount,
  )

  // Explicit replacement closes the prior review without consuming a revision.
  const replaced = allReviews.find(review => review.status === 'Replaced')
  assert.ok(replaced, 'Journey must include an explicitly Replaced review')
  assert.equal(replaced.consumesRevision, false)
  assert.ok(
    allReviews.some(review => review.reviewRequestId === replaced.replacedByReviewRequestId),
    'replacedByReviewRequestId must reference the successor review',
  )

  // Progress review approval does not complete the Project.
  const approved = allReviews.find(review => review.status === 'Approved')
  assert.ok(approved, 'Journey must include an Approved progress review')
  assert.equal(approved.consumesRevision, false)

  // Original Agreement stays immutable while accepted Change Offer updates currentTerms only.
  const originalTermsEntry = finalProject.termsHistory.find(entry => entry.source === 'agreement')
  assert.ok(originalTermsEntry)
  assert.equal(originalTermsEntry.ref.termsRevision, 1)
  assert.equal(originalTermsEntry.changeOfferId, null)
  assert.equal(
    isDeepStrictEqual(originalTermsEntry.offeredTotal, designerAgreement.terms.offeredTotal),
    true,
  )
  assert.equal(
    isDeepStrictEqual(originalTermsEntry.agreementDates, designerAgreement.agreementDates),
    true,
  )

  const declinedOffer = finalProject.changeOffers.find(offer => offer.status === 'Declined')
  const acceptedOffer = finalProject.changeOffers.find(offer => offer.status === 'Accepted')
  assert.ok(declinedOffer)
  assert.ok(acceptedOffer)
  assert.equal(
    finalProject.termsHistory.some(entry => entry.changeOfferId === declinedOffer.changeOfferId),
    false,
    'Declined Change Offer must never append termsHistory',
  )
  const acceptedEntry = finalProject.termsHistory.find(
    entry => entry.changeOfferId === acceptedOffer.changeOfferId,
  )
  assert.ok(acceptedEntry)
  assert.equal(acceptedEntry.ref.termsRevision, 2)
  assert.equal(acceptedOffer.appliedTermsRevision, 2)
  assert.equal(finalProject.termsRevision, 2)
  assert.equal(finalProject.termsRef.termsRevision, 2)
  assert.equal(
    isDeepStrictEqual(finalProject.currentTerms.offeredTotal, acceptedEntry.offeredTotal),
    true,
  )
  assert.equal(isDeepStrictEqual(finalProject.agreementDates, acceptedEntry.agreementDates), true)
  assert.equal(
    isDeepStrictEqual(
      designerAgreement.terms.offeredTotal,
      acceptedOffer.proposedTerms.offeredTotal,
    ),
    false,
  )

  // Returned Final Delivery keeps history and is superseded by the accepted delivery.
  const [returnedDelivery, acceptedDelivery] = finalProject.finalDeliveryHistory
  assert.equal(returnedDelivery.status, 'Returned')
  assert.equal(returnedDelivery.deliveryNumber, 1)
  assert.equal(acceptedDelivery.status, 'Accepted')
  assert.equal(acceptedDelivery.deliveryNumber, 2)
  assert.equal(
    isDeepStrictEqual(finalProject.finalDelivery, acceptedDelivery),
    true,
    'finalDelivery must match the accepted latest delivery',
  )
  assert.equal(finalProject.status, 'Completed')
  assert.equal(acceptance.commissionStatus, 'Completed')
})

test('DesignerProjectView accepts valid #195-derived state and omits nothing required by server/Designer', () => {
  const designerAgreement = resolveFixtureValue(conformance.journey.designerAgreement)
  const acceptance = resolveFixtureValue(conformance.journey.finalAcceptance)
  const designerProject = {
    ...structuredClone(acceptance.project),
    convertedFromHoldId: conformance.ids.holdId,
    workspaceId: conformance.ids.workspaceId,
    currentTerms: {
      ...resolveFixtureValue(conformance.shared.frozenTerms),
      offeredTotal: { amount: 2250000, currency: 'IDR' },
    },
  }
  assert.equal(designerProject.workspaceId, designerAgreement.workspaceId)
  const validateDesignerView = getDefValidator('DesignerProjectView')
  assert.equal(
    validateDesignerView(designerProject),
    true,
    JSON.stringify(validateDesignerView.errors),
  )
})

test('upstream agreement handoff terms validate across ProjectIdentityBasis and views', () => {
  const { frozenTermsDatedV2, clientTermsDatedV2, legacyClientTermsV1 } =
    agreementConformance.fixtures
  const validateIdentity = getDefValidator('ProjectIdentityBasis')
  const validateLegacyIdentity = getDefValidator('LegacyProjectIdentityBasis')
  const validateClientTerms = getDefValidator('ClientTermsSnapshot')
  const validateDesignerAgreement = getDefValidator('DesignerAgreementSnapshot')
  const validateClientAgreement = getDefValidator('ClientAgreementSnapshot')
  const validateDesignerView = getDefValidator('DesignerProjectView')
  const validateClientView = getDefValidator('ClientProjectView')

  assert.equal(
    validateClientTerms(clientTermsDatedV2),
    true,
    JSON.stringify(validateClientTerms.errors),
  )
  const { offerTerms: _omittedOfferTerms, ...clientTermsWithoutOffer } = clientTermsDatedV2
  assert.equal(
    validateClientTerms(clientTermsWithoutOffer),
    false,
    'ClientTermsSnapshot must reject terms missing offerTerms',
  )
  const visibleLineItems = [
    {
      additionalWorkingDays: 2,
      kind: 'add_on',
      label: 'Express turnaround',
      lineAmount: { amount: 300000, currency: 'IDR' },
      quantity: 1,
    },
  ]
  const itemizedClientTerms = {
    ...clientTermsDatedV2,
    offerTerms: { ...clientTermsDatedV2.offerTerms, lineItemDetailVisibility: 'itemized' },
    visibleLineItems,
  }
  assert.equal(
    validateClientTerms(itemizedClientTerms),
    true,
    JSON.stringify(validateClientTerms.errors),
  )
  const { visibleLineItems: _omittedLineItems, ...itemizedWithoutLineItems } = itemizedClientTerms
  assert.equal(
    validateClientTerms(itemizedWithoutLineItems),
    false,
    'ClientTermsSnapshot must reject itemized terms without visibleLineItems',
  )
  assert.equal(
    validateClientTerms({ ...clientTermsDatedV2, visibleLineItems }),
    false,
    'ClientTermsSnapshot must reject total_only terms carrying visibleLineItems',
  )

  const baseIdentity = resolveFixtureValue(conformance.schemaCases[0].value)
  assert.equal(
    validateIdentity({ ...baseIdentity, currentTerms: frozenTermsDatedV2 }),
    true,
    JSON.stringify(validateIdentity.errors),
  )
  const legacyIdentity = {
    ...baseIdentity,
    agreementDates: null,
    convertedFromHoldId: null,
    currentTerms: legacyClientTermsV1,
  }
  assert.equal(
    validateIdentity(legacyIdentity),
    false,
    'strict v2 ProjectIdentityBasis must reject legacy terms',
  )
  assert.equal(
    validateIdentity({ ...baseIdentity, clientAccountId: null }),
    false,
    'strict v2 ProjectIdentityBasis must reject null clientAccountId',
  )
  assert.equal(
    validateLegacyIdentity(legacyIdentity),
    true,
    JSON.stringify(validateLegacyIdentity.errors),
  )
  assert.equal(
    validateLegacyIdentity({ ...legacyIdentity, clientAccountId: null }),
    true,
    JSON.stringify(validateLegacyIdentity.errors),
  )

  const designerAgreement = resolveFixtureValue(conformance.journey.designerAgreement)
  assert.equal(
    validateDesignerAgreement({ ...designerAgreement, terms: legacyClientTermsV1 }),
    true,
    JSON.stringify(validateDesignerAgreement.errors),
  )

  const acceptance = resolveFixtureValue(conformance.journey.finalAcceptance)
  assert.equal(
    validateClientView({ ...acceptance.project, currentTerms: clientTermsDatedV2 }),
    true,
    JSON.stringify(validateClientView.errors),
  )
  assert.equal(
    validateClientView({ ...acceptance.project, currentTerms: legacyClientTermsV1 }),
    true,
    JSON.stringify(validateClientView.errors),
  )
  assert.equal(
    validateClientAgreement({
      agreedAt: designerAgreement.agreedAt,
      agreementDates: null,
      agreementId: acceptance.project.agreementId,
      clientAccountId: acceptance.project.clientAccountId,
      commissionId: acceptance.project.commissionId,
      projectId: acceptance.project.projectId,
      proposalVersion: acceptance.project.proposalVersion,
      scope: null,
      terms: legacyClientTermsV1,
    }),
    true,
    JSON.stringify(validateClientAgreement.errors),
  )
  assert.equal(
    validateDesignerView({
      ...acceptance.project,
      agreementDates: null,
      convertedFromHoldId: null,
      currentTerms: legacyClientTermsV1,
      workspaceId: conformance.ids.workspaceId,
    }),
    true,
    JSON.stringify(validateDesignerView.errors),
  )
})
